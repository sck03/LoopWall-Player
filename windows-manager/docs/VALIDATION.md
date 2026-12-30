# 构建与桌面验证

验证日期：2026-12-30。目标为 Windows 10/11 x64 的便携桌面程序；当前开发验证主机为 Windows x64。当前修订为 v0.1.1，增加程序旁 `data`、较大字号、画布缩放和专注模式。完整版与精简版 release 的原生集成各 12 项通过，关闭保护、首次便携存储、整目录移动和原生工作区复验通过；最终双包生成与摘要校验单独记录。下文 v0.1.0 结果明确保留为历史证据。

## 已完成的自动检查

- `npm run build`：TypeScript 检查与 Vite 生产构建通过。
- `npm test`：17 项通过，覆盖横竖屏尺寸缩放、非法尺寸、跨午夜排期和时间边界，Runtime 许可版本、确认时间、存储失败和完整许可文本校验，5 项窗口关闭保护，以及新增的 4 项画布自适应、尺寸边界和缩放步进检查。
- `cargo test --lib`：41 项通过，0 失败；1 项显式设备集成测试默认忽略。覆盖 SMIL、设备路径与取消、本地原子保存、ZIP 路径保护、真实 HTTP HEAD/Range/目录授权，以及新增的 13 项便携目录、迁移、不可写拒绝、浏览器隔离和临时文件/ADB 环境检查。
- 真实 ADB 的独立专项：20 项通过，包含 12 项 SMIL、7 项设备单元测试和 1 项真实设备往返。见 [设备验证](DEVICE-VALIDATION.md)。这是与全库测试有交集的专项统计，不能直接相加。
- Runtime 许可界面的无头浏览器验证：5 组检查通过，覆盖初始不挂载编辑器、勾选前禁止接受、拒绝后保持关闭、明确同意后的版本与时间持久化、重新打开条款及旧条款不能替代当前条款。报告为 [`validation/runtime-notice/report.json`](../validation/runtime-notice/report.json)，脚本为 `scripts/runtime-notice-e2e.mjs`；此项未覆盖 Windows 原生关闭窗口。
- 打包数据保护独立夹具：12 组通过，覆盖 Unicode 文件与空目录完整复制、源或目标变化时中止、越界路径拒绝、静态清单与 ZIP 排除根 `data`、精简与完整 ZIP 验证、故意泄露 `DATA` 的 ZIP 拒绝、Junction 拒绝，以及模式/包名不符、完整包缺 Runtime、精简包混入 Runtime 的拒绝。脚本为 `scripts/package-data.test.ps1`，报告为 [`validation/package-data/report.json`](../validation/package-data/report.json)；此专项只操作独立夹具，不构建或打包正式程序，也不删除原数据或 `.previous-*`。
- 字号与工作区无头浏览器检查通过：1920×1080、1480×940、1440×900、1366×768、1100×700 与 900×650 六种视口均可自适应；表单文字为 15px，专注模式扩大画布且可恢复，100% 双轴滚动、横屏/自定义尺寸、25%/50%/100% 拖动坐标与撤销均通过。报告为 [`validation/workspace-readability/report.json`](../validation/workspace-readability/report.json)。900×650 属浏览器响应式检查，不代表当前原生窗口最小尺寸。

已修复直接执行 Cargo release 构建时遗漏 `custom-protocol`、错误使用开发服务地址的问题。生产构建显式启用该特性，页面内嵌于程序：

```powershell
npm run build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

## 本轮 v0.1.1 release 原生复验

所有本轮原生检查使用独立便携目录或 `GARLIC_MANAGER_DATA_DIR`，不写入正式包的个人 `data`，未操作现场设备。仅设置 `WEBVIEW2_USER_DATA_FOLDER` 不能隔离本版数据。文件选择结果仍只在对话框传输层注入路径，实际读写与业务调用由 Rust 执行；Windows 原生文件选择器窗口不在脚本覆盖范围内。

- 完整版 **12 项通过、0 失败**，报告为 [`validation/native-v011-full/report.json`](../validation/native-v011-full/report.json)。覆盖横竖屏与自定义画布、拖动撤销、真实图片/网页/H.264 播放与跳转、网页预览的后端 ACL 拒绝、日历编辑、SMIL 编译与导出、工程保存重开和高级 XML 原文保留。本轮显式跳过设备连接；页面异常与控制台错误均为 0。
- 精简版 **12 项通过、0 失败**，报告为 [`validation/native-v011-lite/report.json`](../validation/native-v011-lite/report.json)。真实 H.264 播放及跳转通过，页面异常与控制台错误均为 0。实际引擎来自系统 `Microsoft/EdgeWebView/Application/159.0.4402.78/msedgewebview2.exe`，浏览器数据位于隔离程序的 `data/webview/EBWebView`，证据为 [`lite-system-runtime-processes.json`](../validation/storage-e2e/lite-system-runtime-processes.json)。
- 真实首次许可拒绝通过：初始编辑器未挂载、复选框未勾选、同意按钮禁用，拒绝后原生窗口关闭。报告为 [`decline-report.json`](../validation/portable-smoke/decline-report.json)。原生关闭复验也通过：未修改工程直接退出；未保存工程取消后保留窗口和修改，再次关闭并明确放弃后退出，见 [`close-clean-report.json`](../validation/portable-smoke/close-clean-report.json) 与 [`close-dirty-report.json`](../validation/portable-smoke/close-dirty-report.json)。
- 原生工作区通过：1480×940 视口中竖屏画布由普通模式高 **605px** 扩大到专注模式 **713px**；1100×700 中由 **365px** 扩大到 **473px**。表单 15px、Escape 恢复、100% 双轴滚动、横屏/自定义布局及 25%/50%/100% 拖动和撤销通过，见 [`v1480-full-report.json`](../validation/native-workspace/v1480-full-report.json) 与 [`v1100-small-report.json`](../validation/native-workspace/v1100-small-report.json)。小视口报告只复核布局与专注恢复，完整拖动检查在 1480×940 执行。
- 便携存储首次运行通过：真实 ZIP 解压、原子设置保存、浏览器与临时目录均落在隔离 EXE 旁 `data`，旧有效设备设置被复制，见 [`first-report.json`](../validation/storage-e2e/first-report.json)。将整个隔离程序从 `app-before` 移到 `app-after` 后，设置、已解压网页包、工程相对资源与许可确认保留，网页实际预览通过，见 [`restart-report.json`](../validation/storage-e2e/restart-report.json)。首次重启脚本在 CDP target 尚未出现时过早枚举，留下无检查项的 [`restart-initial-startup-report.json`](../validation/storage-e2e/restart-initial-startup-report.json)；同一就绪进程重跑通过，此记录不算产品失败。

本轮可复现脚本包括 `scripts/native-e2e.mjs`、`scripts/native-close-e2e.mjs`、`scripts/native-workspace-e2e.mjs` 与 `scripts/native-storage-e2e.mjs`，经 WebView2 CDP 验证实际原生程序。正常发布启动不打开调试端口。

## 上一轮 v0.1.0 原生桌面与便携包

最终便携目录中的真实 Tauri/WebView2 原生桌面集成检查 **13 项通过、0 失败**，报告为 [`validation/portable-e2e/report.json`](../validation/portable-e2e/report.json)；此前开发验证报告保留于 `validation/native-e2e/report.json`。原生检查使用独立的后台 Windows 桌面，不操作用户前台桌面，覆盖：

- 工程打开、1080×1920 竖屏与 1920×1080 横屏切换、自定义分辨率、分区位置编辑、拖动与撤销。
- 实际本地 SVG 解码，网页目录的相对 CSS/JavaScript 加载，以及与主程序不同来源的预览页面。预览脚本尝试调用 Rust `get_settings` 时，收到 Tauri ACL 明确拒绝。
- 原创无声 H.264 视频的元数据、实际播放进度和跳转：640×360、4 秒，最终便携测试确认播放时间实际推进，并跳转定位至 2.5 秒；具体观测值见原生报告。测试媒体来源见 [TEST-MEDIA.md](TEST-MEDIA.md)。
- 日历与跨午夜时段编辑、实际 Rust 编译与 XML 验证、SMIL 导出、工程保存与重新打开，以及未知 SMIL 原文保留。
- 从界面连接真实 RK3288 / Android 7.1.2 / Garlic dev.1081，读取现有存储目录 5 个条目；未上传、部署或切换播放入口。主页面未出现未捕获错误，控制台错误为 0。

另已检查 **1100×700** 小窗口，未出现全页溢出。

最终 release 显式启用 `custom-protocol`，并在主窗口的 Tauri ACL 中精确授予 `core:window:allow-close` 和 `core:window:allow-destroy`，支持首次许可拒绝及编辑器关闭。最终便携 EXE 采用以下条件启动通过：

- `PATH` 仅为 `C:\Windows\System32;C:\Windows`。
- 启动前 `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` 为空，由程序自行发现同目录的 `webview2`。
- 实际浏览器进程路径为 `release/Garlic-Manager-Windows-x64/webview2/msedgewebview2.exe`，证据见 [`runtime-processes.json`](../validation/portable-smoke/runtime-processes.json)。

上一轮也曾验证真实首次许可拒绝，随后重新启动，在显式允许测试确认许可的条件下完成全部 13 项原生检查；`portable-e2e/report.json` 记录 `runtimeLicense.shown=true`、明确同意及确认时间，页面异常和控制台错误均为 0。首次拒绝及关闭脚本的同名报告已在本轮复验更新，当前结果以上一节为准。

以上最终原生测试使用独立的 `WEBVIEW2_USER_DATA_FOLDER=validation/portable-smoke/final-webview-profile`，仅在隔离测试配置中记录同意，不会替用户保存正常首次运行的许可确认。

上一轮编辑器关闭复测通过。关闭保护等待确认结果后放行本次关闭，避免递归调用关闭；当前同名关闭报告记录的是本轮 v0.1.1 复验。

无调试参数的普通启动与原生标题栏关闭也已通过：使用随包 WebView2、9223 端口未监听，原生窗口正常显示默认未命名的 1080×1920 方案；通过 Windows UI Automation 调用原生标题栏 X 后，进程退出码为 0，剩余 Garlic 窗口为 0。证据见 [`normal-startup.json`](../validation/portable-smoke/normal-startup.json)。

可复现的桌面脚本为 `scripts/native-e2e.mjs` 和 `scripts/native-close-e2e.mjs`，连接测试程序的 WebView2 CDP 端口。上述原生检查中的文件选择结果通过对话框传输层注入，其他业务命令执行真实 Rust 后端；没有覆盖 Windows 原生文件选择器窗口本身。正常发布启动不打开调试端口。

## 交付文件

- 便携目录：`release/Garlic-Manager-Windows-x64/`。
- 压缩包：`release/Garlic-Manager-Windows-x64.zip`；解压后保留完整目录再运行 `Garlic-Manager.exe`。
- 精简版目录与压缩包：`release/Garlic-Manager-Windows-x64-Lite/` 和 `.zip`，需要目标电脑已有 Microsoft WebView2 Runtime。最终双包的体积、ZIP 摘要及静态清单检查在打包后记录于外部分析文档及 `validation`，不将 ZIP 自身摘要写回包内文件。
- 本轮已测 v0.1.1 EXE：**7,077,376 bytes**；SHA-256：`74ab8b711a7d8320b7f3bf0a67cd969e136a1c929be20a88eb87a7f3963aa8d9`。最终打包检查须核对两版 EXE 与该 release 一致。

## 验收边界

- 支持 1080×1920 竖屏、1920×1080 横屏和自定义画布；布局切换不修改 Android 系统旋转。
- 最终再次只读复核设备：`index_uri` 与 `last_played_index_path` 均仍指向 `/sdcard/garlic-player/bridge.smil`，该文件 SHA-1 仍为 `6de0c6e2fd97f6b7f62c98a894335df46af7a1a2`，播放器 HTTP 服务仍为关闭（`false`）。测试未切换现场播放内容。
- 排期输出和离线文件投放已测试；目标 Garlic Player 的实际排期播放、网页行为和视频硬件解码仍应在正式内容投放时核对。桌面预览并非 Garlic 的 SMIL 播放引擎。
- 便携目录包含运行组件，不要求用户安装 Rust 或 Node.js。验证主机有开发工具，缩减进程 PATH 的启动测试不能代替所有全新 Windows 系统环境的验收。
