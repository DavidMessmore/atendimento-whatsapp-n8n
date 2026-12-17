const test = require('node:test');
const assert = require('node:assert/strict');
const { lerItens, procurarItem, lerMomento, lerDados, limparNome } = require('./leitura.js');
const padaria = require('../../config/negocios/padaria/negocio.json');

const QUARTA = '2026-12-16T15:00:00.000-03:00';

test('lista de itens', () => {
  const ler = (t) => lerItens(t)?.map(({ qtd, nome }) => `${qtd}|${nome}`);
  assert.deepEqual(ler('10 pão de queijo, 2 baguetes e 1 café'), ['10|pão de queijo', '2|baguetes', '1|café']);
  assert.deepEqual(ler('3x coxinha\n2 unidades de sonho'), ['3|coxinha', '2|sonho']);
  assert.deepEqual(ler('1 pão com queijo e presunto'), ['1|pão com queijo e presunto']);
  for (const texto of ['oi', '', undefined, '10', '17h30', '17:30', '0 pão', 'tem bolo?', '2 pães, 5']) {
    assert.equal(lerItens(texto), null, String(texto));
  }
});

test('procurar item: acento, plural, parte do nome e nome completo', () => {
  const catalogo = ['Pão francês', 'Pão de queijo', 'Café coado', 'Café coado com leite', 'Coxinha de frango'].map((nome) => ({ nome }));
  const achar = (nome) => procurarItem(nome, catalogo).map((i) => i.nome);
  assert.deepEqual(achar('PAES DE QUEIJO'), ['Pão de queijo']);
  assert.deepEqual(achar('coxinhas'), ['Coxinha de frango']);
  assert.deepEqual(achar('pão'), ['Pão francês', 'Pão de queijo']);
  assert.deepEqual(achar('café coado'), ['Café coado']);
  assert.deepEqual(achar('pizza'), []);
  assert.deepEqual(achar('de'), []);
});

test('dia e hora', () => {
  for (const [texto, esperado] of [
    ['amanhã às 17h30', { dia: '2026-12-17', hora: '17:30' }],
    ['hoje 18', { dia: '2026-12-16', hora: '18:00' }],
    ['sexta-feira 9h', { dia: '2026-12-18', hora: '09:00' }],
    ['quarta', { dia: '2026-12-16', hora: null }],
    ['dia 20 às 10h', { dia: '2026-12-20', hora: '10:00' }],
    ['05/01 8:30', { dia: '2027-01-05', hora: '08:30' }],
    ['17h', { dia: null, hora: '17:00' }],
    ['10', null],
    ['31/02', null],
    ['amanhã cedo', null],
    ['Rua Sexta', null],
  ]) assert.deepEqual(lerMomento(texto, QUARTA), esperado, texto);
});

test('dados do pedido, em várias formas de escrever', () => {
  const ler = (texto, opcoes) => lerDados(texto, padaria, QUARTA, opcoes);
  const completo = { nome: 'Maria', entrega: 'entrega', bairro: 'Centro', endereco: 'Rua Exemplo 10', dia: '2026-12-17', hora: '17:30' };
  assert.deepEqual(ler('Maria, entrega, Centro, Rua Exemplo 10, amanhã 17h30'), completo);
  assert.deepEqual(ler('entrega no centro\nRua Exemplo 10\nnome: Maria\nhorário: amanhã 17h30'), completo);
  assert.deepEqual(ler('Maria; quero entrega; Rua Exemplo 10 - centro; amanhã às 17:30'), completo);
  assert.deepEqual(ler('retirada amanhã 17h'), { entrega: 'retirada', dia: '2026-12-17', hora: '17:00' });
  assert.deepEqual(ler('Rua Exemplo 10 Vila Nova hoje 18h'), { bairro: 'Vila Nova', endereco: 'Rua Exemplo 10', dia: '2026-12-16', hora: '18:00' });
  assert.deepEqual(ler('Rua Vila Nova, 10, casa 2'), { endereco: 'Rua Vila Nova, 10, casa 2' });
});

test('texto solto só vira nome ou endereço quando faz sentido', () => {
  const ler = (texto, opcoes) => lerDados(texto, padaria, QUARTA, opcoes);
  assert.deepEqual(ler('quanto custa'), {});
  assert.deepEqual(ler('quanto custa?', { faltaNome: true }), {});
  assert.deepEqual(ler('Maria', { faltaNome: true }), { nome: 'Maria' });
  assert.deepEqual(ler('Condomínio Sol Nascente', { faltaEndereco: true }), { endereco: 'Condomínio Sol Nascente' });
  assert.deepEqual(ler('Sítio Boa Vista, Centro', { faltaEndereco: true }), { bairro: 'Centro', endereco: 'Sítio Boa Vista' });
  assert.deepEqual(ler('123', { faltaNome: true, faltaEndereco: true }), {});
  assert.deepEqual(ler(undefined), {});
});

test('nome', () => {
  assert.equal(limparNome('  Ana   Souza '), 'Ana Souza');
  for (const ruim of ['🌟', '', undefined, '12', 'x'.repeat(61)]) assert.equal(limparNome(ruim), '');
});
