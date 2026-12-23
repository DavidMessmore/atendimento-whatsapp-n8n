# Personalizar para um cliente

O bot é feito de **blocos**. Para atender outro negócio, você liga os blocos que ele quer e troca os dados. Os workflows não mudam.

## 1. O que pedir ao cliente

- Nome do negócio, horário de funcionamento e feriados
- Cardápio ou lista de produtos, com preços
- Dúvidas comuns e as respostas (endereço, pagamento...)
- Taxa de entrega por bairro, se entregar
- Para reserva ou agendamento: serviços, dias, horários e quantas vagas em cada um
- Quem da equipe recebe os avisos

## 2. Onde cada coisa vai

| Informação | Onde |
|---|---|
| Nome, horários, taxas, textos, menu, e-mails da equipe | `config/negocios/<nome>/negocio.json` |
| Produtos e preços | aba `catalogo` da planilha |
| Dúvidas e respostas | aba `respostas` |
| Horários e vagas | aba `agenda` |
| Senhas e contas (WhatsApp, e-mail) | `.env`, nunca no Git |

Para começar, copie a pasta do exemplo mais parecido (`padaria`, `restaurante` ou `salao`), mude os dados e ative:

```powershell
.\scripts\trocar-perfil.ps1 nome-da-pasta
```

As pastas de clientes reais ficam fora do Git automaticamente. Para instalar no servidor do cliente, siga [IMPLANTACAO.md](IMPLANTACAO.md).

## 3. Ligar e desligar blocos

Dois campos do `negocio.json`:

- **`modos`** é o interruptor: `pedido`, `reserva`, `agendamento`. Desligado, o bloco some do menu e o bot não aceita mais os botões e textos dele.
- **`menu_principal`** é o que aparece para o cliente, na ordem que você quiser.

| O cliente quer | `modos` | `menu_principal` |
|---|---|---|
| Só responder dúvidas | `[]` | `duvidas`, `atendente` |
| Mostrar preços, sem vender | `[]` | `ver_cardapio`, `duvidas`, `atendente` |
| Receber pedidos | `["pedido"]` | `ver_cardapio`, `fazer_pedido`, ... |
| Reservar mesa | `["reserva"]` | `reservar`, ... |
| Agendar serviço | `["agendamento"]` | `agendar`, ... |
| Tudo junto | `["pedido", "reserva", "agendamento"]` | o que quiser mostrar |

Exemplo do bot que só responde dúvidas:

```json
"modos": [],
"menu_principal": [
  { "acao": "duvidas", "titulo": "Dúvidas", "descricao": "Horário, endereço e pagamento" },
  { "acao": "atendente", "titulo": "Falar com atendente" }
]
```

Revise também os `textos`: as boas-vindas do exemplo podem falar de um bloco que você desligou.

Outras peças opcionais:

- **Cardápio por link:** preencha `cardapio_url` e use a ação `cardapio_completo`.
- **Planilha ou banco:** `.\scripts\trocar-fonte.ps1 sheets` ou `postgres`.
- **Aviso à equipe:** `AVISOS_CANAL` no `.env`: `email`, `webhook` (Slack e parecidos) ou `nenhum` (só o painel).
- **Aviso de falha para outra pessoa:** por padrão, vai para a equipe. Para mandar a quem cuida do bot, use `"avisos": { "emails": ["equipe@..."], "emails_de_falha": ["suporte@..."] }`.
- **Conversas guardadas:** `DIAS_DE_CONVERSA` no `.env` (padrão 30). Depois disso, são apagadas sozinhas.

## 4. Pedidos que exigem mexer no n8n

Não vêm prontos, mas cada um tem um lugar certo para entrar:

| Pedido | Onde mexer |
|---|---|
| Aviso em outro lugar (Telegram, WhatsApp do dono) | workflow `enviar`, nó **Canal da equipe?**: um ramo novo com o nó do serviço |
| Outra fonte de dados (o sistema do cliente) | workflow `dados`, nó **Qual a fonte?**: um ramo novo que devolva os mesmos campos |
| Outra tela ou pergunta | `n8n/code/motor.js`, com teste |

### Se a equipe de atendimento for grande

A página de conversa serve para uma ou poucas pessoas. Ela não divide clientes entre atendentes nem mostra fotos. Para mais que isso, o caminho comum é uma caixa de entrada pronta, ligada ao mesmo número, como o [Chatwoot](https://www.chatwoot.com/) (código aberto) ou um serviço pago. É outra instalação e outro custo: combine antes com o cliente.

Sobre o **WhatsApp do dono**: se ele não escreveu para o bot nas últimas 24 horas, a Meta só aceita um modelo de mensagem aprovado, que é cobrado.

## 5. O que fica de fora, de propósito

**Pagamento** e **nota fiscal** são do dono do negócio, com as contas dele. O bot anota e a equipe confirma. Se ele já tem uma chave Pix ou um link de pagamento, coloque na resposta "Pagamento" da aba `respostas`, ou a equipe manda no recado ao aceitar o pedido.

## 6. Antes de entregar

1. Abra o [simulador](http://localhost:5680/webhook/simulador) e passe por todas as opções do menu.
2. Confira os preços com o cliente.
3. Faça um pedido de teste e aceite pelo [painel](http://localhost:5680/webhook/painel).
4. Confira se o aviso chegou à equipe.
