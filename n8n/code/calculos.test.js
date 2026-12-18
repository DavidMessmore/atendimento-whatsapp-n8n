const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('./calculos.js');
const padaria = require('../../config/negocios/padaria/negocio.json');

// 2026-12-16 é uma quarta-feira. A padaria abre das 6h às 20h.
const QUARTA_15H = '2026-12-16T15:00:00.000-03:00';

test('dinheiro', () => {
  assert.equal(c.dinheiro(90), 'R$ 0,90');
  assert.equal(c.dinheiro(5), 'R$ 0,05');
  assert.equal(c.dinheiro(123456750), 'R$ 1.234.567,50');
  assert.equal(c.emCentavos(1.15), 115);
  assert.equal(c.emCentavos('4.50'), 450);
});

test('textos', () => {
  assert.equal(c.normalizar(null), '');
  assert.equal(c.cortar('😅😅😅', 2), '😅…');
});

test('ler quantidade', () => {
  for (const [texto, esperado] of [['3', 3], [' 12 unidades', 12], ['999', 999], ['0', null], ['1000', null], ['-2', null], ['1,5', null], ['dois', null], ['', null], [undefined, null]]) {
    assert.equal(c.lerQuantidade(texto), esperado, String(texto));
  }
});

test('ler hora', () => {
  for (const [texto, esperado] of [['17h30', '17:30'], ['17:30', '17:30'], ['às 17h', '17:00'], ['17', '17:00'], ['8 horas', '08:00'], ['17h30min', '17:30'], ['24:00', null], ['17:75', null], ['1730', null], ['de tarde', null]]) {
    assert.equal(c.lerHora(texto), esperado, texto);
  }
});

const catalogo = [
  { id: 'A', nome: 'Pão', preco: 0.1, unidade: 'un', disponivel: true, antecedencia_horas: 0 },
  { id: 'B', nome: 'Bolo', preco: 75, unidade: 'kg', disponivel: true, antecedencia_horas: 48 },
  { id: 'C', nome: 'Quiche', preco: 12, unidade: 'un', disponivel: false, antecedencia_horas: 0 },
];

test('total: soma exata, taxa do bairro e itens indisponíveis de fora', () => {
  const itens = [{ id: 'A', qtd: 3 }, { id: 'B', qtd: 2 }, { id: 'C', qtd: 1 }, { id: 'SUMIU', qtd: 1 }];
  const pedido = c.calcularPedido({ itens, entrega: 'entrega', bairro: 'Vila Nova' }, catalogo, padaria);
  assert.deepEqual([pedido.subtotal, pedido.taxa, pedido.total, pedido.indisponiveis], [15030, 900, 15930, 2]);
});

test('taxa: só na entrega e só em bairro atendido', () => {
  const taxa = (dados) => c.calcularPedido({ itens: [], ...dados }, [], padaria).taxa;
  assert.equal(taxa({ entrega: 'retirada', bairro: 'Centro' }), 0);
  assert.equal(taxa({ entrega: 'entrega', bairro: 'toString' }), 0);
  assert.equal(taxa({ entrega: 'entrega', bairro: 'Centro' }), 500);
});

test('aberto ou fechado', () => {
  const aberto = (agora) => c.estaAberto(padaria, agora);
  assert.equal(aberto('2026-12-16T06:00:00-03:00'), true);
  assert.equal(aberto('2026-12-16T05:59:00-03:00'), false);
  assert.equal(aberto('2026-12-16T20:00:00-03:00'), false);
  assert.equal(aberto('2026-12-20T13:00:00-03:00'), false, 'domingo à tarde');
  assert.equal(aberto('2026-12-25T10:00:00-03:00'), false, 'feriado');
});

const minimo = (agora, ...antecedencias) => c.primeiroMomento(padaria, antecedencias.map((antecedencia_horas) => ({ antecedencia_horas })), agora);

test('prazo: vale o maior entre o preparo e a antecedência dos itens', () => {
  assert.equal(c.escreverLocal(minimo(QUARTA_15H, 0)), '2026-12-16T15:30');
  assert.equal(c.escreverLocal(minimo(QUARTA_15H, 0, 48, 24)), '2026-12-18T15:00');
});

test('horários do dia respeitam prazo e fechamento', () => {
  const horas = (agora, dia) => c.horariosDoDia(padaria, dia, minimo(agora, 0)).map((h) => h.slice(11));
  assert.deepEqual(horas(QUARTA_15H, '2026-12-16'), ['15:30', '16:00', '17:00', '18:00', '19:00']);
  assert.deepEqual(horas('2026-12-16T19:05:00-03:00', '2026-12-16'), []);
  assert.equal(horas(QUARTA_15H, '2026-12-17')[0], '06:00');
  assert.deepEqual(horas(QUARTA_15H, '2026-12-25'), [], 'feriado');
});

test('dias oferecidos: 7 dias abertos, pulando feriado e o hoje que já acabou', () => {
  const dias = c.diasDisponiveis(padaria, minimo('2026-12-23T19:45:00-03:00', 0));
  assert.deepEqual(dias, ['2026-12-24', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
  assert.deepEqual(c.diasDisponiveis({ horario_funcionamento: {} }, minimo(QUARTA_15H, 0)), []);
});

test('intervalo de almoço', () => {
  const negocio = { horario_funcionamento: { quinta: [{ abre: '08:00', fecha: '12:00' }, { abre: '14:00', fecha: '16:00' }] } };
  assert.deepEqual(c.horariosDoDia(negocio, '2026-12-17', 0).map((h) => h.slice(11)), ['08:00', '09:00', '10:00', '11:00', '14:00', '15:00']);
  assert.match(c.problemaDoHorario(negocio, '2026-12-17T12:30', 0), /fechados/);
});

test('conferir horário escolhido', () => {
  const min = minimo(QUARTA_15H, 48);
  assert.equal(c.problemaDoHorario(padaria, '2026-12-18T15:00', min), '');
  assert.match(c.problemaDoHorario(padaria, '2026-12-18T14:59', min), /sexta \(18\/12\), às 15:00/);
  assert.match(c.problemaDoHorario(padaria, '2026-12-18T22:00', min), /fechados/);
  assert.match(c.problemaDoHorario(padaria, 'lixo', min), /Não entendi/);
});

test('nome do dia', () => {
  assert.equal(c.nomeDoDia('2026-12-16T18:00', QUARTA_15H), 'Hoje (16/12)');
  assert.equal(c.nomeDoDia('2026-12-17', QUARTA_15H), 'Amanhã (17/12)');
  assert.equal(c.nomeDoDia('2026-12-19', QUARTA_15H), 'Sábado (19/12)');
});

test('agenda: horários livres descontam as vagas já pedidas', () => {
  const agenda = [{ servico: 'Mesa', dia_semana: 3, hora_inicio: '19:00', hora_fim: '21:00', intervalo_min: 30, capacidade: 10 }];
  const base = { servico: 'mesa', dia: '2026-12-16', minimo: c.lerLocal('2026-12-16T15:00'), vagas: 4 };
  const horas = (opcoes) => c.horariosDaAgenda(agenda, { ...base, ...opcoes }).map((h) => h.slice(11));
  assert.deepEqual(horas(), ['19:00', '19:30', '20:00', '20:30'], 'o último termina às 21h');
  assert.deepEqual(horas({ ocupadas: [{ servico: 'Mesa', quando: '2026-12-16T19:00', vagas: 7 }] }), ['19:30', '20:00', '20:30'], 'sobram 3 lugares, não cabem 4');
  assert.deepEqual(horas({ ocupadas: [{ servico: 'Mesa', quando: '2026-12-16T19:00', vagas: 6 }] }), ['19:00', '19:30', '20:00', '20:30'], 'sobram 4: cabe');
  assert.deepEqual(horas({ minimo: c.lerLocal('2026-12-16T19:45') }), ['20:00', '20:30'], 'antecedência');
  assert.deepEqual(horas({ feriados: ['2026-12-16'] }), []);
  assert.deepEqual(horas({ dia: '2026-12-17' }), [], 'quinta não tem agenda');
  assert.deepEqual(c.diasDaAgenda(agenda, base), ['2026-12-16', '2026-12-23', '2026-12-30', '2027-01-06', '2027-01-13', '2027-01-20', '2027-01-27']);
  assert.deepEqual(c.servicosDaAgenda([...agenda, { ...agenda[0], servico: 'Corte' }, agenda[0]]), ['Mesa', 'Corte']);
});
