# LoopWall-Player

LoopWall 数字标牌项目，包含 **Windows 独立管理器**、**基于 Garlic Player 2.x 的中文播放器**和 **Android Launcher**，由本项目独立维护。

| 模块 | 源码与技术 | 用途 |
| --- | --- | --- |
| Windows 管理器 | [`windows-manager/`](windows-manager/)，Rust + Tauri 2 / React / TypeScript | 可视化 SMIL、素材与排期、ADB 文件管理及应用维护；数据默认放在 EXE 旁 `data/` |
| LoopWall Player | [`player/`](player/)，C++23 核心 / Android Java / SDL3 桌面前端 | Android 优先，已有 Android 与桌面菜单、设置、信息、加载和提示默认中文 |
| LoopWall Launcher | [`launcher/`](launcher/)，Java 17 原生 Android | 独立 HOME/Kiosk、开机拉起、异常恢复和权限允许的设备控制；中文横竖屏界面 |

支持横屏、竖屏与自定义画布，图片、视频、网页和网页 ZIP，分区播放列表、日期时段编排及 SMIL 导入导出。默认工程为 **1080 × 1920 竖屏**；编排尺寸不修改广告机的系统旋转。

“应用维护”可以检查和下载 APK、保留数据更新，并回读安装版本。**日常开机播放只需将普通版 Launcher 设为默认桌面**。管理器 0.1.5 默认不申请 Device Owner，可另行勾选安装后尝试。测试授权、撤销、换包顺序见 [应用维护](docs/APP-MAINTENANCE.md)。

## 已发布成品

下表是历史发布。`main` 中的管理器 0.1.5、Launcher 1003 基线和新版操作流程见 [现场验证](docs/VALIDATION.md)。旧版管理器 0.1.4 默认勾选授权，日常使用请先取消。旧 Launcher 1001 虽有 Debug 字样，未声明 `testOnly`，不适合可撤销的管理测试。

| 程序 | 下载 | 选择说明 |
| --- | --- | --- |
| Windows x64 管理器 | [manager-v0.1.4](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.4) | 推荐 Lite，需已有 WebView2；Full 随附完整运行时。解压整个目录后运行 EXE |
| Android 中文播放器 1083 | [同签名配套预发布](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) | ARMv7 / ARM64 分包；现有 RK3288 使用 `armeabi-v7a` |
| Android Launcher 1001 | [同签名配套预发布](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) | 通用 APK，与同页 Player 1083 配套；查看 `PAIRING.txt` |

发布页提供 SHA-256。Android 配套预发布使用同一次临时开发证书，不保证跨构建覆盖升级，也不能直接覆盖不同证书的现场或官方安装。Windows EXE 未作 Authenticode 签名。

## 开发与维护

```powershell
cd windows-manager
npm ci
npm run tauri dev
```

完整构建、便携版与精简版打包步骤见 [管理器说明](windows-manager/README.md)。构建需要 Node.js、Rust 和 Windows C/C++ 工具链；精简便携版使用系统已安装的 WebView2，完整版随附完整运行时。

播放器基线为官方 `master` 的 `755856e2a203fecab9d7a3f4f25f019facd63c98`（`v2.0.0-dev`），以 Git subtree 纳入 `player/`，保留上游历史和声明。Android 和 SDL 信息页提供品牌、原作者、AGPLv3 与源码入口。包名、JNI 和缓存标识保留兼容，Launcher 通过同证书验证的 Provider 联动；技术标识中仍使用 `garlic`。

GitHub Actions 中分别运行 [Build Windows manager](https://github.com/sck03/LoopWall-Player/actions/workflows/build-manager.yml)、[Build Android player](https://github.com/sck03/LoopWall-Player/actions/workflows/build-player.yml) 和 [Build Android launcher](https://github.com/sck03/LoopWall-Player/actions/workflows/build-launcher.yml)，从该次运行的 Artifacts 下载。`manager-v*`、`player-v*`、`launcher-v*` 标签独立发布。Launcher 工作流可同次构建同签名的 Player 双 ABI 配套包；临时开发签名不保证跨运行覆盖升级。命令、架构、签名和环境要求见 [构建与发布](docs/BUILD-RELEASE.md)。此前独立管理器本地 v0.1.1 的摘要与原生验证见 [历史交付记录](docs/WINDOWS-MANAGER-0.1.1.md)。

上游每日检查，通过临时 PR 分支提交更新，人工合并后删除分支；不会自动发布或升级广告机。见 [上游同步维护](docs/UPSTREAM-SYNC.md)。项目边界、扩展方式及界面约定见 [架构与维护](docs/ARCHITECTURE.md)。

Launcher 1.x 与 Player 2.x 通过同证书验证的 Provider 传递配置、设备命令和正常退出通知。Launcher 支持 Android 7.1.1（API 25）起的普通 HOME 和可选受管模式。已在一台 Android 7.1.2 广告机验证卸载旧助手后重启恢复原节目，其他系统的默认桌面、后台限制和厂商权限仍须实机确认。详见 [兼容条件](docs/LAUNCHER.md)。

播放器和 Launcher 保留上游 AGPLv3，修改范围见 [Player](player/LOOPWALL.md) 与 [Launcher](launcher/LOOPWALL.md)。发布二进制时附对应源码、构建脚本及适用的第三方声明。管理器通过 SMIL/ADB 独立互通；组件来源见 [管理器第三方声明](windows-manager/THIRD-PARTY-NOTICES.md)。

关于 2.x 源码、官方下载和二次开发条件，见 [Garlic Player 上游核查](docs/UPSTREAM-GARLIC.md)。

源码提交不包含构建缓存、发布包、个人 `data/`、设备密钥或本机测试截图与浏览器配置。首次使用请填写自己的设备地址。
