// Rodar: node --test n8n/code/
const test = require('node:test');
const assert = require('node:assert/strict');
const { decidir, montar, LIMITE } = require('./motor.js');
const padaria = require('../../config/negocios/padaria/negocio.json');

const AGORA = '2026-12-16T15:00:00.000-03:00'; // quarta-feira, padaria aberta
const haMinutos = (min) => new Date(new Date(AGORA) - min * 60000).toISOString();
const sessaoAtiva = { estado: 'menu', carrinho: {}, atualizado_em: haMinutos(5) };

// Faz os dois passos, como o n8n. "dados" é o que a consulta devolveria.
function conversar(mensagem, { dados = [], sessao = sessaoAtiva, negocio = padaria } = {}) {
  const entrada = { telefone: '5500000000001', mensagem, sessao, agora: AGORA };
  const decisao = decidir({ ...entrada, negocio });
  const saida = montar(entrada, { decisao, dados, negocio });
  return { decisao, ...saida, resposta: saida.respostas[0] };
}

const pao = { id: 'PAO02', nome: 'Pão de queijo', categoria: 'Pães', preco: 4.5, unidade: 'un', disponivel: true, descricao: 'Assado na hora', alergenicos_ou_obs: 'Contém leite', antecedencia_horas: 0 };
const varios = (n) => Array.from({ length: n }, (_, i) => ({ ...pao, id: `P${i + 1}`, nome: `Item ${i + 1}` }));

test('primeira mensagem: boas-vindas, privacidade e menu', () => {
  const { resposta, nova_sessao } = conversar({ texto: 'oi' }, { sessao: null });
  assert.equal(resposta.tipo, 'lista');
  assert.ok(resposta.texto.includes(padaria.textos.boas_vindas));
  assert.ok(resposta.texto.includes(padaria.textos.privacidade));
  assert.deepEqual(resposta.opcoes.map((o) => o.titulo), ['Ver cardápio', 'Fazer pedido', 'Dúvidas', 'Falar com atendente']);
  assert.deepEqual(nova_sessao, { telefone: '5500000000001', estado: 'menu', carrinho: {} });
});

test('fora do horário, as boas-vindas avisam', () => {
  assert.ok(!conversar({ texto: 'oi' }, { sessao: null }).resposta.texto.includes('fechados'));
  const fechada = { ...padaria, horario_funcionamento: {} };
  assert.ok(conversar({ texto: 'oi' }, { sessao: null, negocio: fechada }).resposta.texto.includes(padaria.textos.fora_do_horario));
});

test('ids do menu não se repetem (o WhatsApp recusa ids iguais)', () => {
  const ids = conversar({ texto: 'menu' }).resposta.opcoes.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('sessão expira em 30 minutos e perde o carrinho', () => {
  const carrinho = { itens: [{ id: 'PAO02', qtd: 2 }] };
  const viva = conversar({ texto: 'menu' }, { sessao: { carrinho, atualizado_em: haMinutos(29) } });
  assert.equal(viva.decisao.acao, 'menu');
  assert.deepEqual(viva.nova_sessao.carrinho.itens, carrinho.itens);
  const expirada = conversar({ texto: 'menu' }, { sessao: { carrinho, atualizado_em: haMinutos(30) } });
  assert.equal(expirada.decisao.acao, 'boas_vindas');
  assert.deepEqual(expirada.nova_sessao.carrinho, {});
});

test('palavras-chave ignoram acento, maiúscula e espaço', () => {
  assert.equal(conversar({ texto: ' MENU ' }).decisao.acao, 'menu');
  assert.equal(conversar({ texto: 'Cancelar' }).decisao.acao, 'cancelar');
  assert.equal(conversar({ texto: 'atendente' }, { sessao: null }).decisao.acao, 'atendente');
});

test('texto livre e botão desconhecido: não entendi + menu', () => {
  for (const mensagem of [{ texto: 'tem bolo?' }, { texto: '' }, { texto: 'constructor' }, { id_do_botao: 'xyz' }]) {
    const { resposta } = conversar(mensagem);
    assert.match(resposta.texto, /Não entendi/);
    assert.equal(resposta.opcoes.length, 4);
  }
});

test('ver cardápio e fazer pedido levam às categorias', () => {
  for (const { id } of conversar({ texto: 'menu' }).resposta.opcoes.slice(0, 2)) {
    const { decisao, resposta } = conversar({ id_do_botao: id }, { dados: [{ categoria: 'Pães' }, { categoria: 'Doces' }] });
    assert.equal(decisao.consulta, 'listar_categorias');
    assert.deepEqual(resposta.opcoes.map((o) => o.id), ['cat:1:Pães', 'cat:1:Doces', 'menu']);
  }
});

test('categoria com ":" no nome funciona', () => {
  const { decisao } = conversar({ id_do_botao: 'cat:2:Kits: festa' }, { dados: [pao] });
  assert.equal(decisao.argumento, 'Kits: festa');
  assert.equal(decisao.pagina, 2);
});

test('lista de itens mostra preço', () => {
  const { resposta } = conversar({ id_do_botao: 'cat:1:Pães' }, { dados: [pao] });
  assert.deepEqual(resposta.opcoes[0], { id: 'item:PAO02', titulo: 'Pão de queijo', descricao: 'R$ 4,50 · Assado na hora' });
});

test('paginação: todos os itens aparecem uma vez e a lista nunca passa de 10', () => {
  for (const total of [1, 8, 9, 10, 16, 17, 25]) {
    const dados = varios(total);
    const vistos = [];
    let id = 'cat:1:Pães';
    while (id) {
      const { opcoes } = conversar({ id_do_botao: id }, { dados }).resposta;
      assert.ok(opcoes.length <= LIMITE.opcoes, `${total} itens: ${opcoes.length} opções`);
      assert.equal(opcoes.at(-1).id, 'cats:1');
      vistos.push(...opcoes.filter((o) => o.id.startsWith('item:')).map((o) => o.id));
      id = opcoes.find((o) => o.titulo === 'Ver mais')?.id;
    }
    assert.deepEqual(vistos, dados.map((d) => `item:${d.id}`));
  }
});

test('página que não existe mais cai na última', () => {
  const { opcoes } = conversar({ id_do_botao: 'cat:99:Pães' }, { dados: varios(10) }).resposta;
  assert.deepEqual(opcoes.map((o) => o.id), ['item:P9', 'item:P10', 'cats:1']);
});

test('detalhe do item já vem com os botões de quantidade', () => {
  const { resposta, nova_sessao } = conversar({ id_do_botao: 'item:PAO02' }, { dados: [pao] });
  assert.match(resposta.texto, /^\*Pão de queijo\*\nR\$ 4,50 \/ un\nAssado na hora\nℹ️ Contém leite\n\n\*Quantos você quer\?\*/);
  assert.deepEqual(resposta.botoes.map((b) => b.id), ['qtd:1:PAO02', 'qtd:2:PAO02', 'qtd:3:PAO02']);
  assert.equal(nova_sessao.estado, 'quantidade');
  const falta = conversar({ id_do_botao: 'item:PAO02' }, { dados: [{ ...pao, antecedencia_horas: 48, disponivel: false }] }).resposta;
  assert.match(falta.texto, /48 horas de antecedência[\s\S]*Indisponível/);
  assert.deepEqual(falta.botoes.map((b) => b.id), ['cat:1:Pães', 'menu']);
});

test('menu principal é curto: as categorias só aparecem depois do clique', () => {
  const { decisao, resposta } = conversar({ texto: 'oi' }, { sessao: null });
  assert.equal(decisao.consulta, 'nenhuma');
  assert.deepEqual(resposta.opcoes.map((o) => o.titulo), ['Ver cardápio', 'Fazer pedido', 'Dúvidas', 'Falar com atendente']);
});

test('sem dados: avisa e volta ao menu, sem quebrar', () => {
  for (const id of ['cats:1', 'cat:1:Nada', 'item:NADA', 'duvidas:1', 'duvida:Nada']) {
    const { resposta, nova_sessao } = conversar({ id_do_botao: id });
    assert.equal(nova_sessao.estado, 'menu', id);
    assert.equal(resposta.opcoes.length, 4, id);
  }
});

test('dúvidas: tudo junto se couber; senão, lista', () => {
  const dados = [{ pergunta_curta: 'Horário', resposta: 'Das 6h às 20h.' }, { pergunta_curta: 'Pix', resposta: 'Sim.' }];
  assert.equal(conversar({ id_do_botao: 'duvidas:1' }, { dados }).resposta.texto, '*Horário*\nDas 6h às 20h.\n\n*Pix*\nSim.');
  dados[0].resposta = 'x'.repeat(1020);
  const { opcoes } = conversar({ id_do_botao: 'duvidas:1' }, { dados }).resposta;
  assert.equal(conversar({ id_do_botao: opcoes[1].id }, { dados }).resposta.texto, 'Sim.');
});

test('cardápio completo só aparece quando há link', () => {
  const opcoes = (cardapio_url) => conversar({ texto: 'menu' }, { negocio: { ...padaria, cardapio_url } }).resposta.opcoes.length;
  assert.equal(opcoes(''), 4);
  assert.equal(opcoes('https://exemplo.com'), 5);
  const { resposta } = conversar({ id_do_botao: 'link' }, { negocio: { ...padaria, cardapio_url: 'https://exemplo.com' } });
  assert.match(resposta.texto, /https:\/\/exemplo\.com/);
});

test('erro de digitação no menu_principal é avisado com clareza', () => {
  const negocio = { ...padaria, menu_principal: [{ acao: 'ver_cardapo', titulo: 'x' }] };
  assert.throws(() => conversar({ texto: 'menu' }, { negocio }), /ver_cardapo/);
});

test('textos longos são cortados no limite do WhatsApp', () => {
  const dados = [{ ...pao, nome: 'N'.repeat(50), descricao: 'D'.repeat(200) }];
  const [opcao] = conversar({ id_do_botao: 'cat:1:Pães' }, { dados }).resposta.opcoes;
  assert.equal(Array.from(opcao.titulo).length, 24);
  assert.equal(Array.from(opcao.descricao).length, 72);
});

test('no resumo da reserva e do agendamento, mudar só a hora não muda o dia', () => {
  const casos = [
    ['restaurante', { tipo: 'reserva', servico: 'Mesa', pessoas: 4 }, 'Mesa', '20:00', '20h30', '20:30'],
    ['salao', { tipo: 'agendamento', servico: 'Escova' }, 'Escova', '10:00', '11h', '11:00'],
  ];
  for (const [perfil, reserva, servico, antes, escrito, depois] of casos) {
    const doPerfil = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, `../../config/negocios/${perfil}/negocio.json`), 'utf8'));
    const agenda = [0, 1, 2, 3, 4, 5, 6].map((dia_semana) => ({ servico, dia_semana, hora_inicio: '09:00', hora_fim: '23:00', intervalo_min: 30, capacidade: 30 }));
    const agora = '2026-12-22T10:00:00.000-03:00';
    const sessao = { estado: 'r_resumo', atualizado_em: agora, carrinho: { nome: 'Bia', reserva: { ...reserva, dia: '2026-12-26', quando: `2026-12-26T${antes}` } } };
    const entrada = { telefone: '5500900000001', mensagem: { texto: escrito, nome_perfil: 'Bia' }, sessao, agora };
    const saiu = montar(entrada, { decisao: decidir({ ...entrada, negocio: doPerfil }), dados: agenda, negocio: doPerfil });
    assert.equal(saiu.nova_sessao.carrinho.reserva.quando, `2026-12-26T${depois}`, perfil);
  }
});
