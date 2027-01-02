# LoopWall Manager

LoopWall 项目的独立 Windows SMIL 编排与设备管理工具，使用 Rust + Tauri 2、React + TypeScript。通过播放器专用 TLS 端口管理节目和查看实际播放画面，也可使用 ADB 进行设备维护。无需 PHP、数据库、云端服务或部署 Web 服务器。

## 运行

支持 Windows 10/11 x64。按电脑环境选择便携包，解压后运行目录中的 `LoopWall-Manager.exe`，保留整个目录，在本地磁盘运行：

| 版本 | 目录 | 运行条件 |
| --- | --- | --- |
| 完整版 | `release/LoopWall-Manager-Windows-x64/` | 随附完整 Microsoft WebView2 Fixed Version，无需另外安装浏览器运行时 |
| 精简版 | `release/LoopWall-Manager-Windows-x64-Lite/` | 目标电脑需要已有 Microsoft WebView2 Runtime；省略随包浏览器引擎，其余功能相同 |

两版均附带所需 ADB 与原生 DLL，不需要安装 Rust 或 Node.js。请勿从 UNC 网络共享运行。没有 WebView2 或需要随包固定版本时使用完整版。

首次运行需阅读并确认 WebView2 许可与隐私说明，之后可在侧栏“关于与运行组件许可”中重看。完整版解压后约 1 GB，主要来自完整 Chromium 浏览器引擎；精简版省去该组件，实际交付大小见校验结果。请勿自行删除完整版 `webview2` 内部文件。

从 v0.1.1 起，应用数据默认保存在 `LoopWall-Manager.exe` 旁的 `data/`：设备设置为 `data/device.json`，ZIP 解压资源位于 `data/packages/`，浏览器数据和许可确认位于 `data/webview/`，应用临时文件位于 `data/temp/`，新启动 ADB 服务的日志定向到 `data/adb/`。将完整便携目录移到其他磁盘时，请一起保留 `data`；工程 JSON 仍保存在用户选择的位置。设备设置页会显示实际使用的本机数据目录。

需要独立目录时，可在启动前将 `GARLIC_MANAGER_DATA_DIR` 设置为绝对、可写的目录；不可写时程序会提示并停止，不会回退到 AppData。旧版有效设备设置会复制到首次使用的新数据目录；旧 ZIP 资源与浏览器数据不自动移动或删除，新浏览器目录需重新确认许可。旧工程若引用旧 ZIP 解压路径，请重新导入 ZIP 或调整素材路径后再清理旧目录。详见 [便携数据与升级](docs/PORTABLE-DATA.md)。ADB 的 Windows 主密钥仍可能使用系统用户目录，已有共享 ADB 服务与 Windows 自身也可能写入系统磁盘。

网页预览使用应用自管的随机端口、随机令牌的回环服务，仅监听 `127.0.0.1`；无需配置服务器。退出应用后服务随程序停止。

## 远程节目库

管理器支持播放器局域网管理，默认端口 `19876`。首次开通可使用播放器显示的一次性配对码，或使用已经获得授权的 ADB。选择「仅入库」可先保存多份节目。活动期间用「临时播放」，到期由 Player 自动切回原节目，管理电脑可以关机。日常操作无需保持 ADB 连接。Windows 当前用户的长期凭据保存在 `data/players/`，请勿分发或上传该目录。授权、固定管理密码和删除规则见[节目库操作说明](docs/PROGRAM-LIBRARY.md)。

「设备节目库」先列出节目和常用操作，右侧画面可收起。投送前检查文件数量、总大小、编排提示和目标地址，默认仅保存。预览默认每 5 秒刷新，可改为 10 秒、30 秒或手动。选择「屏幕优先」时，管理器在取得有效的 Player 画面后才尝试同 IP、已授权的 ADB 截屏，失败会标明原因并显示应用画面。只想获取播放器内容时选「应用画面」或「应用缩略图」。旧 Player 1089 仍可管理节目，预览需升级。

本版应用名、窗口标题、图标及新分发文件统一为 **LoopWall Manager**。从旧 Garlic 名称的便携目录升级时，关闭程序并备份后将完整 `data` 复制到新目录；不会自动读取另一个便携目录。已有工程扩展名 `.garlic.json`、应用身份和 `GARLIC_MANAGER_DATA_DIR` 保持兼容。详见[升级说明](docs/PORTABLE-DATA.md)。

## 使用

1. 新建工程。默认 **1080 × 1920 竖屏**；画布上可切换 **1920 × 1080 横屏**和自定义分辨率。尺寸变更按比例缩放分区，输出 SMIL 使用相同尺寸。布局切换不修改 Android 的系统旋转。
2. 在素材库导入图片、视频、HTML、网页目录或 ZIP，也可添加在线地址。完整网页请选择目录并确认相对入口。ZIP 先在电脑解压，保留 CSS、JS 和图片的目录结构。迁移后可筛选缺失的本机源，按素材类型重新关联。
3. 拖动分区或展开属性填写精确位置、大小、层次和缩放。每次拖动松手后记为一次操作，可撤销和重做。把素材加入选中分区的播放列表，调整顺序、时长和循环。不同分区并行播放。可拖动属性栏边界，进入专注画布后按 Esc 返回。
4. 按需给内容添加日期、星期、每日时段和优先级。未设置排期的内容构成时段外默认列表；跨午夜以开始日为准，起止时间相同表示 24 小时。设备使用自身时钟执行排期，Windows 程序无需常驻。
5. 用 `.garlic.json` 保存可编辑工程，导出 `.smil` 供播放器读取。`examples/portrait.garlic.json`、`examples/landscape.garlic.json` 和同名 `.smil` 分别提供竖屏、横屏节目。
6. 使用 ADB 文件管理时，在设备设置中填写自己的 ADB 地址和管理根目录，再点击连接；程序和示例工程的设备地址默认为空，不内置现场地址。默认投放入口为 `/sdcard/garlic-player/manager.smil`，不会自动覆盖当前 `bridge.smil`。
7. 用设备文件页的路径导航、排序、筛选和多选下载查找或备份文件。覆盖上传会生成 `.gm-backup-*` 备份。「管理器备份」按原路径统计和保留，默认每个路径留两份。确认清单再清理，原件缺失时先恢复原件。手动删除设备文件无法撤销，先核对其他节目的引用。
8. 在「SMIL 与投放」核对目标地址、入口和编排提示。默认按 XML 引用上传，网页目录包含全部依赖。另有动态加载的独立文件时可勾选「包含未引用的本机素材」。大小和 SHA-1 一致的文件会复用。校验通过后先提交资源，最后替换 SMIL。勾选立即应用才会请求切换入口。文件已上传但应用失败时，修复连接或权限后点「应用已上传的入口」。收到入口回读后仍需检查首帧。
9. 在“应用维护”检测设备，核对正式构建的 `PAIRING.txt` 和 APK 文件摘要。安装与设备架构相符的 Player 及通用 Launcher，安装后检查回读版本。**日常开机播放请用普通版 Launcher，点击“设为普通默认桌面”即可**。保留原厂桌面。无需申请 Device Owner。
10. 管理器从 0.1.6 起搭配 Launcher 1004 或更高版本，可在普通模式下“暂停自动播放”“临时进入系统桌面”和“恢复播放”。临时切换保留开机设置。如需开机进入原厂桌面，点“打开默认桌面设置”，在设备上选原厂桌面，再检测设备确认。维护请求送达后请核对实际画面。详见 [应用维护与更新](https://github.com/sck03/LoopWall-Player/blob/main/docs/APP-MAINTENANCE.md)。

### 试播随包示例

用“打开工程”选择上述 JSON。管理器会从 `examples/assets/` 读取 PNG、H.264 和包含 CSS、JS 的时钟网页目录。填入实际设备连接，确认 `/sdcard/garlic-player/manager-demo/` 可用，再投放资源与 SMIL。两个示例共用同一套素材。手动复制时将 `assets/` 的**内容**和所选的 `.smil` 放入该设备目录，保留 `clock/` 子目录。仅复制 SMIL 缺少播放素材。

投放前记录当前入口。先检查上传结果，需要切换时再应用示例，结束后重新应用原入口。如要改用其他目录，请在工程里同时更新各素材的设备路径和 SMIL 入口后重新导出。

主编排区支持自适应画布、10%–200% 缩放和滚动浏览；100% 对应设计像素与屏幕 CSS 像素 1:1。“专注画布”会收起两侧栏及页头，按 Escape 返回。主文字和表单为 15px，属性栏独立滚动；窄窗口会将属性移到画布下方。

本机视频预览使用 WebView2，推荐 H.264/AAC MP4；容器扩展名不保证编码可播放。桌面模拟预览用于检查内容和布局，不等同于 LoopWall Player 的完整 SMIL 引擎；「播放器画面」才来自连接的 Player。在线页面可能禁止 iframe 嵌入，可使用外部浏览器检查。预览页面不授予文件和 ADB 后端权限。

单文件预览只授权读取该文件；需要相邻 CSS/JS/图片的 HTML 应通过“网页目录”导入。工程保存时，同目录下的素材使用相对路径，复制整个工程目录后仍可重新打开；其他位置的素材保留绝对路径，移动后需在素材属性中更新。

## 现有 SMIL

从 0.1.5 起，管理器生成的 SMIL 只包含播放所需的 XML，不嵌入工程 JSON、电脑素材路径或连接设置。导入后按播放节点恢复布局和时序，重新编译一致时才可视化编辑。只导入 SMIL 无法找回电脑上的素材源路径、网页目录、未使用素材或原始编辑名称。请保留工程和素材目录，迁移时一起复制。

无法完整重建的文档使用“原文保留”模式。导出、投放保持 XML 原文，包括未知节点、命名空间和属性。可直接编辑 XML，或确认后创建可视化副本。副本只带入可识别内容。旧版工程元数据不会覆盖实际播放结构或导入其中的连接设置。

保存和打开工程使用相同的 96 MiB 上限，单份本地 SMIL 最大 20 MiB。节目库入口另有 1 MiB 上限。关闭窗口时如有未保存的修改会提示确认。设备任务中请等待结果，只有支持取消的步骤会显示取消操作。任务记录可导出，分享前请核对其中的路径和设备地址。

## 实现与验证

- [SMIL 兼容性与排期说明](docs/SMIL-COMPATIBILITY.md)
- [真实广告机文件投放验证](docs/DEVICE-VALIDATION.md)
- [构建与桌面测试结果](docs/VALIDATION.md)
- [便携数据与升级](docs/PORTABLE-DATA.md)

0.2.0 已用实际 Player 1089 验证长期授权、同名节目分开入库、文件回读、临时播放自动切回、移除及恢复。页面交互使用模拟设备，实机验证使用同一套 Rust 后端。具体范围见 [0.2.0 验证记录](docs/VALIDATION.md)。

v0.1.1 的完整版与精简版均通过 12 项 Windows 原生界面集成检查，另已验证未保存关闭保护、15px 表单、缩放与专注模式，以及整个便携目录移动后的设置、网页包、工程相对资源和许可保留。原生检查使用独立数据目录，未操作现场设备；结果与范围见上方验证文档。

0.1.5 在 RK3288 / Android 7.1.2 / LoopWall Player 1083 上实测了图像、H.264、网页时钟、定时切换和两种布局，已恢复并核对原节目。横屏布局使用同一块物理竖屏。个别视频切换采样出现短黑。图片和视频可选“切换时保留画面至下一项”，默认关闭，实际改善程度需在目标设备复测。Android 图片优先用 PNG 或 JPEG，SVG 请先转成位图。

## 开发构建

需要 Node.js 22+、Rust stable、Windows GNU/MinGW 或相应 Windows Rust 构建工具链。

```powershell
npm ci
npm run tauri dev
npm run build
cargo test --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml
cargo build --locked --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

准备好 Fixed WebView2、ADB 及对应许可后，生成并检查便携包：

```powershell
.\scripts\package.ps1 -KeepPrevious -Zip
node .\scripts\verify-package.mjs
.\scripts\verify-zip.ps1
```

精简版使用独立目录和 ZIP：

```powershell
.\scripts\package.ps1 -WithoutWebViewRuntime -KeepPrevious -Zip
node .\scripts\verify-package.mjs .\release\LoopWall-Manager-Windows-x64-Lite
.\scripts\verify-zip.ps1 -ZipPath .\release\LoopWall-Manager-Windows-x64-Lite.zip
```

打包脚本使用已构建的 release EXE，不会代替 Cargo 构建。请先关闭目的便携目录中的程序和 WebView2 进程；脚本不停止共享 ADB 服务。两版各自的 `data` 独立，打包仅继承同模式目的目录中的数据，不自动跨模式迁移。切换版本时如需沿用数据，请关闭程序、备份后复制完整 `data`，或设置同一个 `GARLIC_MANAGER_DATA_DIR`；不要同时共用数据目录运行。已有 `data` 会复制到新目录并逐文件校验，原始数据随旧目录保留；`-KeepPrevious` 保留 `.previous-*`，如含 `data`，请在验证升级和独立备份完成前保留原目录。`-Zip` 只将静态发布文件写入 ZIP，排除个人 `data`。`SHA256SUMS` 与目录检查也将根 `data` 视为运行时可变目录。`PACKAGE.json` 记录包名与完整/精简模式并受摘要保护，两项验证脚本会按模式核对组件，拒绝未知包名、模式不符或 ZIP 内的个人数据。数据复制或校验失败时，不替换现有目录。

打包数据保护可通过 `.\scripts\package-data.test.ps1` 独立验证，夹具保存在 `validation/package-data/`。发布应检查 WebView2 和 ADB 的许可及依赖清单，完整运行时来源记录在 `THIRD-PARTY-NOTICES.md`。

独立设备测试使用 `GARLIC_TEST_ADB` / `GARLIC_TEST_DEVICE` / `GARLIC_TEST_ROOT` 环境变量，再运行 `cargo test ... adb_roundtrip -- --ignored`；该测试不切换播放器入口。
