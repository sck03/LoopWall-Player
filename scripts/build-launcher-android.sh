#!/usr/bin/env bash
# Independent Android Launcher build; never installs or changes a device.
set -Eeuo pipefail

usage() {
  cat <<'EOF'
Usage: bash scripts/build-launcher-android.sh [options]
  --version VERSION  e.g. 1.0.0-loopwall.1004; final numeric build is required
  --release          Local release with the pinned production certificate
  --unsigned-release Stage an unsigned Release for the isolated signing job
  --also-test        With --release, build a separate debug-key testOnly APK
  --output DIR       Absolute output directory (default: dist/launcher-android)
  --help             Show this help

Prerequisites: JDK 21 (full suite) or 17 (up to API 35), SDK 36/build-tools 36.0.0, Bash and Python 3.
The Kotlin APK has no native libraries and targets Android API 25 or newer.
Release signing: ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD,
ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD. Use the same key for the paired player.
Debug is testOnly, always uses the local debug key and requires adb install -t.
EOF
}

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
launcher_dir="$repo_dir/launcher"
version=
variant=Debug
unsigned=false
also_test=false
output="$repo_dir/dist/launcher-android"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --version|--output)
      [[ $# -ge 2 && -n $2 ]] || die "Missing value for $1."
      case "$1" in --version) version=$2 ;; --output) output=$2 ;; esac
      shift 2 ;;
    --release|--unsigned-release)
      [[ $variant == Debug ]] || die 'Select a single signing mode.'
      variant=Release
      if [[ $1 == --unsigned-release ]]; then unsigned=true; fi
      shift ;;
    --also-test) also_test=true; shift ;;
    *) die "Unknown argument '$1'." ;;
  esac
done
[[ $also_test == false || ( $variant == Release && $unsigned == false ) ]] || die '--also-test requires --release.'
[[ $output == /* || $output =~ ^[A-Za-z]:[/\\] ]] || die '--output must be an absolute directory.'
for tool in java javac unzip sha256sum git python3 find; do
  command -v "$tool" >/dev/null || die "Missing tool: $tool"
done
if [[ -z $version ]]; then
  version=$(python3 "$repo_dir/scripts/android_versions.py" --local launcher)
fi
version=${version#v}
[[ $version =~ ^([0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+)?)\.([0-9]+)$ ]] || die 'Version must end with a numeric build, e.g. 1.0.0-loopwall.1004.'
base_version=${BASH_REMATCH[1]}
build_number=${BASH_REMATCH[3]}
[[ ${#build_number} -le 10 ]] || die 'Build number is too large.'
(( 10#$build_number >= 1 && 10#$build_number <= 2100000000 )) || die 'Build number must be between 1 and 2100000000.'
# Normalise leading zeros so manifest and Gradle agree on versionCode.
build_number=$((10#$build_number))
version="$base_version.$build_number"
jdk=$(java -version 2>&1 | sed -n 's/.*version "\([0-9]*\)\..*/\1/p')
[[ $jdk == 17 || $jdk == 21 ]] || die 'Use JDK 21 (full test suite) or JDK 17.'
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
[[ -n $sdk && -f $sdk/platforms/android-36/android.jar && -d $sdk/build-tools/36.0.0 ]] || die 'Set ANDROID_HOME to an SDK with platforms;android-36 and build-tools;36.0.0.'
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
if [[ $variant == Release && $unsigned == false ]]; then
  for name in ANDROID_KEYSTORE_PATH ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; do
    [[ -n ${!name:-} ]] || die "Signing requires $name."
  done
  [[ -f $ANDROID_KEYSTORE_PATH ]] || die 'ANDROID_KEYSTORE_PATH does not exist.'
else
  unset ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PATH ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD
  [[ $unsigned == false || ! -e $launcher_dir/keystore.properties ]] || die 'Remove local signing settings before unsigned builds.'
fi
build_root=${LOOPWALL_LAUNCHER_BUILD_ROOT:-"$repo_dir/build/launcher-android"}
[[ $build_root == /* || $build_root =~ ^[A-Za-z]:[/\\] ]] || die 'LOOPWALL_LAUNCHER_BUILD_ROOT must be absolute.'
mkdir -p -- "$build_root" "$output"
lock="$build_root/.android-build-lock"
mkdir "$lock" 2>/dev/null || die "An Android Launcher build already owns $lock."
trap 'rmdir -- "$lock"' EXIT
tasks=(testGarlicLauncherDebugUnitTest "assembleGarlicLauncher$variant" cyclonedxDirectBom)
if [[ $also_test == true ]]; then tasks+=(assembleGarlicLauncherDebug); fi
(
  cd -- "$launcher_dir"
  case "$(uname -s)" in
    MINGW*|MSYS*) wrapper=(./gradlew.bat) ;;
    *) wrapper=(bash ./gradlew) ;;
  esac
  arguments=(--no-daemon --console=plain "-PlauncherVersion=$base_version" "-PbuildNumber=$build_number")
  if [[ ${GITHUB_ACTIONS:-} == true && $unsigned == true ]]; then
    # Bound parallel lint, Kotlin and unit-test workers on shared runners.
    # Annotate the failing stage without publishing command output or environment values.
    "${wrapper[@]}" "${arguments[@]}" --max-workers=2 "${tasks[@]}" 2>&1 | awk '
      { print; fflush() }
      /^> Task :[[:alnum:]_:.-]+ FAILED/ { task = $3 }
      /Could not resolve|Could not GET|Could not HEAD|Could not download/ { reason = "dependency resolution" }
      /Too Many Requests|status code 429/ { reason = "artifact repository rate limit" }
      /[Tt]imed out|Connection reset/ { reason = "connection timeout or reset" }
      /Compilation error|^e: file:/ { reason = "compilation" }
      /There were failing tests/ { reason = "unit tests" }
      /daemon disappeared|OutOfMemoryError/ { reason = "Gradle process stopped or out of memory" }
      /BUILD FAILED|FAILURE: Build failed/ { failed = 1 }
      END {
        if (failed) printf "::error file=launcher/build.gradle::Launcher %s failed (%s). See the Gradle step for details.\\n",
          task ? task : "configuration", reason ? reason : "Gradle"
      }
    '
  else
    "${wrapper[@]}" "${arguments[@]}" "${tasks[@]}"
  fi
)
apksigner="$sdk/build-tools/36.0.0/apksigner"
[[ -x $apksigner ]] || apksigner="$sdk/build-tools/36.0.0/apksigner.bat"
aapt="$sdk/build-tools/36.0.0/aapt"
sbom="$launcher_dir/build/reports/sbom/garlic-launcher.cdx.json"
python3 - "$sbom" <<'PY'
import json, sys
from pathlib import Path
bom = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
if bom.get("bomFormat") != "CycloneDX" or not bom.get("components"):
    raise SystemExit("Expected a nonempty CycloneDX dependency manifest")
PY
package_launcher() {
  local variant=$1 lower_variant apk_dir apk badging manifest stem commit suffix=
  local -a apks
  lower_variant=$(printf '%s' "$variant" | tr '[:upper:]' '[:lower:]')
  apk_dir="$launcher_dir/build/outputs/apk/GarlicLauncher/$lower_variant"
  mapfile -d '' -t apks < <(find "$apk_dir" -maxdepth 1 -type f -name '*.apk' -print0)
  [[ ${#apks[@]} == 1 ]] || die "Expected one APK in $apk_dir."
  apk=${apks[0]}
  if [[ $unsigned == false ]]; then
    "$apksigner" verify --verbose "$apk"
    if [[ $variant == Release ]]; then
      python3 "$repo_dir/scripts/android_sign.py" verify-apk "$apk" launcher "$version" "universal"
    fi
  else
    [[ $apk == *-unsigned.apk ]] || die 'Expected unsigned release output.'
    suffix=-unsigned
  fi
  badging=$("$aapt" dump badging "$apk" | tr -d '\r')
  grep -Fq "package: name='com.sagiadinos.garlic.launcher' versionCode='$build_number' versionName='v$version'" <<<"$badging" || die 'Unexpected APK identity or version.'
  grep -Fxq "sdkVersion:'25'" <<<"$badging" || die 'Unexpected minimum Android API level.'
  manifest=$("$aapt" dump xmltree "$apk" AndroidManifest.xml | tr -d '\r')
  if [[ $variant == Debug ]]; then
    grep -Eq 'android:testOnly\(.*\)=\(type 0x12\)0xffffffff' <<<"$manifest" || die 'Test APK must declare android:testOnly.'
  elif grep -Eq 'android:(testOnly|debuggable)\(.*\)=\(type 0x12\)0xffffffff' <<<"$manifest"; then
    die 'Ordinary Launcher must not be testOnly or debuggable.'
  fi
  if unzip -Z1 "$apk" | grep '^lib/' >/dev/null; then die 'Launcher unexpectedly contains native libraries; review its architecture support.'; fi
  stem="LoopWall-Launcher-$version-universal-$lower_variant"
  cp -- "$apk" "$output/$stem$suffix.apk"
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
    printf 'Build: JDK%s, SDK36/build-tools36.0.0, Gradle8.13, AGP8.12.3, API25+, target API29.\n' "$jdk"
    printf 'Kotlin 2.1.20, no ABI-specific native libraries. Includes unit tests and a runtime CycloneDX SBOM.\n'
    printf 'Package remains com.sagiadinos.garlic.launcher for upstream compatibility.\n'
    printf 'Player control and installation require a player signed with the SAME certificate.\n'
    if [[ $variant == Debug ]]; then
      printf 'TEST ONLY: use adb install -r -t. Revoke test administration and verify removal before installing the ordinary APK.\n'
    else printf 'ORDINARY BUILD: use as Android HOME. Device Owner is optional and may require a factory reset to remove.\n'; fi
    printf 'Check PAIRING.txt in signed CI products. Never install unsigned staging files.\n'
    printf 'Use Android settings or Manager to select HOME. Installation alone does not grant management rights.\n'
  } > "$output/$stem-README.txt"
  (
    cd -- "$output"
    sha256sum "$stem$suffix.apk" "$stem-AGPL-3.0.txt" "$stem-THIRD-PARTY-NOTICES.md" \
      "$stem-APACHE-2.0.txt" "$stem.cdx.json" "$stem-README.txt" > "$stem-SHA256SUMS.txt"
  )
  printf 'Android Launcher ready: %s/%s%s.apk\n' "$output" "$stem" "$suffix"
}

package_launcher "$variant"
if [[ $also_test == true ]]; then package_launcher Debug; fi
