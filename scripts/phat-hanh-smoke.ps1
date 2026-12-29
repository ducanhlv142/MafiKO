# Windows CI acceptance for Phat-hanh.bat: a folder with spaces and Vietnamese letters, no
# installed Node.js, first publish, update and broken source. Cloudflare is synthetic.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
# "Thu muc co dau" with its accents; built from code points because this file stays ASCII.
$folder = 'Th' + [char]0x01B0 + ' m' + [char]0x1EE5 + 'c c' + [char]0x00F3 + ' d' + [char]0x1EA5 + 'u'
$testRoot = Join-Path $env:RUNNER_TEMP ($folder + ' ' + [guid]::NewGuid().ToString('N').Substring(0,8))
$copy = Join-Path $testRoot 'MafiKO web'
[void](New-Item -ItemType Directory -Path $testRoot)
& git clone --quiet --no-hardlinks $root $copy
if ($LASTEXITCODE -ne 0) { throw 'Could not copy the repository.' }
$bytes = [IO.File]::ReadAllText((Join-Path $copy 'Phat-hanh.bat'))
if ($bytes.Replace("`r`n",'').Contains("`n")) { throw 'Phat-hanh.bat must be checked out with CRLF.' }

$env:Path = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
if (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue) { throw 'Test isolation failed: Node still on PATH.' }
$env:LOCALAPPDATA = Join-Path $testRoot 'Local AppData'
[void](New-Item -ItemType Directory -Path $env:LOCALAPPDATA)
$env:MAFIKO_TEST_BAT = Join-Path $copy 'Phat-hanh.bat'

# Called from another folder, like a double click; the closing key press comes from nul.
function Invoke-Publish([string]$Options, [int]$Expected, [string[]]$Texts) {
    Set-Location -LiteralPath $env:SystemRoot
    & $env:ComSpec /d /c "call ""%MAFIKO_TEST_BAT%"" $Options <nul" | Tee-Object -Variable lines | Out-Host
    $code = $LASTEXITCODE
    $text = $lines -join "`n"
    if ($code -ne $Expected) { throw "Expected exit code $Expected, observed $code." }
    foreach ($item in $Texts) { if (-not $text.Contains($item)) { throw "Missing output: $item" } }
    return $text
}
$mock = $null
try {
    [void](Invoke-Publish '--kiem-tra' 0 @('Node.js archive SHA-256 verified','Release package PASS','Phat-hanh check PASS'))

    $log = Join-Path $testRoot 'mock.log'
    $mock = Start-Process -FilePath $node -ArgumentList "`"$(Join-Path $PSScriptRoot 'cloudflare-mock.mjs')`"" -RedirectStandardOutput $log -PassThru -WindowStyle Hidden
    Start-Sleep -Seconds 3
    $env:CLOUDFLARE_API_BASE_URL = 'http://127.0.0.1:8787/client/v4'
    $env:CLOUDFLARE_API_TOKEN = 'synthetic'
    $link = 'https://mafiko.thu-nghiem.workers.dev'
    [void](Invoke-Publish '' 0 @('Synthetic account', "$link/welcome.html"))
    $update = Invoke-Publish '' 0 @($link)
    if ($update.Contains("$link/welcome.html")) { throw 'An update must not repeat the first-time instructions.' }

    $before = @(Get-Content -LiteralPath $log).Count
    [IO.File]::AppendAllText((Join-Path $copy 'src\domain\finance\money.ts'), "`nconst broken: number = 'text';`n")
    [void](Invoke-Publish '' 1 @('error TS2322'))
    if (@(Get-Content -LiteralPath $log).Count -ne $before) { throw 'A failed build contacted Cloudflare.' }
    if (Test-Path -LiteralPath (Join-Path $copy 'dist\mobile-deploy')) { throw 'A failed build left an older package behind.' }
    Write-Host 'Phat-hanh smoke PASS: accented path, portable Node.js, first publish, update, broken build. Nothing real was published.'
} finally {
    if ($mock -and -not $mock.HasExited) { Stop-Process -Id $mock.Id -Force }
    Set-Location -LiteralPath $root
}
# The last launcher run fails on purpose; do not pass its exit code on to CI.
exit 0
