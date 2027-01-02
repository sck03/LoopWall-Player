# 构建与桌面验证

## 2027-01-02 模块拆分后的检查

- 严格 TypeScript、50 项前端单元测试、2 项接口测试和 Vite 生产构建通过。Rust 格式与 Clippy 检查、107 项库测试及 1 项命令权限测试通过。另行执行 Kotlin TLS 回环和已有双 ABI 签名 APK 离线检查。未执行写入真实 ADB 设备的测试。
- 使用隔离的 React 页面和模拟 IPC 验证七页。1100×700、1366×768、1480×940、1920×1080 下主区和导航无横向溢出。另在 900×650 检查画布。表单 15px，验证了专注返回、100% 双轴滚动、焦点恢复、拖动后一次撤销及更换目标后的旧结果隔离。
- 在相同模拟窗口，1000 条播放项和 4096 个设备文件的列表均只挂载约 14 行。1000 条播放项时页面节点约从 12600 降至 386，16 次指针移动到样式变更的中位数约 0.2 ms。该时间只覆盖页面事件处理到样式变更，未测显示器呈现、原生 WebView2 帧率或设备解码。
- 首次启动页在 1480×940、1366×768、1100×700、900×650、680×740、560×650 和 375×670 的隔离浏览器窗口中检查布局。正文 15px，无横向溢出。较窄窗口可纵向滚动，键盘焦点在对话框内循环。未勾选时继续按钮禁用，编辑器未挂载。
- 在 800×420 至 1480×940 的 7 种视口中复查七页无数据时的布局。在 800×420 模拟 1,000 条跨夜排期，排期列表保留两行可见空间，首屏挂载 11 行。Home、End 和方向键能切换到首行、末行及相邻行。
- 校验许可清单的 9 项 Node 测试和便携包的 15 项检查通过，涵盖前端入口文件错配、个人数据保护和 ZIP 校验。运行时数据与分发包分离。现场验收仍需按[设备验证](DEVICE-VALIDATION.md)核对屏幕、声音、更新和开机恢复。

## 0.3.0 画面预览与原生验收基线

### ADB 真实屏幕修复的历史检查

原网页首页的普通 DOM 曾通过同步画面对照；随后确认进入自动展示页时，设备内容完整而应用 JPEG 只剩白底和关闭按钮，即使 `missingLayers=0` 也会漏图。

管理器现先通过播放器 TLS 认证并取得有效应用预览，再尝试使用同 IP 设备已有 ADB 授权执行 `exec-out screencap -p`，显示实际屏幕 PNG。未配置、地址不匹配、ADB 不可用或采集失败时保留应用预览，界面显示来源及网页或视频图层可能不完整的提示。该路径不自动连接设备或申请新的授权。

本轮修复后的离线检查已完成以下项目：

| 检查 | 结果与边界 |
| --- | --- |
| 前端与模拟 IPC | 38 项单元测试、生产构建和节目库 E2E 通过。E2E 使用夹具覆盖屏幕来源、ADB 回退及配置变更时旧请求结果的隔离，不计为真实设备验收 |
| Rust | `cargo fmt --check`、99 项常规库测试及 1 项命令权限测试通过；另有 3 项集成测试默认跳过 |
| Windows release 与原生界面 | 新 release 构建与该 EXE 的 13 项 Tauri / WebView2 检查通过，包括真实 Rust 读写、SMIL 导出回读、网页相对资源及本地无声 H.264 播放和 seek。使用隔离数据目录并显式跳过设备操作；文件选择路径由脚本提供，未验证原生文件选择窗口 |
| 版本与许可 | 管理器 0.3.0 各版本清单一致；597 项依赖与 929 份许可文件核验通过 |
| Lite 便携包 | 目录与 ZIP 校验通过：1,014 个文件、1,013 项摘要及 78 项原生导入依赖检查；包内 EXE 与本轮 release 摘要一致，无错误 |
| Android 发布脚本 | `scripts/test_android_release.py` 的 15 项测试通过，不计为新 APK 构建或实体设备验收 |

本轮 release EXE SHA-256 为 `5e1b6ae97fc54977eb997340b4aaef63357cf0b06e0bfb57a031765c69fda00d`，未作 Authenticode 签名。严格的 `cargo clippy --all-targets -- -D warnings` 未通过，报告 7 处既有风格 lint，涉及迭代器、固定分块、排序及测试代码初始化等；本轮未修改无关源码以消除这些提示。

Android 模拟器视频专项仍待补。已按官方摘要校验并安装 Android Emulator 37.3.10，但 `-accel-check` 返回退出码 6，报告未安装 Hypervisor 加速驱动，因此停止该专项；未下载系统镜像、创建 AVD、启动模拟器或执行 instrumentation。原生 Windows H.264 检查不覆盖 Android 视频采集。

本轮现场 ADB 的 5555 端口不可达，`adb devices` 为空；用户确认现场设备暂时无法接回，因此新真实屏幕路径仍待现场验收。恢复同设备的已有 ADB 连接后，需用交付 EXE 核对原网页自动展示页、刷新控制及回退行为。夹具检查不替代这一验收；旧 Player 1090 升级及 228 文件不变的记录也不代表新修复已复验。

### 修复前的原生与便携包基线

以下是 2026-12-31 在 ADB 真实屏幕修复前完成的 release、便携包、原生界面及 Player 1090 原网页检查。旧 EXE 摘要和 CI 结果仅对应各自构建。

| 层次 | 结果与边界 |
| --- | --- |
| 前端 | 37 项单元测试通过，模拟 IPC 的节目库页面 E2E 通过。页面检查使用测试夹具提供设备响应，不计为真实设备端到端验收 |
| Rust | 91 项常规库测试与 1 项命令权限测试通过；独立启动 Kotlin 服务后，本机 TLS 互通检查通过 |
| Player JVM | 完整套件 18 项通过，其中已包含 8 项画面预览与预览接口测试，两项统计不相加 |
| Windows 原生界面 | 本地 release EXE 的 13 项 Tauri / WebView2 检查通过：编辑、横竖屏与自定义尺寸、网页相对资源、图片与本地 H.264 预览、排期、工程保存重开、SMIL 导出回读及未知 XML 保留。使用隔离数据目录并显式跳过设备操作；仅文件选择路径由脚本提供，读写和编译调用真实 Rust 后端 |
| 现场预览 | 真实 EXE 在升级前正确提示 Player 1089 不支持画面预览；同签名覆盖到 1090 后，以原有主管理授权显示原网页 JPEG。两组同步采样的 ADB 屏幕图与原生 IPC 预览中，首页画面一致；截图时间推进、放大预览、暂停自动刷新、手动刷新及恢复自动刷新均通过。设备报告 `showing`、`missingLayers=0`；原播放入口、HOME、授权及 228 个原文件 SHA-256 均保留 |
| Lite 便携包 | 1,014 个文件、1,013 项摘要、597 项依赖与 929 份许可校验通过；打包 EXE 与本地 release 摘要一致。CI 产物也独立通过目录和 ZIP 检查，但不要求与本地编译字节一致 |
| Android 视频验证工具 | 独立 `preview-validation` instrumentation APK 离线 `assembleDebug` 通过，复用当前生产画面采集、Media 与 Stage 源码，使用项目自有无声 H.264 素材。该基线检查时本机尚无 emulator、AVD 或系统镜像，未执行真实 SurfaceView / PixelCopy 视频图像检查 |

本地 EXE SHA-256 为 `56b163ef78b047cd88790b91c67c4a5ae66ffc55442926e72920cb63ae71bccb`，产品名为 LoopWall Manager 0.3.0，未作 Authenticode 签名。[Manager CI 52939127621](https://github.com/sck03/LoopWall-Player/actions/runs/52939127621) 与 [Player CI 52939127720](https://github.com/sck03/LoopWall-Player/actions/runs/52939127720) 均在 `57de973` 通过；现场 Player 来自 `6aac2cd` 的[正式签名构建 52937522447](https://github.com/sck03/LoopWall-Player/actions/runs/52937522447)。

基线检查未切换现场原网页或投放测试媒体。通过的现场画面对照仅覆盖原网页首页的普通 DOM；后续自动展示页已确认应用预览漏图，修复状态见上文。网页内 WebGL、加速 Canvas 和嵌入视频未专项验证。`missingLayers=0` 仅表示采集器未报告原生 SurfaceView 采集失败，不能证明所有 GPU 图层完整。Android 原生视频 instrumentation 工具仅编译通过，尚未执行；Windows 本地视频预览不能证明该路径或 RK3288 硬件解码效果，ARM64 未上机。Android 工具的模拟器命令见 [独立验证说明](../../player/src/player-ui/android/preview-validation/README.md)，实机操作与保留范围见[设备记录](DEVICE-VALIDATION.md)。

## 0.2.0 节目库

| 层次 | 结果与边界 |
| --- | --- |
| 前端 | 34 项 Vitest 和生产构建通过。Playwright 在 600、840、1280 像素宽窗口运行真实节目库组件及对话框，覆盖键盘提交、配对、固定密码、投送、回读与永久删除确认。设备响应由本地 IPC 测试夹具提供 |
| Rust | 启用 `custom-protocol` 后，86 项常规库测试与 1 项命令权限测试通过。3 项默认跳过的集成测试分别在准备好环境后单独通过，覆盖隔离目录 ADB 往返、已签名 APK 解析和 Rust 与 Kotlin 的本机 TLS 通信 |
| 实机 | [设备记录](DEVICE-VALIDATION.md)列出 ARMv7 真机的同签名升级、主管理登录、独立投送、定时切回及回读结果。设备调用通过管理器 Rust 后端执行。未在真实广告机上设置固定密码或转移主管理权 |
| 便携版 | 校验前端许可、二进制依赖、静态文件摘要和包内说明。应用启动检查到 WebView2 首次许可界面。该版本未在真实 EXE 中逐步操作完整节目库流程 |

在管理器源目录完成 `npm ci` 后可复验前端与不依赖设备的命令。浏览器检查需要本机 Edge、Chrome、Playwright Chromium 或用 `GARLIC_E2E_BROWSER_PATH` 指定兼容浏览器。

```powershell
npm test
npm run build
node scripts/program-library-e2e.mjs
cargo test --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

测试目录和真实 `data/` 分开。不要把现场授权、屏幕截图或用户工程作为测试夹具。日常操作见[节目库指南](PROGRAM-LIBRARY.md)。

## 0.1.5 本地验证

- Windows x64 上通过 25 项前端单元测试、生产构建和 10 组应用维护页检查。页面测试覆盖安装默认不授权、授权失败单独显示、取消撤销、换包拦截、撤销回读、普通 HOME、三种窗口宽度及浏览器预览限制。
- Rust 默认和 `custom-protocol` 配置均包含 78 项通过的库测试、1 项默认忽略的真实 ADB 测试，以及 1 项通过的命令注册和调用权限检查。
- 6 项许可校验回归通过，核对 579 项依赖的 894 份许可文件。12 项打包数据保护检查通过，包含目录迁移、并发变化、拒绝意外运行数据、模式检查和目录联接防护。
- Windows x64 Lite 的原生 Tauri / WebView2 验收通过 13 项。使用独立测试数据目录，以 `--skip-device` 跳过设备操作。覆盖横竖屏和自定义尺寸、拖动与撤销、网页相对资源、PNG、H.264 播放与定位、跨午夜排期、切换保留选项、保存重开、SMIL 导出再导入、未知 XML 原文保留和随包横竖屏示例逐字节重编译。文件选择结果由测试脚本提供，实际读写和编译使用 Rust 后端。
- 实际 Windows 管理器和 RK3288 的应用维护、设备权限、SMIL 投放、定时切换及开机恢复见 [设备验证记录](DEVICE-VALIDATION.md)。可选切换保留在实播后加入，实际硬件效果待验。

## 0.1.1 及以前的历史记录

下文的 `validation/` 路径用于识别当时生成的本地报告。测试输出不会随源码或便携包分发，清理后原路径可能已不存在。

以下为 2026-12-30 的历史构建和测试。0.1.1 增加程序旁 `data`、较大字号、画布缩放和专注模式。完整版与精简版 release 的原生集成各 12 项通过。

### 0.1.1 自动检查

- `npm run build`：TypeScript 检查与 Vite 生产构建通过。
- `npm test`：17 项通过，覆盖横竖屏尺寸缩放、非法尺寸、跨午夜排期和时间边界，Runtime 许可版本、确认时间、存储失败和完整许可文本校验，5 项窗口关闭保护，以及新增的 4 项画布自适应、尺寸边界和缩放步进检查。
- `cargo test --lib`：41 项通过，0 失败；1 项显式设备集成测试默认忽略。覆盖 SMIL、设备路径与取消、本地原子保存、ZIP 路径保护、真实 HTTP HEAD/Range/目录授权，以及新增的 13 项便携目录、迁移、不可写拒绝、浏览器隔离和临时文件/ADB 环境检查。
- 真实 ADB 的独立专项：20 项通过，包含 12 项 SMIL、7 项设备单元测试和 1 项真实设备往返。见 [设备验证](DEVICE-VALIDATION.md)。这是与全库测试有交集的专项统计，不能直接相加。
- Runtime 许可界面的无头浏览器验证：5 组检查通过，覆盖初始不挂载编辑器、勾选前禁止接受、拒绝后保持关闭、明确同意后的版本与时间持久化、重新打开条款及旧条款不能替代当前条款。报告为 `validation/runtime-notice/report.json`，脚本为 `scripts/runtime-notice-e2e.mjs`；此项未覆盖 Windows 原生关闭窗口。
- 打包数据保护独立夹具：12 组通过，覆盖 Unicode 文件与空目录完整复制、源或目标变化时中止、越界路径拒绝、静态清单与 ZIP 排除根 `data`、精简与完整 ZIP 验证、故意泄露 `DATA` 的 ZIP 拒绝、Junction 拒绝，以及模式/包名不符、完整包缺 Runtime、精简包混入 Runtime 的拒绝。脚本为 `scripts/package-data.test.ps1`，报告为 `validation/package-data/report.json`；此专项只操作独立夹具，不构建或打包正式程序，也不删除原数据或 `.previous-*`。
- 字号与工作区无头浏览器检查通过：1920×1080、1480×940、1440×900、1366×768、1100×700 与 900×650 六种视口均可自适应；表单文字为 15px，专注模式扩大画布且可恢复，100% 双轴滚动、横屏/自定义尺寸、25%/50%/100% 拖动坐标与撤销均通过。报告为 `validation/workspace-readability/report.json`。900×650 属浏览器响应式检查，不代表当前原生窗口最小尺寸。

已修复直接执行 Cargo release 构建时遗漏 `custom-protocol`、错误使用开发服务地址的问题。生产构建显式启用该特性，页面内嵌于程序：

```powershell
npm run build
cargo build --release --features custom-protocol --manifest-path src-tauri/Cargo.toml
```

### 0.1.1 release 原生复验

所有本轮原生检查使用独立便携目录或 `GARLIC_MANAGER_DATA_DIR`，不写入正式包的个人 `data`，未操作现场设备。仅设置 `WEBVIEW2_USER_DATA_FOLDER` 不能隔离本版数据。文件选择结果仍只在对话框传输层注入路径，实际读写与业务调用由 Rust 执行；Windows 原生文件选择器窗口不在脚本覆盖范围内。

- 完整版 **12 项通过、0 失败**，报告为 `validation/native-v011-full/report.json`。覆盖横竖屏与自定义画布、拖动撤销、真实图片/网页/H.264 播放与跳转、网页预览的后端 ACL 拒绝、日历编辑、SMIL 编译与导出、工程保存重开和高级 XML 原文保留。本轮显式跳过设备连接；页面异常与控制台错误均为 0。
- 精简版 **12 项通过、0 失败**，报告为 `validation/native-v011-lite/report.json`。真实 H.264 播放及跳转通过，页面异常与控制台错误均为 0。实际引擎来自系统 `Microsoft/EdgeWebView/Application/159.0.4402.78/msedgewebview2.exe`，浏览器数据位于隔离程序的 `data/webview/EBWebView`，证据为 `validation/storage-e2e/lite-system-runtime-processes.json`。
- 真实首次许可拒绝通过：初始编辑器未挂载、复选框未勾选、同意按钮禁用，拒绝后原生窗口关闭。报告为 `validation/portable-smoke/decline-report.json`。原生关闭复验也通过：未修改工程直接退出；未保存工程取消后保留窗口和修改，再次关闭并明确放弃后退出，见 `validation/portable-smoke/close-clean-report.json` 与 `validation/portable-smoke/close-dirty-report.json`。
- 原生工作区通过：1480×940 视口中竖屏画布由普通模式高 **605px** 扩大到专注模式 **713px**；1100×700 中由 **365px** 扩大到 **473px**。表单 15px、Escape 恢复、100% 双轴滚动、横屏/自定义布局及 25%/50%/100% 拖动和撤销通过，见 `validation/native-workspace/v1480-full-report.json` 与 `validation/native-workspace/v1100-small-report.json`。小视口报告只复核布局与专注恢复，完整拖动检查在 1480×940 执行。
- 便携存储首次运行通过：真实 ZIP 解压、原子设置保存、浏览器与临时目录均落在隔离 EXE 旁 `data`，旧有效设备设置被复制，见 `validation/storage-e2e/first-report.json`。将整个隔离程序从 `app-before` 移到 `app-after` 后，设置、已解压网页包、工程相对资源与许可确认保留，网页实际预览通过，见 `validation/storage-e2e/restart-report.json`。首次重启脚本在 CDP target 尚未出现时过早枚举，留下无检查项的 `validation/storage-e2e/restart-initial-startup-report.json`；同一就绪进程重跑通过，此记录不算产品失败。

本轮可复现脚本包括 `scripts/native-e2e.mjs`、`scripts/native-close-e2e.mjs`、`scripts/native-workspace-e2e.mjs` 与 `scripts/native-storage-e2e.mjs`，经 WebView2 CDP 验证实际原生程序。正常发布启动不打开调试端口。

### 0.1.0 原生桌面与便携包

最终便携目录中的真实 Tauri/WebView2 原生桌面集成检查 **13 项通过、0 失败**，报告为 `validation/portable-e2e/report.json`；此前开发验证报告保留于 `validation/native-e2e/report.json`。原生检查使用独立的后台 Windows 桌面，不操作用户前台桌面，覆盖：

- 工程打开、1080×1920 竖屏与 1920×1080 横屏切换、自定义分辨率、分区位置编辑、拖动与撤销。
- 实际本地 SVG 解码，网页目录的相对 CSS/JavaScript 加载，以及与主程序不同来源的预览页面。预览脚本尝试调用 Rust `get_settings` 时，收到 Tauri ACL 明确拒绝。
- 原创无声 H.264 视频的元数据、实际播放进度和跳转：640×360、4 秒，最终便携测试确认播放时间实际推进，并跳转定位至 2.5 秒；具体观测值见原生报告。测试媒体来源见 [TEST-MEDIA.md](TEST-MEDIA.md)。
- 日历与跨午夜时段编辑、实际 Rust 编译与 XML 验证、SMIL 导出、工程保存与重新打开，以及未知 SMIL 原文保留。
- 从界面连接真实 RK3288 / Android 7.1.2 / Garlic dev.1081，读取现有存储目录 5 个条目；未上传、部署或切换播放入口。主页面未出现未捕获错误，控制台错误为 0。

另已检查 **1100×700** 小窗口，未出现全页溢出。

最终 release 显式启用 `custom-protocol`，并在主窗口的 Tauri ACL 中精确授予 `core:window:allow-close` 和 `core:window:allow-destroy`，支持首次许可拒绝及编辑器关闭。最终便携 EXE 采用以下条件启动通过：

- `PATH` 仅为 `C:\Windows\System32;C:\Windows`。
- 启动前 `WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` 为空，由程序自行发现同目录的 `webview2`。
- 实际浏览器进程路径为 `release/Garlic-Manager-Windows-x64/webview2/msedgewebview2.exe`，证据见 `validation/portable-smoke/runtime-processes.json`。

上一轮也曾验证真实首次许可拒绝，随后重新启动，在显式允许测试确认许可的条件下完成全部 13 项原生检查；`portable-e2e/report.json` 记录 `runtimeLicense.shown=true`、明确同意及确认时间，页面异常和控制台错误均为 0。首次拒绝及关闭脚本的同名报告已在本轮复验更新，当前结果以上一节为准。

以上最终原生测试使用独立的 `WEBVIEW2_USER_DATA_FOLDER=validation/portable-smoke/final-webview-profile`，仅在隔离测试配置中记录同意，不会替用户保存正常首次运行的许可确认。

上一轮编辑器关闭复测通过。关闭保护等待确认结果后放行本次关闭，避免递归调用关闭；当前同名关闭报告记录的是本轮 v0.1.1 复验。

无调试参数的普通启动与原生标题栏关闭也已通过：使用随包 WebView2、9223 端口未监听，原生窗口正常显示默认未命名的 1080×1920 方案；通过 Windows UI Automation 调用原生标题栏 X 后，进程退出码为 0，剩余 Garlic 窗口为 0。证据见 `validation/portable-smoke/normal-startup.json`。

可复现的桌面脚本为 `scripts/native-e2e.mjs` 和 `scripts/native-close-e2e.mjs`，连接测试程序的 WebView2 CDP 端口。上述原生检查中的文件选择结果通过对话框传输层注入，其他业务命令执行真实 Rust 后端；没有覆盖 Windows 原生文件选择器窗口本身。正常发布启动不打开调试端口。

### 历史交付文件

- 便携目录：`release/Garlic-Manager-Windows-x64/`。
- 压缩包：`release/Garlic-Manager-Windows-x64.zip`；解压后保留完整目录再运行 `Garlic-Manager.exe`。
- 精简版目录与压缩包：`release/Garlic-Manager-Windows-x64-Lite/` 和 `.zip`，需要目标电脑已有 Microsoft WebView2 Runtime。最终双包的体积、ZIP 摘要及静态清单检查在打包后记录于外部分析文档及 `validation`，不将 ZIP 自身摘要写回包内文件。
- 本轮已测 v0.1.1 EXE：**7,077,376 bytes**；SHA-256：`74ab8b711a7d8320b7f3bf0a67cd969e136a1c929be20a88eb87a7f3963aa8d9`。最终打包检查须核对两版 EXE 与该 release 一致。

### 当时的验收边界

- 支持 1080×1920 竖屏、1920×1080 横屏和自定义画布；布局切换不修改 Android 系统旋转。
- 最终再次只读复核设备：`index_uri` 与 `last_played_index_path` 均仍指向 `/sdcard/garlic-player/bridge.smil`，该文件 SHA-1 仍为 `6de0c6e2fd97f6b7f62c98a894335df46af7a1a2`，播放器 HTTP 服务仍为关闭（`false`）。测试未切换现场播放内容。
- 排期输出和离线文件投放已测试；目标 Garlic Player 的实际排期播放、网页行为和视频硬件解码仍应在正式内容投放时核对。桌面预览并非 Garlic 的 SMIL 播放引擎。
- 便携目录包含运行组件，不要求用户安装 Rust 或 Node.js。验证主机有开发工具，缩减进程 PATH 的启动测试不能代替所有全新 Windows 系统环境的验收。
