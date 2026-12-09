#!/usr/bin/env bash
# Package and unpack a Flutter-shaped ELF fixture without installing on the host.
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
scripts=$(cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$work"/{tree/lib,tree/data/flutter_assets,output}
cp /usr/bin/true "$work/tree/minecord_standalone"
cp /usr/bin/true "$work/tree/lib/libapp.so"
cp /usr/bin/true "$work/tree/lib/libflutter_linux_gtk.so"
printf 'icu fixture\n' > "$work/tree/data/icudtl.dat"
printf 'app fixture\n' > "$work/tree/data/flutter_assets/fixture.txt"
python3 - "$work" <<'PY'
import io
from pathlib import Path
import sys
import tarfile
import zipfile

root = Path(sys.argv[1])
for kind in ("valid", "escape", "symlink", "duplicate", "extra-zip"):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        archive.add(root / "tree", arcname=".")
        if kind in ("escape", "symlink", "duplicate"):
            info = tarfile.TarInfo(
                {"escape": "data/../escape", "symlink": "data/link", "duplicate": "data/icudtl.dat"}[kind]
            )
            if kind == "symlink":
                info.type, info.linkname = tarfile.SYMTYPE, "/etc/passwd"
            archive.addfile(info)
    with zipfile.ZipFile(root / f"{kind}.zip", mode="w") as artifact:
        artifact.writestr("MineCord-linux-x64-preview.tar.gz", data.getvalue())
        if kind == "extra-zip":
            artifact.writestr("unexpected.txt", "extra")
PY
digest() { sha256sum -- "$1" | cut -d' ' -f1; }
build() {
  python3 "$scripts/build-from-actions.py" "$work/$1.zip" "$2" \
    '0.1.0~preview.26-1' "$work/output"
}
build valid "$(digest "$work/valid.zip")"
package="$work/output/minecord-desktop_0.1.0~preview.26-1_amd64.deb"
test "$(dpkg-deb -f "$package" Package)" = minecord-desktop
test "$(dpkg-deb -f "$package" Architecture)" = amd64
test "$(dpkg-deb -f "$package" Version)" = 0.1.0~preview.26-1
dpkg-deb -f "$package" Depends | grep -q "libdrm2, libgbm1"
dpkg-deb --raw-extract "$package" "$work/unpacked"
test -x "$work/unpacked/usr/bin/minecord-desktop"
test -x "$work/unpacked/usr/lib/minecord/minecord_standalone"
"$work/unpacked/usr/lib/minecord/minecord_standalone"
test -f "$work/unpacked/usr/lib/minecord/data/flutter_assets/fixture.txt"
test -f "$work/unpacked/usr/share/applications/net.minecord.MineCord.desktop"
test -f "$work/unpacked/usr/share/icons/hicolor/192x192/apps/net.minecord.MineCord.png"
test -f "$work/unpacked/usr/lib/systemd/system/minecord-update.timer"
test -z "$(find "$work/unpacked/DEBIAN" -type f ! -name control -print)"
test ! -d "$work/unpacked/etc"

# The same version can neither be replaced nor created from outside content.
before=$(digest "$package")
if build valid "$before"; then echo "Wrong digest accepted" >&2; exit 1; fi
for kind in escape symlink duplicate extra-zip; do
  if build "$kind" "$(digest "$work/$kind.zip")"; then
    echo "Malformed $kind artifact accepted" >&2
    exit 1
  fi
done
test "$before" = "$(digest "$package")"
echo 'Unsigned DEB tests passed: metadata, extraction, ELF, paths, digest, and no installed trust.'
