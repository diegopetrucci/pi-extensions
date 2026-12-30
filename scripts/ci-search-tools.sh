#!/usr/bin/env bash
set -euo pipefail

packages=()
command -v rg >/dev/null || packages+=(ripgrep)
command -v fd >/dev/null || command -v fdfind >/dev/null || packages+=(fd-find)

cd "$(mktemp -d "$RUNNER_TEMP/search-tools.XXXXXX")"
if (( ${#packages[@]} )); then
  sudo apt-get update
  sudo apt-get install --no-install-recommends -y "${packages[@]}"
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
