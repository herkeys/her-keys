from copy import deepcopy
from hashlib import file_digest
import importlib.util
import json
from pathlib import Path
import plistlib
from struct import pack
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from zipfile import ZipFile

GATE = Path(__file__).resolve().parents[2] / "scripts" / "verify-ios-ipa.py"
SPEC = importlib.util.spec_from_file_location("ipa_gate", GATE)
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)


class IpaGateTests(unittest.TestCase):
    def test_missing_sdk_manifests_fail_even_when_app_manifest_is_valid(self):
        manifest = {
            "NSPrivacyAccessedAPITypes": [{
                "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategoryFileTimestamp",
                "NSPrivacyAccessedAPITypeReasons": ["C617.1"],
            }],
        }
        self.assertEqual(gate.required_manifest_coverage({"PrivacyInfo.xcprivacy": manifest}),
                         {"SDWebImage": False, "ExpoFileSystem": False})
        self.assertEqual(gate.required_manifest_coverage({
            "SDWebImage.bundle/PrivacyInfo.xcprivacy": manifest,
            "ExpoFileSystem_privacy.bundle/PrivacyInfo.xcprivacy": manifest,
        }), {"SDWebImage": True, "ExpoFileSystem": True})

    def test_wrong_client_initializer_fails_with_production_url_elsewhere(self):
        config = {"url": gate.PRODUCTION_URL, "anonKey": "sb_publishable_fixture", "backend": "production"}
        refs = {"production": "npykvnxnehlsdlbumzwk", "staging": gate.STAGING_REF}
        call_site = '"createClient" "url" "anonKey"'
        strings = [gate.PRODUCTION_URL, gate.STAGING_REF]
        self.assertTrue(gate.production_backend(config, refs, call_site, strings))
        for change in (
            {"url": f"https://{gate.STAGING_REF}.supabase.co"},
            {"backend": "staging"},
            {"anonKey": "sb_secret_fixture"},
        ):
            self.assertFalse(gate.production_backend(config | change, refs, call_site, strings))

    def test_sdk_manifest_cannot_claim_unknown_reason(self):
        self.assertFalse(gate.valid_manifest({
            "NSPrivacyAccessedAPITypes": [{
                "NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategoryFileTimestamp",
                "NSPrivacyAccessedAPITypeReasons": ["FFFF.1"],
            }],
        }))

    def test_archive_requires_all_reviewed_app_categories_and_purposes(self):
        app_config = GATE.parents[1] / "app.json"
        app = json.loads(app_config.read_text(encoding="utf-8"))["expo"]
        complete = app["ios"]["privacyManifests"]
        category = "NSPrivacyCollectedDataType"
        purposes = category + "Purposes"
        collected = category + "s"
        additions = {category + suffix for suffix in ("DeviceID", "PerformanceData", "OtherDiagnosticData")}

        missing_personalization = deepcopy(complete)
        other_content = next(entry for entry in missing_personalization[collected]
                             if entry[category] == category + "OtherUserContent")
        other_content[purposes].remove(category + "PurposeProductPersonalization")
        previous = {**missing_personalization, collected: [
            entry for entry in missing_personalization[collected] if entry[category] not in additions
        ]}
        self.assertEqual(len(previous[collected]), 9)

        info = {
            "CFBundleIdentifier": app["ios"]["bundleIdentifier"],
            "CFBundleShortVersionString": app["version"],
            "CFBundleVersion": "6",
            "CFBundleExecutable": "HerKeys",
            "UIDeviceFamily": [1, 2],
        }
        # Minimal unsigned fixture. This test observes only the manifest check.
        executable = pack("<8I", 0xFEEDFACF, 0x0100000C, 0, 2, 0, 0, 0, 0)
        for label, manifest, accepted in (
            ("complete", complete, True),
            ("previous nine categories", previous, False),
            ("missing Product Personalization", missing_personalization, False),
        ):
            with self.subTest(label=label), TemporaryDirectory() as temp:
                self.assertTrue(gate.valid_manifest(manifest))
                path = Path(temp) / "privacy-fixture.ipa"
                with ZipFile(path, "w") as archive:
                    root = "Payload/HerKeys.app/"
                    archive.writestr(root + "Info.plist", plistlib.dumps(info))
                    archive.writestr(root + "HerKeys", executable)
                    archive.writestr(root + "PrivacyInfo.xcprivacy", plistlib.dumps(manifest))
                    archive.writestr(root + "main.jsbundle", b"")
                with path.open("rb") as source:
                    checksum = file_digest(source, "sha256").hexdigest()
                checks = {}
                options = SimpleNamespace(ipa=path, app_config=app_config, sha256=checksum, build="6",
                                          minimum_os="16.4", sdk="26.5", codesign=None, ditto=None)
                gate.inspect_archive(options, lambda name, status, detail="": checks.update({name: status}))
                self.assertIs(checks["Application collected data and required reasons"], accepted)


if __name__ == "__main__":
    unittest.main()
