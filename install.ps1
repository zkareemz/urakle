$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:URAKLE_REPO) { $env:URAKLE_REPO } else { "zkareemz/urakle" }
$Version = if ($env:URAKLE_VERSION) { $env:URAKLE_VERSION } else { "latest" }
$DefaultBase = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME "AppData\Local" }
$InstallDir = if ($env:URAKLE_INSTALL_DIR) { $env:URAKLE_INSTALL_DIR } else { Join-Path $DefaultBase "Programs\urakle" }
$BinDir = if ($env:URAKLE_BIN_DIR) { $env:URAKLE_BIN_DIR } else { Join-Path $InstallDir "bin" }
$NodeVersion = if ($env:URAKLE_NODE_VERSION) { $env:URAKLE_NODE_VERSION } else { "v22.20.0" }
$LocalTarball = $env:URAKLE_TARBALL
$ForcePortableNode = $env:URAKLE_FORCE_PORTABLE_NODE -eq "1"
$NoModifyPath = $env:URAKLE_NO_MODIFY_PATH -eq "1"
$BinIsInInstallDir = $BinDir.TrimEnd("\") -ieq (Join-Path $InstallDir "bin")

function Get-WindowsArch {
  $arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
  if ($arch -eq "arm64") { return "arm64" }
  if ($arch -eq "x64") { return "x64" }
  if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { return "arm64" }
  return "x64"
}

function Test-CompatibleSystemNode {
  if ($ForcePortableNode) { return $false }
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) { return $false }
  try {
    $raw = (& node -p "process.versions.node" 2>$null).Trim()
    $parts = $raw.Split(".")
    $major = [int]$parts[0]
    $minor = [int]$parts[1]
    return ($major -gt 22) -or (($major -eq 22) -and ($minor -ge 18))
  } catch {
    return $false
  }
}

function Install-PortableNode([string]$TempDir) {
  $arch = Get-WindowsArch
  $folderName = "node-$NodeVersion-win-$arch"
  $zipUrl = "https://nodejs.org/dist/$NodeVersion/$folderName.zip"
  $zipPath = Join-Path $TempDir "node.zip"
  $extractPath = Join-Path $TempDir "node-extract"

  Write-Host "Downloading Node.js $NodeVersion runtime (win-$arch)..."
  Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
  Expand-Archive -Path $zipPath -DestinationPath $extractPath -Force

  $runtimeDir = Join-Path $InstallDir "runtime"
  if (Test-Path $runtimeDir) { Remove-Item -Path $runtimeDir -Recurse -Force }
  Move-Item -Path (Join-Path $extractPath $folderName) -Destination $runtimeDir
}

function Get-ReleaseTarballUrl {
  if ($Version -eq "latest") {
    return "https://github.com/$Repo/releases/latest/download/urakle.tgz"
  }
  $clean = $Version.TrimStart("v")
  return "https://github.com/$Repo/releases/download/v$clean/urakle-$clean.tgz"
}

function Add-BinToUserPath([string]$TargetBinDir) {
  $pathEntries = ($env:Path -split ";") | Where-Object { $_ -ne "" }
  if (-not ($pathEntries | Where-Object { $_.TrimEnd("\") -ieq $TargetBinDir.TrimEnd("\") })) {
    $env:Path = "$TargetBinDir;$env:Path"
  }
  if ($NoModifyPath) { return }
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $userEntries = if ($userPath) { ($userPath -split ";") | Where-Object { $_ -ne "" } } else { @() }
  if (-not ($userEntries | Where-Object { $_.TrimEnd("\") -ieq $TargetBinDir.TrimEnd("\") })) {
    $updated = if ($userPath) { "$TargetBinDir;$userPath" } else { $TargetBinDir }
    [Environment]::SetEnvironmentVariable("Path", $updated, "User")
    Write-Host "Added $TargetBinDir to your user PATH."
  }
}

if (-not $BinIsInInstallDir -and $InstallDir -match "[^\x00-\x7F]") {
  throw "With URAKLE_BIN_DIR set, the install folder may contain only ASCII characters: $InstallDir. Remove URAKLE_BIN_DIR, or set URAKLE_INSTALL_DIR to another folder."
}

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("urakle-install-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  New-Item -ItemType Directory -Path $BinDir -Force | Out-Null

  if (-not (Test-CompatibleSystemNode)) {
    Install-PortableNode -TempDir $tempDir
  }

  $archivePath = Join-Path $tempDir "urakle.tgz"
  if ($LocalTarball) {
    if (-not (Test-Path $LocalTarball)) {
      throw "Tarball not found: $LocalTarball"
    }
    Copy-Item -Path $LocalTarball -Destination $archivePath -Force
  } else {
    $url = Get-ReleaseTarballUrl
    Write-Host "Downloading urakle ($Version)..."
    Invoke-WebRequest -Uri $url -OutFile $archivePath -UseBasicParsing
  }

  $unpackedDir = Join-Path $tempDir "unpacked"
  New-Item -ItemType Directory -Path $unpackedDir -Force | Out-Null
  Push-Location $tempDir
  try {
    & tar.exe -xzf "urakle.tgz" -C "unpacked"
  } finally {
    Pop-Location
  }
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to extract release archive with tar.exe"
  }

  $packageSource = Join-Path $unpackedDir "package"
  if (-not (Test-Path $packageSource)) {
    throw "Invalid release archive layout"
  }

  $appDir = Join-Path $InstallDir "app"
  if (Test-Path $appDir) { Remove-Item -Path $appDir -Recurse -Force }
  Move-Item -Path $packageSource -Destination $appDir

  $resolvedInstallDir = (Resolve-Path $InstallDir).Path
  $cmdLauncher = Join-Path $BinDir "urakle.cmd"
  $ps1Launcher = Join-Path $BinDir "urakle.ps1"
  $shLauncher = Join-Path $BinDir "urakle"
  $cmdInstallDir = if ($BinIsInInstallDir) { "%~dp0.." } else { $resolvedInstallDir }
  $ps1InstallDir = if ($BinIsInInstallDir) { "Split-Path -Parent `$PSScriptRoot" } else { "`"$resolvedInstallDir`"" }

  $cmdContent = @(
    "@echo off",
    "setlocal",
    "set `"INSTALL_DIR=$cmdInstallDir`"",
    "if exist `"%INSTALL_DIR%\runtime\node.exe`" (",
    "  `"%INSTALL_DIR%\runtime\node.exe`" --disable-warning=ExperimentalWarning `"%INSTALL_DIR%\app\apps\server\bin\urakle.js`" %*",
    "  exit /b %ERRORLEVEL%",
    ")",
    "node --disable-warning=ExperimentalWarning `"%INSTALL_DIR%\app\apps\server\bin\urakle.js`" %*"
  ) -join "`r`n"
  Set-Content -Path $cmdLauncher -Value $cmdContent -Encoding ASCII

  $ps1Content = @(
    "`$installDir = $ps1InstallDir",
    "`$bundledNode = Join-Path `$installDir `"runtime\node.exe`"",
    "`$entry = Join-Path `$installDir `"app\apps\server\bin\urakle.js`"",
    "if (Test-Path `$bundledNode) {",
    "  & `$bundledNode --disable-warning=ExperimentalWarning `$entry @args",
    "  exit `$LASTEXITCODE",
    "}",
    "& node --disable-warning=ExperimentalWarning `$entry @args",
    "exit `$LASTEXITCODE"
  ) -join "`r`n"
  Set-Content -Path $ps1Launcher -Value $ps1Content -Encoding UTF8

  $posixInstallDir = $resolvedInstallDir -replace "\\", "/"
  $shContent = @(
    "#!/usr/bin/env sh",
    "set -eu",
    "INSTALL_DIR=`"$posixInstallDir`"",
    "if [ -x `"`$INSTALL_DIR/runtime/node.exe`" ]; then",
    "  exec `"`$INSTALL_DIR/runtime/node.exe`" --disable-warning=ExperimentalWarning `"`$INSTALL_DIR/app/apps/server/bin/urakle.js`" `"`$@`"",
    "fi",
    "exec node --disable-warning=ExperimentalWarning `"`$INSTALL_DIR/app/apps/server/bin/urakle.js`" `"`$@`""
  ) -join "`n"
  [System.IO.File]::WriteAllText($shLauncher, $shContent + "`n")

  Add-BinToUserPath -TargetBinDir $BinDir

  $installedVersion = (& $cmdLauncher --version).Trim()
  if ($LASTEXITCODE -ne 0) {
    throw "Installed urakle failed verification"
  }
  Write-Host "Installed urakle $installedVersion to $cmdLauncher"
  Write-Host "Run 'urakle' to start."
} finally {
  if (Test-Path $tempDir) {
    Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
