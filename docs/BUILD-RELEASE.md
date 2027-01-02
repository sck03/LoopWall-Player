# 构建与发布

管理器、播放器和 Launcher 分别构建，使用独立工作流、入口与标签，不要求 PHP、服务端或外部数据库。第三方 Actions 采用核查时最新稳定版并固定完整提交 SHA（2026-12-30：checkout 7.0.1、setup-node 7.2.0、setup-java 6.3.0、upload-artifact 7.0.2、download-artifact 8.0.2）；应用依赖继续使用锁文件，平台工具链按各模块要求选择，不使用 preview/nightly 代替稳定工具链。

[验证记录](VALIDATION.md) 区分实际交付、GitHub 构建与历史发布。`launcher-build-2` 和 `player-v2.0.0-loopwall.1082` 使用旧开发证书，不能更新现有现场安装。

## Windows x64 管理器

GitHub → Actions → **Build Windows manager** → Run workflow。`Lite` 是默认，`Full` 包含完整 WebView2，`Both` 同时输出。成功后下载 `windows-manager-x64` artifact，内含 ZIP 与 SHA256 校验文件；artifact 外层 ZIP 只是 GitHub 的下载封装，运行包在其内部。

本地使用 PowerShell 7、Node.js 24 LTS、Rust stable 的 `x86_64-pc-windows-gnu` host，以及 MSYS2 UCRT64 的 `mingw-w64-ucrt-x86_64-gcc` 和 `mingw-w64-ucrt-x86_64-binutils`。GitHub 工作流和本地便携包使用同一环境。在 PowerShell 中将 MSYS2 安装目录下的 `ucrt64\bin` 放到 PATH 前面，用 `Get-Command gcc.exe, objdump.exe` 确认两者均来自这个目录。管理器 EXE 与其同进程加载的 DLL 均须为 x64，不能混入 ARM64 或 x86 DLL。随包官方 ADB 是独立子进程，当前 `adb.exe` 与 `AdbWinApi.dll`、`AdbWinUsbApi.dll` 均为 x86，三者原样保留且架构一致；管理器不加载这些工具 DLL。

```powershell
rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
./scripts/build-manager.ps1 -Package Lite
# Full/Both 会从微软官方下载并按 config/manager-runtime.json 校验 Fixed Runtime
./scripts/build-manager.ps1 -Package Both
```

入口先校验 npm、Cargo、Tauri 与锁文件中的应用版本，再执行 `npm ci`、前端测试/构建、Cargo 锁定依赖的库测试和 `command_permissions` 权限测试、release 构建、DLL 依赖收集、便携目录和 ZIP 校验。测试使用独立 test profile，关闭调试信息和 LTO，减少测试链接时间及中间产物；成品继续使用 release 的 LTO、strip 与 abort 配置。两者都显式启用 `custom-protocol`，避免发布 EXE 尝试连接开发服务器；test 与 release 会分别保留各自需要的构建缓存，各阶段记录实际耗时。便携目录和 ZIP 均需包含离线节目库指南及数据保留说明。输出在 `windows-manager/release/`，不包含个人 `data/`。Full 的 Fixed Runtime 不裁剪内部文件；Lite 需要目标电脑已有系统 WebView2。未提供代码签名证书的 Windows EXE 没有 Authenticode 签名。

启用 `custom-protocol` 时，Cargo 跟踪 `windows-manager/dist` 的变化，前端更新会触发重新嵌入。正式构建会在替换便携目录前核对 `dist/index.html` 引用的 JS、CSS 是否存在，并按大小写逐一比对 EXE 中的带哈希文件名。发现旧资源时重新运行构建入口。这个检查用于识别前端版本错配，文件完整性另由 SHA-256 清单验证。单独运行 `package.ps1` 重整已有 EXE 时，若没有 `dist` 且未指定 `-FrontendDist`，脚本会提示跳过文件名核对。

日常检查可在 `windows-manager/` 执行以下命令。资源受限时可设 `CARGO_BUILD_JOBS=1`，避免 Gradle、CMake 和 Rust 同时链接。打包前关闭同一便携目录中的程序。保留真实 `data/` 的旧包需要单独核验。

```powershell
npm ci
npm test -- --maxWorkers=1
npm run build
node scripts/verify-version.mjs
node --test scripts/verify-licenses.node-test.mjs
./scripts/package-data.test.ps1
Push-Location src-tauri
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
Pop-Location
```

0.3.0 起，应用名为 **LoopWall Manager**，构建 EXE 为 `loopwall-manager.exe`，便携目录内命名为 `LoopWall-Manager.exe`。分发目录及 ZIP 分别使用 `LoopWall-Manager-Windows-x64`、`LoopWall-Manager-Windows-x64-Lite`。图标源在 `windows-manager/public/loopwall-mark.svg`，运行 `windows-manager/scripts/generate-icon.ps1` 可生成配套 PNG 和多尺寸 ICO。保留稳定应用身份和个人数据格式；旧 Garlic 名称目录不会自动搬入新目录，升级前按[迁移说明](../windows-manager/docs/PORTABLE-DATA.md)备份并复制完整 `data`。打包验证只接受新分发命名，历史下载仍使用各自发布时的名称和摘要。

公开发布前，确认 `package.json`、Cargo 与 Tauri 版本一致，再推送匹配的 `manager-v<版本>` 标签。工作流构建 Both，全部校验通过后发布该标签的 GitHub Release。日常提交 `main` 不自动发布。历史本地 v0.1.1 包的大小与摘要见[交付记录](WINDOWS-MANAGER-0.1.1.md)。新构建工具链或随包文档变化会产生新的摘要，应按当次构建核验。

0.1.3 起，构建先运行许可证校验回归测试，再对源码 `licenses/DEPENDENCIES.json` 的每项实际字节核对 SHA-256；两种便携包复制完成后由包校验再次核对。许可文本按 `.gitattributes` 保留原始字节，不能只更新 ZIP 的外层摘要来掩盖内部许可证清单过期；换行转换同样视为需要修复的摘要不一致。

0.1.5 起，管理器默认只安装，另行确认普通 HOME、安装后尝试 Device Owner 或撤销测试管理权限。新示例包含横屏、竖屏的工程和 SMIL、PNG、H.264 及离线网页，目录和 ZIP 校验都要求这些文件。详见 [应用维护](APP-MAINTENANCE.md)。

## GitHub 构建 Android 正式签名包

推荐从 [Build Android launcher](https://github.com/sck03/LoopWall-Player/actions/workflows/build-launcher.yml) 运行一次配套构建。

1. 点击 **Run workflow**，选择 `main`。保留 `build_paired_player` 可同时生成 Launcher 通用包、Player ARMv7 和 ARM64 包。取消后只生成 Launcher。单独更新播放器时运行 [Build Android player](https://github.com/sck03/LoopWall-Player/actions/workflows/build-player.yml)。
2. 通常留空 `version` 和配套的 `player_version`，工作流会为每个应用单独选取下一个构建号。保持 `publish` 关闭时不会创建 Release 或标签。
3. 等 **Sign and verify field-compatible APKs** 成功，下载 `LoopWall-Android-L<Launcher 构建号>-P<Player 构建号>`。未构建的一端用 0 表示。只取该归档中的 `-release.apk`，`unsigned-*` 是未签名的中间文件，测试报告单独提供。
4. 解压后按 `PAIRING.txt` 核对源码提交、版本、证书和各 APK 文件 SHA-256。只安装匹配设备的一种 Player。现场 RK3288 使用 `armeabi-v7a`，其他设备以 Android 实际报告的 ABI 为准。操作见 [应用维护](APP-MAINTENANCE.md)。

### 正式签名与密钥保管

两个入口共用 GitHub 受保护环境 [android-release](https://github.com/sck03/LoopWall-Player/settings/environments)。该环境只允许分支 `main` 以及标签 `launcher-v*`、`player-v*`。签名作业限本仓库手动运行的 main 或对应发布标签，标签提交还需在 main 的提交历史内。受信任的维护者应控制相应分支和标签的写入权限，审核工作流与签名脚本的修改。

- 四项环境 Secrets 为 `ANDROID_KEYSTORE_BASE64`（密钥库文件的单行 Base64）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS` 和 `ANDROID_KEY_PASSWORD`。只有正式签名步骤读取它们。Gradle、原生编译、测试、发布与 Windows 打包不接收这些凭据。日常推送 `main` 时，Player 和 Launcher 都只做无签名检查。
- 固定证书 SHA-256 为 `ed4ab22d86cf729da3dce48fcba42682e967ae916ad144fe8ed9d4a17c505f4b`。签名前核对密钥库证书，签名后重新验证 APK 的唯一签名和 v2 签名。缺失凭据、错误证书、错误 ABI 或包名、测试标记、异常文件和校验不符均会使流程停止。没有临时签名回退。
- GitHub 无法读回已保存的密钥。独立离线保管原密钥库和口令，限制访问并验证备份可恢复。不要把密钥、口令、凭据文件或其 Base64 写进 Git、工作流参数、日志、构建产物或聊天。更换丢失的密钥会破坏既有安装的升级兼容性。
- 包名固定为 `com.sagiadinos.garlic.launcher` 与 `com.sagiadinos.garlic.player`。文件摘要只确认下载完整性。不同官方安装或旧临时证书的同名应用不能直接覆盖，遇到冲突请保留原程序和数据。

### 版本和公开发布

Launcher 的 `versionCode` 为版本末尾的构建号，Player 为 20000000 加构建号。两个入口共用正式构建并发组，按全部已发布 Release 的 APK（含配套 Player）、可查询的签名构建归档及 [已交付基线](../scripts/android_versions.py) 分产品取最高号再递增。显式版本也必须更高。已交付的基线为 Launcher 1009 与 Player 1089，下一对最低为 `1.0.0-loopwall.1010` 和 `2.0.0-loopwall.1090`。新的签名归档或 Release 可能进一步提高版本号。

Actions 成品保留 90 天。正式对外分发的版本请保留 Release、标签和对应源码。只通过 Actions 或离线发给设备的新版，请在归档过期前同步提高 `scripts/android_versions.py` 中的 `DELIVERED`，保留最初兼容版本 `FIRST` 以便复验旧包。离线更新过设备时先核对设备上最高构建号。

- 手动勾选 `publish` 后才公开发布，`prerelease` 默认勾选（公开预发布）。需要正式公开版本时取消 `prerelease`。如已生成一次仅供验证的签名包，再运行发布会选择新的构建号。
- 推送 `launcher-v<版本>` 或 `player-v<版本>` 标签会直接构建并公开预发布。前者同时构建配套 Player。不要用推标签的方式测试签名。
- 发布作业重新下载并验签，在草稿中上传 APK、校验文件、配套报告、适用的许可、第三方声明、Launcher SBOM 和对应提交的源码归档，核对清单后公开。拒绝覆盖已有同名 Release 或草稿。流程不连接广告机，不安装、重启或更改默认 HOME。

### 本地构建与复验

两个 Android 应用使用 Kotlin 2.1.20、Gradle 8.13、AGP 8.12.3、`compileSdk 36`、Build Tools 36.0.0，JVM 目标 17。Player 用 JDK 17 与 NDK 27.3.13750724，Launcher 用 JDK 21 执行包含 API 36 的完整测试。`minSdk 25` 及 C++ 的 API 25 基线继续支持 Android 7.1.2。`targetSdk 29` 保留现场共享存储及后台行为，升级目标版本需另行验证分区存储、权限、默认桌面、后台拉起和设备维护。该配置面向现场侧载。见 [Player 构建说明](../player/src/player-ui/android/README.md)。

```bash
# 本地测试，使用独立调试签名
bash scripts/build-launcher-android.sh
# 生成仅供签名作业使用的中间包
bash scripts/build-launcher-android.sh --unsigned-release --version 1.0.0-loopwall.1010
# 按 PAIRING.txt 填入实际源码提交和版本号，未构建的一端设为空字符串
export GITHUB_SHA=964373a73e1e63fbc5885c2ade8776a61da5f536
export LAUNCHER_VERSION=1.0.0-loopwall.1009 PLAYER_VERSION=2.0.0-loopwall.1089
python3 scripts/android_sign.py verify /path/to/extracted-android-artifact
```

仅复验 JVM 行为时，在 `launcher/` 运行 `./gradlew testGarlicLauncherDebugUnitTest assembleGarlicLauncherDebug`。在 `player/src/player-ui/android/` 运行 `./gradlew testDebugUnitTest :app:printLoopbackClasspath`，将输出的测试类路径赋给 `LOOPWALL_TEST_CLASSPATH`，在管理器 `src-tauri/` 运行 `cargo test --locked --lib programs::tests::kotlin_library_roundtrip -- --ignored --exact`。回环使用本地 JVM，无需连接广告机。Windows 可用 Gradle 8.13 对应的 `gradle.bat` 或 Wrapper 主类。

[独立画面验证工程](../player/src/player-ui/android/preview-validation/README.md)使用生产采集与媒体代码，独立包名，用 `-p preview-validation assembleDebug` 验证编译。修改生产源码依赖时同步检查该工程的 `copyProductionSources`。该 APK 不含正式 Player 的 JNI 启动流程，构建成功后仍需独立模拟器或目标硬件复验。

正式构建固定使用 Build Tools 36.0.0。离线复验需要 Python 3.11+、JDK 和 `ANDROID_HOME`，无需私钥。复验工具优先选择 Build Tools 36.0.0，可兼容 34.0.0。仅已签名的历史 Player 1084–1086 接受 `compileSdk 34`，新包两个应用都校验 `compileSdk 36`。复验目录应只含原签名归档文件。确需本地正式构建时，`--release` 需要受控的 `ANDROID_KEYSTORE_PATH` 及对应的两个密码和别名环境变量，并校验固定证书。Debug 始终使用独立调试签名，Launcher 的 `--also-test` 输出也不能作为正式升级包。

## SDL 桌面播放器

本轮同步中文化桌面已有界面，但 Android 构建工作流不产出 SDL 桌面安装包。桌面源码见 [SDL README](../player/src/player-ui/sdl/README.md)，要求 CMake 3.31+、C++23、SDL3/SDL_ttf、libmpv 及 CEF。完整网页能力必须显式启用 `-DPLAYER_SDL_WITH_CEF=ON`；视频能力使用 `-DPLAYER_SDL_WITH_MPV=ON` 并确保 libmpv 实际找到，不能把警告降级的播放器当作全功能交付。

Windows 中文字体优先使用系统字体；Linux 建议安装 `fonts-noto-cjk`，或按 SDL 说明随包提供许可允许的中文字体。编译成功、静态语法检查和无窗口字形渲染分别是不同验证层级；最终成品还应验证横竖屏布局、视频/网页、字体、菜单与实际硬件。

## CI 维护

构建任务只读源代码。仅发布及准备核心 PR 的任务获得相应写权限。独立的 [C++ 核心同步](UPSTREAM-SYNC.md) 流程直接把审查提交 SHA 交给只读 ARMv7 和 ARM64 构建，不依赖机器人 PR 触发其他工作流，不向审查代码提供签名凭据。

维护者升级 Actions 时核对官方稳定 release 与完整 SHA；升级应用依赖后更新锁文件和许可清单，重新运行相关测试及构建。发布版本须保留相应 tag，确保下载二进制与对应源码可追溯。
