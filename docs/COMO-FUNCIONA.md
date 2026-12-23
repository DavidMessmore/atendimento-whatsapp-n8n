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
| `equipe` | O balcão: Aceitar/Recusar, conversa com o cliente, painel, resumo do dia e falhas |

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
7. **Confirmou um pedido?** Se sim, grava. **Gravou?** tem três saídas: *nova* avisa a equipe; *repetida* é o mesmo toque de novo, então não faz nada; *lotado* quer dizer que outro cliente pegou a última vaga, e o bot oferece outro horário.
8. **Salvar sessão** (e sair da fila) e **Devolver respostas**.

Os dois nós numerados são os que pensam. São código com regras fixas, sem IA. O original fica em `n8n/code/`, com testes.

### 3. `dados`

O primeiro nó pergunta: **É para gravar?** Não: parte de cima, que consulta o banco ou a planilha. Sim: parte de baixo, que grava no banco e copia para a planilha, se houver.

### 4. `enviar`

O primeiro nó pergunta: **É para o cliente?** Sim: WhatsApp ou simulador. Não: pega o aviso anotado no banco, põe um link assinado e manda à equipe por e-mail ou webhook. Só no fim marca como enviado. Se falhar, o `equipe` tenta de novo.

### 5. `equipe`

É o maior, mas são quatro partes separadas:

1. **Decidir**: a página de Aceitar/Recusar e a da conversa com o cliente. Antes de tudo, confere se o link é verdadeiro.
2. **Painel**: a lista do que está esperando.
3. **Resumo do dia**: roda sozinho uma vez por dia.
4. **Falhas e avisos atrasados**: quando um workflow quebra, o n8n chama **Quando algo falhar**. A cada 2 minutos, os avisos que não saíram são tentados de novo.

### 6. `whatsapp-entrada`

Faz o papel do `simulador`, com os cuidados da internet: confere a assinatura da Meta, responde rápido e trata uma mensagem por vez, ignorando as repetidas.

A ordem importa: **primeiro guarda** a mensagem no banco, **depois** responde "ok" à Meta. Se não conseguir guardar, responde erro, e a Meta manda de novo. Se o n8n cair no meio, a parte de baixo (**A cada 2 minutos**) retoma a mensagem.

## Quando uma pessoa atende

1. O cliente toca em *Falar com atendente* (ou chega ao limite de mensagens do dia).
2. A equipe recebe um aviso com as últimas mensagens e um link.
3. O link abre a conversa. A resposta escrita ali sai **pelo mesmo número**, e o cliente não troca de conversa.
4. O bot fica em silêncio até a equipe tocar em **Devolver ao bot**, o cliente escrever *menu* ou passar o prazo (`HORAS_ATENDENTE`, padrão 12).

O WhatsApp só deixa responder até 24 horas depois da última mensagem do cliente. Passou disso, a página explica. Foto e áudio aparecem só como `[foto]` e `[áudio]`.

## Quando algo dá errado

| O que acontece | O que o bot faz |
|---|---|
| O banco ou o n8n cai | A Meta manda a mensagem de novo quando voltar |
| O n8n para no meio de uma mensagem | Retoma sozinho em alguns minutos, até 3 vezes |
| O e-mail da equipe está fora do ar | O aviso fica guardado e é tentado de novo por umas 16 horas |
| O cliente toca duas vezes em *Enviar* | Um pedido só |
| Dois clientes querem a última vaga | Um consegue; o outro recebe outros horários |
| O WhatsApp não entrega a resposta | A equipe é avisada, com o motivo |
| Um workflow quebra | Aviso de falha por e-mail, no máximo um a cada 30 minutos, e no painel |

Se o **servidor inteiro** cair, o bot não consegue avisar ninguém. Para isso, veja a vigilância externa no [IMPLANTACAO.md](IMPLANTACAO.md#manutenção).

## Veja acontecendo

1. Abra o [simulador](http://localhost:5680/webhook/simulador) e mande "oi".
2. No n8n, abra `atender-mensagem` e clique em **Executions**. A conversa está lá: clique num nó para ver o que entrou e o que saiu.
3. Faça um pedido até o fim e aceite pelo [painel](http://localhost:5680/webhook/painel).
4. Veja a execução nova em `equipe`.

## Como explicar em 30 segundos

> "A mensagem chega pelo WhatsApp. O n8n vê onde a conversa parou, decide a resposta com regras fixas e busca o cardápio numa planilha ou no banco. Quando o cliente confirma, o pedido é gravado e a equipe recebe um e-mail com um link. Alguém aceita ou recusa, e o cliente é avisado."

## O que é de teste e o que é do projeto

O `simulador` faz parte do projeto: é ele que permite demonstrar o bot sem uma conta na Meta. Ele só abre no próprio computador. Para instalar num cliente, pode ficar de fora.
