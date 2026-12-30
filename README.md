# LoopWall-Player

LoopWall 数字标牌项目。目前仓库包含 **Windows 独立管理器**，使用 Rust + Tauri 2、React 和 TypeScript 编写，用于可视化编辑兼容 Garlic Player 2.x 的 SMIL，以及通过 ADB 管理播放器资源。

源码位于 [`windows-manager/`](windows-manager/)。支持横屏、竖屏与自定义画布，图片/视频/网页/网页 ZIP、播放列表与日期时段编排、SMIL 导入导出、设备文件管理。应用数据默认保存在 EXE 旁的 `data/`。

```powershell
cd windows-manager
npm ci
npm run tauri dev
```

完整构建、便携版与精简版打包步骤见 [管理器说明](windows-manager/README.md)。构建需要 Node.js、Rust 和 Windows C/C++ 工具链；精简便携版使用系统已安装的 WebView2，完整版随附完整运行时。

此仓库当前未包含 Garlic Player 播放器源码或修改版播放器。上游播放器为独立的 [garlic-signage/garlic-player](https://github.com/garlic-signage/garlic-player) 项目，管理器通过 SMIL 和 ADB 与之互通。第三方组件来源和许可见 [THIRD-PARTY-NOTICES.md](windows-manager/THIRD-PARTY-NOTICES.md)。

关于 2.x 源码、官方下载和二次开发条件，见 [Garlic Player 上游核查](docs/UPSTREAM-GARLIC.md)。

源码提交不包含构建缓存、发布包、个人 `data/`、设备密钥或本机测试截图与浏览器配置。首次使用请填写自己的设备地址。
