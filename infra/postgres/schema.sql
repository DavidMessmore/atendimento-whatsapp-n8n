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

-- ---------- Avisos para a equipe ----------
-- Todo aviso é anotado aqui antes de sair. Se o e-mail estiver fora do ar,
-- ele continua anotado e o workflow "equipe" tenta de novo.
-- tipo: p = pedido novo, h = cliente quer uma pessoa, f = falha no bot,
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
