#!/usr/bin/env python3
"""Prepare only a disposable standalone macOS Xcode tree for Sparkle."""
from __future__ import annotations

import argparse
import base64
import binascii
import json
from pathlib import Path
import plistlib
import re
from urllib.parse import urlsplit

SPARKLE_URL = "https://github.com/sparkle-project/Sparkle"
SPARKLE_VERSION = "2.10.1"
SPARKLE_REVISION = "ab7d71291238df6e0492143b120c9b696a35f603"
PKG = "A70156FD203542E68291C203"
PRODUCT = "A70156FD203542E68291C204"
LINK = "A70156FD203542E68291C205"


def validate_inputs(feed: str, key_text: str) -> None:
    if not feed or len(feed) > 2048 or re.search(r"[\x00-\x20\x7f\\]", feed):
        raise ValueError("Provide a canonical HTTPS appcast XML URL.")
    url = urlsplit(feed)
    if (
        not feed.startswith("https://")
        or not url.hostname
        or not re.fullmatch(r"[a-zA-Z0-9.-]+", url.netloc)
        or not url.path.endswith(".xml")
        or url.query
        or url.fragment
        or "?" in feed
        or "#" in feed
    ):
        raise ValueError("Provide an HTTPS appcast XML URL without query, fragment, port or credentials.")
    try:
        key = base64.b64decode(key_text, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError("Provide the canonical Sparkle public EdDSA key.") from exc
    if len(key) != 32 or not any(key) or base64.b64encode(key).decode("ascii") != key_text:
        raise ValueError("The Sparkle public EdDSA key must be canonical base64 of a 32-byte nonzero key.")


def replace_once(text: str, source: str, target: str) -> str:
    if text.count(source) != 1:
        raise ValueError("Unexpected standalone Xcode project; review the staging overlay before applying.")
    return text.replace(source, target, 1)


def configure_project(text: str) -> str:
    changes = [
        (
            "\t\t78A318202AECB46A00862997 /* FlutterGeneratedPluginSwiftPackage in Frameworks */ = ",
            f"\t\t{LINK} /* Sparkle in Frameworks */ = {{isa = PBXBuildFile; productRef = {PRODUCT} /* Sparkle */; }};\n"
            "\t\t78A318202AECB46A00862997 /* FlutterGeneratedPluginSwiftPackage in Frameworks */ = ",
        ),
        (
            "\t\t\t\t78A318202AECB46A00862997 /* FlutterGeneratedPluginSwiftPackage in Frameworks */,",
            "\t\t\t\t78A318202AECB46A00862997 /* FlutterGeneratedPluginSwiftPackage in Frameworks */,\n"
            f"\t\t\t\t{LINK} /* Sparkle in Frameworks */,",
        ),
        (
            "\t\t\t\t78A3181F2AECB46A00862997 /* FlutterGeneratedPluginSwiftPackage */,",
            "\t\t\t\t78A3181F2AECB46A00862997 /* FlutterGeneratedPluginSwiftPackage */,\n"
            f"\t\t\t\t{PRODUCT} /* Sparkle */,",
        ),
        (
            "\t\t\t\t781AD8BC2B33823900A9FFBB /* XCLocalSwiftPackageReference \"Flutter/ephemeral/Packages/FlutterGeneratedPluginSwiftPackage\" */,",
            "\t\t\t\t781AD8BC2B33823900A9FFBB /* XCLocalSwiftPackageReference \"Flutter/ephemeral/Packages/FlutterGeneratedPluginSwiftPackage\" */,\n"
            f"\t\t\t\t{PKG} /* XCRemoteSwiftPackageReference \"Sparkle\" */,",
        ),
        (
            "/* Begin XCSwiftPackageProductDependency section */",
            "/* Begin XCRemoteSwiftPackageReference section */\n"
            f"\t\t{PKG} /* XCRemoteSwiftPackageReference \"Sparkle\" */ = {{\n"
            "\t\t\tisa = XCRemoteSwiftPackageReference;\n"
            f'\t\t\trepositoryURL = "{SPARKLE_URL}";\n'
            f"\t\t\trequirement = {{ kind = exactVersion; version = {SPARKLE_VERSION}; }};\n"
            "\t\t};\n"
            "/* End XCRemoteSwiftPackageReference section */\n\n"
            "/* Begin XCSwiftPackageProductDependency section */\n"
            f"\t\t{PRODUCT} /* Sparkle */ = {{\n"
            "\t\t\tisa = XCSwiftPackageProductDependency;\n"
            f"\t\t\tpackage = {PKG} /* XCRemoteSwiftPackageReference \"Sparkle\" */;\n"
            "\t\t\tproductName = Sparkle;\n"
            "\t\t};",
        ),
    ]
    if any(value in text for value in [PKG, PRODUCT, LINK]):
        raise ValueError("Sparkle staging has already been applied; use a fresh disposable checkout.")
    for original, replacement in changes:
        text = replace_once(text, original, replacement)
    # Sparkle's official package requires macOS 12. The untouched preview retains 10.15.
    if text.count("MACOSX_DEPLOYMENT_TARGET = 10.15;") != 3:
        raise ValueError("Unexpected preview deployment target; review compatibility before staging.")
    text = text.replace("MACOSX_DEPLOYMENT_TARGET = 10.15;", "MACOSX_DEPLOYMENT_TARGET = 12.0;")
    text = replace_once(text, "CODE_SIGN_ENTITLEMENTS = Runner/Release.entitlements;",
                        "CODE_SIGN_ENTITLEMENTS = Runner/Release.entitlements;\n"
                        "\t\t\t\tENABLE_HARDENED_RUNTIME = YES;")
    return text


def prepare(target: Path, feed: str, key_text: str, bundle_id: str) -> None:
    validate_inputs(feed, key_text)
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z][a-zA-Z0-9-]*){2,}", bundle_id):
        raise ValueError("Provide an approved reverse-DNS bundle identifier.")
    project_dir = target / "Runner.xcodeproj"
    project_file = project_dir / "project.pbxproj"
    info_file = target / "Runner" / "Info.plist"
    entitlement_file = target / "Runner" / "Release.entitlements"
    config_file = target / "Runner" / "Configs" / "AppInfo.xcconfig"
    resolved_file = target / "Runner.xcworkspace" / "xcshareddata" / "swiftpm" / "Package.resolved"
    if resolved_file.exists():
        raise ValueError("Staged Swift dependency resolution already exists; use a fresh checkout.")
    project = configure_project(project_file.read_text())
    config = replace_once(
        config_file.read_text(),
        "PRODUCT_BUNDLE_IDENTIFIER = net.minecord.preview.minecordStandalone",
        f"PRODUCT_BUNDLE_IDENTIFIER = {bundle_id}",
    )
    info = plistlib.loads(info_file.read_bytes())
    entitlements = plistlib.loads(entitlement_file.read_bytes())
    if entitlements.get("com.apple.security.app-sandbox") is not True or entitlements.get("com.apple.security.network.client") is not True:
        raise ValueError("Expected the standalone sandbox and outgoing network entitlement.")
    if any(key.startswith("SU") or key == "MineCordSignedUpdatesEnabled" for key in info):
        raise ValueError("Existing Sparkle configuration found; use a fresh disposable checkout.")
    info.update({
        "MineCordSignedUpdatesEnabled": True,
        "SUFeedURL": feed,
        "SUPublicEDKey": key_text,
        "SUVerifyUpdateBeforeExtraction": True,
        "SURequireSignedFeed": True,
        "SUSignedFeedFailureExpirationInterval": 0,
        "SUEnableInstallerLauncherService": True,
        "SUEnableAutomaticChecks": False,
        "SUAllowsAutomaticUpdates": True,
        "SUAutomaticallyUpdate": False,
        "SUEnableSystemProfiling": False,
    })
    entitlements["com.apple.security.temporary-exception.mach-lookup.global-name"] = [
        "$(PRODUCT_BUNDLE_IDENTIFIER)-spks", "$(PRODUCT_BUNDLE_IDENTIFIER)-spki",
    ]
    pins = {
        "pins": [{
            "identity": "sparkle", "kind": "remoteSourceControl", "location": SPARKLE_URL,
            "state": {"revision": SPARKLE_REVISION, "version": SPARKLE_VERSION},
        }],
        "version": 2,
    }
    # All validations precede the first write. This tree is intentionally disposable.
    project_file.write_text(project)
    config_file.write_text(config)
    info_file.write_bytes(plistlib.dumps(info, sort_keys=False))
    entitlement_file.write_bytes(plistlib.dumps(entitlements, sort_keys=False))
    resolved_file.parent.mkdir(parents=True, exist_ok=True)
    resolved_file.write_text(json.dumps(pins, indent=2) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--macos-dir", type=Path, required=True, help="disposable copy of apps/standalone/macos")
    parser.add_argument("--bundle-id", required=True, help="approved direct distribution bundle identifier")
    parser.add_argument("--feed", required=True, help="signed HTTPS XML appcast URL")
    parser.add_argument("--public-key", required=True, help="public Sparkle key; NEVER pass the private key")
    parser.add_argument("--disposable-tree", action="store_true", required=True,
                        help="acknowledge changes are for a throwaway release build tree")
    args = parser.parse_args()
    try:
        prepare(args.macos_dir, args.feed, args.public_key, args.bundle_id)
    except (ValueError, OSError, plistlib.InvalidFileException) as exc:
        parser.exit(1, f"Sparkle staging refused: {exc}\n")
    print("Prepared Sparkle staging. No build, signing, upload, or feed access was performed.")


if __name__ == "__main__":
    main()
