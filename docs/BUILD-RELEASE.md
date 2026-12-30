# 构建与发布

管理器、播放器和 Launcher 分别构建，使用独立工作流、入口与标签，不要求 PHP、服务端或外部数据库。第三方 Actions 采用核查时最新稳定版并固定完整提交 SHA（2026-12-30：checkout 7.0.1、setup-node 7.2.0、setup-java 6.3.0、upload-artifact 7.0.2、download-artifact 8.0.2）；应用依赖继续使用锁文件，平台工具链按各模块要求选择，不使用 preview/nightly 代替稳定工具链。

成品入口：[Windows 管理器 v0.1.4](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.4)、[Android Player 1083 / Launcher 1001 同签名配套预发布](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2)。源码提交、最终标签 CI、大小、摘要及验证边界见 [发布验证记录](VALIDATION.md)。

## Windows x64 管理器

GitHub → Actions → **Build Windows manager** → Run workflow。`Lite` 是默认，`Full` 包含完整 WebView2，`Both` 同时输出。成功后下载 `windows-manager-x64` artifact，内含 ZIP 与 SHA256 校验文件；artifact 外层 ZIP 只是 GitHub 的下载封装，运行包在其内部。

本地使用 PowerShell 7、Node.js 24 LTS、Rust stable 的 `x86_64-pc-windows-gnu` host，以及 x64 MinGW GCC/binutils（`gcc.exe`、`objdump.exe` 在 PATH）。管理器 EXE 与其同进程加载的 DLL 均须为 x64，不能混入 ARM64 或 x86 DLL。随包官方 ADB 是独立子进程，当前 `adb.exe` 与 `AdbWinApi.dll`、`AdbWinUsbApi.dll` 均为 x86，三者原样保留且架构一致；管理器不加载这些工具 DLL。

```powershell
rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
./scripts/build-manager.ps1 -Package Lite
# Full/Both 会从微软官方下载并按 config/manager-runtime.json 校验 Fixed Runtime
./scripts/build-manager.ps1 -Package Both
```

入口先校验 npm、Cargo、Tauri 与锁文件中的应用版本，再执行 `npm ci`、前端测试/构建、Cargo locked 测试/release 构建、DLL 依赖收集、便携目录和 ZIP 校验。测试使用独立 test profile，关闭调试信息和 LTO，减少测试链接时间及中间产物；成品继续使用 release 的 LTO、strip 与 abort 配置。两者都显式启用 `custom-protocol`，避免发布 EXE 尝试连接开发服务器；test 与 release 会分别保留各自需要的构建缓存，各阶段记录实际耗时。输出在 `windows-manager/release/`，不包含个人 `data/`。Full 的 Fixed Runtime 不裁剪内部文件；Lite 需要目标电脑已有系统 WebView2。未提供代码签名证书的 Windows EXE 没有 Authenticode 签名。

发布：确认 `package.json`、Cargo 与 Tauri 版本一致后，推送 `manager-v<版本>` 标签，例如 `manager-v0.1.4`。标签必须与管理器版本匹配；工作流构建 Both，全部校验通过后发布该标签的 GitHub Release。日常提交 main 不自动发布。历史本地 v0.1.1 包的大小/摘要见 [交付记录](WINDOWS-MANAGER-0.1.1.md)。新构建工具链或随包文档变化会产生新的摘要，不应沿用旧摘要。

0.1.3 起，构建先运行许可证校验回归测试，再对源码 `licenses/DEPENDENCIES.json` 的每项实际字节核对 SHA-256；两种便携包复制完成后由包校验再次核对。许可文本按 `.gitattributes` 保留原始字节，不能只更新 ZIP 的外层摘要来掩盖内部许可证清单过期；换行转换同样视为需要修复的摘要不一致。

0.1.4 起，管理器可从发布页下载和校验 Android APK，支持本地包检查、保留数据安装及可选 Device Owner 尝试；操作说明见 [应用维护](APP-MAINTENANCE.md)。下载与临时文件均使用运行目录下的便携数据目录。

## Android 播放器

GitHub → Actions → **Build Android player** → Run workflow，输出 ARM64 `arm64-v8a` 与 ARMv7 `armeabi-v7a`，适用于本项目优先支持的 Android 广告机。入口为 `scripts/build-player-android.sh`，平台原生入口为 `player/src/player-ui/android/build-native.sh`。依赖版本、参数及本地示例见 [Android 构建说明](../player/src/player-ui/android/README.md)。

核心为 C++23，Java 前端通过 JNI 调用；系统 MediaPlayer 播放视频，系统 WebView 显示网页。最低 API 25。选择 ABI 要依据设备 CPU 和 Android 用户空间，不能只看 CPU 宣传规格。现有 RK3288 设备通常使用 ARMv7，应以实际 `ro.product.cpu.abilist` 为准。

默认生成可安装的开发 APK；可选签名 secrets 构建持续签名的 release APK。CI 临时 debug 密钥不保证不同构建间可覆盖升级。即使包名相同，本项目也没有官方签名，不能直接覆盖官方不同签名安装。不要自动卸载或清空现有播放器数据；在独立设备测试后再安排迁移。

`player-v*` 标签触发播放器发布；它和管理器标签互不触发。构建产物、签名类别与实际源码提交须一起记录。源码入口保留本仓库与 `player/LICENSE`，二进制发布还需检查实际依赖的许可声明。

## Android Launcher 与同签名配套包

GitHub → Actions → **Build Android launcher** → Run workflow。`build_paired_player` 默认启用，构建 Launcher 通用 APK 与 Player ARM64/ARMv7 两包。只需 Launcher 时可关闭；三者使用同一次构建证书并逐包比较证书 SHA-256，报告为 `PAIRING.txt`。下载 `LoopWall-Launcher-Android` artifact，单测结果另存为 test-reports。

Launcher 独立入口：

```bash
export ANDROID_HOME=/absolute/path/to/android-sdk
bash scripts/build-launcher-android.sh --version 1.0.0-loopwall.1001
# 长期密钥通过 ANDROID_* 环境变量提供，勿写入源码
bash scripts/build-launcher-android.sh --version 1.0.0-loopwall.1002 --release
```

要求 Java 17、SDK 36 / build-tools 36.0.0；Gradle 8.13 的分发包有 SHA-256 固定，AGP 8.12.3。最低 API 25、target API 29；Java 原生通用 APK 不包含播放器的 C++ 解码库。独立脚本先运行全部 `testGarlicLauncherDebugUnitTest`（含 API25/35 Robolectric 契约），再构建 APK、生成 runtime CycloneDX SBOM，并校验包名、版本、最低 API、架构和签名。上游 flavor/task 名保留，显示品牌与图标使用 LoopWall。

生产签名 secrets 为 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`。配置后同 job 的两模块均 release 构建。未配置时，工作流生成一次临时开发密钥供两模块共用，构建结束移除、不上传私钥。不同运行的开发密钥不能保证覆盖升级，也不能覆盖官方签名；已有 1082 debug 包不能默认与新 Launcher 配对。长期使用应由仓库所有者妥善保管同一生产证书。

`launcher-v<版本>` 标签独立发布 Launcher 与配套 Player；`publish` 手动输入也可发布预发布包。发布先创建 draft，上传全部 APK、SBOM、许可、第三方声明、配对报告、对应提交的完整源码和校验文件，成功后公开。已公开同名版本拒绝覆盖。发布流程不安装设备、不设置默认 HOME 或 Device Owner；相应设备权限前提见 [Launcher 说明](LAUNCHER.md)。实际构建与硬件验证分别记录在 [VALIDATION.md](VALIDATION.md)。

## SDL 桌面播放器

本轮同步中文化桌面已有界面，但 Android 构建工作流不产出 SDL 桌面安装包。桌面源码见 [SDL README](../player/src/player-ui/sdl/README.md)，要求 CMake 3.31+、C++23、SDL3/SDL_ttf、libmpv 及 CEF。完整网页能力必须显式启用 `-DPLAYER_SDL_WITH_CEF=ON`；视频能力使用 `-DPLAYER_SDL_WITH_MPV=ON` 并确保 libmpv 实际找到，不能把警告降级的播放器当作全功能交付。

Windows 中文字体优先使用系统字体；Linux 建议安装 `fonts-noto-cjk`，或按 SDL 说明随包提供许可允许的中文字体。编译成功、静态语法检查和无窗口字形渲染分别是不同验证层级；最终成品还应验证横竖屏布局、视频/网页、字体、菜单与实际硬件。

## CI 维护

工作流默认只读仓库；发布 job 才授予 `contents: write`，签名凭证通过 secrets 提供，不写入源码或日志。Pull Request 检查使用可信构建方式，不使用 `pull_request_target` 执行贡献者脚本。上游同步的 PR 由 `GITHUB_TOKEN` 创建时，GitHub 不会自动连锁触发普通 PR 工作流；维护者需在待审分支手动运行构建。

维护者升级 Actions 时核对官方稳定 release 与完整 SHA；升级应用依赖后更新锁文件和许可清单，重新运行相关测试及构建。发布版本须保留相应 tag，确保下载二进制与对应源码可追溯。
