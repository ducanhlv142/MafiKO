# MafiKO bootstrap: Windows PowerShell 5.1, no administrator or global installs.
function Get-MafiKONativeArchitecture {
    $architecture = $env:PROCESSOR_ARCHITEW6432
    if (-not $architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
    switch ($architecture) {
        'AMD64' { return 'x64' }
        'ARM64' { return 'arm64' }
        default { throw "Automatic Node.js installation requires 64-bit Windows (x64 or ARM64). Found $architecture." }
    }
}

function Get-MafiKOArchiveInfo {
    param([string]$Manifest, [ValidateSet('x64','arm64')][string]$Architecture)
    $pattern = '^(?<hash>[0-9a-fA-F]{64})[ \t]+\*?(?<file>node-v(?<version>24\.\d+\.\d+)-win-' + $Architecture + '\.zip)$'
    $entries = [regex]::Matches($Manifest.Replace("`r",""), $pattern, [System.Text.RegularExpressions.RegexOptions]::Multiline)
    if ($entries.Count -ne 1) { throw 'Official Node.js checksum manifest did not contain exactly one expected Windows ZIP.' }
    $match = $entries[0]
    $file = $match.Groups['file'].Value
    $version = $match.Groups['version'].Value
    return [pscustomobject]@{
        File = $file
        Version = $version
        Sha256 = $match.Groups['hash'].Value.ToLowerInvariant()
        Url = "https://nodejs.org/dist/v$version/$file"
    }
}

function Assert-MafiKOArchiveHash {
    param([string]$Path, [string]$Expected)
    if ($Expected -notmatch '^[0-9a-fA-F]{64}$') { throw 'Invalid checksum format.' }
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    if ($actual -ne $Expected) { throw 'Node.js ZIP SHA-256 mismatch. Download discarded; no downloaded executable was started.' }
}

function Get-MafiKORuntime {
    param([string]$NodePath, [string]$ProjectRoot)
    if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf)) { return $null }
    $nodeDirectory = Split-Path -Parent $NodePath
    $npmCli = Join-Path $nodeDirectory 'node_modules\npm\bin\npm-cli.js'
    if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) { return $null }
    try {
        & $NodePath (Join-Path $ProjectRoot 'scripts\check-runtime.mjs') | Out-Host
        if ($LASTEXITCODE -ne 0) { return $null }
        $npmVersion = & $NodePath $npmCli --version
        if ($LASTEXITCODE -ne 0 -or "$npmVersion" -notmatch '^\d+\.\d+\.\d+') { return $null }
        $nodeInfo = & $NodePath -p "process.version + '|' + process.arch"
        if ($LASTEXITCODE -ne 0) { return $null }
        $parsed = [regex]::Match("$nodeInfo", '^(v(?:22|24)\.\d+\.\d+)\|(x64|arm64|ia32)$')
        if (-not $parsed.Success) { return $null }
        return [pscustomobject]@{ Node = $NodePath; Npm = $npmCli; Version = $parsed.Groups[1].Value; NpmVersion = "$npmVersion"; Architecture = $parsed.Groups[2].Value }
    } catch {
        Write-Host "Runtime probe failed: $($_.Exception.Message)"
        return $null
    }
}

function Find-MafiKOPortableRuntime {
    param([string]$CacheRoot, [string]$Architecture, [string]$ProjectRoot)
    if (-not (Test-Path -LiteralPath $CacheRoot -PathType Container)) { return $null }
    $pattern = '^node-v(24\.\d+\.\d+)-win-' + $Architecture + '-[0-9a-f]{12}$'
    $candidates = @(Get-ChildItem -LiteralPath $CacheRoot -Directory |
        Where-Object { $_.Name -match $pattern -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
        Sort-Object { [version]([regex]::Match($_.Name, $pattern).Groups[1].Value) } -Descending)
    foreach ($candidate in $candidates) {
        $runtime = Get-MafiKORuntime -NodePath (Join-Path $candidate.FullName 'node.exe') -ProjectRoot $ProjectRoot
        if ($runtime -and $runtime.Architecture -eq $Architecture) { return $runtime }
    }
    return $null
}

function Install-MafiKOPortableRuntime {
    param([string]$CacheRoot, [string]$Architecture, [string]$ProjectRoot)
    [void](New-Item -ItemType Directory -Path $CacheRoot -Force)
    $id = [guid]::NewGuid().ToString('N').Substring(0,12)
    $stage = Join-Path $CacheRoot "download-$id"
    [void](New-Item -ItemType Directory -Path $stage)
    try {
        # Keep HTTPS certificate checks enabled; force TLS 1.2 availability on PS 5.1.
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Write-Host 'Fetching official Node.js 24 LTS checksum manifest...'
        $oldProgress = $ProgressPreference
        $ProgressPreference = 'SilentlyContinue'
        try {
            $manifest = (Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt' -TimeoutSec 60 -MaximumRedirection 0).Content
            if ($manifest -is [byte[]]) { $manifest = [Text.Encoding]::ASCII.GetString($manifest) }
            $archive = Get-MafiKOArchiveInfo -Manifest $manifest -Architecture $Architecture
            $zip = Join-Path $stage $archive.File
            Write-Host "Downloading Node.js $($archive.Version) ($Architecture) from nodejs.org..."
            Invoke-WebRequest -UseBasicParsing -Uri $archive.Url -OutFile $zip -TimeoutSec 180 -MaximumRedirection 0
        } finally {
            $ProgressPreference = $oldProgress
        }
        Assert-MafiKOArchiveHash -Path $zip -Expected $archive.Sha256
        Write-Host 'Node.js archive SHA-256 verified. Extracting portable runtime...'
        $extract = Join-Path $stage 'extracted'
        $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
        if (Test-Path -LiteralPath $tar -PathType Leaf) {
            [void](New-Item -ItemType Directory -Path $extract)
            # tar.exe cannot open absolute paths with letters outside the system code
            # page (for example an accented Windows user name). Relative names work.
            Push-Location -LiteralPath $stage
            try { & $tar -xf $archive.File -C 'extracted' | Out-Host } finally { Pop-Location }
            if ($LASTEXITCODE -ne 0) { throw 'Node.js ZIP extraction failed.' }
        } else {
            Expand-Archive -LiteralPath $zip -DestinationPath $extract
        }
        $archiveName = [IO.Path]::GetFileNameWithoutExtension($archive.File)
        $unpacked = Join-Path $extract $archiveName
        $runtime = Get-MafiKORuntime -NodePath (Join-Path $unpacked 'node.exe') -ProjectRoot $ProjectRoot
        if (-not $runtime -or $runtime.Version -ne "v$($archive.Version)" -or $runtime.Architecture -ne $Architecture) { throw 'Downloaded Node.js/npm failed runtime verification.' }
        # Publish only a fully extracted and verified runtime. A unique folder
        # avoids replacing another launcher process's valid cached runtime.
        $destination = Join-Path $CacheRoot "$archiveName-$id"
        # Windows Defender/indexers may briefly hold a handle after the Node probe.
        # Retry only the atomic rename, never re-download, bypass verification or
        # publish a partial directory. A permanent permission problem still fails.
        for ($attempt = 1; $attempt -le 6; $attempt++) {
            try {
                [IO.Directory]::Move($unpacked, $destination)
                break
            } catch {
                $cause = $_.Exception
                while ($cause.InnerException) { $cause = $cause.InnerException }
                $retryable = ($cause -is [IO.IOException]) -or ($cause -is [UnauthorizedAccessException])
                if (-not $retryable -or $attempt -eq 6 -or (Test-Path -LiteralPath $destination) -or -not (Test-Path -LiteralPath $unpacked -PathType Container)) { throw }
                Write-Host 'Windows is holding the verified runtime directory; retrying the atomic move...'
                Start-Sleep -Milliseconds (250 * [math]::Pow(2, $attempt - 1))
            }
        }
        return [pscustomobject]@{
            Node = (Join-Path $destination 'node.exe')
            Npm = (Join-Path $destination 'node_modules\npm\bin\npm-cli.js')
            Version = $runtime.Version
            NpmVersion = $runtime.NpmVersion
            Architecture = $runtime.Architecture
        }
    } finally {
        if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

function Resolve-MafiKORuntime {
    param([string]$ProjectRoot)
    # Explicit .exe and the npm CLI from that exact installation: never transfer
    # batch control into an npx/npm shim or mix incompatible Node/npm versions.
    foreach ($command in @(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
        $runtime = Get-MafiKORuntime -NodePath $command.Source -ProjectRoot $ProjectRoot
        if ($runtime) {
            Write-Host "Using installed Node.js $($runtime.Version) / npm $($runtime.NpmVersion)"
            return $runtime
        }
    }
    $architecture = Get-MafiKONativeArchitecture
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is unavailable; Windows user profile must be writable.' }
    $cacheRoot = Join-Path $env:LOCALAPPDATA 'MafiKO\runtime'
    $runtime = Find-MafiKOPortableRuntime -CacheRoot $cacheRoot -Architecture $architecture -ProjectRoot $ProjectRoot
    if ($runtime) {
        Write-Host "Using cached portable Node.js $($runtime.Version) / npm $($runtime.NpmVersion)"
        return $runtime
    }
    Write-Host 'No compatible Node.js/npm found. Installing a portable runtime for this Windows user only.'
    $runtime = Install-MafiKOPortableRuntime -CacheRoot $cacheRoot -Architecture $architecture -ProjectRoot $ProjectRoot
    Write-Host "Installed portable Node.js $($runtime.Version) / npm $($runtime.NpmVersion)"
    return $runtime
}
