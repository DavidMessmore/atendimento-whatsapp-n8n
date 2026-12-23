# Liga o bot a uma planilha do Google. O passo a passo está em docs/CONECTAR.md.
# Primeiro confere tudo; se houver problema, explica e não muda nada.
#
# Uso: scripts\conectar-planilha.ps1 -Chave C:\caminho\chave.json -Planilha "https://docs.google.com/spreadsheets/d/..."
#
# A chave vai direto para o n8n, que a guarda embaralhada. Ela não é copiada
# para a pasta do projeto.
param(
    [Parameter(Mandatory)][string]$Chave,
    [Parameter(Mandatory)][string]$Planilha
)
. (Join-Path $PSScriptRoot '_comum.ps1')

if (-not (Test-Path -LiteralPath $Chave -PathType Leaf)) { throw "Arquivo da chave não encontrado: $Chave" }
$id = if ($Planilha -match '/d/([\w-]{20,})') { $Matches[1] } else { $Planilha.Trim() }
if ($id -notmatch '^[\w-]{20,}$') { throw 'Não achei o ID da planilha. Cole o link inteiro, entre aspas.' }
$json = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $Chave).ProviderPath)

Write-Host 'Conferindo o acesso e os dados da planilha...'
$json | & docker compose --env-file $ArquivoEnv -f $ArquivoCompose exec -T n8n node /projeto/n8n/ferramentas/conferir-planilha.js $id
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Nada foi mudado: o bot continua com os dados de antes.'
    exit 1
}

$json | & docker compose --env-file $ArquivoEnv -f $ArquivoCompose exec -T n8n sh -c 'umask 077; f=/tmp/credencial.json; node /projeto/n8n/ferramentas/credencial-google.js > $f && n8n import:credentials --input=$f; r=$?; rm -f $f; exit $r' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'O n8n não aceitou a credencial. Nada mais foi mudado.' }

Set-ValorEnv 'GOOGLE_SHEET_ID' $id
Set-ValorEnv 'DATA_SOURCE' 'sheets'
Invoke-Compose up -d --wait
Write-Host ''
Write-Host 'Pronto! O bot agora lê a planilha. Para voltar ao banco: scripts\trocar-fonte.ps1 postgres'
