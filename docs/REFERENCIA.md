# Referência

Regras, comandos e detalhes técnicos, para consultar quando precisar.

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
| `testar.ps1` | Roda os testes, num banco separado |
| `vps.sh` | Todos os comandos do servidor Linux. Veja [docs/IMPLANTACAO.md](IMPLANTACAO.md) |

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
- Se a vaga acabar entre o resumo e o "Enviar", mesmo no mesmo segundo, o cliente é avisado e escolhe outra. Ao aceitar, a vaga é conferida de novo.
- Assim como no pedido, quem confirma é uma pessoa.

## Economia de mensagens

A Meta cobra por mensagem **entregue** pela empresa, depois de 1.000 grátis por mês por número. Por isso:

- Cada turno do bot é **uma** mensagem, com texto e botões juntos. Os testes falham se sair mais de uma.
- O cliente pode escrever tudo de uma vez: `10 pão de queijo, 2 baguete` e depois `entrega, Centro, Rua Exemplo 10, amanhã 17h30`.
- O pedido completo tem limite de 6 mensagens nos roteiros. Se uma mudança no código passar disso, o teste falha.

As regras completas estão na seção 8.1 do [SPEC 1](specs/SPEC-1-plano-basico.md).

## Dados do negócio

- Os CSVs aceitam vírgula ou ponto e vírgula, e preço como `8.50` ou `8,50`. No Excel, salve como **CSV UTF-8**.
- `disponivel` é `sim` ou `não`. `antecedencia_horas` é o prazo mínimo da encomenda.
- `ordem` vale para o catálogo inteiro: a categoria que aparece primeiro é a que tem o menor número.
- No `negocio.json`, `menu_principal` aceita as ações `ver_cardapio`, `cardapio_completo` (só aparece com `cardapio_url` preenchido), `fazer_pedido`, `reservar`, `agendar`, `duvidas` e `atendente`. O título é livre, com até 24 letras.
- `modos` é o interruptor de cada bloco: `pedido`, `reserva`, `agendamento`. Desligado, o bloco some do menu e o bot não aceita mais os botões e textos dele.
- `reserva` aceita `servico` (o nome usado na agenda, padrão `Mesa`), `max_pessoas` e `antecedencia_minutos`. `agendamento` aceita `antecedencia_minutos`.
- Na `agenda`, `dia_semana` vai de 0 (domingo) a 6 (sábado). Na planilha do Google também vale o nome do dia.
- No `negocio.json`, dia fechado é uma lista vazia: `[]`.
- `avisos.emails` é a lista de e-mails da equipe que recebe os avisos. `avisos.emails_de_falha` (opcional) recebe só as falhas do bot.
- Perfis e dados de clientes reais são ignorados pelo Git de propósito.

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

## Se der problema

- **"Failed to fetch" no simulador**: abra no Chrome ou no Edge; navegadores embutidos em outros programas podem bloquear a página.
- **"password authentication failed"**: o `.env` foi recriado, mas o banco antigo ainda usa a senha anterior. Volte o `.env` original.
- **Porta em uso**: o projeto usa 5680 (n8n) e 5434 (Postgres).

## Onde fica o código

A lógica fica em `n8n/code/`, com testes. `motor.js` tem as telas, `leitura.js` entende o que o cliente escreve, `calculos.js` faz as contas, `planilha.js` lê a planilha, `whatsapp.js` traduz de e para o formato da Meta e `avisos.js` monta os avisos, as páginas da equipe e o resumo. O `n8n-import.ps1` copia tudo para dentro dos nós. **Edite o arquivo, não o nó.**

As regras que precisam valer para dois clientes ao mesmo tempo (última vaga, pedido repetido) ficam no banco, em `infra/postgres/schema.sql`.

Para testar tudo: `.\scripts\testar.ps1`.
