# Desliga o projeto. Os dados continuam guardados para a próxima vez.
. (Join-Path $PSScriptRoot '_comum.ps1')

Invoke-Compose --profile tunnel stop
Write-Host 'Projeto parado. Para ligar de novo: scripts\subir.ps1'
