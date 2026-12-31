# LoopWall-Player

LoopWall 数字标牌项目，包含 **Windows 独立管理器**、**基于 Garlic Player 2.x 的中文播放器**和 **Android Launcher**，由本项目独立维护。

| 模块 | 源码与技术 | 用途 |
| --- | --- | --- |
| Windows 管理器 | [`windows-manager/`](windows-manager/)，Rust + Tauri 2 / React / TypeScript | 可视化 SMIL 编排、节目库、TLS 远程投放与回读、ADB 文件和应用维护 |
| LoopWall Player | [`player/`](player/)，C++23 核心 / Android Kotlin / SDL3 桌面前端 | C++ 调度 SMIL，Android 系统播放器解码音视频，WebView 显示网页 |
| LoopWall Launcher | [`launcher/`](launcher/)，Kotlin 原生 Android | 独立 HOME/Kiosk、开机拉起、异常恢复和权限允许的设备控制；中文横竖屏界面 |

支持横屏、竖屏与自定义画布，图片、视频、网页和网页 ZIP，分区播放列表、日期时段编排及 SMIL 导入导出。默认工程为 **1080 × 1920 竖屏**；编排尺寸不修改广告机的系统旋转。

管理器 0.2.0 的[节目库](docs/PROGRAM-LIBRARY.md)可以保存、切换、回读或临时试播多份独立节目。到期由播放器自行切回，电脑可以关机。首次授权可用现场一次性配对码或已授权的 ADB，之后通过专用 TLS 端口管理。没有 ADB 的设备也可在播放器菜单开通。

“应用维护”可以下载或选择 APK、保留数据更新，并回读安装版本。**日常开机播放只需将普通版 Launcher 设为默认桌面**，请保留原厂桌面。管理器 0.1.6 搭配 Launcher 1004 起，可以暂停自动播放、临时进入系统桌面和恢复播放。需要永久切换时，打开默认桌面设置，在设备上选择原厂桌面，随后重新检测。详见 [应用维护](docs/APP-MAINTENANCE.md)。

## 获取当前版本

在 GitHub Actions 的 [Build Android launcher](https://github.com/sck03/LoopWall-Player/actions/workflows/build-launcher.yml) 选择 `main`，保留默认配套选项、留空版本号。下载 `LoopWall-Android-L…-P…`，按 `PAIRING.txt` 核对，安装一个符合设备架构的 Player 和通用 Launcher。两个 Android 构建入口均固定使用现场证书，未勾选 `publish` 时只生成 Actions 下载包。管理器可从 [Build Windows manager](https://github.com/sck03/LoopWall-Player/actions/workflows/build-manager.yml) 获取。

历史现场配套版本为 Launcher 1004、Player 1084、管理器 0.1.6。构建记录和实机验证范围见 [验证记录](docs/VALIDATION.md)。**下表是历史发布，旧 Android 包使用另一张临时证书，不能用来更新现场安装。** 管理器 0.1.4 曾默认勾选设备所有者授权，日常使用请先取消。

| 程序 | 下载 | 选择说明 |
| --- | --- | --- |
| Windows x64 管理器 | [manager-v0.1.4](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.4) | 推荐 Lite，需已有 WebView2；Full 随附完整运行时。解压整个目录后运行 EXE |
| Android 中文播放器 1083 | [同签名配套预发布](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) | ARMv7 / ARM64 分包；现有 RK3288 使用 `armeabi-v7a` |
| Android Launcher 1001 | [同签名配套预发布](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) | 通用 APK，与同页 Player 1083 配套；查看 `PAIRING.txt` |

升级前核对同包名、同证书和递增的 `versionCode`。遇到签名不符时请保留原应用和数据。文件 SHA-256 与签名证书 SHA-256 分别用于检查文件和签名身份。Windows EXE 未作 Authenticode 签名。

## 开发与维护

```powershell
cd windows-manager
npm ci
npm run tauri dev
```

完整构建、便携版与精简版打包步骤见 [管理器说明](windows-manager/README.md)。构建需要 Node.js、Rust 和 Windows C/C++ 工具链；精简便携版使用系统已安装的 WebView2，完整版随附完整运行时。

播放器基线为官方 `master` 的 `755856e2a203fecab9d7a3f4f25f019facd63c98`（`v2.0.0-dev`），以 Git subtree 纳入 `player/`，保留上游历史和声明。Android 和 SDL 信息页提供品牌、原作者、AGPLv3 与源码入口。包名、JNI 和缓存标识保留兼容，Launcher 通过同证书验证的 Provider 联动；技术标识中仍使用 `garlic`。

可单独运行 [Build Android player](https://github.com/sck03/LoopWall-Player/actions/workflows/build-player.yml) 生成两种 ARM 架构的正式签名包。`manager-v*`、`player-v*`、`launcher-v*` 标签分别触发对应发布。操作步骤、版本规则、签名与环境要求见 [构建与发布](docs/BUILD-RELEASE.md)。此前独立管理器本地 v0.1.1 的摘要与原生验证见 [历史交付记录](docs/WINDOWS-MANAGER-0.1.1.md)。

每日只检查 `player/src/core/` 的 C++ 源码，提交 PR 等待人工审查。两个 Android 应用用 SDK 36 编译，最低 API 25、目标 API 29。Kotlin、JNI、Launcher、Windows 管理器和打包脚本由 LoopWall 独立维护。详见[同步边界](docs/UPSTREAM-SYNC.md)和[架构与维护](docs/ARCHITECTURE.md)。

Launcher 1.x 与 Player 2.x 通过同证书验证的 Provider 传递配置、设备命令和正常退出通知。Launcher 支持 Android 7.1.1（API 25）起的普通 HOME 和可选受管模式。已在一台 Android 7.1.2 广告机验证卸载旧助手后重启恢复原节目，其他系统的默认桌面、后台限制和厂商权限仍须实机确认。详见 [兼容条件](docs/LAUNCHER.md)。

播放器和 Launcher 保留上游 AGPLv3，修改范围见 [Player](player/LOOPWALL.md) 与 [Launcher](launcher/LOOPWALL.md)。发布二进制时附对应源码、构建脚本及适用的第三方声明。管理器通过 SMIL、专用管理协议与 ADB 独立互通；组件来源见 [管理器第三方声明](windows-manager/THIRD-PARTY-NOTICES.md)。

关于 2.x 源码、官方下载和二次开发条件，见 [Garlic Player 上游核查](docs/UPSTREAM-GARLIC.md)。

源码提交不包含构建缓存、发布包、个人 `data/`、设备密钥或本机测试截图与浏览器配置。首次使用请填写自己的设备地址。
