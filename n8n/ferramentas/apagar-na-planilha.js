// Tira os dados pessoais de um cliente da aba "solicitacoes" (LGPD).
// Uso: node apagar-na-planilha.js <credencial do n8n em JSON> <telefone>
// As linhas ficam, para os números do negócio, mas sem dizer de quem são.
const fs = require('node:fs');
const { parar, pedir, entrar } = require('./google-api.js');

const COLUNAS_PESSOAIS = ['telefone', 'nome', 'endereco', 'observacoes'];

// 0 -> A, 26 -> AA
function letra(indice) {
  return (indice >= 26 ? letra(Math.floor(indice / 26) - 1) : '') + String.fromCharCode(65 + (indice % 26));
}

async function principal([arquivo, cliente]) {
  const [{ data }] = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const acesso = await entrar({ client_email: data.email, private_key: data.privateKey.replaceAll('\\n', '\n') }, ['spreadsheets']);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(process.env.GOOGLE_SHEET_ID)}/values`;

  const { status, corpo } = await pedir(`${base}/solicitacoes?valueRenderOption=UNFORMATTED_VALUE`, acesso);
  if (status !== 200) parar(`não consegui ler a planilha (${corpo.error?.message ?? status}).`);
  const [cabecalho = [], ...linhas] = corpo.values ?? [];
  const onde = cabecalho.indexOf('telefone');
  if (onde < 0) parar('a aba "solicitacoes" não tem a coluna telefone.');

  const colunas = COLUNAS_PESSOAIS.map((nome) => cabecalho.indexOf(nome)).filter((indice) => indice >= 0);
  const trocas = linhas.flatMap((linha, i) => (String(linha[onde] ?? '').trim() !== cliente ? [] : colunas.map((coluna) => ({
    range: `solicitacoes!${letra(coluna)}${i + 2}`,
    values: [[coluna === onde ? 'apagado' : '']],
  }))));
  if (trocas.length > 0) {
    const feito = await pedir(`${base}:batchUpdate`, {
      method: 'POST',
      headers: { ...acesso.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data: trocas }),
    });
    if (feito.status !== 200) parar(`não consegui mudar a planilha (${feito.corpo.error?.message ?? feito.status}).`);
  }
  console.log(`Na planilha: ${trocas.length / colunas.length} linha(s) sem identificação`);
}

principal(process.argv.slice(2)).catch((erro) => parar(erro.message));
