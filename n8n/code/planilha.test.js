const test = require('node:test');
const assert = require('node:assert/strict');
const { lerCatalogo, lerRespostas, lerAgenda, consultas, linhaDaSolicitacao } = require('./planilha.js');

const linha = (extra = {}) => ({ row_number: 2, id: 'PAO', nome: 'Pão', categoria: 'Pães', preco: 4.5, unidade: 'un', disponivel: 'sim', descricao: '', alergenicos_ou_obs: '', antecedencia_horas: 0, ordem: 1, ...extra });

test('catálogo: aceita as várias formas de escrever', () => {
  const { dados, avisos } = lerCatalogo([
    { row_number: 2, ID: 7, 'Nome ': ' Bolo ', Categoria: 'Bolos', 'Preço': 'R$ 1.234,50', 'Disponível': true, ordem: '2' },
    linha({ row_number: 3, disponivel: 'Não' }),
  ]);
  assert.deepEqual(avisos, []);
  assert.deepEqual(dados[0], { id: 'PAO', nome: 'Pão', categoria: 'Pães', preco: 4.5, unidade: 'un', disponivel: false, descricao: '', alergenicos_ou_obs: '', antecedencia_horas: 0, ordem: 1 });
  assert.deepEqual(dados[1], { id: '7', nome: 'Bolo', categoria: 'Bolos', preco: 1234.5, unidade: 'un', disponivel: true, descricao: '', alergenicos_ou_obs: '', antecedencia_horas: 0, ordem: 2 });
});

test('catálogo: linha com erro é ignorada com aviso e as outras continuam', () => {
  const { dados, avisos } = lerCatalogo([
    linha(),
    linha({ row_number: 3, id: 'B', preco: 'a combinar' }),
    linha({ row_number: 4, id: 'C', preco: '' }),
    linha({ row_number: 5, id: 'D', disponivel: 'talvez' }),
    linha({ row_number: 6, id: 'E', antecedencia_horas: '2 dias' }),
    linha({ row_number: 7, nome: 'Repetido' }),
    linha({ row_number: 8, id: 'F', preco: -1 }),
    { row_number: 9, id: '', nome: null, categoria: '', preco: '', disponivel: '' },
    {},
  ]);
  assert.deepEqual(dados.map((d) => d.nome), ['Pão']);
  assert.equal(avisos.length, 6);
  assert.match(avisos[0], /linha 3, ignorada: preço inválido "a combinar"/);
  assert.match(avisos[1], /linha 4, ignorada: a coluna preco está vazia/);
  assert.match(avisos[4], /linha 7, ignorada: id "PAO" repetido/);
});

test('coluna que falta: erro claro', () => {
  const { preco, ...semPreco } = linha();
  assert.throws(() => lerCatalogo([semPreco]), /Aba "catalogo": falta a coluna preco/);
  assert.throws(() => lerRespostas([{ pergunta_curta: 'Pix' }]), /Aba "respostas": falta a coluna resposta/);
});

test('célula vazia que nem veio não parece coluna faltando', () => {
  const { disponivel, ...semFim } = linha({ row_number: 3, id: 'B' });
  const { dados, avisos } = lerCatalogo([linha(), semFim]);
  assert.equal(dados.length, 1);
  assert.match(avisos[0], /linha 3, ignorada: a coluna disponivel está vazia/);
});

test('consultas: mesma ordem e mesmos filtros do Postgres', () => {
  const linhas = [
    linha({ id: 'C', nome: 'Café', categoria: 'Bebidas', ordem: 9 }),
    linha({ id: 'B', nome: 'Baguete', ordem: 3 }),
    linha({ id: 'A', nome: 'Água', categoria: 'Bebidas', ordem: 9 }),
    linha({ id: 'X', nome: 'Quiche', categoria: 'Salgados', disponivel: 'não' }),
  ];
  assert.deepEqual(consultas.listar_categorias(linhas).dados, [{ categoria: 'Pães' }, { categoria: 'Bebidas' }]);
  assert.deepEqual(consultas.listar_itens(linhas, { categoria: 'Bebidas' }).dados.map((i) => i.id), ['A', 'C']);
  assert.deepEqual(consultas.listar_itens(linhas, { categoria: '' }).dados.map((i) => i.id), ['B', 'A', 'C']);
  assert.deepEqual(consultas.buscar_itens(linhas, { ids: ['X', 'B', 'nada'] }).dados.map((i) => i.id), ['X', 'B'], 'traz até o indisponível');
  assert.deepEqual(consultas.respostas_frequentes([{ pergunta_curta: 'Pix', resposta: 'Sim', ordem: 2 }, { pergunta_curta: 'Horário', resposta: '6h às 20h', ordem: 1 }]).dados, [
    { pergunta_curta: 'Horário', resposta: '6h às 20h' }, { pergunta_curta: 'Pix', resposta: 'Sim' },
  ]);
  for (const consultar of Object.values(consultas)) assert.deepEqual(consultar([{}], { categoria: 'Pães', ids: ['A'] }).dados, [], 'planilha vazia');
});

test('linha da solicitação para o dono ler', () => {
  const pedido = { tipo: 'pedido', telefone: '5500900000001', nome: 'Ana', itens_json: [{ nome: 'Pão', quantidade: 2 }], total: 9, endereco: null, data_hora_desejada: '2026-12-17T17:30:00-03:00' };
  const { itens_json, ...resto } = linhaDaSolicitacao({ id: 3, status: 'aguardando_confirmacao' }, pedido, '2026-12-16T15:04:05.000-03:00');
  assert.deepEqual(resto, { tipo: 'pedido', telefone: '5500900000001', nome: 'Ana', total: 9, endereco: '', id: 3, status: 'aguardando_confirmacao', criada_em: '16/12/2026 15:04', data_hora_desejada: '17/12/2026 17:30', itens: '2x Pão' });
  assert.deepEqual(JSON.parse(itens_json), pedido.itens_json);
});

test('agenda: horas e dias em vários formatos, linha errada ignorada', () => {
  const { dados, avisos } = lerAgenda([
    { row_number: 2, servico: 'Mesa', dia_semana: 'sábado', hora_inicio: 0.75, hora_fim: '23h', intervalo_min: 30, capacidade: 40 },
    { row_number: 3, servico: 'Mesa', dia_semana: 5, hora_inicio: '19:00:00', hora_fim: '23:00', intervalo_min: '30', capacidade: '' },
    { row_number: 4, servico: 'Mesa', dia_semana: 'feriado', hora_inicio: '19:00', hora_fim: '23:00', intervalo_min: 30 },
    { row_number: 5, servico: 'Mesa', dia_semana: 2, hora_inicio: '23:00', hora_fim: '19:00', intervalo_min: 30 },
    { row_number: 6, servico: 'Mesa', dia_semana: 5, hora_inicio: '19:00', hora_fim: '22:00', intervalo_min: 30 },
    { row_number: 7, servico: '', dia_semana: '', hora_inicio: '', hora_fim: '', intervalo_min: '' },
  ]);
  assert.deepEqual(dados, [
    { servico: 'Mesa', dia_semana: 6, hora_inicio: '18:00', hora_fim: '23:00', intervalo_min: 30, capacidade: 40 },
    { servico: 'Mesa', dia_semana: 5, hora_inicio: '19:00', hora_fim: '23:00', intervalo_min: 30, capacidade: 1 },
  ]);
  assert.equal(avisos.length, 3);
  assert.match(avisos[0], /linha 4, ignorada: dia_semana inválido "feriado"/);
  assert.match(avisos[1], /linha 5, ignorada: horário inválido/);
  assert.match(avisos[2], /linha 6, ignorada: .*repetido/);
  assert.deepEqual(consultas.horarios_livres([]), { dados: [], avisos: [] });
});

test('linha da reserva: sem "1x" na frente', () => {
  const linha = linhaDaSolicitacao({ id: 9, status: 'aguardando_confirmacao' }, { tipo: 'reserva', itens_json: [{ nome: 'Mesa para 4 pessoas', quantidade: 1 }], data_hora_desejada: '2026-12-19T20:00:00-03:00' }, '2026-12-16T15:00:00-03:00');
  assert.equal(linha.itens, 'Mesa para 4 pessoas');
});
