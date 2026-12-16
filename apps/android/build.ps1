[CmdletBinding()]
param(
    [string]$Proxy = '',
    [switch]$SkipSdkInstall
)

$ErrorActionPreference = 'Stop'

$AndroidDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $AndroidDir)
$ReleaseDir = Join-Path $RepoRoot 'releases/android'
$BuildDir = Join-Path $AndroidDir 'build'
$SdkRoot = Join-Path $AndroidDir '.sdk'
$CmdlineToolsLatest = Join-Path $SdkRoot 'cmdline-tools/latest'
$Manifest = Join-Path $AndroidDir 'AndroidManifest.xml'
$ResDir = Join-Path $AndroidDir 'res'
$JavaDir = Join-Path $AndroidDir 'java'
$ScriptDir = Join-Path $AndroidDir 'scripts'

function Assert-ExitCode {
    param(
        [int]$Code,
        [string]$What
    )
    if ($Code -ne 0) {
        throw "$What failed with exit code $Code"
    }
}

function Invoke-Native {
    param(
        [string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$Label,
        [string]$StandardInput = $null,
        [switch]$Quiet
    )

    $previousPreference = $ErrorActionPreference
    try {
        # Windows PowerShell treats native stderr as an ErrorRecord when
        # ErrorActionPreference is Stop. Native tools here use stderr for progress.
        $ErrorActionPreference = 'Continue'
        if ($null -ne $StandardInput) {
            $output = $StandardInput | & $FilePath @Arguments 2>&1
        } else {
            $output = & $FilePath @Arguments 2>&1
        }
        $exitCode = $LASTEXITCODE
        if (-not $Quiet) {
            $output | ForEach-Object { Write-Host $_ }
        }
        Assert-ExitCode -Code $exitCode -What $Label
        return $output
    } finally {
        $ErrorActionPreference = $previousPreference
    }
}

function Resolve-JdkHome {
    if ($env:JAVA_HOME -and (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin/keytool.exe'))) {
        return $env:JAVA_HOME
    }

    $javaCommand = Get-Command java -ErrorAction SilentlyContinue
    if ($javaCommand -and $javaCommand.Source) {
        $binDir = Split-Path -Parent $javaCommand.Source
        if (Test-Path -LiteralPath (Join-Path $binDir 'keytool.exe')) {
            return Split-Path -Parent $binDir
        }
    }

    $roots = @(
        'C:\Program Files\Java',
        'C:\Program Files\Eclipse Adoptium',
        'C:\Program Files\Microsoft',
        'C:\Program Files\Amazon Corretto',
        'D:\Program Files\Java'
    )
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root)) {
            continue
        }
        foreach ($dir in (Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending)) {
            if (Test-Path -LiteralPath (Join-Path $dir.FullName 'bin/keytool.exe')) {
                return $dir.FullName
            }
        }
    }

    try {
        $jdkReg = Get-ItemProperty -Path 'HKLM:\SOFTWARE\JavaSoft\JDK' -ErrorAction Stop
        $version = $jdkReg.CurrentVersion
        $versionReg = Get-ItemProperty -Path "HKLM:\SOFTWARE\JavaSoft\JDK\$version" -ErrorAction Stop
        if ($versionReg.JavaHome -and (Test-Path -LiteralPath (Join-Path $versionReg.JavaHome 'bin/keytool.exe'))) {
            return $versionReg.JavaHome
        }
    } catch {
        # Registry fallback is optional.
    }

    throw 'JDK 17+ with keytool.exe was not found. Install a JDK or set JAVA_HOME.'
}

Write-Host '== Tide Notes Android build =='
Write-Host "AndroidDir: $AndroidDir"
Write-Host "RepoRoot:   $RepoRoot"

if ($Proxy) {
    $env:HTTP_PROXY = $Proxy
    $env:HTTPS_PROXY = $Proxy
    try {
        $proxyUri = [Uri]$Proxy
        $env:JAVA_OPTS = "-Dhttp.proxyHost=$($proxyUri.Host) -Dhttp.proxyPort=$($proxyUri.Port) -Dhttps.proxyHost=$($proxyUri.Host) -Dhttps.proxyPort=$($proxyUri.Port) $env:JAVA_OPTS"
    } catch {
        Write-Warning "Proxy value is not a valid URI and was not applied to JAVA_OPTS: $Proxy"
    }
}

if (Test-Path -LiteralPath $BuildDir) {
    Remove-Item -LiteralPath $BuildDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null

$JdkHome = Resolve-JdkHome
$env:JAVA_HOME = $JdkHome
$env:PATH = "$JdkHome\bin;$env:PATH"
$JavaExe = Join-Path $JdkHome 'bin/java.exe'
$JavacExe = Join-Path $JdkHome 'bin/javac.exe'
$KeytoolExe = Join-Path $JdkHome 'bin/keytool.exe'
foreach ($required in @($JavaExe, $JavacExe, $KeytoolExe)) {
    if (-not (Test-Path -LiteralPath $required)) {
        throw "Required JDK executable missing: $required"
    }
}
Write-Host "JDK: $JdkHome"

$pythonCommand = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCommand) {
    $pythonCommand = Get-Command python3 -ErrorAction SilentlyContinue
}
if (-not $pythonCommand) {
    throw 'Python 3 is required to inject classes.dex into the APK.'
}
$PythonExe = $pythonCommand.Source
Write-Host "Python: $PythonExe"

Write-Host 'Preparing Android SDK command-line tools...'
$SdkManager = Join-Path $CmdlineToolsLatest 'bin/sdkmanager.bat'
if (-not (Test-Path -LiteralPath $SdkManager)) {
    $zipUrl = 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip'
    $zipPath = Join-Path $AndroidDir 'commandlinetools.zip'
    if (-not (Test-Path -LiteralPath $zipPath) -or (Get-Item -LiteralPath $zipPath).Length -lt 1000000) {
        Write-Host "Downloading $zipUrl"
        Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zipPath
    }

    $curlCommand = Get-Command curl.exe -ErrorAction SilentlyContinue
    $downloadAttempt = 0
    $toolsReady = $false
    while (-not $toolsReady -and $downloadAttempt -lt 5) {
        $downloadAttempt++
        try {
            if ($curlCommand) {
                Write-Host "Downloading/resuming with curl (attempt $downloadAttempt)..."
                $curlArgs = @('-sS', '-f', '-L', '--retry', '8', '--retry-delay', '2', '--continue-at', '-', '--output', $zipPath, $zipUrl)
                $null = Invoke-Native -FilePath $curlCommand.Source -Arguments $curlArgs -Label 'curl commandlinetools download'
            } else {
                Write-Host "Downloading with Invoke-WebRequest (attempt $downloadAttempt)..."
                Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zipPath
            }

            $probeExtractDir = Join-Path $BuildDir "cmdline-tools-probe-$downloadAttempt"
            New-Item -ItemType Directory -Force -Path $probeExtractDir | Out-Null
            Expand-Archive -LiteralPath $zipPath -DestinationPath $probeExtractDir -Force
            if (Test-Path -LiteralPath (Join-Path $probeExtractDir 'cmdline-tools/bin/sdkmanager.bat')) {
                $toolsReady = $true
                Remove-Item -LiteralPath $probeExtractDir -Recurse -Force
            } else {
                Remove-Item -LiteralPath $probeExtractDir -Recurse -Force
                throw 'Downloaded archive does not contain cmdline-tools/bin/sdkmanager.bat'
            }
        } catch {
            Write-Warning "Command-line tools download/extract attempt $downloadAttempt failed: $($_.Exception.Message)"
            if (Test-Path -LiteralPath $zipPath) {
                Remove-Item -LiteralPath $zipPath -Force
            }
            if ($downloadAttempt -ge 5) {
                throw
            }
        }
    }

    $extractDir = Join-Path $BuildDir 'cmdline-tools-extract'
    New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force
    $extractedTools = Join-Path $extractDir 'cmdline-tools'
    if (-not (Test-Path -LiteralPath $extractedTools)) {
        throw "cmdline-tools folder was not found in $zipPath"
    }

    $cmdlineToolsParent = Split-Path -Parent $CmdlineToolsLatest
    New-Item -ItemType Directory -Force -Path $cmdlineToolsParent | Out-Null
    if (Test-Path -LiteralPath $CmdlineToolsLatest) {
        Remove-Item -LiteralPath $CmdlineToolsLatest -Recurse -Force
    }
    Move-Item -LiteralPath $extractedTools -Destination $CmdlineToolsLatest
}
if (-not (Test-Path -LiteralPath $SdkManager)) {
    throw "sdkmanager was not found at $SdkManager"
}

$licensesDir = Join-Path $SdkRoot 'licenses'
New-Item -ItemType Directory -Force -Path $licensesDir | Out-Null
Set-Content -LiteralPath (Join-Path $licensesDir 'android-sdk-license') -Encoding ascii -Value @(
    '8933bad161af4178b1185d1a37fbf41ea5269c55',
    'd56f5187479451eabf01fb78af6dfcb131a6481e',
    '24333f8a63b6825ea9c5514f83c2829b004d1fee'
)
Set-Content -LiteralPath (Join-Path $licensesDir 'android-sdk-preview-license') -Encoding ascii -Value @(
    '84831b9409646a918e30573bab4c9c91346d8abd'
)

$AndroidJar = Join-Path $SdkRoot 'platforms/android-35/android.jar'
$BuildToolsDir = Join-Path $SdkRoot 'build-tools/35.0.0'
if (-not $SkipSdkInstall) {
    if (-not (Test-Path -LiteralPath $AndroidJar) -or -not (Test-Path -LiteralPath (Join-Path $BuildToolsDir 'aapt2.exe'))) {
        Write-Host 'Installing SDK packages: platform-tools, platforms;android-35, build-tools;35.0.0'
        $sdkArgs = @(
            "--sdk_root=$SdkRoot",
            '--install',
            'platform-tools',
            'platforms;android-35',
            'build-tools;35.0.0'
        )
        $yes = ("y`n" * 24)
        $null = Invoke-Native -FilePath $SdkManager -Arguments $sdkArgs -Label 'sdkmanager install' -StandardInput $yes
    } else {
        Write-Host 'SDK packages already present; skipping sdkmanager install.'
    }
}

$Aapt2 = Join-Path $BuildToolsDir 'aapt2.exe'
$D8 = Join-Path $BuildToolsDir 'd8.bat'
$ZipAlign = Join-Path $BuildToolsDir 'zipalign.exe'
$ApkSigner = Join-Path $BuildToolsDir 'apksigner.bat'
foreach ($tool in @($AndroidJar, $Aapt2, $D8, $ZipAlign, $ApkSigner)) {
    if (-not (Test-Path -LiteralPath $tool)) {
        throw "Required Android SDK artifact missing: $tool"
    }
}

$KeystoreDir = Join-Path $AndroidDir 'keystore'
$Keystore = Join-Path $KeystoreDir 'release.jks'
$KeyAlias = 'tide-notes'
$StorePass = 'tide-notes-1.0.0'
if (-not (Test-Path -LiteralPath $Keystore)) {
    New-Item -ItemType Directory -Force -Path $KeystoreDir | Out-Null
    Write-Host 'Generating self-signed demo signing key...'
    $keytoolArgs = @(
        '-genkeypair', '-v',
        '-storetype', 'PKCS12',
        '-keystore', $Keystore,
        '-alias', $KeyAlias,
        '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
        '-storepass', $StorePass, '-keypass', $StorePass,
        '-dname', 'CN=Tide Notes Self Signed, OU=Tide Notes, O=Tide Notes, L=Shanghai, ST=Shanghai, C=CN'
    )
    $null = Invoke-Native -FilePath $KeytoolExe -Arguments $keytoolArgs -Label 'keytool -genkeypair'
} else {
    Write-Host "Reusing existing keystore: $Keystore"
}

$ResCompiled = Join-Path $BuildDir 'resources.flata'
$AssetsDir = Join-Path $AndroidDir 'assets'
$PublicAssetsDir = Join-Path $AssetsDir 'public'
$GeneratedDir = Join-Path $BuildDir 'generated'
$ClassesDir = Join-Path $BuildDir 'classes'
$DexDir = Join-Path $BuildDir 'dex'
$BaseApk = Join-Path $BuildDir 'base-unaligned.apk'
$AlignedApk = Join-Path $BuildDir 'base-aligned-unsigned.apk'
$SignedApk = Join-Path $BuildDir 'tide-notes-1.1.0-signed.apk'
New-Item -ItemType Directory -Force -Path $GeneratedDir, $ClassesDir, $DexDir | Out-Null

Write-Host 'Compiling resources...'
$iconGenerator = Join-Path $ScriptDir 'generate-icons.py'
if (Test-Path -LiteralPath $iconGenerator) {
    Write-Host 'Generating launcher icons...'
    $null = Invoke-Native -FilePath $PythonExe -Arguments @($iconGenerator) -Label 'generate-icons.py'
}

Write-Host 'Bundling offline app shell into assets...'
if (Test-Path -LiteralPath $PublicAssetsDir) {
    Remove-Item -LiteralPath $PublicAssetsDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $PublicAssetsDir | Out-Null
Get-ChildItem -LiteralPath (Join-Path $RepoRoot 'public') -Force |
    Copy-Item -Destination $PublicAssetsDir -Recurse -Force

$null = Invoke-Native -FilePath $Aapt2 -Arguments @('compile', '--dir', $ResDir, '-o', $ResCompiled) -Label 'aapt2 compile'

Write-Host 'Linking base APK...'
$aaptLinkArgs = @(
    'link',
    '-o', $BaseApk,
    '-I', $AndroidJar,
    '--manifest', $Manifest,
    '--java', $GeneratedDir,
    '--min-sdk-version', '24',
    '--target-sdk-version', '35',
    '-A', $AssetsDir,
    '--version-code', '3',
    '--version-name', '1.1.0',
    $ResCompiled
)
$null = Invoke-Native -FilePath $Aapt2 -Arguments $aaptLinkArgs -Label 'aapt2 link'

$javaFiles = @()
foreach ($sourceRoot in @($JavaDir, $GeneratedDir)) {
    if (Test-Path -LiteralPath $sourceRoot) {
        $javaFiles += @(Get-ChildItem -LiteralPath $sourceRoot -Recurse -Filter '*.java' -File | ForEach-Object { $_.FullName })
    }
}
if ($javaFiles.Count -eq 0) {
    throw 'No Java sources were found.'
}

Write-Host 'Compiling Java sources...'
$javacArgs = @('--release', '17', '-classpath', $AndroidJar, '-d', $ClassesDir) + $javaFiles
$null = Invoke-Native -FilePath $JavacExe -Arguments $javacArgs -Label 'javac'

Write-Host 'Converting Java classes to DEX...'
$classFiles = @(Get-ChildItem -LiteralPath $ClassesDir -Recurse -Filter '*.class' -File | ForEach-Object { $_.FullName })
if ($classFiles.Count -eq 0) {
    throw "No .class files were generated in $ClassesDir"
}
$d8Args = @('--lib', $AndroidJar, '--min-api', '24', '--output', $DexDir) + $classFiles
$null = Invoke-Native -FilePath $D8 -Arguments $d8Args -Label 'd8'

$ClassesDex = Join-Path $DexDir 'classes.dex'
if (-not (Test-Path -LiteralPath $ClassesDex)) {
    throw "classes.dex was not generated at $ClassesDex"
}

Write-Host 'Injecting classes.dex into APK...'
$dexInjectArgs = @((Join-Path $ScriptDir 'add_file_to_zip.py'), $BaseApk, $ClassesDex, 'classes.dex')
$null = Invoke-Native -FilePath $PythonExe -Arguments $dexInjectArgs -Label 'add_file_to_zip.py'

Write-Host 'Aligning APK...'
$null = Invoke-Native -FilePath $ZipAlign -Arguments @('-f', '-p', '4', $BaseApk, $AlignedApk) -Label 'zipalign'

Write-Host 'Signing APK...'
$signArgs = @(
    'sign',
    '--ks', $Keystore,
    '--ks-key-alias', $KeyAlias,
    '--ks-pass', "pass:$StorePass",
    '--key-pass', "pass:$StorePass",
    '--v1-signing-enabled', 'true',
    '--v2-signing-enabled', 'true',
    '--v3-signing-enabled', 'true',
    '--out', $SignedApk,
    $AlignedApk
)
$null = Invoke-Native -FilePath $ApkSigner -Arguments $signArgs -Label 'apksigner sign'

Write-Host 'Verifying APK signature...'
$verifyOutput = Invoke-Native -FilePath $ApkSigner -Arguments @('verify', '--verbose', '--print-certs', $SignedApk) -Label 'apksigner verify' -Quiet
$verifyOutput | Tee-Object -FilePath (Join-Path $BuildDir 'apksigner-verify.txt') | ForEach-Object { Write-Host $_ }

Write-Host 'Dumping APK badging...'
$badgingOutput = Invoke-Native -FilePath $Aapt2 -Arguments @('dump', 'badging', $SignedApk) -Label 'aapt2 dump badging' -Quiet
$badgingOutput | Tee-Object -FilePath (Join-Path $BuildDir 'aapt2-badging.txt') | ForEach-Object { Write-Host $_ }

$FinalApk = Join-Path $ReleaseDir 'tide-notes-1.1.0.apk'
Copy-Item -LiteralPath $SignedApk -Destination $FinalApk -Force
$hash = (Get-FileHash -LiteralPath $FinalApk -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath (Join-Path $ReleaseDir 'SHA256SUMS.txt') -Encoding ascii -Value "$hash  tide-notes-1.1.0.apk"

Write-Host ''
Write-Host '== Build complete =='
Write-Host "APK:     $FinalApk"
Write-Host "Size:    $((Get-Item -LiteralPath $FinalApk).Length) bytes"
Write-Host "SHA256:  $hash"
Write-Host "Verify:  $(Join-Path $BuildDir 'apksigner-verify.txt')"
Write-Host "Badging: $(Join-Path $BuildDir 'aapt2-badging.txt')"
