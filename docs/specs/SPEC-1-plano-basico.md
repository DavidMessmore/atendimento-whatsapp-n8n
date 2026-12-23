# SPEC 1: Atendimento no WhatsApp, PLANO BÁSICO (bot de menu, sem IA)

> Especificação para construir em fases com um agente de programação (Claude Code).
> O autor é programador iniciante e está estudando n8n: **explique em linguagem simples o que fizer e por quê**.
>
> **Este é o plano de entrada.** Não usa nenhuma IA, então **não tem custo de tokens**. O cliente navega por menus de botões e listas. O único custo variável é o da Meta (mensagens do WhatsApp acima da cota gratuita) e o servidor.
> O **Plano IA** (`SPEC-2-plano-ia.md`) é construído **em cima deste**: mesma infraestrutura, mesmos dados, mesmo menu.

---

## 1. Objetivo

Um **molde reutilizável** de atendimento no WhatsApp para pequenos negócios, que serve para vários ramos **só trocando a configuração e os dados**, sem mexer nos workflows:

| Ramo (exemplos) | O que o cliente faz no WhatsApp | O que vira |
|---|---|---|
| Padaria | vê o cardápio, monta um pedido ou encomenda | **pedido** |
| Restaurante | vê o cardápio, pede para retirar/entregar ou **reserva mesa** | **pedido** ou **reserva** |
| Loja (cosméticos, roupas) | vê o catálogo e disponibilidade, monta um pedido | **pedido** |
| Serviços (salão, clínica de estética) | escolhe serviço, dia e horário | **agendamento** |

O bot **não fecha a venda sozinho**. Ele organiza tudo e gera uma **solicitação** (pedido, reserva ou agendamento) com status **"aguardando confirmação"**, que é enviada para **uma pessoa** do negócio confirmar. Isso vale para os dois planos.

Entregas para o portfólio: roda 100% local, com 3 negócios de exemplo prontos (padaria, restaurante, salão).

---

## 2. Regras de trabalho

1. **Uma fase por vez** (seção 11). No fim de cada fase: testes, commit, **parar** e mostrar como testar manualmente. Só seguir depois do ok do autor.
2. **Windows + Docker Desktop** para desenvolvimento. Scripts em **PowerShell**. Produção em **Linux (VPS)** com os mesmos arquivos do Docker.
3. **Portas locais** (o PC já usa 5678, 5679, 5433 e 8000): n8n **5680**, Postgres **5434** (só em `127.0.0.1`).
4. **Nenhum segredo no Git.** Tudo no `.env` (no `.gitignore`); `.env.example` completo e comentado.
5. **Workflows versionados** em `n8n/workflows/*.json`, sem credenciais. Scripts `scripts/n8n-import.ps1` e `scripts/n8n-export.ps1`.
6. **Nada de valor escrito direto nos workflows** (nome do negócio, telefone, IDs de planilha, horários, textos): tudo vem da configuração (seção 4).
7. **Antes de usar um nó do n8n ou um recurso da API do WhatsApp, confira na documentação atual** se nomes, limites e parâmetros estão iguais aos citados aqui. Se mudou, avise e proponha a alternativa.
8. Não adicionar dependências ou serviços além dos listados sem perguntar.

---

## 3. Arquitetura

```
Cliente no WhatsApp
   │  WhatsApp Cloud API (Meta)
   ▼
[local: túnel Cloudflare/ngrok]  [VPS: domínio + HTTPS (Caddy)]
   ▼
n8n ──► Motor do menu (máquina de estados)
   │         │
   │         ├── Adaptador de dados ──► Google Sheets  OU  Postgres
   │         └── Sessões, carrinho e solicitações ──► Postgres
   ▼
Avisos para a pessoa do negócio (WhatsApp do responsável)
```

### Serviços (`infra/docker-compose.yml`)
- **postgres** (imagem `pgvector/pgvector`, versão fixa, já pensando no Plano IA). Databases: `n8n` e `app`.
- **n8n** (versão fixa) usando o Postgres.
- **cloudflared** (perfil `tunnel`, só local): expõe o webhook para a Meta durante os testes.
- **caddy** (perfil `prod`, só VPS): HTTPS automático com o domínio do cliente, na frente do n8n.

---

## 4. Configuração do negócio (o que muda de um cliente para outro)

### 4.1 `.env` (técnico)
```
POSTGRES_USER=atendimento
POSTGRES_PASSWORD=troque-esta-senha
N8N_ENCRYPTION_KEY=gere-uma-chave-longa
N8N_PUBLIC_URL=https://seu-tunel-ou-dominio
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_VERIFY_TOKEN=gere-um-texto-aleatorio
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_APP_SECRET=          # confere a assinatura de cada aviso da Meta
WHATSAPP_API_VERSION=v27.0
MAX_MSGS_POR_NUMERO_DIA=60
DATA_SOURCE=sheets            # sheets | postgres
GOOGLE_SHEET_ID=              # se DATA_SOURCE=sheets
BUSINESS_PROFILE=padaria      # pasta em config/negocios/
TZ=America/Bahia
```

### 4.2 Perfil do negócio (`config/negocios/<nome>/negocio.json`)
Tudo que é "do negócio" fica aqui, e **trocar de cliente = trocar esta pasta + os dados**:
- nome, saudação, emoji (opcional), WhatsApp(s) do(s) responsável(is);
- **modos ligados:** `pedido`, `reserva`, `agendamento` (um ou mais);
- horário de funcionamento por dia da semana, feriados;
- tipos de entrega (retirada, entrega) e taxa por bairro, ou "não entrega";
- textos fixos (boas-vindas, fora do horário, despedida);
- itens do **menu principal** e a ordem;
- **`cardapio_url` (opcional):** link do cardápio online que o negócio **já tem** (site próprio, Anota AI, Goomer, iFood etc.). Se estiver preenchido, o menu ganha a opção *Ver cardápio completo*, que só envia esse link. Não criar gerador de cardápio (fica no roadmap).

Entregar 3 perfis de exemplo, **fictícios**: `padaria` (pedido + encomenda), `restaurante` (pedido + reserva) e `salao` (agendamento).

---

## 5. Dados

### 5.1 Adaptador de dados (requisito central)
Os workflows **nunca** falam direto com o Sheets ou com o Postgres. Eles chamam **sub-workflows de dados** com a mesma entrada e saída, e o adaptador escolhe a fonte por `DATA_SOURCE`:

**Como ficou (18/12/2026):** é um workflow só, `dados`, e quem chama diz a `consulta` (os nomes abaixo, sem o `dados.`).

| Consulta | Faz |
|---|---|
| `dados.listar_categorias` | categorias com itens disponíveis |
| `dados.listar_itens(categoria)` | itens da categoria |
| `dados.buscar_itens(ids)` | um ou mais itens |
| `dados.respostas_frequentes()` | perguntas e respostas fixas |
| `dados.horarios_livres()` | para reserva/agendamento: a agenda e as vagas já pedidas; quem calcula os horários é o motor *(Fase 6)* |
| `dados.salvar_solicitacao(...)` | grava a solicitação |

Assim, para um cliente novo: **se ele usa planilha**, aponta para a planilha dele; **se tem banco**, implementa o mesmo contrato no banco dele; **se não tem nada**, usa o Postgres do projeto e importa os dados dele (script `scripts/importar-catalogo.ps1` lendo CSV/Excel).

### 5.2 Estrutura (igual em Sheets e Postgres)
**Catálogo** (`catalogo`): `id, nome, categoria, preco, unidade, disponivel, descricao, alergenicos_ou_obs, antecedencia_horas, ordem`
**Respostas** (`respostas`): `pergunta_curta, resposta, ordem` (horário, entrega, pagamento, endereço…)
**Agenda** (`agenda`, só para reserva/agendamento): `servico, dia_semana, hora_inicio, hora_fim, intervalo_min, capacidade`
**Solicitações** (`solicitacoes`): `id, criada_em, tipo (pedido/reserva/agendamento), telefone, nome, itens_json, total, entrega_tipo, endereco, data_hora_desejada, status, origem (basico/ia), observacoes`

Status: `aguardando_confirmacao → confirmada → concluida`, ou `recusada` / `cancelada`.

**Como ficou na Fase 3:** a solicitação é sempre gravada no **Postgres**, que é o oficial (dele sai o número do pedido). Com `DATA_SOURCE=sheets`, uma **cópia** vai para a aba `solicitacoes`, que tem uma coluna a mais, `itens`, para o dono ler sem JSON. Se a cópia falhar, o pedido não se perde. Linha da planilha com erro é ignorada com aviso.

- **Feito na Fase 5:** quando a equipe aceita ou recusa, o status muda também na cópia da planilha. As linhas ignoradas aparecem no resumo do dia.

### 5.3 Só no Postgres (sempre)
- `sessoes`: telefone, estado atual do menu, carrinho (JSON), atualizado_em (expira em 30 min sem resposta).
- `mensagens_processadas`: id da mensagem do WhatsApp (a Meta pode reenviar).
- `atendimento_humano`: telefone, ativo, desde, motivo.
- `caixa_simulador`: respostas que chegam depois para quem está no simulador (ex.: "pedido confirmado"). A tela busca e apaga.
- `conversas`: o que cliente, bot e equipe escreveram, por `DIAS_DE_CONVERSA` dias (padrão 30), com a situação da entrega.
- `avisos` e `falhas`: avisos à equipe (saíram ou não) e o que deu errado nos últimos 30 dias.
- `uso`: contagem de mensagens por dia (para o dono ver o movimento e para os limites).

---

## 6. Experiência no WhatsApp

Usar **mensagens interativas** da Cloud API: **botões de resposta** (até 3 por mensagem) e **listas** (até 10 opções por lista). **Conferir os limites atuais na documentação da Meta**, inclusive o tamanho máximo dos títulos. Quando uma categoria tiver mais itens que o limite, paginar ("Ver mais").

Fluxo do modo **pedido**:
1. Qualquer mensagem → boas-vindas + **menu principal** (lista): *Ver cardápio/catálogo · Fazer pedido · Dúvidas · Falar com atendente*. O menu é curto de propósito: as categorias **não** aparecem na primeira tela (decisão do autor, mesmo custando 1 mensagem a mais).
2. Cardápio → lista de **categorias** → lista de **itens** (nome + preço). O cliente também pode escrever vários de uma vez: `10 pão de queijo, 2 baguete` (comparação simples de nomes, sem IA).
3. Item → detalhe **com os botões de quantidade** (1, 2, 3 ou o cliente digita um número).
4. Carrinho na mesma mensagem dos botões *Continuar comprando · Finalizar · Limpar*. Dali o cliente já pode escrever os dados de uma vez: `entrega, Centro, Rua Exemplo 10, amanhã 17h30`.
5. Finalizar → **resumo calculado por código** (itens, total, taxa), com o nome do perfil do WhatsApp e, se o cliente não disse nada, a sugestão de retirada no horário mais cedo (respeitando `antecedencia_horas` e o horário de funcionamento). Se faltar algum dado, **uma** pergunta pede tudo junto.
6. Botões do resumo: *Confirmar · Alterar · Cancelar*, ou *Confirmar retirada · Quero entrega · Alterar* quando a retirada é só uma sugestão.
7. Confirmar → grava a solicitação como `aguardando_confirmacao`, responde "recebemos, já já confirmamos" e **avisa o responsável** com o resumo e botões *Aceitar · Recusar*.
8. O responsável aceita/recusa no próprio WhatsApp → o cliente recebe a resposta e o status muda.

Modo **reserva/agendamento**: serviço (ou "mesa para quantas pessoas") → dia (próximos 7 dias com vaga) → horário livre (pela `agenda`, descontando as solicitações já confirmadas) → nome → resumo → confirmar → mesmo caminho dos passos 7 e 8.
- **Como ficou na Fase 6:** 6 mensagens só com toques, ou 4 escrevendo tudo de uma vez (`4 pessoas, sábado 20h`). O nome vem do perfil do WhatsApp; o bot só pergunta se ele não vier. As solicitações **esperando resposta também seguram a vaga**, não só as confirmadas. A vaga é conferida de novo no "Enviar".
- **Limites conhecidos:** cada horário conta só as próprias vagas (uma reserva das 20h não ocupa as 20h30) e serviços diferentes não dividem vagas. *(Corrigido em 22/12/2026: a vaga é conferida dentro do banco, um cliente de cada vez, e de novo no Aceitar.)*
- **Corrigido na Fase 6:** a página de resultado da equipe ficava em branco quando a linha da solicitação não existia mais na planilha.

Outros:
- **Ver cardápio completo** (só se `cardapio_url` existir): envia o link com uma frase curta. Para catálogos grandes, o perfil pode desligar o pedido dentro do chat e deixar só o link + dúvidas + atendente.
- **Dúvidas:** todas as `respostas` da planilha numa mensagem só; se não couberem, lista para escolher.
- **Falar com atendente:** liga o modo humano e avisa a equipe; o bot para de responder aquele número até a equipe tocar em **Devolver ao bot** (link do aviso ou painel), o cliente escrever *menu* ou passar `HORAS_ATENDENTE` (padrão 12). *(Fase 5: o `#bot <telefone>` pelo WhatsApp virou esse link, porque os avisos saem por e-mail.)*
  - **Como ficou em 22/12/2026 (padrão do mercado: mesmo número, com histórico, bot em pausa):** o aviso traz as últimas mensagens e um link que abre a conversa. A equipe responde por ali e a mensagem sai pelo número da empresa, até 24 horas depois da última mensagem do cliente. Enquanto isso o bot não responde nem a foto nem a áudio. Chegar ao limite do dia (`MAX_MSGS_POR_NUMERO_DIA`) também chama uma pessoa.
- **Texto livre** que o menu não entende: "Não entendi 😅" + menu principal. *(No Plano IA, é aqui que a IA entra.)*
- **Fora do horário:** avisa o horário e permite só encomendas/agendamentos futuros.
- Palavras-chave sempre ativas: `menu`, `cancelar`, `atendente`.

---

## 7. Workflows do n8n

**Simplificado em 18/12/2026, a pedido do autor:** eram 16 e viraram **6**, para dar para explicar a alguém. Nenhuma função saiu. Os nomes citados abaixo são os do plano original:

| Workflow | Juntou |
|---|---|
| `whatsapp-entrada` | `whatsapp-entrada` + `whatsapp-responder` |
| `simulador` | (igual) |
| `atender-mensagem` | `atender-mensagem` + `motor-menu` |
| `dados` | os 6 `dados.*` |
| `enviar` | `enviar-ao-cliente` + `avisar-equipe` + `avisar-pedido` |
| `equipe` | `responsavel` + `resumo-diario` |

Roteiro de leitura: [docs/COMO-FUNCIONA.md](../COMO-FUNCIONA.md).

1. **`whatsapp-entrada`:** webhook da Meta (com verificação), ignora status, deduplica, checa modo humano, chama o **motor do menu** e envia a resposta.
   - **Como ficou na Fase 4:** são dois. O `whatsapp-entrada` recebe e confere a **assinatura** da Meta (`WHATSAPP_APP_SECRET`); o `whatsapp-responder` cuida de cada mensagem. Cliente com nome de usuário pode vir **sem telefone**: aí o código de usuário da Meta faz o papel do telefone. Se algo falhar, o cliente recebe um "tente de novo".
   - **Fila por cliente (Fase 8):** mensagens quase juntas do mesmo cliente são atendidas uma de cada vez, pela tabela `fila_atendimento`. Se uma falhar no caminho, a próxima espera no máximo 30 segundos.
   - **Sem perder mensagem (22/12/2026):** a mensagem é guardada antes do 200; se não der para guardar, responde 500 e a Meta repete. A que parar no meio é retomada a cada 2 minutos, até 3 vezes. O status `failed` da Meta vira aviso à equipe.
2. **`motor-menu`** (sub-workflow): recebe `{telefone, mensagem, sessao}` e devolve `{respostas[], nova_sessao}`. É uma **máquina de estados** com a lógica em nós *Code* cujo código fica em `n8n/code/` **com testes**. É chamado pelos dois canais abaixo.
3. **`simulador`:** `POST /webhook/simular` com `{telefone, texto | id_do_botao}` → mesma lógica, devolve JSON. É assim que quase tudo é testado, sem WhatsApp.
4. **`responsavel`:** trata as respostas do responsável (Aceitar/Recusar, `#bot`).
   - **Como ficou na Fase 5:** página `/webhook/responsavel`, aberta por um **link assinado** que vem no aviso (vale 7 dias). Abrir não decide nada (leitores de e-mail abrem links sozinhos); só o botão decide, e só uma vez. Decidir avisa o cliente pelo canal de onde ele veio (`enviar-ao-cliente`) e atualiza a planilha. Se o WhatsApp falhar (ex.: fora da janela de 24 h), a página pede para a equipe falar com o cliente direto. Há também um **painel** (`/webhook/painel`, só no computador) com tudo que espera resposta.
   - Os avisos saem por `avisar-pedido` → `avisar-equipe`, que escolhe o canal. Saem **sem esperar**: e-mail lento não atrasa o cliente.
5. **`resumo-diario`:** agendado; manda ao responsável as solicitações do dia, o total e as pendentes.
   - **Como ficou na Fase 5:** sai na hora `RESUMO_HORA` (padrão 20h) com pedidos do dia, pendentes, mensagens do mês, custo estimado, alertas (80% da franquia, orçamento) e linhas ignoradas da planilha. `/webhook/resumo-agora` manda na hora (só no computador).
6. **Sub-workflows de dados** (seção 5.1).
7. **Falhas (22/12/2026):** todos os workflows apontam para o `equipe` como *error workflow*. Todo aviso é anotado em `avisos` antes de sair e tentado de novo se o canal falhar.

---

## 8. Custos e limites (o que dizer ao cliente)

- **IA:** nenhum custo, não usa IA.
- **WhatsApp (Meta):** cobra por mensagem enviada pela empresa, com uma cota mensal gratuita de mensagens de atendimento; mensagens de modelo (promoções, avisos fora da janela de 24 h) são cobradas. **Consultar a tabela oficial em BRL** antes de passar preço. O resumo diário e os avisos ao responsável também contam.
- **Servidor:** um VPS pequeno do cliente (ver seção 10).
- **Proteções:** no máximo `MAX_MSGS_POR_NUMERO_DIA` (padrão 60) respostas por número por dia; depois, só "um atendente vai continuar".

### 8.1 Economia de mensagens (custo Meta)

**Contexto de custo** (conferido em 16/12/2026 na [página de preços da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing); conferir de novo antes de passar preço):
- Mensagens do cliente para a empresa são grátis.
- Cada mensagem **entregue** pela empresa conta. Mensagens de serviço (resposta dentro da janela de 24 h): **1.000 grátis por mês por número**, sem acumular; depois, cobradas por mensagem (Brasil: ~R$ 0,035, valor visto em fontes de terceiros; confirmar na tabela oficial em BRL). Vale desde 01/10/2026.
- Fora da janela de 24 h, só dá para enviar **template** aprovado (cobrado à parte). Desde 01/10/2026, template de utilidade dentro da janela também deixou de ser grátis.
- **Sem forma de pagamento cadastrada na conta, a Meta para de entregar** as mensagens quando a cota grátis acaba.
- A Meta já publicou uma tabela nova que vale a partir de 01/01/2027.

**Regras:**

| | Regra | Fase |
|---|---|---|
| a | **Uma mensagem por turno do bot.** Nunca enviar várias seguidas quando uma resolve. O texto vai no corpo da mensagem interativa (botões/lista), não separado. | 1 e 2 (feito) |
| b | **Fluxo enxuto**, juntando etapas: o item já vem com os botões de quantidade; carrinho e *Continuar / Finalizar / Limpar* na mesma mensagem; nome + retirada/entrega na mesma pergunta quando der; erro de digitação corrigido na mesma mensagem que repete a pergunta. | 1 e 2 (feito) |
| c | **Nada de enchimento** ("um momento...", "processando...", "ok!"). | todas |
| d | Se o perfil tiver `cardapio_url`, *Ver cardápio* manda o link (1 mensagem) em vez de navegar por listas. *(Como ficou: é a ação `cardapio_completo` do menu; o autor escolhe entre ela e `ver_cardapio`.)* | **7** |
| e | **Meta:** pedido completo, do início à confirmação, em **no máximo 6 mensagens do bot**. Dúvida simples: 1 ou 2. | 1 e 2 (feito) |
| f | **Avisos ao responsável:** ele provavelmente está fora da janela de 24 h, o que exigiria template pago. Config `AVISOS_CANAL` = `whatsapp_template` \| `email` \| `telegram` (padrão `email`, grátis), também para o resumo diário. Se for WhatsApp, usar template de utilidade aprovado e documentar como criar na Meta. | **5** (responsável) |
| g | **Contador de custo:** registrar no Postgres cada mensagem enviada (número, data, categoria `servico`/`template`) e calcular o uso do mês por número do negócio. | **5** (resumo diário) |
| h | **Só API oficial** (WhatsApp Cloud API). Nada de conectores não oficiais. | todas |

**Medido na Fase 2 (mensagens do bot, da saudação à confirmação):** 2 itens com entrega, escrevendo os dados: 6 · dúvida simples: 2. **Passam da meta:** 1 item com retirada, só com toques: 7 (aceito pelo autor em troca do menu curto) · entrega escrita só no resumo: 8 · entrega pedida pelo botão: 9 · cada item a mais escolhido por toques: +4 (por isso o bot ensina a escrever vários de uma vez).

**Detalhes da regra g:**
- Configs: `META_FRANQUIA_GRATIS=1000`, `META_PRECO_MSG_SERVICO=0.035`, `META_PRECO_TEMPLATE=0.035`, `META_ORCAMENTO_MENSAL` (opcional).
- O resumo diário mostra as mensagens enviadas no mês, quanto falta da franquia grátis e o custo estimado.
- Alerta ao responsável ao chegar em 80% da franquia e ao passar do orçamento.

**Reforço do autor (16/12/2026):** o bot só **solicita**. Uma pessoa precisa ser avisada para conferir se o item ainda existe (a planilha pode estar desatualizada) e só então confirmar. Os textos já dizem isso ao cliente.

**Decidido na Fase 5 (17/12/2026), com o autor:**
- **Canal padrão: e-mail** (`AVISOS_CANAL=email`, por SMTP; vale Gmail com senha de app). Telegram fica de fora: pouca gente usa por aqui.
- **Porta para outro canal:** `AVISOS_CANAL=webhook` manda `{ "text": ... }` para `AVISOS_WEBHOOK_URL`, formato aceito pelo Slack, Google Chat e Mattermost. Cada cliente escolhe onde quer receber; um canal novo é só um ramo novo no `avisar-equipe`.
- **Como a equipe responde:** o aviso traz um link assinado para uma página com *Aceitar · Recusar* e um recado opcional para o cliente.
- **O projeto é a fechadura, o cliente traz a chave:** nada da Meta foi criado com o número do autor. O WhatsApp foi testado com uma **Meta simulada** (mesmos formatos e erros da documentação), não com a Meta real. Cada cliente liga a conta comercial dele (`conectar-whatsapp.ps1`).
- `META_PRECO_TEMPLATE` fica para quando houver aviso por template (não há nesta versão).

---

## 9. Testes

1. Testes do código do motor (`n8n/code/*.test.js`): transições de estado, cálculo do total e da taxa, antecedência, horários livres, paginação de listas. Os roteiros **contam as mensagens do bot** e mostram a média por conversa; o "pedido completo" falha se passar de 6 (seção 8.1).
2. **Roteiros de conversa** em `tests/roteiros/*.json` (pelo menos 15, cobrindo os 3 perfis) e o script `scripts/testar-roteiros.ps1`, que os roda pelo **simulador** e mostra um placar, com a média de mensagens do bot por conversa. Exemplos: pedido completo; carrinho com 3 itens e alteração; encomenda sem antecedência suficiente; reserva em horário lotado; atendente; mensagem repetida; sessão expirada; fora do horário.
3. **Teste de adaptador:** os mesmos roteiros passam com `DATA_SOURCE=sheets` e com `DATA_SOURCE=postgres`.
4. **Regras do banco (22/12/2026):** `infra/postgres/testes.sql` testa pedido repetido, última vaga, avisos e conversas. `scripts/testar.ps1` roda tudo, num banco separado.

---

## 10. Entrega para um cliente real (VPS do cliente)

**O n8n roda numa instância do próprio cliente**, com as contas dele (WhatsApp Business, Google, servidor). O autor cria, configura e mantém os workflows. É o formato mais seguro em relação à licença do n8n (o cliente não usa a interface do n8n; ele recebe o atendimento funcionando).

Documentar em `docs/IMPLANTACAO.md`:
1. Contratar um VPS Linux pequeno **em nome do cliente**; instalar Docker.
2. Domínio ou subdomínio apontando para o VPS; subir com `scripts/vps.sh` (Caddy + HTTPS, em `infra/docker-compose.vps.yml`).
3. Criar o perfil do negócio (`config/negocios/<cliente>/`) e conectar os dados: a planilha dele, o banco dele, ou importar para o Postgres.
4. WhatsApp: conta comercial do cliente no Meta Business, número verificado, app na Meta, webhook apontando para o domínio.
5. Rodar os roteiros de teste com o perfil do cliente antes de ligar.
6. Backup diário do Postgres e checklist de manutenção.

---

## 11. Fases

| Fase | Entrega | Como o autor testa |
|---|---|---|
| **0. Base** | docker-compose, `.env.example`, scripts, perfil `padaria`, planilha e CSVs de exemplo | subir o Docker e abrir o n8n em 127.0.0.1:5680 |
| **1. Motor + simulador** | máquina de estados: menu principal, categorias, itens (dados no Postgres) | navegar pelo simulador |
| **2. Carrinho e pedido** | carrinho, resumo, confirmação, solicitação gravada | fazer um pedido pelo simulador e ver a solicitação |
| **3. Adaptador Google Sheets** | `DATA_SOURCE=sheets` com a planilha modelo | trocar a fonte e repetir o pedido |
| **4. WhatsApp real** | túnel + Cloud API (número de teste da Meta) + botões e listas | usar pelo celular |
| **5. Responsável** | avisos com Aceitar/Recusar pelo `AVISOS_CANAL` (8.1 f), modo atendente, `#bot`, resumo diário com contador de custo (8.1 g) | aceitar um pedido pelo simulador e pelo link do e-mail *(feito: e-mail e Meta simulados)* |
| **6. Reserva/agendamento** | perfil `restaurante` (reserva) e `salao` (agendamento) | reservar uma mesa *(feito)* |
| **7. Blocos** | `modos` liga e desliga cada bloco de verdade + `docs/PERSONALIZAR.md` *(trocada em 18/12/2026, decisão do autor: sem perfil de cosméticos e sem gerador de perfil; canais extras e pagamento dependem de cada cliente)* | ligar e desligar blocos no simulador *(feito)* |
| **8. Implantação** *(feito)* | `docker-compose.vps.yml` (Caddy + backup diário), `scripts/vps.sh`, `apagar-cliente`, fila por cliente e `docs/IMPLANTACAO.md` | revisão do passo a passo |
| **9. Portfólio** | README (inglês e português) com o comparativo dos planos, diagrama, licença MIT, nada pessoal | revisão final |

---

## 12. Privacidade (LGPD)

- Dados de exemplo **fictícios**; nenhum telefone ou nome real em arquivos, prints ou GIFs.
- Guardar só o necessário; script `scripts/apagar-cliente.ps1 <telefone>` apaga sessões e dados pessoais das solicitações daquele número, **inclusive na aba `solicitacoes` da planilha**.
- Conversas apagadas sozinhas depois de `DIAS_DE_CONVERSA` dias (padrão 30).
- Mensagem de boas-vindas com um aviso curto de privacidade (texto no perfil do negócio).

## Roadmap (fora do escopo agora)

- Gerador de cardápio online a partir da planilha (página que monta o carrinho e abre o WhatsApp com o pedido escrito), para clientes que não têm cardápio por link.

## 13. Pronto quando

- Os 3 perfis de exemplo funcionam **só trocando** `BUSINESS_PROFILE` e os dados.
- Sheets e Postgres passam nos mesmos roteiros.
- Conversa real no WhatsApp funciona pelo túnel.
- Nenhum token de IA é usado; nenhum segredo ou dado pessoal no repositório.
