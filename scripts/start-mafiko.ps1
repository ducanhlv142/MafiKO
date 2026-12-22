param([ValidateSet('start','check','ai')][string]$Mode = 'start')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-runtime.ps1')
$projectRoot = Split-Path -Parent $PSScriptRoot
$lock = $null
$exitCode = 0

function Install-MafiKODependencies {
    param([object]$Runtime, [string]$StampPath, [string]$Fingerprint)
    Write-Host 'Installing locked project dependencies (npm ci)...'
    & $Runtime.Node $Runtime.Npm ci --include=dev --prefer-offline --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Check the Internet connection, disk space and npm error above; then relaunch.' }
    [IO.File]::WriteAllText($StampPath, $Fingerprint)
}

try {
    Set-Location -LiteralPath $projectRoot
    Write-Host ''
    Write-Host '==========================================='
    Write-Host '  MafiKO - Personal Finance Workspace'
    Write-Host '==========================================='
    Write-Host ''
    if (-not (Test-Path -LiteralPath 'package-lock.json' -PathType Leaf)) { throw 'package-lock.json missing. Extract the complete MafiKO project and relaunch.' }
    # Serialize builds in one checkout; an OS file handle releases on exit or crash.
    try {
        $lock = [IO.File]::Open((Join-Path $projectRoot '.mafiko-launch.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    } catch { throw 'MafiKO is already starting/running in this folder, or the folder is not writable. Close its old window or use a writable folder.' }

    Write-Host '[1/4] Checking Node.js and npm...'
    $runtime = Resolve-MafiKORuntime -ProjectRoot $projectRoot
    # npm lifecycle scripts must see the same verified node.exe, scoped to this process.
    $env:PATH = (Split-Path -Parent $runtime.Node) + ';' + $env:PATH
    $lockHash = (Get-FileHash -LiteralPath 'package-lock.json' -Algorithm SHA256).Hash
    $fingerprint = "$lockHash|$($runtime.Version)|$($runtime.NpmVersion)|$($runtime.Architecture)"
    $stampPath = Join-Path $projectRoot 'node_modules\.mafiko-install-stamp'
    $dependencyFiles = @('node_modules\.bin\tsc.cmd','node_modules\exceljs\dist\exceljs.min.js','node_modules\vitest\vitest.mjs','node_modules\rolldown\dist\utils-index.mjs')
    $missing = @($dependencyFiles | Where-Object { -not (Test-Path -LiteralPath $_ -PathType Leaf) })
    $cached = $missing.Count -eq 0 -and (Test-Path -LiteralPath $stampPath -PathType Leaf) -and ([IO.File]::ReadAllText($stampPath) -eq $fingerprint)
    Write-Host '[2/4] Checking project dependencies...'
    if ($cached) { Write-Host 'Locked dependencies are ready.' }
    else { Install-MafiKODependencies -Runtime $runtime -StampPath $stampPath -Fingerprint $fingerprint }

    Write-Host '[3/4] Building MafiKO...'
    & $runtime.Node $runtime.Npm run build
    if ($LASTEXITCODE -ne 0 -and $cached) {
        Write-Host 'Cached build failed. Repairing locked dependencies once, then retrying build.'
        Install-MafiKODependencies -Runtime $runtime -StampPath $stampPath -Fingerprint $fingerprint
        & $runtime.Node $runtime.Npm run build
    }
    if ($LASTEXITCODE -ne 0) { throw 'Build failed. See the compiler/build error above; no finance data was changed.' }

    if ($Mode -eq 'check') { Write-Host '[4/4] MafiKO check PASS. Server not started.' }
    else {
        $env:PORT = '8000'
        $serverArgs = @('scripts\serve.mjs','--open')
        if ($Mode -eq 'ai') { $serverArgs += '--experimental-ai' }
        Write-Host '[4/4] Starting MafiKO at http://127.0.0.1:8000'
        Write-Host 'Keep this window open. Press Ctrl+C to stop.'
        & $runtime.Node @serverArgs
        if ($LASTEXITCODE -ne 0) { throw 'MafiKO server exited with an error. If port 8000 is in use, stop the old server first.' }
    }
} catch {
    $exitCode = 1
    Write-Host "MafiKO startup failed: $($_.Exception.Message)" -ForegroundColor Red
} finally {
    if ($lock) { $lock.Dispose() }
}
exit $exitCode
