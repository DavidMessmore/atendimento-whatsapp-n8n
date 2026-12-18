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
