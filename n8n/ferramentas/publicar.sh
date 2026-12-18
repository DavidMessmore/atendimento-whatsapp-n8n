#!/bin/sh
# Cria as credenciais, importa os workflows e publica (liga) todos.
# Roda DENTRO do container do n8n; quem chama é o n8n-import.ps1 (PC) ou o
# vps.sh publicar (servidor). Depois, o n8n precisa ser reiniciado.
set -eu
umask 077
cd /projeto/n8n
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Banco e e-mail: refeitas sempre, com os dados do .env
for nome in postgres smtp; do
  node "ferramentas/credencial-$nome.js" > "$tmp/credencial.json"
  n8n import:credentials --input="$tmp/credencial.json" > "$tmp/saida" 2>&1 || { cat "$tmp/saida"; exit 1; }
done
# Google: só cria (vazia) se não existir, para nunca apagar a chave verdadeira
if ! n8n export:credentials --id=googleSheets0001 --output="$tmp/google.json" > "$tmp/saida" 2>&1; then
  grep -q 'No credentials found' "$tmp/saida" || { cat "$tmp/saida"; exit 1; }
  node ferramentas/credencial-google.js --vazia > "$tmp/credencial.json"
  n8n import:credentials --input="$tmp/credencial.json" > "$tmp/saida" 2>&1 || { cat "$tmp/saida"; exit 1; }
fi

n8n import:workflow --separate --input=workflows > "$tmp/saida" 2>&1 || { cat "$tmp/saida"; exit 1; }
node ferramentas/ordem-de-publicacao.js workflows > "$tmp/ordem"
while read -r id nome; do
  if ! n8n publish:workflow --id="$id" > "$tmp/saida" 2>&1 < /dev/null || grep -qiE 'cannot|error' "$tmp/saida"; then
    echo "Não consegui publicar $nome:"
    cat "$tmp/saida"
    exit 1
  fi
  echo "  publicado: $nome"
done < "$tmp/ordem"
