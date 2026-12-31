#!/usr/bin/env python3
"""Sign only expected, non-debuggable LoopWall releases on a clean runner."""
import base64
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

from android_versions import build_number, FIRST

# Public SHA-256 of the X.509 certificate installed on the original devices.
CERTIFICATE = "ed4ab22d86cf729da3dce48fcba42682e967ae916ad144fe8ed9d4a17c505f4b"
KEY_NAMES = ("ANDROID_KEYSTORE_BASE64", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD")
PLAYER_ABIS = ("arm64-v8a", "armeabi-v7a")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sdk_tools():
    root = Path(os.environ["ANDROID_HOME"]) / "build-tools"
    for version in ("36.0.0", "34.0.0"):
        tools = root / version
        if (tools / "lib/apksigner.jar").is_file():
            return tools
    raise ValueError("Install Android build tools 36.0.0 or 34.0.0")


def signer():
    return ["java", "-jar", str(sdk_tools() / "lib/apksigner.jar")]


def run(*args, cwd=None):
    return subprocess.check_output(args, cwd=cwd, text=True, encoding="utf-8", errors="replace")


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def packages(launcher, player):
    result = {}
    for product, version, abis in (("launcher", launcher, ("universal",)), ("player", player, PLAYER_ABIS)):
        if not version:
            continue
        number = build_number(product, version)
        require(number >= FIRST[product], f"{product} would not upgrade the field installation")
        for abi in abis:
            result[f"LoopWall-{product.title()}-{version}-{abi}-release"] = (product, version, abi)
    require(result, "No products selected")
    return result


def companions(stem, product):
    extras = ["-APACHE-2.0.txt", "-THIRD-PARTY-NOTICES.md", ".cdx.json"] if product == "launcher" else ["-third-party-notices.tar.gz"]
    return [stem + suffix for suffix in ["-AGPL-3.0.txt", "-README.txt", *extras]]


def checksums(directory, names):
    return "".join(f"{sha(directory / name)}  {name}\n" for name in names)


def verify_apk(path, product, version, abi, signed=True):
    number = build_number(product, version)
    require(number >= FIRST[product], "Version below field upgrade floor")
    code = number + (20000000 if product == "player" else 0)
    aapt = sdk_tools() / ("aapt.exe" if os.name == "nt" else "aapt")
    # Windows aapt cannot reliably open an absolute path with Chinese directory names.
    # Use the OS working directory and pass the ASCII artifact name to the tool.
    badging = run(aapt, "dump", "badging", path.name, cwd=path.parent)
    expected = f"package: name='com.sagiadinos.garlic.{product}' versionCode='{code}' versionName='v{version}'"
    require(badging.splitlines()[0].startswith(expected), f"Unexpected package or version: {path.name}")
    require("sdkVersion:'25'" in badging.splitlines(), "Unexpected minimum API")
    # Only the original signed Player 1084–1086 archives used compile SDK 34.
    historical = signed and product == "player" and 1084 <= number <= 1086
    compile_sdk = 34 if historical else 36
    require(f"compileSdkVersion='{compile_sdk}'" in badging.splitlines()[0], "Unexpected compile SDK")
    require("targetSdkVersion:'29'" in badging.splitlines(), "Unexpected target API")
    manifest = run(aapt, "dump", "xmltree", path.name, "AndroidManifest.xml", cwd=path.parent)
    for line in manifest.splitlines():
        if re.search(r"A: android:(testOnly|debuggable)\b", line):
            require(line.strip().endswith("(type 0x12)0x0"), "Refusing a testOnly/debuggable APK")
    with ZipFile(path) as apk:
        entries = apk.namelist()
        require(entries.count("AndroidManifest.xml") == 1, "Expected one Android manifest")
        abis = {s.split("/")[1] for s in entries if s.startswith("lib/") and s.endswith(".so")}
        if product == "player":
            require(abis == {abi}, f"Unexpected native ABIs: {abis}")
            for library in ("libcore.so", "libgarlic-player.so", "libc++_shared.so"):
                require(entries.count(f"lib/{abi}/{library}") == 1, f"Missing or duplicate {library}")
        else:
            require(abi == "universal" and not abis, "Launcher must be universal")
    if signed:
        report = run(*signer(), "verify", "--verbose", "--print-certs", path)
        fingerprints = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]+)$", report, re.M)
        require([fp.lower() for fp in fingerprints] == [CERTIFICATE], "Certificate mismatch or multiple signers")
        require("Verified using v2 scheme (APK Signature Scheme v2): true" in report, "Android 7.x needs v2 signing")
    return code


def validate_files(directory, products, signed):
    expected = {"PAIRING.txt", "PAIRING.txt.sha256"} if signed else set()
    rows = []
    for stem, (product, version, abi) in products.items():
        apk = stem + (".apk" if signed else "-unsigned.apk")
        names = [apk, *companions(stem, product)]
        sums = stem + "-SHA256SUMS.txt"
        expected.update([sums, *names])
        for name in [sums, *names]:
            path = directory / name
            require(path.is_file() and not path.is_symlink() and path.stat().st_size > 0, f"Missing or invalid {name}")
        code = verify_apk(directory / apk, product, version, abi, signed)
        # GNU sha256sum on Windows marks binary files with '*' instead of a space.
        listed = [line.replace(" *", "  ", 1) for line in (directory / sums).read_text(encoding="utf-8").splitlines()]
        require(sorted(listed) == sorted(checksums(directory, names).splitlines()), f"Checksum mismatch for {stem}")
        rows.append(f"{apk}  versionCode={code}  SHA256={sha(directory / apk)}")
    require({p.name for p in directory.iterdir()} == expected, "Unexpected or missing Android output files")
    return rows


def pairing(rows):
    return "\n".join(["LoopWall Android Release", "Source: " + os.environ["GITHUB_SHA"],
                      "Signing certificate SHA-256: " + CERTIFICATE,
                      "Verified Android v2 signature, package, version, ABI and production manifest.",
                      *rows, "Choose the Player ABI supported by your device. Do not uninstall to update.", ""])


def verify(directory, products):
    rows = validate_files(directory, products, True)
    report = pairing(rows)
    require((directory / "PAIRING.txt").read_text(encoding="utf-8") == report, "Incorrect pairing report")
    require((directory / "PAIRING.txt.sha256").read_text(encoding="utf-8") == checksums(directory, ["PAIRING.txt"]),
            "Pairing report digest mismatch")
    print(report)


def sign(source, destination, products):
    # Never pass keystore bytes or passwords to unrelated tools or write them in the workspace.
    values = {key: os.environ.pop(key, "") for key in KEY_NAMES}
    require(all(values.values()), "All four android-release environment secrets are required")
    validate_files(source, products, False)
    destination.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as temp:
        key = Path(temp) / "release.p12"
        key.write_bytes(base64.b64decode(values.pop("ANDROID_KEYSTORE_BASE64"), validate=True))
        key.chmod(0o600)
        alias = values.pop("ANDROID_KEY_ALIAS")
        key_env = {**os.environ, **values}
        try:
            cert = subprocess.check_output(["keytool", "-exportcert", "-keystore", key, "-alias", alias,
                                            "-storepass:env", "ANDROID_KEYSTORE_PASSWORD"],
                                           env=key_env, stderr=subprocess.DEVNULL)
            require(hashlib.sha256(cert).hexdigest() == CERTIFICATE, "Wrong release certificate. Signing cancelled.")
            for stem, (product, version, abi) in products.items():
                unsigned = source / (stem + "-unsigned.apk")
                aligned = Path(temp) / "aligned.apk"
                zipalign = sdk_tools() / ("zipalign.exe" if os.name == "nt" else "zipalign")
                subprocess.run([zipalign, "-f", "4", unsigned, aligned], check=True)
                apk = destination / (stem + ".apk")
                subprocess.run([*signer(), "sign", "--ks", key, "--ks-key-alias", alias,
                                "--ks-pass", "env:ANDROID_KEYSTORE_PASSWORD", "--key-pass", "env:ANDROID_KEY_PASSWORD",
                                "--v2-signing-enabled", "true", "--v4-signing-enabled", "false",
                                "--out", apk, aligned], env=key_env, check=True, stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL)
                other = companions(stem, product)
                for name in other:
                    shutil.copyfile(source / name, destination / name)
                (destination / (stem + "-SHA256SUMS.txt")).write_text(
                    checksums(destination, [apk.name, *other]), encoding="utf-8", newline="\n")
        except subprocess.CalledProcessError:
            raise SystemExit("Android signing failed. Check the protected keystore, alias and passwords.") from None
    # Key deleted before running final verification, reporting or uploading.
    names = []
    for stem, package in products.items():
        apk = destination / (stem + ".apk")
        code = verify_apk(apk, *package)
        names.append(f"{apk.name}  versionCode={code}  SHA256={sha(apk)}")
    (destination / "PAIRING.txt").write_text(pairing(names), encoding="utf-8", newline="\n")
    (destination / "PAIRING.txt.sha256").write_text(checksums(destination, ["PAIRING.txt"]), encoding="utf-8", newline="\n")


def main(argv):
    if argv[0] == "verify-apk":
        verify_apk(Path(argv[1]), *argv[2:])
        return
    products = packages(os.environ.get("LAUNCHER_VERSION"), os.environ.get("PLAYER_VERSION"))
    if argv[0] == "sign":
        sign(Path(argv[1]), Path(argv[2]), products)
    elif argv[0] == "verify":
        verify(Path(argv[1]), products)
    elif argv[0] == "check":
        validate_files(Path(argv[1]), products, False)
    else:
        raise SystemExit("Use check, sign, verify or verify-apk")


if __name__ == "__main__":
    main(sys.argv[1:])
