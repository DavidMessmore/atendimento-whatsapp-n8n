// Escreve (na saída) a credencial do Google Sheets usada pelos workflows.
//   node credencial-google.js           lê a chave (.json do Google) da entrada
//   node credencial-google.js --vazia   credencial sem chave: o n8n só publica
//                                       um workflow se a credencial dele existir
const fs = require('node:fs');

const chave = process.argv[2] === '--vazia' ? {} : JSON.parse(fs.readFileSync(0, 'utf8'));

console.log(JSON.stringify([{
  id: 'googleSheets0001',
  name: 'Google Sheets (conta de serviço)',
  type: 'googleApi',
  data: {
    region: 'global',
    email: chave.client_email ?? '',
    privateKey: chave.private_key ?? '',
    inpersonate: false,
    httpNode: false,
  },
}]));
