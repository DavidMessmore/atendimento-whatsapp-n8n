// Separa as abas de um Excel em arquivos CSV, para o importar-catalogo.ps1.
// Uso: node excel-para-csv.js <arquivo.xlsx> <pasta de destino>
// Roda dentro do container do n8n, que já traz o leitor de Excel.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const doN8n = createRequire(fs.realpathSync('/usr/local/lib/node_modules/n8n/node_modules/n8n-nodes-base/package.json'));
const XLSX = doN8n('@e965/xlsx');

function emTexto(valor, coluna) {
  if (typeof valor !== 'number') return String(valor ?? '');
  // No Excel, 9h é a fração 0,375 do dia
  if (String(coluna).startsWith('hora_') && valor < 1) {
    const minutos = Math.round(valor * 24 * 60);
    return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
  }
  return String(Number(valor.toFixed(2)));
}

const [arquivo, destino] = process.argv.slice(2);
const { Sheets } = XLSX.readFile(arquivo);
fs.mkdirSync(destino, { recursive: true });
for (const aba of ['catalogo', 'respostas', 'agenda']) {
  if (!Sheets[aba]) {
    console.error(`O Excel não tem a aba "${aba}".`);
    process.exit(1);
  }
  const linhas = XLSX.utils.sheet_to_json(Sheets[aba], { header: 1, defval: '', blankrows: false });
  const [cabecalho = []] = linhas;
  const csv = linhas.map((linha) => linha.map((valor, i) => `"${emTexto(valor, cabecalho[i]).replaceAll('"', '""')}"`).join(','));
  fs.writeFileSync(path.join(destino, `${aba}.csv`), `${csv.join('\n')}\n`);
}
