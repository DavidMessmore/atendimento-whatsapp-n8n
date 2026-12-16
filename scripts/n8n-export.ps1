# Salva os workflows do n8n em n8n/workflows/*.json, prontos para o Git.
# A limpeza (ferramentas/limpar-export.js) tira dados pessoais e de teste.
. (Join-Path $PSScriptRoot '_comum.ps1')

Invoke-Compose exec -T n8n sh -c 'rm -f /tmp/workflows-export/*.json; mkdir -p /tmp/workflows-export'
Invoke-Compose exec -T n8n n8n export:workflow --backup --output=/tmp/workflows-export/
Invoke-Compose exec -T n8n node /projeto/n8n/ferramentas/limpar-export.js /tmp/workflows-export /projeto/n8n/workflows
