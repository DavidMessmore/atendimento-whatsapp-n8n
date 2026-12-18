// Confere, antes de ligar, se o bot consegue usar a planilha do Google.
// Uso: node conferir-planilha.js <id da planilha>   (a chave .json vem pela entrada)
//
// Só lê: não muda nada na planilha. Termina com erro se algo impedir o uso.
const fs = require('node:fs');
const { parar, pedir, entrar } = require('./google-api.js');
const { lerCatalogo, lerRespostas } = require('../code/planilha.js');

const COLUNAS_DE_SOLICITACOES = ['id', 'criada_em', 'tipo', 'telefone', 'nome', 'itens', 'itens_json', 'total', 'entrega_tipo', 'endereco', 'data_hora_desejada', 'status', 'origem', 'observacoes'];

function explicar({ status, corpo }, email) {
  const { message = '', details = [] } = corpo.error ?? {};
  if (details.some(({ reason }) => reason === 'SERVICE_DISABLED') || /has not been used|is disabled/.test(message)) {
    const link = message.match(/https:\/\/\S+/)?.[0] ?? '';
    parar(`falta ativar a API. Abra ${link}, clique em Ativar, espere 2 minutos e rode de novo.`);
  }
  if (status === 403 || status === 404) parar(`a planilha não foi compartilhada com o bot, ou o link está errado.\nCompartilhe como Editor com: ${email}`);
  parar(`o Google respondeu ${status}: ${message}`);
}

async function principal() {
  let chave;
  try {
    chave = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    parar('o arquivo da chave não é um JSON válido.');
  }
  if (chave.type !== 'service_account' || !chave.private_key) parar('este JSON não é a chave de uma conta de serviço.');
  const { client_email: email } = chave;
  const id = encodeURIComponent(process.argv[2]);
  const acesso = await entrar(chave, ['spreadsheets.readonly', 'drive.metadata.readonly']);

  const arquivo = await pedir(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,mimeType,capabilities/canEdit&supportsAllDrives=true`, acesso);
  if (arquivo.status !== 200) explicar(arquivo, email);
  const { name, mimeType, capabilities } = arquivo.corpo;
  if (mimeType !== 'application/vnd.google-apps.spreadsheet') {
    parar(`"${name}" ainda é um arquivo do Excel. Abra no Google e use Arquivo > Salvar como Planilhas Google. Depois compartilhe a cópia nova e use o link dela.`);
  }
  if (!capabilities?.canEdit) parar(`o bot só pode ler. Compartilhe como Editor (e não Leitor) com: ${email}`);

  const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}`;
  const abas = await pedir(`${base}?fields=sheets.properties.title`, acesso);
  if (abas.status !== 200) explicar(abas, email);
  const nomes = abas.corpo.sheets.map(({ properties }) => properties.title);
  const faltam = ['catalogo', 'respostas', 'solicitacoes'].filter((aba) => !nomes.includes(aba));
  if (faltam.length > 0) parar(`faltam as abas: ${faltam.join(', ')}. Os nomes são em minúsculas e sem acento.`);

  const lidas = await pedir(`${base}/values:batchGet?ranges=catalogo&ranges=respostas&ranges=solicitacoes!1:1&valueRenderOption=UNFORMATTED_VALUE`, acesso);
  if (lidas.status !== 200) explicar(lidas, email);
  const [catalogo, respostas, solicitacoes] = lidas.corpo.valueRanges.map(({ values = [] }) => values);
  const emObjetos = ([cabecalho = [], ...linhas]) => linhas.map((linha, i) => ({
    row_number: i + 2,
    ...Object.fromEntries(cabecalho.map((coluna, c) => [coluna, linha[c] ?? ''])),
  }));
  const itens = lerCatalogo(emObjetos(catalogo));
  const duvidas = lerRespostas(emObjetos(respostas));
  const semColuna = COLUNAS_DE_SOLICITACOES.filter((coluna) => !solicitacoes[0]?.includes(coluna));
  if (semColuna.length > 0) parar(`na aba "solicitacoes", faltam as colunas: ${semColuna.join(', ')}`);
  if (!itens.dados.some((item) => item.disponivel)) parar('a aba "catalogo" não tem nenhum item disponível.');

  console.log(`Planilha "${name}": ${itens.dados.length} itens e ${duvidas.dados.length} respostas.`);
  for (const aviso of [...itens.avisos, ...duvidas.avisos]) console.log(`AVISO: ${aviso}`);
}

principal().catch((erro) => parar(erro.message));
