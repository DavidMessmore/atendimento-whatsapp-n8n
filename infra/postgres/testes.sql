-- Testes das regras que moram no banco. Rode com scripts\testar.ps1: ele cria
-- um banco só para isto e apaga no fim. Nunca rode no banco "app".
\set ON_ERROR_STOP on
SET client_min_messages = warning;
DO $$ BEGIN
  ASSERT current_database() LIKE 'teste%', 'rode pelo scripts\testar.ps1, num banco de teste';
END $$;

\echo '- aviso de falha: um a cada 30 minutos; aviso de pedido: sempre'
DO $$ BEGIN
  ASSERT anotar_falha('enviar', 'erro com 5500900000001') IS NOT NULL;
  ASSERT anotar_falha('enviar', 'erro de novo') IS NULL, 'o segundo aviso seguido não sai';
  ASSERT (SELECT count(*) = 2 FROM falhas), 'as duas falhas ficam anotadas';
  ASSERT NOT EXISTS (SELECT 1 FROM falhas WHERE erro LIKE '%55009%'), 'telefone não entra no texto da falha';
  ASSERT anotar_aviso('p', '1') IS NOT NULL AND anotar_aviso('p', '2') IS NOT NULL;
END $$;

\echo '- mensagem parada é retomada, e depois de 3 tentativas a equipe é avisada'
DO $$ BEGIN
  INSERT INTO mensagens_processadas (mensagem_id, situacao, tentativas, mexida_em) VALUES
    ('agora', 'recebida', 0, now()), ('parada', 'recebida', 0, now() - interval '3 minutes'),
    ('no meio', 'atendendo', 1, now() - interval '6 minutes'), ('trabalhando', 'atendendo', 1, now() - interval '3 minutes'),
    ('sem jeito', 'atendendo', 3, now() - interval '6 minutes'), ('pronta', 'feita', 1, now() - interval '9 minutes');
  ASSERT (SELECT array_agg(m ORDER BY m) FROM mensagens_paradas() m) = ARRAY['no meio', 'parada'];
  ASSERT (SELECT situacao FROM mensagens_processadas WHERE mensagem_id = 'sem jeito') = 'desistiu';
  ASSERT EXISTS (SELECT 1 FROM falhas WHERE erro LIKE '%sem resposta%');
END $$;
