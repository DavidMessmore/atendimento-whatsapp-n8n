# Atendimento automático no WhatsApp

**Português** | [English](README.en.md)

Um bot que atende os clientes de um pequeno negócio pelo WhatsApp: mostra o cardápio, anota pedidos, reserva mesa, agenda horário e tira dúvidas. **Quem confirma é sempre uma pessoa.**

Feito com [n8n](https://n8n.io), uma ferramenta de automação visual. Funciona por menus e regras fixas, **sem IA**.

![O cliente escreve no WhatsApp, o bot mostra as opções e anota, a equipe recebe um e-mail e decide, e o bot avisa o cliente](docs/imagens/fluxo.svg)

## Um exemplo

1. Bia escreve para o salão: "oi".
2. O bot mostra o menu. Ela escolhe manicure, o dia e um dos horários livres.
3. O bot anota e explica que o horário só vale depois que o salão confirmar.
4. A dona do salão recebe um e-mail, abre o link e toca em **Aceitar**.
5. Bia recebe a confirmação no WhatsApp.

Se Bia quiser falar com uma pessoa, o bot chama a equipe e fica quieto.

## O que ele faz

Cada função é um bloco. Use só os que o negócio precisa:

| Bloco | O que faz | Exemplo |
|---|---|---|
| **Cardápio** | Mostra produtos e preços | Padaria |
| **Pedido** | Monta o carrinho, calcula o total e a entrega | Padaria |
| **Reserva** | Mostra os horários com vaga e reserva a mesa | Restaurante |
| **Agendamento** | Mostra os horários livres de cada serviço | Salão |
| **Dúvidas** | Responde endereço, horário, pagamento... | Todos |
| **Atendente** | Passa a conversa para uma pessoa, que responde pelo mesmo número | Todos |
| **Resumo do dia** | Manda à equipe os pedidos e o custo estimado do WhatsApp | Todos |

## Dá para mudar?

Sim. O projeto foi feito para isso.

**Só na configuração, sem abrir o n8n**

- Ligar ou desligar pedido, reserva e agendamento, e escolher o que aparece no menu
- Trocar nome, textos, preços, horários e taxas de entrega
- Guardar os produtos numa planilha do Google ou no banco de dados
- Avisar a equipe por e-mail ou Slack

**Mexendo no n8n**

Dá para trocar peças que não vêm prontas. Por exemplo: avisar o dono pelo Telegram ou pelo WhatsApp em vez do e-mail, ou buscar os produtos no sistema que o cliente já usa. O guia mostra em qual nó mexer.

Veja como em [PERSONALIZAR.md](docs/PERSONALIZAR.md).

## Os 6 workflows

No n8n, cada automação se chama *workflow*. Aqui são 6, e cada um cuida de um assunto:

| Workflow | O que faz |
|---|---|
| `whatsapp-entrada` | Recebe as mensagens do WhatsApp |
| `simulador` | Uma tela de chat para testar sem WhatsApp |
| `atender-mensagem` | Entende o que o cliente quer e monta a resposta |
| `dados` | Busca produtos e horários, e grava as solicitações |
| `enviar` | Manda a resposta ao cliente e o aviso à equipe |
| `equipe` | Página de Aceitar/Recusar, conversa com o cliente, painel, resumo do dia e falhas |

Para ver por dentro, siga uma mensagem do começo ao fim em [COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md).

## Onde roda

O projeto é o mesmo nos dois lugares; muda só a configuração.

| | No seu PC | Em um servidor (VPS) |
|---|---|---|
| **Para quê** | Testar e demonstrar | Atender clientes de verdade |
| **Endereço** | Só no seu PC; um túnel liga o WhatsApp | Domínio próprio com HTTPS |
| **Backup** | Não tem | Todo dia, automático |
| **Guia** | Logo abaixo | [IMPLANTACAO.md](docs/IMPLANTACAO.md) |

## Testar no seu PC

Não precisa de conta na Meta. Você precisa do Windows, com o [Docker Desktop](https://www.docker.com/products/docker-desktop/) aberto. No PowerShell, na pasta do projeto:

```powershell
.\scripts\criar-env.ps1          # cria as senhas (só na primeira vez)
.\scripts\subir.ps1              # liga tudo
.\scripts\importar-catalogo.ps1  # coloca os dados de exemplo
```

Abra <http://localhost:5680> e crie a conta do n8n, que existe só no seu PC. Depois, instale os workflows:

```powershell
.\scripts\n8n-import.ps1
```

Pronto. Abra estas duas páginas:

- **[Simulador](http://localhost:5680/webhook/simulador)**: faça um pedido, como se fosse o cliente.
- **[Painel](http://localhost:5680/webhook/painel)**: aceite ou recuse, como se fosse o dono.

O exemplo inicial é uma padaria. Para ver o restaurante ou o salão (isto troca os dados que estão no banco):

```powershell
.\scripts\trocar-perfil.ps1 restaurante -ComExemplo
```

Para desligar sem perder nada: `.\scripts\parar.ps1`.

## Como foi testado

Os testes foram **locais, no Docker, sem usar nenhuma conta comercial**:

- 115 testes automáticos das regras: menu, total, taxas, horários e links. Mais os do banco: pedido repetido, última vaga e avisos.
- Falhas provocadas de propósito: banco, n8n, e-mail e WhatsApp fora do ar no meio de um pedido.
- Conversas completas nos três exemplos, com WhatsApp, e-mail e Slack simulados no formato da documentação oficial.
- Google Sheets com uma planilha real. A agenda foi testada com uma versão simulada do Google.
- Versão do servidor no Docker, com HTTPS, backup e restauração.

**Ainda não foi testado** com uma conta real do WhatsApp nem em um VPS de verdade. Cada negócio conecta as próprias contas.

## Segurança

- Senhas e chaves ficam só no arquivo `.env`, que não vai para o Git.
- Usa só a API oficial do WhatsApp, e recusa mensagem sem a assinatura da Meta.
- O editor do n8n, o painel e o simulador nunca ficam abertos na internet.
- Há um comando para apagar os dados de um cliente que pedir (LGPD).

## Guias

| Guia | Para quê |
|---|---|
| [COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md) | Entender os workflows |
| [PERSONALIZAR.md](docs/PERSONALIZAR.md) | Adaptar para outro negócio |
| [CONECTAR.md](docs/CONECTAR.md) | Ligar a planilha, o WhatsApp e os avisos |
| [IMPLANTACAO.md](docs/IMPLANTACAO.md) | Instalar no servidor |
| [REFERENCIA.md](docs/REFERENCIA.md) | Comandos, regras e problemas comuns |
| [SPEC-1](docs/specs/SPEC-1-plano-basico.md) | O plano completo do projeto |

## O que ainda pode melhorar

Este projeto é uma demonstração. Antes de usar em um negócio de verdade, eu faria:

- **Pedido esquecido:** se a equipe não responde, o pedido espera para sempre e segura a vaga do horário. Falta lembrar a equipe e liberar a vaga depois de um prazo.
- **Limite total de gasto:** existe limite de mensagens por cliente, mas não para o bot inteiro.
- **Link do painel:** o link que vai no resumo do dia só abre no PC. No servidor, ele dá erro.
- **Quem decidiu:** fica gravado que o pedido foi aceito ou recusado, mas não por quem.
- **Versão do n8n:** atualizar para a mais nova e repetir os testes.
- **Teste real:** usar com uma conta do WhatsApp e em um VPS de verdade.

## Licença

[MIT](LICENSE): pode usar, mudar e compartilhar, desde que mantenha o aviso de autoria.
