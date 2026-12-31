"""Release guards. No SDK, network or production credentials required."""
import base64
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import android_sign as signing
from android_versions import DELIVERED, FIRST, build_number, history, plan

LAUNCHER = "1.0.0-loopwall.1004"
PLAYER = "2.0.0-loopwall.1084"
MAIN = "refs/heads/main"


class Versions(unittest.TestCase):
    def setUp(self):
        self.floors = history([], [], "1", "4")

    def test_first_pair_upgrades_field_builds(self):
        result = plan("launcher", True, "", "", MAIN, {k: n - 1 for k, n in FIRST.items()})
        self.assertEqual((LAUNCHER, PLAYER), (result["launcher"], result["player"]))
        self.assertEqual("LoopWall-Android-L1004-P1084", result["artifact"])
        self.assertEqual(["universal", *signing.PLAYER_ABIS], json.loads(result["targets"]))

    def test_nonpublic_delivery_survives_artifact_expiry(self):
        self.assertEqual(DELIVERED, self.floors)
        next_pair = plan("launcher", True, "", "", MAIN, self.floors)
        for kind, version in (("launcher", LAUNCHER), ("player", PLAYER)):
            self.assertGreaterEqual(self.floors[kind], build_number(kind, version))
            self.assertEqual(self.floors[kind] + 1, build_number(kind, next_pair[kind]))
            with self.assertRaises(ValueError):
                plan(kind, False, version, "", MAIN, self.floors)

    def test_independent_versions_shared_between_both_workflows(self):
        release = {"draft": False, "assets": [
            {"name": f"LoopWall-Launcher-{LAUNCHER}-universal-release.apk"},
            {"name": "LoopWall-Player-1.0.0-loopwall.1168-armeabi-v7a-release.apk"},
            {"name": "LoopWall-Player-9.0.0-loopwall.1164-arm64-v8a-release.apk"}]}

        def artifact(name, run=3, repo=1, branch="main"):
            return {"name": "LoopWall-Android-" + name, "workflow_run": {
                "head_repository_id": repo, "id": run, "head_branch": branch}}

        floors = history([release], [artifact("L1018-P1166"), artifact("L0-P1170", branch="player-v2"),
                         artifact("L2000-P2000", repo=2), artifact("L3000-P3000", branch="experiment"),
                         artifact("L4000-P4000", run=4)], "1", "4")
        self.assertEqual({"launcher": 1018, "player": 1170}, floors)
        self.assertEqual("LoopWall-Android-L0-P1171", plan("player", False, "", "", MAIN, floors)["artifact"])
        self.assertEqual("LoopWall-Android-L1019-P0", plan("launcher", False, "", "", MAIN, floors)["artifact"])

    def test_only_trusted_refs_and_increasing_versions(self):
        for version in ("v", "  ", "2.0.0-loopwall.0", "v2.0.0-loopwall.01084", "2.0.0-loopwall.1083",
                        "2.0.0-loopwall.2080000000", PLAYER + "\nUNEXPECTED=1"):
            with self.subTest(version=version), self.assertRaises(ValueError):
                plan("player", False, version, "", MAIN, self.floors)
        for ref in ("refs/tags/launcher-v" + LAUNCHER, "refs/heads/feature", "refs/tags/player-v"):
            with self.assertRaises(ValueError):
                plan("player", False, "", "", ref, self.floors)
        with self.assertRaises(ValueError):
            plan("launcher", False, "", PLAYER, MAIN, self.floors)
        with self.assertRaises(ValueError):
            plan("launcher", True, "", "v", MAIN, self.floors)
        with self.assertRaises(ValueError):
            build_number("launcher", "1.0.0-loopwall.2100000001")
        tag = "player-v" + plan("player", False, "", "", MAIN, self.floors)["player"]
        self.assertEqual(tag, plan("player", False, "", "", "refs/tags/" + tag, self.floors)["tag"])


class WorkflowIsolation(unittest.TestCase):
    def test_android_uses_kotlin_and_the_same_android_36_platform(self):
        root = Path(__file__).resolve().parents[1]
        shared = (root / ".github/workflows/android-products.yml").read_text(encoding="utf-8")
        self.assertIn("'platforms;android-36' 'build-tools;36.0.0'", shared)
        self.assertIn("ref: ${{ inputs.core_review || github.sha }}", shared)
        self.assertIn('python3 scripts/upstream-config.py verify "$GITHUB_SHA" "$CORE_REVIEW"', shared)
        for name in ("launcher", "player/src/player-ui/android/app"):
            module = root / name
            gradle = (module / "build.gradle").read_text(encoding="utf-8")
            self.assertIn("org.jetbrains.kotlin.android", gradle)
            self.assertRegex(gradle, r"compileSdk\s*=?\s*36\b")
            self.assertRegex(gradle, r"minSdk\s*=?\s*25\b")
            self.assertRegex(gradle, r"targetSdk\s*=?\s*29\b")
            self.assertIn("36.0.0", gradle)
            self.assertTrue(any((module / "src/main/kotlin").rglob("*.kt")))
            self.assertFalse(list((module / "src/main").rglob("*.java")))

    def test_both_entry_points_use_the_same_protected_signing_job(self):
        folder = Path(__file__).resolve().parents[1] / ".github/workflows"
        jobs = []
        for product in ("launcher", "player"):
            contents = (folder / f"build-{product}.yml").read_text(encoding="utf-8")
            before, signing_job = contents.split("\n  sign:\n")
            signing_job, after = signing_job.split("\n  publish:\n")
            self.assertIn("environment: android-release", signing_job)
            self.assertIn("android-production", before)
            self.assertNotIn("secrets", after)
            self.assertNotIn("secrets.", before)
            self.assertNotIn("secrets: inherit", contents)
            self.assertEqual(len(signing.KEY_NAMES), signing_job.count("secrets."))
            for name in signing.KEY_NAMES:
                self.assertIn("secrets." + name, signing_job)
            jobs.append(signing_job)
        self.assertEqual(*jobs)
        for workflow in ("android-products.yml", "android-publish.yml"):
            shared = (folder / workflow).read_text(encoding="utf-8")
            self.assertNotIn("secrets.", shared)
            self.assertNotIn("environment: android-release", shared)


class Signing(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.products = signing.packages(LAUNCHER, "")
        self.stem, self.package = next(iter(self.products.items()))
        self.apk = self.root / (self.stem + "-unsigned.apk")
        with ZipFile(self.apk, "w") as apk:
            apk.writestr("AndroidManifest.xml", b"fixture")
        self.badging = ("package: name='com.sagiadinos.garlic.launcher' versionCode='1004' "
                        f"versionName='v{LAUNCHER}' compileSdkVersion='36'\nsdkVersion:'25'\ntargetSdkVersion:'29'\n")
        self.report = ("Verified using v2 scheme (APK Signature Scheme v2): true\n"
                       "Signer #1 certificate SHA-256 digest: " + signing.CERTIFICATE + "\n")

    def verify(self, manifest="", badging=None, report=None):
        with patch.object(signing, "sdk_tools", return_value=self.root), \
                patch.object(signing, "run", side_effect=[badging or self.badging, manifest, report or self.report]):
            return signing.verify_apk(self.apk, *self.package)

    def test_accept_single_matching_v2_signer(self):
        self.assertEqual(1004, self.verify())

    def test_new_unsigned_builds_require_compile_36_but_keep_target_29(self):
        for compile_sdk, target, valid in [(36, 29, True), (34, 29, False), (36, 36, False)]:
            data = self.badging.replace("='36'", f"='{compile_sdk}'").replace(":'29'", f":'{target}'")
            with self.subTest(compile=compile_sdk, target=target), \
                    patch.object(signing, "sdk_tools", return_value=self.root), \
                    patch.object(signing, "run", side_effect=[data, ""]):
                if valid:
                    self.assertEqual(1004, signing.verify_apk(self.apk, *self.package, signed=False))
                else:
                    with self.assertRaises(ValueError):
                        signing.verify_apk(self.apk, *self.package, signed=False)

    def test_sdk_34_exception_is_only_for_the_three_signed_player_archives(self):
        abi = signing.PLAYER_ABIS[0]
        with ZipFile(self.apk, "a") as apk:
            for name in ("libcore.so", "libgarlic-player.so", "libc++_shared.so"):
                apk.writestr(f"lib/{abi}/{name}", b"fixture")
        for number in (1084, 1085, 1086, 1087):
            version = f"2.0.0-loopwall.{number}"
            data = (f"package: name='com.sagiadinos.garlic.player' versionCode='{20000000 + number}' "
                    f"versionName='v{version}' compileSdkVersion='34'\nsdkVersion:'25'\ntargetSdkVersion:'29'\n")
            for signed in (True, False):
                with self.subTest(number=number, signed=signed), \
                        patch.object(signing, "sdk_tools", return_value=self.root), \
                        patch.object(signing, "run", side_effect=[data, "", self.report]):
                    if signed and number <= 1086:
                        self.assertEqual(20000000 + number, signing.verify_apk(self.apk, "player", version, abi))
                    else:
                        with self.assertRaisesRegex(ValueError, "compile SDK"):
                            signing.verify_apk(self.apk, "player", version, abi, signed=signed)
        with self.assertRaisesRegex(ValueError, "compile SDK"):
            self.verify(badging=self.badging.replace("='36'", "='34'"))

    def test_aapt_receives_only_filename_under_non_ascii_folder(self):
        parent = self.root / "签名验证"
        parent.mkdir()
        self.apk = self.apk.rename(parent / self.apk.name)
        with patch.object(signing, "sdk_tools", return_value=self.root), \
                patch.object(signing, "run", side_effect=[self.badging, "", self.report]) as invoke:
            self.assertEqual(1004, signing.verify_apk(self.apk, *self.package))
        for call in invoke.call_args_list[:2]:
            self.assertEqual(parent, call.kwargs["cwd"])
            self.assertEqual(self.apk.name, call.args[3])

    def test_reject_debug_test_wrong_package_wrong_api_and_wrong_version(self):
        for flag in ("debuggable", "testOnly"):
            with self.assertRaisesRegex(ValueError, "testOnly"):
                self.verify(f"A: android:{flag}(0x0101000f)=(type 0x12)0xffffffff")
        for field in ("1004", "launcher", "25"):
            with self.assertRaises(ValueError):
                self.verify(badging=self.badging.replace(field, "0"))

    def test_reject_wrong_or_additional_signer_and_missing_v2(self):
        for report in (self.report.replace(signing.CERTIFICATE, "0" * 64),
                       self.report + self.report.replace("#1", "#2"), self.report.replace("true", "false")):
            with self.assertRaises(ValueError):
                self.verify(report=report)

    def test_no_fallback_without_credentials(self):
        with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(ValueError, "four"):
            signing.sign(self.root, self.root / "outputs", self.products)
        self.assertFalse((self.root / "outputs").exists())

    def test_wrong_key_refused_before_signing_and_removed(self):
        values = dict.fromkeys(signing.KEY_NAMES, "fixture")
        values.update(ANDROID_KEYSTORE_BASE64=base64.b64encode(b"fixture").decode(), RUNNER_TEMP=str(self.root))
        with patch.dict(os.environ, values), patch.object(signing, "validate_files"), \
                patch.object(signing.subprocess, "check_output", return_value=b"different certificate"), \
                patch.object(signing.subprocess, "run") as run, self.assertRaisesRegex(ValueError, "Wrong release"):
            signing.sign(self.root, self.root / "outputs", self.products)
        run.assert_not_called()
        self.assertEqual([], list(self.root.rglob("*.p12")))

    def test_verify_exact_file_set_and_hashes(self):
        names = signing.companions(self.stem, "launcher")
        for name in names:
            (self.root / name).write_text("notice")
        sums = self.root / (self.stem + "-SHA256SUMS.txt")
        sums.write_text(signing.checksums(self.root, [self.apk.name, *names]))
        with patch.object(signing, "verify_apk", return_value=1004):
            signing.validate_files(self.root, self.products, False)
            extra = self.root / "unexpected.apk"
            extra.write_bytes(b"extra")
            with self.assertRaisesRegex(ValueError, "Unexpected"):
                signing.validate_files(self.root, self.products, False)
            extra.unlink()
            (self.root / names[0]).write_text("changed")
            with self.assertRaisesRegex(ValueError, "Checksum"):
                signing.validate_files(self.root, self.products, False)


if __name__ == "__main__":
    unittest.main()
