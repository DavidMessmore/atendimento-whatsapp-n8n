// Transforma as linhas da planilha do Google no mesmo formato que o Postgres
// devolve. Assim o resto do bot não sabe de onde vieram os dados.
//
// Planilha é editada à mão, então erros acontecem. Uma linha com problema é
// ignorada e vira um aviso: ela não pode parar o atendimento.
const { normalizar } = require('./calculos.js'); // @so-testes

// "Preço " e "preco" são a mesma coluna
function arrumarLinha(linha) {
  return Object.fromEntries(Object.entries(linha).map(([coluna, valor]) => [
    normalizar(coluna),
    typeof valor === 'string' ? valor.trim() : valor ?? '',
  ]));
}

// Lê uma aba: confere as colunas, pula linhas vazias e passa cada uma por
// "ler", que devolve o registro pronto ou um texto dizendo o que está errado.
function lerAba(aba, linhas, obrigatorias, ler) {
  const avisos = [];
  const dados = [];
  const vistos = new Set();
  const arrumadas = linhas.map(arrumarLinha);
  const colunas = new Set(arrumadas.flatMap(Object.keys));
  const faltam = obrigatorias.filter((coluna) => !colunas.has(coluna));
  arrumadas.forEach((linha, i) => {
    const { row_number: numero = i + 2, ...valores } = linha;
    if (Object.values(valores).every((valor) => valor === '')) return;
    if (faltam.length > 0) throw new Error(`Aba "${aba}": falta a coluna ${faltam.join(', ')}`);

    const vazia = obrigatorias.find((coluna) => (linha[coluna] ?? '') === '');
    const lido = vazia ? `a coluna ${vazia} está vazia` : ler(linha);
    const chave = String(linha[obrigatorias[0]]);
    if (typeof lido === 'string') avisos.push(`Aba "${aba}", linha ${numero}, ignorada: ${lido}`);
    else if (vistos.has(chave)) avisos.push(`Aba "${aba}", linha ${numero}, ignorada: ${obrigatorias[0]} "${chave}" repetido`);
    else {
      vistos.add(chave);
      dados.push(lido);
    }
  });
  return { dados, avisos };
}

// 8.5, "8,50" ou "R$ 1.234,50" -> número com duas casas; null se não der
function lerPreco(valor) {
  let texto = String(valor).replace(/[R$\s]/g, '');
  if (typeof valor === 'number') texto = valor.toFixed(2);
  else if (texto.includes(',')) texto = texto.replaceAll('.', '').replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(texto) ? Number(texto) : null;
}

// Célula vazia vale 0; null se não for um número inteiro
function lerInteiro(valor) {
  if (valor === '') return 0;
  return /^\d+$/.test(String(valor)) ? Number(valor) : null;
}

function lerSimNao(valor) {
  const texto = normalizar(valor);
  if (['sim', 's', 'true', 'verdadeiro', '1'].includes(texto)) return true;
  if (['nao', 'n', 'false', 'falso', '0'].includes(texto)) return false;
  return null;
}

const porOrdem = (campo) => (a, b) => a.ordem - b.ordem || a[campo].localeCompare(b[campo], 'pt-BR');

function lerCatalogo(linhas) {
  const { dados, avisos } = lerAba('catalogo', linhas, ['id', 'nome', 'categoria', 'preco', 'disponivel'], (linha) => {
    const preco = lerPreco(linha.preco);
    const disponivel = lerSimNao(linha.disponivel);
    const antecedencia = lerInteiro(linha.antecedencia_horas ?? '');
    const ordem = lerInteiro(linha.ordem ?? '');
    if (preco === null) return `preço inválido "${linha.preco}"`;
    if (disponivel === null) return `em disponivel, use sim ou não (veio "${linha.disponivel}")`;
    if (antecedencia === null) return `antecedencia_horas inválida "${linha.antecedencia_horas}"`;
    if (ordem === null) return `ordem inválida "${linha.ordem}"`;
    return {
      id: String(linha.id),
      nome: String(linha.nome),
      categoria: String(linha.categoria),
      preco,
      unidade: String(linha.unidade || 'un'),
      disponivel,
      descricao: String(linha.descricao ?? ''),
      alergenicos_ou_obs: String(linha.alergenicos_ou_obs ?? ''),
      antecedencia_horas: antecedencia,
      ordem,
    };
  });
  return { dados: dados.sort(porOrdem('nome')), avisos };
}

function lerRespostas(linhas) {
  const { dados, avisos } = lerAba('respostas', linhas, ['pergunta_curta', 'resposta'], (linha) => {
    const ordem = lerInteiro(linha.ordem ?? '');
    if (ordem === null) return `ordem inválida "${linha.ordem}"`;
    return { pergunta_curta: String(linha.pergunta_curta), resposta: String(linha.resposta), ordem };
  });
  return { dados: dados.sort(porOrdem('pergunta_curta')), avisos };
}

// As mesmas consultas que os workflows dados.* fazem no Postgres
const consultas = {
  listar_categorias(linhas) {
    const { dados, avisos } = lerCatalogo(linhas);
    // O catálogo já vem em ordem: a categoria entra onde aparece primeiro
    const nomes = [...new Set(dados.filter((item) => item.disponivel).map((item) => item.categoria))];
    return { dados: nomes.map((categoria) => ({ categoria })), avisos };
  },
  listar_itens(linhas, { categoria }) {
    const { dados, avisos } = lerCatalogo(linhas);
    return { dados: dados.filter((item) => item.disponivel && (!categoria || item.categoria === categoria)), avisos };
  },
  buscar_itens(linhas, { ids }) {
    const { dados, avisos } = lerCatalogo(linhas);
    return { dados: dados.filter((item) => ids.includes(item.id)), avisos };
  },
  respostas_frequentes(linhas) {
    const { dados, avisos } = lerRespostas(linhas);
    return { dados: dados.map(({ pergunta_curta, resposta }) => ({ pergunta_curta, resposta })), avisos };
  },
};

// Linha da aba "solicitacoes": uma cópia do pedido para o dono acompanhar
function linhaDaSolicitacao({ id, status }, solicitacao, criadaEm) {
  const { itens_json = [], ...resto } = solicitacao;
  const naPlanilha = (momento) => String(momento ?? '').slice(0, 16).replace(/^(\d{4})-(\d\d)-(\d\d)T/, '$3/$2/$1 ');
  return {
    ...Object.fromEntries(Object.entries(resto).map(([coluna, valor]) => [coluna, valor ?? ''])),
    id,
    status,
    criada_em: naPlanilha(criadaEm),
    data_hora_desejada: naPlanilha(solicitacao.data_hora_desejada),
    itens: itens_json.map(({ quantidade, nome }) => `${quantidade}x ${nome}`).join(', '),
    itens_json: JSON.stringify(itens_json),
  };
}

module.exports = { lerCatalogo, lerRespostas, consultas, linhaDaSolicitacao }; // @so-testes
