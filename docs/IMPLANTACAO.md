# Colocar no servidor do cliente (VPS)

O projeto é o mesmo do PC. Os workflows não mudam. O que muda é o que está em volta:

| | No seu PC | No servidor |
|---|---|---|
| Para que serve | estudar, testar, demonstrar | atender clientes de verdade |
| Como a Meta chega até o bot | túnel (endereço provisório) | domínio próprio com HTTPS |
| Quem deixa entrar | porteiro do túnel | porteiro na porta 443 |
| Simulador, painel e editor | abrem no PC | só por SSH, nunca pela internet |
| Backup | não tem | todo dia, sozinho |
| Comandos | `scripts\*.ps1` | `./scripts/vps.sh` |
| Arquivo a mais | nenhum | `infra/docker-compose.vps.yml` |

Cada cliente tem o **seu** servidor, o **seu** domínio e as **suas** contas. Nada é dividido entre clientes.

> Esta versão foi testada no Docker, em um PC, com certificado local. Falta o teste em um servidor de verdade, com domínio e conta da Meta reais. Faça a etapa 7 antes de entregar.

## 1. O que o cliente precisa ter

Tudo **no nome dele**, para ele não depender de você:

- Um VPS com Linux (Ubuntu ou Debian), 2 GB de memória ou mais e 20 GB de disco.
- Um domínio ou subdomínio, como `bot.exemplo.com.br`.
- Conta comercial na Meta, com um número só para o bot.
- Um e-mail para enviar os avisos à equipe.

## 2. Preparar o servidor

1. No site do domínio, crie um registro **A** do subdomínio apontando para o IP do servidor.
2. Entre no servidor com **chave SSH**, não com senha, e mantenha o sistema atualizado.
3. No firewall do provedor, libere só as portas **22** (SSH), **80** e **443**.
4. Instale o [Docker](https://docs.docker.com/engine/install/) e o Git.

## 3. Instalar

No servidor:

```bash
git clone ENDERECO-DO-REPOSITORIO bot
cd bot
```

O perfil do cliente não vai para o Git, então é copiado à parte. No seu PC, dentro da pasta do projeto:

```powershell
scp -r config/negocios/nome-do-cliente usuario@IP-DO-SERVIDOR:bot/config/negocios/
```

De volta ao servidor:

```bash
./scripts/vps.sh instalar
./scripts/vps.sh ligar
```

O `instalar` pergunta o domínio e o nome do perfil, e cria o `.env` com senhas aleatórias. **Guarde uma cópia do `.env` fora do servidor**, num gerenciador de senhas. Sem a `N8N_ENCRYPTION_KEY`, o backup não consegue abrir as credenciais.

Para os avisos por e-mail, preencha agora os `SMTP_*` com `nano .env`.

## 4. Abrir o n8n e publicar

O editor não aparece na internet. Para abrir, faça uma ponte do seu PC até o servidor e deixe a janela aberta:

```powershell
ssh -L 5690:127.0.0.1:5680 usuario@IP-DO-SERVIDOR
```

Abra <http://localhost:5690> e crie a conta de dono, com uma senha forte. Depois, no servidor:

```bash
./scripts/vps.sh publicar
```

## 5. Colocar os dados do cliente

Escolha **um**:

```bash
./scripts/vps.sh planilha chave.json "link da planilha"   # planilha do Google
./scripts/vps.sh dados planilha.xlsx                      # Excel modelo, guardado no banco
```

Os arquivos vão para o servidor com `scp`, como na etapa 3. Como criar a chave está no [CONECTAR.md](CONECTAR.md#usar-uma-planilha-do-google-no-lugar-do-banco). Depois de usar, apague a chave do servidor: o n8n já guardou uma cópia protegida.

O `dados` **troca** o que estava no banco. Se houver erro no Excel, ele diz a linha e não muda nada.

## 6. Ligar o WhatsApp

Antes, teste a conversa pelo simulador: com a ponte da etapa 4 aberta, entre em <http://localhost:5690/webhook/simulador>.

```bash
./scripts/vps.sh whatsapp
```

Ele pede os 4 dados da Meta (o [CONECTAR.md](CONECTAR.md#ligar-no-whatsapp-de-verdade) mostra onde ficam), confere e registra o domínio sozinho. Use o token de um **usuário do sistema**, que não vence. O token de teste vence rápido.

## 7. Conferir antes de entregar

- [ ] `./scripts/vps.sh estado` mostra tudo no ar e pelo menos um backup
- [ ] `https://DOMINIO` mostra uma página vazia (erro 404), com o cadeado
- [ ] `https://DOMINIO/webhook/simulador` também dá 404
- [ ] Um "oi" de um celular de verdade recebe o menu
- [ ] Um pedido completo chega no e-mail da equipe
- [ ] O link do e-mail abre no celular, e Aceitar avisa o cliente
- [ ] "Falar com atendente" faz o bot parar e avisa a equipe
- [ ] A resposta escrita na página da conversa chega no celular, e **Devolver ao bot** funciona
- [ ] Horários, preços e taxas conferidos com o dono
- [ ] Existe uma cópia do `.env` fora do servidor

## Backup

Todo dia, a partir das 3h, são salvos os dois bancos em `backups/`: `app` (pedidos e conversas) e `n8n` (workflows e credenciais). Ficam os últimos 14 dias (`DIAS_DE_BACKUP`). Cada arquivo é conferido antes de os antigos serem apagados.

```bash
./scripts/vps.sh backup                         # faz um agora
ls backups                                      # mostra as datas
./scripts/vps.sh restaurar 2026-12-18_030000    # volta para aquele momento
```

**O backup fica no mesmo servidor.** Ele protege de erro humano e de atualização ruim, mas não se o servidor sumir. Por isso, ligue também o backup automático do provedor do VPS ou copie a pasta de vez em quando:

```powershell
scp -r usuario@IP-DO-SERVIDOR:bot/backups C:\Backups\nome-do-cliente
```

Esses arquivos têm dados de clientes. Guarde num lugar seguro.

## Apagar os dados de uma pessoa (LGPD)

Se alguém pedir para ter os dados apagados:

```bash
./scripts/vps.sh apagar-cliente 5571999990000
```

No PC: `.\scripts\apagar-cliente.ps1 5571999990000`. Use DDI + DDD + número. Se não achar nada, tente sem o nono dígito: a Meta às vezes guarda assim.

- **Apaga:** conversa, contadores e o histórico do n8n com aquele número.
- **Fica sem identificação:** os pedidos, no banco e na planilha. O valor continua nos números; nome, telefone, endereço e observações somem. Pedido que ainda esperava resposta é cancelado.
- **Não alcança:** os e-mails já enviados à equipe, a conversa no WhatsApp e cópias que você baixou. Esses são apagados à mão.
- **Backups antigos** ainda têm os dados até completarem 14 dias. Se restaurar um deles, rode o comando de novo.

## Manutenção

| Quando | O quê |
|---|---|
| Toda semana | `./scripts/vps.sh estado`: tudo no ar, backup de hoje, espaço em disco |
| Todo mês | Atualizar o sistema do servidor e conferir a conta da Meta |
| A cada 3 meses | Testar um backup com `restaurar` em outra máquina |
| Versão nova do projeto | `./scripts/vps.sh atualizar` (faz backup antes) |

### Vigilância externa

O bot avisa quando algo falha nele. Mas, se o servidor inteiro cair, ele não consegue avisar ninguém. Para isso, use um vigia de fora, como o UptimeRobot ou o Uptime Kuma em outra máquina:

- Endereço: `https://DOMINIO/webhook/whatsapp`
- Resposta esperada: **403**. Quer dizer que o bot está no ar e recusou quem não é a Meta. Qualquer outra (404, 502, sem resposta) é problema.

Para mudar horário ou texto, edite o `negocio.json`: vale na próxima mensagem. Depois de mudar o `.env`, rode `ligar`; se mudou o e-mail (`SMTP_*`), rode `publicar`.

## Se der problema

- **O site não abre ou não tem cadeado:** o domínio ainda não aponta para o servidor, ou as portas 80 e 443 estão fechadas. Veja o motivo com `docker logs atendimento-whatsapp-entrada-1`.
- **A Meta não aceita o endereço:** primeiro o site precisa abrir com o cadeado. Depois, rode `whatsapp` de novo.
- **O bot parou de responder:** rode `estado`. Se estiver tudo no ar, o mais comum é o token da Meta ter vencido. O e-mail de falha e o painel dizem o erro.
