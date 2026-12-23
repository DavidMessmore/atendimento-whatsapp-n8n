-- Apaga os dados pessoais de um cliente no banco "app" (LGPD).
-- Os pedidos continuam contando nos números, mas sem dizer de quem são.
-- Quem chama: apagar-cliente.ps1 (PC) ou vps.sh apagar-cliente (servidor).
\echo 'No banco:'
SELECT 'pedidos sem identificação: ' || count(*) FROM solicitacoes WHERE telefone = :'cliente';

UPDATE solicitacoes
SET telefone = 'apagado', nome = NULL, endereco = NULL, observacoes = NULL, mensagem_da_equipe = NULL, chave = NULL,
    -- Sem telefone não dá mais para responder: libera a vaga, se houver
    status = CASE WHEN status = 'aguardando_confirmacao' THEN 'cancelada' ELSE status END
WHERE telefone = :'cliente';

INSERT INTO uso (dia, telefone, recebidas, enviadas)
SELECT dia, 'apagado', recebidas, enviadas FROM uso WHERE telefone = :'cliente'
ON CONFLICT (dia, telefone) DO UPDATE
SET recebidas = uso.recebidas + excluded.recebidas, enviadas = uso.enviadas + excluded.enviadas;
DELETE FROM uso WHERE telefone = :'cliente';

DELETE FROM sessoes WHERE telefone = :'cliente';
DELETE FROM atendimento_humano WHERE telefone = :'cliente';
DELETE FROM caixa_simulador WHERE telefone = :'cliente';
DELETE FROM fila_atendimento WHERE telefone = :'cliente';
DELETE FROM conversas WHERE telefone = :'cliente';
DELETE FROM avisos WHERE alvo = :'cliente' OR conteudo->>'telefone' = :'cliente';
UPDATE mensagens_processadas SET telefone = NULL, mensagem = NULL,
  situacao = CASE WHEN situacao IN ('recebida', 'atendendo') THEN 'desistiu' ELSE situacao END
WHERE telefone = :'cliente';
\echo 'conversa e contadores: apagados'

-- O histórico de execuções do n8n guarda as mensagens
\connect n8n
WITH apagadas AS (
  DELETE FROM execution_entity WHERE id IN (
    SELECT "executionId" FROM execution_data WHERE strpos(data, :'cliente') > 0
  ) RETURNING 1
)
SELECT 'execuções do n8n apagadas: ' || count(*) FROM apagadas;
