-- Tabelas do banco "app". Pode rodar quantas vezes quiser:
-- "IF NOT EXISTS" só cria o que ainda falta e não apaga nada.
SET client_min_messages = warning;

CREATE EXTENSION IF NOT EXISTS vector;  -- usado só no Plano IA

-- ---------- Dados do negócio (mesmas colunas da planilha) ----------
CREATE TABLE IF NOT EXISTS catalogo (
  id                    text PRIMARY KEY,
  nome                  text NOT NULL,
  categoria             text NOT NULL,
  preco                 numeric(10,2) NOT NULL CHECK (preco >= 0),
  unidade               text NOT NULL DEFAULT 'un',
  disponivel            boolean NOT NULL DEFAULT true,
  descricao             text,
  alergenicos_ou_obs    text,
  antecedencia_horas    integer NOT NULL DEFAULT 0 CHECK (antecedencia_horas >= 0),
  ordem                 integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS respostas (
  pergunta_curta  text PRIMARY KEY,
  resposta        text NOT NULL,
  ordem           integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS agenda (
  servico        text NOT NULL,
  dia_semana     smallint NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),  -- 0 = domingo
  hora_inicio    time NOT NULL,
  hora_fim       time NOT NULL,
  intervalo_min  integer NOT NULL CHECK (intervalo_min > 0),
  capacidade     integer NOT NULL DEFAULT 1 CHECK (capacidade > 0),
  PRIMARY KEY (servico, dia_semana, hora_inicio),
  CHECK (hora_fim > hora_inicio)
);

CREATE TABLE IF NOT EXISTS solicitacoes (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  criada_em            timestamptz NOT NULL DEFAULT now(),
  tipo                 text NOT NULL CHECK (tipo IN ('pedido', 'reserva', 'agendamento')),
  telefone             text NOT NULL,
  nome                 text,
  itens_json           jsonb NOT NULL DEFAULT '[]',
  total                numeric(10,2),
  entrega_tipo         text,
  endereco             text,
  data_hora_desejada   timestamptz,
  status               text NOT NULL DEFAULT 'aguardando_confirmacao'
    CHECK (status IN ('aguardando_confirmacao', 'confirmada', 'concluida', 'recusada', 'cancelada')),
  origem               text NOT NULL DEFAULT 'basico' CHECK (origem IN ('basico', 'ia')),
  observacoes          text
);
-- Fase 5: de onde veio o pedido e o que a equipe decidiu
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS canal text NOT NULL DEFAULT 'whatsapp';
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS decidida_em timestamptz;
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS mensagem_da_equipe text;
-- Identifica o envio: o mesmo carrinho, enviado de novo, não vira outro pedido
ALTER TABLE solicitacoes ADD COLUMN IF NOT EXISTS chave text;
CREATE UNIQUE INDEX IF NOT EXISTS solicitacoes_chave_idx ON solicitacoes (md5(chave));
CREATE INDEX IF NOT EXISTS solicitacoes_telefone_idx ON solicitacoes (telefone);
CREATE INDEX IF NOT EXISTS solicitacoes_status_idx   ON solicitacoes (status, data_hora_desejada);

-- ---------- Controle interno do bot (sempre no Postgres) ----------
CREATE TABLE IF NOT EXISTS sessoes (
  telefone       text PRIMARY KEY,
  estado         text NOT NULL DEFAULT 'inicio',   -- em que ponto do menu o cliente está
  carrinho       jsonb NOT NULL DEFAULT '{}',
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

-- A Meta pode reenviar a mesma mensagem; aqui guardamos as já tratadas
CREATE TABLE IF NOT EXISTS mensagens_processadas (
  mensagem_id    text PRIMARY KEY,
  processada_em  timestamptz NOT NULL DEFAULT now()
);
-- A mensagem fica guardada até ser atendida. Se algo cair no meio, ela é
-- retomada sozinha. Depois de atendida, o texto é apagado daqui.
ALTER TABLE mensagens_processadas ADD COLUMN IF NOT EXISTS telefone text;
ALTER TABLE mensagens_processadas ADD COLUMN IF NOT EXISTS mensagem jsonb;
ALTER TABLE mensagens_processadas ADD COLUMN IF NOT EXISTS situacao text NOT NULL DEFAULT 'feita'
  CHECK (situacao IN ('recebida', 'atendendo', 'feita', 'desistiu'));
ALTER TABLE mensagens_processadas ADD COLUMN IF NOT EXISTS tentativas integer NOT NULL DEFAULT 0;
ALTER TABLE mensagens_processadas ADD COLUMN IF NOT EXISTS mexida_em timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS atendimento_humano (
  telefone  text PRIMARY KEY,
  ativo     boolean NOT NULL DEFAULT true,
  desde     timestamptz NOT NULL DEFAULT now(),
  motivo    text
);
ALTER TABLE atendimento_humano ADD COLUMN IF NOT EXISTS nome text;

-- Fila por cliente: a mensagem seguinte só é atendida quando a anterior termina
CREATE TABLE IF NOT EXISTS fila_atendimento (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  telefone   text NOT NULL,
  chegou_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fila_atendimento_telefone_idx ON fila_atendimento (telefone, id);
ALTER TABLE fila_atendimento ADD COLUMN IF NOT EXISTS mensagem_id text;

-- Respostas para quem está no simulador e chegaram depois (ex.: a equipe
-- aceitou o pedido). A tela do simulador busca e apaga.
CREATE TABLE IF NOT EXISTS caixa_simulador (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  telefone  text NOT NULL,
  resposta  jsonb NOT NULL,
  criada_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS caixa_simulador_telefone_idx ON caixa_simulador (telefone);

CREATE TABLE IF NOT EXISTS uso (
  dia        date NOT NULL,
  telefone   text NOT NULL,
  recebidas  integer NOT NULL DEFAULT 0,
  enviadas   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (dia, telefone)
);
-- Das enviadas, quantas foram escritas por uma pessoa: não contam no limite do bot
ALTER TABLE uso ADD COLUMN IF NOT EXISTS equipe integer NOT NULL DEFAULT 0;

-- ---------- Conversas ----------
-- Fica por DIAS_DE_CONVERSA dias (padrão 30) e depois é apagado sozinho.
-- wamid é o número que o WhatsApp dá a cada mensagem: é por ele que a Meta
-- conta, depois, que uma mensagem não foi entregue.
CREATE TABLE IF NOT EXISTS conversas (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  telefone     text NOT NULL,
  de           text NOT NULL CHECK (de IN ('cliente', 'bot', 'equipe')),
  texto        text NOT NULL DEFAULT '',
  criada_em    timestamptz NOT NULL DEFAULT now(),
  wamid        text UNIQUE,
  situacao     text NOT NULL DEFAULT 'ok' CHECK (situacao IN ('ok', 'falhou')),
  motivo       text,
  solicitacao  text                          -- se é a resposta de um pedido, o número dele
);
ALTER TABLE conversas ADD COLUMN IF NOT EXISTS canal text NOT NULL DEFAULT 'whatsapp';
CREATE INDEX IF NOT EXISTS conversas_telefone_idx ON conversas (telefone, id);
CREATE INDEX IF NOT EXISTS conversas_criada_em_idx ON conversas (criada_em);

-- ---------- Avisos para a equipe ----------
-- Todo aviso é anotado aqui antes de sair. Se o e-mail estiver fora do ar,
-- ele continua anotado e o workflow "equipe" tenta de novo.
-- tipo: p = pedido novo, h = cliente quer uma pessoa, m = ele escreveu de novo, f = falha no bot,
--       n = o cliente não recebeu uma mensagem,
--       pronto = texto já montado (resumo do dia)
CREATE TABLE IF NOT EXISTS avisos (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo        text NOT NULL,
  alvo        text NOT NULL DEFAULT '',      -- número do pedido ou telefone
  conteudo    jsonb NOT NULL DEFAULT '{}',
  criado_em   timestamptz NOT NULL DEFAULT now(),
  tentativas  integer NOT NULL DEFAULT 0,
  tentado_em  timestamptz,
  enviado_em  timestamptz
);
CREATE INDEX IF NOT EXISTS avisos_por_enviar_idx ON avisos (criado_em) WHERE enviado_em IS NULL;

-- O que deu errado, para o painel e para o aviso de falha
CREATE TABLE IF NOT EXISTS falhas (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quando    timestamptz NOT NULL DEFAULT now(),
  onde      text NOT NULL,
  erro      text NOT NULL,
  execucao  text                             -- número da execução no n8n
);

-- ---------- Funções: o que mais de um workflow usa ----------
-- Anota um aviso e devolve o número dele. Devolve vazio quando já saiu um
-- igual há pouco: 100 falhas seguidas não podem virar 100 e-mails.
CREATE OR REPLACE FUNCTION anotar_aviso(o_tipo text, o_alvo text, o_conteudo jsonb DEFAULT '{}')
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  novo bigint;
BEGIN
  IF o_tipo = 'f' AND EXISTS (
    SELECT 1 FROM avisos WHERE tipo = 'f' AND criado_em > now() - interval '30 minutes'
  ) THEN
    RETURN NULL;
  END IF;
  -- Não recebeu: a resposta de um pedido sempre avisa; o resto, um por cliente por hora
  IF o_tipo = 'n' AND o_conteudo->>'importante' IS DISTINCT FROM 'true' AND EXISTS (
    SELECT 1 FROM avisos WHERE tipo = 'n' AND criado_em > now() - interval '1 hour'
      AND conteudo->>'telefone' = o_conteudo->>'telefone'
  ) THEN
    RETURN NULL;
  END IF;
  -- Cliente conversando com uma pessoa: um aviso a cada 10 minutos, não um por mensagem
  IF o_tipo = 'm' AND EXISTS (
    SELECT 1 FROM avisos WHERE tipo IN ('m', 'h') AND alvo = o_alvo AND criado_em > now() - interval '10 minutes'
  ) THEN
    RETURN NULL;
  END IF;
  INSERT INTO avisos (tipo, alvo, conteudo) VALUES (o_tipo, o_alvo, coalesce(o_conteudo, '{}'))
  RETURNING id INTO novo;
  RETURN novo;
END $$;

-- Anota uma falha, sem telefones no texto, e pede o aviso
CREATE OR REPLACE FUNCTION anotar_falha(o_onde text, o_erro text, a_execucao text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM falhas WHERE quando < now() - interval '30 days';
  INSERT INTO falhas (onde, erro, execucao) VALUES (
    o_onde,
    regexp_replace(left(coalesce(nullif(o_erro, ''), 'erro sem descrição'), 300), '\d{8,}', '(número)', 'g'),
    a_execucao
  );
  RETURN anotar_aviso('f', 'bot');
END $$;

-- Mensagens que ficaram pelo caminho (n8n reiniciou, banco piscou...).
-- Devolve as que podem ser retomadas; depois de 3 tentativas, avisa a equipe.
CREATE OR REPLACE FUNCTION mensagens_paradas()
RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE
  desistidas integer;
BEGIN
  WITH desiste AS (
    UPDATE mensagens_processadas SET situacao = 'desistiu', mensagem = NULL
    WHERE situacao IN ('recebida', 'atendendo') AND mexida_em < now() - interval '5 minutes'
      AND (tentativas >= 3 OR processada_em < now() - interval '23 hours')
    RETURNING 1
  ) SELECT count(*) INTO desistidas FROM desiste;
  IF desistidas > 0 THEN
    PERFORM anotar_falha('whatsapp-entrada', desistidas || ' mensagem(ns) de cliente ficaram sem resposta');
  END IF;
  RETURN QUERY SELECT mensagem_id FROM mensagens_processadas
    WHERE (situacao = 'recebida' AND mexida_em < now() - interval '2 minutes')
       OR (situacao = 'atendendo' AND mexida_em < now() - interval '5 minutes')
    ORDER BY processada_em LIMIT 20;
END $$;

-- Quantas vagas de um horário já têm dono. "menos" deixa um pedido de fora da conta.
CREATE OR REPLACE FUNCTION vagas_tomadas(o_servico text, o_momento timestamptz, os_status text[], menos bigint DEFAULT NULL)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(coalesce((itens_json->0->>'vagas')::int, 1)), 0) FROM solicitacoes
  WHERE tipo IN ('reserva', 'agendamento') AND data_hora_desejada = o_momento
    AND lower(itens_json->0->>'servico') = lower(o_servico)
    AND status = ANY (os_status) AND id IS DISTINCT FROM menos;
$$;

-- Fecha a porta de UM horário até o fim da gravação: dois clientes no mesmo
-- segundo passam um de cada vez, e o segundo já vê a vaga do primeiro.
CREATE OR REPLACE FUNCTION trancar_horario(o_servico text, o_momento timestamptz)
RETURNS void LANGUAGE sql AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(lower(o_servico) || '|' || extract(epoch FROM o_momento), 0));
$$;

-- Grava um pedido, reserva ou agendamento e anota o aviso à equipe, tudo junto.
-- resultado: nova, repetida (o mesmo envio de novo) ou lotado (a vaga acabou)
CREATE OR REPLACE FUNCTION gravar_solicitacao(p jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  item jsonb := p->'itens_json'->0;
  momento timestamptz := (p->>'data_hora_desejada')::timestamptz;
  a_chave text := p->>'chave';
  s solicitacoes;
BEGIN
  IF p->>'tipo' <> 'pedido' THEN
    PERFORM trancar_horario(item->>'servico', momento);
  END IF;
  SELECT * INTO s FROM solicitacoes WHERE md5(chave) = md5(a_chave);
  IF FOUND THEN
    RETURN jsonb_build_object('id', s.id, 'status', s.status, 'resultado', 'repetida');
  END IF;
  IF p->>'tipo' <> 'pedido' AND (item->>'capacidade')::int <
     coalesce((item->>'vagas')::int, 1) + vagas_tomadas(item->>'servico', momento, '{aguardando_confirmacao,confirmada}') THEN
    RETURN jsonb_build_object('resultado', 'lotado');
  END IF;
  INSERT INTO solicitacoes
    (tipo, telefone, nome, itens_json, total, entrega_tipo, endereco, data_hora_desejada, origem, observacoes, canal, chave)
  VALUES (p->>'tipo', p->>'telefone', p->>'nome', p->'itens_json', (p->>'total')::numeric, p->>'entrega_tipo',
    p->>'endereco', momento, coalesce(p->>'origem', 'basico'), p->>'observacoes', coalesce(p->>'canal', 'whatsapp'), a_chave)
  ON CONFLICT (md5(chave)) DO NOTHING RETURNING * INTO s;
  IF NOT FOUND THEN  -- o mesmo envio, no mesmo instante
    SELECT * INTO s FROM solicitacoes WHERE md5(chave) = md5(a_chave);
    RETURN jsonb_build_object('id', s.id, 'status', s.status, 'resultado', 'repetida');
  END IF;
  RETURN jsonb_build_object('id', s.id, 'status', s.status, 'resultado', 'nova', 'aviso', anotar_aviso('p', s.id::text));
END $$;

-- Aceitar ou recusar. Só vale uma vez: clicar de novo não decide de novo.
-- Aceitar confere a vaga outra vez; "aceitar_mesmo" é a equipe decidindo encaixar.
CREATE OR REPLACE FUNCTION decidir_solicitacao(o_id text, a_decisao text, o_recado text)
RETURNS TABLE (decidida jsonb, atual jsonb, lotado boolean) LANGUAGE plpgsql AS $$
DECLARE
  s solicitacoes;
  item jsonb;
BEGIN
  lotado := false;
  SELECT * INTO s FROM solicitacoes WHERE id::text = o_id FOR UPDATE;
  item := s.itens_json->0;
  IF s.status = 'aguardando_confirmacao' AND a_decisao IN ('aceitar', 'aceitar_mesmo', 'recusar') THEN
    IF a_decisao = 'aceitar' AND s.tipo <> 'pedido' THEN
      PERFORM trancar_horario(item->>'servico', s.data_hora_desejada);
      lotado := coalesce((item->>'capacidade')::int < coalesce((item->>'vagas')::int, 1)
        + vagas_tomadas(item->>'servico', s.data_hora_desejada, '{confirmada}', s.id), false);
    END IF;
    IF NOT lotado THEN
      UPDATE solicitacoes
      SET status = CASE WHEN a_decisao = 'recusar' THEN 'recusada' ELSE 'confirmada' END,
          decidida_em = now(), mensagem_da_equipe = nullif(left(o_recado, 300), '')
      WHERE id = s.id RETURNING * INTO s;
      decidida := to_jsonb(s);
    END IF;
  END IF;
  atual := CASE WHEN s.id IS NOT NULL THEN to_jsonb(s) END;
  RETURN NEXT;
END $$;

-- A Meta aceitou a mensagem, mas contou depois que não entregou. Os avisos dela
-- podem se repetir ou chegar antes de a mensagem estar anotada: vale o primeiro.
CREATE OR REPLACE FUNCTION anotar_nao_entregue(o_wamid text, o_telefone text, o_motivo text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  c conversas;
BEGIN
  INSERT INTO conversas AS atual (telefone, de, wamid, situacao, motivo)
  VALUES (o_telefone, 'bot', o_wamid, 'falhou', o_motivo)
  ON CONFLICT (wamid) DO UPDATE SET situacao = 'falhou', motivo = excluded.motivo
    WHERE atual.situacao <> 'falhou'
  RETURNING * INTO c;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN anotar_aviso('n', o_wamid, jsonb_build_object(
    'telefone', c.telefone, 'importante', c.solicitacao IS NOT NULL OR c.de = 'equipe'));
END $$;

-- ---------- Atendimento por uma pessoa ----------
-- O bot fica quieto com este cliente e a equipe é avisada
CREATE OR REPLACE FUNCTION chamar_atendente(o_telefone text, o_nome text, o_motivo text)
RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO atendimento_humano (telefone, ativo, desde, motivo, nome)
  VALUES (o_telefone, true, now(), o_motivo, nullif(o_nome, ''))
  ON CONFLICT (telefone) DO UPDATE
  SET ativo = true, desde = now(), motivo = excluded.motivo, nome = coalesce(excluded.nome, atendimento_humano.nome);
  RETURN anotar_aviso('h', o_telefone, jsonb_build_object('nome', o_nome, 'motivo', o_motivo));
END $$;

-- Uma pessoa está atendendo? Vale por HORAS_ATENDENTE; depois o bot volta sozinho
CREATE OR REPLACE FUNCTION com_atendente(o_telefone text, horas integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM atendimento_humano
    WHERE telefone = o_telefone AND ativo AND desde > now() - make_interval(hours => horas)
  );
$$;

-- Guarda o que o cliente escreveu. Se uma pessoa estiver atendendo, avisa que
-- ele respondeu (menos quando ele só está voltando para o bot).
CREATE OR REPLACE FUNCTION anotar_do_cliente(o_telefone text, o_texto text, o_canal text, o_wamid text, horas integer)
RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO conversas (telefone, de, texto, canal, wamid)
  VALUES (o_telefone, 'cliente', left(coalesce(o_texto, ''), 4096), o_canal, o_wamid)
  ON CONFLICT (wamid) DO NOTHING;
  IF NOT FOUND OR NOT com_atendente(o_telefone, horas) OR lower(trim(o_texto)) IN ('menu', 'cancelar', 'ver menu') THEN
    RETURN NULL;
  END IF;
  RETURN anotar_aviso('m', o_telefone);
END $$;
