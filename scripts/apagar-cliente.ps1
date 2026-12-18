# Apaga os dados pessoais de um cliente (LGPD): conversa, nome, telefone e
# endereço, no banco, no histórico do n8n e na planilha, se houver.
# NÃO TEM VOLTA. Os pedidos continuam nos números, sem dizer de quem são.
#
# Uso: scripts\apagar-cliente.ps1 5571999990000   (DDI + DDD + número)
param([Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9.]{8,40}$')][string]$Telefone)
. (Join-Path $PSScriptRoot '_comum.ps1')

Write-Host "Isto apaga de vez os dados de $Telefone."
if ((Read-Host 'Para confirmar, digite o telefone de novo') -ne $Telefone) {
    Write-Host 'Não confere. Nada foi apagado.'
    return
}
Invoke-Compose cp (Join-Path $Raiz 'infra\postgres\apagar-cliente.sql') postgres:/tmp/apagar-cliente.sql
Invoke-Compose exec -T postgres psql -q -At -v ON_ERROR_STOP=1 -v "cliente=$Telefone" -U (Get-ValorEnv 'POSTGRES_USER') -d app -f /tmp/apagar-cliente.sql
if (Get-ValorEnv 'GOOGLE_SHEET_ID') {
    Invoke-Compose exec -T n8n sh /projeto/n8n/ferramentas/apagar-na-planilha.sh $Telefone
}
Write-Host 'Pronto. Se o cliente escrever de novo, começa do zero.'
