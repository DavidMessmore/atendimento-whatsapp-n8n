# Leva os workflows de n8n/workflows/*.json para dentro do n8n.
# Um workflow com o mesmo id é SUBSTITUÍDO. Se você mudou algo no editor,
# rode n8n-export.ps1 antes, para não perder.
. (Join-Path $PSScriptRoot '_comum.ps1')

$arquivos = @(Get-ChildItem -LiteralPath (Join-Path $Raiz 'n8n\workflows') -Filter *.json)
if ($arquivos.Count -eq 0) {
    Write-Host 'Ainda não há workflows em n8n\workflows. Nada a importar.'
    return
}

Invoke-Compose exec -T n8n n8n import:workflow --separate --input=/projeto/n8n/workflows
Write-Host "$($arquivos.Count) workflow(s) importado(s)."
Write-Host 'Eles entram DESLIGADOS: publique cada um pelo editor do n8n.'
