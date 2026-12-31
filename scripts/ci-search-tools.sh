#!/usr/bin/env bash
set -euo pipefail

packages=()
command -v rg >/dev/null || packages+=(ripgrep)
command -v fd >/dev/null || command -v fdfind >/dev/null || packages+=(fd-find)

# Use the runner image's signed APT indexes and avoid system-wide package
# installation. Check that the extracted tools work with the runner's libraries.
unpack_tools() {
  apt-get download "$@" || return 1
  for archive in ./*.deb; do
    dpkg-deb --extract "$archive" . || return 1
  done
  local PATH="$PWD/usr/bin:$PATH"
  rg --version >/dev/null && { command -v fd >/dev/null || fdfind --version >/dev/null; }
}

cd "$(mktemp -d "$RUNNER_TEMP/search-tools.XXXXXX")"
if (( ${#packages[@]} )); then
  if unpack_tools "${packages[@]}"; then
    export PATH="$PWD/usr/bin:$PATH"
    echo "$PWD/usr/bin" >> "$GITHUB_PATH"
  else
    echo "Refreshing APT indexes and installing missing search tools with dependencies."
    sudo apt-get update
    sudo apt-get install --no-install-recommends -y "${packages[@]}"
  fi
fi

# Ubuntu names the fd executable fdfind. Keep an existing fd if available.
if ! command -v fd >/dev/null; then
  mkdir bin
  ln -s "$(command -v fdfind)" bin/fd
  export PATH="$PWD/bin:$PATH"
  echo "$PWD/bin" >> "$GITHUB_PATH"
fi
rg --version
fd --version
