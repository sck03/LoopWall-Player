# LoopWall-Player

LoopWall 数字标牌项目，包含 **Windows 独立管理器**、**基于 Garlic Player 2.x 的中文播放器**和 **Android Launcher**，由本项目独立维护。

| 模块 | 源码与技术 | 用途 |
| --- | --- | --- |
| LoopWall Manager | [`windows-manager/`](windows-manager/)，Rust + Tauri 2 / React / TypeScript | 可视化 SMIL 编排、节目库、播放器画面、TLS 远程投放与回读、ADB 文件和应用维护 |
| LoopWall Player | [`player/`](player/)，C++23 核心 / Android Kotlin / SDL3 桌面前端 | C++ 调度 SMIL，Android 系统播放器解码音视频，WebView 显示网页 |
| LoopWall Launcher | [`launcher/`](launcher/)，Kotlin 原生 Android | 独立 HOME/Kiosk、开机拉起、异常恢复和权限允许的设备控制；中文横竖屏界面 |

支持横屏、竖屏与自定义画布，图片、视频、网页和网页 ZIP，分区播放列表、日期时段编排及 SMIL 导入导出。默认工程为 **1080 × 1920 竖屏**；编排尺寸不修改广告机的系统旋转。

管理器的[节目库](docs/PROGRAM-LIBRARY.md)可以保存、切换、回读或临时试播多份独立节目。到期由播放器自行切回，电脑可以关机。首次授权可用现场一次性配对码或已授权的 ADB，之后通过专用 TLS 端口管理。没有 ADB 的设备也可在播放器菜单开通。

管理器源码版本为 **0.3.0**。编排支持自适应画布、专注模式、撤销重做和素材重新关联。节目库投送前可核对文件、大小、提示和目标。「播放器画面」可选屏幕优先、应用画面或缩略图，默认每 5 秒刷新，也支持 10 秒、30 秒或手动。屏幕优先需同 IP 已授权的 ADB 才能显示整屏，应用画面可能缺少网页或视频图层。Player 1089 及更早版本需同签名升级后才能预览。

通过 ADB 直接投放时，默认按 SMIL 引用检查资源，内容一致的文件可复用。上传和应用分别报告结果。收到入口回读后仍需核对实际播放。便携包解压后运行 `LoopWall-Manager.exe`，旧目录升级见[迁移说明](windows-manager/docs/PORTABLE-DATA.md)。同一版本号可能有不同提交，具体构建和设备验证范围见[验证记录](docs/VALIDATION.md)。

“应用维护”可以下载或选择 APK、保留数据更新，并回读安装版本。**日常开机播放只需将普通版 Launcher 设为默认桌面**，请保留原厂桌面。管理器 0.1.6 搭配 Launcher 1004 起，可以暂停自动播放、临时进入系统桌面和恢复播放。需要永久切换时，打开默认桌面设置，在设备上选择原厂桌面，随后重新检测。详见 [应用维护](docs/APP-MAINTENANCE.md)。

## 2026-12-31 节目库交付基线

| 程序 | 对应构建 | 安装与使用 |
| --- | --- | --- |
| Windows x64 管理器 0.2.0 | [Windows 构建](https://github.com/sck03/LoopWall-Player/actions/runs/52913180637) | Lite 需已安装 WebView2。解压整个目录后运行 `Garlic-Manager.exe`，在「设备节目库」连接播放器 |
| Android Player 1089 | [配套签名构建](https://github.com/sck03/LoopWall-Player/actions/runs/52907915491) | 按系统 ABI 只选一个 APK。现场 RK3288 已安装 ARMv7 版，ARM64 版已构建并验签 |
| Android Launcher 1009 | [同一配套构建](https://github.com/sck03/LoopWall-Player/actions/runs/52907915491) | 通用 APK。现场已设为普通默认桌面，播放和节目库无需设备所有者权限 |

表中为新增画面预览前的节目库交付，通过 Actions 提供，未发布对应公开 Release。构建归档有保留期限，后续版本与实测范围见[验证记录](docs/VALIDATION.md)。**历史发布 `launcher-build-2` 和 Player 1082 使用临时证书，无法覆盖现场安装。**

## 获取新构建

管理器可从 [Build Windows manager](https://github.com/sck03/LoopWall-Player/actions/workflows/build-manager.yml) 生成。制作配套 APK 时在 [Build Android launcher](https://github.com/sck03/LoopWall-Player/actions/workflows/build-launcher.yml) 选择 `main` 手动运行，保留配套选项并留空版本号。下载签名作业生成的 `LoopWall-Android-L…-P…`，按 `PAIRING.txt` 核对。默认关闭 `publish`，只生成 Actions 下载包。日常向 `main` 推送代码时，Android 工作流只对受影响的产品做无签名构建检查。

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

源码提交不包含构建缓存、发布包、个人 `data/`、设备密钥或本机测试截图与浏览器配置。首次使用请填写自己的设备地址。清理前请查看[清理范围与数据保留规则](docs/CLEANUP.md)。
