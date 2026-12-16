# Atendimento no WhatsApp: Plano Básico

Bot de atendimento por menus para pequenos negócios, feito com n8n e Postgres. **Não usa IA.** Para atender outro negócio, trocam-se a configuração e os dados, não os workflows.

> Em construção: **Fase 0 (Base)** pronta. O plano completo está em [docs/specs](docs/specs/SPEC-1-plano-basico.md).

## Como ligar (Windows)

Precisa do Docker Desktop aberto. No PowerShell, dentro da pasta do projeto:

```powershell
.\scripts\criar-env.ps1          # só na primeira vez: cria o .env com senhas aleatórias
.\scripts\subir.ps1              # liga tudo e cria as tabelas
.\scripts\importar-catalogo.ps1  # coloca os dados de exemplo no banco
```

Depois abra <http://localhost:5680>. Na primeira vez o n8n pede para criar uma conta de dono: ela existe só neste computador.

Para desligar, sem perder dados: `.\scripts\parar.ps1`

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
| `scripts/` | Comandos do dia a dia |

## Scripts

| Script | Faz |
|---|---|
| `criar-env.ps1` | Cria o `.env`; não mexe se ele já existir |
| `subir.ps1` / `parar.ps1` | Liga / desliga |
| `importar-catalogo.ps1 [-Pasta ...]` | Troca catálogo, respostas e agenda do banco pelos CSVs da pasta |
| `n8n-import.ps1` | Leva `n8n/workflows/*.json` para o n8n (**substitui** os de mesmo id) |
| `n8n-export.ps1` | Salva os workflows do n8n em `n8n/workflows/` |

## Dados do negócio

- Os CSVs aceitam vírgula ou ponto e vírgula, e preço como `8.50` ou `8,50`. No Excel, salve como **CSV UTF-8**.
- `disponivel` é `sim` ou `não`. `antecedencia_horas` é o prazo mínimo da encomenda.
- Na `agenda`, `dia_semana` vai de 0 (domingo) a 6 (sábado).
- No `negocio.json`, `responsaveis` leva DDI + DDD + número, só dígitos. Dia fechado é uma lista vazia: `[]`.
- Perfis e dados de clientes reais são ignorados pelo Git de propósito.

## Se der problema

- **"password authentication failed"**: o `.env` foi recriado, mas o banco antigo ainda usa a senha anterior. Volte o `.env` original.
- **Porta em uso**: o projeto usa 5680 (n8n) e 5434 (Postgres).
