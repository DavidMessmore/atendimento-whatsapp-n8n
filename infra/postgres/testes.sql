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

\echo '- o mesmo envio repetido vira um pedido só'
DO $$
DECLARE
  p jsonb := '{"tipo":"pedido","telefone":"5500900000001","itens_json":[{"nome":"Pão"}],"total":9,"chave":"[\"5500900000001\",\"a\"]"}';
  um jsonb := gravar_solicitacao(p);
  dois jsonb := gravar_solicitacao(p);
BEGIN
  ASSERT um->>'resultado' = 'nova' AND um->'aviso' IS NOT NULL;
  ASSERT dois->>'resultado' = 'repetida' AND dois->'id' = um->'id';
  ASSERT gravar_solicitacao(p || '{"chave":"[\"5500900000001\",\"b\"]"}')->>'resultado' = 'nova', 'pedido igual, mas novo, vale';
END $$;

\echo '- a última vaga é de um só, ao pedir e ao aceitar'
DO $$
DECLARE
  p jsonb := '{"tipo":"agendamento","telefone":"5500900000001","data_hora_desejada":"2030-01-07T10:00:00-03:00","itens_json":[{"servico":"Corte","vagas":1,"capacidade":2}]}';
  a text := gravar_solicitacao(p || '{"chave":"c1"}')->>'id';
  b text := gravar_solicitacao(p || '{"chave":"c2"}')->>'id';
BEGIN
  ASSERT gravar_solicitacao(p || '{"chave":"c3"}')->>'resultado' = 'lotado';
  ASSERT gravar_solicitacao(p || '{"chave":"c4","data_hora_desejada":"2030-01-07T11:00:00-03:00"}')->>'resultado' = 'nova', 'outro horário está livre';
  UPDATE solicitacoes SET itens_json = '[{"servico":"Corte","vagas":1,"capacidade":1}]' WHERE id::text IN (a, b);
  ASSERT (SELECT decidida->>'status' = 'confirmada' FROM decidir_solicitacao(a, 'aceitar', ''));
  ASSERT (SELECT decidida IS NULL AND NOT lotado FROM decidir_solicitacao(a, 'recusar', '')), 'não decide duas vezes';
  ASSERT (SELECT decidida IS NULL AND lotado FROM decidir_solicitacao(b, 'aceitar', '')), 'vaga cheia não é aceita sem querer';
  ASSERT (SELECT decidida->>'status' = 'confirmada' FROM decidir_solicitacao(b, 'aceitar_mesmo', '')), 'a equipe pode encaixar';
  ASSERT (SELECT decidida IS NULL AND atual IS NULL FROM decidir_solicitacao('999999', 'aceitar', ''));
END $$;

\echo '- mensagem que a Meta não entregou: avisa uma vez, e sempre que for resposta de pedido'
DO $$ BEGIN
  INSERT INTO conversas (telefone, de, texto, wamid, solicitacao) VALUES
    ('5500900000001', 'bot', 'menu', 'w1', NULL), ('5500900000001', 'bot', 'menu', 'w2', NULL),
    ('5500900000001', 'bot', 'confirmado', 'w3', '7');
  ASSERT anotar_nao_entregue('w1', '5500900000001', 'x') IS NOT NULL;
  ASSERT anotar_nao_entregue('w1', '5500900000001', 'x') IS NULL, 'o aviso repetido da Meta não conta';
  ASSERT anotar_nao_entregue('w2', '5500900000001', 'x') IS NULL, 'mesmo cliente, mesma hora';
  ASSERT anotar_nao_entregue('w3', '5500900000001', 'x') IS NOT NULL, 'resposta de pedido sempre avisa';
  ASSERT anotar_nao_entregue('novo', '5500900000002', 'x') IS NOT NULL, 'chegou antes de anotarmos o envio';
  ASSERT (SELECT count(*) = 4 FROM conversas WHERE situacao = 'falhou');
END $$;

\echo '- com uma pessoa atendendo, a equipe sabe que o cliente respondeu'
DO $$
DECLARE
  t text := '5500900000009';
BEGIN
  ASSERT anotar_do_cliente(t, 'oi', 'whatsapp', 'c1', 12) IS NULL, 'com o bot atendendo, não avisa';
  ASSERT chamar_atendente(t, 'Ana', 'pediu') IS NOT NULL;
  ASSERT com_atendente(t, 12);
  ASSERT anotar_do_cliente(t, 'tem alguém?', 'whatsapp', 'c2', 12) IS NULL, 'acabou de sair o primeiro aviso';
  UPDATE avisos SET criado_em = now() - interval '11 minutes' WHERE alvo = t;
  ASSERT anotar_do_cliente(t, 'menu', 'whatsapp', 'c3', 12) IS NULL, 'está só voltando para o bot';
  ASSERT anotar_do_cliente(t, 'alô?', 'whatsapp', 'c4', 12) IS NOT NULL;
  ASSERT anotar_do_cliente(t, 'alô?', 'whatsapp', 'c4', 12) IS NULL, 'mensagem repetida';
  ASSERT (SELECT count(*) = 4 FROM conversas WHERE telefone = t);
  UPDATE atendimento_humano SET desde = now() - interval '13 hours' WHERE telefone = t;
  ASSERT NOT com_atendente(t, 12), 'depois do prazo, o bot volta';
END $$;
