# Atendimento no WhatsApp: Plano Básico

Bot de atendimento por menus para pequenos negócios, feito com n8n e Postgres. **Não usa IA.** Para atender outro negócio, trocam-se a configuração e os dados, não os workflows.

> Em construção: **Fases 0 (Base), 1 (Motor + simulador) e 2 (Carrinho e pedido)** prontas. O plano completo está em [docs/specs](docs/specs/SPEC-1-plano-basico.md).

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

## Como testar o atendimento

Abra <http://localhost:5680/webhook/simulador> no Chrome ou no Edge: é uma tela de chat que faz o papel do WhatsApp. Ela conta as mensagens do bot e, ao confirmar um pedido, mostra o número da solicitação gravada.

Para ver os pedidos no banco:

```powershell
docker exec atendimento-whatsapp-postgres-1 psql -U atendimento -d app -c "select id, nome, total, data_hora_desejada, status from solicitacoes order by id desc"
```

Para testar o código do motor (precisa do Node.js): `node --test --test-reporter=spec n8n/code/*.test.js`. No fim sai um placar com as mensagens do bot em cada roteiro.

Para desligar, sem perder dados: `.\scripts\parar.ps1`

## Como uma mensagem anda pelos workflows

```
simulador ──► atender-mensagem ──► motor-menu ──► dados.* ──► Postgres
             (sessão do cliente)  (o que responder)  (catálogo, dúvidas)
                    │
                    └──► dados.salvar_solicitacao ──► Postgres (só ao confirmar)
```

- **`atender-mensagem`** é o caminho comum: na Fase 4, o WhatsApp entra por ele também.
- **`motor-menu`** decide o que o cliente quer, busca só os dados necessários e monta a resposta.
- **`dados.*`** são os únicos que sabem de onde vem o catálogo (`DATA_SOURCE`).

A lógica fica em `n8n/code/`: `motor.js` tem as telas, `leitura.js` entende o que o cliente escreve (regras fixas, sem IA) e `calculos.js` faz as contas. O `n8n-import.ps1` copia os três para dentro dos nós. **Edite o arquivo, não o nó.**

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
- 30 minutos sem mensagem e a sessão expira, com o carrinho junto.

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
| `importar-catalogo.ps1 [-Pasta ...]` | Troca catálogo, respostas e agenda do banco pelos CSVs da pasta |
| `n8n-import.ps1` | Leva `n8n/workflows/*.json` para o n8n e publica (**substitui** os de mesmo id) |
| `n8n-export.ps1` | Salva os workflows do n8n em `n8n/workflows/` |

## Dados do negócio

- Os CSVs aceitam vírgula ou ponto e vírgula, e preço como `8.50` ou `8,50`. No Excel, salve como **CSV UTF-8**.
- `disponivel` é `sim` ou `não`. `antecedencia_horas` é o prazo mínimo da encomenda.
- `ordem` vale para o catálogo inteiro: a categoria que aparece primeiro é a que tem o menor número.
- No `negocio.json`, `menu_principal` aceita as ações `ver_cardapio`, `cardapio_completo` (só aparece com `cardapio_url` preenchido), `fazer_pedido`, `duvidas` e `atendente`. O título é livre, com até 24 letras.
- Na `agenda`, `dia_semana` vai de 0 (domingo) a 6 (sábado).
- No `negocio.json`, `responsaveis` leva DDI + DDD + número, só dígitos. Dia fechado é uma lista vazia: `[]`.
- Perfis e dados de clientes reais são ignorados pelo Git de propósito.

## Se der problema

- **"Failed to fetch" no simulador**: abra no Chrome ou no Edge; navegadores embutidos em outros programas podem bloquear a página.
- **"password authentication failed"**: o `.env` foi recriado, mas o banco antigo ainda usa a senha anterior. Volte o `.env` original.
- **Porta em uso**: o projeto usa 5680 (n8n) e 5434 (Postgres).
