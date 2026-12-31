#!/usr/bin/env bash
# Independent Android product entry point. Does not install or deploy an APK.
set -Eeuo pipefail

usage() {
  cat <<'EOF'
Usage: bash scripts/build-player-android.sh [options]
  --abi ABI          arm64-v8a (default), armeabi-v7a, x86_64, or x86
  --version VERSION  e.g. 2.0.0-loopwall.1084; final numeric build is required
  --release          Local release with the pinned production certificate
  --unsigned-release Stage an unsigned Release for the isolated signing job
  --output DIR       Absolute output directory (default: dist/player-android)
  --help             Show this help

Prerequisites: JDK 17, Android SDK 36/build-tools 36.0.0, NDK 27.3.13750724,
CMake >=3.31, Ninja, and pinned/bootstrapped VCPKG_ROOT. Set ANDROID_HOME and
ANDROID_NDK_HOME. The default output is an installable DEBUG-SIGNED APK.
Release signing: ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD,
ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD. Never put the private key in Git.
EOF
}
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
android_dir="$repo_dir/player/src/player-ui/android"
abi=arm64-v8a
version=
variant=Debug
unsigned=false
output="$repo_dir/dist/player-android"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --abi|--version|--output)
      [[ $# -ge 2 && -n $2 ]] || die "Missing value for $1."
      case "$1" in --abi) abi=$2 ;; --version) version=$2 ;; --output) output=$2 ;; esac
      shift 2 ;;
    --release|--unsigned-release)
      [[ $variant == Debug ]] || die 'Select a single signing mode.'
      variant=Release
      if [[ $1 == --unsigned-release ]]; then unsigned=true; fi
      shift ;;
    *) die "Unknown argument '$1'." ;;
  esac
done
case "$abi" in arm64-v8a|armeabi-v7a|x86_64|x86) ;; *) die "Unsupported ABI '$abi'." ;; esac
[[ $output == /* || $output =~ ^[A-Za-z]:[/\\] ]] || die '--output must be an absolute directory.'
if [[ -z $version ]]; then
  version=$(python3 "$repo_dir/scripts/android_versions.py" --local player)
fi
version=${version#v}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z]+)?\.([0-9]+)$ ]] || die 'Version must end with a numeric build, e.g. 2.0.0-loopwall.100.'
build_number=${BASH_REMATCH[2]}
[[ ${#build_number} -le 10 ]] || die 'Build number is too large.'
(( 10#$build_number >= 1 && 10#$build_number <= 2079999999 )) || die 'Build number must be between 1 and 2079999999.'
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
[[ -n $sdk && -f $sdk/platforms/android-36/android.jar && -d $sdk/build-tools/36.0.0 ]] || die 'Set ANDROID_HOME to an SDK with platforms;android-36 and build-tools;36.0.0.'
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
for tool in java javac python3 unzip sha256sum git tar find; do command -v "$tool" >/dev/null || die "Missing tool: $tool"; done
java -version 2>&1 | head -n 1 | grep -Eq 'version "17\.' || die 'JDK 17 is required.'
if [[ $variant == Release && $unsigned == false ]]; then
  for name in ANDROID_KEYSTORE_PATH ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; do
    [[ -n ${!name:-} ]] || die "--release requires $name."
  done
  [[ -f $ANDROID_KEYSTORE_PATH ]] || die 'ANDROID_KEYSTORE_PATH does not exist.'
else
  unset ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PATH ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD
fi

build_root=${LOOPWALL_BUILD_ROOT:-"$repo_dir/build/player-android"}
[[ $build_root == /* || $build_root =~ ^[A-Za-z]:[/\\] ]] || die 'LOOPWALL_BUILD_ROOT must be absolute.'
export LOOPWALL_BUILD_ROOT="$build_root"
mkdir -p "$build_root" "$output"
lock="$build_root/.android-build-lock"
mkdir "$lock" 2>/dev/null || die "An Android build already owns $lock; wait for it to finish."
version_file="$repo_dir/player/src/player-ui/VERSION"
version_backup=$(mktemp "$build_root/version-backup.XXXXXX")
cp -p -- "$version_file" "$version_backup"
cleanup() {
  code=$?
  trap - EXIT
  cp -p -- "$version_backup" "$version_file"
  rm -f -- "$version_backup"
  rmdir -- "$lock"
  exit "$code"
}
trap cleanup EXIT
printf 'v%s\n' "$version" > "$version_file"
bash "$android_dir/build-native.sh" "$abi" Release
(
  cd -- "$android_dir"
  bash ./gradlew --no-daemon --console=plain "-PplayerAbi=$abi" testDebugUnitTest "assemble$variant"
)
lower_variant=$(printf '%s' "$variant" | tr '[:upper:]' '[:lower:]')
suffix=
if [[ $unsigned == true ]]; then suffix=-unsigned; fi
apk="$android_dir/app/build/outputs/apk/$lower_variant/app-$lower_variant$suffix.apk"
[[ -f $apk ]] || die "Expected an APK at $apk."
for lib in libcore.so libgarlic-player.so libc++_shared.so; do
  unzip -Z1 "$apk" | grep -Fx "lib/$abi/$lib" >/dev/null || die "APK is missing $abi/$lib."
done
unexpected=$(unzip -Z1 "$apk" | sed -n 's@^lib/\([^/]*\)/.*@\1@p' | sort -u | grep -Fxv "$abi" || true)
[[ -z $unexpected ]] || die "APK unexpectedly includes another ABI: $unexpected."
apksigner="$sdk/build-tools/36.0.0/apksigner"
[[ -x $apksigner ]] || apksigner="$sdk/build-tools/36.0.0/apksigner.bat"
if [[ $unsigned == false ]]; then
  "$apksigner" verify --verbose "$apk"
  if [[ $variant == Release ]]; then
    python3 "$repo_dir/scripts/android_sign.py" verify-apk "$apk" player "$version" "$abi"
  fi
fi
stem="LoopWall-Player-$version-$abi-$lower_variant"
cp -- "$apk" "$output/$stem$suffix.apk"
cp -- "$repo_dir/player/LICENSE" "$output/$stem-AGPL-3.0.txt"
notices_dir=$(mktemp -d "$build_root/third-party-notices.XXXXXX")
notice_count=0
while IFS= read -r -d '' copyright; do
  relative=${copyright#"$build_root/vcpkg_installed/"}
  mkdir -p -- "$notices_dir/$(dirname -- "$relative")"
  cp -- "$copyright" "$notices_dir/$relative"
  notice_count=$((notice_count+1))
done < <(find "$build_root/vcpkg_installed" -type f -path '*/share/*/copyright' -print0)
(( notice_count > 0 )) || die 'No third-party license notices were found in vcpkg_installed.'
cp -- "$build_root/vcpkg_installed/vcpkg/status" "$notices_dir/vcpkg-installed-status.txt"
cp -- "$repo_dir/player/src/core/vcpkg.json" "$notices_dir/vcpkg.json"
cp -- "$android_dir/vcpkg/ports/openssl/vcpkg.json" "$notices_dir/openssl-overlay-vcpkg.json"
cp -- "$android_dir/licenses/APACHE-2.0.txt" "$notices_dir/APACHE-2.0.txt"
{
  printf 'Kotlin standard library 2.1.20, JetBrains, Apache-2.0: https://github.com/JetBrains/kotlin/tree/v2.1.20\n'
  printf 'JetBrains annotations 13.0, Apache-2.0: https://github.com/JetBrains/java-annotations\n'
  printf 'vcpkg commit/baseline: 080c143a31f5a773e45ab6c161dace7804d4e939\n'
  printf 'Port names and exact versions: vcpkg-installed-status.txt\n'
  printf 'Port source URLs and hashes: corresponding vcpkg commit ports/ and versions/ directories.\n'
  printf 'OpenSSL overlay source URL/hash: player/src/player-ui/android/vcpkg/ports/openssl/portfile.cmake.\n'
  printf 'Build commands: scripts/build-player-android.sh and Android build-native.sh in the corresponding source.\n'
  printf 'Android libc++: Apache-2.0 WITH LLVM-exception; full NDK licenses are available at https://android.googlesource.com/platform/ndk/+/refs/tags/ndk-r27d/NOTICE\n'
} > "$notices_dir/DEPENDENCY-SOURCES.txt"
ndk=${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}
for ndk_notice in NOTICE NOTICE.toolchain; do
  if [[ -f $ndk/$ndk_notice ]]; then cp -- "$ndk/$ndk_notice" "$notices_dir/NDK-$ndk_notice"; fi
done
tar -C "$notices_dir" -czf "$output/$stem-third-party-notices.tar.gz" .
commit=$(git -C "$repo_dir" rev-parse HEAD)
{
  printf 'LoopWall Player %s / %s / %s\n' "$version" "$abi" "$variant"
  printf 'Based on Garlic Player 2.x; original author Nikolaos Sagiadinos. AGPLv3.\n'
  printf 'Complete corresponding source: https://github.com/sck03/LoopWall-Player/tree/%s\n' "$commit"
  printf 'Upstream source: https://github.com/garlic-signage/garlic-player\n'
  printf 'Dependency licenses, versions, source references: %s-third-party-notices.tar.gz\n' "$stem"
  printf 'Build: JDK17, SDK36/build-tools36.0.0, NDK27.3.13750724, Gradle8.13, AGP8.12.3, API25+, target API29.\n'
  if [[ $variant == Debug ]]; then
    printf 'DEBUG SIGNATURE: CI generates a new debug key unless its keystore is preserved.\n'
    printf 'Different keys cannot update each other or the official APK. No uninstall is performed.\n'
  else printf 'Use only the final -release.apk after verification against the LoopWall release certificate.\n'; fi
  printf 'Package identity remains com.sagiadinos.garlic.player. Back up data before manual package changes.\n'
} > "$output/$stem-README.txt"
(
  cd -- "$output"
  sha256sum "$stem$suffix.apk" "$stem-AGPL-3.0.txt" "$stem-README.txt" "$stem-third-party-notices.tar.gz" > "$stem-SHA256SUMS.txt"
)
printf 'Android product ready: %s/%s%s.apk\n' "$output" "$stem" "$suffix"
