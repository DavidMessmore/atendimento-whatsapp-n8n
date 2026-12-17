# Escolhe de onde o bot lê o catálogo: do banco (postgres) ou da planilha
# do Google (sheets). Antes de usar sheets, rode conectar-planilha.ps1.
#
# Uso: scripts\trocar-fonte.ps1 postgres
param([Parameter(Mandatory)][ValidateSet('postgres', 'sheets')][string]$Fonte)
. (Join-Path $PSScriptRoot '_comum.ps1')

if ($Fonte -eq 'sheets' -and -not (Get-ValorEnv 'GOOGLE_SHEET_ID')) {
    throw 'Nenhuma planilha conectada ainda. Rode antes: scripts\conectar-planilha.ps1'
}
Set-ValorEnv 'DATA_SOURCE' $Fonte
Invoke-Compose up -d --wait
Write-Host "Pronto! O bot agora lê de: $Fonte"
