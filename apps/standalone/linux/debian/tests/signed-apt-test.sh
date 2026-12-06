#!/usr/bin/env bash
# Real local APT trust-chain test; uses only fake executables and ephemeral keys.
# Never uses or changes host apt caches, trust, dpkg status, or installed apps.
set -euo pipefail
if [[ $EUID == 0 ]]; then echo 'Run this fixture as an ordinary user.' >&2; exit 2; fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
scripts=$(cd -- "$(dirname -- "$0")/.." && pwd)
fixture=$work/flutter
mkdir -p "$fixture"/{lib,data/flutter_assets} "$work/out"
cp -- /usr/bin/true "$fixture/minecord_standalone"
cp -- /usr/bin/true "$fixture/lib/libapp.so"
cp -- /usr/bin/true "$fixture/lib/libflutter_linux_gtk.so"
printf 'Fixture only\n' > "$fixture/data/icudtl.dat"
printf 'build one\n' > "$fixture/data/flutter_assets/version.txt"
bash "$scripts/build-package.sh" "$fixture" 1.0.0-1 "$work/out"
printf 'build two\n' > "$fixture/data/flutter_assets/version.txt"
bash "$scripts/build-package.sh" "$fixture" 1.0.1-1 "$work/out"
newpkg=$work/out/minecord-desktop_1.0.1-1_amd64.deb
dpkg-deb --fsys-tarfile "$newpkg" | tar -tf - > "$work/package-files"
grep -qx './usr/bin/minecord-desktop' "$work/package-files"
grep -qx './usr/lib/systemd/system/minecord-update.timer' "$work/package-files"
dpkg-deb --ctrl-tarfile "$newpkg" | tar -tf - > "$work/control-files"
! grep -Eq '(postinst|preinst|prerm|postrm)$' "$work/control-files"
ln -s version.txt "$fixture/data/flutter_assets/stray"
if bash "$scripts/build-package.sh" "$fixture" 1.0.2-1 "$work/out"; then
  echo 'Unexpected acceptance of bundle symlink' >&2; exit 1
fi
rm -- "$fixture/data/flutter_assets/stray"

install -d -m0700 "$work/sq" "$work/inspect"
sq --home "$work/sq" --batch key generate --own-key --name 'MineCord synthetic fixture' \
   --without-password --expiration 1d >"$work/synthetic-key.log" 2>&1
sq --home "$work/sq" --batch cert export --all --output "$work/test-certificate.asc"
fpr=$(gpg --batch --no-options --homedir "$work/inspect" --with-colons --show-keys "$work/test-certificate.asc" |
      awk -F : '$1 == "fpr" && !found {print $10; found=1}')
bash "$scripts/sign-apt-repo.sh" "$work/out/minecord-desktop_1.0.0-1_amd64.deb" "$work/repo" "$work/sq" "$fpr"
bash "$scripts/sign-apt-repo.sh" "$newpkg" "$work/repo" "$work/sq" "$fpr"
cp -- "$work/repo/minecord-archive-keyring.gpg" "$work/trusted.gpg"
source=$(bash "$scripts/make-apt-source.sh" https://zey-cat.github.io/MineCord/apt "$fpr")
grep -qx "Signed-By: /usr/share/keyrings/minecord-archive-keyring.gpg $fpr" <<< "$source"
if bash "$scripts/make-apt-source.sh" https://other.invalid/apt "$fpr"; then
  echo 'Unexpected acceptance of a non-MineCord host' >&2; exit 1
fi
if bash "$scripts/make-apt-source.sh" https://zey-cat.github.io/MineCord/apt '01234567'; then
  echo 'Unexpected acceptance of a short key ID' >&2; exit 1
fi

# APT config is fully separate and there are no global hooks or network sources.
mkdir -p "$work"/{conf.d,lists/partial,cache/archives/partial,sources.d,trust.d,prefs.d,downloads}
cat > "$work/apt.conf" <<CONFIG
Dir::Etc::main "$work/unused.conf";
Dir::Etc::parts "$work/conf.d";
Dir::Etc::sourcelist "$work/source.sources";
Dir::Etc::sourceparts "$work/sources.d";
Dir::Etc::trusted "$work/nonexistent-trust.gpg";
Dir::Etc::trustedparts "$work/trust.d";
Dir::Etc::preferences "$work/nonexistent-prefs";
Dir::Etc::preferencesparts "$work/prefs.d";
Dir::State::status "$work/status";
Dir::State::lists "$work/lists";
Dir::Cache::archives "$work/cache/archives";
Dir::Cache::pkgcache "";
Dir::Cache::srcpkgcache "";
APT::Architecture "amd64";
Debug::NoLocking "true";
APT::Get::AllowUnauthenticated "false";
Acquire::AllowInsecureRepositories "false";
Acquire::Check-Valid-Until "true";
CONFIG
cat > "$work/status" <<STATUS
Package: minecord-desktop
Status: install ok installed
Priority: optional
Section: net
Installed-Size: 1
Maintainer: Synthetic
Architecture: amd64
Version: 1.0.0-1
Description: Test fixture only

STATUS
# Synthetic dependency states let APT calculate the same one-package upgrade
# without needing to consult or modify the real system's package database.
for spec in 'libc6 2.39' 'libstdc++6 14.1' 'libgtk-3-0t64 3.24' 'libglib2.0-0t64 2.80' 'libblkid1 2.39' 'liblzma5 5.6'; do
  read -r pkg version <<< "$spec"
  cat >> "$work/status" <<STATUS
Package: $pkg
Status: install ok installed
Priority: optional
Section: libs
Installed-Size: 1
Maintainer: Synthetic
Architecture: amd64
Version: $version
Description: Test fixture dependency only

STATUS
done
cat > "$work/source.sources" <<SOURCE
Types: deb
URIs: file:$work/repo
Suites: minecord
Components: main
Architectures: amd64
Signed-By: $work/trusted.gpg $fpr
Check-Valid-Until: yes
SOURCE
export APT_CONFIG="$work/apt.conf"
export LC_ALL=C
/usr/bin/apt-get --error-on=any update
policy=$(/usr/bin/apt-cache policy minecord-desktop)
grep -Fq 'Installed: 1.0.0-1' <<< "$policy"
grep -Fq 'Candidate: 1.0.1-1' <<< "$policy"
upgrade=$(/usr/bin/apt-get --simulate --only-upgrade --no-install-recommends --no-remove install minecord-desktop)
grep -q '^Inst minecord-desktop ' <<< "$upgrade"
[[ $(grep -c '^Inst ' <<< "$upgrade") == 1 ]]
! grep -q '^Remv ' <<< "$upgrade"
(
  cd "$work/downloads"
  /usr/bin/apt-get download minecord-desktop=1.0.1-1
  cmp -s -- minecord-desktop_1.0.1-1_amd64.deb "$newpkg"
)
printf x >> "$work/repo/pool/main/m/minecord-desktop/minecord-desktop_1.0.1-1_amd64.deb"
mkdir "$work/tampered-download"
if (cd "$work/tampered-download"; /usr/bin/apt-get download minecord-desktop=1.0.1-1); then
  echo 'APT unexpectedly downloaded a modified application package' >&2; exit 1
fi
cp -- "$newpkg" "$work/repo/pool/main/m/minecord-desktop/minecord-desktop_1.0.1-1_amd64.deb"
sed -i 's/^Label: MineCord$/Label: Impostor/' "$work/repo/dists/minecord/InRelease"
if /usr/bin/apt-get --error-on=any update; then
  echo 'APT unexpectedly accepted modified signed repository metadata' >&2; exit 1
fi
echo 'PASS: signed upgrade candidate and payload verified; tampered package and metadata rejected.'
