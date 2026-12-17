// Conversas inteiras de pedido, com um catálogo de mentira no lugar do banco.
const test = require('node:test');
const assert = require('node:assert/strict');
const { decidir, montar, LIMITE } = require('./motor.js');
const padaria = require('../../config/negocios/padaria/negocio.json');

const item = (id, nome, preco, extra = {}) => ({ id, nome, categoria: 'Pães', preco, unidade: 'un', disponivel: true, descricao: '', alergenicos_ou_obs: '', antecedencia_horas: 0, ...extra });

// Um cliente de mentira: guarda a sessão entre as mensagens, como o n8n faz
function novoCliente({ agora = '2026-12-16T15:00:00.000-03:00', negocio = padaria } = {}) {
  const cliente = {
    agora,
    negocio,
    sessao: null,
    catalogo: [item('PAO', 'Pão de queijo', 4.5), item('SUCO', 'Suco de laranja', 9), item('BOLO', 'Bolo de aniversário', 75, { unidade: 'kg', antecedencia_horas: 48 })],
    solicitacoes: [],
    enviar(mensagem) {
      const entrada = { telefone: '5500900000001', mensagem, sessao: cliente.sessao, agora: cliente.agora };
      const decisao = decidir(entrada);
      const dados = { buscar_itens: cliente.catalogo.filter((i) => decisao.ids.includes(i.id)), listar_itens: cliente.catalogo.filter((i) => i.disponivel), listar_categorias: [{ categoria: 'Pães' }] }[decisao.consulta] ?? [];
      const saida = JSON.parse(JSON.stringify(montar(entrada, { decisao, dados, negocio: cliente.negocio })));
      conferirLimites(saida.respostas);
      cliente.sessao = { ...saida.nova_sessao, atualizado_em: cliente.agora };
      if (saida.solicitacao) cliente.solicitacoes.push(saida.solicitacao);
      cliente.ultima = saida.respostas;
      cliente.texto = saida.respostas.map((r) => r.texto).join('\n');
      return cliente;
    },
    escrever: (texto) => cliente.enviar({ texto }),
    id: (id) => cliente.enviar({ id_do_botao: id }),
    // Só deixa clicar no que está na tela, como no WhatsApp de verdade
    clicar(...titulos) {
      for (const titulo of titulos) {
        const opcoes = cliente.ultima.flatMap((r) => r.opcoes ?? r.botoes ?? []);
        const opcao = opcoes.find((o) => o.titulo === titulo);
        assert.ok(opcao, `"${titulo}" não está em: ${opcoes.map((o) => o.titulo).join(', ')}`);
        cliente.id(opcao.id);
      }
      return cliente;
    },
    comprar: (nome, quantidade) => cliente.clicar(nome, 'Adicionar').escrever(String(quantidade)),
  };
  return cliente.escrever('oi');
}

function conferirLimites(respostas) {
  assert.ok(respostas.length > 0);
  for (const r of respostas) {
    const opcoes = r.opcoes ?? r.botoes ?? [];
    assert.ok(Array.from(r.texto).length <= (r.tipo === 'texto' ? LIMITE.texto : LIMITE.textoComOpcoes));
    assert.ok(opcoes.length <= (r.tipo === 'botoes' ? LIMITE.botoes : LIMITE.opcoes));
    assert.equal(new Set(opcoes.map((o) => o.id)).size, opcoes.length, 'ids repetidos');
    for (const o of opcoes) assert.ok(Array.from(o.titulo).length <= (r.tipo === 'botoes' ? LIMITE.tituloBotao : LIMITE.tituloOpcao));
  }
}

const ateOCarrinho = (opcoes) => novoCliente(opcoes).clicar('Fazer pedido', 'Pães').comprar('Pão de queijo', 10);
const ateOResumo = (opcoes) => ateOCarrinho(opcoes).clicar('Finalizar').escrever('Maria Teste').clicar('Retirar na loja', 'Hoje (16/12)', '17:00');

test('pedido completo com entrega', () => {
  const c = ateOCarrinho().clicar('Continuar comprando', 'Pães', 'Suco de laranja', 'Adicionar', '2');
  assert.match(c.texto, /10x Pão de queijo: R\$ 45,00\n2x Suco de laranja: R\$ 18,00/);
  c.clicar('Finalizar').escrever('  Maria   Teste ').clicar('Receber em casa', 'Centro').escrever('Rua Exemplo, 10').clicar('Amanhã (17/12)').escrever('17h30');
  assert.match(c.texto, /Subtotal: R\$ 63,00\nTaxa de entrega: R\$ 5,00\n\*Total: R\$ 68,00\*/);
  assert.match(c.texto, /Nome: Maria Teste\nEntregar em: Rua Exemplo, 10 - Centro\nQuando: Amanhã \(17\/12\), às 17:30/);
  assert.equal(c.solicitacoes.length, 0, 'nada é gravado antes de confirmar');
  c.clicar('Confirmar');
  assert.match(c.texto, /Recebemos/);
  assert.deepEqual(c.solicitacoes, [{
    tipo: 'pedido', telefone: '5500900000001', nome: 'Maria Teste',
    itens_json: [
      { id: 'PAO', nome: 'Pão de queijo', unidade: 'un', quantidade: 10, preco: 4.5, subtotal: 45 },
      { id: 'SUCO', nome: 'Suco de laranja', unidade: 'un', quantidade: 2, preco: 9, subtotal: 18 },
    ],
    total: 68, entrega_tipo: 'entrega', endereco: 'Rua Exemplo, 10 - Centro',
    data_hora_desejada: '2026-12-17T17:30:00-03:00', origem: 'basico', observacoes: 'Taxa de entrega: R$ 5,00',
  }]);
  assert.deepEqual(c.sessao.carrinho, {}, 'dados pessoais saem da sessão');
});

test('retirada não cobra taxa nem pede endereço', () => {
  const [pedido] = ateOResumo().clicar('Confirmar').solicitacoes;
  assert.deepEqual([pedido.total, pedido.endereco, pedido.observacoes], [45, null, null]);
});

test('confirmar duas vezes grava um pedido só', () => {
  const c = ateOResumo();
  const { id } = c.ultima[1].botoes[0];
  assert.equal(c.id(id).id(id).solicitacoes.length, 1);
  assert.match(c.texto, /carrinho está vazio/);
});

test('adicionar o mesmo item soma', () => {
  const c = ateOCarrinho().clicar('Continuar comprando', 'Pães').comprar('Pão de queijo', 5);
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'PAO', qtd: 15 }]);
});

test('quantidade inválida pergunta de novo, sem mexer no carrinho', () => {
  const c = novoCliente().clicar('Ver cardápio', 'Pães', 'Pão de queijo', 'Adicionar');
  for (const texto of ['muitos', '0', '-1', '1000', '2,5', '']) {
    c.escrever(texto);
    assert.match(c.texto, /número inteiro de 1 a 999/);
    assert.equal(c.sessao.carrinho.itens.length, 0);
  }
  assert.equal(c.escrever('7').sessao.carrinho.itens[0].qtd, 7);
  c.clicar('Continuar comprando', 'Pães').comprar('Pão de queijo', 995);
  assert.match(c.texto, /já tem 7/);
});

test('encomenda de 48 horas: nem botão, nem texto, nem id forjado furam o prazo', () => {
  const c = ateOCarrinho().clicar('Continuar comprando', 'Pães').comprar('Bolo de aniversário', 1)
    .clicar('Finalizar').escrever('Maria').clicar('Retirar na loja');
  assert.match(c.texto, /48 horas de antecedência/);
  assert.equal(c.ultima[0].opcoes[0].titulo, 'Sexta (18/12)');
  c.clicar('Sexta (18/12)').escrever('10h');
  assert.match(c.texto, /cedo demais.*sexta \(18\/12\), às 15:00/);
  assert.match(c.id('hora:2026-12-16T17:00').texto, /cedo demais/);
});

test('encomenda adicionada depois de escolher o horário obriga a escolher outro', () => {
  const c = ateOResumo().clicar('Alterar', 'Adicionar mais itens', 'Pães').comprar('Bolo de aniversário', 1).clicar('Finalizar');
  assert.match(c.texto, /cedo demais/);
  assert.equal(c.sessao.estado, 'dia');
});

test('fechado: hoje some e a hora digitada é recusada', () => {
  const c = ateOCarrinho({ agora: '2026-12-16T21:00:00.000-03:00' }).clicar('Finalizar').escrever('Maria').clicar('Retirar na loja');
  assert.equal(c.ultima[0].opcoes[0].titulo, 'Amanhã (17/12)');
  assert.match(c.clicar('Amanhã (17/12)').escrever('23h').texto, /fechados/);
});

test('dia inteiro de horários: páginas, "Outro dia" e texto que não é hora', () => {
  const c = ateOCarrinho().clicar('Finalizar').escrever('Maria').clicar('Retirar na loja', 'Amanhã (17/12)');
  assert.match(c.escrever('de tarde').texto, /Não entendi esse horário/);
  assert.equal(c.clicar('Ver mais', '19:00').sessao.estado, 'resumo');
  c.clicar('Alterar', 'Dia e horário', 'Amanhã (17/12)', 'Outro dia');
  assert.equal(c.sessao.estado, 'dia');
});

test('horário venceu entre o resumo e o confirmar: não grava', () => {
  const c = ateOResumo();
  c.sessao.atualizado_em = c.agora = '2026-12-16T16:45:00.000-03:00';
  c.clicar('Confirmar');
  assert.equal(c.solicitacoes.length, 0);
  assert.match(c.texto, /cedo demais/);
});

test('preço mudou antes do confirmar: mostra o novo total e não grava', () => {
  const c = ateOResumo();
  c.catalogo[0].preco = 5;
  c.clicar('Confirmar');
  assert.equal(c.solicitacoes.length, 0);
  assert.match(c.texto, /valor do pedido mudou[\s\S]*R\$ 50,00/);
  assert.equal(c.clicar('Confirmar').solicitacoes[0].total, 50);
});

test('item ficou indisponível: sai do carrinho com aviso', () => {
  const c = ateOCarrinho().clicar('Continuar comprando', 'Pães').comprar('Suco de laranja', 1);
  c.catalogo[0].disponivel = false;
  c.clicar('Finalizar');
  assert.match(c.texto, /indisponíveis/);
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'SUCO', qtd: 1 }]);
  c.catalogo[1].disponivel = false;
  assert.match(c.escrever('Maria').texto, /carrinho está vazio/);
});

test('alterar: quantidade, remover, nome e entrega voltam ao resumo', () => {
  const c = ateOResumo().clicar('Alterar', 'Quantidades', 'Pão de queijo').escrever('3').clicar('Finalizar');
  assert.match(c.texto, /Total: R\$ 13,50/);
  assert.match(c.clicar('Alterar', 'Nome').escrever('João').texto, /Nome: João/);
  assert.match(c.clicar('Alterar', 'Entrega ou retirada', 'Receber em casa', 'Vila Nova').escrever('Rua B, 20').texto, /Total: R\$ 22,50/);
  assert.match(c.clicar('Alterar', 'Quantidades', 'Pão de queijo', 'Remover item').texto, /carrinho está vazio/);
});

test('bairro fora da lista oferece retirada', () => {
  const c = ateOCarrinho().clicar('Finalizar').escrever('Maria').clicar('Receber em casa', 'Outro bairro');
  assert.match(c.texto, /só entregamos/);
  assert.equal(c.clicar('Retirar na loja').sessao.estado, 'dia');
  assert.equal(c.id('bairro:Lua').sessao.estado, 'bairro', 'bairro forjado não passa');
});

test('nome e endereço inválidos', () => {
  const c = ateOCarrinho().clicar('Finalizar');
  for (const nome of ['123', '', 'x'.repeat(61)]) assert.equal(c.escrever(nome).sessao.estado, 'nome');
  c.escrever('Zé').clicar('Receber em casa', 'Centro');
  assert.equal(c.escrever('ali').sessao.estado, 'endereco');
});

test('no meio do pedido: menu guarda o carrinho, cancelar limpa', () => {
  const c = ateOCarrinho().clicar('Finalizar').escrever('menu');
  assert.equal(c.clicar('Ver carrinho (1)').sessao.estado, 'carrinho');
  c.clicar('Finalizar').escrever('Maria').escrever('sei lá');
  assert.match(c.texto, /Não entendi[\s\S]*Como prefere receber/);
  assert.deepEqual(c.escrever('cancelar').sessao.carrinho, {});
});

test('sessão expirada: botão de finalizar antigo avisa que o carrinho está vazio', () => {
  const c = ateOCarrinho();
  c.agora = '2026-12-16T15:31:00.000-03:00';
  assert.match(c.clicar('Finalizar').texto, /carrinho está vazio/);
});

test('negócio que só entrega ou só retira não pergunta', () => {
  const so = (tipos) => ateOCarrinho({ negocio: { ...padaria, entrega: { ...padaria.entrega, tipos } } }).clicar('Finalizar').escrever('Maria').sessao.estado;
  assert.equal(so(['retirada']), 'dia');
  assert.equal(so(['entrega']), 'bairro');
});

test('carrinho cheio: resumo com 20 itens cabe e o 21º é recusado', () => {
  const c = novoCliente();
  c.catalogo = Array.from({ length: 21 }, (_, i) => item(`I${i}`, `Produto de nome bem comprido número ${i}`, 999.99));
  for (let i = 0; i < 21; i += 1) c.id(`qtd:999:I${i}`);
  assert.match(c.texto, /até 20 itens/);
  c.clicar('Finalizar').escrever('Maria').clicar('Retirar na loja', 'Hoje (16/12)', '17:00');
  assert.match(c.texto, /Total: R\$ 19\.979\.800,20/);
  c.clicar('Alterar', 'Quantidades', 'Ver mais', 'Ver mais');
});

test('botão velho de remover um item que já saiu não quebra', () => {
  assert.match(ateOCarrinho().id('remover:SUCO').texto, /não está mais no carrinho/);
  assert.match(novoCliente().id('mudar:PAO').texto, /carrinho está vazio/);
  assert.match(novoCliente().id('alterar').texto, /carrinho está vazio/);
  assert.match(novoCliente().id('hora:2026-12-17T10:00').texto, /carrinho está vazio/);
});
