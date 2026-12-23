# Liga o bot ao WhatsApp (Cloud API da Meta). Passo a passo em docs/CONECTAR.md.
# Pergunta os 4 dados, confere com a Meta e só então guarda no .env.
# Depois chama o abrir-whatsapp.ps1.
. (Join-Path $PSScriptRoot '_comum.ps1')

# O que for segredo aparece como ***** enquanto você cola
function Read-Dado([string]$Pergunta, [switch]$Segredo) {
    if (-not $Segredo) { return (Read-Host $Pergunta).Trim() }
    $seguro = Read-Host $Pergunta -AsSecureString
    return (New-Object System.Net.NetworkCredential('', $seguro)).Password.Trim()
}

Write-Host 'Cole cada dado e aperte Enter. Os dois segredos não aparecem na tela.'
$dados = [ordered]@{
    WHATSAPP_PHONE_NUMBER_ID     = Read-Dado '1/4 Identificação do número de telefone (Phone number ID)'
    WHATSAPP_BUSINESS_ACCOUNT_ID = Read-Dado '2/4 Identificação da conta do WhatsApp Business'
    WHATSAPP_ACCESS_TOKEN        = Read-Dado '3/4 Token de acesso' -Segredo
    WHATSAPP_APP_SECRET          = Read-Dado '4/4 Chave secreta do app' -Segredo
}
foreach ($nome in $dados.Keys) {
    if ($dados[$nome] -notmatch '^[A-Za-z0-9_-]+$') { throw "$nome está vazio ou tem algo a mais. Rode de novo e cole só o valor." }
}

Write-Host 'Conferindo com a Meta...'
($dados | ConvertTo-Json) | & docker compose --env-file $ArquivoEnv -f $ArquivoCompose exec -T n8n node /projeto/n8n/ferramentas/whatsapp-meta.js conferir
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Nada foi mudado.'
    exit 1
}
foreach ($nome in $dados.Keys) { Set-ValorEnv $nome $dados[$nome] }
Invoke-Compose up -d --wait
& (Join-Path $PSScriptRoot 'abrir-whatsapp.ps1')
