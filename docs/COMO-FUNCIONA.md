# Como funciona, de ponta a ponta

Roteiro para ler os workflows no n8n e conseguir explicar para outra pessoa.

## A ideia em uma frase

O cliente manda mensagem, o bot anota o pedido, e **uma pessoa** aceita ou recusa.

## Os 6 workflows

| Workflow | Em uma frase |
|---|---|
| `whatsapp-entrada` | A porta: recebe a mensagem do WhatsApp |
| `simulador` | A outra porta: uma tela de chat para testar sem WhatsApp |
| `atender-mensagem` | O cérebro: decide o que responder |
| `dados` | O arquivo: lê o cardápio e guarda os pedidos |
| `enviar` | O carteiro: manda mensagem ao cliente e aviso à equipe |
| `equipe` | O balcão: Aceitar/Recusar, painel e resumo do dia |

```
whatsapp-entrada ─┐                       ┌─► dados  (lê o cardápio, grava o pedido)
                  ├─► atender-mensagem ───┤
simulador ────────┘                       └─► enviar (avisa a equipe)
                                                 │
                        a equipe clica no link   ▼
                                              equipe ──► enviar (avisa o cliente)
```

## Por que não é um só

Dá para fazer um bot de conversa em um workflow. Aqui há pedido, total, vagas, aviso e confirmação. A divisão segue uma regra: cada workflow tem um assunto, e o que é usado em mais de um lugar (`dados`, `enviar`) existe uma vez só.

## Siga uma mensagem

Abra nesta ordem. Em cada um, comece pela nota amarela.

### 1. `simulador`

Siga só a linha de cima: **POST simular** recebe a mensagem, **Conferir pedido** vê se ela veio certa, **Atender mensagem** chama o próximo workflow e **Devolver respostas** mostra o resultado na tela.

### 2. `atender-mensagem` (o mais importante)

1. **Entrar na fila**: se o mesmo cliente mandou duas mensagens quase juntas, a segunda espera a primeira terminar. Sem isso, um item do carrinho podia sumir. Clientes diferentes não esperam uns pelos outros.
2. **Buscar sessão**: onde esta conversa parou? O carrinho fica aqui.
3. **Ler perfil do negócio**: nome, horários e taxas da padaria, do restaurante ou do salão.
4. **1. Decidir**: o que o cliente quer?
5. **Precisa de dados?** Se sim, **Buscar dados** chama o workflow `dados`.
6. **2. Montar resposta**: escreve o texto e os botões.
7. **Confirmou um pedido?** Se sim, grava e avisa a equipe.
8. **Salvar sessão** (e sair da fila) e **Devolver respostas**.

Os dois nós numerados são os que pensam. São código com regras fixas, sem IA. O original fica em `n8n/code/`, com testes.

### 3. `dados`

O primeiro nó pergunta: **É para gravar?** Não: parte de cima, que consulta o banco ou a planilha. Sim: parte de baixo, que grava no banco e copia para a planilha, se houver.

### 4. `enviar`

O primeiro nó pergunta: **É para o cliente?** Sim: WhatsApp ou simulador. Não: monta o aviso com um link assinado e manda à equipe por e-mail ou webhook.

### 5. `equipe`

É o maior, mas são três partes separadas:

1. **Decidir**: a página de Aceitar/Recusar. Antes de tudo, confere se o link é verdadeiro.
2. **Painel**: a lista do que está esperando.
3. **Resumo do dia**: roda sozinho uma vez por dia.

### 6. `whatsapp-entrada`

Faz o papel do `simulador`, com os cuidados da internet: confere a assinatura da Meta, responde rápido e trata uma mensagem por vez, ignorando as repetidas.

## Veja acontecendo

1. Abra o [simulador](http://localhost:5680/webhook/simulador) e mande "oi".
2. No n8n, abra `atender-mensagem` e clique em **Executions**. A conversa está lá: clique num nó para ver o que entrou e o que saiu.
3. Faça um pedido até o fim e aceite pelo [painel](http://localhost:5680/webhook/painel).
4. Veja a execução nova em `equipe`.

## Como explicar em 30 segundos

> "A mensagem chega pelo WhatsApp. O n8n vê onde a conversa parou, decide a resposta com regras fixas e busca o cardápio numa planilha ou no banco. Quando o cliente confirma, o pedido é gravado e a equipe recebe um e-mail com um link. Alguém aceita ou recusa, e o cliente é avisado."

## O que é de teste e o que é do projeto

O `simulador` faz parte do projeto: é ele que permite demonstrar o bot sem uma conta na Meta. Ele só abre no próprio computador. Para instalar num cliente, pode ficar de fora.
