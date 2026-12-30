#!/usr/bin/env bash
# Build the upstream C++ core and JNI bridge; never connects to a device.
set -Eeuo pipefail

usage() {
  cat <<'EOF'
Usage: bash build-native.sh <arm64-v8a|armeabi-v7a|x86_64|x86> [Release|Debug]

Requires CMake >= 3.31, Ninja, Git, Android NDK r27d (27.3.13750724), and
VCPKG_ROOT at commit 080c143a31f5a773e45ab6c161dace7804d4e939 (bootstrapped).
Set ANDROID_NDK_HOME (or ANDROID_NDK_ROOT). No SDK or device is used here.
LOOPWALL_BUILD_ROOT optionally changes the absolute native build directory.
EOF
}
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
if [[ ${1:-} == --help || ${1:-} == -h ]]; then usage; exit 0; fi
[[ $# -ge 1 && $# -le 2 ]] || { usage >&2; exit 2; }
abi=$1
build_type=${2:-Release}
case "$abi" in
  arm64-v8a) triplet=arm64-android; triple=aarch64-linux-android; machine='AArch64' ;;
  armeabi-v7a) triplet=arm-neon-android; triple=arm-linux-androideabi; machine='ARM' ;;
  x86_64) triplet=x64-android; triple=x86_64-linux-android; machine='Advanced Micro Devices X86-64' ;;
  x86) triplet=x86-android; triple=i686-linux-android; machine='Intel 80386' ;;
  *) die "Unsupported ABI '$abi'." ;;
esac
[[ $build_type == Release || $build_type == Debug ]] || die 'Build type must be Release or Debug.'

android_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo_dir=$(cd -- "$android_dir/../../../.." && pwd)
ndk=${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}
[[ -n $ndk && -f $ndk/build/cmake/android.toolchain.cmake ]] || die 'Set ANDROID_NDK_HOME to an installed NDK.'
[[ -n ${VCPKG_ROOT:-} && -f $VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake ]] || die 'Set VCPKG_ROOT to a bootstrapped vcpkg checkout.'
export ANDROID_NDK_HOME="$ndk"
for tool in cmake ninja git; do command -v "$tool" >/dev/null || die "Missing tool: $tool"; done
required_vcpkg=080c143a31f5a773e45ab6c161dace7804d4e939
[[ $(git -C "$VCPKG_ROOT" rev-parse HEAD) == "$required_vcpkg" ]] || die "vcpkg must be pinned to $required_vcpkg."
grep -Eq '^Pkg.Revision[[:space:]]*=[[:space:]]*27\.3\.13750724[[:space:]]*$' "$ndk/source.properties" || die 'Use pinned NDK 27.3.13750724.'
case "$(uname -s)" in
  Linux*) host=linux-x86_64; exe= ;;
  Darwin*) host=darwin-x86_64; exe= ;;
  MINGW*|MSYS*|CYGWIN*) host=windows-x86_64; exe=.exe ;;
  *) die 'Unsupported build host.' ;;
esac
toolchain="$ndk/toolchains/llvm/prebuilt/$host"
readelf="$toolchain/bin/llvm-readelf$exe"
strip="$toolchain/bin/llvm-strip$exe"
stl="$toolchain/sysroot/usr/lib/$triple/libc++_shared.so"
[[ -x $readelf && -x $strip && -f $stl ]] || die "NDK toolchain is incomplete for $host / $abi."
build_root=${LOOPWALL_BUILD_ROOT:-"$repo_dir/build/player-android"}
[[ $build_root == /* || $build_root =~ ^[A-Za-z]:[/\\] ]] || die 'LOOPWALL_BUILD_ROOT must be absolute.'
build_dir="$build_root/native/$abi/$build_type"
stage_dir="$android_dir/app/src/main/jniLibs/$abi"
mkdir -p "$build_dir" "$stage_dir"

cmake -S "$android_dir/native" -B "$build_dir" -G Ninja \
  -DCMAKE_BUILD_TYPE="$build_type" \
  -DCMAKE_TOOLCHAIN_FILE="$VCPKG_ROOT/scripts/buildsystems/vcpkg.cmake" \
  -DVCPKG_CHAINLOAD_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
  -DVCPKG_MANIFEST_DIR="$android_dir/../../core" \
  -DVCPKG_TARGET_TRIPLET="$triplet" \
  -DVCPKG_OVERLAY_TRIPLETS="$android_dir/vcpkg/triplets" \
  -DVCPKG_OVERLAY_PORTS="$android_dir/vcpkg/ports" \
  -DVCPKG_INSTALLED_DIR="$build_root/vcpkg_installed" \
  -DANDROID_NDK="$ndk" -DCMAKE_ANDROID_NDK="$ndk" \
  -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-25 -DANDROID_STL=c++_shared \
  -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON \
  -DCMAKE_CXX_SCAN_FOR_MODULES=OFF \
  -DCMAKE_LIBRARY_OUTPUT_DIRECTORY="$build_dir/lib" \
  -DGARLIC_CORE_BUILD_TESTS=OFF
cmake --build "$build_dir" --target garlic-player --parallel "${CMAKE_BUILD_PARALLEL_LEVEL:-2}"

for name in libcore.so libgarlic-player.so; do
  [[ -f $build_dir/lib/$name ]] || die "Build did not produce $name."
  cp -- "$build_dir/lib/$name" "$stage_dir/$name"
  if [[ $build_type == Release ]]; then "$strip" --strip-unneeded "$stage_dir/$name"; fi
done
cp -- "$stl" "$stage_dir/libc++_shared.so"
# Fail before Gradle if a wrong-architecture or unresolved shared dependency is staged.
for name in libcore.so libgarlic-player.so libc++_shared.so; do
  actual_machine=$("$readelf" -h "$stage_dir/$name" | sed -n 's/^[[:space:]]*Machine:[[:space:]]*//p')
  [[ $actual_machine == "$machine" ]] || die "Wrong ELF architecture: $name ($actual_machine)."
  dynamic=$("$readelf" -d "$stage_dir/$name")
  soname=$(printf '%s\n' "$dynamic" | sed -n 's/.*(SONAME).*\[\([^]]*\)\].*/\1/p')
  [[ -z $soname || $soname == "$name" ]] || die "Unexpected Android SONAME '$soname' for $name."
  while IFS= read -r needed; do
    [[ -z $needed || -f $stage_dir/$needed ]] && continue
    case "$needed" in
      libandroid.so|liblog.so|libm.so|libdl.so|libc.so|libz.so|libjnigraphics.so|libOpenSLES.so|libaaudio.so|libmediandk.so) ;;
      *) die "$name depends on an unstaged library: $needed" ;;
    esac
  done < <(printf '%s\n' "$dynamic" | sed -n 's/.*(NEEDED).*\[\([^]]*\)\].*/\1/p')
done
printf 'Native libraries staged: %s\n' "$stage_dir"
