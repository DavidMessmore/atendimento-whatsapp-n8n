// Contas do atendimento: textos, dinheiro, carrinho e horários.
// Só funções puras: recebem dados e devolvem dados.

const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const NOMES_DOS_DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MINUTO = 60 * 1000;
const DIA = 24 * 60 * MINUTO;

const QUANTIDADE_MAXIMA = 999;
const PREPARO_PADRAO_MIN = 30; // usado se o perfil não tiver "preparo_minutos"
const DIAS_OFERECIDOS = 7; // quantos dias abertos mostrar
const DIAS_PROCURADOS = 60; // até onde procurar dias abertos
const FOLGA_DA_SUGESTAO_MIN = 15; // para o horário sugerido não vencer enquanto o cliente lê

// ---------- Texto ----------

// "  Atendênte " -> "atendente"
function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

function cortar(texto, maximo) {
  const letras = Array.from(String(texto));
  return letras.length <= maximo ? letras.join('') : `${letras.slice(0, maximo - 1).join('').trimEnd()}…`;
}

// "12" ou "12 unidades" -> 12; qualquer outra coisa -> null
function lerQuantidade(texto) {
  const achou = normalizar(texto).match(/^(\d{1,3})\s*(un|unidades?|x)?$/);
  const numero = achou ? Number(achou[1]) : 0;
  return numero >= 1 && numero <= QUANTIDADE_MAXIMA ? numero : null;
}

// "17h30", "17:30", "às 17h", "17" -> "17:30" / "17:00"; não entendeu -> null
function lerHora(texto) {
  const achou = normalizar(texto).match(/^(?:as\s+)?(\d{1,2})(?:\s*(?::|hs?|horas?)\s*(\d{2})?\s*(?:min)?)?$/);
  if (!achou) return null;
  const [hora, minuto] = [Number(achou[1]), Number(achou[2] ?? 0)];
  return hora <= 23 && minuto <= 59 ? `${doisDigitos(hora)}:${doisDigitos(minuto)}` : null;
}

function doisDigitos(numero) {
  return String(numero).padStart(2, '0');
}

// ---------- Dinheiro (contas sempre em centavos, que são números inteiros) ----------

function emCentavos(valor) {
  return Math.round(Number(valor) * 100);
}

// 123450 -> "R$ 1.234,50"
function dinheiro(centavos) {
  const inteiro = String(Math.trunc(centavos / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `R$ ${inteiro},${doisDigitos(centavos % 100)}`;
}

// ---------- Carrinho ----------

// Junta o carrinho (id + quantidade) com os dados atuais do catálogo.
// O preço nunca vem do carrinho: assim vale sempre o preço de agora.
function calcularPedido(carrinho, catalogo, negocio) {
  const porId = new Map(catalogo.map((item) => [item.id, item]));
  const linhas = [];
  let indisponiveis = 0;
  for (const { id, qtd } of carrinho.itens ?? []) {
    const item = porId.get(id);
    if (!item?.disponivel) {
      indisponiveis += 1;
      continue;
    }
    const preco = emCentavos(item.preco);
    linhas.push({ id, qtd, nome: item.nome, unidade: item.unidade, preco, subtotal: preco * qtd, antecedencia_horas: item.antecedencia_horas });
  }
  const subtotal = linhas.reduce((soma, linha) => soma + linha.subtotal, 0);
  const taxas = negocio.entrega?.taxa_por_bairro ?? {};
  const taxa = carrinho.entrega === 'entrega' && Object.hasOwn(taxas, carrinho.bairro ?? '') ? emCentavos(taxas[carrinho.bairro]) : 0;
  return { linhas, indisponiveis, subtotal, taxa, total: subtotal + taxa };
}

// ---------- Datas ----------
// Tudo na hora local do negócio. "agora" chega como "2026-12-16T15:00:00-03:00";
// ficamos com a parte local e fazemos as contas como se fosse UTC, para o fuso
// do servidor nunca interferir.

function lerLocal(data) {
  // Sem isto, o JavaScript tentaria adivinhar uma data até em "lixo"
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(data)) return NaN;
  return Date.parse(`${data.slice(0, 16)}:00Z`);
}

function escreverLocal(ms) {
  return new Date(ms).toISOString().slice(0, 16); // "2026-12-16T15:00"
}

// Horários de abrir e fechar do dia "2026-12-16", em ms. Fechado -> []
function abertoNoDia(negocio, dia) {
  if ((negocio.feriados ?? []).includes(dia)) return [];
  const nome = DIAS[new Date(`${dia}T00:00:00Z`).getUTCDay()];
  return (negocio.horario_funcionamento?.[nome] ?? []).map(({ abre, fecha }) => ({
    abre: lerLocal(`${dia}T${abre}`),
    fecha: lerLocal(`${dia}T${fecha}`),
  }));
}

function estaAberto(negocio, agora) {
  const momento = lerLocal(agora);
  return abertoNoDia(negocio, agora.slice(0, 10)).some(({ abre, fecha }) => momento >= abre && momento < fecha);
}

// O mais cedo que dá para entregar, pelo item que precisa de mais prazo
function primeiroMomento(negocio, linhas, agora) {
  const preparo = negocio.entrega?.preparo_minutos ?? PREPARO_PADRAO_MIN;
  const prazo = Math.max(preparo, ...linhas.map((linha) => linha.antecedencia_horas * 60));
  return lerLocal(agora) + prazo * MINUTO;
}

// Opções do dia: a primeira meia hora possível e depois as horas cheias
function horariosDoDia(negocio, dia, minimo) {
  const opcoes = [];
  for (const { abre, fecha } of abertoNoDia(negocio, dia)) {
    const meiaHora = 30 * MINUTO;
    const primeira = Math.ceil(Math.max(abre, minimo) / meiaHora) * meiaHora;
    for (let hora = primeira; hora < fecha; hora = (Math.floor(hora / (2 * meiaHora)) + 1) * 2 * meiaHora) {
      opcoes.push(escreverLocal(hora));
    }
  }
  return opcoes;
}

function diasDisponiveis(negocio, minimo) {
  const dias = [];
  const inicio = lerLocal(`${escreverLocal(minimo).slice(0, 10)}T00:00`);
  for (let i = 0; i < DIAS_PROCURADOS && dias.length < DIAS_OFERECIDOS; i += 1) {
    const dia = escreverLocal(inicio + i * DIA).slice(0, 10);
    if (horariosDoDia(negocio, dia, minimo).length > 0) dias.push(dia);
  }
  return dias;
}

// O horário mais cedo que vale a pena sugerir, ou null
function sugerirHorario(negocio, minimo) {
  const comFolga = minimo + FOLGA_DA_SUGESTAO_MIN * MINUTO;
  const [dia] = diasDisponiveis(negocio, comFolga);
  return dia ? horariosDoDia(negocio, dia, comFolga)[0] : null;
}

// Devolve '' se o horário serve, ou a explicação para o cliente
function problemaDoHorario(negocio, quando, minimo) {
  const momento = lerLocal(quando);
  if (Number.isNaN(momento)) return 'Não entendi esse horário.';
  if (momento < minimo) return `Esse horário é cedo demais para este pedido. O mais cedo é ${nomeDoDia(escreverLocal(minimo)).toLowerCase()}, às ${escreverLocal(minimo).slice(11)}.`;
  const aberto = abertoNoDia(negocio, quando.slice(0, 10)).some(({ abre, fecha }) => momento >= abre && momento < fecha);
  return aberto ? '' : 'Nesse horário estamos fechados.';
}

// ---------- Agenda (reserva de mesa e agendamento) ----------
// Cada linha da agenda é uma faixa de um serviço num dia da semana:
// { servico, dia_semana (0 = domingo), hora_inicio, hora_fim, intervalo_min, capacidade }.
// Os horários começam em hora_inicio, de intervalo em intervalo, e cada um
// precisa terminar até hora_fim. "capacidade" é quantas vagas cada horário
// tem: lugares na reserva de mesa, atendimentos ao mesmo tempo no agendamento.
// "ocupadas" são as vagas já pedidas: [{ servico, quando, vagas }].

const chaveDaVaga = (servico, quando) => `${normalizar(servico)}|${quando}`;

// Serviços da agenda, na ordem em que aparecem
function servicosDaAgenda(agenda) {
  return [...new Set(agenda.map(({ servico }) => servico))];
}

function horariosDaAgenda(agenda, { servico, dia, minimo, ocupadas = [], vagas = 1, feriados = [] }) {
  if (feriados.includes(dia)) return [];
  const semana = new Date(`${dia}T00:00:00Z`).getUTCDay();
  const pedidas = new Map();
  for (const ocupada of ocupadas) {
    const chave = chaveDaVaga(ocupada.servico, ocupada.quando);
    pedidas.set(chave, (pedidas.get(chave) ?? 0) + (Number(ocupada.vagas) || 1));
  }
  const livres = new Set();
  for (const faixa of agenda) {
    if (normalizar(faixa.servico) !== normalizar(servico) || Number(faixa.dia_semana) !== semana) continue;
    const passo = Number(faixa.intervalo_min) * MINUTO;
    const fim = lerLocal(`${dia}T${faixa.hora_fim}`);
    if (!(passo > 0)) continue;
    for (let hora = lerLocal(`${dia}T${faixa.hora_inicio}`); hora + passo <= fim; hora += passo) {
      const quando = escreverLocal(hora);
      const sobram = Number(faixa.capacidade) - (pedidas.get(chaveDaVaga(servico, quando)) ?? 0);
      if (hora >= minimo && sobram >= vagas) livres.add(quando);
    }
  }
  return [...livres].sort();
}

// Quantas vagas esse horário tem ao todo, livres ou não
function capacidadeDoHorario(agenda, servico, quando) {
  const faixas = agenda.filter((faixa) => horariosDaAgenda([faixa], { servico, dia: quando.slice(0, 10), minimo: 0 }).includes(quando));
  return Math.max(1, ...faixas.map(({ capacidade }) => Number(capacidade)));
}

// Os próximos dias com pelo menos um horário livre
function diasDaAgenda(agenda, opcoes) {
  const dias = [];
  const inicio = lerLocal(`${escreverLocal(opcoes.minimo).slice(0, 10)}T00:00`);
  for (let i = 0; i < DIAS_PROCURADOS && dias.length < DIAS_OFERECIDOS; i += 1) {
    const dia = escreverLocal(inicio + i * DIA).slice(0, 10);
    if (horariosDaAgenda(agenda, { ...opcoes, dia }).length > 0) dias.push(dia);
  }
  return dias;
}

// "2026-12-18" -> "Sexta (18/12)"; com agora, usa "Hoje" e "Amanhã"
function nomeDoDia(data, agora) {
  const dia = data.slice(0, 10);
  const ms = lerLocal(`${dia}T00:00`);
  const distancia = agora ? (ms - lerLocal(`${agora.slice(0, 10)}T00:00`)) / DIA : null;
  const nome = { 0: 'Hoje', 1: 'Amanhã' }[distancia] ?? NOMES_DOS_DIAS[new Date(ms).getUTCDay()];
  return `${nome} (${dia.slice(8, 10)}/${dia.slice(5, 7)})`;
}

module.exports = { DIA, DIAS, MINUTO, servicosDaAgenda, horariosDaAgenda, capacidadeDoHorario, diasDaAgenda, sugerirHorario, normalizar, cortar, lerQuantidade, lerHora, emCentavos, dinheiro, calcularPedido, estaAberto, primeiroMomento, horariosDoDia, diasDisponiveis, problemaDoHorario, nomeDoDia, escreverLocal, lerLocal }; // @so-testes
