// Conversa com o Google usando a conta de serviço. Usado por
// conferir-planilha.js e apagar-na-planilha.js.
const crypto = require('node:crypto');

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
async function entrar({ client_email, private_key }, permissoes) {
  const parte = (objeto) => Buffer.from(JSON.stringify(objeto)).toString('base64url');
  const agora = Math.floor(Date.now() / 1000);
  const conteudo = `${parte({ alg: 'RS256', typ: 'JWT' })}.${parte({
    iss: client_email,
    scope: permissoes.map((nome) => `https://www.googleapis.com/auth/${nome}`).join(' '),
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

module.exports = { parar, pedir, entrar };
