const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('./avisos.js');

const AGORA = '2026-12-17T10:00:00.000-03:00';
const negocio = { nome: 'Padaria Teste' };
const pedido = {
  id: 7, telefone: '5500900000001', nome: 'Ana <script>alert(1)</script>', total: 19, status: 'aguardando_confirmacao',
  entrega_tipo: 'entrega', endereco: 'Rua "A" 10 - Centro', data_hora_desejada: '2026-12-17T17:30:00-03:00',
  itens_json: [{ nome: 'Baguete', quantidade: 2, subtotal: 19 }],
};

test('link: assinado, com validade, e recusado se mexerem nele', () => {
  const validade = a.validadeDoLink(AGORA);
  assert.equal(validade - new Date(AGORA).getTime() / 1000, 7 * 86400);
  const link = a.montarLink('http://localhost:5680/', { tipo: 'p', alvo: '7', validade, assinatura: 'abc' });
  assert.equal(link, `http://localhost:5680/webhook/responsavel?t=p&s=7&v=${validade}&a=abc`);
  const campos = Object.fromEntries(new URL(link).searchParams);
  assert.equal(a.linkValido(campos, 'abc', AGORA), true);
  assert.equal(a.linkValido({ ...campos, a: 'abd' }, 'abc', AGORA), false, 'assinatura errada');
  assert.equal(a.linkValido(campos, 'abc', '2026-12-25T10:00:00-03:00'), false, 'vencido');
  assert.equal(a.linkValido({ ...campos, t: 'x' }, 'abc', AGORA), false);
  assert.equal(a.linkValido({}, '', AGORA), false);
  assert.equal(a.oQueAssinar('p', '7', 99), 'p|7|99');
});

test('nada que veio do cliente vira HTML', () => {
  const { html, texto, assunto } = a.avisoDePedido(pedido, { negocio, link: 'http://x/?a=1&b="2"' });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('Ana &lt;script&gt;'));
  assert.ok(html.includes('href="http://x/?a=1&amp;b=&quot;2&quot;"'));
  assert.match(texto, /2x Baguete: R\$ 19,00\nTotal: R\$ 19,00\nEntregar em: Rua "A" 10 - Centro\nPara: 17\/12 às 17:30/);
  assert.match(assunto, /Pedido nº 7: R\$ 19,00/);
  for (const pagina of [a.paginaDoPedido(pedido, { t: 'p' }), a.paginaDaConversa({ telefone: '<b>', nome: '<script>', ativo: true, pode_responder: true, conversa: [{ de: 'cliente', texto: '<img src=x>', situacao: 'falhou', motivo: '<i>' }] }, {}).replace(/<script>\s+const c[\s\S]*<\/script>/, ''), a.painel([{ tipo: 'p', ...pedido, link: 'x' }])]) {
    assert.ok(!pagina.includes("<script>") && !pagina.includes("<b><b>"));
  }
});

test('página do pedido: formulário só enquanto espera', () => {
  assert.match(a.paginaDoPedido(pedido, { t: 'p', s: '7' }), /<form method="post"[\s\S]*name="s" value="7"[\s\S]*value="aceitar"[\s\S]*value="recusar"/);
  const decidido = a.paginaDoPedido({ ...pedido, status: 'confirmada' }, {});
  assert.ok(!decidido.includes('<form'));
  assert.match(decidido, /já foi <b>aceito/);
});

test('resposta ao cliente', () => {
  const sim = a.respostaAoCliente({ ...pedido, status: 'confirmada' }, '  troquei a baguete  ');
  assert.match(sim.texto, /^✅ \*Pedido nº 7 confirmado!\*\n\n2x Baguete[\s\S]*💬 Recado da equipe: troquei a baguete\n\nObrigado/);
  assert.equal(a.respostaAoCliente({ ...pedido, status: 'recusada' }, '').texto, '😕 Não vamos conseguir atender o pedido nº 7.\n\nSe quiser, faça um novo pedido escrevendo *menu*.');
  assert.equal(a.respostaAoCliente({ ...pedido, status: 'recusada' }, 'x'.repeat(500)).texto.match(/x+/)[0].length, 300);
});

test('custo do mês e alertas', () => {
  const regras = { franquia: 1000, preco: 0.035, orcamento: 5 };
  assert.deepEqual(a.custoDoMes(500, regras), { enviadas: 500, faltamGratis: 500, custo: 0, alertas: [] });
  assert.match(a.custoDoMes(800, regras).alertas[0], /800 de 1000/);
  const caro = a.custoDoMes(1200, regras);
  assert.equal(caro.custo.toFixed(2), '7.00');
  assert.match(caro.alertas[1], /passou do orçamento de R\$ 5,00/);
  assert.equal(a.custoDoMes(1200, { ...regras, orcamento: 0 }).alertas.length, 1, 'sem orçamento, sem alerta de orçamento');
});

test('resumo do dia', () => {
  const r = a.resumoDoDia({
    negocio, dia: '17/12', pendentes: 3, enviadas: 900, painelUrl: 'http://p',
    custo: a.custoDoMes(900, { franquia: 1000, preco: 0.035, orcamento: 0 }),
    solicitacoes: [{ status: 'confirmada', total: 10 }, { status: 'confirmada', total: 5.5 }, { status: 'recusada', total: 9 }],
    avisosDaPlanilha: ['linha 3 ignorada'],
  });
  assert.match(r.texto, /Solicitações de hoje: 3 \(aceitas 2, recusadas 1, esperando 0\)\nTotal de pedidos aceitos hoje: R\$ 15,50/);
  assert.match(r.texto, /Atenção:\nJá foram 900 de 1000[\s\S]*Planilha: linha 3 ignorada/);
  assert.match(r.assunto, /⚠️ atenção/);
});

test('reserva e agendamento: palavras certas para a equipe e para o cliente', () => {
  const reserva = { id: 9, tipo: 'reserva', telefone: '5500900000001', nome: 'Bia', total: null, status: 'aguardando_confirmacao', itens_json: [{ nome: 'Mesa para 4 pessoas', quantidade: 1 }], data_hora_desejada: '2026-12-19T20:00:00-03:00' };
  const aviso = a.avisoDePedido(reserva, { negocio, link: 'http://x' });
  assert.equal(aviso.assunto, '🛎️ Reserva nº 9: Mesa para 4 pessoas · 19/12 às 20:00 · Bia');
  assert.ok(!aviso.texto.includes('Total') && !aviso.texto.includes('Retirar'));
  assert.equal(a.respostaAoCliente({ ...reserva, status: 'confirmada' }, '').texto, '✅ *Reserva nº 9 confirmada!*\n\nMesa para 4 pessoas\nPara: 19/12 às 20:00\n\nObrigado! Qualquer coisa, é só chamar por aqui.');
  assert.match(a.respostaAoCliente({ ...reserva, status: 'recusada' }, '').texto, /^😕 Não vamos conseguir atender a reserva nº 9\.[\s\S]*escolha outro horário/);
  assert.equal(a.textoDaDecisao({ ...reserva, status: 'confirmada' }), 'Reserva nº 9 aceita.');
  assert.equal(a.textoDaDecisao({ ...reserva, tipo: 'agendamento', status: 'recusada' }), 'Agendamento nº 9 recusado.');
  assert.match(a.paginaDoPedido({ ...reserva, status: 'confirmada' }, {}), /Esta reserva já foi <b>aceito/);
  assert.match(a.painel([{ tipo: 'p', solicitacao: 'reserva', ...reserva, tipo_: 0, link: 'x' }].map(({ tipo_, ...i }) => ({ ...i, tipo: 'p' }))), /Reserva nº 9 · Bia · Mesa para 4 pessoas · para 19\/12 às 20:00/);
});

test('aviso anotado vira o texto certo', () => {
  const opcoes = { negocio, link: 'http://x' };
  assert.match(a.montarAviso({ tipo: 'p', alvo: '7', solicitacao: pedido }, opcoes).assunto, /Pedido nº 7/);
  assert.match(a.montarAviso({ tipo: 'h', alvo: '55009', conteudo: { nome: 'Ana' } }, opcoes).assunto, /Ana quer falar/);
  assert.throws(() => a.montarAviso({ tipo: 'p', alvo: '9', solicitacao: null }, opcoes), /não encontrado/);
  const falha = a.montarAviso({ tipo: 'f', falhas: [{ onde: 'enviar', erro: 'caiu <b>', vezes: 3, execucao: '12' }] }, opcoes);
  assert.match(falha.texto, /enviar: caiu <b> \(3x, execução 12\)/);
  assert.ok(falha.html.includes('caiu &lt;b&gt;'));
});

test('painel e resumo mostram as falhas', () => {
  assert.ok(!a.painel([]).includes('Falhas'));
  assert.match(a.painel([], { falhas: [{ onde: 'enviar', erro: 'caiu', vezes: 2 }], avisos_presos: 1 }), /enviar: caiu \(2x\)[\s\S]*1 aviso/);
  const custo = a.custoDoMes(0, { franquia: 1000, preco: 0, orcamento: 0 });
  assert.match(a.resumoDoDia({ negocio, dia: '17/12', solicitacoes: [], pendentes: 0, enviadas: 0, custo, falhas: 2, painelUrl: 'x' }).texto, /teve 2 falha/);
});

test('cliente não recebeu: diz quem, o quê e por quê', () => {
  const mensagem = { telefone: '5500900000001', motivo: 'passaram 24 horas', texto: 'Oi <b>' };
  const aviso = a.montarAviso({ tipo: 'n', alvo: 'wamid.1', mensagem, solicitacao: { ...pedido, nome: 'Ana' } }, { negocio });
  assert.equal(aviso.assunto, '⚠️ Ana não recebeu a resposta (Pedido nº 7)');
  assert.match(aviso.texto, /Ana \(5500900000001\) não recebeu[\s\S]*Motivo: passaram 24 horas/);
  assert.ok(aviso.html.includes('Oi &lt;b&gt;'));
  assert.match(a.montarAviso({ tipo: 'n', mensagem }, { negocio }).assunto, /5500900000001 não recebeu uma mensagem/);
  assert.match(a.painel([], { nao_receberam: [{ telefone: '55009', motivo: 'x', solicitacao: '7' }] }), /Não receberam[\s\S]*resposta do nº 7/);
  assert.ok(!a.paginaDeResultado({ titulo: 'x', feito: 'x', clienteAvisado: true }).includes('já recebeu'));
  assert.deepEqual(a.destinoDoLink({ tipo: 'n', alvo: 'wamid.1', conteudo: { telefone: '55009' } }), { tipo: 'h', alvo: '55009' });
  assert.deepEqual(a.destinoDoLink({ tipo: 'p', alvo: '7' }), { tipo: 'p', alvo: '7' });
});

test('conversa: a equipe responde só dentro das 24 horas', () => {
  const conversa = [{ de: 'cliente', texto: 'Oi <img src=x>\ntudo bem?' }, { de: 'equipe', texto: 'Oi!', situacao: 'falhou', motivo: 'x' }];
  const aberta = a.paginaDaConversa({ telefone: '55009', nome: 'Ana', ativo: true, pode_responder: true, conversa }, { t: 'h' });
  assert.match(aberta, /Conversa com Ana[\s\S]*value="responder"[\s\S]*value="devolver"/);
  assert.ok(aberta.includes('Oi &lt;img src=x&gt;<br>tudo bem?') && aberta.includes('Não chegou: x'));
  const fechada = a.paginaDaConversa({ telefone: '55009', ativo: false, pode_responder: false }, {});
  assert.ok(/Passaram 24 horas/.test(fechada) && !fechada.includes('value="responder"') && !fechada.includes('value="devolver"'));
});

test('aviso de atendente: leva o que o cliente escreveu', () => {
  const conversa = [{ de: 'cliente', texto: 'e o meu <b>bolo</b>?' }, { de: 'bot', texto: 'Oi' }];
  const opcoes = { negocio, link: 'http://x' };
  const pediu = a.montarAviso({ tipo: 'h', alvo: '55009', conteudo: { nome: 'Ana', motivo: 'pediu atendente' }, conversa }, opcoes);
  assert.match(pediu.texto, /pediu para falar[\s\S]*Cliente: e o meu <b>bolo<\/b>\?\nBot: Oi[\s\S]*Ler e responder: http:\/\/x/);
  assert.ok(pediu.html.includes('&lt;b&gt;bolo'));
  assert.equal(a.montarAviso({ tipo: 'm', alvo: '55009', conteudo: {}, nome: 'Ana', conversa }, opcoes).assunto, '💬 Ana respondeu');
  assert.match(a.montarAviso({ tipo: 'h', alvo: '55009', conteudo: { motivo: 'chegou ao limite do dia' } }, opcoes).texto, /limite de mensagens/);
});
