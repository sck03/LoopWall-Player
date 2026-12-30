# LoopWall-Player

LoopWall 数字标牌项目，包含 **Windows 独立管理器**和**基于 Garlic Player 2.x 的中文播放器**。播放器由本项目独立维护，不是 Garlic 官方发行版。

| 模块 | 源码与技术 | 用途 |
| --- | --- | --- |
| Windows 管理器 | [`windows-manager/`](windows-manager/)，Rust + Tauri 2 / React / TypeScript | 可视化 SMIL、素材与排期、ADB 文件管理；数据默认放在 EXE 旁 `data/` |
| LoopWall Player | [`player/`](player/)，C++23 核心 / Android Java / SDL3 桌面前端 | Android 优先，已有 Android 与桌面菜单、设置、信息、加载和提示默认中文 |

支持横屏、竖屏与自定义画布，图片、视频、网页和网页 ZIP，分区播放列表、日期时段编排及 SMIL 导入导出。默认工程为 **1080 × 1920 竖屏**；编排尺寸不修改广告机的系统旋转。

## 成品下载

| 程序 | 下载 | 选择说明 |
| --- | --- | --- |
| Windows x64 管理器 | [manager-v0.1.3](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.3) | 推荐 Lite，需已有 WebView2；Full 随附完整运行时。解压整个目录后运行 EXE |
| Android 中文播放器 | [player-v2.0.0-loopwall.1082](https://github.com/sck03/LoopWall-Player/releases/tag/player-v2.0.0-loopwall.1082) | 预发布，ARMv7 / ARM64 分包；现有 RK3288 使用 `armeabi-v7a` |

发布页提供 SHA-256；构建提交、包大小与验证范围见 [发布验证记录](docs/VALIDATION.md)。Android 本次使用 debug 签名，不能覆盖官方不同签名的安装；未自动升级现场设备。Windows EXE 未作 Authenticode 签名。

## 开发与维护

```powershell
cd windows-manager
npm ci
npm run tauri dev
```

完整构建、便携版与精简版打包步骤见 [管理器说明](windows-manager/README.md)。构建需要 Node.js、Rust 和 Windows C/C++ 工具链；精简便携版使用系统已安装的 WebView2，完整版随附完整运行时。

播放器基线为官方 `master` 的 `755856e2a203fecab9d7a3f4f25f019facd63c98`（`v2.0.0-dev`），以 Git subtree 纳入 `player/`，保留上游历史和声明。Android 和 SDL 信息页提供品牌、原作者、AGPLv3 与源码入口。包名、JNI、Launcher 接口及缓存标识保留兼容；它们仍出现 `garlic` 是技术兼容需要。

GitHub Actions 中分别运行 [Build Windows manager](https://github.com/sck03/LoopWall-Player/actions/workflows/build-manager.yml) 和 [Build Android player](https://github.com/sck03/LoopWall-Player/actions/workflows/build-player.yml)，构建后从该次运行的 Artifacts 下载。`manager-v*` 与 `player-v*` 标签分别触发成品发布。命令、架构、签名和环境要求见 [构建与发布](docs/BUILD-RELEASE.md)。此前独立管理器本地 v0.1.1 的摘要与原生验证见 [历史交付记录](docs/WINDOWS-MANAGER-0.1.1.md)，与新 CI 标签包分别记录。

上游每日检查，通过临时 PR 分支提交更新，人工合并后删除分支；不会自动发布或升级广告机。见 [上游同步维护](docs/UPSTREAM-SYNC.md)。项目边界、扩展方式及界面约定见 [架构与维护](docs/ARCHITECTURE.md)。

Android 启动器建议作为独立 APK，优先基于官方 Launcher 维护；当前尚未引入该模块。Player 2.x 对接官方 Launcher 1.x，完整配置/升级互通还受同签名与设备权限约束，见 [Launcher 设计与兼容条件](docs/LAUNCHER.md)。

播放器沿用 [AGPL-3.0-only](player/LICENSE)，修改日期与范围见 [LoopWall 修改说明](player/LOOPWALL.md)。发布播放器二进制时，须提供与其对应的本仓库源码、构建脚本及适用的第三方声明。管理器通过 SMIL/ADB 独立互通，不链接播放器核心；组件来源见 [管理器第三方声明](windows-manager/THIRD-PARTY-NOTICES.md)。

关于 2.x 源码、官方下载和二次开发条件，见 [Garlic Player 上游核查](docs/UPSTREAM-GARLIC.md)。

源码提交不包含构建缓存、发布包、个人 `data/`、设备密钥或本机测试截图与浏览器配置。首次使用请填写自己的设备地址。
