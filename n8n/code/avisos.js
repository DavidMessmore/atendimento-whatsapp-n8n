// Tudo que a equipe do negócio recebe e vê: o aviso de pedido novo, a página
// de Aceitar/Recusar, o painel e o resumo do dia. Também o que o cliente
// recebe quando a equipe decide.
//
// O canal (e-mail, Slack...) não importa aqui: cada aviso sai com assunto,
// texto simples e HTML, e quem envia escolhe o que usar.

const DIAS_DO_LINK = 7; // depois disso, o link de decisão não vale mais

// Tudo que veio do cliente passa por aqui antes de entrar num HTML.
// Sem isso, um "nome" com código poderia mexer no e-mail ou na página.
function escapar(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const reais = (valor) => `R$ ${Number(valor ?? 0).toFixed(2).replace('.', ',')}`;

// "2026-12-17T17:30:00-03:00" -> "17/12 às 17:30", no fuso do negócio
function quando(momento) {
  if (!momento) return '';
  const texto = String(momento);
  const local = /T\d\d:\d\d/.test(texto) ? texto : new Date(texto).toISOString();
  return local.replace(/^\d{4}-(\d\d)-(\d\d)[T ](\d\d:\d\d).*$/, '$2/$1 às $3');
}

// ---------- Link assinado ----------
// O link leva o que ele autoriza e até quando. A assinatura (HMAC, feita
// pelo n8n com AVISOS_SEGREDO) impede que alguém invente um link.

function oQueAssinar(tipo, alvo, validade) {
  return `${tipo}|${alvo}|${validade}`;
}

function validadeDoLink(agora) {
  return Math.floor(new Date(agora).getTime() / 1000) + DIAS_DO_LINK * 86400;
}

function montarLink(base, { tipo, alvo, validade, assinatura }) {
  // (o Code do n8n não tem URLSearchParams)
  const campos = Object.entries({ t: tipo, s: alvo, v: validade, a: assinatura }).map(([k, x]) => `${k}=${encodeURIComponent(String(x))}`);
  return `${String(base).replace(/\/+$/, '')}/webhook/responsavel?${campos.join('&')}`;
}

function iguais(a, b) {
  let diferenca = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diferenca === 0;
}

function linkValido({ t, s, v, a }, calculada, agora) {
  if (!['p', 'h'].includes(t) || !s || !/^\d+$/.test(String(v ?? '')) || !a || !calculada) return false;
  if (Number(v) < new Date(agora).getTime() / 1000) return false;
  return iguais(String(a), String(calculada));
}

// ---------- Aviso de pedido novo ----------

// Pedido, reserva ou agendamento: muda o nome e o gênero das palavras
const TIPOS = {
  pedido: { nome: 'Pedido', o: 'o', aceito: 'aceito', recusado: 'recusado' },
  reserva: { nome: 'Reserva', o: 'a', aceito: 'aceita', recusado: 'recusada' },
  agendamento: { nome: 'Agendamento', o: 'o', aceito: 'aceito', recusado: 'recusado' },
};
const tipoDe = (s) => TIPOS[s.tipo] ?? TIPOS.pedido;
const rotulo = (s) => `${tipoDe(s).nome} nº ${s.id}`;

// "Reserva nº 7 aceita." / "Pedido nº 5 recusado."
function textoDaDecisao(s) {
  const t = tipoDe(s);
  return `${rotulo(s)} ${s.status === 'confirmada' ? t.aceito : t.recusado}.`;
}

function linhasDoPedido(s) {
  if (s.tipo && s.tipo !== 'pedido') {
    return [...(s.itens_json ?? []).map((i) => i.nome), `Para: ${quando(s.data_hora_desejada)}`];
  }
  return [
    ...(s.itens_json ?? []).map((i) => `${i.quantidade}x ${i.nome}: ${reais(i.subtotal)}`),
    `Total: ${reais(s.total)}`,
    s.entrega_tipo === 'entrega' ? `Entregar em: ${s.endereco ?? ''}` : 'Retirar na loja',
    `Para: ${quando(s.data_hora_desejada)}`,
  ];
}

function avisoDePedido(s, { negocio, link }) {
  const cliente = `${s.nome ?? 'Cliente'} (${s.telefone})`;
  const linhas = linhasDoPedido(s);
  const resumo = s.tipo && s.tipo !== 'pedido' ? `${(s.itens_json ?? []).map((i) => i.nome).join(', ')} · ${quando(s.data_hora_desejada)}` : reais(s.total);
  return {
    assunto: `🛎️ ${rotulo(s)}: ${resumo} · ${s.nome ?? 'cliente'}`,
    texto: [`${rotulo(s)} na ${negocio.nome}`, `Cliente: ${cliente}`, '', ...linhas, '', `Aceitar ou recusar: ${link}`].join('\n'),
    html: pagina(rotulo(s), `
      <p>Cliente: <b>${escapar(cliente)}</b></p>
      <ul>${linhas.map((l) => `<li>${escapar(l)}</li>`).join('')}</ul>
      <p>O cliente está esperando. Confira se tem tudo antes de aceitar.</p>
      <p><a class="botao" href="${escapar(link)}">Aceitar ou recusar</a></p>`),
  };
}

const QUEM = { cliente: 'Cliente', bot: 'Bot', equipe: 'Equipe' };

// "h": o cliente quer uma pessoa. "m": ele escreveu de novo e está esperando.
function avisoDeAtendente({ telefone, nome, motivo, conversa = [], deNovo = false }, { negocio, link }) {
  const cliente = `${nome || 'Cliente'} (${telefone})`;
  const limite = motivo === 'chegou ao limite do dia';
  const oque = deNovo ? 'respondeu e está esperando vocês' : limite ? 'chegou ao limite de mensagens automáticas do dia' : 'pediu para falar com uma pessoa';
  const linhas = (conversa ?? []).map(({ de, texto }) => `${QUEM[de] ?? de}: ${String(texto).slice(0, 300)}`);
  return {
    assunto: deNovo ? `💬 ${nome || telefone} respondeu` : `🙋 ${nome || 'Um cliente'} ${limite ? 'precisa de' : 'quer falar com'} uma pessoa`,
    texto: [`Na ${negocio.nome}, ${cliente} ${oque}.`, 'O bot está em silêncio com esse cliente.', '', ...linhas, '', `Ler e responder: ${link}`].join('\n'),
    html: pagina(deNovo ? 'O cliente respondeu' : 'Cliente esperando uma pessoa', `
      <p><b>${escapar(cliente)}</b> ${oque}. O bot está em silêncio com esse cliente.</p>
      ${linhas.length ? `<ul>${linhas.map((l) => `<li>${escapar(l)}</li>`).join('')}</ul>` : ''}
      <p><a class="botao" href="${escapar(link)}">Ler e responder</a></p>`),
  };
}

// Falha no bot: para quem cuida da automação
function avisoDeFalha(falhas, { negocio }) {
  const linhas = falhas.map(({ onde, erro, vezes, execucao }) => `${onde}: ${erro} (${vezes}x${execucao ? `, execução ${execucao}` : ''})`);
  return {
    assunto: `🚨 Algo falhou no bot · ${negocio.nome}`,
    texto: ['Nas últimas 24 horas:', '', ...linhas, '', 'Para ver o que houve, abra o n8n em Executions. Se continuar, chega outro aviso daqui a 30 minutos.'].join('\n'),
    html: pagina('Algo falhou no bot', `
      <p>Nas últimas 24 horas:</p><ul>${linhas.map((l) => `<li>${escapar(l)}</li>`).join('')}</ul>
      <p>Para ver o que houve, abra o n8n em <b>Executions</b>. Se continuar, chega outro aviso daqui a 30 minutos.</p>`),
  };
}

// O cliente não recebeu: sem este aviso, a equipe acharia que está tudo certo
function avisoDeNaoRecebeu({ mensagem, solicitacao }, { negocio, link }) {
  const cliente = `${solicitacao?.nome ?? 'Cliente'} (${mensagem?.telefone ?? ''})`;
  const oque = solicitacao ? `a resposta: ${rotulo(solicitacao)}` : 'uma mensagem nossa';
  const linhas = [`Motivo: ${mensagem?.motivo ?? ''}.`, ...(mensagem?.texto ? [`A mensagem era: ${mensagem.texto}`] : []), 'Fale com o cliente de outro jeito, por exemplo por telefone.'];
  return {
    assunto: `⚠️ ${solicitacao?.nome ?? mensagem?.telefone ?? 'Um cliente'} não recebeu ${solicitacao ? `a resposta (${rotulo(solicitacao)})` : 'uma mensagem'}`,
    texto: [`Na ${negocio.nome}, ${cliente} não recebeu ${oque}.`, '', ...linhas, '', `Ver a conversa: ${link}`].join('\n'),
    html: pagina('O cliente não recebeu', `
      <p><b>${escapar(cliente)}</b> não recebeu ${escapar(oque)}.</p>${linhas.map((l) => `<p>${escapar(l).replace(/\n/g, '<br>')}</p>`).join('')}
      <p><a class="botao" href="${escapar(link)}">Ver a conversa</a></p>`),
  };
}

// O link abre o pedido ou, nos outros avisos, a conversa com o cliente
function destinoDoLink({ tipo, alvo, conteudo }) {
  return tipo === 'p' ? { tipo, alvo } : { tipo: 'h', alvo: conteudo?.telefone ?? alvo };
}

// Do que está anotado na tabela "avisos" para o texto que sai
function montarAviso({ tipo, alvo, conteudo, solicitacao, mensagem, falhas, conversa, nome }, { negocio, link }) {
  if (tipo === 'n') return avisoDeNaoRecebeu({ mensagem, solicitacao }, { negocio, link });
  if (tipo === 'f') return avisoDeFalha(falhas ?? [], { negocio });
  if (tipo === 'h' || tipo === 'm') return avisoDeAtendente({ telefone: alvo, nome: conteudo?.nome || nome, motivo: conteudo?.motivo, conversa, deNovo: tipo === 'm' }, { negocio, link });
  if (!solicitacao) throw new Error(`Pedido ${alvo} não encontrado`);
  return avisoDePedido(solicitacao, { negocio, link });
}

// ---------- Páginas da equipe ----------

function pagina(titulo, corpo) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapar(titulo)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:24px auto;padding:0 16px;color:#222}h1{font-size:1.3em}
.botao,button{display:inline-block;padding:10px 18px;border-radius:8px;border:0;background:#1f6f4a;color:#fff;font-size:1em;text-decoration:none;cursor:pointer}
button.recusar{background:#a33}textarea{width:100%;min-height:70px;font:inherit}.caixa{border:1px solid #ddd;border-radius:8px;padding:12px;margin:12px 0}.aviso{color:#a33}
.conversa{max-height:55vh;overflow:auto;background:#f4f1ea;border-radius:8px;padding:8px}.balao{background:#fff;border-radius:8px;padding:8px 12px;margin:8px 20% 8px 0;overflow-wrap:anywhere}.balao.bot,.balao.equipe{margin:8px 0 8px 20%;background:#dcf3e4}.balao.bot{background:#eceff1}</style>
</head><body><h1>${escapar(titulo)}</h1>${corpo}</body></html>`;
}

const STATUS = { aguardando_confirmacao: 'aguardando', confirmada: 'aceito ✅', recusada: 'recusado ❌', concluida: 'concluído', cancelada: 'cancelado' };

function paginaDoPedido(s, campos, lotado = false) {
  const lista = linhasDoPedido(s).map((l) => `<li>${escapar(l)}</li>`).join('');
  const topo = `<p>Cliente: <b>${escapar(s.nome ?? '')}</b> (${escapar(s.telefone)})</p><ul>${lista}</ul>`;
  if (s.status !== 'aguardando_confirmacao') {
    return pagina(rotulo(s), `${topo}<p class="caixa">${tipoDe(s).o === 'a' ? 'Esta' : 'Este'} ${tipoDe(s).nome.toLowerCase()} já foi <b>${escapar(STATUS[s.status] ?? s.status)}</b>.</p>`);
  }
  const ocultos = Object.entries(campos).map(([nome, valor]) => `<input type="hidden" name="${nome}" value="${escapar(valor)}">`).join('');
  const aceitar = lotado ? '<button name="decisao" value="aceitar_mesmo">Aceitar mesmo assim</button>' : '<button name="decisao" value="aceitar">Aceitar</button>';
  return pagina(rotulo(s), `${topo}${lotado ? '<p class="caixa aviso">Este horário já está cheio: as vagas foram confirmadas para outros clientes. Nada foi decidido ainda.</p>' : ''}
    <form method="post" class="caixa">${ocultos}
      <label>Recado para o cliente (opcional)<br><textarea name="recado" maxlength="300" placeholder="${s.tipo && s.tipo !== 'pedido' ? 'Ex.: deixamos a mesa perto da janela' : 'Ex.: acabou a baguete, mandamos pão francês no lugar'}"></textarea></label>
      <p>${aceitar} <button name="decisao" value="recusar" class="recusar">Recusar</button></p>
    </form>`);
}

// A conversa com um cliente. O que a equipe escreve sai pelo número da empresa.
function paginaDaConversa({ telefone, nome, ativo, conversa = [], pode_responder: podeResponder }, campos) {
  const ocultos = Object.entries(campos).map(([campo, valor]) => `<input type="hidden" name="${campo}" value="${escapar(valor)}">`).join('');
  const baloes = conversa.map((m) => `<div class="balao ${escapar(m.de)}"><small>${QUEM[m.de] ?? ''} · ${quando(m.criada_em)}</small><br>${escapar(m.texto).replace(/\n/g, '<br>')}${m.situacao === 'falhou' ? `<br><small class="aviso">⚠️ Não chegou: ${escapar(m.motivo)}</small>` : ''}</div>`).join('');
  const caixa = podeResponder
    ? `<label>Sua resposta<br><textarea id="resposta" name="resposta" maxlength="4000" placeholder="Escreva como se fosse no WhatsApp"></textarea></label>
      <p><button name="decisao" value="responder">Enviar</button>`
    : '<p class="aviso">Passaram 24 horas desde a última mensagem do cliente. O WhatsApp só deixa responder quando ele escrever de novo. Se for urgente, ligue.</p><p>';
  return pagina(`Conversa com ${nome || telefone}`, `
    <p>${escapar(telefone)} · ${ativo ? 'O bot está <b>em silêncio</b>: quem responde é você.' : 'O <b>bot está atendendo</b>. Se você responder, ele fica em silêncio.'}</p>
    <div class="conversa">${baloes || '<p>Nenhuma mensagem guardada.</p>'}</div>
    <form method="post" class="caixa">${ocultos}${caixa}
      ${ativo ? '<button name="decisao" value="devolver" class="recusar">Devolver ao bot</button>' : ''}</p></form>
    <p><small>A página se atualiza sozinha quando a caixa está vazia.</small></p>
    <script>
      const c = document.querySelector('.conversa'); c.scrollTop = c.scrollHeight;
      let enviando = false;
      document.querySelector('form').onsubmit = (e) => { if (enviando) e.preventDefault(); enviando = true; };
      setInterval(() => { const r = document.getElementById('resposta'); if (!enviando && !(r && r.value)) location.reload(); }, 15000);
    </script>`);
}

function paginaDeResultado({ titulo, feito, clienteAvisado, telefone }) {
  return pagina(titulo, `<p>${escapar(feito)}</p>${clienteAvisado
    ? '<p>Resposta enviada ao cliente. Se o WhatsApp não conseguir entregar, vocês recebem um aviso.</p>'
    : `<p class="aviso">Não consegui avisar o cliente pelo WhatsApp. Fale com ele direto: <b>${escapar(telefone)}</b></p>`}`);
}

const PAGINA_INVALIDA = pagina('Link inválido', '<p>Este link está errado ou venceu. Abra o pedido pelo painel ou pelo aviso mais recente.</p>');

function painel(itens, { falhas = [], avisos_presos: presos = 0, nao_receberam: semReceber = [] } = {}) {
  const pedidos = itens.filter((i) => i.tipo === 'p');
  const humanos = itens.filter((i) => i.tipo === 'h');
  const linha = (texto, link) => `<li><a href="${escapar(link)}">${escapar(texto)}</a></li>`;
  return pagina('Painel da equipe', `
    <h2>Esperando resposta (${pedidos.length})</h2>
    <ul>${pedidos.map((p) => {
      const oque = p.solicitacao && p.solicitacao !== 'pedido' ? (p.itens_json ?? []).map((i) => i.nome).join(', ') : reais(p.total);
      return linha(`${TIPOS[p.solicitacao]?.nome ?? 'Pedido'} nº ${p.id} · ${p.nome ?? ''} · ${oque} · para ${quando(p.data_hora_desejada)}`, p.link);
    }).join('') || '<li>Nenhum 🎉</li>'}</ul>
    <h2>Clientes esperando uma pessoa (${humanos.length})</h2>
    <ul>${humanos.map((h) => linha(`${h.nome ? `${h.nome} · ` : ''}${h.telefone} · desde ${quando(h.desde)}`, h.link)).join('') || '<li>Nenhum</li>'}</ul>
    ${semReceber.length ? `<h2>Não receberam a nossa mensagem (${semReceber.length})</h2>
    <ul>${semReceber.map((n) => `<li>${escapar(`${n.telefone} · ${n.solicitacao ? `resposta do nº ${n.solicitacao} · ` : ''}${n.motivo ?? ''}`)}</li>`).join('')}</ul>` : ''}
    ${falhas.length || presos ? `<div class="caixa aviso"><b>Falhas nas últimas 24 horas</b><ul>${falhas.map((f) => `<li>${escapar(`${f.onde}: ${f.erro} (${f.vezes}x)`)}</li>`).join('')}${presos ? `<li>${presos} aviso(s) para a equipe ainda não saíram. O bot continua tentando.</li>` : ''}</ul></div>` : ''}
    <p><small>Esta página só abre neste computador. Atualize para ver os novos.</small></p>`);
}

// ---------- Resposta ao cliente ----------

function respostaAoCliente(s, recado) {
  const extra = String(recado ?? '').trim().slice(0, 300);
  const recadoDaEquipe = extra ? `💬 Recado da equipe: ${extra}` : '';
  const t = tipoDe(s);
  const confirmado = t.o === 'a' ? 'confirmada' : 'confirmado';
  if (s.status === 'confirmada') {
    return { tipo: 'texto', texto: [`✅ *${rotulo(s)} ${confirmado}!*`, linhasDoPedido(s).join('\n'), recadoDaEquipe, 'Obrigado! Qualquer coisa, é só chamar por aqui.'].filter(Boolean).join('\n\n') };
  }
  const novo = s.tipo && s.tipo !== 'pedido' ? 'escolha outro horário' : 'faça um novo pedido';
  return { tipo: 'texto', texto: [`😕 Não vamos conseguir atender ${t.o} ${t.nome.toLowerCase()} nº ${s.id}.`, recadoDaEquipe, `Se quiser, ${novo} escrevendo *menu*.`].filter(Boolean).join('\n\n') };
}

// ---------- Resumo do dia e custo ----------

function custoDoMes(enviadas, { franquia, preco, orcamento }) {
  const pagas = Math.max(0, enviadas - franquia);
  const custo = pagas * preco;
  const alertas = [];
  if (enviadas >= franquia * 0.8) alertas.push(`Já foram ${enviadas} de ${franquia} mensagens grátis do mês.`);
  if (orcamento > 0 && custo > orcamento) alertas.push(`O custo estimado (${reais(custo)}) passou do orçamento de ${reais(orcamento)}.`);
  return { enviadas, faltamGratis: Math.max(0, franquia - enviadas), custo, alertas };
}

function resumoDoDia({ negocio, dia, solicitacoes, pendentes, enviadas, custo, avisosDaPlanilha = [], falhas = 0, painelUrl }) {
  const porStatus = (st) => solicitacoes.filter((s) => s.status === st).length;
  const aceitas = solicitacoes.filter((s) => s.status === 'confirmada');
  const linhas = [
    `Solicitações de hoje: ${solicitacoes.length} (aceitas ${porStatus('confirmada')}, recusadas ${porStatus('recusada')}, esperando ${porStatus('aguardando_confirmacao')})`,
    `Total de pedidos aceitos hoje: ${reais(aceitas.reduce((t, s) => t + Number(s.total ?? 0), 0))}`,
    `Esperando resposta, de qualquer dia: ${pendentes}`,
    `WhatsApp no mês: ${enviadas} mensagens enviadas; ${custo.faltamGratis} grátis restantes; custo estimado ${reais(custo.custo)}`,
  ];
  const alertas = [...(falhas > 0 ? [`O bot teve ${falhas} falha(s) nas últimas 24 horas. Veja no painel.`] : []), ...custo.alertas, ...avisosDaPlanilha.map((a) => `Planilha: ${a}`)];
  return {
    assunto: `📊 Resumo de ${dia} · ${negocio.nome}${alertas.length > 0 ? ' · ⚠️ atenção' : ''}`,
    texto: [...linhas, ...(alertas.length ? ['', 'Atenção:', ...alertas] : []), '', `Painel: ${painelUrl}`].join('\n'),
    html: pagina(`Resumo de ${dia}`, `<ul>${linhas.map((l) => `<li>${escapar(l)}</li>`).join('')}</ul>${alertas.length
      ? `<div class="caixa aviso"><b>Atenção</b><ul>${alertas.map((a) => `<li>${escapar(a)}</li>`).join('')}</ul></div>` : ''}<p><small>O custo é uma estimativa. Confira a cobrança real no painel da Meta.</small></p>`),
  };
}

module.exports = { rotulo, textoDaDecisao, escapar, oQueAssinar, validadeDoLink, montarLink, linkValido, avisoDePedido, avisoDeAtendente, montarAviso, destinoDoLink, paginaDoPedido, paginaDaConversa, paginaDeResultado, PAGINA_INVALIDA, painel, respostaAoCliente, custoDoMes, resumoDoDia }; // @so-testes
