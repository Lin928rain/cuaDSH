@echo off
setlocal DisableDelayedExpansion
set "CUADSH_SCRIPT=%~f0"
set "CUADSH_PROFILE=%~1"
powershell.exe -NoLogo -NoProfile -Command "$code = (Get-Content -LiteralPath $env:CUADSH_SCRIPT -Raw) -split '(?m)^# PowerShell\r?$', 2; & ([scriptblock]::Create($code[1]))"
set "result=%errorlevel%"
if not defined CUADSH_PROFILE pause
exit /b %result%

# PowerShell
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$target = $env:CUADSH_PROFILE
if (!$target) { $target = 'desktop' }
if ($target -notmatch '^[a-zA-Z0-9_-]+$') { throw 'Invalid profile name.' }

function Find-DshCli {
    if ($env:CUADSH_CLI) { return (Get-Item -LiteralPath $env:CUADSH_CLI).FullName }
    $keys = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    $apps = Get-ItemProperty -Path $keys -ErrorAction SilentlyContinue
    foreach ($app in $apps) {
        if ($app.DisplayName -like 'DeepSeek Harness*' -and $app.InstallLocation) {
            $candidate = Join-Path $app.InstallLocation 'resources\runtime\cli\bin\dsh.cmd'
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
        }
    }
    $command = Get-Command dsh.cmd,dsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$command) { throw 'Set CUADSH_CLI to the full path of dsh.cmd or dsh.exe.' }
    return $command.Source
}

function Get-ArchiveDigest($path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($path)
    try {
        return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
    } finally {
        $stream.Dispose()
        $sha.Dispose()
    }
}

$cli = Find-DshCli
Write-Host "Checking cuaDSH for $target using $cli"
$release = Invoke-RestMethod -Uri 'https://api.github.com/repos/Lin928rain/cuaDSH/releases/latest' -TimeoutSec 30
if ($release.tag_name -notmatch '^v(\d+\.\d+\.\d+)$') { throw 'Unexpected release tag.' }
$version = $Matches[1]
$dshRoot = $env:DSH_HOME
if (!$dshRoot) { $dshRoot = Join-Path $env:USERPROFILE '.dsh' }
$manifest = Join-Path $dshRoot "profiles\$target\node_modules\cuadsh\package.json"
if (Test-Path -LiteralPath $manifest) {
    $installed = (Get-Content -Raw -LiteralPath $manifest | ConvertFrom-Json).version
    if ($installed -match '^\d+\.\d+\.\d+$' -and [version]$installed -ge [version]$version) {
        Write-Host "cuaDSH $installed is already up to date."
        return
    }
}
$fileName = "cuadsh-$version.tgz"
$asset = $release.assets | Where-Object { $_.name -eq $fileName }
if ($asset.digest -notmatch '^sha256:([0-9a-f]{64})$') { throw 'Missing package or SHA-256 digest.' }
$digest = $Matches[1]
$cache = Join-Path $env:LOCALAPPDATA 'cuaDSH\packages'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$archive = Join-Path $cache $fileName
if (!(Test-Path -LiteralPath $archive) -or (Get-ArchiveDigest $archive) -ne $digest) {
    $tempFile = Join-Path $cache ([IO.Path]::GetRandomFileName())
    try {
        $url = "https://github.com/Lin928rain/cuaDSH/releases/download/v$version/$fileName"
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $tempFile -TimeoutSec 90
        if ((Get-ArchiveDigest $tempFile) -ne $digest) { throw 'Package checksum mismatch.' }
        Move-Item -LiteralPath $tempFile -Destination $archive -Force
    } finally {
        if (Test-Path -LiteralPath $tempFile) { Remove-Item -LiteralPath $tempFile }
    }
}
& $cli plugin --profile $target add ($archive.Replace('\', '/'))
if ($LASTEXITCODE -ne 0) { throw "DSH installation failed ($LASTEXITCODE)." }
Write-Host "cuaDSH $version installed. Restart DSH to apply."
