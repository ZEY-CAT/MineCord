#!/usr/bin/env bash
# Local Ubuntu 24.04 amd64 package from the reviewed Flutter release bundle.
set -euo pipefail
umask 022
[[ $# == 3 ]] || { echo "Usage: $0 BUNDLE_DIR DEBIAN_VERSION OUTPUT_DIR" >&2; exit 2; }
bundle=$1
version=$2
out=$3
source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(~[a-z0-9.]+)?(-[0-9]+)?$ ]] ||
  { echo 'Use a Debian version such as 1.1.0~rc.1-1.' >&2; exit 2; }
exe=minecord_standalone
[[ -d "$bundle" && ! -L "$bundle" && -f "$bundle/$exe" &&
   -s "$bundle/lib/libflutter_linux_gtk.so" && -s "$bundle/lib/libapp.so" &&
   -s "$bundle/data/icudtl.dat" && -d "$bundle/data/flutter_assets" ]] ||
  { echo 'Incomplete Flutter release bundle.' >&2; exit 1; }
[[ -z $(find "$bundle" -mindepth 1 ! -type f ! -type d -print -quit) ]] ||
  { echo 'Bundle contains a symlink or another special file.' >&2; exit 1; }
[[ -z $(find "$bundle" -mindepth 1 -maxdepth 1 ! -name "$exe" ! -name data ! -name lib -print -quit) ]] ||
  { echo 'Unexpected top-level bundle files.' >&2; exit 1; }
[[ -z $(find "$bundle" -mindepth 1 \( -name '.env' -o -name '*.sqlite*' -o -name '*.pem' -o -name '*.key' \) -print -quit) ]] ||
  { echo 'Unexpected private-looking file in bundle.' >&2; exit 1; }
for elf in "$bundle/$exe" "$bundle/lib/libapp.so" "$bundle/lib/libflutter_linux_gtk.so"; do
  header=$(LC_ALL=C readelf -h -- "$elf")
  [[ $header == *'ELF64'* && $header == *'Advanced Micro Devices X86-64'* ]] ||
    { echo 'Release executables must be amd64 ELF binaries.' >&2; exit 1; }
done
mkdir -p -- "$out"
artifact="$out/minecord-desktop_"$version"_amd64.deb"
[[ ! -e "$artifact" && ! -L "$artifact" ]] ||
  { echo 'Refusing to replace an existing package version.' >&2; exit 1; }
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
root=$stage/package
install -d "$root"/{DEBIAN,usr/bin,usr/lib/minecord,usr/lib/systemd/system,usr/share/applications,usr/share/icons/hicolor/192x192/apps}
cp -R --no-preserve=ownership,mode -- "$bundle/lib" "$bundle/data" "$root/usr/lib/minecord/"
find "$root/usr/lib/minecord" -type d -exec chmod 0755 {} +
find "$root/usr/lib/minecord" -type f -exec chmod 0644 {} +
install -m0755 "$bundle/$exe" "$root/usr/lib/minecord/$exe"
install -m0755 "$source_dir/minecord-desktop" "$root/usr/bin/minecord-desktop"
install -m0755 "$source_dir/apt-auto-update.sh" "$root/usr/lib/minecord/apt-auto-update"
install -m0644 "$source_dir"/minecord-update.{service,timer} "$root/usr/lib/systemd/system/"
install -m0644 "$source_dir/net.minecord.MineCord.desktop" "$root/usr/share/applications/"
install -m0644 "$source_dir/../../assets/minecord.png" "$root/usr/share/icons/hicolor/192x192/apps/net.minecord.MineCord.png"
cat > "$root/DEBIAN/control" <<CONTROL
Package: minecord-desktop
Version: $version
Architecture: amd64
Section: net
Priority: optional
Maintainer: MineCord Release Engineering
Depends: libc6 (>= 2.39), libstdc++6, libgtk-3-0t64, libglib2.0-0t64, libblkid1, liblzma5, libdrm2, libgbm1
Description: MineCord desktop client
 Native MineCord desktop app with an optional OS-managed upgrade timer.
CONTROL
# No maintainer scripts. The package neither installs trust nor enables updates.
dpkg-deb --root-owner-group --build "$root" "$stage/package.deb"
install -m0644 -- "$stage/package.deb" "$artifact"
printf '%s\n' "$artifact"
