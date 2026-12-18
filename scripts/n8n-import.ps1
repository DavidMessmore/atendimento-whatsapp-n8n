# Leva os workflows de n8n/workflows/*.json para dentro do n8n e publica
# (liga) todos. Também cria as credenciais: a do banco, com a senha do .env, e
# a do Google, vazia (quem põe a chave nela é o conectar-planilha.ps1).
#
# ATENÇÃO: um workflow com o mesmo id é SUBSTITUÍDO. Se você mudou algo no
# editor do n8n, rode n8n-export.ps1 antes, para não perder.
. (Join-Path $PSScriptRoot '_comum.ps1')

$arquivos = @(Get-ChildItem -LiteralPath (Join-Path $Raiz 'n8n\workflows') -Filter *.json)
if ($arquivos.Count -eq 0) {
    Write-Host 'Ainda não há workflows em n8n\workflows. Nada a importar.'
    return
}

Write-Host 'Importando (leva cerca de um minuto)...'
# Tabelas novas primeiro: os workflows contam com elas
Invoke-Compose cp (Join-Path $Raiz 'infra\postgres\schema.sql') postgres:/tmp/schema.sql
Invoke-ArquivoSql '/tmp/schema.sql'
Invoke-Compose exec -T n8n node /projeto/n8n/ferramentas/embutir-codigo.js /projeto/n8n/workflows /projeto/n8n/code
Invoke-Compose exec -T n8n sh /projeto/n8n/ferramentas/publicar.sh

# Reinicia para as versões novas valerem já (sem isso, leva um tempinho)
Invoke-Compose restart n8n
Invoke-Compose up -d --wait
Write-Host "Pronto: $($arquivos.Count) workflow(s) no ar."
