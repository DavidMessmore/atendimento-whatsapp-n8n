// Motor do menu: decide o que responder a cada mensagem do cliente.
//
// Trabalha em dois passos, porque no meio deles o n8n busca os dados:
//   1. decidir(entrada)          -> o que o cliente quer e qual consulta fazer
//   2. montar(entrada, resultado) -> a resposta, a nova sessão e, no fim do
//                                    pedido, a solicitação a gravar
//
// Aqui não há acesso a banco nem a WhatsApp: só entra e sai informação.
// É isso que permite testar tudo com "node --test". As contas ficam em
// calculos.js e a leitura do que o cliente escreve, em leitura.js.
//
// ECONOMIA: a Meta cobra por mensagem entregue. Por isso cada turno é UMA
// mensagem, com texto e botões juntos, e as perguntas vêm agrupadas.
const { normalizar, cortar, lerQuantidade, lerHora, dinheiro, calcularPedido, estaAberto, primeiroMomento, horariosDoDia, diasDisponiveis, sugerirHorario, problemaDoHorario, nomeDoDia, MINUTO, lerLocal, servicosDaAgenda, horariosDaAgenda, capacidadeDoHorario, diasDaAgenda } = require('./calculos.js'); // @so-testes
const { lerItens, procurarItem, lerDados, limparNome } = require('./leitura.js'); // @so-testes

const MINUTOS_DE_SESSAO = 30;
const MAXIMO_DE_ITENS = 20; // itens diferentes no carrinho

// Limites das mensagens do WhatsApp (conferidos em dez/2026)
const LIMITE = { opcoes: 10, botoes: 3, tituloOpcao: 24, descricaoOpcao: 72, tituloBotao: 20, textoComOpcoes: 1024, texto: 4096 };

// Cada item do menu principal leva ao id que o clique devolve
const ACOES_DO_MENU = {
  ver_cardapio: 'cats:1',
  fazer_pedido: 'cats:1:pedido',
  cardapio_completo: 'link',
  duvidas: 'duvidas:1',
  atendente: 'atendente',
  reservar: 'reservar',
  agendar: 'agendar',
};

// "modos", no negocio.json, é o interruptor de cada bloco: desligado, ele some
// do menu e o bot não entende mais os botões e textos dele
const MODO_DA_ACAO = { fazer_pedido: 'pedido', reservar: 'reserva', agendar: 'agendamento' };
const ligado = (negocio, modo) => (negocio.modos ?? []).includes(modo);

// O que funciona mesmo sem o modo "pedido" (além da reserva e do agendamento)
const ACOES_SEM_PEDIDO = ['boas_vindas', 'menu', 'nao_entendi', 'categorias', 'itens', 'item', 'duvidas', 'duvida', 'link', 'atendente', 'cancelar'];

const PALAVRAS_CHAVE = new Map([['menu', 'menu'], ['cancelar', 'cancelar'], ['atendente', 'atendente']]);

// ---------- Tipos de resposta ----------

function texto(conteudo) {
  return { tipo: 'texto', texto: cortar(conteudo, LIMITE.texto) };
}

function botoes(conteudo, opcoes) {
  return {
    tipo: 'botoes',
    texto: cortar(conteudo, LIMITE.textoComOpcoes),
    botoes: opcoes.slice(0, LIMITE.botoes).map(([id, titulo]) => ({ id, titulo: cortar(titulo, LIMITE.tituloBotao) })),
  };
}

function lista(conteudo, opcoes) {
  return {
    tipo: 'lista',
    texto: cortar(conteudo, LIMITE.textoComOpcoes),
    botao: 'Ver opções',
    opcoes: opcoes.slice(0, LIMITE.opcoes).map(([id, titulo, descricao]) => ({
      id,
      titulo: cortar(titulo, LIMITE.tituloOpcao),
      ...(descricao ? { descricao: cortar(descricao, LIMITE.descricaoOpcao) } : {}),
    })),
  };
}

// Lista que pode ter muitas opções: mostra uma página, com "Ver mais" quando
// precisa e sempre com a opção "final" (voltar) no fim.
function listaPaginada(conteudo, opcoes, pagina, idDaPagina, final) {
  const maximo = LIMITE.opcoes - 1; // 1 vaga é sempre da opção final
  if (opcoes.length <= maximo) return lista(conteudo, [...opcoes, final]);
  const porPagina = maximo - 1; // outra vaga para o "Ver mais"
  const ultima = Math.ceil(opcoes.length / porPagina);
  const atual = Math.min(Math.max(pagina ?? 1, 1), ultima);
  const parte = opcoes.slice((atual - 1) * porPagina, atual * porPagina);
  if (atual < ultima) parte.push([idDaPagina(atual + 1), 'Ver mais']);
  return lista(conteudo, [...parte, final]);
}

function juntar(...partes) {
  return partes.filter(Boolean).join('\n\n');
}

// O "estado" guardado na sessão diz como entender o próximo texto do cliente
function tela(estado, resposta) {
  return { estado, resposta };
}

// ---------- Passo 1: o que o cliente quer? ----------

function sessaoVale(sessao, agora) {
  if (!sessao?.atualizado_em) return false;
  return new Date(agora) - new Date(sessao.atualizado_em) < MINUTOS_DE_SESSAO * 60 * 1000;
}

function carrinhoDaSessao(sessao, agora) {
  return JSON.parse(JSON.stringify((sessaoVale(sessao, agora) && sessao.carrinho) || {}));
}

// Dois envios com a mesma chave são o mesmo pedido: o banco grava um só. A
// "marca" é a hora em que o carrinho nasceu; um pedido novo, mesmo igual, tem outra.
function chaveDoEnvio(ctx, conteudo) {
  return JSON.stringify([ctx.telefone, ctx.carrinho.marca ?? '', conteudo]);
}

// Os ids dos botões guardam tudo que é preciso ("cat:2:Pães" = página 2 de
// Pães). Por isso um botão antigo, lá de cima da conversa, continua funcionando.
function lerId(id) {
  const [tipo, ...resto] = String(id).split(':');
  const tudo = resto.join(':');
  const semPrimeiro = resto.slice(1).join(':');
  const pagina = Number.parseInt(resto[0], 10) || 1;
  switch (tipo) {
    case 'menu': return { acao: 'menu' };
    case 'cats': return { acao: 'categorias', consulta: 'listar_categorias', pagina };
    case 'cat': return { acao: 'itens', consulta: 'listar_itens', pagina, argumento: semPrimeiro };
    case 'item': return { acao: 'item', produto: tudo };
    case 'duvidas': return { acao: 'duvidas', consulta: 'respostas_frequentes', pagina };
    case 'duvida': return { acao: 'duvida', consulta: 'respostas_frequentes', argumento: tudo };
    case 'link': return { acao: 'link' };
    case 'atendente': return { acao: 'atendente' };
    // carrinho
    case 'qtd': return { acao: 'adicionar', produto: semPrimeiro, valor: resto[0] };
    case 'carrinho': return { acao: 'carrinho' };
    case 'limpar': return { acao: 'cancelar' };
    case 'mudar': return { acao: 'pedir_nova_quantidade', produto: tudo };
    case 'remover': return { acao: 'mudar_quantidade', produto: tudo, valor: 'remover' };
    // fechamento do pedido
    case 'finalizar': return { acao: 'seguir' };
    case 'entrega': return { acao: 'responder_entrega', valor: tudo };
    case 'dias': return { acao: 'trocar', valor: 'quando' };
    case 'dia': return { acao: 'responder_dia', valor: tudo };
    case 'horas': return { acao: 'responder_dia', valor: semPrimeiro, pagina };
    case 'hora': return { acao: 'responder_hora', valor: tudo };
    case 'alterar': return { acao: 'alterar' };
    case 'alterar_itens': return { acao: 'alterar_itens', pagina };
    case 'trocar': return { acao: 'trocar', valor: tudo };
    case 'confirmar': return { acao: 'confirmar', valor: tudo };
    // reserva de mesa e agendamento
    case 'reservar': return { acao: 'reserva_comecar', valor: 'reserva' };
    case 'agendar': return { acao: 'reserva_comecar', valor: 'agendamento' };
    case 'pessoas': return { acao: 'reserva_pessoas', valor: tudo };
    case 'servicos': return { acao: 'reserva_servicos', pagina };
    case 'servico': return { acao: 'reserva_servico', valor: tudo };
    case 'rdias': return { acao: 'reserva_dias' };
    case 'rdia': return { acao: 'reserva_dia', valor: tudo };
    case 'rhoras': return { acao: 'reserva_dia', valor: semPrimeiro, pagina };
    case 'rhora': return { acao: 'reserva_hora', valor: tudo };
    case 'renviar': return { acao: 'reserva_confirmar', valor: tudo };
    default: return { acao: 'nao_entendi' };
  }
}

// Texto livre: o que significa depende da última tela que o cliente viu
function lerTexto(estado, escrito, carrinho) {
  // Reserva e agendamento: as telas deles começam com "r_"
  if (estado?.startsWith('r_')) return { acao: estado === 'r_nome' ? 'reserva_nome' : 'reserva_texto', valor: escrito, estado };
  if (estado === 'quantidade' && lerQuantidade(escrito)) return { acao: 'adicionar', produto: carrinho.pendente, valor: escrito };
  if (estado === 'nova_quantidade') return { acao: 'mudar_quantidade', produto: carrinho.pendente, valor: escrito };
  if (estado === 'nome') return { acao: 'responder_nome', valor: escrito };
  if (estado === 'hora' && lerHora(escrito)) return { acao: 'responder_hora', valor: escrito };
  // Em "dados" esperamos um endereço, que também pode começar com número
  if (estado !== 'dados' && lerItens(escrito)) return { acao: 'adicionar_varios', valor: escrito, consulta: 'listar_itens', argumento: '' };
  if (estado === 'quantidade') return { acao: 'adicionar', produto: carrinho.pendente, valor: escrito };
  if (['carrinho', 'dados', 'dia', 'hora', 'resumo'].includes(estado)) return { acao: 'responder_dados', valor: escrito, estado };
  return { acao: 'nao_entendi' };
}

function decidir({ mensagem, sessao, agora, negocio }) {
  const carrinho = carrinhoDaSessao(sessao, agora);
  let decisao;
  // Uma pessoa está atendendo: o bot fica quieto, a não ser que o cliente
  // peça o menu de volta
  const pediuMenu = ['menu', 'cancelar'].includes(normalizar(mensagem.texto)) || /^(menu|cats|cat|duvidas)(:|$)/.test(mensagem.id_do_botao ?? '');
  if (sessao?.humano && !pediuMenu) return { acao: 'silencio', consulta: 'nenhuma', ids: [] };
  if (mensagem.id_do_botao) {
    decisao = lerId(mensagem.id_do_botao);
  } else {
    const palavra = PALAVRAS_CHAVE.get(normalizar(mensagem.texto));
    if (palavra === 'atendente') decisao = lerId('atendente');
    else if (!sessaoVale(sessao, agora)) decisao = { acao: 'boas_vindas' };
    else if (palavra === 'cancelar') decisao = { acao: 'cancelar' };
    else if (palavra) decisao = lerId(palavra);
    else decisao = lerTexto(sessao.estado, String(mensagem.texto ?? '').trim(), carrinho);
  }
  if (!ligado(negocio, 'pedido') && !decisao.acao.startsWith('reserva_') && !ACOES_SEM_PEDIDO.includes(decisao.acao)) {
    decisao = { acao: 'nao_entendi' };
  }
  // Reserva e agendamento sempre olham a agenda e as vagas de agora
  if (decisao.acao.startsWith('reserva_')) return { ...decisao, consulta: 'horarios_livres', ids: [] };
  if (decisao.consulta) return { ...decisao, ids: [] };

  // Nas telas de carrinho, busca os itens dele (e o produto em questão) para
  // usar sempre preço e disponibilidade de agora
  const ids = [...new Set([decisao.produto, ...(carrinho.itens ?? []).map(({ id }) => id)])].filter(Boolean);
  return { ...decisao, ids, consulta: ids.length > 0 ? 'buscar_itens' : 'nenhuma' };
}

// ---------- Passo 2: montar a resposta ----------
// Cada tela recebe o contexto (ctx): { telefone, nome_perfil, agora, negocio,
// dados, carrinho } e o que foi decidido no passo 1. Elas podem alterar
// ctx.carrinho.

function menuPrincipal(ctx, conteudo) {
  const { negocio, carrinho } = ctx;
  const quantos = carrinho.itens?.length ?? 0;
  const entradas = negocio.menu_principal.filter(({ acao }) => (
    (acao !== 'cardapio_completo' || negocio.cardapio_url)
    && (!MODO_DA_ACAO[acao] || ligado(negocio, MODO_DA_ACAO[acao]))
  ));
  if (entradas.length === 0) throw new Error('negocio.json: o menu_principal ficou sem nenhuma opção. Confira "menu_principal" e "modos".');
  for (const { acao } of entradas) {
    if (!Object.hasOwn(ACOES_DO_MENU, acao)) throw new Error(`negocio.json: ação desconhecida no menu_principal: "${acao}"`);
  }

  const opcoes = entradas.map(({ acao, titulo, descricao }) => [ACOES_DO_MENU[acao], titulo, descricao]);
  if (quantos > 0) opcoes.unshift(['carrinho', `Ver carrinho (${quantos})`]);
  return tela('menu', lista(conteudo, opcoes));
}

const produtoDe = (ctx) => ctx.dados.find(({ id }) => id === ctx.produto);
const contaDe = (ctx) => calcularPedido(ctx.carrinho, ctx.dados, ctx.negocio);
const prazoMinimo = (ctx) => primeiroMomento(ctx.negocio, contaDe(ctx).linhas, ctx.agora);
const nomeDoCliente = (ctx) => ctx.carrinho.nome || limparNome(ctx.nome_perfil);
const tiposDeEntrega = ({ negocio }) => (negocio.entrega?.tipos?.length ? negocio.entrega.tipos : ['retirada']);
const taxasDe = ({ negocio }) => negocio.entrega?.taxa_por_bairro ?? {};

// Tira do carrinho o que ficou indisponível e devolve o aviso, se tirou algo
function conferirCarrinho(ctx) {
  const { linhas, indisponiveis } = contaDe(ctx);
  ctx.carrinho.itens = linhas.map(({ id, qtd }) => ({ id, qtd }));
  return indisponiveis > 0 ? 'Um ou mais itens ficaram indisponíveis e saíram do carrinho.' : '';
}

// Monta a mensagem com os itens no meio, dando a eles só o espaço que sobra.
// O total nunca pode ser cortado: se faltar espaço, some parte da lista.
function comItens(linhas, antes, depois) {
  const textos = linhas.map(({ qtd, nome, subtotal }) => `${qtd}x ${cortar(nome, 40)}: ${dinheiro(subtotal)}`);
  for (let quantas = textos.length; ; quantas -= 1) {
    const resto = textos.length - quantas;
    const itens = [...textos.slice(0, quantas), resto > 0 && `… e mais ${resto} itens`].filter(Boolean).join('\n');
    const conteudo = juntar(`${antes}\n${itens}`, depois);
    if (Array.from(conteudo).length <= LIMITE.textoComOpcoes || quantas === 0) return conteudo;
  }
}

// Um exemplo de resposta completa, com os dados do próprio negócio
function exemploDeDados(ctx) {
  const tipos = tiposDeEntrega(ctx);
  const tipo = ctx.carrinho.entrega ?? (tipos.includes('entrega') ? 'entrega' : 'retirada');
  const [bairro] = Object.keys(taxasDe(ctx));
  return [
    !nomeDoCliente(ctx) && 'Maria',
    !ctx.carrinho.entrega && tipos.length > 1 && tipo,
    ...(tipo === 'entrega' && !ctx.carrinho.endereco ? [bairro, 'Rua Exemplo 10'] : []),
    'amanhã 17h',
  ].filter(Boolean).join(', ');
}

function telaCarrinho(ctx, avisoInicial) {
  const aviso = juntar(avisoInicial, conferirCarrinho(ctx));
  delete ctx.carrinho.pendente;
  const { linhas, subtotal } = contaDe(ctx);
  if (linhas.length === 0) return menuPrincipal(ctx, juntar(aviso, 'Seu carrinho está vazio por enquanto 🛒 Vamos escolher algo?'));
  return tela('carrinho', botoes(
    comItens(
      linhas,
      juntar(aviso, '🛒 *Seu carrinho*'),
      juntar(`Subtotal: ${dinheiro(subtotal)}`, `Toque em *Finalizar* ou já me diga como quer receber. Exemplo: ${exemploDeDados(ctx)}`),
    ),
    [['cats:1', 'Continuar comprando'], ['finalizar', 'Finalizar'], ['limpar', 'Limpar']],
  ));
}

const QUANTIDADE_INVALIDA = 'Preciso de um número inteiro de 1 a 999.';

// Devolve '' se colocou, ou o motivo de não poder
function colocarNoCarrinho({ carrinho }, item, quantidade) {
  carrinho.itens ??= [];
  const existente = carrinho.itens.find(({ id }) => id === item.id);
  if ((existente?.qtd ?? 0) + quantidade > 999) return `${QUANTIDADE_INVALIDA} Você já tem ${existente.qtd} no carrinho.`;
  if (existente) existente.qtd += quantidade;
  else if (carrinho.itens.length >= MAXIMO_DE_ITENS) return `O carrinho aceita até ${MAXIMO_DE_ITENS} itens diferentes.`;
  else carrinho.itens.push({ id: item.id, qtd: quantidade });
  return '';
}

function perguntarNovaQuantidade(item, aviso) {
  return tela('nova_quantidade', botoes(
    juntar(aviso, `Digite a nova quantidade de *${item.nome}*.`),
    [[`remover:${item.id}`, 'Remover item'], ['alterar_itens:1', 'Voltar']],
  ));
}

// Leva o pedido adiante: se falta algum dado, pergunta tudo que falta DE UMA
// VEZ; senão mostra o resumo. Alterar um dado é só apagá-lo e chamar isto.
function proximaPergunta(ctx, avisoInicial) {
  const { negocio, carrinho } = ctx;
  const aviso = juntar(avisoInicial, conferirCarrinho(ctx));
  if (carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);

  const tipos = tiposDeEntrega(ctx);
  if (tipos.length === 1) [carrinho.entrega] = tipos;
  else if (!tipos.includes(carrinho.entrega)) delete carrinho.entrega;

  const bairros = Object.keys(taxasDe(ctx));
  const faltam = [];
  if (!nomeDoCliente(ctx)) {
    faltam.push('seu nome');
    if (!carrinho.entrega) faltam.push(`retirada ou entrega (com ${bairros.length > 0 ? 'bairro, ' : ''}rua e número)`);
  }
  if (carrinho.entrega === 'entrega') {
    if (bairros.length > 0 && !bairros.includes(carrinho.bairro)) faltam.push('bairro');
    if (!carrinho.endereco) faltam.push('rua e número');
  }
  if (faltam.length > 0) return perguntarDados(ctx, faltam, aviso);

  if (carrinho.dia && !carrinho.quando) return perguntarHora(ctx, carrinho.dia, aviso);
  if (carrinho.quando) {
    const problema = problemaDoHorario(negocio, carrinho.quando, prazoMinimo(ctx));
    return problema ? perguntarDia(ctx, juntar(aviso, problema)) : telaResumo(ctx, carrinho.quando, aviso);
  }
  const sugestao = sugerirHorario(negocio, prazoMinimo(ctx));
  return sugestao ? telaResumo(ctx, sugestao, aviso) : perguntarDia(ctx, aviso);
}

function perguntarDados(ctx, faltam, aviso) {
  const { carrinho } = ctx;
  const fazEntrega = tiposDeEntrega(ctx).includes('entrega');
  const taxas = Object.entries(taxasDe(ctx)).map(([bairro, taxa]) => `${bairro} (${dinheiro(Math.round(taxa * 100))})`);
  const pedidos = carrinho.quando ? faltam : [...faltam, 'dia e horário, se não for o mais cedo possível'];
  const conteudo = juntar(
    aviso,
    `Falta pouco! 😊 Me mande numa mensagem só:\n${pedidos.map((pedido) => `• ${pedido}`).join('\n')}`,
    `Exemplo: ${exemploDeDados(ctx)}`,
    fazEntrega && carrinho.entrega !== 'retirada' && taxas.length > 0 && `🛵 Entregamos em: ${taxas.join(', ')}.`,
  );
  const podeDesistir = carrinho.entrega === 'entrega' && tiposDeEntrega(ctx).includes('retirada');
  return tela('dados', podeDesistir ? botoes(conteudo, [['entrega:retirada', 'Retirar na loja']]) : texto(conteudo));
}

function perguntarDia(ctx, aviso) {
  delete ctx.carrinho.quando;
  delete ctx.carrinho.dia;
  const dias = diasDisponiveis(ctx.negocio, prazoMinimo(ctx));
  if (dias.length === 0) return menuPrincipal(ctx, juntar(aviso, 'Não encontrei um horário livre para este pedido. Fale com um atendente, por favor.'));
  const prazo = Math.max(...contaDe(ctx).linhas.map((linha) => linha.antecedencia_horas));
  return tela('dia', lista(
    juntar(
      aviso,
      prazo > 0 && `Este pedido precisa de ${prazo} horas de antecedência.`,
      '🕒 Para quando? Escolha o dia ou escreva dia e hora de uma vez. Exemplo: amanhã 17h30',
    ),
    dias.map((dia) => [`dia:${dia}`, nomeDoDia(dia, ctx.agora)]),
  ));
}

function perguntarHora(ctx, dia, aviso) {
  const horas = /^\d{4}-\d{2}-\d{2}$/.test(dia) ? horariosDoDia(ctx.negocio, dia, prazoMinimo(ctx)) : [];
  if (horas.length === 0) return perguntarDia(ctx, juntar(aviso, 'Nesse dia não temos horário para este pedido.'));
  ctx.carrinho.dia = dia;
  return tela('hora', listaPaginada(
    juntar(aviso, `${nomeDoDia(dia, ctx.agora)}: qual horário? Escolha na lista ou digite, por exemplo, ${horas[0].slice(11)}.`),
    horas.map((hora) => [`hora:${hora}`, hora.slice(11)]),
    ctx.pagina,
    (p) => `horas:${p}:${dia}`,
    ['dias', 'Outro dia'],
  ));
}

// Cliente disse só a hora: o primeiro dia em que ela serve (ou hoje, para
// explicar por que não serve)
function primeiroDiaCom(ctx, hora) {
  const minimo = prazoMinimo(ctx);
  const dias = diasDisponiveis(ctx.negocio, minimo);
  return dias.find((dia) => !problemaDoHorario(ctx.negocio, `${dia}T${hora}`, minimo)) ?? ctx.agora.slice(0, 10);
}

function ondeEntregar({ entrega, bairro, endereco }) {
  return entrega === 'entrega' ? [endereco, bairro].filter(Boolean).join(' - ') : null;
}

function telaResumo(ctx, quando, aviso) {
  const { carrinho, agora } = ctx;
  const { linhas, subtotal, taxa, total } = contaDe(ctx);
  const entrega = carrinho.entrega === 'entrega';
  const conteudo = comItens(
    linhas,
    juntar(aviso, '📋 *Confira o seu pedido*'),
    juntar(
      entrega
        ? `Subtotal: ${dinheiro(subtotal)}\nTaxa de entrega: ${dinheiro(taxa)}\n*Total: ${dinheiro(total)}*`
        : `*Total: ${dinheiro(total)}*`,
      [
        `👤 Nome: ${nomeDoCliente(ctx)}`,
        entrega ? `🛵 Entregar em: ${ondeEntregar(carrinho)}` : '🏪 Retirar na loja',
        `🕒 Quando: ${nomeDoDia(quando, agora)}, às ${quando.slice(11)}${carrinho.quando ? '' : ' (o mais cedo possível)'}`,
      ].join('\n'),
      // Ensina a mudar escrevendo aqui mesmo, sem gastar outra pergunta
      'A equipe confere tudo e confirma com você antes de fechar.',
      (!carrinho.quando || !carrinho.entrega) && `Quer ${carrinho.entrega ? 'outro horário' : 'entrega ou outro horário'}? Escreva aqui mesmo. Exemplo: ${exemploDeDados(ctx)}`,
    ),
  );
  // "Enviar", e não "Confirmar": isto é uma solicitação, quem confirma é a equipe.
  // O botão leva o que o cliente viu. Se algo mudar antes do clique, ele vê de novo.
  const confirmar = `confirmar:${total}:${carrinho.entrega ?? 'retirada'}:${quando}`;
  // Se ele ainda não disse como quer receber, a retirada é só uma sugestão,
  // e o botão diz isso com todas as letras.
  return tela('resumo', botoes(conteudo, carrinho.entrega
    ? [[confirmar, 'Enviar pedido'], ['alterar', 'Alterar'], ['limpar', 'Cancelar']]
    : [[confirmar, 'Enviar p/ retirada'], ['entrega:entrega', 'Quero entrega'], ['alterar', 'Alterar']]));
}


// ---------- Reserva de mesa e agendamento ----------
// Mesmo caminho do pedido: o bot junta tudo e manda para a equipe confirmar.
// Fica em carrinho.reserva = { tipo, servico, pessoas, dia, quando }, ao lado
// do carrinho de compras, que não se perde. ctx.dados aqui é a agenda, e
// ctx.ocupadas são as vagas já pedidas (aguardando ou confirmadas).

const PADRAO = {
  reserva: { servico: 'Mesa', max_pessoas: 10, antecedencia_minutos: 60 },
  agendamento: { antecedencia_minutos: 60 },
};
const configDe = (ctx, tipo) => ({ ...PADRAO[tipo], ...(ctx.negocio[tipo] ?? {}) });

const PALAVRAS = {
  reserva: { nome: 'reserva', o: 'a', seu: 'sua', emoji: '🍽️' },
  agendamento: { nome: 'agendamento', o: 'o', seu: 'seu', emoji: '📅' },
};

const mesmoNome = (a, b) => normalizar(a) === normalizar(b);

function descricaoDaReserva({ tipo, servico, pessoas }) {
  return tipo === 'reserva' ? `${servico} para ${pessoas} ${pessoas === 1 ? 'pessoa' : 'pessoas'}` : servico;
}

function opcoesDaAgenda(ctx) {
  const r = ctx.carrinho.reserva;
  return {
    servico: r.servico,
    minimo: lerLocal(ctx.agora) + configDe(ctx, r.tipo).antecedencia_minutos * MINUTO,
    ocupadas: ctx.ocupadas,
    vagas: r.tipo === 'reserva' ? r.pessoas : 1,
    feriados: ctx.negocio.feriados ?? [],
  };
}

// Com a reserva ligada, o serviço dela ("Mesa") mora na mesma agenda, mas não se agenda
const servicosParaAgendar = (ctx) => servicosDaAgenda(ctx.dados)
  .filter((servico) => !ligado(ctx.negocio, 'reserva') || !mesmoNome(servico, configDe(ctx, 'reserva').servico));

const livresNoDia = (ctx, dia) => horariosDaAgenda(ctx.dados, { ...opcoesDaAgenda(ctx), dia });

// Igual ao proximaPergunta do pedido: pergunta o que falta ou mostra o resumo
function proximaDaReserva(ctx, aviso) {
  const r = ctx.carrinho.reserva;
  if (!r) return menuPrincipal(ctx, juntar(aviso, 'Como posso ajudar? 😊'));
  const servicos = r.tipo === 'reserva' ? servicosDaAgenda(ctx.dados) : servicosParaAgendar(ctx);
  if (r.tipo === 'reserva') {
    r.servico = configDe(ctx, 'reserva').servico;
    if (!r.pessoas) return perguntarPessoas(ctx, aviso);
  } else if (!r.servico) {
    if (servicos.length !== 1) return perguntarServico(ctx, aviso);
    [r.servico] = servicos;
  }
  if (!servicos.some((servico) => mesmoNome(servico, r.servico))) {
    delete ctx.carrinho.reserva;
    return menuPrincipal(ctx, juntar(aviso, 'Não temos horários abertos para isso agora. Fale com um atendente, por favor.'));
  }
  if (r.quando && !livresNoDia(ctx, r.quando.slice(0, 10)).includes(r.quando)) {
    const dia = r.quando.slice(0, 10);
    delete r.quando;
    return perguntarHoraDaReserva(ctx, dia, juntar(aviso, 'Esse horário não está livre.'));
  }
  if (r.quando && !nomeDoCliente(ctx)) {
    const { o, nome } = PALAVRAS[r.tipo];
    return tela('r_nome', texto(juntar(aviso, `Em qual nome fica ${o} ${nome}?`)));
  }
  if (r.quando) return resumoDaReserva(ctx, aviso);
  if (r.dia) return perguntarHoraDaReserva(ctx, r.dia, aviso);
  return perguntarDiaDaReserva(ctx, aviso);
}

function perguntarPessoas(ctx, aviso) {
  const { max_pessoas: maximo } = configDe(ctx, 'reserva');
  const ate = Math.min(maximo, 8);
  const opcoes = Array.from({ length: ate }, (_, i) => [`pessoas:${i + 1}`, i === 0 ? '1 pessoa' : `${i + 1} pessoas`]);
  return tela('r_pessoas', lista(juntar(
    aviso,
    '🍽️ *Reserva de mesa*\nPara quantas pessoas?',
    maximo > ate && `Mais gente? Escreva o número (até ${maximo}).`,
    '💡 Já sabe o dia? Escreva tudo de uma vez. Exemplo: 4 pessoas, sábado 20h',
  ), opcoes));
}

function perguntarServico(ctx, aviso) {
  const servicos = servicosParaAgendar(ctx);
  if (servicos.length === 0) {
    delete ctx.carrinho.reserva;
    return menuPrincipal(ctx, juntar(aviso, 'Não temos horários abertos agora. Fale com um atendente, por favor.'));
  }
  return tela('r_servico', listaPaginada(
    juntar(aviso, '📅 *Agendamento*\nQual serviço você quer?', `💡 Já sabe o dia? Escreva tudo de uma vez. Exemplo: ${servicos[0].toLowerCase()}, sábado 15h`),
    servicos.map((servico) => [`servico:${servico}`, servico]),
    ctx.pagina,
    (p) => `servicos:${p}`,
    ['menu', 'Menu principal'],
  ));
}

function perguntarDiaDaReserva(ctx, aviso) {
  const r = ctx.carrinho.reserva;
  delete r.dia;
  delete r.quando;
  const dias = diasDaAgenda(ctx.dados, opcoesDaAgenda(ctx));
  if (dias.length === 0) {
    const semVaga = juntar(aviso, `Não encontrei horário livre nos próximos dias para ${descricaoDaReserva(r).toLowerCase()}. Fale com um atendente, por favor.`);
    delete ctx.carrinho.reserva;
    return menuPrincipal(ctx, semVaga);
  }
  return tela('r_dia', lista(
    juntar(aviso, `${PALAVRAS[r.tipo].emoji} ${descricaoDaReserva(r)}: para qual dia?`, `Escolha na lista ou escreva dia e hora. Exemplo: sábado ${r.tipo === 'reserva' ? '20h' : '15h'}`),
    dias.map((dia) => [`rdia:${dia}`, nomeDoDia(dia, ctx.agora)]),
  ));
}

function perguntarHoraDaReserva(ctx, dia, aviso) {
  const r = ctx.carrinho.reserva;
  const horas = /^\d{4}-\d{2}-\d{2}$/.test(dia) ? livresNoDia(ctx, dia) : [];
  if (horas.length === 0) return perguntarDiaDaReserva(ctx, juntar(aviso, 'Nesse dia não temos horário livre.'));
  r.dia = dia;
  return tela('r_hora', listaPaginada(
    juntar(aviso, `${nomeDoDia(dia, ctx.agora)}: qual horário? Estes estão livres.`),
    horas.map((hora) => [`rhora:${hora}`, hora.slice(11)]),
    ctx.pagina,
    (p) => `rhoras:${p}:${dia}`,
    ['rdias', 'Outro dia'],
  ));
}

function resumoDaReserva(ctx, aviso) {
  const r = ctx.carrinho.reserva;
  const { nome, o, seu, emoji } = PALAVRAS[r.tipo];
  return tela('r_resumo', botoes(
    juntar(
      aviso,
      `📋 *Confira ${o} ${seu} ${nome}*`,
      [`${emoji} ${descricaoDaReserva(r)}`, `👤 Nome: ${nomeDoCliente(ctx)}`, `🕒 Quando: ${nomeDoDia(r.quando, ctx.agora)}, às ${r.quando.slice(11)}`].join('\n'),
      'A equipe confere a agenda e confirma com você antes de valer.',
      'Para trocar o nome ou o horário, é só escrever aqui.',
    ),
    // O botão leva o horário que o cliente viu
    [[`renviar:${r.quando}`, `Enviar ${nome}`], ['rdias', 'Outro horário'], ['limpar', 'Cancelar']],
  ));
}

// "4 pessoas, sábado 20h", "corte, amanhã 15h", "20h", "Maria"...
function lerTextoDaReserva(ctx) {
  const { carrinho, negocio, agora, estado } = ctx;
  const r = carrinho.reserva;
  let resto = String(ctx.valor ?? '').normalize('NFC').trim();
  let entendeu = false;
  const avisos = [];

  // Número no começo: na tela de pessoas, ou seguido de "pessoas"
  const numero = normalizar(resto).match(estado === 'r_pessoas' ? /^(\d{1,3})(?:\s*(?:pessoas?|lugares?))?(?=[\s,;.]|$)/ : /^(\d{1,3})\s*(?:pessoas?|lugares?)(?=[\s,;.]|$)/);
  if (r.tipo === 'reserva' && numero) {
    const pessoas = Number(numero[1]);
    const { max_pessoas: maximo } = configDe(ctx, 'reserva');
    if (pessoas >= 1 && pessoas <= maximo) {
      r.pessoas = pessoas;
      entendeu = true;
    } else {
      avisos.push(pessoas > maximo ? `Para mais de ${maximo} pessoas, fale com um atendente.` : 'Preciso de um número de pessoas.');
    }
    resto = resto.slice(numero[0].length).replace(/^[\s,;.]+/, '');
  }

  // Nome do serviço no começo (o mais comprido que combinar)
  if (r.tipo === 'agendamento' && (estado === 'r_servico' || !r.servico)) {
    const simples = normalizar(resto);
    const achado = servicosParaAgendar(ctx)
      .filter((servico) => new RegExp(`^${normalizar(servico).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s,;.]|$)`).test(simples))
      .sort((a, b) => b.length - a.length)[0];
    const parecido = achado ?? (() => {
      const [primeiro] = resto.split(/[,;\n]/);
      const achados = procurarItem(primeiro, servicosParaAgendar(ctx).map((servico) => ({ nome: servico })));
      return achados.length === 1 ? achados[0].nome : null;
    })();
    if (parecido) {
      r.servico = parecido;
      entendeu = true;
      resto = achado ? resto.slice(achado.length).replace(/^[\s,;.]+/, '') : resto.split(/[,;\n]/).slice(1).join(',');
    } else if (estado === 'r_servico') {
      return perguntarServico(ctx, 'Não encontrei esse serviço. Escolha na lista, por favor.');
    }
  }

  // Dia, hora e nome, como no pedido
  const soHora = estado === 'r_hora' ? lerHora(resto) : null;
  const lido = soHora ? { hora: soHora } : lerDados(resto, negocio, agora, { faltaNome: estado === 'r_resumo' });
  if (lido.nome && limparNome(lido.nome)) {
    carrinho.nome = limparNome(lido.nome);
    entendeu = true;
  }
  if (lido.dia || lido.hora) {
    entendeu = true;
    const comVaga = lido.hora && !lido.dia && r.servico && (r.tipo === 'agendamento' || r.pessoas)
      ? diasDaAgenda(ctx.dados, opcoesDaAgenda(ctx)).find((dia) => livresNoDia(ctx, dia).includes(`${dia}T${lido.hora}`))
      : null;
    // Já tinha escolhido o dia e mudou só a hora: o dia continua o mesmo
    r.dia = lido.dia ?? (['r_hora', 'r_resumo'].includes(estado) ? r.dia : null) ?? comVaga ?? r.dia ?? agora.slice(0, 10);
    if (lido.hora) r.quando = `${r.dia}T${lido.hora}`;
    else delete r.quando;
  }
  if (!entendeu && avisos.length === 0) avisos.push('Não entendi 😅');
  return proximaDaReserva(ctx, avisos.join(' '));
}

const TELAS_DA_RESERVA = {
  reserva_comecar(ctx) {
    if (!ligado(ctx.negocio, ctx.valor)) return TELAS.nao_entendi(ctx);
    ctx.carrinho.reserva = { tipo: ctx.valor };
    return proximaDaReserva(ctx);
  },

  reserva_pessoas(ctx) {
    const r = ctx.carrinho.reserva;
    if (r?.tipo !== 'reserva') return proximaDaReserva(ctx);
    const pessoas = lerQuantidade(ctx.valor);
    const { max_pessoas: maximo } = configDe(ctx, 'reserva');
    if (!pessoas || pessoas > maximo) return perguntarPessoas(ctx, `Para mais de ${maximo} pessoas, fale com um atendente.`);
    r.pessoas = pessoas;
    return proximaDaReserva(ctx);
  },

  // "Ver mais" da lista de serviços
  reserva_servicos(ctx) {
    if (ctx.carrinho.reserva?.tipo !== 'agendamento') return proximaDaReserva(ctx);
    return perguntarServico(ctx);
  },

  reserva_servico(ctx) {
    const r = ctx.carrinho.reserva;
    if (r?.tipo !== 'agendamento') return proximaDaReserva(ctx);
    const servico = servicosParaAgendar(ctx).find((nome) => mesmoNome(nome, ctx.valor));
    if (!servico) return perguntarServico(ctx, 'Esse serviço não está mais na agenda.');
    r.servico = servico;
    return proximaDaReserva(ctx);
  },

  reserva_dias(ctx) {
    if (!ctx.carrinho.reserva) return proximaDaReserva(ctx);
    return perguntarDiaDaReserva(ctx);
  },

  reserva_dia(ctx) {
    const r = ctx.carrinho.reserva;
    if (!r?.servico) return proximaDaReserva(ctx);
    delete r.quando;
    return perguntarHoraDaReserva(ctx, ctx.valor);
  },

  reserva_hora(ctx) {
    const r = ctx.carrinho.reserva;
    if (!r?.servico || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ctx.valor)) return proximaDaReserva(ctx);
    r.dia = ctx.valor.slice(0, 10);
    r.quando = ctx.valor;
    return proximaDaReserva(ctx);
  },

  reserva_nome(ctx) {
    const nome = limparNome(ctx.valor);
    if (!nome) return tela('r_nome', texto('Escreva só o seu nome, por favor.'));
    ctx.carrinho.nome = nome;
    return proximaDaReserva(ctx);
  },

  reserva_texto(ctx) {
    if (!ctx.carrinho.reserva) return proximaDaReserva(ctx);
    return lerTextoDaReserva(ctx);
  },

  reserva_confirmar(ctx) {
    const { carrinho, negocio, agora } = ctx;
    const r = carrinho.reserva;
    if (!r) return proximaDaReserva(ctx);
    if (r.quando !== ctx.valor) return proximaDaReserva(ctx, 'Mudou alguma coisa. Confira de novo, por favor.');
    const conferido = proximaDaReserva(ctx); // a vaga ainda está livre?
    if (conferido.estado !== 'r_resumo') return conferido;

    const { nome, o } = PALAVRAS[r.tipo];
    const fuso = agora.match(/(Z|[+-]\d{2}:\d{2})$/)[0];
    const solicitacao = {
      tipo: r.tipo,
      telefone: ctx.telefone,
      nome: nomeDoCliente(ctx),
      // "vagas" é quanto da capacidade este pedido ocupa. O banco confere as duas
      // de novo na hora de gravar: outro cliente pode ter chegado no mesmo segundo.
      itens_json: [{ servico: r.servico, nome: descricaoDaReserva(r), quantidade: 1, vagas: r.tipo === 'reserva' ? r.pessoas : 1, capacidade: capacidadeDoHorario(ctx.dados, r.servico, r.quando), ...(r.tipo === 'reserva' ? { pessoas: r.pessoas } : {}) }],
      total: null,
      entrega_tipo: null,
      endereco: null,
      data_hora_desejada: `${r.quando}:00${fuso}`,
      origem: 'basico',
      canal: ctx.canal,
      observacoes: null,
      chave: chaveDoEnvio(ctx, [r.servico, r.pessoas, r.quando]),
    };
    delete carrinho.reserva;
    delete carrinho.marca;
    const O = o.toUpperCase();
    return {
      ...tela('menu', texto(juntar(
        `Recebemos o seu pedido de ${nome}! 🎉`,
        `Agora uma pessoa da equipe confere a agenda e te responde por aqui. *${O} ${nome} só vale depois dessa confirmação.*`,
        negocio.textos.despedida,
      ))),
      solicitacao,
    };
  },
};

const TELAS = {
  boas_vindas(ctx) {
    const { boas_vindas, privacidade, fora_do_horario } = ctx.negocio.textos;
    const hora = Number(ctx.agora.slice(11, 13));
    const saudacao = hora >= 5 && hora < 12 ? 'Bom dia' : hora >= 12 && hora < 18 ? 'Boa tarde' : 'Boa noite';
    const [primeiroNome] = limparNome(ctx.nome_perfil).split(' ');
    return menuPrincipal(ctx, juntar(`${[saudacao, primeiroNome].filter(Boolean).join(', ')}! 👋\n${boas_vindas}`, !estaAberto(ctx.negocio, ctx.agora) && fora_do_horario, privacidade));
  },

  menu: (ctx) => menuPrincipal(ctx, 'Como posso ajudar? 😊'),

  nao_entendi: (ctx) => menuPrincipal(ctx, 'Não entendi essa 😅 Toque em *Ver opções* para escolher:'),

  categorias(ctx) {
    if (ctx.dados.length === 0) return menuPrincipal(ctx, 'Não temos itens disponíveis agora. Posso ajudar com outra coisa?');
    const opcoes = ctx.dados.map(({ categoria }) => [`cat:1:${categoria}`, categoria]);
    return tela('categorias', listaPaginada(`${ctx.negocio.emoji ?? ''} O que você procura hoje?`.trim(), opcoes, ctx.pagina, (p) => `cats:${p}`, ['menu', 'Menu principal']));
  },

  itens(ctx) {
    const { dados, argumento } = ctx;
    if (dados.length === 0) return menuPrincipal(ctx, 'Essa categoria não tem itens disponíveis agora. Posso ajudar com outra coisa?');
    const opcoes = dados.map((item) => [
      `item:${item.id}`,
      item.nome,
      [dinheiro(Math.round(item.preco * 100)), item.descricao].filter(Boolean).join(' · '),
    ]);
    // Exemplo com itens de verdade, para o cliente aprender a pedir tudo junto
    const exemplo = dados.slice(0, 2).map(({ nome }, i) => `${[10, 2][i]} ${nome.toLowerCase()}`).join(', ');
    return tela('itens', listaPaginada(
      !ligado(ctx.negocio, 'pedido') ? `*${argumento}*\nToque em um item para ver os detalhes.` : `*${argumento}*\nToque em um item para ver os detalhes.\n\n💡 Se já sabe o que quer, escreva tudo de uma vez, até de outras categorias. Exemplo: ${exemplo}`,
      opcoes,
      ctx.pagina,
      (p) => `cat:${p}:${argumento}`,
      ['cats:1', 'Voltar às categorias'],
    ));
  },

  // O detalhe já vem com os botões de quantidade
  item(ctx, aviso) {
    const item = produtoDe(ctx);
    if (!item) return menuPrincipal(ctx, 'Não encontrei esse item. Escolha uma opção:');
    const detalhe = [
      `*${item.nome}*`,
      `${dinheiro(Math.round(item.preco * 100))} / ${item.unidade}`,
      item.descricao,
      item.alergenicos_ou_obs && `ℹ️ ${item.alergenicos_ou_obs}`,
      item.antecedencia_horas > 0 && `⏰ Encomendar com ${item.antecedencia_horas} horas de antecedência.`,
      !item.disponivel && 'Indisponível no momento 😕',
    ].filter(Boolean).join('\n');
    if (!item.disponivel || !ligado(ctx.negocio, 'pedido')) return tela('item', botoes(detalhe, [[`cat:1:${item.categoria}`, 'Voltar'], ['menu', 'Menu principal']]));
    ctx.carrinho.pendente = item.id;
    return tela('quantidade', botoes(
      juntar(aviso, detalhe, '*Quantos você quer?* Toque ou digite o número. Para voltar, escreva *menu*.'),
      [1, 2, 3].map((n) => [`qtd:${n}:${item.id}`, String(n)]),
    ));
  },

  duvidas(ctx) {
    const { dados } = ctx;
    if (dados.length === 0) return menuPrincipal(ctx, 'Ainda não temos respostas prontas. Posso ajudar com outra coisa?');
    // Cabendo, todas as respostas vão juntas: uma mensagem em vez de duas
    const todas = dados.map(({ pergunta_curta, resposta }) => `*${pergunta_curta}*\n${resposta}`).join('\n\n');
    if (todas.length <= LIMITE.textoComOpcoes) return tela('duvidas', botoes(todas, [['menu', 'Menu principal'], ['atendente', 'Falar com atendente']]));
    const opcoes = dados.map(({ pergunta_curta }) => [`duvida:${pergunta_curta}`, pergunta_curta]);
    return tela('duvidas', listaPaginada('Qual é a sua dúvida?', opcoes, ctx.pagina, (p) => `duvidas:${p}`, ['menu', 'Menu principal']));
  },

  duvida(ctx) {
    const achada = ctx.dados.find(({ pergunta_curta }) => pergunta_curta === ctx.argumento);
    if (!achada) return menuPrincipal(ctx, 'Não encontrei essa resposta. Escolha uma opção:');
    return tela('duvidas', botoes(achada.resposta, [['duvidas:1', 'Outras dúvidas'], ['menu', 'Menu principal']]));
  },

  link(ctx) {
    if (!ctx.negocio.cardapio_url) return TELAS.menu(ctx);
    return tela('menu', texto(`Aqui está o nosso cardápio completo: ${ctx.negocio.cardapio_url}`));
  },

  // O bot avisa a equipe e fica quieto com este cliente até alguém devolver,
  // o prazo de HORAS_ATENDENTE passar ou o cliente escrever "menu".
  atendente: ({ negocio, agora }) => ({
    ...tela('atendente', texto(juntar(
      `Pronto! Chamei uma pessoa da equipe 🙋 ${estaAberto(negocio, agora) ? 'Ela continua a conversa por aqui assim que puder.' : 'Agora estamos fechados: ela responde por aqui assim que abrirmos.'}`,
      'Pode ir escrevendo o que precisa, que ela já lê tudo.',
      'Se quiser voltar ao atendimento automático, escreva *menu*.',
    ))),
    atendente: 'chamar',
  }),

  silencio: () => ({ estado: 'atendente', resposta: null }),

  // ----- Carrinho -----

  carrinho: (ctx) => telaCarrinho(ctx),

  adicionar(ctx) {
    const item = produtoDe(ctx);
    if (!item?.disponivel) return menuPrincipal(ctx, 'Esse item não está disponível agora. Escolha uma opção:');
    const quantidade = lerQuantidade(ctx.valor);
    const problema = quantidade ? colocarNoCarrinho(ctx, item, quantidade) : QUANTIDADE_INVALIDA;
    if (!problema) return telaCarrinho(ctx, `✅ Adicionado: ${quantidade}x ${item.nome}.`);
    // Carrinho cheio: outra quantidade não resolve, então mostra o carrinho
    const cheio = quantidade && !ctx.carrinho.itens.some(({ id }) => id === item.id);
    return cheio ? telaCarrinho(ctx, problema) : TELAS.item(ctx, problema);
  },

  // "10 pão de queijo, 2 baguete"
  adicionar_varios(ctx) {
    const adicionados = [];
    const avisos = [];
    for (const { qtd, nome } of lerItens(ctx.valor)) {
      const escrito = `"${cortar(nome, 30)}"`;
      const achados = procurarItem(nome, ctx.dados);
      if (achados.length === 0) {
        avisos.push(`Não encontrei ${escrito}.`);
      } else if (achados.length > 1) {
        avisos.push(`${escrito} pode ser: ${achados.slice(0, 4).map((item) => item.nome).join(', ')}. Escreva o nome completo.`);
      } else {
        const problema = colocarNoCarrinho(ctx, achados[0], qtd);
        if (problema) avisos.push(`${achados[0].nome}: ${problema}`);
        else adicionados.push(`${qtd}x ${achados[0].nome}`);
      }
    }
    const aviso = juntar(
      avisos.length > 0 && cortar(avisos.join('\n'), 300),
      adicionados.length > 0 && cortar(`✅ Adicionado: ${adicionados.join(', ')}.`, 200),
    );
    return ctx.carrinho.itens?.length > 0 ? telaCarrinho(ctx, aviso) : menuPrincipal(ctx, juntar(aviso, 'Escolha uma opção:'));
  },

  cancelar(ctx) {
    const tinha = ctx.carrinho.itens?.length > 0;
    ctx.carrinho = {};
    return menuPrincipal(ctx, tinha ? 'Pronto, carrinho limpo! Posso ajudar com outra coisa? 😊' : 'Sem problemas! Como posso ajudar? 😊');
  },

  // ----- Fechamento do pedido -----

  seguir: (ctx) => proximaPergunta(ctx),

  responder_nome(ctx) {
    const nome = limparNome(ctx.valor);
    if (!nome) return tela('nome', texto('Escreva só o seu nome, por favor.'));
    ctx.carrinho.nome = nome;
    return proximaPergunta(ctx);
  },

  // Um ou mais dados escritos de uma vez, em qualquer ordem
  responder_dados(ctx) {
    const { carrinho, negocio, agora } = ctx;
    const perguntado = ctx.estado === 'dados';
    const lido = lerDados(ctx.valor, negocio, agora, {
      faltaNome: perguntado && !nomeDoCliente(ctx),
      faltaEndereco: perguntado && carrinho.entrega === 'entrega' && !carrinho.endereco,
    });
    if (Object.keys(lido).length === 0) {
      return ctx.estado === 'carrinho' ? telaCarrinho(ctx, 'Não entendi 😅') : proximaPergunta(ctx, 'Não entendi 😅');
    }

    const avisos = [];
    carrinho.nome = limparNome(lido.nome) || carrinho.nome;
    const entrega = lido.entrega ?? (lido.bairro || lido.endereco ? 'entrega' : undefined);
    if (entrega && !tiposDeEntrega(ctx).includes(entrega)) {
      avisos.push(entrega === 'entrega' ? 'Não fazemos entrega, só retirada na loja.' : 'Só trabalhamos com entrega.');
    } else if (entrega) {
      carrinho.entrega = entrega;
    }
    if (lido.bairro) carrinho.bairro = lido.bairro;
    if (lido.endereco) {
      if (lido.endereco.length >= 5 && lido.endereco.length <= 120) carrinho.endereco = lido.endereco;
      else avisos.push('Preciso da rua e do número, em até 120 letras.');
    }
    if (lido.dia || lido.hora) {
      carrinho.dia = lido.dia ?? carrinho.dia ?? primeiroDiaCom(ctx, lido.hora);
      if (lido.hora) carrinho.quando = `${carrinho.dia}T${lido.hora}`;
      else delete carrinho.quando;
    }
    return proximaPergunta(ctx, avisos.join(' '));
  },

  responder_entrega(ctx) {
    ctx.carrinho.entrega = ctx.valor; // proximaPergunta confere se o negócio aceita
    return proximaPergunta(ctx);
  },

  responder_dia(ctx) {
    const aviso = conferirCarrinho(ctx);
    if (ctx.carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);
    delete ctx.carrinho.quando;
    return perguntarHora(ctx, ctx.valor, aviso);
  },

  responder_hora(ctx) {
    const { carrinho, negocio } = ctx;
    const aviso = conferirCarrinho(ctx);
    if (carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);
    const doBotao = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ctx.valor);
    const quando = doBotao ? ctx.valor : `${carrinho.dia}T${lerHora(ctx.valor)}`;
    const problema = problemaDoHorario(negocio, quando, prazoMinimo(ctx));
    if (problema) return perguntarHora(ctx, quando.slice(0, 10), juntar(aviso, problema));
    carrinho.dia = quando.slice(0, 10);
    carrinho.quando = quando;
    return proximaPergunta(ctx, aviso);
  },

  alterar(ctx) {
    const aviso = conferirCarrinho(ctx);
    if (ctx.carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);
    return tela('resumo', lista(juntar(aviso, 'O que você quer alterar?'), [
      ['alterar_itens:1', 'Quantidades'],
      ['cats:1', 'Adicionar mais itens'],
      ['trocar:nome', 'Nome'],
      ['trocar:entrega', 'Entrega ou retirada'],
      ['trocar:quando', 'Dia e horário'],
      ['limpar', 'Cancelar pedido'],
      ['finalizar', 'Voltar ao resumo'],
    ]));
  },

  alterar_itens(ctx) {
    const aviso = conferirCarrinho(ctx);
    if (ctx.carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);
    const opcoes = contaDe(ctx).linhas.map(({ id, nome, qtd, subtotal }) => [`mudar:${id}`, nome, `${qtd}x: ${dinheiro(subtotal)}`]);
    return tela('carrinho', listaPaginada(juntar(aviso, 'Qual item?'), opcoes, ctx.pagina, (p) => `alterar_itens:${p}`, ['carrinho', 'Voltar ao carrinho']));
  },

  pedir_nova_quantidade(ctx) {
    const item = produtoDe(ctx);
    if (!item || !ctx.carrinho.itens?.some(({ id }) => id === item.id)) return telaCarrinho(ctx, 'Esse item não está mais no carrinho.');
    ctx.carrinho.pendente = item.id;
    return perguntarNovaQuantidade(item);
  },

  mudar_quantidade(ctx) {
    const { carrinho } = ctx;
    const item = produtoDe(ctx);
    const linha = carrinho.itens?.find(({ id }) => id === ctx.produto);
    if (!item || !linha) return telaCarrinho(ctx, 'Esse item não está mais no carrinho.');
    if (ctx.valor === 'remover') {
      carrinho.itens = carrinho.itens.filter((outra) => outra !== linha);
      return telaCarrinho(ctx, `Removido: ${item.nome}.`);
    }
    const quantidade = lerQuantidade(ctx.valor);
    if (!quantidade) return perguntarNovaQuantidade(item, QUANTIDADE_INVALIDA);
    linha.qtd = quantidade;
    return telaCarrinho(ctx, `Agora são ${quantidade}x ${item.nome}.`);
  },

  trocar(ctx) {
    const aviso = conferirCarrinho(ctx);
    if (ctx.carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);
    if (ctx.valor === 'nome') return tela('nome', texto(juntar(aviso, 'Qual nome coloco no pedido?')));
    if (ctx.valor === 'quando') return perguntarDia(ctx, aviso);
    if (ctx.valor === 'entrega') for (const campo of ['entrega', 'bairro', 'endereco']) delete ctx.carrinho[campo];
    return proximaPergunta(ctx, aviso);
  },

  confirmar(ctx) {
    const { carrinho, negocio, agora } = ctx;
    const [totalVisto, tipoVisto, ...resto] = ctx.valor.split(':');
    const quando = resto.join(':');
    const conferido = proximaPergunta(ctx); // refaz todas as conferências
    if (conferido.estado !== 'resumo') return conferido;

    const tipo = carrinho.entrega ?? 'retirada';
    const { linhas, taxa, total } = contaDe(ctx);
    const mudou = String(total) !== totalVisto || tipo !== tipoVisto || (carrinho.quando ?? quando) !== quando;
    const problema = problemaDoHorario(negocio, quando, prazoMinimo(ctx));
    if (mudou || problema) return proximaPergunta(ctx, problema || 'O pedido mudou. Confira de novo, por favor.');

    const fuso = agora.match(/(Z|[+-]\d{2}:\d{2})$/)[0];
    const solicitacao = {
      tipo: 'pedido',
      telefone: ctx.telefone,
      nome: nomeDoCliente(ctx),
      itens_json: linhas.map(({ id, nome, unidade, qtd, preco, subtotal }) => ({ id, nome, unidade, quantidade: qtd, preco: preco / 100, subtotal: subtotal / 100 })),
      total: total / 100,
      entrega_tipo: tipo,
      endereco: ondeEntregar(carrinho),
      data_hora_desejada: `${quando}:00${fuso}`,
      origem: 'basico',
      canal: ctx.canal,
      observacoes: taxa > 0 ? `Taxa de entrega: ${dinheiro(taxa)}` : null,
      chave: chaveDoEnvio(ctx, [linhas.map(({ id, qtd, preco }) => [id, qtd, preco]), tipo, ondeEntregar(carrinho), quando]),
    };
    ctx.carrinho = {};
    return {
      ...tela('menu', texto(juntar('Recebemos o seu pedido! 🎉', 'Agora uma pessoa da equipe confere se está tudo disponível e te responde por aqui. *O pedido só vale depois dessa confirmação.*', negocio.textos.despedida))),
      solicitacao,
    };
  },

  ...TELAS_DA_RESERVA,
};

function montar({ telefone, mensagem, sessao, agora }, { decisao, dados, negocio, ocupadas = [] }) {
  const canal = mensagem.canal ?? 'whatsapp';
  const ctx = { ...decisao, telefone, canal, nome_perfil: mensagem.nome_perfil, agora, negocio, dados, ocupadas, carrinho: carrinhoDaSessao(sessao, agora) };
  // A vaga que este mesmo envio já pegou (caiu algo depois de gravar) não conta como de outro
  ctx.ocupadas = ocupadas.filter(({ marca }) => !marca || marca !== ctx.carrinho.marca);
  const { estado, resposta, solicitacao = null, atendente: chamou } = TELAS[decisao.acao](ctx);
  const { carrinho } = ctx;
  if ((carrinho.itens?.length > 0 || carrinho.reserva) && !carrinho.marca) carrinho.marca = agora;
  // Quem estava com uma pessoa e voltou a mexer no menu sai do modo humano
  const atendente = chamou ?? (sessao?.humano && decisao.acao !== 'silencio' ? 'liberar' : null);
  // "respostas" é uma lista por contrato, mas sai sempre com uma só (economia),
  // ou nenhuma quando uma pessoa está atendendo
  return { respostas: resposta ? [resposta] : [], solicitacao, atendente, nova_sessao: { telefone, estado, carrinho } };
}

module.exports = { decidir, montar, LIMITE }; // @so-testes
