# Roda os testes automáticos: as regras do bot (JavaScript) e as do banco (SQL).
# Usa um banco separado, criado e apagado aqui. Não manda mensagem para ninguém.
. (Join-Path $PSScriptRoot '_comum.ps1')

Write-Host 'Regras do bot...'
# Num container à parte, que some no fim: os testes leem também os dados de exemplo
$exemplos = (Join-Path $Raiz 'dados\exemplos') + ':/projeto/dados/exemplos:ro'
Invoke-Compose run --rm --no-deps -T -v $exemplos --entrypoint sh n8n -c 'node --test --test-reporter=dot /projeto/n8n/code/*.test.js'

Write-Host 'Regras do banco...'
$usuario = Get-ValorEnv 'POSTGRES_USER'
$pasta = Join-Path $Raiz 'infra\postgres'
Invoke-Compose cp (Join-Path $pasta 'schema.sql') postgres:/tmp/schema.sql
Invoke-Compose cp (Join-Path $pasta 'testes.sql') postgres:/tmp/testes.sql
Invoke-Compose exec -T postgres dropdb -U $usuario --if-exists teste_das_regras
Invoke-Compose exec -T postgres createdb -U $usuario teste_das_regras
try {
    Invoke-Compose exec -T postgres psql -q -1 -v ON_ERROR_STOP=1 -U $usuario -d teste_das_regras -f /tmp/schema.sql
    Invoke-Compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U $usuario -d teste_das_regras -f /tmp/testes.sql
} finally {
    Invoke-Compose exec -T postgres dropdb -U $usuario --if-exists teste_das_regras
}
Write-Host 'Tudo certo.'
