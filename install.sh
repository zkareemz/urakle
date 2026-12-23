#!/usr/bin/env bash
set -euo pipefail

URAKLE_REPO="${URAKLE_REPO:-zkareemz/urakle}"
URAKLE_VERSION="${URAKLE_VERSION:-latest}"
URAKLE_INSTALL_DIR="${URAKLE_INSTALL_DIR:-$HOME/.local/lib/urakle}"
URAKLE_BIN_DIR="${URAKLE_BIN_DIR:-$HOME/.local/bin}"
URAKLE_TARBALL="${URAKLE_TARBALL:-}"
URAKLE_FORCE_PORTABLE_NODE="${URAKLE_FORCE_PORTABLE_NODE:-0}"

NODE_VERSION="v22.20.0"
WORK_FOLDER=""
IS_INSTALLED=0

fail() {
  printf 'urakle installer: %s\n' "$1" >&2
  exit 1
}

download_file() {
  local url="$1"
  local destination="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$destination"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$destination" "$url"
  else
    fail "curl or wget is required to download urakle"
  fi
}

latest_version() {
  local latest_url="https://github.com/$URAKLE_REPO/releases/latest"
  local release_url
  if command -v curl >/dev/null 2>&1; then
    release_url="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$latest_url")"
  elif command -v wget >/dev/null 2>&1; then
    release_url="$(wget -S --spider "$latest_url" 2>&1 | sed -n 's/^ *[Ll]ocation: *\([^ ]*\).*/\1/p' | tail -n 1)" || true
  else
    fail "curl or wget is required to download urakle"
  fi
  case "$release_url" in
    */tag/v*) printf '%s' "${release_url##*/tag/v}" ;;
    *) fail "could not find the latest release on GitHub. Try again, or set URAKLE_VERSION" ;;
  esac
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum < "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 < "$1" | cut -d ' ' -f 1
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 -r < "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum, shasum or openssl is required to check the downloads"
  fi
}

require_checksum() {
  local file="$1"
  local expected="$2"
  local name="$3"
  local actual
  actual="$(sha256_of "$file")"
  [ "$actual" = "$expected" ] || fail "the download of $name is damaged: its checksum does not match. Nothing was changed. Try again."
}

node_checksum() {
  case "$1" in
    darwin-arm64) printf 'cc04a76a09f79290194c0646f48fec40354d88969bec467789a5d55dd097f949' ;;
    darwin-x64) printf '00df9c5df3e4ec6848c26b70fb47bf96492f342f4bed6b17f12d99b3a45eeecc' ;;
    linux-arm64) printf '4181609e03dcb9880e7e5bf956061ecc0503c77a480c6631d868cb1f65a2c7dd' ;;
    linux-x64) printf 'eeaccb0378b79406f2208e8b37a62479c70595e20be6b659125eb77dd1ab2a29' ;;
    linux-x64-musl) printf '461aafed5eb607357479c6de5df978515d74daf7e0169e972e61c8390c035f1a' ;;
    *) fail "there is no Node.js $NODE_VERSION download for $1. Install Node.js 22.18 or newer, then run the installer again" ;;
  esac
}

detect_platform() {
  case "$(uname -s)" in
    Darwin) printf 'darwin' ;;
    Linux) printf 'linux' ;;
    MINGW*|MSYS*|CYGWIN*) fail "use install.ps1 in PowerShell on Windows" ;;
    *) fail "unsupported operating system: $(uname -s)" ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    arm64|aarch64) printf 'arm64' ;;
    x86_64|amd64) printf 'x64' ;;
    *) fail "unsupported CPU architecture: $(uname -m)" ;;
  esac
}

has_compatible_system_node() {
  if [ "$URAKLE_FORCE_PORTABLE_NODE" = "1" ]; then
    return 1
  fi
  if ! command -v node >/dev/null 2>&1; then
    return 1
  fi
  node -e 'const [maj, min] = process.versions.node.split(".").map(Number); process.exit(maj > 22 || (maj === 22 && min >= 18) ? 0 : 1)' >/dev/null 2>&1
}

is_musl_linux() {
  if [ "$(uname -s)" != "Linux" ]; then
    return 1
  fi
  if ls /lib/ld-musl-* >/dev/null 2>&1; then
    return 0
  fi
  if command -v ldd >/dev/null 2>&1 && ldd --version 2>&1 | grep -qi musl; then
    return 0
  fi
  return 1
}

download_node() {
  local build="$1"
  local folder="$2"
  local base_url="https://nodejs.org/dist"
  if is_musl_linux; then
    build="$build-musl"
    base_url="https://unofficial-builds.nodejs.org/download/release"
  fi
  local checksum
  checksum="$(node_checksum "$build")"
  local archive="$WORK_FOLDER/node.tar.gz"

  printf 'Downloading Node.js %s runtime (%s)...\n' "$NODE_VERSION" "$build"
  download_file "$base_url/$NODE_VERSION/node-$NODE_VERSION-$build.tar.gz" "$archive"
  require_checksum "$archive" "$checksum" "Node.js"
  mkdir "$folder"
  tar -xzf "$archive" -C "$folder" --strip-components=1
}

download_urakle() {
  local archive="$1"
  local version="${URAKLE_VERSION#v}"
  if [ "$version" = "latest" ]; then
    version="$(latest_version)"
  fi
  local url="https://github.com/$URAKLE_REPO/releases/download/v$version/urakle-$version.tgz"
  printf 'Downloading urakle %s...\n' "$version"
  download_file "$url" "$archive"
  download_file "$url.sha256" "$archive.sha256"
  require_checksum "$archive" "$(cut -d ' ' -f 1 < "$archive.sha256")" "urakle"
}

put_in_place() {
  local name="$1"
  local current="$URAKLE_INSTALL_DIR/$name"
  [ -d "$WORK_FOLDER/$name" ] || return 0
  if [ -e "$current" ]; then
    mv "$current" "$WORK_FOLDER/previous-$name"
  fi
  mv "$WORK_FOLDER/$name" "$current"
}

put_back() {
  local name="$1"
  local current="$URAKLE_INSTALL_DIR/$name"
  local previous="$WORK_FOLDER/previous-$name"
  [ -e "$previous" ] || return 0
  if [ -e "$current" ] && ! mv "$current" "$WORK_FOLDER/failed-$name"; then
    return 1
  fi
  mv "$previous" "$current"
}

clean_up() {
  [ -n "$WORK_FOLDER" ] || return 0
  local name
  local is_put_back=1
  if [ "$IS_INSTALLED" = "0" ]; then
    for name in runtime app; do
      if ! put_back "$name"; then
        is_put_back=0
        printf 'urakle installer: the old copy is safe. To put it back, move %s to %s\n' "$WORK_FOLDER/previous-$name" "$URAKLE_INSTALL_DIR/$name" >&2
      fi
    done
  fi
  if [ "$is_put_back" = "1" ]; then
    rm -rf "$WORK_FOLDER"
  fi
}

main() {
  local platform
  local arch
  platform="$(detect_platform)"
  arch="$(detect_arch)"

  mkdir -p "$URAKLE_INSTALL_DIR" "$URAKLE_BIN_DIR"
  trap clean_up EXIT
  WORK_FOLDER="$(mktemp -d "$URAKLE_INSTALL_DIR/.urakle-update-XXXXXX")"

  local node="node"
  if ! has_compatible_system_node; then
    download_node "$platform-$arch" "$WORK_FOLDER/runtime"
    node="$WORK_FOLDER/runtime/bin/node"
  elif [ -x "$URAKLE_INSTALL_DIR/runtime/bin/node" ]; then
    node="$URAKLE_INSTALL_DIR/runtime/bin/node"
  fi

  local archive="$WORK_FOLDER/urakle.tgz"
  if [ -n "$URAKLE_TARBALL" ]; then
    [ -f "$URAKLE_TARBALL" ] || fail "tarball not found: $URAKLE_TARBALL"
    cp "$URAKLE_TARBALL" "$archive"
  else
    download_urakle "$archive"
  fi

  mkdir "$WORK_FOLDER/unpacked"
  tar -xzf "$archive" -C "$WORK_FOLDER/unpacked"
  [ -d "$WORK_FOLDER/unpacked/package" ] || fail "invalid release archive layout"
  mv "$WORK_FOLDER/unpacked/package" "$WORK_FOLDER/app"
  local entry="apps/server/bin/urakle.js"
  chmod +x "$WORK_FOLDER/app/$entry"
  local version
  version="$("$node" --disable-warning=ExperimentalWarning "$WORK_FOLDER/app/$entry" --version)" ||
    fail "the downloaded version does not start. Nothing was changed."

  put_in_place runtime
  put_in_place app

  local resolved_install_dir
  resolved_install_dir="$(cd "$URAKLE_INSTALL_DIR" && pwd)"
  local launcher_path="$URAKLE_BIN_DIR/urakle"

  cat > "$launcher_path" <<EOF
#!/bin/sh
set -eu
INSTALL_DIR="$resolved_install_dir"
if [ -x "\$INSTALL_DIR/runtime/bin/node" ]; then
  exec "\$INSTALL_DIR/runtime/bin/node" --disable-warning=ExperimentalWarning "\$INSTALL_DIR/app/apps/server/bin/urakle.js" "\$@"
fi
exec node --disable-warning=ExperimentalWarning "\$INSTALL_DIR/app/apps/server/bin/urakle.js" "\$@"
EOF
  chmod +x "$launcher_path"

  "$launcher_path" --version >/dev/null || fail "the installed version does not start"
  IS_INSTALLED=1
  printf 'Installed urakle %s to %s\n' "$version" "$launcher_path"

  case ":${PATH:-}:" in
    *":$URAKLE_BIN_DIR:"*)
      printf "Run 'urakle' to start.\n"
      ;;
    *)
      printf '\nAdd %s to your PATH:\n' "$URAKLE_BIN_DIR"
      printf '  export PATH="%s:$PATH"\n' "$URAKLE_BIN_DIR"
      printf "Then run 'urakle' to start.\n"
      ;;
  esac
}

main "$@"
