// Prepara os workflows exportados para o Git.
// Uso: node limpar-export.js <pasta de origem> <pasta de destino>
//
// Copia só os campos que definem o workflow. Ficam de fora, por exemplo:
// "shared" (nome/e-mail do dono) e "pinData" (mensagens fixadas em testes).
const fs = require('node:fs');
const path = require('node:path');

const CAMPOS = ['id', 'name', 'description', 'nodes', 'connections', 'nodeGroups', 'settings'];

function limpar(workflow) {
  return Object.fromEntries(
    CAMPOS.filter((campo) => workflow[campo] != null).map((campo) => [campo, workflow[campo]]),
  );
}

// "Motor do Menu" -> "motor-do-menu.json"
function nomeDoArquivo(nome) {
  const base = nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return `${base || 'sem-nome'}.json`;
}

function principal([origem, destino]) {
  const usados = new Set();
  const prontos = fs
    .readdirSync(origem)
    .filter((arquivo) => arquivo.endsWith('.json'))
    .map((arquivo) => JSON.parse(fs.readFileSync(path.join(origem, arquivo), 'utf8')))
    .filter((workflow) => !workflow.isArchived)
    .map(limpar)
    .map((workflow) => ({ workflow, arquivo: nomeDoArquivo(workflow.name) }));

  // Confere antes de gravar, para um workflow não apagar o outro
  for (const { arquivo, workflow } of prontos) {
    if (usados.has(arquivo)) throw new Error(`Dois workflows viram ${arquivo}. Renomeie "${workflow.name}".`);
    usados.add(arquivo);
  }
  for (const { arquivo, workflow } of prontos) {
    fs.writeFileSync(path.join(destino, arquivo), `${JSON.stringify(workflow, null, 2)}\n`);
    console.log(`salvo: ${arquivo}`);
  }
  console.log(`${prontos.length} workflow(s) exportado(s).`);
}

principal(process.argv.slice(2));
