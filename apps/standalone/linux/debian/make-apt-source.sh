#!/usr/bin/env bash
# Emit a Deb822 source descriptor; do not modify APT configuration.
set -euo pipefail
if [[ $# != 2 ||
      $1 != https://zey-cat.github.io/MineCord/apt ||
      ! $2 =~ ^([0-9A-F]{40}|[0-9A-F]{64})$ ]]; then
  echo "Usage: $0 https://zey-cat.github.io/MineCord/apt VERIFIED_UPPERCASE_RELEASE_KEY_FINGERPRINT" >&2
  exit 2
fi
cat <<SOURCE
Types: deb
URIs: $1
Suites: minecord
Components: main
Architectures: amd64
Signed-By: /usr/share/keyrings/minecord-archive-keyring.gpg $2
Check-Valid-Until: yes
SOURCE
