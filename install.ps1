$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:URAKLE_REPO) { $env:URAKLE_REPO } else { "zkareemz/urakle" }
$Version = if ($env:URAKLE_VERSION) { $env:URAKLE_VERSION } else { "latest" }
$DefaultBase = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME "AppData\Local" }
$InstallDir = if ($env:URAKLE_INSTALL_DIR) { $env:URAKLE_INSTALL_DIR } else { Join-Path $DefaultBase "Programs\urakle" }
$BinDir = if ($env:URAKLE_BIN_DIR) { $env:URAKLE_BIN_DIR } else { Join-Path $InstallDir "bin" }
$NodeVersion = "v22.20.0"
$NodeChecksums = @{
  arm64 = "b12919e609b4fa1176ba8a155b49f761419a0c7cc97b42e6be09874a3f760ab6"
  x64 = "bb819d6eb8f5bfda294bbc83a7e4ec6539da67c4233d54b0d655b9248b15e29d"
}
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

function Assert-Checksum([string]$Path, [string]$Expected, [string]$Name) {
  $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
  if ($actual -ne $Expected) {
    throw "The download of $Name is damaged: its checksum does not match. Nothing was changed. Try again."
  }
}

function Get-PortableNode([string]$WorkDir) {
  $arch = Get-WindowsArch
  $folderName = "node-$NodeVersion-win-$arch"
  $zipPath = Join-Path $WorkDir "node.zip"
  $extractPath = Join-Path $WorkDir "node"

  Write-Host "Downloading Node.js $NodeVersion runtime (win-$arch)..."
  Invoke-WebRequest -Uri "https://nodejs.org/dist/$NodeVersion/$folderName.zip" -OutFile $zipPath -UseBasicParsing
  Assert-Checksum -Path $zipPath -Expected $NodeChecksums[$arch] -Name "Node.js"
  Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force
  [System.IO.Directory]::Move((Join-Path $extractPath $folderName), (Join-Path $WorkDir "runtime"))
}

function Get-LatestVersion {
  $request = [System.Net.WebRequest]::Create("https://github.com/$Repo/releases/latest")
  $request.Method = "HEAD"
  $response = $request.GetResponse()
  $releaseUrl = $response.ResponseUri.AbsoluteUri
  $response.Close()
  if ($releaseUrl -notmatch "/tag/v([^/]+)$") {
    throw "Could not find the latest release on GitHub. Try again, or set URAKLE_VERSION."
  }
  return $Matches[1]
}

function Get-Urakle([string]$ArchivePath) {
  $release = if ($Version -eq "latest") { Get-LatestVersion } else { $Version.TrimStart("v") }
  $url = "https://github.com/$Repo/releases/download/v$release/urakle-$release.tgz"
  Write-Host "Downloading urakle $release..."
  Invoke-WebRequest -Uri $url -OutFile $ArchivePath -UseBasicParsing
  Invoke-WebRequest -Uri "$url.sha256" -OutFile "$ArchivePath.sha256" -UseBasicParsing
  $expected = ([System.IO.File]::ReadAllText("$ArchivePath.sha256") -split "\s")[0]
  Assert-Checksum -Path $ArchivePath -Expected $expected -Name "urakle"
}

function Move-IntoPlace([string]$Name) {
  $next = Join-Path $workDir $Name
  $current = Join-Path $InstallDir $Name
  if (-not (Test-Path -LiteralPath $next)) { return }
  try {
    if (Test-Path -LiteralPath $current) { [System.IO.Directory]::Move($current, (Join-Path $workDir "previous-$Name")) }
    [System.IO.Directory]::Move($next, $current)
  } catch {
    throw "Could not replace ${current}: $($_.Exception.Message) If urakle is running, stop it and try again."
  }
}

function Restore-Previous([string]$Name) {
  $previous = Join-Path $workDir "previous-$Name"
  $current = Join-Path $InstallDir $Name
  if (-not (Test-Path -LiteralPath $previous)) { return $true }
  try {
    if (Test-Path -LiteralPath $current) { [System.IO.Directory]::Move($current, (Join-Path $workDir "failed-$Name")) }
    [System.IO.Directory]::Move($previous, $current)
    return $true
  } catch {
    Write-Warning "The old copy is safe. To put it back, move $previous to $current"
    return $false
  }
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

New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
$InstallDir = (Resolve-Path -LiteralPath $InstallDir).ProviderPath
$workDir = Join-Path $InstallDir (".urakle-update-" + [System.Guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $workDir | Out-Null
$isInstalled = $false

try {
  $installedNode = Join-Path $InstallDir "runtime\node.exe"
  $node = "node"
  if (-not (Test-CompatibleSystemNode)) {
    Get-PortableNode -WorkDir $workDir
    $node = Join-Path $workDir "runtime\node.exe"
  } elseif (Test-Path -LiteralPath $installedNode) {
    $node = $installedNode
  }

  $archivePath = Join-Path $workDir "urakle.tgz"
  if ($LocalTarball) {
    if (-not (Test-Path $LocalTarball)) {
      throw "Tarball not found: $LocalTarball"
    }
    Copy-Item -Path $LocalTarball -Destination $archivePath -Force
  } else {
    Get-Urakle -ArchivePath $archivePath
  }

  New-Item -ItemType Directory -Path (Join-Path $workDir "unpacked") | Out-Null
  Push-Location -LiteralPath $workDir
  try {
    & tar.exe -xzf "urakle.tgz" -C "unpacked"
    if ($LASTEXITCODE -ne 0) { throw "Failed to extract release archive with tar.exe" }
    if (-not (Test-Path "unpacked/package")) { throw "Invalid release archive layout" }
    [System.IO.Directory]::Move((Join-Path $workDir "unpacked/package"), (Join-Path $workDir "app"))
    & $node --disable-warning=ExperimentalWarning "app/apps/server/bin/urakle.js" --version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "The downloaded version does not start. Nothing was changed." }
  } finally {
    Pop-Location
  }

  Move-IntoPlace "runtime"
  Move-IntoPlace "app"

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
  $isInstalled = $true
  Write-Host "Installed urakle $installedVersion to $cmdLauncher"
  Write-Host "Run 'urakle' to start."
} finally {
  $isPutBack = $true
  if (-not $isInstalled) {
    foreach ($name in "runtime", "app") {
      if (-not (Restore-Previous $name)) { $isPutBack = $false }
    }
  }
  if ($isPutBack) { Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue }
}
