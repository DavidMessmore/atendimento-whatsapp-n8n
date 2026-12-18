// Transforma o Excel modelo em SQL, para o vps.sh dados.
// Uso: node excel-para-sql.js <arquivo.xlsx>
// Usa a mesma leitura da planilha do Google. Se houver linha com erro, para
// e explica: melhor corrigir o arquivo do que sumir um produto.
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { lerCatalogo, lerRespostas, lerAgenda } = require('../code/planilha.js');

const doN8n = createRequire(fs.realpathSync('/usr/local/lib/node_modules/n8n/node_modules/n8n-nodes-base/package.json'));
const XLSX = doN8n('@e965/xlsx');

const ABAS = { catalogo: lerCatalogo, respostas: lerRespostas, agenda: lerAgenda };

function emSql(valor) {
  if (valor === null || valor === undefined) return 'NULL';
  if (typeof valor === 'number' || typeof valor === 'boolean') return String(valor);
  return `'${String(valor).replaceAll("'", "''")}'`;
}

const { Sheets } = XLSX.readFile(process.argv[2]);
const sql = [];
const erros = [];
const contagem = [];
for (const [aba, ler] of Object.entries(ABAS)) {
  if (!Sheets[aba]) { erros.push(`O Excel não tem a aba "${aba}".`); continue; }
  const { dados, avisos } = ler(XLSX.utils.sheet_to_json(Sheets[aba], { defval: '' }));
  erros.push(...avisos);
  contagem.push(`${aba}: ${dados.length}`);
  sql.push(`DELETE FROM ${aba};`);
  for (const linha of dados) {
    const colunas = Object.keys(linha);
    sql.push(`INSERT INTO ${aba} (${colunas.join(', ')}) VALUES (${colunas.map((coluna) => emSql(linha[coluna])).join(', ')});`);
  }
}
if (erros.length > 0) {
  console.error(`Nada foi mudado. Corrija no Excel:\n- ${erros.join('\n- ')}`);
  process.exit(1);
}
console.log(sql.join('\n'));
console.error(`Lido do Excel: ${contagem.join(' | ')}`);
