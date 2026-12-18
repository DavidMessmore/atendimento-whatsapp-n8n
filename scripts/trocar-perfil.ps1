# Troca o negócio que o bot atende: uma pasta de config\negocios.
# Exemplos prontos: padaria (pedido), restaurante (pedido + reserva de mesa)
# e salao (agendamento).
#
# Uso:  scripts\trocar-perfil.ps1 restaurante
#       scripts\trocar-perfil.ps1 restaurante -ComExemplo
#
# -ComExemplo também coloca no banco os dados de exemplo do perfil. ATENÇÃO:
# substitui o catálogo, as respostas e a agenda que estão no banco.
param([Parameter(Mandatory)][string]$Perfil, [switch]$ComExemplo)
. (Join-Path $PSScriptRoot '_comum.ps1')

if (-not (Test-Path -LiteralPath (Join-Path $Raiz "config\negocios\$Perfil\negocio.json"))) {
    throw "Perfil '$Perfil' não encontrado em config\negocios."
}
Set-ValorEnv 'BUSINESS_PROFILE' $Perfil
Invoke-Compose up -d --wait

if ($ComExemplo) {
    & (Join-Path $PSScriptRoot 'importar-catalogo.ps1')
}
if ((Get-ValorEnv 'DATA_SOURCE') -eq 'sheets') {
    Write-Host 'Atenção: o bot continua lendo a planilha do Google (DATA_SOURCE=sheets).'
    Write-Host 'Para usar os dados de exemplo deste perfil: scripts\trocar-fonte.ps1 postgres'
}
Write-Host "Pronto! Perfil ativo: $Perfil"
