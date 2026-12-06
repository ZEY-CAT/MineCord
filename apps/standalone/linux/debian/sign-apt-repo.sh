#!/usr/bin/env bash
# Stage an amd64 APT repository locally. Never publishes or uploads anything.
set -euo pipefail
umask 022
[[ $# == 4 ]] || { echo "Usage: $0 PACKAGE.deb REPO_DIR SEQUOIA_HOME PRIMARY_FINGERPRINT" >&2; exit 2; }
package=$(realpath -e -- "$1")
repo=$2
sq_home=$(realpath -e -- "$3")
fingerprint=$4
[[ $fingerprint =~ ^([0-9A-F]{40}|[0-9A-F]{64})$ ]] ||
  { echo 'A complete uppercase GPG fingerprint is required.' >&2; exit 2; }
[[ $(dpkg-deb -f "$package" Package) == minecord-desktop &&
   $(dpkg-deb -f "$package" Architecture) == amd64 ]] ||
  { echo 'Only the amd64 minecord-desktop package is accepted.' >&2; exit 1; }
version=$(dpkg-deb -f "$package" Version)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(~[a-z0-9.]+)?(-[0-9]+)?$ ]] ||
  { echo 'Unexpected package version format.' >&2; exit 1; }

# Serialize changes to this local staging directory. Old by-hash objects and
# immutable package versions stay available across metadata refreshes.
[[ ! -L "$repo" ]] || { echo 'Refusing a symlink as repository root.' >&2; exit 1; }
mkdir -p -- "$repo"
repo=$(cd -- "$repo" && pwd)
exec 9>"$repo/.minecord-staging.lock"
flock -n 9
dist="$repo/dists/minecord"
pool="$repo/pool/main/m/minecord-desktop"
index=main/binary-amd64
mkdir -p -- "$pool" "$dist/$index/by-hash/SHA256"
stage=$(mktemp -d -- "$repo/.stage.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir -p -- "$stage/$index"
export LC_ALL=C
name=minecord-desktop_"$version"_amd64.deb
if [[ -e "$pool/$name" || -L "$pool/$name" ]]; then
  [[ ! -L "$pool/$name" ]] && cmp -s -- "$package" "$pool/$name" ||
    { echo 'Refusing to overwrite an already indexed package version.' >&2; exit 1; }
else
  install -m0644 -- "$package" "$stage/$name"
  mv -T -- "$stage/$name" "$pool/$name"
fi
# Make sure this dedicated pool cannot sign a second package or unexpected payload.
shopt -s nullglob dotglob
for existing in "$pool"/*; do
  [[ -f "$existing" && ! -L "$existing" &&
     $(basename -- "$existing") =~ ^minecord-desktop_[a-z0-9.~_-]+_amd64\.deb$ &&
     $(dpkg-deb -f "$existing" Package) == minecord-desktop &&
     $(dpkg-deb -f "$existing" Architecture) == amd64 ]] ||
    { echo 'Unexpected entry in the dedicated MineCord package pool.' >&2; exit 1; }
done
(
  cd -- "$repo"
  dpkg-scanpackages --arch amd64 --multiversion pool/main/m/minecord-desktop /dev/null
) > "$stage/$index/Packages"
gzip -n -9c -- "$stage/$index/Packages" > "$stage/$index/Packages.gz"
(
  cd -- "$stage"
  cat <<RELEASE
Origin: MineCord
Label: MineCord
Suite: minecord
Codename: minecord
Architectures: amd64
Components: main
Date: $(date -u -R)
Valid-Until: $(date -u -R -d '+14 days')
Acquire-By-Hash: yes
SHA256:
RELEASE
  for file in "$index/Packages" "$index/Packages.gz"; do
    checksum=$(sha256sum < "$file")
    checksum=${checksum%% *}
    printf ' %s %s %s\n' "$checksum" "$(stat -c %s -- "$file")" "$file"
    if [[ ! -e "$dist/$index/by-hash/SHA256/$checksum" ]]; then
      install -m0644 -- "$file" "$stage/$checksum"
      mv -T -- "$stage/$checksum" "$dist/$index/by-hash/SHA256/$checksum"
    fi
  done
) > "$stage/Release"
# Sequoia signs entirely locally without an agent socket. Distro APT still
# verifies the normal OpenPGP InRelease signature using its own tooling.
mkdir -m0700 "$stage/inspect"
sq --home "$sq_home" --batch cert export --cert "$fingerprint" --output "$stage/public.asc"
primary=$(gpg --batch --no-options --homedir "$stage/inspect" --with-colons --show-keys "$stage/public.asc" |
          awk -F : '$1 == "fpr" && !found {print $10; found=1}')
[[ $primary == "$fingerprint" ]] || { echo 'Unexpected release certificate.' >&2; exit 1; }
sq --home "$sq_home" --batch sign --signer "$fingerprint" --cleartext \
  --output "$stage/InRelease" "$stage/Release"
sq --home "$sq_home" --batch sign --signer "$fingerprint" \
  --signature-file "$stage/Release.gpg" "$stage/Release"
gpg --batch --no-options --homedir "$stage/inspect" --dearmor \
  --output "$stage/minecord-archive-keyring.gpg" "$stage/public.asc"
test -s "$stage/minecord-archive-keyring.gpg"
# Primary metadata becomes visible last. Do not put private keys in the repo.
for file in "$index/Packages" "$index/Packages.gz" Release Release.gpg InRelease; do
  mv -T -- "$stage/$file" "$dist/$file"
done
mv -T -- "$stage/minecord-archive-keyring.gpg" "$repo/minecord-archive-keyring.gpg"
printf 'Staged local signed APT repository: %s\n' "$repo"
