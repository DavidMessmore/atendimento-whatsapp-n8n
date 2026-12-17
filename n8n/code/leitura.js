// Entende o que o cliente escreve, comparando palavras. Não é IA: são regras
// fixas, de graça. Servem para ele mandar tudo numa mensagem só, em vez de o
// bot gastar uma mensagem (paga) por pergunta.
const { DIA, DIAS, normalizar, lerHora, lerLocal, escreverLocal } = require('./calculos.js'); // @so-testes

// ---------- Vários itens de uma vez ----------

// "10 pão de queijo, 2 baguetes e 1 café" -> [{ qtd: 10, nome: 'pão de queijo' }, ...]
// Se algum pedaço não for "número + nome", não é uma lista de itens -> null
function lerItens(texto) {
  const partes = String(texto ?? '').trim().split(/(?:\s*[,;\n]+\s*|\s+e\s+|\s*\+\s*)(?=\d)/i);
  const itens = partes.map((parte) => {
    const achou = parte.match(/^(\d{1,3})\s*(?:x|un|unidades?)?\s+(?:de\s+)?(\p{L}{2}.*)$/iu);
    return achou && Number(achou[1]) > 0 ? { qtd: Number(achou[1]), nome: achou[2].trim() } : null;
  });
  return itens.includes(null) ? null : itens;
}

// Palavras que importam, no singular: "Pães de queijo" -> ["pao", "queijo"]
function palavras(nome) {
  return normalizar(nome)
    .split(/[^a-z0-9]+/)
    .filter((palavra) => palavra && !['de', 'do', 'da', 'com', 'e'].includes(palavra))
    .map((palavra) => palavra.replace(/(?:aes|oes)$/, 'ao').replace(/s$/, ''));
}

// Itens do catálogo que têm todas as palavras escritas. Nome completo ganha.
function procurarItem(nome, catalogo) {
  const procuradas = palavras(nome);
  if (procuradas.length === 0) return [];
  const achados = catalogo.filter((item) => {
    const doItem = palavras(item.nome);
    return procuradas.every((palavra) => doItem.includes(palavra));
  });
  const completos = achados.filter((item) => palavras(item.nome).length === procuradas.length);
  return completos.length === 1 ? completos : achados;
}

// ---------- Dia e hora ----------

const DIA_ESCRITO = /^(?:(hoje|amanha)|(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?|(?:dia )?(\d{1,2})\/(\d{1,2})|dia (\d{1,2}))(?=\s|$)/;

function acharDia([, perto, semana, diaComMes, mes, soDia], agora) {
  const hoje = lerLocal(`${agora.slice(0, 10)}T00:00`);
  if (perto) return escreverLocal(hoje + (perto === 'amanha' ? DIA : 0)).slice(0, 10);
  // De hoje em diante, o primeiro dia que combina
  for (let i = 0; i < 366; i += 1) {
    const data = new Date(hoje + i * DIA);
    const combina = semana
      ? DIAS[data.getUTCDay()] === semana
      : data.getUTCDate() === Number(diaComMes ?? soDia) && (!mes || data.getUTCMonth() + 1 === Number(mes));
    if (combina) return escreverLocal(data.getTime()).slice(0, 10);
  }
  return null;
}

// "amanhã às 17h30" -> { dia: '2026-12-17', hora: '17:30' }. Só aceita se o
// trecho INTEIRO for dia e/ou hora. Número sozinho não é hora: pode ser o da casa.
function lerMomento(trecho, agora) {
  let resto = normalizar(trecho).replace(/^(?:para|pra|na|no)\s+/, '');
  const achou = resto.match(DIA_ESCRITO);
  const dia = achou ? acharDia(achou, agora) : null;
  if (achou && !dia) return null;
  if (achou) resto = resto.slice(achou[0].length).trim();
  if (!resto) return dia ? { dia, hora: null } : null;
  const hora = dia || /\D/.test(resto) ? lerHora(resto) : null;
  return hora ? { dia, hora } : null;
}

// ---------- Dados do pedido de uma vez ----------

const JEITO_DE_RECEBER = /^(?:para |pra |quero |vou )*(entrega|entregar|receber em casa|retirada|retirar|retiro|buscar|busco)(?: na loja| em casa)?(?=\s|$)/;
const PARECE_ENDERECO = /\d|^(?:rua|r\.|av\.?|avenida|travessa|praca|alameda|rodovia|estrada|casa|apto|apartamento|bloco|condominio)(?:\s|$)/;
const ROTULO = /^(nome|endereco|bairro|horario|hora|dia|quando|entrega)\s*:\s*/;
const MOMENTO_NO_FIM = /\s((?:hoje|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado|dia|as|\d{1,2}(?:h|:))(?=\s|\d|h|:|-|$).*)$/;

// Lê "Maria, entrega, Centro, Rua Exemplo 10, amanhã 17h30", em qualquer ordem.
// Devolve só o que encontrou: { nome, entrega, bairro, endereco, dia, hora }.
// "faltaNome" e "faltaEndereco": o bot acabou de perguntar isso, então um
// trecho sem outro sentido pode ser a resposta.
function lerDados(texto, negocio, agora, { faltaNome = false, faltaEndereco = false } = {}) {
  const bairros = Object.keys(negocio.entrega?.taxa_por_bairro ?? {});
  const dados = {};
  const endereco = [];
  const soltos = [];
  const fila = String(texto ?? '').normalize('NFC').split(/[,;\n]+/);

  while (fila.length > 0) {
    let trecho = fila.shift().trim().replace(/\s+/g, ' ');
    const rotulo = normalizar(trecho).match(ROTULO);
    if (rotulo) trecho = trecho.slice(rotulo[0].length);
    const simples = normalizar(trecho);
    const mesmoTamanho = simples.length === trecho.length; // dá para recortar pelas posições
    if (!simples) continue;

    if (rotulo?.[1] === 'nome') {
      dados.nome = trecho;
      continue;
    }

    const momento = lerMomento(trecho, agora);
    if (momento) {
      if (momento.dia) dados.dia = momento.dia;
      if (momento.hora) dados.hora = momento.hora;
      continue;
    }

    const jeito = simples.match(JEITO_DE_RECEBER);
    if (jeito && mesmoTamanho) {
      dados.entrega = /^(?:entreg|receber)/.test(jeito[1]) ? 'entrega' : 'retirada';
      fila.unshift(trecho.slice(jeito[0].length).replace(/^\s*(?:em|no|na|para|pra)\s+/i, ''));
      continue;
    }

    // "Rua Exemplo 10 amanhã 17h": separa o fim, se ele for um dia/hora
    const fim = mesmoTamanho && simples.match(MOMENTO_NO_FIM);
    if (fim && lerMomento(fim[1], agora)) {
      fila.unshift(trecho.slice(0, fim.index), fim[1]);
      continue;
    }

    const bairro = bairros.find((nome) => normalizar(nome) === simples);
    if (bairro) {
      dados.bairro = bairro;
      continue;
    }
    // "Rua Exemplo 10 Centro" ou "Rua Exemplo - Centro" (mas não "Rua Vila Nova")
    const noFim = mesmoTamanho && bairros.find((nome) => simples.endsWith(` ${normalizar(nome)}`));
    const antes = noFim ? trecho.slice(0, -noFim.length).trim() : '';
    if (/\d|-$/.test(antes)) {
      dados.bairro = noFim;
      fila.unshift(antes.replace(/\s*-$/, ''));
      continue;
    }

    if (PARECE_ENDERECO.test(simples) || endereco.length > 0) endereco.push(trecho);
    else soltos.push(trecho);
  }

  // "Maria" solto só vira nome se perguntamos o nome ou se veio junto de
  // outros dados. Assim "quanto custa" não vira o nome de ninguém.
  const temDados = Object.keys(dados).length > 0 || endereco.length > 0;
  for (const solto of soltos) {
    const serveDeNome = !dados.nome && /^[\p{L} .'’-]{2,}$/u.test(solto);
    if (serveDeNome && (faltaNome || (temDados && !faltaEndereco))) dados.nome = solto;
    else if (faltaEndereco || endereco.length > 0) endereco.push(solto);
  }
  // "123" sozinho não é endereço
  if (/\p{L}{2}/u.test(endereco.join())) dados.endereco = endereco.join(', ');
  return dados;
}

// Arruma o nome, ou devolve '' se não serve
function limparNome(nome) {
  const limpo = String(nome ?? '').replace(/\s+/g, ' ').trim();
  return /\p{L}{2}/u.test(limpo) && limpo.length <= 60 ? limpo : '';
}

module.exports = { lerItens, procurarItem, lerMomento, lerDados, limparNome }; // @so-testes
