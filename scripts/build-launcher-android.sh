#!/usr/bin/env bash
# Independent Android Launcher build; never installs or changes a device.
set -Eeuo pipefail

usage() {
  cat <<'EOF'
Usage: bash scripts/build-launcher-android.sh [options]
  --version VERSION  e.g. 1.0.0-loopwall.1001; final numeric build is required
  --release          Build a release APK (requires all signing variables)
  --output DIR       Absolute output directory (default: dist/launcher-android)
  --help             Show this help

Prerequisites: JDK 17, Android SDK 36/build-tools 36.0.0, Bash and Python 3.
The Java-only APK supports every architecture on Android API 25 or newer.
Release signing: ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD,
ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD. Use the same key for the paired player.
Without a supplied key, Debug uses the local Android debug keystore.
EOF
}

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
launcher_dir="$repo_dir/launcher"
version=
variant=Debug
output="$repo_dir/dist/launcher-android"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --version|--output)
      [[ $# -ge 2 && -n $2 ]] || die "Missing value for $1."
      case "$1" in --version) version=$2 ;; --output) output=$2 ;; esac
      shift 2 ;;
    --release) variant=Release; shift ;;
    *) die "Unknown argument '$1'." ;;
  esac
done
[[ $output == /* || $output =~ ^[A-Za-z]:[/\\] ]] || die '--output must be an absolute directory.'
for tool in java javac unzip sha256sum git python3 find; do
  command -v "$tool" >/dev/null || die "Missing tool: $tool"
done
if [[ -z $version ]]; then
  base=$(sed -n 's/^launcherVersion=//p' "$launcher_dir/gradle.properties" | tr -d '\r')
  version="$base.$((1000 + ${GITHUB_RUN_NUMBER:-1}))"
fi
version=${version#v}
[[ $version =~ ^([0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+)?)\.([0-9]+)$ ]] || die 'Version must end with a numeric build, e.g. 1.0.0-loopwall.1001.'
base_version=${BASH_REMATCH[1]}
build_number=${BASH_REMATCH[3]}
[[ ${#build_number} -le 10 ]] || die 'Build number is too large.'
(( 10#$build_number >= 1 && 10#$build_number <= 2100000000 )) || die 'Build number must be between 1 and 2100000000.'
# Normalise leading zeros so manifest and Gradle agree on versionCode.
build_number=$((10#$build_number))
version="$base_version.$build_number"
java -version 2>&1 | head -n 1 | grep -Eq 'version "17\.' || die 'JDK 17 is required.'
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
[[ -n $sdk && -f $sdk/platforms/android-36/android.jar && -d $sdk/build-tools/36.0.0 ]] || die 'Set ANDROID_HOME to an SDK with platforms;android-36 and build-tools;36.0.0.'
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
if [[ $variant == Release || -n ${ANDROID_KEYSTORE_PATH:-} ]]; then
  for name in ANDROID_KEYSTORE_PATH ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; do
    [[ -n ${!name:-} ]] || die "Signing requires $name."
  done
  [[ -f $ANDROID_KEYSTORE_PATH ]] || die 'ANDROID_KEYSTORE_PATH does not exist.'
fi
build_root=${LOOPWALL_LAUNCHER_BUILD_ROOT:-"$repo_dir/build/launcher-android"}
[[ $build_root == /* || $build_root =~ ^[A-Za-z]:[/\\] ]] || die 'LOOPWALL_LAUNCHER_BUILD_ROOT must be absolute.'
mkdir -p -- "$build_root" "$output"
lock="$build_root/.android-build-lock"
mkdir "$lock" 2>/dev/null || die "An Android Launcher build already owns $lock."
trap 'rmdir -- "$lock"' EXIT
(
  cd -- "$launcher_dir"
  bash ./gradlew --no-daemon --console=plain "-PlauncherVersion=$base_version" "-PbuildNumber=$build_number" \
    testGarlicLauncherDebugUnitTest "assembleGarlicLauncher$variant" cyclonedxDirectBom
)
lower_variant=$(printf '%s' "$variant" | tr '[:upper:]' '[:lower:]')
apk_dir="$launcher_dir/build/outputs/apk/GarlicLauncher/$lower_variant"
mapfile -d '' -t apks < <(find "$apk_dir" -maxdepth 1 -type f -name '*.apk' -print0)
[[ ${#apks[@]} == 1 ]] || die "Expected one APK in $apk_dir."
apk=${apks[0]}
apksigner="$sdk/build-tools/36.0.0/apksigner"
[[ -x $apksigner ]] || apksigner="$sdk/build-tools/36.0.0/apksigner.bat"
"$apksigner" verify --verbose "$apk"
badging=$("$sdk/build-tools/36.0.0/aapt" dump badging "$apk")
printf '%s\n' "$badging" | grep -Fq "package: name='com.sagiadinos.garlic.launcher' versionCode='$build_number' versionName='v$version'" || die 'Unexpected APK identity or version.'
printf '%s\n' "$badging" | grep -Fxq "sdkVersion:'25'" || die 'Unexpected minimum Android API level.'
if unzip -Z1 "$apk" | grep -q '^lib/'; then die 'Launcher unexpectedly contains native libraries; review its architecture support.'; fi
sbom="$launcher_dir/build/reports/sbom/garlic-launcher.cdx.json"
python3 - "$sbom" <<'PY'
import json, sys
from pathlib import Path
bom = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
if bom.get("bomFormat") != "CycloneDX" or not bom.get("components"):
    raise SystemExit("Expected a nonempty CycloneDX dependency manifest")
PY
stem="LoopWall-Launcher-$version-universal-$lower_variant"
cp -- "$apk" "$output/$stem.apk"
cp -- "$launcher_dir/LICENSE" "$output/$stem-AGPL-3.0.txt"
cp -- "$launcher_dir/THIRD-PARTY-NOTICES.md" "$output/$stem-THIRD-PARTY-NOTICES.md"
cp -- "$launcher_dir/licenses/APACHE-2.0.txt" "$output/$stem-APACHE-2.0.txt"
cp -- "$sbom" "$output/$stem.cdx.json"
commit=$(git -C "$repo_dir" rev-parse HEAD)
{
  printf 'LoopWall Launcher %s / universal / %s\n' "$version" "$variant"
  printf 'Based on Garlic Launcher by Nikolaos Sagiadinos; AGPLv3.\n'
  printf 'Complete corresponding source: https://github.com/sck03/LoopWall-Player/tree/%s\n' "$commit"
  printf 'Upstream: https://github.com/garlic-signage/garlic-launcher\n'
  printf 'Build: JDK17, SDK36/build-tools36.0.0, Gradle8.13, AGP8.12.3, API25+, target API29.\n'
  printf 'Java-only APK; no ABI-specific native libraries. Unit tests and runtime CycloneDX SBOM included in the build.\n'
  printf 'Package remains com.sagiadinos.garlic.launcher for upstream compatibility.\n'
  printf 'Player control and installation require a player signed with the SAME certificate.\n'
  if [[ $variant == Debug ]]; then
    printf 'DEBUG BUILD: without persistent signing secrets, CI uses a temporary development key.\n'
    printf 'Only APKs from the same paired CI build are guaranteed to share that key.\n'
    printf 'Different build keys cannot update each other or the official apps. No uninstall is performed.\n'
  else printf 'RELEASE BUILD: signed with the repository owner-supplied key; preserve it for all future updates.\n'; fi
  printf 'Select this launcher as Android Home manually; device-owner/root changes are not automatic.\n'
} > "$output/$stem-README.txt"
(
  cd -- "$output"
  sha256sum "$stem.apk" "$stem-AGPL-3.0.txt" "$stem-THIRD-PARTY-NOTICES.md" \
    "$stem-APACHE-2.0.txt" "$stem.cdx.json" "$stem-README.txt" > "$stem-SHA256SUMS.txt"
)
printf 'Android Launcher ready: %s/%s.apk\n' "$output" "$stem"
