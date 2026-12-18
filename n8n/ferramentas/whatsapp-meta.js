// Conversa com a Meta para ligar o bot. Usado pelos scripts do WhatsApp.
//   node whatsapp-meta.js conferir          dados em JSON pela entrada; só lê
//   node whatsapp-meta.js webhook <https..> registra o endereço do bot
const fs = require('node:fs');

const BASE = `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION}`;
const CAMINHO = '/webhook/whatsapp';

function parar(mensagem) {
  console.error(`\nPROBLEMA: ${mensagem}\n`);
  process.exit(1);
}

async function pedir(caminho, token, corpo) {
  const resposta = await fetch(`${BASE}/${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}` },
    body: corpo && new URLSearchParams(corpo),
    signal: AbortSignal.timeout(30000),
  }).catch((erro) => parar(`sem conexão com a Meta (${erro.cause?.code ?? erro.message}).`));
  const json = await resposta.json().catch(() => ({}));
  return { ok: resposta.ok, json, erro: json.error };
}

async function acharApp(token) {
  const { ok, json, erro } = await pedir('app?fields=id,name', token);
  if (ok) return json;
  if (erro?.code === 190) parar('o token de acesso venceu ou foi colado errado. Gere outro no painel da Meta.');
  return parar(`a Meta recusou o token: ${erro?.message ?? 'sem detalhes'}`);
}

async function conferir(dados) {
  const token = dados.WHATSAPP_ACCESS_TOKEN;
  const app = await acharApp(token);

  const numeros = await pedir(`${dados.WHATSAPP_BUSINESS_ACCOUNT_ID}/phone_numbers?fields=id,display_phone_number,verified_name`, token);
  if (!numeros.ok) parar(`a identificação da conta do WhatsApp Business está errada, ou o token não tem acesso a ela (${numeros.erro?.message}).`);
  const numero = numeros.json.data.find(({ id }) => id === dados.WHATSAPP_PHONE_NUMBER_ID);
  if (!numero) parar('a identificação do número de telefone não é dessa conta. Copie o "Phone number ID", não o número em si.');

  const tokenDoApp = `${app.id}|${dados.WHATSAPP_APP_SECRET}`;
  const validade = await pedir(`debug_token?${new URLSearchParams({ input_token: token })}`, tokenDoApp);
  if (!validade.ok) parar(`a chave secreta não é do app "${app.name}". Ela fica em Configurações do app > Básico.`);

  console.log(`App "${app.name}", número ${numero.display_phone_number}. Tudo certo.`);
  const venceEm = validade.json.data?.expires_at;
  if (venceEm) console.log(`AVISO: este token vence em ${new Date(venceEm * 1000).toLocaleString('pt-BR')}. Depois disso, o bot para de responder até você colar um novo.`);
}

// Um endereço novo (túnel ou certificado) leva alguns segundos para funcionar
async function esperarEndereco(endereco, verificacao) {
  const teste = `${endereco}?${new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.challenge': 'teste', 'hub.verify_token': verificacao })}`;
  for (let i = 0; i < 30; i += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 3000); });
    const resposta = await fetch(teste, { signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (resposta?.ok && await resposta.text() === 'teste') return;
  }
  parar(`o bot não respondeu em ${endereco}. Confira se o endereço abre na internet e rode de novo.`);
}

async function registrar(site) {
  const env = process.env;
  const endereco = `${site}${CAMINHO}`;
  await esperarEndereco(endereco, env.WHATSAPP_VERIFY_TOKEN);
  const app = await acharApp(env.WHATSAPP_ACCESS_TOKEN);

  const aviso = await pedir(`${app.id}/subscriptions`, `${app.id}|${env.WHATSAPP_APP_SECRET}`, {
    object: 'whatsapp_business_account',
    callback_url: endereco,
    verify_token: env.WHATSAPP_VERIFY_TOKEN,
    fields: 'messages',
  });
  if (!aviso.ok) parar(`a Meta não aceitou o endereço: ${aviso.erro?.message}`);
  const conta = await pedir(`${env.WHATSAPP_BUSINESS_ACCOUNT_ID}/subscribed_apps`, env.WHATSAPP_ACCESS_TOKEN, {});
  if (!conta.ok) parar(`não consegui ligar a conta do WhatsApp ao app: ${conta.erro?.message}`);
  console.log(`A Meta vai mandar as mensagens para ${endereco}`);
}

const [comando, argumento] = process.argv.slice(2);
if (comando === 'conferir') conferir(JSON.parse(fs.readFileSync(0, 'utf8')));
else if (comando === 'webhook') registrar(argumento);
else parar('use "conferir" ou "webhook <endereço>"');
