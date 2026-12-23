# Conectar a planilha, o WhatsApp e os avisos

Cada parte é opcional. Sem nenhuma delas, o bot funciona no simulador, com os dados de exemplo no banco.

- [Planilha do Google](#usar-uma-planilha-do-google-no-lugar-do-banco)
- [WhatsApp](#ligar-no-whatsapp-de-verdade)
- [Avisos para a equipe](#avisos-para-a-equipe)

Os comandos são do Windows. No servidor, use os do [IMPLANTACAO.md](IMPLANTACAO.md).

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
