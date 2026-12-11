import importlib.util
from pathlib import Path
import unittest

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


if __name__ == "__main__":
    unittest.main()
