// Motor do menu: decide o que responder a cada mensagem do cliente.
//
// Trabalha em dois passos, porque no meio deles o n8n busca os dados:
//   1. decidir(entrada)          -> o que o cliente quer e qual consulta fazer
//   2. montar(entrada, resultado) -> as respostas e a nova sessão
//
// Aqui não há acesso a banco nem a WhatsApp: só entra e sai informação.
// É isso que permite testar tudo com "node --test".

const MINUTOS_DE_SESSAO = 30;

// Limites das mensagens interativas do WhatsApp (conferidos em dez/2026)
const LIMITE = { opcoes: 10, botoes: 3, tituloOpcao: 24, descricaoOpcao: 72, tituloBotao: 20, texto: 1024 };

// Cada item do menu principal leva ao id que o clique devolve
const ACOES_DO_MENU = {
  ver_cardapio: 'cats:1',
  fazer_pedido: 'cats:1',
  cardapio_completo: 'link',
  duvidas: 'duvidas:1',
  atendente: 'atendente',
};

const PALAVRAS_CHAVE = { menu: 'menu', cancelar: 'menu', atendente: 'atendente' };

// ---------- Ajudantes ----------

// "  Atendênte " -> "atendente"
function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

function cortar(texto, maximo) {
  const letras = Array.from(String(texto));
  return letras.length <= maximo ? letras.join('') : `${letras.slice(0, maximo - 1).join('').trimEnd()}…`;
}

// 1234.5 -> "R$ 1.234,50"
function dinheiro(valor) {
  const [inteiro, centavos] = Number(valor).toFixed(2).split('.');
  return `R$ ${inteiro.replace(/\B(?=(\d{3})+$)/g, '.')},${centavos}`;
}

// Divide uma lista em páginas, deixando espaço para "Ver mais" e para o "voltar"
function paginar(itens, pagina) {
  const maximo = LIMITE.opcoes - 1; // 1 vaga é sempre do "voltar"
  if (itens.length <= maximo) return { itens, proxima: null };
  const porPagina = maximo - 1; // outra vaga para o "Ver mais"
  const ultima = Math.ceil(itens.length / porPagina);
  const atual = Math.min(Math.max(pagina, 1), ultima);
  return {
    itens: itens.slice((atual - 1) * porPagina, atual * porPagina),
    proxima: atual < ultima ? atual + 1 : null,
  };
}

// ---------- Tipos de resposta ----------

function texto(conteudo) {
  return { tipo: 'texto', texto: cortar(conteudo, LIMITE.texto) };
}

function botoes(conteudo, opcoes) {
  return {
    tipo: 'botoes',
    texto: cortar(conteudo, LIMITE.texto),
    botoes: opcoes.slice(0, LIMITE.botoes).map(([id, titulo]) => ({ id, titulo: cortar(titulo, LIMITE.tituloBotao) })),
  };
}

function lista(conteudo, opcoes) {
  return {
    tipo: 'lista',
    texto: cortar(conteudo, LIMITE.texto),
    botao: 'Ver opções',
    opcoes: opcoes.slice(0, LIMITE.opcoes).map(([id, titulo, descricao]) => ({
      id,
      titulo: cortar(titulo, LIMITE.tituloOpcao),
      ...(descricao ? { descricao: cortar(descricao, LIMITE.descricaoOpcao) } : {}),
    })),
  };
}

function menuPrincipal(negocio, conteudo) {
  const opcoes = negocio.menu_principal
    .filter(({ acao }) => acao !== 'cardapio_completo' || negocio.cardapio_url)
    .map(({ acao, titulo }) => {
      if (!ACOES_DO_MENU[acao]) throw new Error(`negocio.json: ação desconhecida no menu_principal: "${acao}"`);
      return [ACOES_DO_MENU[acao] + (acao === 'fazer_pedido' ? ':pedido' : ''), titulo];
    });
  return lista(conteudo, opcoes);
}

// ---------- Passo 1: o que o cliente quer? ----------

function sessaoVale(sessao, agora) {
  if (!sessao?.atualizado_em) return false;
  return new Date(agora) - new Date(sessao.atualizado_em) < MINUTOS_DE_SESSAO * 60 * 1000;
}

// Os ids dos botões guardam tudo que é preciso ("cat:2:Pães" = página 2 de
// Pães). Por isso um botão antigo, lá de cima da conversa, continua funcionando.
function lerId(id) {
  const [tipo, ...resto] = String(id).split(':');
  const pagina = Number.parseInt(resto[0], 10) || 1;
  switch (tipo) {
    case 'menu':
      return { acao: 'menu', consulta: 'nenhuma' };
    case 'cats':
      return { acao: 'categorias', consulta: 'listar_categorias', pagina };
    case 'cat':
      return { acao: 'itens', consulta: 'listar_itens', pagina, argumento: resto.slice(1).join(':') };
    case 'item':
      return { acao: 'item', consulta: 'buscar_item', argumento: resto.join(':') };
    case 'duvidas':
      return { acao: 'duvidas', consulta: 'respostas_frequentes', pagina };
    case 'duvida':
      return { acao: 'duvida', consulta: 'respostas_frequentes', argumento: resto.join(':') };
    case 'link':
      return { acao: 'link', consulta: 'nenhuma' };
    case 'atendente':
      return { acao: 'atendente', consulta: 'nenhuma' };
    default:
      return { acao: 'nao_entendi', consulta: 'nenhuma' };
  }
}

function decidir({ mensagem, sessao, agora }) {
  if (mensagem.id_do_botao) return lerId(mensagem.id_do_botao);

  const palavra = PALAVRAS_CHAVE[normalizar(mensagem.texto)];
  if (palavra === 'atendente') return lerId('atendente');
  if (!sessaoVale(sessao, agora)) return { acao: 'boas_vindas', consulta: 'nenhuma' };
  return lerId(palavra ?? 'nao_entendi');
}

// ---------- Passo 2: montar a resposta ----------

const TELAS = {
  boas_vindas({ negocio }) {
    const { boas_vindas, privacidade } = negocio.textos;
    const conteudo = [boas_vindas, privacidade].filter(Boolean).join('\n\n');
    return ['menu', menuPrincipal(negocio, conteudo)];
  },

  menu({ negocio }) {
    return ['menu', menuPrincipal(negocio, 'Escolha uma opção:')];
  },

  nao_entendi({ negocio }) {
    return ['menu', menuPrincipal(negocio, 'Não entendi 😅 Escolha uma opção:')];
  },

  categorias({ negocio, dados, pagina }) {
    if (dados.length === 0) return ['menu', menuPrincipal(negocio, 'Não temos itens disponíveis agora. Posso ajudar com outra coisa?')];
    const parte = paginar(dados, pagina);
    const opcoes = parte.itens.map(({ categoria }) => [`cat:1:${categoria}`, categoria]);
    if (parte.proxima) opcoes.push([`cats:${parte.proxima}`, 'Ver mais']);
    opcoes.push(['menu', 'Menu principal']);
    return ['categorias', lista('Escolha uma categoria:', opcoes)];
  },

  itens({ negocio, dados, pagina, argumento }) {
    if (dados.length === 0) return ['menu', menuPrincipal(negocio, 'Essa categoria não tem itens disponíveis agora. Posso ajudar com outra coisa?')];
    const parte = paginar(dados, pagina);
    const opcoes = parte.itens.map((item) => [
      `item:${item.id}`,
      item.nome,
      [dinheiro(item.preco), item.descricao].filter(Boolean).join(' · '),
    ]);
    if (parte.proxima) opcoes.push([`cat:${parte.proxima}:${argumento}`, 'Ver mais']);
    opcoes.push(['cats:1', 'Voltar às categorias']);
    return ['itens', lista(`${argumento}: escolha um item.`, opcoes)];
  },

  item({ negocio, dados }) {
    const [item] = dados;
    if (!item) return ['menu', menuPrincipal(negocio, 'Não encontrei esse item. Escolha uma opção:')];
    const prazo = item.antecedencia_horas > 0 && `Encomendar com ${item.antecedencia_horas} horas de antecedência.`;
    const conteudo = [
      `*${item.nome}*`,
      `${dinheiro(item.preco)} / ${item.unidade}`,
      item.descricao,
      item.alergenicos_ou_obs,
      prazo,
      !item.disponivel && 'Indisponível no momento.',
    ].filter(Boolean).join('\n');
    // O botão "Adicionar" entra na Fase 2, junto com o carrinho.
    return ['item', botoes(conteudo, [[`cat:1:${item.categoria}`, 'Voltar'], ['menu', 'Menu principal']])];
  },

  duvidas({ negocio, dados, pagina }) {
    if (dados.length === 0) return ['menu', menuPrincipal(negocio, 'Ainda não temos respostas prontas. Posso ajudar com outra coisa?')];
    const parte = paginar(dados, pagina);
    const opcoes = parte.itens.map(({ pergunta_curta }) => [`duvida:${pergunta_curta}`, pergunta_curta]);
    if (parte.proxima) opcoes.push([`duvidas:${parte.proxima}`, 'Ver mais']);
    opcoes.push(['menu', 'Menu principal']);
    return ['duvidas', lista('Qual é a sua dúvida?', opcoes)];
  },

  duvida({ negocio, dados, argumento }) {
    const achada = dados.find(({ pergunta_curta }) => pergunta_curta === argumento);
    if (!achada) return ['menu', menuPrincipal(negocio, 'Não encontrei essa resposta. Escolha uma opção:')];
    return ['duvidas', botoes(achada.resposta, [['duvidas:1', 'Outras dúvidas'], ['menu', 'Menu principal']])];
  },

  link({ negocio }) {
    if (!negocio.cardapio_url) return TELAS.menu({ negocio });
    return ['menu', texto(`Aqui está o nosso cardápio completo: ${negocio.cardapio_url}`)];
  },

  // Na Fase 5 esta opção passa a chamar uma pessoa de verdade.
  atendente() {
    return ['menu', botoes('O atendimento por uma pessoa ainda não está ligado nesta versão de teste.', [['menu', 'Menu principal']])];
  },
};

function montar({ telefone, sessao, agora }, { decisao, dados, negocio }) {
  const [estado, ...respostas] = TELAS[decisao.acao]({ negocio, dados, ...decisao });
  const carrinho = sessaoVale(sessao, agora) ? sessao.carrinho ?? {} : {};
  return { respostas, nova_sessao: { telefone, estado, carrinho } };
}

// @so-testes (daqui para baixo não vai para o n8n)
module.exports = { decidir, montar, normalizar, cortar, dinheiro, paginar, LIMITE };
