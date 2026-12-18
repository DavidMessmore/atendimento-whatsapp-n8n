#!/usr/bin/env bash
# Comandos do servidor (VPS Linux). Passo a passo em docs/IMPLANTACAO.md.
# No PC com Windows, use os scripts .ps1.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

ajuda() {
  cat <<'FIM'
Uso: ./scripts/vps.sh COMANDO

Para instalar, nesta ordem:
  instalar                  cria o .env com senhas aleatórias e pergunta o domínio
  ligar                     sobe tudo e cria as tabelas
  publicar                  leva os workflows para o n8n
  planilha CHAVE LINK       usa a planilha do Google do cliente
    ou dados ARQUIVO.xlsx   coloca os dados do Excel modelo no banco
  whatsapp                  conecta o número do cliente

No dia a dia:
  estado                    mostra se está tudo no ar e os últimos backups
  atualizar                 faz backup, baixa a versão nova e publica
  backup                    faz um backup agora
  restaurar DATA            volta um backup (ex.: 2026-12-18_030000)
  apagar-cliente TELEFONE   apaga os dados pessoais de um cliente (LGPD)
  desligar                  para tudo, sem apagar nada
FIM
}

parar() { echo "PROBLEMA: $*" >&2; exit 1; }

compose() {
  [ -f .env ] || parar 'arquivo .env não encontrado. Rode antes: ./scripts/vps.sh instalar'
  docker compose --env-file .env -f infra/docker-compose.yml -f infra/docker-compose.vps.yml "$@"
}

ler_env() { sed -n "s/^$1=//p" .env | head -n 1; }

# Troca um valor do .env. O valor vai por variável, para não aparecer em "ps".
gravar_env() {
  local novo
  novo="$(NOME="$1" VALOR="$2" awk '
    index($0, ENVIRON["NOME"] "=") == 1 { print ENVIRON["NOME"] "=" ENVIRON["VALOR"]; achou = 1; next }
    { print }
    END { if (!achou) print ENVIRON["NOME"] "=" ENVIRON["VALOR"] }' .env)"
  printf '%s\n' "$novo" > .env
}

segredo() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }

no_banco() { compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U "$(ler_env POSTGRES_USER)" "$@"; }

confirmar() {
  local resposta
  read -r -p "$1 Para continuar, digite $2: " resposta || true
  [ "$resposta" = "$2" ] || { echo 'Não confere. Nada foi mudado.'; exit 1; }
}

instalar() {
  [ ! -f .env ] || parar 'o .env já existe. Para mudar algo, edite com: nano .env'
  docker compose version >/dev/null 2>&1 || parar 'instale o Docker antes: https://docs.docker.com/engine/install/'
  local dominio perfil
  read -r -p 'Domínio do bot, sem https:// (ex.: bot.exemplo.com.br): ' dominio
  [[ "$dominio" =~ ^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$ ]] || parar "domínio inválido: $dominio"
  read -r -p 'Pasta do negócio em config/negocios (ex.: padaria): ' perfil
  [ -f "config/negocios/$perfil/negocio.json" ] || parar "não achei config/negocios/$perfil/negocio.json"

  # Copia o modelo, menos o aviso do começo (entre as duas linhas de "====")
  (umask 077; sed '1,/^# ==*$/d' .env.example > .env)
  gravar_env POSTGRES_PASSWORD "$(segredo)"
  gravar_env N8N_ENCRYPTION_KEY "$(segredo)"
  gravar_env WHATSAPP_VERIFY_TOKEN "$(segredo)"
  gravar_env AVISOS_SEGREDO "$(segredo)"
  gravar_env DOMINIO "$dominio"
  gravar_env N8N_PUBLIC_URL "https://$dominio"
  gravar_env BUSINESS_PROFILE "$perfil"
  echo
  echo 'Arquivo .env criado. GUARDE UMA CÓPIA dele fora do servidor: sem a'
  echo 'N8N_ENCRYPTION_KEY, o backup do n8n não abre as credenciais.'
  echo 'Para os avisos por e-mail, preencha os SMTP_*: nano .env'
  echo 'Próximo passo: ./scripts/vps.sh ligar'
}

ligar() {
  [ -f "config/negocios/$(ler_env BUSINESS_PROFILE)/negocio.json" ] || parar 'perfil não encontrado. Confira BUSINESS_PROFILE no .env.'
  compose up -d --wait
  no_banco -1 -d app < infra/postgres/schema.sql
  echo "No ar em https://$(ler_env DOMINIO)"
}

publicar() {
  echo 'Publicando (leva cerca de um minuto)...'
  no_banco -1 -d app < infra/postgres/schema.sql
  compose exec -T n8n sh /projeto/n8n/ferramentas/publicar.sh
  compose restart n8n
  compose up -d --wait
  echo 'Pronto: workflows no ar.'
}

planilha() {
  local chave="${1:-}" id="${2:-}"
  [ -f "$chave" ] || parar 'uso: ./scripts/vps.sh planilha chave.json "link da planilha"'
  [[ "$id" =~ /d/([A-Za-z0-9_-]{20,}) ]] && id="${BASH_REMATCH[1]}"
  [[ "$id" =~ ^[A-Za-z0-9_-]{20,}$ ]] || parar 'não achei o ID da planilha. Cole o link inteiro, entre aspas.'
  compose exec -T n8n node /projeto/n8n/ferramentas/conferir-planilha.js "$id" < "$chave"
  compose exec -T n8n sh -c 'umask 077; f=$(mktemp); node /projeto/n8n/ferramentas/credencial-google.js > "$f" && n8n import:credentials --input="$f" >/dev/null; r=$?; rm -f "$f"; exit $r' < "$chave"
  gravar_env GOOGLE_SHEET_ID "$id"
  gravar_env DATA_SOURCE sheets
  compose up -d --wait
  echo "Pronto! O bot agora lê a planilha. Apague a chave daqui: rm '$chave'"
}

dados() {
  local arquivo="${1:-}" sql
  [ -f "$arquivo" ] || parar 'uso: ./scripts/vps.sh dados planilha.xlsx'
  sql="$(compose exec -T n8n sh -c 'f=$(mktemp); cat > "$f"; node /projeto/n8n/ferramentas/excel-para-sql.js "$f"; r=$?; rm -f "$f"; exit $r' < "$arquivo")"
  no_banco -1 -d app <<< "$sql"
  gravar_env DATA_SOURCE postgres
  compose up -d --wait
  echo 'Pronto! Os dados antigos foram trocados pelos do Excel.'
}

whatsapp() {
  local numero conta token chave valor
  echo 'Cole cada dado e aperte Enter. Os dois segredos não aparecem na tela.'
  read -r -p '1/4 Identificação do número de telefone (Phone number ID): ' numero
  read -r -p '2/4 Identificação da conta do WhatsApp Business: ' conta
  read -r -s -p '3/4 Token de acesso: ' token; echo
  read -r -s -p '4/4 Chave secreta do app: ' chave; echo
  for valor in "$numero" "$conta" "$token" "$chave"; do
    [[ "$valor" =~ ^[A-Za-z0-9_-]+$ ]] || parar 'um dos dados está vazio ou tem algo a mais. Rode de novo.'
  done
  echo 'Conferindo com a Meta...'
  printf '{"WHATSAPP_PHONE_NUMBER_ID":"%s","WHATSAPP_BUSINESS_ACCOUNT_ID":"%s","WHATSAPP_ACCESS_TOKEN":"%s","WHATSAPP_APP_SECRET":"%s"}' "$numero" "$conta" "$token" "$chave" \
    | compose exec -T n8n node /projeto/n8n/ferramentas/whatsapp-meta.js conferir
  gravar_env WHATSAPP_PHONE_NUMBER_ID "$numero"
  gravar_env WHATSAPP_BUSINESS_ACCOUNT_ID "$conta"
  gravar_env WHATSAPP_ACCESS_TOKEN "$token"
  gravar_env WHATSAPP_APP_SECRET "$chave"
  compose up -d --wait
  compose exec -T n8n node /projeto/n8n/ferramentas/whatsapp-meta.js webhook "https://$(ler_env DOMINIO)"
  echo 'Pronto! Mande "oi" para o número do negócio.'
}

backup() { compose exec -T backup bash /backup/backup.sh agora; }

restaurar() {
  local data="${1:-}" banco
  [[ "$data" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}$ ]] || parar 'uso: ./scripts/vps.sh restaurar 2026-12-18_030000 (veja as datas com: ls backups)'
  for banco in app n8n; do
    compose exec -T backup test -f "/backups/$banco-$data.dump" < /dev/null || parar "não achei backups/$banco-$data.dump"
  done
  confirmar "Isto troca TODOS os dados atuais pelos de $data." "$data"
  echo 'Antes, um backup de como está agora:'
  backup
  compose stop n8n
  for banco in app n8n; do
    compose exec -T backup pg_restore --clean --if-exists --single-transaction -d "$banco" "/backups/$banco-$data.dump"
  done
  compose up -d --wait
  echo "Pronto: dados de $data restaurados."
}

apagar_cliente() {
  local telefone="${1:-}"
  [[ "$telefone" =~ ^[A-Za-z0-9.]{8,40}$ ]] || parar 'uso: ./scripts/vps.sh apagar-cliente 5571999990000 (DDI + DDD + número)'
  confirmar "Isto apaga de vez os dados de $telefone." "$telefone"
  no_banco -At -v "cliente=$telefone" -d app < infra/postgres/apagar-cliente.sql
  if [ -n "$(ler_env GOOGLE_SHEET_ID)" ]; then
    compose exec -T n8n sh /projeto/n8n/ferramentas/apagar-na-planilha.sh "$telefone"
  fi
  echo "Pronto. Os backups antigos ainda têm esses dados; somem sozinhos em $(ler_env DIAS_DE_BACKUP) dias."
}

estado() {
  compose ps --format 'table {{.Service}}\t{{.Status}}'
  echo
  echo 'Últimos backups:'
  compose exec -T backup sh -c 'ls -1t /backups/*.dump | head -n 6 | sed "s|/backups/||"'
  df -h . | awk 'NR == 2 { print "\nDisco usado: " $5 " (livre: " $4 ")" }'
}

atualizar() {
  backup
  git pull --ff-only
  compose pull
  ligar
  publicar
}

comando="${1:-ajuda}"
shift || true
case "$comando" in
  instalar | ligar | publicar | planilha | dados | whatsapp | estado | atualizar | backup | restaurar) "$comando" "$@" ;;
  apagar-cliente) apagar_cliente "$@" ;;
  desligar) compose stop ;;
  *) ajuda ;;
esac
