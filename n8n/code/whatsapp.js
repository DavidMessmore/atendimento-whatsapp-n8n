// Tradutor entre a WhatsApp Cloud API (Meta) e o nosso bot.
// Entrada: o que a Meta manda vira { telefone, mensagem }.
// Saída: as nossas respostas (texto, botoes, lista) viram o formato da Meta.
// Formatos conferidos na documentação da Meta em dez/2026.

const HORAS_DA_JANELA = 24; // depois disso a Meta não deixa responder
const SEM_RESPOSTA = ['reaction', 'system', 'unsupported']; // não pedem resposta

// Compara sem parar na primeira diferença, para não dar pistas pelo tempo
function iguais(a, b) {
  let diferenca = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diferenca === 0;
}

// A Meta confere o endereço do webhook mandando um desafio, que devolvemos
// só se o token for o nosso.
function conferirDesafio(query, token) {
  const certo = Boolean(token) && query['hub.mode'] === 'subscribe' && iguais(String(query['hub.verify_token'] ?? ''), token);
  return { certo, desafio: certo ? String(query['hub.challenge'] ?? '') : '' };
}

// Cada aviso vem assinado com a chave secreta do app. Sem isso, qualquer um
// que descobrisse o endereço poderia criar pedidos falsos.
function assinaturaCerta(cabecalho, calculada, segredo) {
  return Boolean(segredo) && iguais(String(cabecalho ?? ''), `sha256=${calculada}`);
}

function lerMensagem(m) {
  const toque = m.interactive?.button_reply ?? m.interactive?.list_reply;
  if (toque) return { id_do_botao: toque.id };
  if (m.type === 'text') return { texto: m.text?.body ?? '' };
  return { nao_suportada: true }; // áudio, foto, figurinha, localização...
}

// O que a equipe vê na conversa. Fotos e áudios aparecem só pelo nome.
const MIDIAS = { image: 'foto', audio: 'áudio', video: 'vídeo', document: 'documento', sticker: 'figurinha', location: 'localização', contacts: 'contato' };
function emTexto(m) {
  const toque = m.interactive?.button_reply ?? m.interactive?.list_reply;
  if (toque) return toque.title ?? toque.id;
  if (m.type === 'text') return m.text?.body ?? '';
  return [`[${MIDIAS[m.type] ?? 'mensagem que o bot não lê'}]`, m[m.type]?.caption].filter(Boolean).join(' ');
}

// Um aviso pode trazer várias mensagens, ou nenhuma (ex.: "entregue", "lida")
function lerAviso(aviso, { numeroId, agora }) {
  const limite = new Date(agora).getTime() / 1000 - HORAS_DA_JANELA * 3600;
  const valores = (aviso?.entry ?? [])
    .flatMap((entrada) => entrada.changes ?? [])
    .filter(({ field, value }) => field === 'messages' && value?.metadata?.phone_number_id === numeroId)
    .map(({ value }) => value);

  return valores.flatMap(({ messages = [], contacts = [] }) => messages
    .filter((m) => m.id && !SEM_RESPOSTA.includes(m.type) && Number(m.timestamp) > limite)
    .map((m) => {
      // Quem usa nome de usuário pode vir sem telefone, só com um código
      const cliente = m.from ?? m.from_user_id;
      const contato = contacts.find((c) => c.wa_id === cliente || c.user_id === cliente) ?? contacts[0];
      return {
        mensagem_id: m.id,
        telefone: cliente,
        texto: emTexto(m),
        mensagem: { ...lerMensagem(m), nome_perfil: contato?.profile?.name, canal: 'whatsapp' },
      };
    })
    .filter(({ telefone }) => telefone));
}

// Por que a Meta não entregou. Os códigos mais comuns, em português; nos
// outros, vai o título que ela manda.
const MOTIVOS = {
  131026: 'o WhatsApp não conseguiu entregar neste número',
  131042: 'a conta da Meta está com problema no pagamento',
  131047: 'passaram 24 horas desde a última mensagem do cliente',
};

// A Meta aceita a mensagem na hora e só depois conta que ela falhou
function lerNaoEntregues(aviso, { numeroId }) {
  return (aviso?.entry ?? [])
    .flatMap((entrada) => entrada.changes ?? [])
    .filter(({ field, value }) => field === 'messages' && value?.metadata?.phone_number_id === numeroId)
    .flatMap(({ value }) => value.statuses ?? [])
    .filter(({ id, status }) => id && status === 'failed')
    .map(({ id, recipient_id, recipient_user_id, errors: [erro] = [] }) => ({
      wamid: id,
      telefone: recipient_id ?? recipient_user_id ?? '',
      motivo: MOTIVOS[erro?.code] ?? `${erro?.title ?? 'motivo não informado'}${erro?.code ? ` (código ${erro.code})` : ''}`,
    }));
}

// Decide antes de chamar o motor. A mensagem e os números vêm do banco.
function triagem({ nova, mensagem, enviadas, humano }, maximo) {
  if (!nova) return { acao: 'ignorar' };
  // Uma pessoa está atendendo: o motor fica quieto, até com foto e áudio. Só
  // fala se o cliente escrever "menu" (e se ainda houver limite no dia).
  if (humano) return { acao: enviadas < maximo ? 'atender' : 'ignorar' };
  // "chamar" passa a conversa para uma pessoa
  if (enviadas > maximo) return { acao: 'ignorar', chamar: true };
  if (enviadas === maximo) {
    return { acao: 'responder', chamar: true, resposta: { tipo: 'texto', texto: 'Por hoje, cheguei ao meu limite de mensagens automáticas 😊 Já chamei uma pessoa da equipe para continuar por aqui.' } };
  }
  if (mensagem.nao_suportada) {
    return { acao: 'responder', resposta: { tipo: 'botoes', texto: 'Ainda não entendo áudios, fotos e figurinhas 😅 Pode escrever ou tocar no botão?', botoes: [{ id: 'menu', titulo: 'Ver menu' }] } };
  }
  return { acao: 'atender' };
}

// Se algo falhar (ex.: a planilha do Google fora do ar), o cliente não fica no vácuo
const RESPOSTA_DE_FALHA = { tipo: 'texto', texto: 'Tive um probleminha aqui 😕 Pode mandar de novo daqui a pouquinho?' };

function paraWhatsApp(resposta, cliente) {
  // Telefone é só número; o resto é código de usuário e vai em outro campo
  const destino = /^\d+$/.test(cliente) ? { to: cliente } : { recipient: cliente };
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', ...destino };
  const body = { text: resposta.texto };
  if (resposta.tipo === 'botoes') {
    const buttons = resposta.botoes.map(({ id, titulo }) => ({ type: 'reply', reply: { id, title: titulo } }));
    return { ...base, type: 'interactive', interactive: { type: 'button', body, action: { buttons } } };
  }
  if (resposta.tipo === 'lista') {
    const rows = resposta.opcoes.map(({ id, titulo, descricao }) => ({ id, title: titulo, ...(descricao ? { description: descricao } : {}) }));
    return { ...base, type: 'interactive', interactive: { type: 'list', body, action: { button: resposta.botao, sections: [{ title: 'Opções', rows }] } } };
  }
  return { ...base, type: 'text', text: { body: resposta.texto } };
}

module.exports = { conferirDesafio, assinaturaCerta, lerAviso, lerNaoEntregues, triagem, paraWhatsApp, RESPOSTA_DE_FALHA }; // @so-testes
