#!/usr/bin/env bash
set -euo pipefail

URAKLE_REPO="${URAKLE_REPO:-zkareemz/urakle}"
URAKLE_VERSION="${URAKLE_VERSION:-latest}"
URAKLE_INSTALL_DIR="${URAKLE_INSTALL_DIR:-$HOME/.local/lib/urakle}"
URAKLE_BIN_DIR="${URAKLE_BIN_DIR:-$HOME/.local/bin}"
URAKLE_NODE_VERSION="${URAKLE_NODE_VERSION:-v22.20.0}"
URAKLE_TARBALL="${URAKLE_TARBALL:-}"
URAKLE_FORCE_PORTABLE_NODE="${URAKLE_FORCE_PORTABLE_NODE:-0}"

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

install_portable_node() {
  local platform="$1"
  local arch="$2"
  local tmp_dir="$3"
  local node_archive="$tmp_dir/node.tar.gz"
  local node_url="https://nodejs.org/dist/${URAKLE_NODE_VERSION}/node-${URAKLE_NODE_VERSION}-${platform}-${arch}.tar.gz"

  if is_musl_linux; then
    node_url="https://unofficial-builds.nodejs.org/download/release/${URAKLE_NODE_VERSION}/node-${URAKLE_NODE_VERSION}-linux-${arch}-musl.tar.gz"
  fi

  printf 'Downloading Node.js %s runtime (%s-%s)...\n' "$URAKLE_NODE_VERSION" "$platform" "$arch"
  download_file "$node_url" "$node_archive"
  rm -rf "$URAKLE_INSTALL_DIR/runtime"
  mkdir -p "$URAKLE_INSTALL_DIR/runtime"
  tar -xzf "$node_archive" -C "$URAKLE_INSTALL_DIR/runtime" --strip-components=1
}

release_tarball_url() {
  if [ "$URAKLE_VERSION" = "latest" ]; then
    printf 'https://github.com/%s/releases/latest/download/urakle.tgz' "$URAKLE_REPO"
    return
  fi
  local clean_version="${URAKLE_VERSION#v}"
  printf 'https://github.com/%s/releases/download/v%s/urakle-%s.tgz' "$URAKLE_REPO" "$clean_version" "$clean_version"
}

main() {
  local platform
  local arch
  platform="$(detect_platform)"
  arch="$(detect_arch)"

  local tmp_dir
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "${tmp_dir:-}"' EXIT

  mkdir -p "$URAKLE_INSTALL_DIR" "$URAKLE_BIN_DIR"

  if ! has_compatible_system_node; then
    install_portable_node "$platform" "$arch" "$tmp_dir"
  fi

  local archive_path="$tmp_dir/urakle.tgz"
  if [ -n "$URAKLE_TARBALL" ]; then
    [ -f "$URAKLE_TARBALL" ] || fail "tarball not found: $URAKLE_TARBALL"
    cp "$URAKLE_TARBALL" "$archive_path"
  else
    local url
    url="$(release_tarball_url)"
    printf 'Downloading urakle (%s)...\n' "$URAKLE_VERSION"
    download_file "$url" "$archive_path"
  fi

  mkdir -p "$tmp_dir/unpacked"
  tar -xzf "$archive_path" -C "$tmp_dir/unpacked"
  [ -d "$tmp_dir/unpacked/package" ] || fail "invalid release archive layout"

  rm -rf "$URAKLE_INSTALL_DIR/app"
  mv "$tmp_dir/unpacked/package" "$URAKLE_INSTALL_DIR/app"
  chmod +x "$URAKLE_INSTALL_DIR/app/apps/server/bin/urakle.js"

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

  local installed_version
  installed_version="$("$launcher_path" --version)"
  printf 'Installed urakle %s to %s\n' "$installed_version" "$launcher_path"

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
