# Atendimento no WhatsApp: Plano Básico

Bot de atendimento por menus para pequenos negócios, feito com n8n e Postgres. **Não usa IA.** Para atender outro negócio, trocam-se a configuração e os dados, não os workflows.

> Em construção: **Fases 0 (Base), 1 (Motor + simulador), 2 (Carrinho e pedido), 3 (Google Sheets), 4 (WhatsApp), 5 (Avisos à equipe), 6 (Reserva e agendamento), 7 (Blocos que ligam e desligam) e 8 (Servidor)** prontas. O plano completo está em [docs/specs](docs/specs/SPEC-1-plano-basico.md).

## Como ligar (Windows)

Precisa do Docker Desktop aberto. No PowerShell, dentro da pasta do projeto:

```powershell
.\scripts\criar-env.ps1          # só na primeira vez: cria o .env com senhas aleatórias
.\scripts\subir.ps1              # liga tudo e cria as tabelas
.\scripts\importar-catalogo.ps1  # coloca os dados de exemplo no banco
```

Abra <http://localhost:5680>. Na primeira vez o n8n pede para criar uma conta de dono: ela existe só neste computador. Depois, leve os workflows para lá:

```powershell
.\scripts\n8n-import.ps1
```

Para instalar no servidor (VPS) de um cliente, veja [docs/IMPLANTACAO.md](docs/IMPLANTACAO.md). O projeto é o mesmo; muda só a configuração.

## Como testar o atendimento

Abra <http://localhost:5680/webhook/simulador> no Chrome ou no Edge: é uma tela de chat que faz o papel do WhatsApp. Ela conta as mensagens do bot e, ao confirmar um pedido, mostra o número da solicitação gravada.

**O lado da equipe:** abra <http://localhost:5680/webhook/painel>. Ele lista os pedidos esperando resposta e os clientes que pediram uma pessoa. Clique num pedido, toque em **Aceitar** ou **Recusar**, e a resposta aparece na tela do simulador em alguns segundos.

Para ver os pedidos no banco:

```powershell
docker exec atendimento-whatsapp-postgres-1 psql -U atendimento -d app -c "select id, nome, total, data_hora_desejada, status from solicitacoes order by id desc"
```

Para testar o código do motor (precisa do Node.js): `node --test --test-reporter=spec n8n/code/*.test.js`. No fim sai um placar com as mensagens do bot em cada roteiro.

Para desligar, sem perder dados: `.\scripts\parar.ps1`

## Trocar de negócio

Para ligar e desligar blocos e montar o bot de um cliente novo, veja [docs/PERSONALIZAR.md](docs/PERSONALIZAR.md).

Há três exemplos prontos, todos fictícios. Os workflows são os mesmos; só mudam a configuração e os dados:

| Perfil | O que o cliente faz |
|---|---|
| `padaria` | Pedido e encomenda |
| `restaurante` | Reserva de mesa e pedido para viagem |
| `salao` | Agendamento de serviço |

```powershell
.\scripts\trocar-fonte.ps1 postgres
.\scripts\trocar-perfil.ps1 restaurante -ComExemplo
```

O `-ComExemplo` **substitui** o catálogo, as respostas e a agenda que estão no banco pelos do exemplo. Para voltar, use `padaria` no lugar de `restaurante`. Se você usava a planilha, rode também `.\scripts\trocar-fonte.ps1 sheets`.

## Como foi testado

Tudo foi testado localmente, no Docker, sem usar nenhuma conta comercial:

- **Testes automáticos do motor** (`node --test n8n/code/*.test.js`): transições do menu, cálculo do total e da taxa, horários, links assinados e roteiros de conversa que contam as mensagens do bot.
- **Testes de ponta a ponta** com o n8n de verdade e serviços simulados que seguem os formatos da documentação oficial: a WhatsApp Cloud API (mensagens, botões, listas, assinatura e erros), um servidor de e-mail (SMTP) e um webhook no formato do Slack.
- **Versão do servidor**: HTTPS (com certificado local), bloqueio do que não é público, backup, restauração e atualização, tudo em Docker no PC. Ainda não foi instalada em um VPS de verdade.
- **Google Sheets**: catálogo, dúvidas e pedidos testados com uma planilha real; a agenda, com uma API do Google simulada.

Cada cliente conecta a própria conta do WhatsApp, o próprio e-mail e a própria planilha pelo `.env`.

## Como uma mensagem anda pelos workflows

São 6 workflows. O passo a passo para estudar está em [docs/COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md).

```
whatsapp-entrada ─┐                       ┌─► dados  ──► Postgres OU planilha
                  ├─► atender-mensagem ───┤
simulador ────────┘                       └─► enviar ──► e-mail OU webhook (Slack...)
                                                 │
                        a equipe clica no link   ▼
                                              equipe ──► enviar ──► WhatsApp OU simulador
```

- **`whatsapp-entrada`** confere a assinatura da Meta, ignora mensagens repetidas e respeita o limite do dia.
- **`simulador`** é uma tela de chat para testar sem WhatsApp. Só abre neste computador.
- **`atender-mensagem`** decide o que o cliente quer, busca só os dados necessários e monta a resposta.
- **`dados`** é o único que sabe de onde vem o catálogo (`DATA_SOURCE`). Também grava os pedidos.
- **`enviar`** manda a resposta ao cliente e os avisos à equipe.
- **`equipe`** é a página de Aceitar/Recusar, o painel e o resumo do dia com o custo do WhatsApp.

A lógica fica em `n8n/code/`: `motor.js` tem as telas, `leitura.js` entende o que o cliente escreve (regras fixas, sem IA) e `calculos.js` faz as contas, `planilha.js` lê a planilha, `whatsapp.js` traduz de e para o formato da Meta e `avisos.js` monta os avisos, as páginas da equipe e o resumo. O `n8n-import.ps1` copia tudo para dentro dos nós. **Edite o arquivo, não o nó.**

## Usar uma planilha do Google no lugar do banco

É de graça, não pede cartão e só se faz uma vez por cliente. O bot entra na planilha com uma **conta de serviço**: um "usuário robô" que só enxerga o que você compartilhar com ele.

**1. A planilha**

1. No [Google Drive](https://drive.google.com), envie o arquivo `dados/exemplos/padaria/planilha-modelo.xlsx` e abra.
2. Use **Arquivo > Salvar como Planilhas Google**. O bot não lê o arquivo do Excel, só essa cópia nova.

**2. O robô**

1. Abra o [Google Cloud](https://console.cloud.google.com/projectcreate) e crie um projeto com qualquer nome.
2. Ative as duas APIs nesse projeto: [Google Sheets](https://console.cloud.google.com/apis/library/sheets.googleapis.com) e [Google Drive](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. Em [Contas de serviço](https://console.cloud.google.com/iam-admin/serviceaccounts), crie uma conta com qualquer nome. Não precisa dar nenhum papel.
4. Clique na conta criada e vá em **Chaves > Adicionar chave > Criar nova chave > JSON**. Um arquivo é baixado. **Ele é uma senha:** não mande para ninguém nem salve na pasta do projeto.
5. Copie o e-mail da conta (termina em `iam.gserviceaccount.com`) e compartilhe a planilha com ele, como **Editor**.

**3. Ligar**

```powershell
.\scripts\conectar-planilha.ps1 -Chave "C:\caminho\da\chave.json" -Planilha "link da planilha"
```

Ele confere tudo antes. Se faltar algo, diz o que é e não muda nada. Para alternar depois: `.\scripts\trocar-fonte.ps1 postgres` ou `sheets`.

**Como funciona no dia a dia**

- Mudou o preço ou marcou `não` em `disponivel`? Já vale na próxima mensagem do cliente.
- Linha com erro (preço "a combinar", por exemplo) fica de fora e as outras continuam. Para ver os avisos, rode o `conectar-planilha.ps1` de novo ou abra a execução no n8n, no nó "Organizar".
- Não mude os nomes das abas nem das colunas.
- O pedido é gravado no banco, que é o oficial, e **copiado** para a aba `solicitacoes`. Mudar o status na planilha não muda no banco. Essa aba tem dados de clientes: compartilhe só com quem precisa.
- Se o Google estiver fora do ar, o bot não consegue mostrar o cardápio.
- O Google aceita [60 leituras por minuto](https://developers.google.com/workspace/sheets/api/limits) e cada mensagem que consulta o catálogo usa 2: dá para umas 30 dessas mensagens por minuto. Com mais movimento que isso, use o banco.

## Ligar no WhatsApp de verdade

Usa só a API oficial da Meta, com o **número de teste** que ela empresta. Seu número não vira bot.

**1. Criar o app**

1. Entre em [developers.facebook.com/apps](https://developers.facebook.com/apps) com a sua conta do Facebook e clique em **Criar app**.
2. Escolha o caso de uso de **conectar com clientes pelo WhatsApp** e um portfólio empresarial (ele deixa criar um).
3. No app, abra o WhatsApp e vá em **Configuração da API** (API Setup).

**2. Juntar os 4 dados**

| Dado | Onde fica |
|---|---|
| Identificação do número de telefone | Configuração da API |
| Identificação da conta do WhatsApp Business | Configuração da API |
| Token de acesso (**segredo**) | Configuração da API > Gerar token |
| Chave secreta do app (**segredo**) | Configurações do app > Básico |

Ainda em Configuração da API, no campo **Para**, cadastre o seu celular. O número de teste só conversa com os celulares cadastrados ali.

**3. Ligar**

```powershell
.\scripts\conectar-whatsapp.ps1
```

Ele pergunta os 4 dados, confere tudo com a Meta, abre o túnel e registra o endereço sozinho. Não precisa mexer na tela de webhook. Depois, mande "oi" do seu celular para o número de teste.

**No dia a dia**

- **Ligou o PC de novo?** Rode `.\scripts\abrir-whatsapp.ps1`. O endereço do túnel muda a cada vez, e o script avisa a Meta. Para fechar: `-Fechar`.
- **O bot parou de responder?** O token de teste vence rápido. Gere outro e rode o `conectar-whatsapp.ps1` de novo. O token que não vence usa um [usuário do sistema](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started).
- **O seu "oi" chega, mas a resposta não?** Veja o erro no n8n, no nó "Enviar pelo WhatsApp" do `enviar`. Se for `131030`, a Meta conhece o seu número sem o nono dígito: cadastre essa versão também no campo **Para**.
- **Nada chega?** Confira se o app está no modo **Ao vivo** (Live). A Meta avisa que alguns avisos não saem no modo de desenvolvimento.

**Segurança**

- O túnel passa por um "porteiro" que só libera `/webhook/whatsapp` e a página de Aceitar/Recusar (que só abre com link assinado). O editor do n8n, o painel e o simulador nunca aparecem na internet.
- O projeto é a fechadura, e cada cliente traz a chave: a conta comercial dele.
- Mensagem sem a assinatura da Meta é recusada.
- Cada cliente recebe no máximo `MAX_MSGS_POR_NUMERO_DIA` respostas por dia (padrão 60).

## Avisos para a equipe

O bot só **anota o pedido**. Uma pessoa confere se tem tudo e confirma. Para isso, a equipe recebe um aviso a cada pedido novo e a cada cliente que pede uma pessoa, além de um resumo no fim do dia.

**Por e-mail (padrão)**

1. Em `config/negocios/<nome>/negocio.json`, ponha quem recebe em `"avisos": { "emails": ["..."] }`.
2. No `.env`, preencha `SMTP_HOST`, `SMTP_PORTA`, `SMTP_USUARIO`, `SMTP_SENHA` e `SMTP_REMETENTE`. No Gmail: `smtp.gmail.com`, porta `587`, e uma **senha de app** (Conta Google › Segurança › Senhas de app), nunca a senha normal.
3. Rode `.\scripts\n8n-import.ps1`.

Sem SMTP preenchido, nada quebra: os avisos ficam só no painel.

**No Slack (ou Google Chat, Mattermost)**

Crie um *incoming webhook* no Slack do cliente e, no `.env`, ponha `AVISOS_CANAL=webhook` e o endereço em `AVISOS_WEBHOOK_URL`. Depois rode `.\scripts\subir.ps1`.

**O link de Aceitar/Recusar**

- Vem assinado (`AVISOS_SEGREDO`, criado sozinho) e vale 7 dias. Mexeu no link, ele para de funcionar.
- Abrir o link não decide nada. Só o botão decide, e só uma vez.
- Para abrir o link fora deste computador (no celular, por exemplo), o n8n precisa estar na internet: com o túnel aberto (`abrir-whatsapp.ps1`), ponha o endereço dele em `N8N_PUBLIC_URL`. O porteiro só deixa passar `/webhook/whatsapp` e `/webhook/responsavel`.
- Se o WhatsApp não conseguir avisar o cliente (passou de 24 h desde a última mensagem dele), a página mostra o telefone para a equipe falar direto.

**Resumo do dia e custo:** sai às `RESUMO_HORA` horas (padrão 20). Traz os pedidos, os pendentes, as mensagens do WhatsApp no mês e o **custo estimado** (`META_FRANQUIA_GRATIS`, `META_PRECO_MSG_SERVICO`), com alerta em 80% da franquia e acima de `META_ORCAMENTO_MENSAL`. Para receber agora: <http://localhost:5680/webhook/resumo-agora>.

## Economia de mensagens

A Meta cobra por mensagem **entregue** pela empresa, depois de 1.000 grátis por mês por número. Por isso:

- Cada turno do bot é **uma** mensagem, com texto e botões juntos. Os testes falham se sair mais de uma.
- O cliente pode escrever tudo de uma vez: `10 pão de queijo, 2 baguete` e depois `entrega, Centro, Rua Exemplo 10, amanhã 17h30`.
- O pedido completo tem limite de 6 mensagens nos roteiros. Se uma mudança no código passar disso, o teste falha.

As regras completas estão na seção 8.1 do [SPEC 1](docs/specs/SPEC-1-plano-basico.md).

## Regras do pedido

- O carrinho guarda só o item e a quantidade. Preço, taxa e total são calculados na hora com o catálogo atual. Se algo mudar antes do "Confirmar", o cliente vê o resumo de novo.
- O horário respeita a maior `antecedencia_horas` do carrinho, o funcionamento e os feriados. Sem encomenda, vale `entrega.preparo_minutos`.
- O pedido nasce como `aguardando_confirmacao`: quem confirma é uma pessoa.
- Mensagens quase juntas do mesmo cliente são atendidas uma de cada vez, então nada some do carrinho.
- 30 minutos sem mensagem e a sessão expira, com o carrinho junto.

## Regras da reserva e do agendamento

- Os horários saem da `agenda`: cada linha é uma faixa de um serviço num dia da semana. `Mesa, 5, 19:00, 23:30, 30, 40` quer dizer: sexta, das 19h às 23h30, de 30 em 30 minutos, 40 vagas em cada horário. O último horário termina junto com a faixa (aqui, começa às 23h).
- `capacidade` conta **lugares** na reserva de mesa e **atendimentos ao mesmo tempo** no agendamento.
- Cada horário conta as próprias vagas: uma reserva das 20h não ocupa as 20h30. Se a mesa fica presa por 2 horas, use `intervalo_min` de 120 ou uma capacidade menor.
- Serviços diferentes não dividem vagas. Se a mesma pessoa faz escova e manicure, a equipe precisa conferir antes de aceitar.
- Pedido esperando resposta já segura a vaga. Se a equipe recusar, ela volta.
- Se a vaga acabar entre o resumo e o "Enviar", o cliente é avisado e escolhe outra.
- Assim como no pedido, quem confirma é uma pessoa.

## O que é cada peça

| Peça | Para que serve |
|---|---|
| **Docker** | Roda o n8n e o banco em "caixas" isoladas, iguais no seu PC e no servidor |
| **n8n** | Onde ficam os workflows (as automações) |
| **Postgres** | O banco. `n8n` guarda as coisas internas do n8n; `app` guarda catálogo, sessões e pedidos |

| Pasta | Conteúdo |
|---|---|
| `config/negocios/<nome>/` | O que é do negócio: nome, horários, taxas, textos |
| `dados/exemplos/<nome>/` | Catálogo, respostas e agenda em CSV, e a planilha modelo |
| `infra/` | Docker e tabelas do banco |
| `n8n/workflows/` | Workflows salvos para o Git |
| `n8n/code/` | O código do motor, os testes e a tela do simulador |
| `scripts/` | Comandos do dia a dia |

## Scripts

| Script | Faz |
|---|---|
| `criar-env.ps1` | Cria o `.env`; não mexe se ele já existir |
| `subir.ps1` / `parar.ps1` | Liga / desliga |
| `importar-catalogo.ps1 [-Pasta ... ou -Excel ...]` | Troca catálogo, respostas e agenda do banco pelos CSVs da pasta ou pelas abas do Excel |
| `conectar-planilha.ps1 -Chave ... -Planilha ...` | Confere e liga o bot a uma planilha do Google |
| `trocar-fonte.ps1 postgres` ou `sheets` | Escolhe de onde vem o catálogo |
| `trocar-perfil.ps1 <nome> [-ComExemplo]` | Troca o negócio que o bot atende |
| `conectar-whatsapp.ps1` | Pergunta os dados da Meta, confere e liga o WhatsApp |
| `abrir-whatsapp.ps1 [-Fechar]` | Abre (ou fecha) o túnel e avisa o endereço à Meta |
| `n8n-import.ps1` | Leva `n8n/workflows/*.json` para o n8n e publica (**substitui** os de mesmo id) |
| `n8n-export.ps1` | Salva os workflows do n8n em `n8n/workflows/` |
| `apagar-cliente.ps1 <telefone>` | Apaga os dados pessoais de um cliente (LGPD). Não tem volta |
| `vps.sh` | Todos os comandos do servidor Linux. Veja [docs/IMPLANTACAO.md](docs/IMPLANTACAO.md) |

## Dados do negócio

- Os CSVs aceitam vírgula ou ponto e vírgula, e preço como `8.50` ou `8,50`. No Excel, salve como **CSV UTF-8**.
- `disponivel` é `sim` ou `não`. `antecedencia_horas` é o prazo mínimo da encomenda.
- `ordem` vale para o catálogo inteiro: a categoria que aparece primeiro é a que tem o menor número.
- No `negocio.json`, `menu_principal` aceita as ações `ver_cardapio`, `cardapio_completo` (só aparece com `cardapio_url` preenchido), `fazer_pedido`, `reservar`, `agendar`, `duvidas` e `atendente`. O título é livre, com até 24 letras.
- `modos` é o interruptor de cada bloco: `pedido`, `reserva`, `agendamento`. Desligado, o bloco some do menu e o bot não aceita mais os botões e textos dele.
- `reserva` aceita `servico` (o nome usado na agenda, padrão `Mesa`), `max_pessoas` e `antecedencia_minutos`. `agendamento` aceita `antecedencia_minutos`.
- Na `agenda`, `dia_semana` vai de 0 (domingo) a 6 (sábado). Na planilha do Google também vale o nome do dia.
- No `negocio.json`, dia fechado é uma lista vazia: `[]`.
- `avisos.emails` é a lista de e-mails da equipe que recebe os avisos.
- Perfis e dados de clientes reais são ignorados pelo Git de propósito.

## Se der problema

- **"Failed to fetch" no simulador**: abra no Chrome ou no Edge; navegadores embutidos em outros programas podem bloquear a página.
- **"password authentication failed"**: o `.env` foi recriado, mas o banco antigo ainda usa a senha anterior. Volte o `.env` original.
- **Porta em uso**: o projeto usa 5680 (n8n) e 5434 (Postgres).
