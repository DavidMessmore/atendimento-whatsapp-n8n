# Leva os workflows de n8n/workflows/*.json para dentro do n8n e publica
# (liga) todos. Também cria as credenciais: a do banco, com a senha do .env, e
# a do Google, vazia (quem põe a chave nela é o conectar-planilha.ps1).
#
# ATENÇÃO: um workflow com o mesmo id é SUBSTITUÍDO. Se você mudou algo no
# editor do n8n, rode n8n-export.ps1 antes, para não perder.
. (Join-Path $PSScriptRoot '_comum.ps1')

$arquivos = @(Get-ChildItem -LiteralPath (Join-Path $Raiz 'n8n\workflows') -Filter *.json)
if ($arquivos.Count -eq 0) {
    Write-Host 'Ainda não há workflows em n8n\workflows. Nada a importar.'
    return
}

Write-Host 'Importando (leva cerca de um minuto)...'
Invoke-Compose exec -T n8n node /projeto/n8n/ferramentas/embutir-codigo.js /projeto/n8n/workflows /projeto/n8n/code
Invoke-Compose exec -T n8n sh -c 'umask 077; f=/tmp/credencial.json; node /projeto/n8n/ferramentas/credencial-postgres.js > $f && n8n import:credentials --input=$f; r=$?; rm -f $f; exit $r' | Out-Null
# E-mail dos avisos: refeita a cada importação, com os dados SMTP do .env
Invoke-Compose exec -T n8n sh -c 'umask 077; f=/tmp/credencial.json; node /projeto/n8n/ferramentas/credencial-smtp.js > $f && n8n import:credentials --input=$f; r=$?; rm -f $f; exit $r' | Out-Null
# Só cria a do Google se ela não existir, para nunca apagar a chave verdadeira
Invoke-Compose exec -T n8n sh -c 'umask 077; f=/tmp/credencial.json; saida=$(n8n export:credentials --id=googleSheets0001 --output=$f 2>&1); r=$?; if [ $r -ne 0 ]; then case $saida in *No\ credentials\ found*) node /projeto/n8n/ferramentas/credencial-google.js --vazia > $f && n8n import:credentials --input=$f; r=$?;; esac; fi; rm -f $f; exit $r' | Out-Null
Invoke-Compose exec -T n8n n8n import:workflow --separate --input=/projeto/n8n/workflows | Out-Null

# O n8n só publica um workflow depois dos que ele chama. Então, a cada volta,
# publicamos os que não dependem de nenhum outro ainda pendente.
$pendentes = @($arquivos | ForEach-Object {
    $texto = [System.IO.File]::ReadAllText($_.FullName)
    $workflow = $texto | ConvertFrom-Json
    [pscustomobject]@{ Id = $workflow.id; Nome = $workflow.name; Texto = $texto }
})
while ($pendentes.Count -gt 0) {
    $liberados = @($pendentes | Where-Object {
        $atual = $_
        -not ($pendentes | Where-Object { $_.Id -ne $atual.Id -and $atual.Texto.Contains($_.Id) })
    })
    if ($liberados.Count -eq 0) { throw "Workflows que chamam uns aos outros em círculo: $($pendentes.Nome -join ', ')" }
    foreach ($item in $liberados) {
        Invoke-Compose exec -T n8n n8n publish:workflow "--id=$($item.Id)" | Out-Null
        Write-Host "  publicado: $($item.Nome)"
    }
    $pendentes = @($pendentes | Where-Object { $liberados.Id -notcontains $_.Id })
}

# Reinicia para as versões novas valerem já (sem isso, leva um tempinho)
Invoke-Compose restart n8n
Invoke-Compose up -d --wait
Write-Host "Pronto: $($arquivos.Count) workflow(s) no ar."
