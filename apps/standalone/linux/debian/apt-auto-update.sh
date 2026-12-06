#!/usr/bin/env bash
# Invoked only after the operator enables the minecord-update.timer.
set -euo pipefail
[[ $EUID == 0 ]] || { echo 'MineCord updates require the system package manager.' >&2; exit 1; }
source_file=/etc/apt/sources.list.d/minecord.sources
keyring=/usr/share/keyrings/minecord-archive-keyring.gpg
status=$(/usr/bin/dpkg-query --show --showformat='${Status}' minecord-desktop 2>/dev/null) || exit 0
[[ $status == 'install ok installed' ]] || exit 0
[[ -f "$source_file" && ! -L "$source_file" && -f "$keyring" && ! -L "$keyring" ]] ||
  { echo 'MineCord APT source or release keyring is missing.' >&2; exit 1; }
for file in "$source_file" "$keyring"; do
  read -r owner mode < <(/usr/bin/stat -c '%u %a' -- "$file")
  [[ $owner == 0 && $mode =~ ^[0-7]{3,4}$ ]] && (( (8#$mode & 022) == 0 )) ||
    { echo 'MineCord update trust files are not protected.' >&2; exit 1; }
done
[[ $(/usr/bin/stat -c '%s' -- "$source_file") -le 8192 ]] ||
  { echo 'Unexpected MineCord APT source size.' >&2; exit 1; }
mapfile -t lines < "$source_file"
signing='^Signed-By: /usr/share/keyrings/minecord-archive-keyring\.gpg ([0-9A-F]{40}|[0-9A-F]{64})$'
if [[ ${#lines[@]} != 7 ||
      ${lines[0]} != 'Types: deb' ||
      ${lines[1]} != 'URIs: https://zey-cat.github.io/MineCord/apt' ||
      ${lines[2]} != 'Suites: minecord' ||
      ${lines[3]} != 'Components: main' ||
      ${lines[4]} != 'Architectures: amd64' ||
      ! ${lines[5]} =~ $signing ||
      ${lines[6]} != 'Check-Valid-Until: yes' ]]; then
  echo 'MineCord APT source is not the canonical fingerprint-pinned source.' >&2
  exit 1
fi
unset APT_CONFIG
apt_args=(
  -o "Dir::Etc::sourcelist=$source_file"
  -o 'Dir::Etc::sourceparts=-'
  -o 'APT::Get::List-Cleanup=false'
  -o 'APT::Get::AllowUnauthenticated=false'
  -o 'Acquire::AllowInsecureRepositories=false'
  -o 'Acquire::AllowDowngradeToInsecureRepositories=false'
  -o 'Acquire::Check-Valid-Until=true'
  -o 'Acquire::https::Verify-Peer=true'
  -o 'Acquire::https::Verify-Host=true'
  -o 'Acquire::https::AllowRedirect=false'
  -o 'DPkg::Lock::Timeout=60'
)
# Do not proceed using cached metadata after a failed refresh. Never install a
# missing app, remove packages, or force the running app to restart.
DEBIAN_FRONTEND=noninteractive /usr/bin/apt-get "${apt_args[@]}" --error-on=any update
exec /usr/bin/apt-get "${apt_args[@]}" --yes --only-upgrade --no-install-recommends --no-remove install minecord-desktop
