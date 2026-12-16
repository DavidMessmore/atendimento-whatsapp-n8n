# Cria o .env a partir do .env.example, já com senhas aleatórias.
# Rode uma vez só. Se o .env já existir, ele não é alterado.
. (Join-Path $PSScriptRoot '_comum.ps1')

if (Test-Path -LiteralPath $ArquivoEnv) {
    Write-Host 'O .env já existe. Nada foi alterado.'
    return
}

function New-Segredo {
    $bytes = New-Object byte[] 32
    $gerador = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $gerador.GetBytes($bytes)
    $gerador.Dispose()
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

$texto = [System.IO.File]::ReadAllText((Join-Path $Raiz '.env.example'))
$texto = $texto.Replace('troque-esta-senha', (New-Segredo))
$texto = $texto.Replace('gere-uma-chave-longa', (New-Segredo))
$texto = $texto.Replace('gere-um-texto-aleatorio', (New-Segredo))
$texto = $texto -replace '(?s)^# =+.*?# =+\r?\n', "# Configuração deste computador. NÃO compartilhe nem coloque no Git.`n"

[System.IO.File]::WriteAllText($ArquivoEnv, $texto, (New-Object System.Text.UTF8Encoding $false))
Write-Host 'Arquivo .env criado com senhas aleatórias.'
Write-Host 'Guarde uma cópia dele em lugar seguro (ex.: gerenciador de senhas).'
