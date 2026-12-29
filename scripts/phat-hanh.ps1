# Builds MafiKO from the current source and publishes the static package to Cloudflare.
# Started by Phat-hanh.bat. "check" does everything except signing in and publishing.
param([ValidateSet('publish','check')][string]$Mode = 'publish')
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
. (Join-Path $PSScriptRoot 'windows-runtime.ps1')
$projectRoot = Split-Path -Parent $PSScriptRoot
$wranglerVersion = '4.176.0'
$minimumNode = [version]'22.19.0'   # required by this wrangler version
$lock = $null
$outputFile = $null
$exitCode = 0

function Stop-Publish {
    param([string]$Problem, [string]$Solution)
    $failure = New-Object System.Exception($Problem)
    $failure.Data['Solution'] = $Solution
    throw $failure
}

function Resolve-PublishRuntime {
    foreach ($command in @(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
        $found = Get-MafiKORuntime -NodePath $command.Source -ProjectRoot $projectRoot
        if ($found -and [version]$found.Version.TrimStart('v') -ge $minimumNode) { return $found }
    }
    $architecture = Get-MafiKONativeArchitecture
    if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is unavailable.' }
    $cacheRoot = Join-Path $env:LOCALAPPDATA 'MafiKO\runtime'
    $found = Find-MafiKOPortableRuntime -CacheRoot $cacheRoot -Architecture $architecture -ProjectRoot $projectRoot
    if ($found) { return $found }
    Write-Host 'Máy chưa có Node.js phù hợp. Đang tải bản LTS từ nodejs.org, không cần quyền quản trị...'
    return Install-MafiKOPortableRuntime -CacheRoot $cacheRoot -Architecture $architecture -ProjectRoot $projectRoot
}

function Install-PublishDependencies {
    Write-Host 'Đang cài thư viện, lần đầu có thể mất vài phút...'
    & $runtime.Node $runtime.Npm ci --include=dev --prefer-offline --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Stop-Publish 'Chưa cài được thư viện.' 'Kiểm tra mạng và dung lượng ổ đĩa, rồi bấm đúp Phat-hanh.bat lần nữa.' }
    [IO.File]::WriteAllText($stampPath, $fingerprint)
}

function Read-Wrangler {
    param([string[]]$Arguments)
    # Windows PowerShell 5.1 would treat captured warnings on stderr as failures.
    $ErrorActionPreference = 'Continue'
    $text = (& $runtime.Node $npx --yes "wrangler@$wranglerVersion" @Arguments 2>&1 | ForEach-Object { "$_" }) -join "`n"
    return [pscustomobject]@{ Code = $LASTEXITCODE; Text = $text }
}

function Get-CloudflareLogin {
    $result = Read-Wrangler @('whoami', '--json')
    $answer = [regex]::Match($result.Text, '(?s)\{\s*"loggedIn".*\}')
    if (-not $answer.Success) { Stop-Publish 'Chưa hỏi được Cloudflare xem bạn đã đăng nhập hay chưa.' 'Kiểm tra mạng, tắt VPN nếu đang bật, rồi bấm đúp Phat-hanh.bat lần nữa.' }
    return $answer.Value | ConvertFrom-Json
}

try {
    Set-Location -LiteralPath $projectRoot
    [Environment]::CurrentDirectory = $projectRoot
    Write-Host ''
    Write-Host '==========================================='
    Write-Host '  MafiKO - Phát hành web lên Cloudflare'
    Write-Host '==========================================='
    Write-Host ''
    $configPath = Join-Path $projectRoot 'wrangler.jsonc'
    foreach ($needed in @($configPath, (Join-Path $projectRoot 'package-lock.json'))) {
        if (-not (Test-Path -LiteralPath $needed -PathType Leaf)) { Stop-Publish "Thiếu tệp $(Split-Path -Leaf $needed)." 'Tải lại đầy đủ dự án (git pull) rồi thử lại.' }
    }
    $siteName = [regex]::Match([IO.File]::ReadAllText($configPath), '(?m)^\s*"name"\s*:\s*"([a-z0-9-]+)"').Groups[1].Value
    if (-not $siteName) { Stop-Publish 'Không đọc được tên web trong wrangler.jsonc.' 'Khôi phục tệp này bằng git rồi thử lại.' }

    # Shared with Start-MafiKO.bat: a running MafiKO serves the files this build replaces.
    try {
        $lock = [IO.File]::Open((Join-Path $projectRoot '.mafiko-launch.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    } catch { Stop-Publish 'MafiKO đang chạy trên máy, hoặc thư mục này không cho ghi.' 'Đóng cửa sổ đen của Start-MafiKO.bat rồi bấm đúp Phat-hanh.bat lần nữa.' }

    Write-Host '[1/5] Kiểm tra Node.js...'
    try { $runtime = Resolve-PublishRuntime }
    catch { Stop-Publish "Chưa chuẩn bị được Node.js: $($_.Exception.Message)" 'Kiểm tra mạng rồi thử lại. Nếu vẫn lỗi, cài bản LTS ở https://nodejs.org.' }
    Write-Host "Dùng Node.js $($runtime.Version)."
    $env:PATH = (Split-Path -Parent $runtime.Node) + [IO.Path]::PathSeparator + $env:PATH
    $npx = Join-Path (Split-Path -Parent $runtime.Npm) 'npx-cli.js'

    Write-Host '[2/5] Kiểm tra thư viện...'
    # Same fingerprint as start-mafiko.ps1, so both launchers reuse one installation.
    $lockHash = (Get-FileHash -LiteralPath 'package-lock.json' -Algorithm SHA256).Hash
    $fingerprint = "$lockHash|$($runtime.Version)|$($runtime.NpmVersion)|$($runtime.Architecture)"
    $stampPath = Join-Path $projectRoot 'node_modules/.mafiko-install-stamp'
    $cached = (Test-Path -LiteralPath $stampPath -PathType Leaf) -and ([IO.File]::ReadAllText($stampPath) -eq $fingerprint)
    if ($cached) { Write-Host 'Thư viện đã sẵn sàng.' } else { Install-PublishDependencies }

    Write-Host '[3/5] Dựng web từ mã mới nhất...'
    # Remove the previous package first: a failed build leaves nothing old to publish.
    $package = Join-Path $projectRoot 'dist/mobile-deploy'
    if (Test-Path -LiteralPath $package) { Remove-Item -LiteralPath $package -Recurse -Force }
    # cloud.config.json decides the sign-in settings, not variables left on this PC.
    foreach ($name in @('MAFIKO_CLOUD_CONFIG','MAFIKO_MOBILE_SUPABASE_URL','MAFIKO_MOBILE_SUPABASE_PUBLISHABLE_KEY')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
    & $runtime.Node $runtime.Npm run package:mobile
    if ($LASTEXITCODE -ne 0 -and $cached) {
        Write-Host 'Dựng chưa được. Đang cài lại thư viện rồi thử thêm một lần...'
        Install-PublishDependencies
        & $runtime.Node $runtime.Npm run package:mobile
    }
    if ($LASTEXITCODE -ne 0) { Stop-Publish 'Dựng web bị lỗi nên đã dừng. Chưa có gì được đưa lên mạng.' 'Chụp lại dòng lỗi phía trên và gửi cho người sửa mã.' }
    # Exact file list, checksums and known secret formats.
    & $runtime.Node $runtime.Npm run check:release-package
    if ($LASTEXITCODE -ne 0) { Stop-Publish 'Gói web không qua bước kiểm tra an toàn nên đã dừng. Chưa có gì được đưa lên mạng.' 'Chụp lại dòng lỗi phía trên và gửi cho người sửa mã.' }

    $env:WRANGLER_SEND_METRICS = 'false'
    $env:WRANGLER_HIDE_BANNER = 'true'
    $env:WRANGLER_NO_SKILLS_UPDATE_PROMPTS = 'true'
    if ($Mode -eq 'check') {
        Write-Host '[4/5] Bỏ qua đăng nhập (chế độ kiểm tra).'
        Write-Host '[5/5] Chạy thử lệnh phát hành, không đưa lên mạng...'
        & $runtime.Node $npx --yes "wrangler@$wranglerVersion" deploy --config wrangler.jsonc --dry-run
        if ($LASTEXITCODE -ne 0) { Stop-Publish 'Cấu hình Cloudflare chưa đúng.' 'Xem dòng lỗi phía trên.' }
        Write-Host 'Phat-hanh check PASS. Nothing was published.'
    }
    else {
        Write-Host '[4/5] Kiểm tra đăng nhập Cloudflare...'
        $login = Get-CloudflareLogin
        if (-not $login.loggedIn) {
            Write-Host ''
            Write-Host 'Trình duyệt sẽ mở trang của Cloudflare. Hãy đăng nhập, so mã trên trang với mã bên dưới, giống nhau thì bấm đồng ý.' -ForegroundColor Yellow
            Write-Host 'Mã chỉ dùng được trong 5 phút. Xong thì quay lại cửa sổ này.' -ForegroundColor Yellow
            Write-Host ''
            & $runtime.Node $npx --yes "wrangler@$wranglerVersion" login --device
            $login = Get-CloudflareLogin
            if (-not $login.loggedIn) { Stop-Publish 'Chưa đăng nhập được Cloudflare.' 'Kiểm tra mạng, bấm đúp Phat-hanh.bat lần nữa rồi đồng ý trên trang Cloudflare trong vòng 5 phút.' }
        }
        $accounts = @($login.accounts)
        if ($accounts.Count -eq 0) { Stop-Publish 'Đã đăng nhập nhưng không thấy tài khoản Cloudflare nào.' 'Mở https://dash.cloudflare.com, xác nhận email rồi thử lại.' }

        # Remembers where this site was published, so a site with the same name is never replaced silently.
        $memoryPath = Join-Path $env:LOCALAPPDATA "MafiKO/phat-hanh-$siteName.txt"
        $remembered = ''
        if (Test-Path -LiteralPath $memoryPath -PathType Leaf) { $remembered = [IO.File]::ReadAllText($memoryPath).Trim() }
        $account = $accounts | Where-Object { $_.id -eq $remembered } | Select-Object -First 1
        $firstTime = -not $account
        if (-not $account) {
            $account = $accounts[0]
            if ($accounts.Count -gt 1) {
                Write-Host 'Bạn có nhiều tài khoản Cloudflare:'
                for ($i = 0; $i -lt $accounts.Count; $i++) { Write-Host "  $($i + 1). $($accounts[$i].name)" }
                $choice = 0
                if (-not [int]::TryParse((Read-Host 'Gõ số của tài khoản muốn dùng rồi bấm Enter'), [ref]$choice) -or $choice -lt 1 -or $choice -gt $accounts.Count) { Stop-Publish 'Chưa chọn tài khoản.' 'Bấm đúp Phat-hanh.bat lần nữa và gõ một số trong danh sách.' }
                $account = $accounts[$choice - 1]
            }
        }
        $env:CLOUDFLARE_ACCOUNT_ID = $account.id
        Write-Host "Tài khoản: $($account.name)"
        if ($firstTime) {
            $existing = Read-Wrangler @('deployments', 'list', '--name', $siteName, '--json')
            # 10007: Cloudflare has no site with this name. Anything else is not proof that it is free.
            if ($existing.Code -ne 0 -and $existing.Text -notmatch '\b10007\b') { Stop-Publish "Chưa kiểm tra được tên ""$siteName"" đã có web nào dùng chưa, nên đã dừng cho an toàn." 'Kiểm tra mạng rồi bấm đúp Phat-hanh.bat lần nữa.' }
            if ($existing.Code -eq 0) {
                Write-Host ''
                Write-Host "Tài khoản này đã có một web tên ""$siteName"". Phát hành tiếp sẽ THAY web đó bằng MafiKO." -ForegroundColor Yellow
                if ((Read-Host 'Nếu đó đúng là MafiKO, gõ C rồi bấm Enter. Bấm Enter không thôi để dừng') -ne 'C') { Stop-Publish 'Đã dừng theo ý bạn. Web cũ vẫn nguyên.' 'Nếu đó là web khác, cần đổi "name" trong wrangler.jsonc trước khi phát hành.' }
            }
        }

        Write-Host "[5/5] Đưa web ""$siteName"" lên Cloudflare..."
        $outputFile = Join-Path ([IO.Path]::GetTempPath()) ('mafiko-' + [guid]::NewGuid().ToString('N') + '.ndjson')
        $env:WRANGLER_OUTPUT_FILE_PATH = $outputFile
        & $runtime.Node $npx --yes "wrangler@$wranglerVersion" deploy --config wrangler.jsonc
        if ($LASTEXITCODE -ne 0) { Stop-Publish 'Cloudflare chưa nhận bản này.' 'Kiểm tra mạng rồi bấm đúp Phat-hanh.bat lần nữa. Nếu dòng lỗi nhắc "workers.dev subdomain", mở https://dash.cloudflare.com, vào Workers & Pages để tạo tên miền con trước.' }
        [void](New-Item -ItemType Directory -Path (Split-Path -Parent $memoryPath) -Force)
        [IO.File]::WriteAllText($memoryPath, $account.id)

        $link = $null
        if (Test-Path -LiteralPath $outputFile -PathType Leaf) {
            $link = [regex]::Match([IO.File]::ReadAllText($outputFile), 'https://[a-z0-9.-]+\.workers\.dev').Value
        }
        Write-Host ''
        Write-Host '===========================================' -ForegroundColor Green
        Write-Host '  XONG. Web đã lên mạng:' -ForegroundColor Green
        if ($link) { Write-Host "  $link" -ForegroundColor Green } else { Write-Host '  Xem dòng https://... ở phía trên.' -ForegroundColor Green }
        Write-Host '===========================================' -ForegroundColor Green
        if ($firstTime) {
            Write-Host 'Link mới có thể cần 5-15 phút mới mở được.'
            if ($link) {
                Write-Host ''
                Write-Host 'Để nút "Tiếp tục với Google" chạy trên link này, thêm hai dòng sau vào Redirect URLs của Supabase:'
                Write-Host "  $link/welcome.html"
                Write-Host "  $link/welcome.html\?state=*"
            }
        }
        else { Write-Host 'Máy nào đang mở MafiKO thì đóng hết cửa sổ MafiKO rồi mở lại để nhận bản mới.' }
    }
} catch {
    $exitCode = 1
    Write-Host ''
    Write-Host "LỖI: $($_.Exception.Message)" -ForegroundColor Red
    $solution = $_.Exception.Data['Solution']
    if (-not $solution) { $solution = 'Bấm đúp Phat-hanh.bat lần nữa. Nếu vẫn lỗi, chụp cửa sổ này gửi cho người sửa mã.' }
    Write-Host "CÁCH XỬ LÝ: $solution" -ForegroundColor Yellow
} finally {
    if ($lock) { $lock.Dispose() }
    if ($outputFile -and (Test-Path -LiteralPath $outputFile)) { Remove-Item -LiteralPath $outputFile -Force -ErrorAction SilentlyContinue }
}
exit $exitCode
