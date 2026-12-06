import json
from pathlib import Path
import plistlib
import shutil
import tempfile
import unittest

from prepare_signed_update import prepare, SPARKLE_REVISION


class StageTests(unittest.TestCase):
    source = Path(__file__).resolve().parents[1]
    url = "https://updates.example.invalid/apple/staging.xml"
    key = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="
    bundle = "net.minecord.qa"

    def test_creates_signed_staging_without_mutating_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "macos"
            shutil.copytree(self.source, target)
            source_plist = self.source / "Runner/Info.plist"
            clean_project = (target / "Runner.xcodeproj/project.pbxproj").read_bytes()
            prepare(target, self.url, self.key, self.bundle)

            preview = plistlib.loads(source_plist.read_bytes())
            self.assertNotIn("SUFeedURL", preview)
            self.assertNotIn("MineCordSignedUpdatesEnabled", preview)
            info = plistlib.loads((target / "Runner/Info.plist").read_bytes())
            self.assertEqual(info["SUFeedURL"], self.url)
            self.assertEqual(info["SUPublicEDKey"], self.key)
            self.assertTrue(info["MineCordSignedUpdatesEnabled"])
            self.assertTrue(info["SURequireSignedFeed"])
            self.assertTrue(info["SUVerifyUpdateBeforeExtraction"])
            self.assertEqual(info["SUSignedFeedFailureExpirationInterval"], 0)
            self.assertFalse(info["SUEnableAutomaticChecks"])
            self.assertFalse(info["SUAutomaticallyUpdate"])
            entitlements = plistlib.loads((target / "Runner/Release.entitlements").read_bytes())
            self.assertTrue(entitlements["com.apple.security.app-sandbox"])
            self.assertEqual(entitlements["com.apple.security.temporary-exception.mach-lookup.global-name"],
                             ["$(PRODUCT_BUNDLE_IDENTIFIER)-spks", "$(PRODUCT_BUNDLE_IDENTIFIER)-spki"])
            compiled = (target / "Runner.xcodeproj/project.pbxproj").read_text()
            self.assertIn("ENABLE_HARDENED_RUNTIME = YES;", compiled)
            self.assertEqual(compiled.count("MACOSX_DEPLOYMENT_TARGET = 12.0;"), 3)
            self.assertIn("version = 2.10.1;", compiled)
            pins = json.loads((target / "Runner.xcworkspace/xcshareddata/swiftpm/Package.resolved").read_text())
            self.assertEqual(pins["pins"][0]["state"]["revision"], SPARKLE_REVISION)
            self.assertIn(f"PRODUCT_BUNDLE_IDENTIFIER = {self.bundle}",
                          (target / "Runner/Configs/AppInfo.xcconfig").read_text())
            self.assertEqual((self.source / "Runner.xcodeproj/project.pbxproj").read_bytes(), clean_project)
            with self.assertRaises(ValueError):
                prepare(target, self.url, self.key, self.bundle)

    def test_refuses_bad_feed_key_and_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "macos"
            shutil.copytree(self.source, target)
            project = target / "Runner.xcodeproj/project.pbxproj"
            original = project.read_bytes()
            for url, key, bundle in (
                ("http://updates.example.invalid/a.xml", self.key, self.bundle),
                ("https://user@updates.example.invalid/a.xml", self.key, self.bundle),
                ("https://updates.example.invalid/a.xml?secret=1", self.key, self.bundle),
                ("https://updates.example.invalid/a.xml#fragment", self.key, self.bundle),
                ("https://updates.example.invalid:8443/a.xml", self.key, self.bundle),
                ("https://updates.example.invalid/a.pkg", self.key, self.bundle),
                (self.url, "not a public key", self.bundle),
                (self.url, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", self.bundle),
                (self.url, self.key, "bundle-id-without-dots"),
            ):
                with self.subTest(url=url, bundle=bundle), self.assertRaises(ValueError):
                    prepare(target, url, key, bundle)
                self.assertEqual(project.read_bytes(), original)
                self.assertNotIn("SUFeedURL", plistlib.loads((target / "Runner/Info.plist").read_bytes()))


if __name__ == "__main__":
    unittest.main()
