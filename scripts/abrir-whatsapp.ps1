# Abre o túnel (o caminho da internet até o bot neste PC) e avisa o endereço
# à Meta. Rode sempre que ligar o PC, porque o endereço muda.
#
# Uso: scripts\abrir-whatsapp.ps1
#      scripts\abrir-whatsapp.ps1 -Fechar
param([switch]$Fechar)
. (Join-Path $PSScriptRoot '_comum.ps1')

if ($Fechar) {
    Invoke-Compose --profile tunnel stop cloudflared porteiro
    Write-Host 'Túnel fechado: o bot não recebe mais mensagens do WhatsApp.'
    return
}
if (-not (Get-ValorEnv 'WHATSAPP_APP_SECRET')) { throw 'WhatsApp ainda não conectado. Rode antes: scripts\conectar-whatsapp.ps1' }

Invoke-Compose --profile tunnel up -d --wait n8n
Invoke-Compose --profile tunnel up -d --force-recreate porteiro cloudflared
Write-Host 'Abrindo o túnel...'
$endereco = ''
for ($i = 0; $i -lt 30 -and -not $endereco; $i++) {
    Start-Sleep -Seconds 2
    $log = (Invoke-Compose --profile tunnel logs --no-log-prefix cloudflared) -join "`n"
    if ($log -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $endereco = $Matches[0] }
}
if (-not $endereco) { throw 'O túnel não abriu. Confira a internet e rode de novo.' }

Invoke-Compose exec -T n8n node /projeto/n8n/ferramentas/whatsapp-meta.js webhook $endereco
Write-Host ''
Write-Host 'Pronto! Mande "oi" para o número de teste pelo seu celular.'
Write-Host 'O bot responde enquanto este PC estiver ligado. Para fechar: scripts\abrir-whatsapp.ps1 -Fechar'
