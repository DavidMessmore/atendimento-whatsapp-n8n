// Motor do menu: decide o que responder a cada mensagem do cliente.
//
// Trabalha em dois passos, porque no meio deles o n8n busca os dados:
//   1. decidir(entrada)          -> o que o cliente quer e qual consulta fazer
//   2. montar(entrada, resultado) -> as respostas, a nova sessão e, no fim do
//                                    pedido, a solicitação a gravar
//
// Aqui não há acesso a banco nem a WhatsApp: só entra e sai informação.
// É isso que permite testar tudo com "node --test". As contas (dinheiro e
// horários) ficam em calculos.js.
const { normalizar, cortar, lerQuantidade, lerHora, dinheiro, calcularPedido, estaAberto, primeiroMomento, horariosDoDia, diasDisponiveis, problemaDoHorario, nomeDoDia } = require('./calculos.js'); // @so-testes

const MINUTOS_DE_SESSAO = 30;
const MAXIMO_DE_ITENS = 20; // itens diferentes no carrinho, para o resumo caber numa mensagem

// Limites das mensagens do WhatsApp (conferidos em dez/2026)
const LIMITE = { opcoes: 10, botoes: 3, tituloOpcao: 24, descricaoOpcao: 72, tituloBotao: 20, textoComOpcoes: 1024, texto: 4096 };

// Cada item do menu principal leva ao id que o clique devolve
const ACOES_DO_MENU = {
  ver_cardapio: 'cats:1',
  fazer_pedido: 'cats:1:pedido',
  cardapio_completo: 'link',
  duvidas: 'duvidas:1',
  atendente: 'atendente',
};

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
function tela(estado, ...respostas) {
  return { estado, respostas };
}

// ---------- Passo 1: o que o cliente quer? ----------

function sessaoVale(sessao, agora) {
  if (!sessao?.atualizado_em) return false;
  return new Date(agora) - new Date(sessao.atualizado_em) < MINUTOS_DE_SESSAO * 60 * 1000;
}

function carrinhoDaSessao(sessao, agora) {
  return JSON.parse(JSON.stringify((sessaoVale(sessao, agora) && sessao.carrinho) || {}));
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
    case 'add': return { acao: 'pedir_quantidade', produto: tudo };
    case 'qtd': return { acao: 'adicionar', produto: semPrimeiro, valor: resto[0] };
    case 'carrinho': return { acao: 'carrinho' };
    case 'limpar': return { acao: 'cancelar' };
    case 'mudar': return { acao: 'pedir_nova_quantidade', produto: tudo };
    case 'remover': return { acao: 'mudar_quantidade', produto: tudo, valor: 'remover' };
    // fechamento do pedido
    case 'finalizar': return { acao: 'seguir' };
    case 'entrega': return { acao: 'responder_entrega', valor: tudo };
    case 'bairros': return { acao: 'seguir', pagina };
    case 'bairro': return { acao: 'responder_bairro', valor: tudo };
    case 'outro_bairro': return { acao: 'bairro_nao_atendido' };
    case 'dias': return { acao: 'responder_dia', valor: '' };
    case 'dia': return { acao: 'responder_dia', valor: tudo };
    case 'horas': return { acao: 'responder_dia', valor: semPrimeiro, pagina };
    case 'hora': return { acao: 'responder_hora', valor: tudo };
    case 'alterar': return { acao: 'alterar' };
    case 'alterar_itens': return { acao: 'alterar_itens', pagina };
    case 'trocar': return { acao: 'trocar', valor: tudo };
    case 'confirmar': return { acao: 'confirmar', valor: tudo };
    default: return { acao: 'nao_entendi' };
  }
}

// Quando o bot fez uma pergunta, o texto do cliente é a resposta dela
function lerResposta(estado, escrito, carrinho) {
  switch (estado) {
    case 'quantidade': return { acao: 'adicionar', produto: carrinho.pendente, valor: escrito };
    case 'nova_quantidade': return { acao: 'mudar_quantidade', produto: carrinho.pendente, valor: escrito };
    case 'nome': return { acao: 'responder_nome', valor: escrito };
    case 'endereco': return { acao: 'responder_endereco', valor: escrito };
    case 'hora': return { acao: 'responder_hora', valor: escrito };
    // Aqui a resposta é por botão: repete a pergunta
    case 'entrega':
    case 'bairro':
    case 'dia':
    case 'resumo': return { acao: 'seguir', aviso: 'Não entendi 😅 Escolha uma das opções.' };
    default: return { acao: 'nao_entendi' };
  }
}

function decidir({ mensagem, sessao, agora }) {
  const carrinho = carrinhoDaSessao(sessao, agora);
  let decisao;
  if (mensagem.id_do_botao) {
    decisao = lerId(mensagem.id_do_botao);
  } else {
    const palavra = PALAVRAS_CHAVE.get(normalizar(mensagem.texto));
    if (palavra === 'atendente') decisao = lerId('atendente');
    else if (!sessaoVale(sessao, agora)) decisao = { acao: 'boas_vindas' };
    else if (palavra === 'cancelar') decisao = { acao: 'cancelar' };
    else if (palavra) decisao = lerId(palavra);
    else decisao = lerResposta(sessao.estado, String(mensagem.texto ?? '').trim(), carrinho);
  }
  if (decisao.consulta) return { ...decisao, ids: [] };

  // Nas telas de carrinho, busca os itens dele (e o produto em questão) para
  // usar sempre preço e disponibilidade de agora
  const ids = [...new Set([decisao.produto, ...(carrinho.itens ?? []).map(({ id }) => id)])].filter(Boolean);
  return { ...decisao, ids, consulta: ids.length > 0 ? 'buscar_itens' : 'nenhuma' };
}

// ---------- Passo 2: montar a resposta ----------
// Cada tela recebe o contexto: { telefone, agora, negocio, dados, carrinho }
// mais o que foi decidido no passo 1. Elas podem alterar ctx.carrinho.

function menuPrincipal(ctx, conteudo) {
  const { negocio, carrinho } = ctx;
  const opcoes = negocio.menu_principal
    .filter(({ acao }) => acao !== 'cardapio_completo' || negocio.cardapio_url)
    .map(({ acao, titulo }) => {
      if (!Object.hasOwn(ACOES_DO_MENU, acao)) throw new Error(`negocio.json: ação desconhecida no menu_principal: "${acao}"`);
      return [ACOES_DO_MENU[acao], titulo];
    });
  const quantos = carrinho.itens?.length ?? 0;
  if (quantos > 0) opcoes.unshift(['carrinho', `Ver carrinho (${quantos})`]);
  return tela('menu', lista(conteudo, opcoes));
}

const produtoDe = (ctx) => ctx.dados.find(({ id }) => id === ctx.produto);
const semProduto = (ctx) => menuPrincipal(ctx, 'Esse item não está disponível agora. Escolha uma opção:');

// Calcula o pedido e tira do carrinho o que ficou indisponível
function conferirCarrinho(ctx) {
  const conta = calcularPedido(ctx.carrinho, ctx.dados, ctx.negocio);
  ctx.carrinho.itens = conta.linhas.map(({ id, qtd }) => ({ id, qtd }));
  const aviso = conta.indisponiveis > 0 ? 'Um ou mais itens ficaram indisponíveis e saíram do carrinho.' : '';
  return { conta, aviso };
}

function textoDosItens(linhas) {
  return linhas.map(({ qtd, nome, subtotal }) => `${qtd}x ${nome}: ${dinheiro(subtotal)}`).join('\n');
}

function telaCarrinho(ctx, aviso) {
  const { conta, aviso: saiu } = conferirCarrinho(ctx);
  delete ctx.carrinho.pendente;
  if (conta.linhas.length === 0) return menuPrincipal(ctx, juntar(aviso, saiu, 'Seu carrinho está vazio. Escolha uma opção:'));
  return tela(
    'carrinho',
    texto(juntar(aviso, saiu, `*Seu carrinho*\n${textoDosItens(conta.linhas)}`, `Subtotal: ${dinheiro(conta.subtotal)}`)),
    botoes('O que deseja fazer?', [['cats:1', 'Continuar comprando'], ['finalizar', 'Finalizar'], ['limpar', 'Limpar']]),
  );
}

function perguntarQuantidade(item, aviso) {
  return tela('quantidade', botoes(
    juntar(aviso, `Quantos de *${item.nome}*? (preço por ${item.unidade})\nToque num botão ou digite o número.`),
    [1, 2, 3].map((n) => [`qtd:${n}:${item.id}`, String(n)]),
  ));
}

function perguntarNovaQuantidade(item, aviso) {
  return tela('nova_quantidade', botoes(
    juntar(aviso, `Digite a nova quantidade de *${item.nome}*.`),
    [[`remover:${item.id}`, 'Remover item'], ['alterar_itens:1', 'Voltar']],
  ));
}

const QUANTIDADE_INVALIDA = 'Preciso de um número inteiro de 1 a 999.';

// Faz a próxima pergunta que falta para fechar o pedido. Quando não falta
// nada, mostra o resumo. Alterar um dado é só apagá-lo e chamar esta função.
function proximaPergunta(ctx, avisoInicial) {
  const { negocio, agora, carrinho } = ctx;
  const { aviso: saiu } = conferirCarrinho(ctx);
  let aviso = juntar(avisoInicial, saiu);
  if (carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);

  if (!carrinho.nome) return tela('nome', texto(juntar(aviso, 'Qual é o seu nome?')));

  const tipos = negocio.entrega?.tipos ?? ['retirada'];
  if (tipos.length === 1) [carrinho.entrega] = tipos;
  if (!tipos.includes(carrinho.entrega)) {
    const titulos = { retirada: 'Retirar na loja', entrega: 'Receber em casa' };
    return tela('entrega', botoes(juntar(aviso, 'Como prefere receber?'), tipos.map((tipo) => [`entrega:${tipo}`, titulos[tipo] ?? tipo])));
  }

  if (carrinho.entrega === 'entrega') {
    const taxas = negocio.entrega.taxa_por_bairro ?? {};
    const bairros = Object.keys(taxas);
    if (bairros.length > 0 && !bairros.includes(carrinho.bairro)) {
      const opcoes = bairros.map((bairro) => [`bairro:${bairro}`, bairro, `Taxa: ${dinheiro(Math.round(taxas[bairro] * 100))}`]);
      return tela('bairro', listaPaginada(juntar(aviso, 'Qual é o seu bairro?'), opcoes, ctx.pagina, (p) => `bairros:${p}`, ['outro_bairro', 'Outro bairro']));
    }
    if (!carrinho.endereco) return tela('endereco', texto(juntar(aviso, 'Qual é o endereço? Escreva rua, número e, se tiver, complemento.')));
  }

  const { linhas } = calcularPedido(carrinho, ctx.dados, negocio);
  const minimo = primeiroMomento(negocio, linhas, agora);
  if (carrinho.quando) {
    const problema = problemaDoHorario(negocio, carrinho.quando, minimo);
    if (problema) {
      delete carrinho.quando;
      aviso = juntar(aviso, problema);
    }
  }
  if (!carrinho.quando) return perguntarDia(ctx, minimo, aviso);
  return telaResumo(ctx, aviso);
}

function perguntarDia(ctx, minimo, aviso) {
  const dias = diasDisponiveis(ctx.negocio, minimo);
  if (dias.length === 0) return menuPrincipal(ctx, juntar(aviso, 'Não encontrei um horário livre para este pedido. Fale com um atendente, por favor.'));
  const prazo = Math.max(...calcularPedido(ctx.carrinho, ctx.dados, ctx.negocio).linhas.map((linha) => linha.antecedencia_horas));
  const explicacao = prazo > 0 && `Este pedido precisa de ${prazo} horas de antecedência.`;
  return tela('dia', lista(juntar(aviso, explicacao, 'Para qual dia?'), dias.map((dia) => [`dia:${dia}`, nomeDoDia(dia, ctx.agora)])));
}

function perguntarHora(ctx, dia, aviso) {
  const minimo = primeiroMomento(ctx.negocio, calcularPedido(ctx.carrinho, ctx.dados, ctx.negocio).linhas, ctx.agora);
  const horas = /^\d{4}-\d{2}-\d{2}$/.test(dia) ? horariosDoDia(ctx.negocio, dia, minimo) : [];
  if (horas.length === 0) return proximaPergunta(ctx, juntar(aviso, dia && 'Esse dia não tem mais horário.'));
  ctx.carrinho.dia = dia;
  return tela('hora', listaPaginada(
    juntar(aviso, `${nomeDoDia(dia, ctx.agora)}: qual horário? Escolha na lista ou digite, por exemplo, ${horas[0].slice(11)}.`),
    horas.map((hora) => [`hora:${hora}`, hora.slice(11)]),
    ctx.pagina,
    (p) => `horas:${p}:${dia}`,
    ['dias', 'Outro dia'],
  ));
}

function ondeEntregar({ entrega, bairro, endereco }) {
  return entrega === 'entrega' ? [endereco, bairro].filter(Boolean).join(' - ') : null;
}

function telaResumo(ctx, aviso) {
  const { carrinho, agora } = ctx;
  const { linhas, subtotal, taxa, total } = calcularPedido(carrinho, ctx.dados, ctx.negocio);
  const entrega = carrinho.entrega === 'entrega';
  const resumo = juntar(
    aviso,
    `*Resumo do pedido*\n${textoDosItens(linhas)}`,
    entrega ? `Subtotal: ${dinheiro(subtotal)}\nTaxa de entrega: ${dinheiro(taxa)}\n*Total: ${dinheiro(total)}*` : `*Total: ${dinheiro(total)}*`,
    [
      `Nome: ${carrinho.nome}`,
      entrega ? `Entregar em: ${ondeEntregar(carrinho)}` : 'Retirar na loja',
      `Quando: ${nomeDoDia(carrinho.quando, agora)}, às ${carrinho.quando.slice(11)}`,
    ].join('\n'),
  );
  // O total vai no botão: se o preço mudar antes do clique, o cliente vê de novo
  return tela('resumo', texto(resumo), botoes('Está tudo certo?', [[`confirmar:${total}`, 'Confirmar'], ['alterar', 'Alterar'], ['limpar', 'Cancelar']]));
}

const TELAS = {
  boas_vindas(ctx) {
    const { boas_vindas, privacidade, fora_do_horario } = ctx.negocio.textos;
    return menuPrincipal(ctx, juntar(boas_vindas, !estaAberto(ctx.negocio, ctx.agora) && fora_do_horario, privacidade));
  },

  menu: (ctx) => menuPrincipal(ctx, 'Escolha uma opção:'),

  nao_entendi: (ctx) => menuPrincipal(ctx, 'Não entendi 😅 Escolha uma opção:'),

  categorias(ctx) {
    if (ctx.dados.length === 0) return menuPrincipal(ctx, 'Não temos itens disponíveis agora. Posso ajudar com outra coisa?');
    const opcoes = ctx.dados.map(({ categoria }) => [`cat:1:${categoria}`, categoria]);
    return tela('categorias', listaPaginada('Escolha uma categoria:', opcoes, ctx.pagina, (p) => `cats:${p}`, ['menu', 'Menu principal']));
  },

  itens(ctx) {
    const { dados, argumento } = ctx;
    if (dados.length === 0) return menuPrincipal(ctx, 'Essa categoria não tem itens disponíveis agora. Posso ajudar com outra coisa?');
    const opcoes = dados.map((item) => [
      `item:${item.id}`,
      item.nome,
      [dinheiro(Math.round(item.preco * 100)), item.descricao].filter(Boolean).join(' · '),
    ]);
    return tela('itens', listaPaginada(`${argumento}: escolha um item.`, opcoes, ctx.pagina, (p) => `cat:${p}:${argumento}`, ['cats:1', 'Voltar às categorias']));
  },

  item(ctx) {
    const item = produtoDe(ctx);
    if (!item) return menuPrincipal(ctx, 'Não encontrei esse item. Escolha uma opção:');
    const conteudo = [
      `*${item.nome}*`,
      `${dinheiro(Math.round(item.preco * 100))} / ${item.unidade}`,
      item.descricao,
      item.alergenicos_ou_obs,
      item.antecedencia_horas > 0 && `Encomendar com ${item.antecedencia_horas} horas de antecedência.`,
      !item.disponivel && 'Indisponível no momento.',
    ].filter(Boolean).join('\n');
    const opcoes = [[`cat:1:${item.categoria}`, 'Voltar'], ['menu', 'Menu principal']];
    if (item.disponivel) opcoes.unshift([`add:${item.id}`, 'Adicionar']);
    return tela('item', botoes(conteudo, opcoes));
  },

  duvidas(ctx) {
    if (ctx.dados.length === 0) return menuPrincipal(ctx, 'Ainda não temos respostas prontas. Posso ajudar com outra coisa?');
    const opcoes = ctx.dados.map(({ pergunta_curta }) => [`duvida:${pergunta_curta}`, pergunta_curta]);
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

  // Na Fase 5 esta opção passa a chamar uma pessoa de verdade.
  atendente: () => tela('menu', botoes('O atendimento por uma pessoa ainda não está ligado nesta versão de teste.', [['menu', 'Menu principal']])),

  // ----- Carrinho -----

  carrinho: (ctx) => telaCarrinho(ctx),

  pedir_quantidade(ctx) {
    const item = produtoDe(ctx);
    if (!item?.disponivel) return semProduto(ctx);
    ctx.carrinho.pendente = item.id;
    return perguntarQuantidade(item);
  },

  adicionar(ctx) {
    const { carrinho } = ctx;
    const item = produtoDe(ctx);
    if (!item?.disponivel) return semProduto(ctx);
    const quantidade = lerQuantidade(ctx.valor);
    carrinho.itens ??= [];
    const existente = carrinho.itens.find(({ id }) => id === item.id);
    if (!quantidade || (existente?.qtd ?? 0) + quantidade > 999) {
      carrinho.pendente = item.id;
      return perguntarQuantidade(item, QUANTIDADE_INVALIDA + (existente ? ` Você já tem ${existente.qtd} no carrinho.` : ''));
    }
    if (existente) existente.qtd += quantidade;
    else if (carrinho.itens.length >= MAXIMO_DE_ITENS) return telaCarrinho(ctx, `O carrinho aceita até ${MAXIMO_DE_ITENS} itens diferentes.`);
    else carrinho.itens.push({ id: item.id, qtd: quantidade });
    return telaCarrinho(ctx, `Adicionado: ${quantidade}x ${item.nome}.`);
  },

  cancelar(ctx) {
    const tinha = ctx.carrinho.itens?.length > 0;
    ctx.carrinho = {};
    return menuPrincipal(ctx, tinha ? 'Pronto, limpei o carrinho. Posso ajudar com outra coisa?' : 'Escolha uma opção:');
  },

  // ----- Fechamento do pedido -----

  seguir: (ctx) => proximaPergunta(ctx, ctx.aviso),

  responder_nome(ctx) {
    const nome = ctx.valor.replace(/\s+/g, ' ');
    if (!/\p{L}{2}/u.test(nome) || nome.length > 60) return proximaPergunta(ctx, 'Escreva só o seu nome, por favor.');
    ctx.carrinho.nome = nome;
    return proximaPergunta(ctx);
  },

  responder_entrega(ctx) {
    ctx.carrinho.entrega = ctx.valor; // proximaPergunta confere se o negócio aceita
    return proximaPergunta(ctx);
  },

  responder_bairro(ctx) {
    ctx.carrinho.entrega = 'entrega';
    ctx.carrinho.bairro = ctx.valor; // idem
    return proximaPergunta(ctx);
  },

  bairro_nao_atendido(ctx) {
    const opcoes = [['bairros:1', 'Escolher bairro']];
    if (ctx.negocio.entrega?.tipos?.includes('retirada')) opcoes.unshift(['entrega:retirada', 'Retirar na loja']);
    return tela('bairro', botoes('Por enquanto só entregamos nos bairros da lista.', opcoes));
  },

  responder_endereco(ctx) {
    const endereco = ctx.valor.replace(/\s+/g, ' ');
    if (endereco.length < 5 || endereco.length > 200) return proximaPergunta(ctx, 'Preciso do endereço com rua e número.');
    ctx.carrinho.endereco = endereco;
    return proximaPergunta(ctx);
  },

  responder_dia(ctx) {
    delete ctx.carrinho.quando;
    return perguntarHora(ctx, ctx.valor);
  },

  responder_hora(ctx) {
    const { carrinho, negocio, agora } = ctx;
    const doBotao = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(ctx.valor);
    const hora = !doBotao && lerHora(ctx.valor);
    if (!doBotao && !hora) return perguntarHora(ctx, carrinho.dia ?? '', 'Não entendi esse horário.');
    const quando = doBotao ? ctx.valor : `${carrinho.dia}T${hora}`;
    const { linhas } = conferirCarrinho(ctx).conta;
    const problema = problemaDoHorario(negocio, quando, primeiroMomento(negocio, linhas, agora));
    if (problema) return perguntarHora(ctx, quando.slice(0, 10), problema);
    carrinho.quando = quando;
    return proximaPergunta(ctx);
  },

  alterar(ctx) {
    const { aviso } = conferirCarrinho(ctx);
    if (ctx.carrinho.itens.length === 0) return telaCarrinho(ctx, aviso);
    return tela('resumo', lista(juntar(aviso, 'O que você quer alterar?'), [
      ['alterar_itens:1', 'Quantidades'],
      ['cats:1', 'Adicionar mais itens'],
      ['trocar:nome', 'Nome'],
      ['trocar:entrega', 'Entrega ou retirada'],
      ['trocar:quando', 'Dia e horário'],
      ['finalizar', 'Voltar ao resumo'],
    ]));
  },

  alterar_itens(ctx) {
    const { conta, aviso } = conferirCarrinho(ctx);
    if (conta.linhas.length === 0) return telaCarrinho(ctx, aviso);
    const opcoes = conta.linhas.map(({ id, nome, qtd, subtotal }) => [`mudar:${id}`, nome, `${qtd}x: ${dinheiro(subtotal)}`]);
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
    const campos = { nome: ['nome'], entrega: ['entrega', 'bairro', 'endereco'], quando: ['quando', 'dia'] };
    if (Object.hasOwn(campos, ctx.valor)) for (const campo of campos[ctx.valor]) delete ctx.carrinho[campo];
    return proximaPergunta(ctx);
  },

  confirmar(ctx) {
    const { carrinho, agora } = ctx;
    const resumo = proximaPergunta(ctx); // refaz todas as conferências
    if (resumo.estado !== 'resumo') return resumo;
    const { linhas, taxa, total } = calcularPedido(carrinho, ctx.dados, ctx.negocio);
    if (String(total) !== ctx.valor) return telaResumo(ctx, 'O valor do pedido mudou. Confira de novo, por favor.');

    const fuso = agora.match(/(Z|[+-]\d{2}:\d{2})$/)[0];
    const solicitacao = {
      tipo: 'pedido',
      telefone: ctx.telefone,
      nome: carrinho.nome,
      itens_json: linhas.map(({ id, nome, unidade, qtd, preco, subtotal }) => ({ id, nome, unidade, quantidade: qtd, preco: preco / 100, subtotal: subtotal / 100 })),
      total: total / 100,
      entrega_tipo: carrinho.entrega,
      endereco: ondeEntregar(carrinho),
      data_hora_desejada: `${carrinho.quando}:00${fuso}`,
      origem: 'basico',
      observacoes: taxa > 0 ? `Taxa de entrega: ${dinheiro(taxa)}` : null,
    };
    ctx.carrinho = {};
    return {
      ...tela('menu', texto(juntar('Recebemos o seu pedido! Uma pessoa da equipe vai conferir, e já já confirmamos por aqui.', ctx.negocio.textos.despedida))),
      solicitacao,
    };
  },
};

function montar({ telefone, sessao, agora }, { decisao, dados, negocio }) {
  const ctx = { ...decisao, telefone, agora, negocio, dados, carrinho: carrinhoDaSessao(sessao, agora) };
  const { estado, respostas, solicitacao = null } = TELAS[decisao.acao](ctx);
  return { respostas, solicitacao, nova_sessao: { telefone, estado, carrinho: ctx.carrinho } };
}

module.exports = { decidir, montar, LIMITE }; // @so-testes
