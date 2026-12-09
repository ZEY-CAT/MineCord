#!/usr/bin/env python3
"""Make an unsigned apt-installable package from a verified Actions artifact."""
import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile


TAR_NAME = "MineCord-linux-x64-preview.tar.gz"
MAX_ZIP_BYTES = 220 * 1024 * 1024
MAX_TREE_BYTES = 350 * 1024 * 1024
MAX_MEMBERS = 15_000
_ALLOWED_ROOTS = {"minecord_standalone", "lib", "data"}


def copy_verified_zip(archive, destination, expected):
    """Copy once, hashing the exact bytes that will subsequently be unpacked."""
    if not re.fullmatch(r"[0-9a-fA-F]{64}", expected):
        raise ValueError("Expected the full trusted SHA-256 digest for the Actions ZIP.")
    digest = hashlib.sha256()
    size = 0
    with archive.open("rb") as source, destination.open("xb") as output:
        while chunk := source.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_ZIP_BYTES:
                raise ValueError("Actions ZIP exceeds packaging size limit.")
            digest.update(chunk)
            output.write(chunk)
    if digest.hexdigest() != expected.lower():
        raise ValueError("Actions artifact ZIP checksum does not match.")


def unpack(archive, dest):
    with zipfile.ZipFile(archive) as package:
        entries = package.infolist()
        if (
            len(entries) != 1
            or entries[0].filename != TAR_NAME
            or not 0 < entries[0].file_size <= MAX_ZIP_BYTES
        ):
            raise ValueError(f"Actions ZIP must contain only {TAR_NAME}.")
        # Read the full ZIP entry to check its CRC (tar padding often is not read).
        inner = dest.parent / TAR_NAME
        with package.open(entries[0]) as source, inner.open("xb") as output:
            shutil.copyfileobj(source, output)
    consumed = 0
    seen = set()
    dest.mkdir()
    with tarfile.open(inner, "r|gz") as bundle:
        for count, member in enumerate(bundle, 1):
            if count > MAX_MEMBERS:
                raise ValueError("Too many files in the Flutter bundle.")
            path = PurePosixPath(member.name)
            if (
                path.is_absolute()
                or ".." in path.parts
                or "\\" in member.name
                or any(ord(character) < 32 for character in member.name)
                or not (member.isfile() or member.isdir())
            ):
                raise ValueError("Unsupported path or entry type in Flutter bundle.")
            if not path.parts and member.isdir():
                continue
            if not path.parts or path.parts[0] not in _ALLOWED_ROOTS or path in seen:
                raise ValueError("Unexpected or duplicate path in Flutter bundle.")
            seen.add(path)
            target = dest.joinpath(*path.parts)
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            consumed += member.size
            if member.size < 0 or consumed > MAX_TREE_BYTES:
                raise ValueError("Flutter bundle exceeds extracted size limit.")
            data = bundle.extractfile(member)
            if data is None:
                raise ValueError("Missing file payload in Flutter bundle.")
            target.parent.mkdir(parents=True, exist_ok=True)
            with data, target.open("xb") as output:
                shutil.copyfileobj(data, output)
            if target.name == "minecord_standalone":
                target.chmod(0o755)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path, help="GitHub Actions Linux preview artifact ZIP")
    parser.add_argument("sha256", help="artifact ZIP's trusted SHA-256, without sha256 prefix")
    parser.add_argument("version", help="Debian package version, e.g. 0.1.0~preview.26-1")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        with tempfile.TemporaryDirectory(prefix="minecord-linux-package-") as tmp:
            tmp = Path(tmp)
            verified = tmp / "verified.zip"
            copy_verified_zip(args.zip, verified, args.sha256)
            unpack(verified, tmp / "bundle")
            script = Path(__file__).resolve().with_name("build-package.sh")
            subprocess.run(
                [os.fspath(script), os.fspath(tmp / "bundle"), args.version, os.fspath(args.output)],
                check=True,
            )
    except (OSError, ValueError, zipfile.BadZipFile, tarfile.TarError, subprocess.CalledProcessError) as ex:
        parser.exit(1, f"Linux package build rejected: {ex}\n")


if __name__ == "__main__":
    main()
