// Roteiros: conversas inteiras, com um catálogo de mentira no lugar do banco.
//
// Cada mensagem do bot custa dinheiro (a Meta cobra por mensagem entregue),
// então os roteiros também CONTAM as mensagens e mostram um placar no fim.
// Um roteiro com "maximo" falha se o bot passar dele.
const test = require('node:test');
const assert = require('node:assert/strict');
const { decidir, montar, LIMITE } = require('./motor.js');
const padaria = require('../../config/negocios/padaria/negocio.json');
const restaurante = require('../../config/negocios/restaurante/negocio.json');
const salao = require('../../config/negocios/salao/negocio.json');

// A agenda de exemplo de cada perfil, lida do CSV (o mesmo que vai para o banco)
function agendaDe(perfil) {
  const [cabecalho, ...linhas] = require('node:fs').readFileSync(require('node:path').join(__dirname, `../../dados/exemplos/${perfil}/agenda.csv`), 'utf8').trim().split(/\r?\n/);
  const colunas = cabecalho.split(',');
  return linhas.map((linha) => Object.fromEntries(linha.split(',').map((valor, i) => [colunas[i], /^\d+$/.test(valor) ? Number(valor) : valor])));
}

const placar = [];
let roteiroAtual;

function roteiro(nome, opcoes, fn) {
  if (typeof opcoes === 'function') [opcoes, fn] = [{}, opcoes];
  test(nome, () => {
    roteiroAtual = { nome, conversas: [], maximo: opcoes.maximo };
    placar.push(roteiroAtual);
    fn();
    for (const { mensagens } of roteiroAtual.conversas) {
      if (opcoes.maximo) assert.ok(mensagens <= opcoes.maximo, `o bot mandou ${mensagens} mensagens; o máximo é ${opcoes.maximo}`);
    }
  });
}

test.after(() => {
  const conversas = placar.flatMap((r) => r.conversas);
  const soma = conversas.reduce((total, { mensagens }) => total + mensagens, 0);
  const linhas = placar.map((r) => `${r.conversas.map((c) => c.mensagens).join('+').padStart(9)}  ${r.nome}${r.maximo ? ` (máximo ${r.maximo})` : ''}`);
  if (process.env.PLACAR_JSON) require('node:fs').writeFileSync(process.env.PLACAR_JSON, JSON.stringify(placar));
  console.log(['', 'MENSAGENS DO BOT POR ROTEIRO', ...linhas, `Média: ${(soma / conversas.length).toFixed(1)} mensagens por conversa (${conversas.length} conversas)`, ''].join('\n'));
});

const item = (id, nome, preco, extra = {}) => ({ id, nome, categoria: 'Pães', preco, unidade: 'un', disponivel: true, descricao: '', alergenicos_ou_obs: '', antecedencia_horas: 0, ...extra });

const RESPOSTAS = [{ pergunta_curta: 'Horário', resposta: 'Das 6h às 20h.' }, { pergunta_curta: 'Pagamento', resposta: 'Pix, cartão e dinheiro.' }];

// Um cliente de mentira: guarda a sessão entre as mensagens, como o n8n faz.
// "perfil" é o nome do WhatsApp, que a Meta manda junto com cada mensagem.
function novoCliente({ agora = '2026-12-16T15:00:00.000-03:00', negocio = padaria, perfil = 'Maria Teste', canal, agenda = [] } = {}) {
  const conversa = { mensagens: 0 };
  roteiroAtual.conversas.push(conversa);
  const cliente = {
    agora,
    negocio,
    sessao: null,
    catalogo: [item('PAO', 'Pão de queijo', 4.5), item('SUCO', 'Suco de laranja', 9), item('BOLO', 'Bolo de aniversário', 75, { unidade: 'kg', antecedencia_horas: 48 }), item('FRANCES', 'Pão francês', 0.9)],
    solicitacoes: [],
    agenda,
    ocupadas: [], // vagas já pedidas: [{ servico, quando, vagas }]
    enviar(mensagem) {
      const entrada = { telefone: '5500900000001', mensagem: { nome_perfil: perfil, canal, ...mensagem }, sessao: cliente.sessao, agora: cliente.agora };
      const decisao = decidir({ ...entrada, negocio: cliente.negocio });
      cliente.consulta = decisao.consulta;
      const dados = {
        buscar_itens: cliente.catalogo.filter((i) => decisao.ids.includes(i.id)),
        listar_itens: cliente.catalogo.filter((i) => i.disponivel),
        listar_categorias: [{ categoria: 'Pães' }],
        respostas_frequentes: RESPOSTAS,
        horarios_livres: cliente.agenda,
      }[decisao.consulta] ?? [];
      const saida = JSON.parse(JSON.stringify(montar(entrada, { decisao, dados, negocio: cliente.negocio, ocupadas: cliente.ocupadas })));
      cliente.saida = saida;
      if (saida.respostas.length === 0) return cliente; // silêncio: uma pessoa atende
      conferirLimites(saida.respostas);
      conversa.mensagens += saida.respostas.length;
      cliente.sessao = { ...saida.nova_sessao, atualizado_em: cliente.agora };
      if (saida.solicitacao) cliente.solicitacoes.push(saida.solicitacao);
      [cliente.ultima] = saida.respostas;
      cliente.opcoes = cliente.ultima.opcoes ?? cliente.ultima.botoes ?? [];
      cliente.texto = cliente.ultima.texto;
      return cliente;
    },
    escrever: (...textos) => textos.reduce((_, texto) => cliente.enviar({ texto }), cliente),
    id: (id) => cliente.enviar({ id_do_botao: id }),
    // Só deixa clicar no que está na tela, como no WhatsApp de verdade
    clicar(...titulos) {
      for (const titulo of titulos) {
        const opcao = cliente.opcoes.find((o) => o.titulo === titulo);
        assert.ok(opcao, `"${titulo}" não está em: ${cliente.opcoes.map((o) => o.titulo).join(', ')}`);
        cliente.id(opcao.id);
      }
      return cliente;
    },
  };
  return cliente.escrever('oi');
}

function conferirLimites(respostas) {
  assert.equal(respostas.length, 1, 'regra de economia: uma mensagem por turno');
  const [r] = respostas;
  const opcoes = r.opcoes ?? r.botoes ?? [];
  assert.ok(Array.from(r.texto).length <= (r.tipo === 'texto' ? LIMITE.texto : LIMITE.textoComOpcoes));
  assert.ok(!r.texto.endsWith('…'), 'texto cortado no fim');
  assert.ok(opcoes.length <= (r.tipo === 'botoes' ? LIMITE.botoes : LIMITE.opcoes));
  assert.equal(new Set(opcoes.map((o) => o.id)).size, opcoes.length, 'ids repetidos');
  for (const o of opcoes) assert.ok(Array.from(o.titulo).length <= (r.tipo === 'botoes' ? LIMITE.tituloBotao : LIMITE.tituloOpcao));
}

const ateOCarrinho = (opcoes) => novoCliente(opcoes).clicar('Ver cardápio', 'Pães', 'Pão de queijo').escrever('10');
const ateOResumo = (opcoes) => ateOCarrinho(opcoes).clicar('Finalizar');

// ---------- Economia ----------

roteiro('pedido completo com entrega', { maximo: 6 }, () => {
  const c = novoCliente().clicar('Ver cardápio', 'Pães').escrever('10 pães de queijo, 2 sucos de laranja');
  assert.match(c.texto, /10x Pão de queijo: R\$ 45,00\n2x Suco de laranja: R\$ 18,00/);
  assert.deepEqual(c.opcoes.map((o) => o.titulo), ['Continuar comprando', 'Finalizar', 'Limpar']);
  c.escrever('João Silva, entrega, centro, Rua Exemplo, 10, amanhã 17h30');
  assert.match(c.texto, /Subtotal: R\$ 63,00\nTaxa de entrega: R\$ 5,00\n\*Total: R\$ 68,00\*/);
  assert.match(c.texto, /Nome: João Silva\n🛵 Entregar em: Rua Exemplo, 10 - Centro\n🕒 Quando: Amanhã \(17\/12\), às 17:30/);
  assert.equal(c.solicitacoes.length, 0, 'nada é gravado antes de confirmar');
  c.clicar('Enviar pedido');
  assert.match(c.texto, /Recebemos/);
  assert.deepEqual(c.solicitacoes.map(({ chave, ...resto }) => resto), [{
    tipo: 'pedido', telefone: '5500900000001', nome: 'João Silva',
    itens_json: [
      { id: 'PAO', nome: 'Pão de queijo', unidade: 'un', quantidade: 10, preco: 4.5, subtotal: 45 },
      { id: 'SUCO', nome: 'Suco de laranja', unidade: 'un', quantidade: 2, preco: 9, subtotal: 18 },
    ],
    total: 68, entrega_tipo: 'entrega', endereco: 'Rua Exemplo, 10 - Centro',
    data_hora_desejada: '2026-12-17T17:30:00-03:00', origem: 'basico', canal: 'whatsapp', observacoes: 'Taxa de entrega: R$ 5,00',
  }]);
  assert.deepEqual(c.sessao.carrinho, {}, 'dados pessoais saem da sessão');
});

roteiro('retirada não cobra taxa nem pede endereço', { maximo: 7 }, () => {
  // Só com toques, sem escrever nada depois do "oi"
  const c = novoCliente().clicar('Ver cardápio', 'Pães', 'Pão de queijo', '2', 'Finalizar');
  assert.match(c.texto, /Nome: Maria Teste\n🏪 Retirar na loja\n🕒 Quando: Hoje \(16\/12\), às 16:00 \(o mais cedo possível\)/);
  const [pedido] = c.clicar('Enviar p/ retirada').solicitacoes;
  assert.deepEqual([pedido.total, pedido.entrega_tipo, pedido.endereco, pedido.observacoes, pedido.data_hora_desejada], [9, 'retirada', null, null, '2026-12-16T16:00:00-03:00']);
});

roteiro('entrega pedida por botão, 1 item', () => {
  const c = ateOResumo().clicar('Quero entrega');
  assert.match(c.texto, /• bairro\n• rua e número\n• dia e horário/);
  assert.match(c.texto, /Entregamos em: Centro \(R\$ 5,00\)/);
  c.escrever('Centro, Rua Exemplo 10').clicar('Enviar pedido');
  assert.deepEqual([c.solicitacoes[0].total, c.solicitacoes[0].endereco], [50, 'Rua Exemplo 10 - Centro']);
});

roteiro('entrega escrita direto no resumo, 1 item', { maximo: 8 }, () => {
  const c = ateOResumo();
  assert.match(c.texto, /Quer entrega ou outro horário\?.*Exemplo: entrega, Centro, Rua Exemplo 10, amanhã 17h/);
  c.escrever('entrega, Centro, Rua Exemplo 10');
  assert.match(c.texto, /Quer outro horário\?.*Exemplo: amanhã 17h$/);
  assert.equal(c.clicar('Enviar pedido').solicitacoes[0].total, 50);
});

roteiro('dúvida simples', { maximo: 2 }, () => {
  assert.match(novoCliente().clicar('Dúvidas').texto, /\*Horário\*\nDas 6h às 20h\.\n\n\*Pagamento\*/);
});

// ---------- Carrinho ----------

roteiro('confirmar duas vezes grava um pedido só', () => {
  const c = ateOResumo();
  const { id } = c.opcoes[0];
  assert.equal(c.id(id).id(id).solicitacoes.length, 1);
  assert.match(c.texto, /carrinho está vazio/);
});

roteiro('adicionar o mesmo item soma', () => {
  const c = ateOCarrinho().clicar('Continuar comprando', 'Pães', 'Pão de queijo').escrever('5');
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'PAO', qtd: 15 }]);
});

roteiro('quantidade inválida pergunta de novo, sem mexer no carrinho', () => {
  const c = novoCliente().clicar('Ver cardápio', 'Pães', 'Pão de queijo');
  for (const texto of ['muitos', '0', '-1', '1000', '2,5', '']) {
    c.escrever(texto);
    assert.match(c.texto, /número inteiro de 1 a 999[\s\S]*\*Quantos você quer\?\*/);
    assert.equal(c.sessao.carrinho.itens, undefined);
  }
  assert.equal(c.escrever('7').sessao.carrinho.itens[0].qtd, 7);
  assert.match(c.clicar('Continuar comprando', 'Pães', 'Pão de queijo').escrever('995').texto, /já tem 7/);
});

roteiro('vários itens: ambíguo, inexistente e quantidade zero', () => {
  const c = novoCliente().escrever('3 pão, 2 suco e 4 pizza');
  assert.match(c.texto, /"pão" pode ser: Pão de queijo, Pão francês/);
  assert.match(c.texto, /Não encontrei "pizza"/);
  assert.match(c.texto, /Adicionado: 2x Suco de laranja/);
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'SUCO', qtd: 2 }]);
  assert.match(novoCliente().escrever('5 pizzas').texto, /Não encontrei "pizzas"/);
  assert.match(novoCliente().escrever('0 pão de queijo').texto, /Não entendi/);
});

roteiro('alterar: quantidade, remover, nome e entrega voltam ao resumo', () => {
  const c = ateOResumo().clicar('Alterar', 'Quantidades', 'Pão de queijo').escrever('3').clicar('Finalizar');
  assert.match(c.texto, /Total: R\$ 13,50/);
  assert.match(c.clicar('Alterar', 'Nome').escrever('João').texto, /Nome: João/);
  assert.match(c.clicar('Quero entrega').escrever('Rua B, 20, Vila Nova').texto, /Total: R\$ 22,50/);
  assert.match(c.clicar('Alterar', 'Quantidades', 'Pão de queijo', 'Remover item').texto, /carrinho está vazio/);
});

roteiro('item ficou indisponível: sai do carrinho com aviso', () => {
  const c = ateOCarrinho().escrever('1 suco');
  c.catalogo[0].disponivel = false;
  c.clicar('Finalizar');
  assert.match(c.texto, /indisponíveis/);
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'SUCO', qtd: 1 }]);
  c.catalogo[1].disponivel = false;
  assert.match(c.clicar('Enviar p/ retirada').texto, /carrinho está vazio/);
});

roteiro('carrinho cheio: resumo com 20 itens cabe e o 21º é recusado', () => {
  const c = novoCliente();
  c.catalogo = Array.from({ length: 21 }, (_, i) => item(`I${i}`, `Produto de nome bem comprido número ${i}`, 999.99));
  for (let i = 0; i < 21; i += 1) c.id(`qtd:999:I${i}`);
  assert.match(c.texto, /até 20 itens/);
  c.clicar('Continuar comprando').escrever('menu').clicar('Ver carrinho (20)', 'Finalizar');
  assert.match(c.texto, /… e mais \d+ itens[\s\S]*Total: R\$ 19\.979\.800,20/);
  c.clicar('Alterar', 'Quantidades', 'Ver mais', 'Ver mais');
});

roteiro('botão velho de remover um item que já saiu não quebra', () => {
  assert.match(ateOCarrinho().id('remover:SUCO').texto, /não está mais no carrinho/);
  for (const id of ['mudar:PAO', 'alterar', 'alterar_itens:1', 'trocar:nome', 'dias', 'dia:2026-12-17', 'hora:2026-12-17T10:00', 'entrega:entrega', 'confirmar:1:retirada:2026-12-17T10:00']) {
    assert.match(novoCliente().id(id).texto, /carrinho está vazio/, id);
  }
});

// ---------- Horário ----------

roteiro('encomenda de 48 horas: nem botão, nem texto, nem id forjado furam o prazo', () => {
  const c = ateOCarrinho().escrever('1 bolo de aniversário').clicar('Finalizar');
  assert.match(c.texto, /Quando: Sexta \(18\/12\), às 15:30/);
  c.escrever('amanhã 10h');
  assert.match(c.texto, /cedo demais.*sexta \(18\/12\), às 15:00[\s\S]*48 horas de antecedência/);
  assert.equal(c.opcoes[0].titulo, 'Sexta (18/12)');
  assert.match(c.id('hora:2026-12-16T17:00').texto, /cedo demais/);
  assert.match(c.id('confirmar:12000:retirada:2026-12-16T17:00').texto, /cedo demais/);
  assert.equal(c.solicitacoes.length, 0);
});

roteiro('encomenda adicionada depois de escolher o horário obriga a escolher outro', () => {
  const c = ateOResumo().escrever('hoje 18h').escrever('1 bolo').clicar('Finalizar');
  assert.match(c.texto, /cedo demais/);
  assert.equal(c.sessao.estado, 'dia');
});

roteiro('fechado: hoje some e a hora digitada é recusada', () => {
  const c = ateOResumo({ agora: '2026-12-16T21:00:00.000-03:00' });
  assert.match(c.texto, /Amanhã \(17\/12\), às 06:00/);
  c.escrever('amanhã 23h');
  assert.match(c.texto, /fechados/);
  assert.equal(c.opcoes[0].titulo, 'Amanhã (17/12)');
});

roteiro('dia inteiro de horários: páginas, "Outro dia" e texto que não é hora', () => {
  const c = ateOResumo().clicar('Alterar', 'Dia e horário', 'Amanhã (17/12)');
  assert.match(c.escrever('de tardinha').texto, /Não entendi[\s\S]*qual horário/);
  assert.equal(c.clicar('Ver mais', '19:00').sessao.estado, 'resumo');
  assert.equal(c.clicar('Alterar', 'Dia e horário', 'Amanhã (17/12)', 'Outro dia').sessao.estado, 'dia');
});

roteiro('só a hora: escolhe o primeiro dia em que ela serve', () => {
  assert.match(ateOResumo().escrever('18h').texto, /Hoje \(16\/12\), às 18:00/);
  assert.match(ateOResumo().escrever('10h').texto, /Amanhã \(17\/12\), às 10:00/);
});

roteiro('horário venceu entre o resumo e o confirmar: não grava', () => {
  const c = ateOResumo().escrever('hoje 17h');
  c.sessao.atualizado_em = c.agora = '2026-12-16T16:45:00.000-03:00';
  assert.match(c.clicar('Enviar p/ retirada').texto, /cedo demais/);
  assert.equal(c.solicitacoes.length, 0);
});

roteiro('horário sugerido aguenta 15 minutos de leitura', () => {
  const c = ateOResumo();
  c.sessao.atualizado_em = c.agora = '2026-12-16T15:15:00.000-03:00';
  assert.equal(c.clicar('Enviar p/ retirada').solicitacoes[0].data_hora_desejada, '2026-12-16T16:00:00-03:00');
  const lento = ateOResumo();
  lento.agora = '2026-12-16T15:29:00.000-03:00';
  lento.sessao.atualizado_em = lento.agora;
  lento.catalogo[0].antecedencia_horas = 2;
  assert.match(lento.clicar('Enviar p/ retirada').texto, /cedo demais[\s\S]*às 18:00/);
  assert.equal(lento.solicitacoes.length, 0);
});

// ---------- Dados do cliente ----------

roteiro('preço mudou antes do confirmar: mostra o novo total e não grava', () => {
  const c = ateOResumo();
  c.catalogo[0].preco = 5;
  c.clicar('Enviar p/ retirada');
  assert.equal(c.solicitacoes.length, 0);
  assert.match(c.texto, /pedido mudou[\s\S]*R\$ 50,00/);
  assert.equal(c.clicar('Enviar p/ retirada').solicitacoes[0].total, 50);
});

roteiro('botão "Enviar p/ retirada" antigo não vale depois de pedir entrega', () => {
  const c = ateOResumo();
  const antigo = c.opcoes[0].id;
  c.escrever('entrega, Centro, Rua Exemplo 10').id(antigo);
  assert.match(c.texto, /pedido mudou[\s\S]*Entregar em/);
  assert.equal(c.solicitacoes.length, 0);
});

roteiro('bairro fora da lista oferece retirada', () => {
  const c = ateOResumo().clicar('Quero entrega').escrever('Rua B, 20, Lua');
  assert.match(c.texto, /• bairro\n[\s\S]*Entregamos em: Centro/);
  assert.equal(c.clicar('Retirar na loja').sessao.estado, 'resumo');
});

roteiro('nome e endereço inválidos', () => {
  const c = ateOCarrinho({ perfil: '🌟' }).clicar('Finalizar');
  assert.match(c.texto, /• seu nome\n• retirada ou entrega/);
  for (const texto of ['123', '', '???']) assert.equal(c.escrever(texto).sessao.estado, 'dados', texto);
  c.escrever('Zé');
  assert.match(c.texto, /Nome: Zé/);
  c.clicar('Quero entrega');
  for (const texto of ['ali', `Rua ${'x'.repeat(130)} 1`]) assert.equal(c.escrever(`${texto}, Centro`).sessao.estado, 'dados');
  assert.match(c.escrever('Rua das Flores sem número').texto, /Entregar em: Rua das Flores sem número - Centro/);
});

roteiro('sem nome no perfil: uma pergunta só pede tudo', { maximo: 6 }, () => {
  const c = novoCliente({ perfil: undefined }).escrever('10 pão de queijo').clicar('Finalizar').escrever('Ana Souza, retirada, sexta 9h');
  assert.match(c.texto, /Nome: Ana Souza\n🏪 Retirar na loja\n🕒 Quando: Sexta \(18\/12\), às 09:00/);
  assert.equal(c.clicar('Enviar pedido').solicitacoes[0].nome, 'Ana Souza');
});

roteiro('no meio do pedido: menu guarda o carrinho, cancelar limpa', () => {
  const c = ateOResumo().escrever('menu');
  assert.equal(c.clicar('Ver carrinho (1)').sessao.estado, 'carrinho');
  assert.match(c.escrever('quanto custa').texto, /Não entendi[\s\S]*Seu carrinho/);
  assert.match(c.clicar('Finalizar').escrever('sei lá').texto, /Não entendi[\s\S]*Nome: Maria Teste/);
  assert.deepEqual(c.escrever('cancelar').sessao.carrinho, {});
});

roteiro('sessão expirada: botão de finalizar antigo avisa que o carrinho está vazio', () => {
  const c = ateOCarrinho();
  c.agora = '2026-12-16T15:31:00.000-03:00';
  assert.match(c.clicar('Finalizar').texto, /carrinho está vazio/);
});

roteiro('negócio que só entrega ou só retira não pergunta', () => {
  const so = (tipos) => ateOResumo({ negocio: { ...padaria, entrega: { ...padaria.entrega, tipos } } });
  const retirada = so(['retirada']);
  assert.deepEqual(retirada.opcoes.map((o) => o.titulo), ['Enviar pedido', 'Alterar', 'Cancelar']);
  assert.match(retirada.escrever('entrega, Centro, Rua A 1').texto, /Não fazemos entrega[\s\S]*Retirar na loja/);
  assert.equal(so(['entrega']).sessao.estado, 'dados');
});

// ---------- Atendente ----------

roteiro('atendente: bot fica quieto, mas o cliente volta escrevendo menu', () => {
  const c = ateOCarrinho().escrever('atendente');
  assert.match(c.texto, /Chamei uma pessoa/);
  assert.equal(c.saida.atendente, 'chamar');
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'PAO', qtd: 10 }], 'o carrinho continua guardado');
  c.sessao.humano = true; // o n8n marca no banco
  c.escrever('alô?');
  assert.deepEqual(c.saida.respostas, []);
  assert.equal(c.saida.atendente, null);
  c.enviar({ nao_suportada: true });
  assert.deepEqual(c.saida.respostas, [], 'nem foto quebra o silêncio');
  c.escrever('menu');
  assert.equal(c.saida.atendente, 'liberar');
  assert.match(c.texto, /Como posso ajudar/);
});

roteiro('atendente com a loja fechada: não promete resposta agora', () => {
  assert.match(novoCliente().escrever('atendente').texto, /assim que puder/);
  assert.match(novoCliente({ agora: '2026-12-16T23:00:00.000-03:00' }).escrever('atendente').texto, /estamos fechados: ela responde por aqui assim que abrirmos/);
});

roteiro('pedido guarda de onde veio', () => {
  const c = ateOResumo({ canal: 'simulador' });
  assert.equal(c.clicar('Enviar p/ retirada').solicitacoes[0].canal, 'simulador');
});

// ---------- Reserva de mesa (restaurante) ----------
// 2026-12-16 é uma quarta. O restaurante reserva com 2 horas de antecedência.

const noRestaurante = (opcoes) => novoCliente({ negocio: restaurante, agenda: agendaDe('restaurante'), ...opcoes });
const titulos = (c) => c.opcoes.map((o) => o.titulo);

roteiro('reserva de mesa só com toques', { maximo: 6 }, () => {
  const c = noRestaurante().clicar('Reservar mesa');
  assert.match(c.texto, /Para quantas pessoas\?/);
  c.clicar('4 pessoas');
  assert.deepEqual(titulos(c), ['Hoje (16/12)', 'Amanhã (17/12)', 'Sexta (18/12)', 'Sábado (19/12)', 'Domingo (20/12)', 'Terça (22/12)', 'Quarta (23/12)'], 'segunda fechado');
  c.clicar('Amanhã (17/12)');
  assert.equal(c.opcoes[0].titulo, '19:00');
  c.clicar('20:00');
  assert.match(c.texto, /Confira a sua reserva\*\n\n🍽️ Mesa para 4 pessoas\n👤 Nome: Maria Teste\n🕒 Quando: Amanhã \(17\/12\), às 20:00/);
  assert.equal(c.solicitacoes.length, 0, 'nada é gravado antes de enviar');
  c.clicar('Enviar reserva');
  assert.match(c.texto, /Recebemos o seu pedido de reserva![\s\S]*A reserva só vale depois dessa confirmação/);
  assert.deepEqual(c.solicitacoes.map(({ chave, ...resto }) => resto), [{
    tipo: 'reserva', telefone: '5500900000001', nome: 'Maria Teste',
    itens_json: [{ servico: 'Mesa', nome: 'Mesa para 4 pessoas', quantidade: 1, vagas: 4, capacidade: 30, pessoas: 4 }],
    total: null, entrega_tipo: null, endereco: null, data_hora_desejada: '2026-12-17T20:00:00-03:00',
    origem: 'basico', canal: 'whatsapp', observacoes: null,
  }]);
  assert.equal(c.sessao.carrinho.reserva, undefined);
});

roteiro('reserva escrita de uma vez', { maximo: 4 }, () => {
  const c = noRestaurante().clicar('Reservar mesa').escrever('4 pessoas, sábado 20h');
  assert.match(c.texto, /Mesa para 4 pessoas[\s\S]*Sábado \(19\/12\), às 20:00/);
  assert.equal(c.clicar('Enviar reserva').solicitacoes[0].data_hora_desejada, '2026-12-19T20:00:00-03:00');
});

roteiro('horário lotado não aparece e não é aceito', () => {
  const c = noRestaurante();
  c.ocupadas = [{ servico: 'Mesa', quando: '2026-12-17T20:00', vagas: 28 }]; // quinta tem 30 lugares
  c.clicar('Reservar mesa', '4 pessoas', 'Amanhã (17/12)');
  assert.ok(!titulos(c).includes('20:00') && titulos(c).includes('20:30'));
  c.escrever('20h');
  assert.match(c.texto, /Esse horário não está livre/);
  c.clicar('19:30');
  assert.match(c.texto, /às 19:30/);
  // Alguém pegou a vaga entre o resumo e o clique: não grava
  c.ocupadas.push({ servico: 'Mesa', quando: '2026-12-17T19:30', vagas: 30 });
  c.clicar('Enviar reserva');
  assert.equal(c.solicitacoes.length, 0);
  assert.match(c.texto, /Esse horário não está livre/);
});

roteiro('o mesmo envio repetido tem a mesma chave; um pedido novo, outra', () => {
  const c = noRestaurante().clicar('Reservar mesa').escrever('4 pessoas, sábado 20h');
  const [{ id }] = c.opcoes;
  const antes = JSON.parse(JSON.stringify(c.sessao));
  c.id(id);
  assert.equal(c.sessao.carrinho.marca, undefined, 'depois de enviado, a marca sai');
  // O banco caiu depois de gravar e antes de salvar a conversa: o cliente toca de novo
  c.sessao = antes;
  c.ocupadas = [{ servico: 'Mesa', quando: '2026-12-19T20:00', vagas: 40, marca: antes.carrinho.marca }];
  c.id(id);
  assert.match(c.texto, /Recebemos/, 'a vaga dele mesmo não atrapalha');
  assert.equal(c.solicitacoes[1].chave, c.solicitacoes[0].chave);
  // Depois, outra reserva igual: é um pedido novo
  c.agora = '2026-12-16T15:10:00.000-03:00';
  c.ocupadas = [];
  c.id('reservar').escrever('4 pessoas, sábado 20h').id(id);
  assert.notEqual(c.solicitacoes[2].chave, c.solicitacoes[0].chave);
});

roteiro('reserva: limites e voltas', () => {
  const c = noRestaurante().clicar('Reservar mesa').escrever('20');
  assert.match(c.texto, /Para mais de 12 pessoas, fale com um atendente/);
  c.escrever('10').clicar('Sábado (19/12)', 'Outro dia');
  assert.match(c.texto, /Mesa para 10 pessoas: para qual dia\?/);
  c.escrever('domingo 12h');
  assert.match(c.texto, /Domingo \(20\/12\), às 12:00/);
  c.escrever('Carla Souza'); // no resumo, troca o nome
  assert.match(c.texto, /Nome: Carla Souza/);
  c.clicar('Cancelar');
  assert.equal(c.sessao.carrinho.reserva, undefined);
});

roteiro('reserva não apaga o carrinho do pedido', () => {
  const c = novoCliente({ negocio: restaurante, agenda: agendaDe('restaurante') }).clicar('Ver cardápio', 'Pães', 'Pão de queijo').escrever('2', 'menu');
  c.clicar('Reservar mesa').escrever('2 pessoas, amanhã 21h').clicar('Enviar reserva');
  assert.equal(c.solicitacoes.length, 1);
  assert.deepEqual(c.sessao.carrinho.itens, [{ id: 'PAO', qtd: 2 }]);
});

roteiro('padaria não reserva', () => {
  const c = novoCliente().id('reservar');
  assert.match(c.texto, /Não entendi/);
});

// ---------- Agendamento (salão) ----------

const noSalao = (opcoes) => novoCliente({ negocio: salao, agenda: agendaDe('salao'), ...opcoes });

roteiro('agendamento só com toques', { maximo: 6 }, () => {
  const c = noSalao();
  assert.deepEqual(titulos(c), ['Agendar horário', 'Preços e dúvidas', 'Falar com atendente']);
  c.clicar('Agendar horário');
  assert.deepEqual(titulos(c), ['Corte feminino', 'Corte masculino', 'Escova', 'Manicure', 'Menu principal']);
  c.clicar('Corte feminino');
  assert.equal(c.opcoes[0].titulo, 'Hoje (16/12)', 'ainda dá hoje, 17h');
  c.clicar('Amanhã (17/12)', '10:00');
  assert.match(c.texto, /Confira o seu agendamento\*\n\n📅 Corte feminino\n👤 Nome: Maria Teste/);
  c.clicar('Enviar agendamento');
  assert.match(c.texto, /O agendamento só vale depois dessa confirmação/);
  assert.deepEqual(c.solicitacoes[0].itens_json, [{ servico: 'Corte feminino', nome: 'Corte feminino', quantidade: 1, vagas: 1, capacidade: 2 }]);
  assert.equal(c.solicitacoes[0].tipo, 'agendamento');
});

roteiro('agendamento escrito de uma vez', { maximo: 4 }, () => {
  const c = noSalao().clicar('Agendar horário').escrever('escova sábado 10h');
  assert.match(c.texto, /📅 Escova[\s\S]*Sábado \(19\/12\), às 10:00/);
  c.clicar('Enviar agendamento');
  assert.equal(c.solicitacoes[0].data_hora_desejada, '2026-12-19T10:00:00-03:00');
});

roteiro('agendamento: serviço com 1 vaga ocupada some da lista', () => {
  const c = noSalao();
  c.ocupadas = [{ servico: 'Manicure', quando: '2026-12-17T10:00', vagas: 1 }];
  c.clicar('Agendar horário', 'Manicure', 'Amanhã (17/12)');
  assert.ok(!titulos(c).includes('10:00') && titulos(c).includes('11:00'));
});

roteiro('agendamento sem nome no perfil pergunta o nome', () => {
  const c = noSalao({ perfil: '' }).clicar('Agendar horário').escrever('manicure amanhã 15h');
  assert.match(c.texto, /Em qual nome fica o agendamento\?/);
  c.escrever('Ana');
  assert.match(c.texto, /Nome: Ana/);
  assert.equal(c.clicar('Enviar agendamento').solicitacoes[0].nome, 'Ana');
});

roteiro('agendamento: serviço que não existe', () => {
  const c = noSalao().clicar('Agendar horário').escrever('massagem');
  assert.match(c.texto, /Não encontrei esse serviço/);
});

roteiro('agendamento com muitos serviços: "Ver mais" mostra o resto', () => {
  const agenda = Array.from({ length: 12 }, (_, i) => ({ ...agendaDe('salao')[0], servico: `Serviço ${i + 1}` }));
  const c = noSalao({ agenda }).clicar('Agendar horário', 'Ver mais');
  assert.deepEqual(titulos(c), ['Serviço 9', 'Serviço 10', 'Serviço 11', 'Serviço 12', 'Menu principal']);
  c.clicar('Serviço 12');
  assert.match(c.texto, /Serviço 12: para qual dia/);
});

// ---------- Blocos ligados e desligados ("modos" do negocio.json) ----------

roteiro('blocos: só dúvidas e atendente, sem pedido', () => {
  const c = novoCliente({ negocio: { ...padaria, modos: [], menu_principal: padaria.menu_principal.filter(({ acao }) => ['duvidas', 'atendente'].includes(acao)) } });
  c.escrever('oi');
  assert.deepEqual(titulos(c), ['Dúvidas', 'Falar com atendente']);
  c.escrever('2 pão de queijo');
  assert.match(c.texto, /Não entendi/);
  assert.equal(c.consulta, 'nenhuma'); // nem procura o catálogo, que pode não existir
  c.id('qtd:2:PAO'); // botão antigo, de quando o pedido estava ligado
  assert.match(c.texto, /Não entendi/);
  c.escrever('menu').clicar('Dúvidas');
  assert.match(c.texto, /Das 6h às 20h/);
});

roteiro('blocos: cardápio só para consultar', () => {
  const c = novoCliente({ negocio: { ...padaria, modos: [] } });
  c.escrever('oi');
  assert.deepEqual(titulos(c), ['Ver cardápio', 'Dúvidas', 'Falar com atendente']);
  c.clicar('Ver cardápio', 'Pães');
  assert.doesNotMatch(c.texto, /escreva tudo de uma vez/);
  c.clicar('Pão de queijo');
  assert.match(c.texto, /R\$ 4,50/);
  assert.deepEqual(titulos(c), ['Voltar', 'Menu principal']);
});

roteiro('blocos: modo desligado some do menu, mesmo escrito nele', () => {
  const c = novoCliente({ negocio: { ...restaurante, modos: ['pedido'] }, agenda: agendaDe('restaurante') });
  c.escrever('oi');
  assert.ok(!titulos(c).includes('Reservar mesa') && titulos(c).includes('Pedir para viagem'));
  c.id('reservar');
  assert.match(c.texto, /Não entendi/);
});

roteiro('blocos: tudo ligado ao mesmo tempo', () => {
  const negocio = { ...restaurante, modos: ['pedido', 'reserva', 'agendamento'], agendamento: salao.agendamento, menu_principal: [...restaurante.menu_principal, salao.menu_principal[0]] };
  const c = novoCliente({ negocio, agenda: [...agendaDe('restaurante'), ...agendaDe('salao')] });
  c.escrever('oi');
  assert.equal(c.opcoes.length, 6);
  c.clicar('Agendar horário');
  assert.ok(titulos(c).includes('Manicure') && !titulos(c).includes('Mesa'));
  c.escrever('menu').clicar('Reservar mesa');
  assert.ok(titulos(c).includes('4 pessoas'));
  c.escrever('menu', '2 pão de queijo');
  assert.match(c.texto, /Seu carrinho/);
});

test('menu sem nenhuma opção: o erro diz onde arrumar', () => {
  const negocio = { ...padaria, modos: [], menu_principal: [{ acao: 'fazer_pedido', titulo: 'Pedir' }] };
  const entrada = { telefone: '5500900000001', mensagem: { texto: 'oi' }, sessao: null, agora: '2026-12-16T15:00:00.000-03:00' };
  const decisao = decidir({ ...entrada, negocio });
  assert.throws(() => montar(entrada, { decisao, dados: [], negocio }), /sem nenhuma opção/);
});
