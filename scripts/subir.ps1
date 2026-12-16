# Liga o projeto: sobe os containers, espera ficarem prontos e cria as
# tabelas que faltarem. Pode rodar de novo sem medo: não apaga dados.
. (Join-Path $PSScriptRoot '_comum.ps1')

$perfil = Get-ValorEnv 'BUSINESS_PROFILE'
if (-not (Test-Path -LiteralPath (Join-Path $Raiz "config\negocios\$perfil\negocio.json"))) {
    throw "Perfil '$perfil' não encontrado em config\negocios. Confira BUSINESS_PROFILE no .env."
}

Invoke-Compose up -d --wait
Invoke-Compose cp (Join-Path $Raiz 'infra\postgres\schema.sql') postgres:/tmp/schema.sql
Invoke-ArquivoSql '/tmp/schema.sql'

Write-Host ''
Write-Host "Pronto! Perfil ativo: $perfil"
Write-Host 'n8n:      http://localhost:5680'
Write-Host 'Postgres: 127.0.0.1:5434 (banco "app")'
