"""Inspect the signed Her Keys IPA without extracting the archive onto disk."""
import argparse
import base64
import binascii
import hashlib
import json
import plistlib
import re
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path
from zipfile import BadZipFile, ZipFile

PRODUCTION_URL = "https://npykvnxnehlsdlbumzwk.supabase.co"
STAGING_REF = "fhhudicklmpofuzkxeqe"
HBC_MAGIC = 0x1F1903C103BC1FC6
FAIL = "FAIL"
PASS = "PASS"
BLOCKED = "BLOCKED"
NOT_TESTED = "NOT TESTED"
NA = "NOT APPLICABLE"
RETAINED_MANIFESTS = (
    "React-timing_privacy.bundle", "ExpoSystemUI_privacy.bundle",
    "ExpoConstants_privacy.bundle", "React-cxxreact_privacy.bundle",
    "RevenueCat.bundle", "ExpoApplication_privacy.bundle",
    "ExpoNotifications_privacy.bundle", "PurchasesHybridCommon.bundle",
    "RNCAsyncStorage_resources.bundle", "React-Core_privacy.bundle",
    *(f"Frameworks/ReactNativeDependencies.framework/ReactNativeDependencies_{name}.bundle"
      for name in ("folly", "glog", "boost")),
)
# Apple's required-reason categories and codes used by the Build 5 dependency set.
API_REASONS = {
    "FileTimestamp": {"DDA9.1", "C617.1", "3B52.1", "0A2A.1"},
    "SystemBootTime": {"35F9.1", "8FFB.1", "3D61.1"},
    "DiskSpace": {"E174.1", "85F4.1", "7D9E.1", "B728.1"},
    "ActiveKeyboards": {"3EC4.1", "54BD.1"},
    "UserDefaults": {"CA92.1", "1C8F.1", "C56D.1", "AC6B.1"},
}
DATA_TYPES = set("""
Name EmailAddress PhoneNumber PhysicalAddress OtherUserContactInfo Health Fitness PaymentInfo
CreditInfo OtherFinancialInfo PreciseLocation CoarseLocation SensitiveInfo Contacts
EmailsOrTextMessages PhotosorVideos AudioData GameplayContent CustomerSupport OtherUserContent
BrowsingHistory SearchHistory UserID DeviceID PurchaseHistory ProductInteraction AdvertisingData
OtherUsageData CrashData PerformanceData OtherDiagnosticData EnvironmentScanning Hands Head
OtherDataTypes
""".split())
PURPOSES = {"ThirdPartyAdvertising", "DeveloperAdvertising", "Analytics",
            "ProductPersonalization", "AppFunctionality", "Other"}
EXPECTED_PERMISSIONS = {
    "NSCameraUsageDescription", "NSPhotoLibraryUsageDescription", "NSFaceIDUsageDescription",
    "NSLocationWhenInUseUsageDescription", "NSMotionUsageDescription",
}


def valid_manifest(value):
    if not isinstance(value, dict) or not value or set(value) - {
        "NSPrivacyTracking", "NSPrivacyTrackingDomains",
        "NSPrivacyAccessedAPITypes", "NSPrivacyCollectedDataTypes",
    }:
        return False
    tracking = value.get("NSPrivacyTracking", False)
    domains = value.get("NSPrivacyTrackingDomains", [])
    apis = value.get("NSPrivacyAccessedAPITypes", [])
    data = value.get("NSPrivacyCollectedDataTypes", [])
    if type(tracking) is not bool or not all(isinstance(item, list) for item in (domains, apis, data)):
        return False
    if bool(domains) != tracking or not all(
        isinstance(domain, str) and re.fullmatch(r"(?:[A-Za-z0-9-]+\.)+[A-Za-z0-9-]+", domain)
        for domain in domains
    ):
        return False
    for api in apis:
        if not isinstance(api, dict) or set(api) != {
            "NSPrivacyAccessedAPIType", "NSPrivacyAccessedAPITypeReasons",
        }:
            return False
        category = api["NSPrivacyAccessedAPIType"]
        reasons = api["NSPrivacyAccessedAPITypeReasons"]
        prefix = "NSPrivacyAccessedAPICategory"
        if (not isinstance(category, str) or not category.startswith(prefix) or
                not isinstance(reasons, list) or not reasons or
                not all(isinstance(reason, str) and reason in API_REASONS.get(category[len(prefix):], ())
                        for reason in reasons)):
            return False
    for entry in data:
        if not isinstance(entry, dict) or set(entry) != {
            "NSPrivacyCollectedDataType", "NSPrivacyCollectedDataTypeLinked",
            "NSPrivacyCollectedDataTypeTracking", "NSPrivacyCollectedDataTypePurposes",
        }:
            return False
        prefix = "NSPrivacyCollectedDataType"
        category = entry[prefix]
        purposes = entry[prefix + "Purposes"]
        if (not isinstance(category, str) or not category.startswith(prefix) or
                category[len(prefix):] not in DATA_TYPES or
                type(entry[prefix + "Linked"]) is not bool or
                type(entry[prefix + "Tracking"]) is not bool or
                (entry[prefix + "Tracking"] and not tracking) or
                not isinstance(purposes, list) or not purposes or
                not all(isinstance(purpose, str) and purpose.startswith(prefix + "Purpose") and
                        purpose[len(prefix + "Purpose"):] in PURPOSES for purpose in purposes)):
            return False
    return True


def required_manifest_coverage(manifests):
    sd = ("SDWebImage.bundle/PrivacyInfo.xcprivacy",
          "Frameworks/SDWebImage.framework/PrivacyInfo.xcprivacy",
          "SDWebImage_SDWebImage.bundle/PrivacyInfo.xcprivacy")
    fs = "ExpoFileSystem_privacy.bundle/PrivacyInfo.xcprivacy"
    return {
        "SDWebImage": any(valid_manifest(manifests.get(path)) and
                          manifests[path].get("NSPrivacyAccessedAPITypes") for path in sd),
        "ExpoFileSystem": valid_manifest(manifests.get(fs)) and
                          bool(manifests[fs].get("NSPrivacyAccessedAPITypes")),
    }


def literal_strings(buffer, offset, count, strings):
    """Read a run of v98 string literals from an object shape or value buffer."""
    result = []
    while len(result) < count:
        tag = buffer[offset]
        size = tag & 15
        offset += 1
        if tag & 128:
            size = (size << 8) | buffer[offset]
            offset += 1
        kind = (tag >> 4) & 7
        if size == 0 or kind not in (4, 5, 6):
            raise ValueError("Expected a string or undefined literal")
        width = {4: 4, 5: 2, 6: 0}[kind]
        for _ in range(min(size, count - len(result))):
            result.append(strings[int.from_bytes(buffer[offset:offset + width], "little")]
                          if width else None)
            offset += width
    return result


def v98_buffers(bundle):
    # BytecodeFileFormat.h from Meta's 250829098 stable branch.
    functions, kinds, identifiers, strings, overflow, storage = struct.unpack_from("<6I", bundle, 40)
    values_size, keys_size = struct.unpack_from("<2I", bundle, 80)
    strings_end = 128 + 12 * functions + 4 * (kinds + identifiers + strings) + 8 * overflow
    values_start = (strings_end + storage + 3) & ~3
    keys_start = (values_start + values_size + 3) & ~3
    return bundle[values_start:values_start + values_size], bundle[keys_start:keys_start + keys_size]


def initializers(disassembly, bundle):
    strings = {int(index): value for index, value in re.findall(
        r"^[si](\d+)\[[^\r\n]*?\][^\r\n]*?: (.*)$",
        disassembly.split("Literal Value Buffer:", 1)[0], re.M)}
    shapes_text = disassembly.split("Object Shape Table:\n", 1)[1].split("\n\n", 1)[0]
    shapes = {int(index): (int(offset), int(count)) for index, offset, count in
              re.findall(r"^(\d+)\[(\d+), (\d+)\]$", shapes_text, re.M)}
    values, keys = v98_buffers(bundle)

    def exported_objects(export):
        modules = [body for body in re.findall(
            r"(?m)^Function<>\(8 params[^\n]*\n(?:(?!\n\n).)*",
            disassembly, re.S) if re.search(rf'LoadConstString +r\d+, "{export}"', body)]
        if len(modules) != 1:
            raise ValueError("Expected a unique config module")
        objects = []
        for shape, offset in re.findall(
            r"NewObjectWithBuffer(?:Long)? r\d+, (\d+), (\d+)\n +StoreToEnvironment",
            modules[0]):
            key_offset, count = shapes[int(shape)]
            properties = literal_strings(keys, key_offset, count, strings)
            literals = literal_strings(values, int(offset), count, strings)
            objects.append(dict(zip(properties, literals, strict=True)))
        return objects

    ref_map, backend = exported_objects("supabaseConfig")
    revenue, = exported_objects("revenueCatApiKeys")
    return strings.values(), ref_map, backend, revenue


def function_body(disassembly, name):
    match = re.search(rf"(?m)^N?C?Function<{re.escape(name)}>\([^\n]*\n(.+?)(?=\n\n)",
                      disassembly, re.S)
    return match[1] if match else ""


def jwt_payload(token):
    try:
        encoded = token.split(".")[1]
        value = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
        return value if isinstance(value, dict) else {}
    except (IndexError, ValueError, binascii.Error):
        return {}


def production_backend(config, ref_map, create_client, strings):
    key = config.get("anonKey") or ""
    claims = jwt_payload(key)
    public = bool(re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", key) or
                  (claims.get("role") == "anon" and claims.get("ref") == PRODUCTION_URL.split(".")[0][8:]))
    return (
        config.get("url") == PRODUCTION_URL and config.get("backend") == "production" and public
        and ref_map == {"production": "npykvnxnehlsdlbumzwk", "staging": STAGING_REF}
        and all(f'"{name}"' in create_client for name in ("createClient", "url", "anonKey"))
        and not any(re.match(rf"https?://{STAGING_REF}\.supabase\.co(?:[/:]|$)", s) for s in strings)
    )


def runtime_checks(disassembly, bundle):
    strings, ref_map, backend, revenue = initializers(disassembly, bundle)
    key_selector = function_body(disassembly, "hasConfiguredApiKey")
    native = function_body(disassembly, "currentPlatformApiKey")
    configure = function_body(disassembly, "configureRevenueCat")
    billing = (
        bool(re.fullmatch(r"appl_[A-Za-z0-9]+", revenue.get("ios") or ""))
        and not any(re.fullmatch(r"test_[A-Za-z0-9]{12,}", s) for s in strings)
        and all(f'"{name}"' in key_selector for name in ("production", "native"))
        and '"ios"' in native and '"revenueCatApiKeys"' in native and '"configure"' in configure
    )
    empty = bool(re.search(
        r'GetById +r(\d+), [^\n]+, "resolveDataMode"\n'
        r' +LoadConstFalse +r(\d+)\n +LoadConstString +r(\d+), "empty"\n'
        r' +Call3 +r\d+, r\1, r\d+, r\3, r\2', disassembly))
    consent = False
    for marker in re.finditer(r'(?m)^ +LoadConstString +r\d+, "herkeys-ai"$', disassembly):
        body = disassembly[disassembly.rfind("\n\n", 0, marker.start()):disassembly.find("\n\n", marker.end())]
        invoke = body.find('"invoke"')
        # Hermes may place the generator's initial query block after its resume blocks.
        consent |= invoke >= 0 and '"from"' in body and all(re.search(pattern, body[:invoke]) for pattern in (
            r'"account_consents"', r'"policy_version', r'"granted"', r'"ai_processing"',
            r'LoadConstTrue', r'(?:Jmp|JStrict)', r'\bRet\b',
        ))
    privileged = re.compile(
        r"(?:sb_secret_[A-Za-z0-9_-]{12,}|(?<![\w])sk_[A-Za-z0-9_-]{20,}|"
        r"AIza[A-Za-z0-9_-]{35}|re_[A-Za-z0-9_-]{25,}|"
        r"-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16})")
    jwt = re.compile(r"eyJ[\w-]+\.[\w-]+\.[\w-]+")
    secret_absent = not any(privileged.search(s) or any(
        jwt_payload(token).get("role") in {"service_role", "supabase_admin", "postgres"}
        for token in jwt.findall(s)) for s in strings)
    return {
        "Production initializer": production_backend(
            backend, ref_map, function_body(disassembly, "createSupabaseClient"), strings),
        "Native RevenueCat initializer": billing,
        "Empty data mode": empty,
        "AI consent before invocation": consent,
        "Known privileged credential patterns": secret_absent,
    }


def native_versions(executable):
    magic, cpu, _, file_type, count, size = struct.unpack_from("<6I", executable)
    if (magic, cpu, file_type) != (0xFEEDFACF, 0x0100000C, 2) or 32 + size > len(executable):
        raise ValueError("Expected a thin ARM64 Mach-O executable")
    offset = 32
    versions = []
    signed = False
    for _ in range(count):
        command, length = struct.unpack_from("<2I", executable, offset)
        if length < 8 or offset + length > 32 + size:
            raise ValueError("Invalid Mach-O command")
        if command == 0x32 and length >= 24:  # LC_BUILD_VERSION
            platform, minimum, sdk = struct.unpack_from("<3I", executable, offset + 8)
            versions.append((platform, minimum, sdk))
        if command == 0x1D and length == 16:  # LC_CODE_SIGNATURE
            location, extent = struct.unpack_from("<2I", executable, offset + 8)
            signed = bool(extent and location + extent <= len(executable))
        offset += length
    return versions, signed


def packed_version(value):
    parts = [int(part) for part in value.split(".")]
    major, minor, patch = (parts + [0, 0])[:3]
    return (major << 16) | (minor << 8) | patch


def inspect_archive(args, note):
    expected_app = json.loads(args.app_config.read_text(encoding="utf-8"))["expo"]
    expected = expected_app["ios"]["privacyManifests"]
    with args.ipa.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
        note("SHA-256", digest == args.sha256.lower(), digest)
        with ZipFile(source) as ipa:
            paths = ipa.namelist()
            if len(paths) != len(set(paths)) or ipa.testzip() is not None:
                note("ZIP integrity", FAIL, "Duplicate paths or CRC failure")
                return
            note("ZIP integrity", PASS, f"{len(paths)} entries")
            apps = [name for name in paths if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", name)]
            if len(apps) != 1:
                note("Application identity", FAIL, "Expected one top-level app")
                return
            root = apps[0].removesuffix("Info.plist")
            info = plistlib.loads(ipa.read(apps[0]))
            names = {name.removeprefix(root) for name in paths if name.startswith(root)}
            note("Application identity", info.get("CFBundleIdentifier") == expected_app["ios"]["bundleIdentifier"])
            note("Version and build", (info.get("CFBundleShortVersionString"), info.get("CFBundleVersion")) ==
                 (expected_app["version"], args.build))
            note("iPhone and iPad", sorted(info.get("UIDeviceFamily", [])) == [1, 2])

            executable = info.get("CFBundleExecutable")
            if executable not in names or "/" in executable:
                raise ValueError("Missing app executable")
            versions, signed = native_versions(ipa.read(root + executable))
            note("ARM64, iOS SDK and minimum OS", versions == [
                (2, packed_version(args.minimum_os), packed_version(args.sdk))] and
                info.get("MinimumOSVersion") == args.minimum_os and
                info.get("DTSDKName") == "iphoneos" + args.sdk)
            note("Mach-O signature envelope", signed)
            if "embedded.mobileprovision" not in names:
                note("App Store provisioning identity", FAIL, "Missing embedded profile")
            elif not args.openssl:
                note("App Store provisioning identity", BLOCKED, "Provide --openssl")
            else:
                result = subprocess.run(
                    [args.openssl, "cms", "-verify", "-inform", "DER", "-noverify"],
                    input=ipa.read(root + "embedded.mobileprovision"), capture_output=True, timeout=60)
                if result.returncode:
                    note("App Store provisioning identity", FAIL, "CMS verification failed")
                else:
                    profile = plistlib.loads(result.stdout)
                    entitlements = profile.get("Entitlements", {})
                    team = args.team_id
                    note("App Store provisioning identity", team in profile.get("TeamIdentifier", []) and
                         entitlements.get("application-identifier") == team + "." + info["CFBundleIdentifier"] and
                         entitlements.get("com.apple.developer.team-identifier") == team and
                         entitlements.get("get-task-allow") is False and
                         not profile.get("ProvisionedDevices") and profile.get("ProvisionsAllDevices") is not True,
                         "Profile CMS content verified against its signer. Apple trust chain and code signature require macOS.")
            if not (args.codesign and args.ditto):
                note("Apple code signature", NOT_TESTED, "Provide macOS codesign and ditto")
            elif digest != args.sha256.lower():
                note("Apple code signature", BLOCKED, "ZIP extraction requires an approved checksum")
            else:
                with tempfile.TemporaryDirectory() as temp:
                    subprocess.run([args.ditto, "-x", "-k", str(args.ipa), temp],
                                   check=True, capture_output=True, timeout=120)
                    signature = subprocess.run(
                        [args.codesign, "--verify", "--deep", "--strict", str(Path(temp, root))],
                        capture_output=True, timeout=120)
                note("Apple code signature", signature.returncode == 0)

            manifests = {}
            invalid = []
            for name in sorted(n for n in names if n.endswith("/PrivacyInfo.xcprivacy") or n == "PrivacyInfo.xcprivacy"):
                try:
                    manifest = plistlib.loads(ipa.read(root + name))
                except (ValueError, plistlib.InvalidFileException):
                    manifest = None
                manifests[name] = manifest
                if not valid_manifest(manifest):
                    invalid.append(name)
            note("Privacy manifest declarations", not invalid and bool(manifests),
                 ", ".join(invalid) if invalid else f"{len(manifests)} manifests")
            for sdk, covered in required_manifest_coverage(manifests).items():
                note(sdk + " privacy coverage", covered)
            note("Meta Hermes separate manifest", NA, "Apple's listed Hermes refers to Imgur Hermes")
            missing = [path for path in RETAINED_MANIFESTS if
                       not valid_manifest(manifests.get(path + "/PrivacyInfo.xcprivacy"))]
            note("Previously packaged SDK manifests", not missing, ", ".join(missing))
            app_privacy = manifests.get("PrivacyInfo.xcprivacy")
            note("Application collected data and required reasons", valid_manifest(app_privacy) and
                 app_privacy.get("NSPrivacyTracking") is False and
                 not app_privacy.get("NSPrivacyTrackingDomains") and
                 sorted(app_privacy.get("NSPrivacyCollectedDataTypes", []),
                        key=lambda entry: entry["NSPrivacyCollectedDataType"]) ==
                 sorted(expected["NSPrivacyCollectedDataTypes"],
                        key=lambda entry: entry["NSPrivacyCollectedDataType"]) and
                 all(any(api["NSPrivacyAccessedAPIType"] == actual["NSPrivacyAccessedAPIType"] and
                         set(api["NSPrivacyAccessedAPITypeReasons"]) <= set(actual["NSPrivacyAccessedAPITypeReasons"])
                         for actual in app_privacy.get("NSPrivacyAccessedAPITypes", []))
                     for api in expected["NSPrivacyAccessedAPITypes"]))
            permissions = {key for key in info if key.endswith("UsageDescription")}
            note("Sensitive permissions", permissions == EXPECTED_PERMISSIONS and
                 all(isinstance(info[key], str) and info[key].strip() for key in permissions) and
                 "location" not in info.get("UIBackgroundModes", []),
                 ", ".join(sorted(permissions - EXPECTED_PERMISSIONS)))
            expo = plistlib.loads(ipa.read(root + "Expo.plist")) if "Expo.plist" in names else {}
            updates = any(name.startswith("EXUpdates") for name in names)
            note("OTA disabled", expo.get("EXUpdatesEnabled") is False or
                 (not updates and not any(key.startswith("EXUpdates") for key in expo)))

            bundle = ipa.read(root + "main.jsbundle")
            hbc = len(bundle) >= 148 and struct.unpack_from("<QI", bundle) == (HBC_MAGIC, 98)
            hbc = hbc and struct.unpack_from("<I", bundle, 32)[0] == len(bundle)
            note("Hermes 98 bytecode", hbc, hashlib.sha256(bundle).hexdigest())
            if not hbc or not args.hermesc:
                note("Compiled runtime configuration", BLOCKED, "Requires the locked v98 hermesc")
                return
            with tempfile.TemporaryDirectory() as temp:
                path = Path(temp, "main.hbc")
                path.write_bytes(bundle)
                result = subprocess.run([args.hermesc, "-b", "-dump-bytecode", "-pretty", str(path)],
                                        capture_output=True, timeout=120)
            if result.returncode:
                note("Compiled runtime configuration", BLOCKED, "Hermes disassembly failed")
                return
            try:
                checks = runtime_checks(result.stdout.decode("utf-8", errors="replace"), bundle)
            except (IndexError, KeyError, ValueError, struct.error):
                note("Compiled runtime configuration", BLOCKED, "Expected v98 config structure unavailable")
                return
            for label, ok in checks.items():
                note(label, ok)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", type=Path)
    parser.add_argument("--sha256", required=True, help="Expected hash from the approved artifact record")
    parser.add_argument("--build", required=True, help="Expected remote build number")
    parser.add_argument("--team-id", required=True, help="Apple team ID from the approved signing record")
    parser.add_argument("--sdk", default="26.5")
    parser.add_argument("--minimum-os", default="16.4")
    parser.add_argument("--hermesc", help="Path to the compiler from the locked hermes-compiler package")
    parser.add_argument("--openssl", help="Path to OpenSSL for provisioning CMS verification")
    parser.add_argument("--codesign", default=shutil.which("codesign"))
    parser.add_argument("--ditto", default=shutil.which("ditto"))
    parser.add_argument("--app-config", type=Path, default=Path(__file__).resolve().parents[1] / "app.json")
    args = parser.parse_args()
    statuses = []

    def note(label, status, detail=""):
        if isinstance(status, bool):
            status = PASS if status else FAIL
        statuses.append(status)
        print(f"{status:<15} {label}" + (f" ({detail})" if detail else ""))

    try:
        inspect_archive(args, note)
    except (BadZipFile, KeyError, ValueError, struct.error, plistlib.InvalidFileException) as error:
        note("Artifact structure", FAIL, type(error).__name__)
    except (OSError, subprocess.SubprocessError) as error:
        note("Artifact inspection", BLOCKED, type(error).__name__)
    return 1 if FAIL in statuses else 2 if BLOCKED in statuses or NOT_TESTED in statuses else 0


if __name__ == "__main__":
    raise SystemExit(main())
