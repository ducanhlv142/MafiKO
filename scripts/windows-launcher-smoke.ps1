# Windows CI acceptance: test official manifest parsing, hash mismatch denial,
# missing Node/npm, maliciously incomplete shims, clean install, cache reuse,
# and dependency repair using actual Start-MafiKO.bat.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-runtime.ps1')
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$hash = 'a' * 64
function Assert-Fails([scriptblock]$Action, [string]$Message) {
    $failed = $false
    try { & $Action | Out-Null } catch { $failed = $true }
    if (-not $failed) { throw $Message }
}
$manifest = "$hash  node-v24.19.0-win-x64.zip`r`n$hash  node-v24.19.0-win-arm64.zip`r`n"
$selected = Get-MafiKOArchiveInfo -Manifest $manifest -Architecture x64
if ($selected.Url -ne 'https://nodejs.org/dist/v24.19.0/node-v24.19.0-win-x64.zip' -or $selected.Sha256 -ne $hash) { throw 'Checksum manifest selection failed.' }
if ((Get-MafiKOArchiveInfo -Manifest $manifest -Architecture arm64).File -ne 'node-v24.19.0-win-arm64.zip') { throw 'ARM64 manifest selection failed.' }
Assert-Fails { Get-MafiKOArchiveInfo -Manifest "$hash  ../node-v24.19.0-win-x64.zip" -Architecture x64 } 'Accepted unexpected archive path.'
Assert-Fails { Get-MafiKOArchiveInfo -Manifest "$manifest$manifest" -Architecture x64 } 'Accepted ambiguous archive.'
Assert-Fails { Get-MafiKOArchiveInfo -Manifest "$hash  node-v25.0.0-win-x64.zip" -Architecture x64 } 'Accepted unsupported Node major.'

$testRoot = Join-Path $env:RUNNER_TEMP ('MafiKO bootstrap ' + [guid]::NewGuid().ToString('N').Substring(0,8))
[void](New-Item -ItemType Directory -Path $testRoot)
$originalPath = $env:Path
$originalLocalAppData = $env:LOCALAPPDATA
$originalOffline = $env:npm_config_offline
$originalUserProfile = $env:USERPROFILE
$serverProcess = $null
try {
    $hashTest = Join-Path $testRoot 'hash-test.zip'
    [IO.File]::WriteAllText($hashTest,'synthetic mismatch test')
    $actual = (Get-FileHash -LiteralPath $hashTest -Algorithm SHA256).Hash
    Assert-MafiKOArchiveHash -Path $hashTest -Expected $actual
    Assert-Fails { Assert-MafiKOArchiveHash -Path $hashTest -Expected $hash } 'Accepted altered archive.'

    # Remove installed Node from the child PATH and make it explicit that any
    # accidental invocation of a .cmd shim would exit before the build.
    $shim = Join-Path $testRoot 'shims'
    [void](New-Item -ItemType Directory -Path $shim)
    [IO.File]::WriteAllText((Join-Path $shim 'node.cmd'),"@echo off`r`nexit /b 91`r`n")
    [IO.File]::WriteAllText((Join-Path $shim 'npm.cmd'),"@echo off`r`nexit /b 92`r`n")
    $env:Path = "$shim;$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
    if (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue) { throw 'Test isolation failed: Node still on PATH.' }
    $env:LOCALAPPDATA = Join-Path $testRoot 'Local AppData'
    [void](New-Item -ItemType Directory -Path $env:LOCALAPPDATA)
    $env:npm_config_offline = 'false'

    & $env:ComSpec /d /c 'call Start-MafiKO.bat --check' | Tee-Object -Variable first
    if ($LASTEXITCODE -ne 0) { throw "Portable launcher failed: $LASTEXITCODE" }
    $firstText = $first -join "`n"
    foreach ($expected in @('No compatible Node.js/npm found','Node.js archive SHA-256 verified','Installed portable Node.js','Installing locked project dependencies','MafiKO check PASS')) {
        if (-not $firstText.Contains($expected)) { throw "Initial launcher skipped expected stage: $expected" }
    }
    $stamp = 'node_modules\.mafiko-install-stamp'
    if (-not (Test-Path -LiteralPath $stamp)) { throw 'Dependency fingerprint was not written.' }
    $env:npm_config_offline = 'true'
    & $env:ComSpec /d /c 'call Start-MafiKO.bat --check' | Tee-Object -Variable second
    if ($LASTEXITCODE -ne 0) { throw "Cached launcher failed: $LASTEXITCODE" }
    $secondText = $second -join "`n"
    if (-not $secondText.Contains('Using cached portable Node.js') -or -not $secondText.Contains('Locked dependencies are ready.') -or -not $secondText.Contains('MafiKO check PASS') -or $secondText.Contains('Downloading Node.js')) { throw 'Runtime or dependency cache was not reused.' }

    # Simulate partial dependency removal; launcher must repair, not silently exit.
    Remove-Item -LiteralPath 'node_modules\.bin\tsc.cmd' -Force
    & $env:ComSpec /d /c 'call Start-MafiKO.bat --check' | Tee-Object -Variable repaired
    if ($LASTEXITCODE -ne 0) { throw "Dependency repair failed: $LASTEXITCODE" }
    if (-not (($repaired -join "`n").Contains('Installing locked project dependencies')) -or -not (Test-Path -LiteralPath 'node_modules\.bin\tsc.cmd')) { throw 'Missing dependency was not repaired.' }
    # Exercise the ordinary double-click mode, not only --check. Use a
    # synthetic home and stop only the CI process tree after the health probe.
    $env:USERPROFILE = Join-Path $testRoot 'synthetic home'
    [void](New-Item -ItemType Directory -Path $env:USERPROFILE)
    $stdout = Join-Path $testRoot 'server.stdout.log'
    $stderr = Join-Path $testRoot 'server.stderr.log'
    $serverProcess = Start-Process -FilePath $env:ComSpec -ArgumentList '/d /c "call Start-MafiKO.bat"' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $ready = $false
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        $serverProcess.Refresh()
        if ($serverProcess.HasExited) { break }
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8000/api/v1/health' -Headers @{'X-MafiKO-Client'='1'} -TimeoutSec 2
            $health = $response.Content | ConvertFrom-Json
            if ($health.service -eq 'mafiko-local' -and $health.state -eq 'ready' -and (Get-Content -LiteralPath $stdout -Raw).Contains('MafiKO is ready: http://127.0.0.1:8000')) {
                $ready = $true
                break
            }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) {
        Get-Content -LiteralPath $stdout -ErrorAction SilentlyContinue | Out-Host
        Get-Content -LiteralPath $stderr -ErrorAction SilentlyContinue | Out-Host
        throw 'Normal launcher did not keep the local server running.'
    }
    Write-Host 'Windows one-click bootstrap smoke PASS: real download/checksum/install, shims, cache, offline dependency repair, normal server startup.'
} finally {
    if ($serverProcess -and -not $serverProcess.HasExited) {
        & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $serverProcess.Id /T /F | Out-Host
    }
    $env:USERPROFILE = $originalUserProfile
    $env:Path = $originalPath
    $env:LOCALAPPDATA = $originalLocalAppData
    $env:npm_config_offline = $originalOffline
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}
