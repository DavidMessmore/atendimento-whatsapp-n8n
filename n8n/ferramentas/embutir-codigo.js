// Copia os arquivos de n8n/code/ para dentro dos nós dos workflows.
// Uso: node embutir-codigo.js <pasta dos workflows> <pasta do código>
//
// O nó do n8n não consegue abrir um arquivo nosso, então o código vai junto.
// Dentro do nó, o trecho copiado fica entre duas marcas:
//     // @arquivo motor.js
//     ...
//     // @fim
// O ORIGINAL é sempre o arquivo em n8n/code/: mudança feita no nó, entre as
// marcas, é substituída na próxima importação.
const fs = require('node:fs');
const path = require('node:path');

const TRECHO = /(\/\/|<!--) @arquivo ([\w.-]+)([^\n]*)\n[\s\S]*?\1 @fim/g;

function embutir(texto, pastaCodigo) {
  return texto.replace(TRECHO, (_, marca, arquivo, resto) => {
    const codigo = fs
      .readFileSync(path.join(pastaCodigo, arquivo), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/^.*\/\/ @so-testes$\n?/gm, '') // linhas de require/exports
      .trimEnd();
    return `${marca} @arquivo ${arquivo}${resto}\n${codigo}\n${marca} @fim`;
  });
}

function percorrer(valor, pastaCodigo) {
  if (typeof valor === 'string') return embutir(valor, pastaCodigo);
  if (Array.isArray(valor)) return valor.map((v) => percorrer(v, pastaCodigo));
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, percorrer(v, pastaCodigo)]));
  }
  return valor;
}

const [pastaWorkflows, pastaCodigo] = process.argv.slice(2);
for (const arquivo of fs.readdirSync(pastaWorkflows).filter((a) => a.endsWith('.json'))) {
  const caminho = path.join(pastaWorkflows, arquivo);
  const antes = fs.readFileSync(caminho, 'utf8');
  const depois = `${JSON.stringify(percorrer(JSON.parse(antes), pastaCodigo), null, 2)}\n`;
  if (depois !== antes.replace(/\r\n/g, '\n')) {
    fs.writeFileSync(caminho, depois);
    console.log(`código atualizado em: ${arquivo}`);
  }
}
