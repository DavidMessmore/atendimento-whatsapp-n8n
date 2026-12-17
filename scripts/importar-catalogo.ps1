# Coloca catálogo, respostas e agenda (CSV ou Excel) no Postgres.
# ATENÇÃO: substitui o que estava nessas tabelas. Se houver qualquer erro
# nos arquivos, nada muda. Solicitações de clientes nunca são tocadas.
#
# Uso:  scripts\importar-catalogo.ps1                      (exemplo do perfil ativo)
#       scripts\importar-catalogo.ps1 -Pasta C:\minha\pasta       (com os 3 CSVs)
#       scripts\importar-catalogo.ps1 -Excel C:\minha\planilha.xlsx (com as 3 abas)
param([string]$Pasta, [string]$Excel)
. (Join-Path $PSScriptRoot '_comum.ps1')

if ($Pasta -and $Excel) { throw 'Use -Pasta ou -Excel, não os dois.' }
if (-not $Pasta) {
    $Pasta = Join-Path $Raiz "dados\exemplos\$(Get-ValorEnv 'BUSINESS_PROFILE')"
}

$Tabelas = [ordered]@{
    catalogo  = 'id', 'nome', 'categoria', 'preco', 'unidade', 'disponivel', 'descricao', 'alergenicos_ou_obs', 'antecedencia_horas', 'ordem'
    respostas = 'pergunta_curta', 'resposta', 'ordem'
    agenda    = 'servico', 'dia_semana', 'hora_inicio', 'hora_fim', 'intervalo_min', 'capacidade'
}

function ConvertTo-Preco([string]$Valor, [string]$Onde) {
    $v = $Valor -replace '[R$\s]', ''
    # Formato brasileiro: 1.234,50 -> 1234.50
    if ($v.Contains(',')) { $v = $v.Replace('.', '').Replace(',', '.') }
    if ($v -notmatch '^\d+(\.\d{1,2})?$') { throw "${Onde}: preço inválido '$Valor'" }
    return $v
}

function ConvertTo-SimNao([string]$Valor, [string]$Onde) {
    switch -Regex ($Valor.Trim()) {
        '^(sim|s|true|verdadeiro|1)$' { return 'true' }
        '^(não|nao|n|false|falso|0)$' { return 'false' }
    }
    throw "${Onde}: use 'sim' ou 'não' em disponivel (veio '$Valor')"
}

$temp = Join-Path ([System.IO.Path]::GetTempPath()) ("catalogo-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    if ($Excel) {
        if (-not (Test-Path -LiteralPath $Excel -PathType Leaf)) { throw "Arquivo não encontrado: $Excel" }
        $Pasta = Join-Path $temp 'excel'
        Invoke-Compose cp (Resolve-Path -LiteralPath $Excel).ProviderPath n8n:/tmp/importar.xlsx
        Invoke-Compose exec -T n8n node /projeto/n8n/ferramentas/excel-para-csv.js /tmp/importar.xlsx /tmp/importar-excel
        Invoke-Compose cp n8n:/tmp/importar-excel $Pasta
        Invoke-Compose exec -T -u root n8n rm -rf /tmp/importar.xlsx /tmp/importar-excel
    }
    $sql = @()
    $contagem = @()
    foreach ($tabela in $Tabelas.Keys) {
        $colunas = $Tabelas[$tabela]
        $arquivo = Join-Path $Pasta "$tabela.csv"
        if (-not (Test-Path -LiteralPath $arquivo)) { throw "Arquivo não encontrado: $arquivo" }

        # O Excel em português separa as colunas com ";" em vez de ","
        $cabecalho = [string](Get-Content -LiteralPath $arquivo -TotalCount 1 -Encoding UTF8)
        $separador = if ($cabecalho.Contains(';')) { ';' } else { ',' }
        $nomes = $cabecalho.Split($separador) | ForEach-Object { $_.Trim().Trim('"') }
        $faltando = @($colunas | Where-Object { $nomes -notcontains $_ })
        if ($faltando) { throw "$tabela.csv: faltam as colunas $($faltando -join ', ')" }

        $linhas = @(Import-Csv -LiteralPath $arquivo -Delimiter $separador -Encoding UTF8)
        $numero = 1
        $saida = @($colunas -join ',')
        foreach ($linha in $linhas) {
            $numero++
            $onde = "$tabela.csv, linha $numero"
            $valores = foreach ($coluna in $colunas) {
                $valor = ([string]$linha.$coluna).Trim()
                # Acento quebrado = arquivo salvo fora do formato UTF-8
                if ($valor.Contains([char]0xFFFD)) { throw "${onde}: salve o arquivo como 'CSV UTF-8'" }
                if ($coluna -eq 'preco') { $valor = ConvertTo-Preco $valor $onde }
                if ($coluna -eq 'disponivel') { $valor = ConvertTo-SimNao $valor $onde }
                if ($valor -eq '') {
                    if ($coluna -in 'ordem', 'antecedencia_horas') { '0' }
                    elseif ($coluna -in 'descricao', 'alergenicos_ou_obs') { '' }
                    else { throw "${onde}: a coluna '$coluna' está vazia" }
                }
                else { '"' + $valor.Replace('"', '""') + '"' }
            }
            $saida += $valores -join ','
        }
        [System.IO.File]::WriteAllText((Join-Path $temp "$tabela.csv"), (($saida -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))

        $sql += "DELETE FROM $tabela;"
        $sql += "\copy $tabela ($($colunas -join ', ')) FROM '/tmp/importar/$tabela.csv' WITH (FORMAT csv, HEADER true)"
        $contagem += "${tabela}: $($linhas.Count)"
    }
    [System.IO.File]::WriteAllText((Join-Path $temp 'importar.sql'), (($sql -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))

    Invoke-Compose exec -T postgres mkdir -p /tmp/importar
    Invoke-Compose cp "$temp\." postgres:/tmp/importar
    Invoke-ArquivoSql '/tmp/importar/importar.sql'
    Write-Host "Importado. Linhas por tabela: $($contagem -join ' | ')"
}
finally {
    Remove-Item -LiteralPath $temp -Recurse -Force
}
