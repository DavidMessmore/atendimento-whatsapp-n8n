# Funções usadas pelos outros scripts. Não é para rodar sozinho.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Raiz = Split-Path -Parent $PSScriptRoot
$ArquivoEnv = Join-Path $Raiz '.env'
$ArquivoCompose = Join-Path $Raiz 'infra\docker-compose.yml'

# Chama o docker compose sempre com o .env e o arquivo certos e para se der erro.
function Invoke-Compose {
    if (-not (Test-Path -LiteralPath $ArquivoEnv)) {
        throw 'Arquivo .env não encontrado. Rode antes: scripts\criar-env.ps1'
    }
    # .env de antes da Fase 5 não tem o segredo dos links: cria agora
    if (-not (Get-ValorEnv 'AVISOS_SEGREDO') -or (Get-ValorEnv 'AVISOS_SEGREDO') -eq 'gere-uma-chave-longa') {
        Set-ValorEnv 'AVISOS_SEGREDO' (New-Segredo)
    }
    & docker compose --env-file $ArquivoEnv -f $ArquivoCompose @args
    if ($LASTEXITCODE -ne 0) { throw "O comando do Docker falhou: $($args -join ' ')" }
}

# Texto aleatório e longo, para senhas e chaves.
function New-Segredo {
    $bytes = New-Object byte[] 32
    $gerador = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $gerador.GetBytes($bytes)
    $gerador.Dispose()
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

# Lê um valor do .env (ex.: Get-ValorEnv 'BUSINESS_PROFILE').
function Get-ValorEnv([string]$Nome) {
    foreach ($linha in [System.IO.File]::ReadAllLines($ArquivoEnv)) {
        if ($linha -match "^\s*$Nome\s*=(.*)$") {
            return ($Matches[1] -replace '\s+#.*$', '').Trim()
        }
    }
    return ''
}

# Troca um valor do .env, sem mexer no resto do arquivo.
function Set-ValorEnv([string]$Nome, [string]$Valor) {
    $achou = $false
    $linhas = foreach ($linha in [System.IO.File]::ReadAllLines($ArquivoEnv)) {
        if ($linha -match "^\s*$Nome\s*=") { $achou = $true; "$Nome=$Valor" } else { $linha }
    }
    if (-not $achou) { $linhas = @($linhas) + "$Nome=$Valor" }
    [System.IO.File]::WriteAllText($ArquivoEnv, (($linhas -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
}

# Executa um arquivo .sql dentro do Postgres, no banco "app".
# Tudo ou nada: se uma linha falhar, nada é gravado.
function Invoke-ArquivoSql([string]$CaminhoNoContainer) {
    Invoke-Compose exec -T postgres psql -q -1 -v ON_ERROR_STOP=1 -U (Get-ValorEnv 'POSTGRES_USER') -d app -f $CaminhoNoContainer
}
