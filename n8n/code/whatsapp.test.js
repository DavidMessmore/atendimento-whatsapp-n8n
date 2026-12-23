const test = require('node:test');
const assert = require('node:assert/strict');
const { conferirDesafio, assinaturaCerta, lerAviso, lerNaoEntregues, triagem, paraWhatsApp } = require('./whatsapp.js');

const AGORA = '2026-12-16T15:00:00.000-03:00';
const segundos = new Date(AGORA).getTime() / 1000;
const aviso = (messages, extra = {}) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: '1', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '99' }, contacts: [{ wa_id: '5500900000001', user_id: 'BR.1', profile: { name: 'Ana' } }], messages, ...extra } }] }],
});
const msg = (extra) => ({ from: '5500900000001', from_user_id: 'BR.1', id: 'wamid.1', timestamp: String(segundos - 5), type: 'text', text: { body: 'oi' }, ...extra });
const ler = (messages, extra) => lerAviso(aviso(messages, extra), { numeroId: '99', agora: AGORA });

test('desafio: só responde com o token certo', () => {
  const query = { 'hub.mode': 'subscribe', 'hub.challenge': '123', 'hub.verify_token': 'segredo' };
  assert.deepEqual(conferirDesafio(query, 'segredo'), { certo: true, desafio: '123' });
  for (const token of ['outro', 'segred', 'segredosegredo', '', undefined]) assert.equal(conferirDesafio(query, token).certo, false, String(token));
  assert.equal(conferirDesafio({}, 'segredo').certo, false);
});

test('assinatura: errada, ausente ou sem chave configurada é recusada', () => {
  assert.equal(assinaturaCerta('sha256=abc', 'abc', 'chave'), true);
  for (const [cabecalho, segredo] of [['sha256=abd', 'chave'], ['abc', 'chave'], [undefined, 'chave'], ['', 'chave'], ['sha256=abc', ''], ['sha256=abc', undefined]]) {
    assert.equal(assinaturaCerta(cabecalho, 'abc', segredo), false);
  }
});

test('lê texto, botão, lista e o que ainda não entendemos', () => {
  const lidas = ler([
    msg(),
    msg({ type: 'interactive', text: undefined, interactive: { type: 'button_reply', button_reply: { id: 'finalizar', title: 'Finalizar' } } }),
    msg({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'cat:1:Pães', title: 'Pães' } } }),
    msg({ type: 'audio', text: undefined }),
  ]);
  assert.deepEqual(lidas.map(({ texto }) => texto), ['oi', 'Finalizar', 'Pães', '[áudio]'], 'o que a equipe lê na conversa');
  assert.equal(ler([msg({ type: 'image', image: { caption: 'esse bolo' } })])[0].texto, '[foto] esse bolo');
  assert.deepEqual(lidas[0], { mensagem_id: 'wamid.1', telefone: '5500900000001', texto: 'oi', mensagem: { texto: 'oi', nome_perfil: 'Ana', canal: 'whatsapp' } });
  assert.equal(lidas[1].mensagem.id_do_botao, 'finalizar');
  assert.equal(lidas[2].mensagem.id_do_botao, 'cat:1:Pães');
  assert.equal(lidas[3].mensagem.nao_suportada, true);
});

test('ignora status, reação, mensagem velha, outro número e lixo', () => {
  assert.deepEqual(ler(undefined, { statuses: [{ id: 'x', status: 'delivered' }] }), []);
  assert.deepEqual(ler([msg({ type: 'reaction' }), msg({ timestamp: String(segundos - 25 * 3600) })]), []);
  assert.deepEqual(ler([msg()], { metadata: { phone_number_id: 'outro' } }), []);
  for (const lixo of [null, {}, { entry: [{}] }, { entry: [{ changes: [{}] }] }]) assert.deepEqual(lerAviso(lixo, { numeroId: '99', agora: AGORA }), []);
});

test('mensagem não entregue: só o "failed", com o motivo em português', () => {
  const status = (extra) => ({ id: 'wamid.9', status: 'failed', recipient_id: '5500900000001', errors: [{ code: 131047, title: 'Re-engagement message' }], ...extra });
  const lidos = (statuses, numeroId = '99') => lerNaoEntregues(aviso(undefined, { statuses }), { numeroId });
  assert.deepEqual(lidos([status({ status: 'delivered' }), status()]), [{ wamid: 'wamid.9', telefone: '5500900000001', motivo: 'passaram 24 horas desde a última mensagem do cliente' }]);
  assert.equal(lidos([status({ errors: [{ code: 1, title: 'Outro' }] })])[0].motivo, 'Outro (código 1)');
  assert.equal(lidos([status({ errors: undefined })])[0].motivo, 'motivo não informado');
  assert.deepEqual(lidos([status()], 'outro número'), []);
  assert.deepEqual(lerNaoEntregues(null, { numeroId: '99' }), []);
});

test('cliente sem telefone é atendido pelo código de usuário', () => {
  const [lida] = ler([msg({ from: undefined })], { contacts: [{ user_id: 'BR.1', profile: { name: 'Bia' } }] });
  assert.equal(lida.telefone, 'BR.1');
  assert.equal(lida.mensagem.nome_perfil, 'Bia');
  assert.equal(paraWhatsApp({ tipo: 'texto', texto: 'x' }, 'BR.1').recipient, 'BR.1');
});

test('triagem: repetida, atendente, limite do dia e áudio', () => {
  const registro = { nova: true, humano: false, enviadas: 3 };
  const decidir = (extra, mensagem = { texto: 'oi' }) => triagem({ ...registro, mensagem, ...extra }, 60);
  assert.equal(decidir({}).acao, 'atender');
  assert.equal(decidir({ nova: false }).acao, 'ignorar');
  const noLimite = decidir({ enviadas: 60 });
  assert.match(noLimite.resposta.texto, /limite/);
  assert.equal(noLimite.chamar, true, 'chama uma pessoa de verdade');
  assert.deepEqual(decidir({ enviadas: 61 }), { acao: 'ignorar', chamar: true }, 'se a equipe devolveu ao bot, chama de novo');
  // Uma pessoa está atendendo: o bot não se mete, nem com foto nem com limite
  assert.deepEqual(decidir({ humano: true }, { nao_suportada: true }), { acao: 'atender' }, 'quem fica em silêncio é o motor');
  assert.deepEqual(decidir({ humano: true, enviadas: 60 }), { acao: 'ignorar' });
  assert.equal(decidir({ enviadas: 61 }).acao, 'ignorar');
  assert.match(decidir({}, { nao_suportada: true }).resposta.texto, /áudios/);
});

test('respostas no formato da Meta', () => {
  const para = { messaging_product: 'whatsapp', recipient_type: 'individual', to: '55' };
  assert.deepEqual(paraWhatsApp({ tipo: 'texto', texto: 'oi' }, '55'), { ...para, type: 'text', text: { body: 'oi' } });
  assert.deepEqual(paraWhatsApp({ tipo: 'botoes', texto: 'a', botoes: [{ id: 'i', titulo: 't' }] }, '55'), {
    ...para, type: 'interactive', interactive: { type: 'button', body: { text: 'a' }, action: { buttons: [{ type: 'reply', reply: { id: 'i', title: 't' } }] } },
  });
  assert.deepEqual(paraWhatsApp({ tipo: 'lista', texto: 'a', botao: 'Ver opções', opcoes: [{ id: 'i', titulo: 't' }, { id: 'j', titulo: 'u', descricao: 'd' }] }, '55'), {
    ...para, type: 'interactive', interactive: { type: 'list', body: { text: 'a' }, action: { button: 'Ver opções', sections: [{ title: 'Opções', rows: [{ id: 'i', title: 't' }, { id: 'j', title: 'u', description: 'd' }] }] } },
  });
});
