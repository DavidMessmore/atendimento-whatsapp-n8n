// Confere, antes de ligar, se o bot consegue usar a planilha do Google.
// Uso: node conferir-planilha.js <id da planilha>   (a chave .json vem pela entrada)
//
// Só lê: não muda nada na planilha. Termina com erro se algo impedir o uso.
const crypto = require('node:crypto');
const fs = require('node:fs');
const { lerCatalogo, lerRespostas } = require('../code/planilha.js');

const COLUNAS_DE_SOLICITACOES = ['id', 'criada_em', 'tipo', 'telefone', 'nome', 'itens', 'itens_json', 'total', 'entrega_tipo', 'endereco', 'data_hora_desejada', 'status', 'origem', 'observacoes'];

function parar(mensagem) {
  console.error(`\nPROBLEMA: ${mensagem}\n`);
  process.exit(1);
}

async function pedir(url, opcoes) {
  const resposta = await fetch(url, { ...opcoes, signal: AbortSignal.timeout(20000) })
    .catch((erro) => parar(`sem conexão com o Google (${erro.cause?.code ?? erro.message}).`));
  return { status: resposta.status, corpo: await resposta.json().catch(() => ({})) };
}

// Prova para o Google que somos a conta de serviço, assinando com a chave
async function entrar({ client_email, private_key }) {
  const parte = (objeto) => Buffer.from(JSON.stringify(objeto)).toString('base64url');
  const agora = Math.floor(Date.now() / 1000);
  const conteudo = `${parte({ alg: 'RS256', typ: 'JWT' })}.${parte({
    iss: client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.metadata.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: agora,
    exp: agora + 600,
  })}`;
  const assinatura = crypto.sign('RSA-SHA256', Buffer.from(conteudo), private_key).toString('base64url');
  const { status, corpo } = await pedir('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${conteudo}.${assinatura}` }),
  });
  if (status !== 200) parar(`o Google recusou a chave (${corpo.error_description ?? status}). Crie uma chave nova.`);
  return { headers: { Authorization: `Bearer ${corpo.access_token}` } };
}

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
  const acesso = await entrar(chave);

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
