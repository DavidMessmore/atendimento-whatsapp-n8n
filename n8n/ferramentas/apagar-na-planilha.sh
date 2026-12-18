#!/bin/sh
# Pega a chave do Google guardada no n8n e chama o apagar-na-planilha.js.
# Roda dentro do container do n8n. Uso: sh apagar-na-planilha.sh <telefone>
set -eu
umask 077
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
n8n export:credentials --id=googleSheets0001 --decrypted --output="$tmp/google.json" > "$tmp/saida" 2>&1 || { echo 'Não achei a chave do Google no n8n.'; exit 1; }
node /projeto/n8n/ferramentas/apagar-na-planilha.js "$tmp/google.json" "$1"
