[CmdletBinding()]
param(
    [switch] $SkipSign
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-NativeExitCode {
    param(
        [Parameter(Mandatory = $true)] [string] $Action,
        [Parameter(Mandatory = $true)] [int] $ExitCode
    )
    if ($ExitCode -ne 0) {
        throw "$Action 失败，退出码 $ExitCode"
    }
}

function Get-NpmPath {
    $command = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }
    $candidate = Join-Path $env:ProgramFiles 'nodejs\npm.cmd'
    if (Test-Path -LiteralPath $candidate) {
        return $candidate
    }
    throw '找不到 npm.cmd，请先安装 Node.js/npm，或把 npm.cmd 加入 PATH。'
}

function Get-SignToolPath {
    param(
        [Parameter(Mandatory = $true)] [string] $ToolsDir
    )

    $existing = Get-ChildItem -LiteralPath $ToolsDir -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '[\\/]x64[\\/]' } |
        Select-Object -First 1
    if ($existing) {
        return $existing.FullName
    }

    $version = '10.0.26100.3916'
    $packageName = "microsoft.windows.sdk.buildtools.$version.nupkg"
    $packagePath = Join-Path $ToolsDir $packageName
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.windows.sdk.buildtools/$version/$packageName"

    Write-Host "下载 signtool 来源包: $url"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $packagePath

    $zipPath = Join-Path $ToolsDir 'buildtools.zip'
    Copy-Item -LiteralPath $packagePath -Destination $zipPath -Force
    $expandedDir = Join-Path $ToolsDir 'expanded'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $expandedDir -Force

    $tool = Get-ChildItem -LiteralPath $expandedDir -Recurse -Filter signtool.exe |
        Where-Object { $_.FullName -match '[\\/]x64[\\/]' } |
        Select-Object -First 1
    if (-not $tool) {
        throw '已从 NuGet 解包，但没有找到 x64 signtool.exe。'
    }
    return $tool.FullName
}

function Get-CodeSigningCertificate {
    $subject = 'CN=Tide Notes Self-Signed Demo'
    $certificate = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert -ErrorAction SilentlyContinue |
        Where-Object {
            $_.Subject -eq $subject -and
            $_.NotAfter -gt (Get-Date).AddDays(1) -and
            $_.HasPrivateKey
        } |
        Sort-Object NotAfter -Descending |
        Select-Object -First 1

    if (-not $certificate) {
        Write-Host '创建本地自签名代码签名证书（只放入当前用户证书存储，不写入仓库）。'
        $certificate = New-SelfSignedCertificate `
            -Type CodeSigningCert `
            -Subject $subject `
            -FriendlyName 'Tide Notes Self-Signed Demo' `
            -KeyAlgorithm RSA `
            -KeyLength 2048 `
            -HashAlgorithm SHA256 `
            -KeyUsage DigitalSignature `
            -CertStoreLocation Cert:\CurrentUser\My `
            -NotAfter (Get-Date).AddYears(3)
    }

    return $certificate
}

$desktopDir = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$appsDir = Split-Path -Path $desktopDir -Parent
$repoRoot = Split-Path -Path $appsDir -Parent
$outDir = Join-Path $repoRoot 'releases\windows'
$toolsDir = Join-Path $desktopDir '.tools'
$iconSource = Join-Path $repoRoot 'public\icons\icon-512.png'
$iconTarget = Join-Path $desktopDir 'build\icon.ico'
$shaFile = Join-Path $outDir 'SHA256SUMS.txt'

New-Item -ItemType Directory -Force -Path $outDir, $toolsDir | Out-Null

if (-not (Test-Path -LiteralPath $iconSource)) {
    throw "找不到源图标: $iconSource"
}

Write-Host '生成 Windows ICO 图标...'
python (Join-Path $desktopDir 'build\generate-icon.py') $iconSource $iconTarget
Assert-NativeExitCode '生成 ICO' $LASTEXITCODE

Write-Host '清理旧的发布产物...'
Remove-Item -LiteralPath (Join-Path $outDir 'win-unpacked') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem -LiteralPath $outDir -File -Filter '*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem -LiteralPath $outDir -File -Filter '*.blockmap' -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem -LiteralPath $outDir -File -Filter '*.yml' -ErrorAction SilentlyContinue | Remove-Item -Force
Remove-Item -LiteralPath $shaFile -Force -ErrorAction SilentlyContinue

$npmPath = Get-NpmPath
$nodeBinDir = Split-Path -Path $npmPath -Parent
$env:PATH = "$nodeBinDir$([IO.Path]::PathSeparator)$env:PATH"

Push-Location $desktopDir
try {
    Write-Host '安装 npm 依赖（npm ci，失败时回退 npm install）...'
    & $npmPath ci
    if ($LASTEXITCODE -ne 0) {
        Write-Warning 'npm ci 失败，尝试 npm install 生成/修复 lockfile。'
        & $npmPath install
        Assert-NativeExitCode 'npm install' $LASTEXITCODE
    }

    Write-Host '运行 electron-builder（NSIS + portable, x64）...'
    & $npmPath run build
    Assert-NativeExitCode 'electron-builder' $LASTEXITCODE
}
finally {
    Pop-Location
}

Write-Host '清理 electron-builder 中间产物...'
Remove-Item -LiteralPath (Join-Path $outDir 'win-unpacked') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem -LiteralPath $outDir -File -Filter '*.blockmap' -ErrorAction SilentlyContinue | Remove-Item -Force
Get-ChildItem -LiteralPath $outDir -File -Filter '*.yml' -ErrorAction SilentlyContinue | Remove-Item -Force

$builtExes = @(Get-ChildItem -LiteralPath $outDir -File -Filter '*.exe')
if ($builtExes.Count -lt 2) {
    throw "electron-builder 应产出至少两个 exe，实际找到 $($builtExes.Count) 个。"
}

$setupSource = @($builtExes | Where-Object { $_.Name -match '(?i)setup' } | Sort-Object Length -Descending | Select-Object -First 1)
if ($setupSource.Count -eq 0) {
    $setupSource = @($builtExes | Sort-Object Length -Descending | Select-Object -First 1)
}
$portableSource = @($builtExes |
    Where-Object { $_.FullName -ne $setupSource[0].FullName } |
    Sort-Object Length -Descending |
    Select-Object -First 1)
if ($portableSource.Count -eq 0) {
    throw '没有找到 portable exe。'
}

$installerPath = Join-Path $outDir 'Tide Notes Setup 1.0.0.exe'
$portablePath = Join-Path $outDir 'Tide Notes 1.0.0 portable.exe'

if ($setupSource[0].FullName -ne $installerPath) {
    Move-Item -LiteralPath $setupSource[0].FullName -Destination $installerPath -Force
}
if ($portableSource[0].FullName -ne $portablePath) {
    Move-Item -LiteralPath $portableSource[0].FullName -Destination $portablePath -Force
}

$signToolPath = $null
if (-not $SkipSign) {
    $signToolPath = Get-SignToolPath -ToolsDir $toolsDir
    $certificate = Get-CodeSigningCertificate
    Write-Host "使用证书签名: $($certificate.Subject) ($($certificate.Thumbprint))"

    foreach ($target in @($installerPath, $portablePath)) {
        Write-Host "Authenticode 签名: $target"
        & $signToolPath sign `
            /sha1 $certificate.Thumbprint `
            /fd SHA256 `
            /d 'Tide Notes' `
            /du 'https://tide-notes-today.netlify.app' `
            $target
        Assert-NativeExitCode "签名 $target" $LASTEXITCODE
    }
}

Write-Host '生成 SHA256SUMS.txt...'
$hashLines = @()
foreach ($target in @($installerPath, $portablePath)) {
    $hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
    $hashLines += "$hash  $([IO.Path]::GetFileName($target))"
}
[IO.File]::WriteAllLines($shaFile, [string[]] $hashLines, [Text.UTF8Encoding]::new($false))

Write-Host ''
Write-Host '签名验证信息:'
foreach ($target in @($installerPath, $portablePath)) {
    $signature = Get-AuthenticodeSignature -LiteralPath $target
    Write-Host "--- $($signature.Path)"
    Write-Host "Get-AuthenticodeSignature Status: $($signature.Status)"
    if ($signature.SignerCertificate) {
        Write-Host "Signer: $($signature.SignerCertificate.Subject)"
    }
    if ($signToolPath) {
        & $signToolPath verify /v $target
        Write-Host "signtool verify 退出码: $LASTEXITCODE"
    }
}

Write-Host ''
Write-Host '构建完成:'
Get-Item -LiteralPath $installerPath, $portablePath, $shaFile |
    Select-Object FullName, Length |
    Format-Table -AutoSize

Write-Host ''
Get-Content -LiteralPath $shaFile
