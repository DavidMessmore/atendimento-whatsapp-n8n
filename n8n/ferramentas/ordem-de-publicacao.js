// Escreve os ids dos workflows na ordem em que devem ser publicados: o n8n só
// publica um workflow depois dos que ele chama.
// Uso: node ordem-de-publicacao.js <pasta dos workflows>
const fs = require('node:fs');
const path = require('node:path');

const [pasta] = process.argv.slice(2);
let pendentes = fs.readdirSync(pasta).filter((arquivo) => arquivo.endsWith('.json')).map((arquivo) => {
  const { id, name, nodes } = JSON.parse(fs.readFileSync(path.join(pasta, arquivo), 'utf8'));
  // Só os nós: o aviso de falha (settings.errorWorkflow) não conta como chamada
  return { id, nome: name, texto: JSON.stringify(nodes) };
});
while (pendentes.length > 0) {
  const livres = pendentes.filter((atual) => !pendentes.some((outro) => outro !== atual && atual.texto.includes(outro.id)));
  if (livres.length === 0) throw new Error(`Workflows que chamam uns aos outros em círculo: ${pendentes.map(({ nome }) => nome).join(', ')}`);
  for (const { id, nome } of livres) console.log(`${id} ${nome}`);
  pendentes = pendentes.filter((atual) => !livres.includes(atual));
}
