# 构建与发布验证

## 2027-01-02 三端重构复验

[Player 双 ABI 构建](https://github.com/sck03/LoopWall-Player/actions/runs/53294824891)在 `7da8aaa` 通过。[Launcher 构建](https://github.com/sck03/LoopWall-Player/actions/runs/53297017308)及[Windows Lite 构建与节目库界面测试](https://github.com/sck03/LoopWall-Player/actions/runs/53297017339)在 `8ad7180` 通过。后一个提交限制了 Launcher 构建并发，并让节目库测试等待图片实际渲染。上述 Android 构建使用无签名 Release，未执行正式签名和发布。随后的[管理器接口检查与 UCRT64 构建](https://github.com/sck03/LoopWall-Player/actions/runs/53299594403)在 `ff227fc` 通过。

| 范围 | 结果 |
| --- | --- |
| Windows 管理器 | 50 项前端单元测试和 2 项[接口测试](../windows-manager/tests/ipc-contract.test.mjs)通过，覆盖 38 个 Tauri 命令和 19 个节目库操作。严格类型检查、生产构建通过。Rust 格式与 Clippy 检查通过，普通构建和 `custom-protocol` 各通过 107 项库测试及 1 项权限测试。两种配置不重复计数 |
| 本机 Windows Lite | 便携目录 1,014 个文件、1,013 项摘要和 78 项原生导入检查通过，分发 ZIP 11,682,231 字节，SHA-256 为 `926397c7600b623642494a2e27c42b810541e0ca35f17043fece890591b7053b`。此摘要仅用于本次本机产物 |
| 跨端 | 用实际 Rust 后端连接本机 Kotlin TLS 服务，节目回环通过。另用历史 Player 1090 双 ABI 归档验证 APK 读取，未运行写入真实 ADB 设备的用例 |
| Android Player | 29 项 JVM 测试通过，独立预览 Debug APK 构建通过。未在本机构建完整 ARM Player、执行视频 instrumentation 或替换现场应用 |
| Android Launcher | Windows 上 670 项中 667 项通过，2 项要求 Unix 路径，1 项要求 `/proc`，按条件跳过。本机 Debug APK、无签名 Release APK 和 CycloneDX 直接依赖清单构建通过 |
| C++ 核心 | Windows UCRT64 下 CTest 13 组、719 项、5380 条断言通过，包括同地址 SMIL 重载。MSYS POSIX 路径复验运行时 67 项和 HTTP、下载 38 项，和前面的测试有重叠 |
| 构建与同步 | Android 发布脚本 15 项、上游同步 10 项、许可脚本 9 项、便携包检查 15 项通过。锁文件对应的 597 项依赖与 929 份许可文件核对通过 |

使用模拟 IPC 检查管理器页面、键盘焦点、撤销、目标切换和长列表渲染，详见[桌面验证](../windows-manager/docs/VALIDATION.md)。节目库另行复验同名入库、临时播放、删除确认、恢复、缩略图请求、断线重连和坏图回退。切换设备时延迟返回的旧帧没有覆盖新画面。

本机 Lite 包使用独立数据目录和隔离的系统配置路径，在 1280×720、100% 缩放的 Windows 桌面上首次启动。此前任务栏遮挡操作区。修订后两个按钮均在任务栏上方，缩至 800×420 客户区时，Shift+Tab 可滚动并聚焦“拒绝并退出”。未勾选许可，“同意并继续”保持禁用。关闭窗口后进程退出码为 0，分发目录未产生 `data/`。本次检查仅覆盖启动、布局和关闭。

增量打包曾复用内嵌旧 JS 和 CSS 的 EXE。使用这份错包实测，打包脚本在替换目录前拒绝了它，原 EXE 和 ZIP 的摘要均未变化。修复后，EXE 内的 JS、CSS 入口文件名与当前构建一致，旧文件名已消失。包内 EXE 和 Cargo release 产物的 SHA-256 相同。单独重新生成 `dist` 后，启用 `custom-protocol` 的测试构建会重新编译管理器。前后两次输入不变时均命中缓存。

验证未测量 Android 实播帧率、长时间内存曲线或固件行为。现场升级、权限、重启、USB 断电恢复及同机 ADB 截图仍需按[现场清单](../windows-manager/docs/DEVICE-VALIDATION.md)复验。C++ 核心测试不构成完整 SDL 桌面包验收。

## 2026-12-31 LoopWall Manager 0.3.0 与 Player 1090

### ADB 真实屏幕修复：本地检查与现场待验

原应用预览存在已确认的采集范围缺陷：原网页首页的普通 DOM 与设备画面一致，但进入自动展示页后，同步对照发现设备内容完整，应用 JPEG 只剩白底和关闭按钮；该帧仍报告 `missingLayers=0`。首页通过不能扩展为完整网页画面通过。

当前管理器先通过播放器 TLS 认证并取得有效应用预览，再尝试用同 IP 设备已有的 ADB 授权执行 `exec-out screencap -p`，读取实际屏幕 PNG。ADB 不可用、地址不匹配或采集失败时回退到应用预览，并明确提示网页或视频图层可能不完整；不会自动连接或申请新的设备授权。

本轮修复后的离线检查结果如下：

| 检查 | 结果与边界 |
| --- | --- |
| 前端与模拟 IPC | 38 项单元测试、生产构建及节目库 E2E 通过。E2E 使用夹具覆盖屏幕来源、ADB 回退及配置变更时旧请求结果的隔离，不代表现场 ADB 路径已验收 |
| Rust | `cargo fmt --check`、99 项常规库测试及 1 项命令权限测试通过；另有 3 项集成测试默认跳过 |
| Windows release | 新 release 构建通过；该 EXE 在隐藏桌面通过 13 项 Tauri / WebView2 检查，包含真实 Rust 读写与编译、本地无声 H.264 播放和 seek。显式跳过设备操作，文件选择路径由脚本提供 |
| 版本与许可 | 管理器 0.3.0 各版本清单一致；597 项依赖与 929 份许可文件核验通过 |
| Lite 便携包 | 目录与 ZIP 校验通过：1,014 个文件、1,013 项摘要及 78 项原生导入依赖检查；包内 EXE 与本轮 release 摘要一致，无错误 |
| Android 发布脚本 | `scripts/test_android_release.py` 的 15 项测试通过，不表示重新构建或上机验证了 Android APK |

新 EXE SHA-256 为 `5e1b6ae97fc54977eb997340b4aaef63357cf0b06e0bfb57a031765c69fda00d`，未作 Authenticode 签名。严格的 `cargo clippy --all-targets -- -D warnings` 未通过，报告 7 处既有风格 lint；本轮未修改无关源码以消除这些提示。

Android 模拟器视频专项仍待补。已按官方摘要校验并安装 Android Emulator 37.3.10，但 `-accel-check` 返回退出码 6，报告未安装 Hypervisor 加速驱动，因此在该实际阻碍处停止；未下载系统镜像、创建 AVD、启动模拟器或执行 instrumentation。Windows 本地 H.264 检查不覆盖 Android 视频采集。

本轮复验时现场已有 ADB 连接离线，5555 端口不可达且 `adb devices` 为空；用户已确认现场设备暂时无法接回，因此本轮按离线范围完成，新真实屏幕路径仍待现场验收。恢复已有连接后需用交付 EXE 核对原网页自动展示页、刷新控制及回退行为。下表、旧 EXE 摘要及 CI 链接是修复前的独立基线；Player 1090 升级后保留原入口、HOME、授权及 228 个文件的核验，不代表本次 ADB 修复或新交付包已复验。

旧源码目录及不完整 ZIP 的删除曾被自动审批拒绝（仅返回 `blocked by policy`），两项均保留；完整旧源码归档也保留。生成缓存的后续清理以实际执行记录为准。

### 修复前的 0.3.0 与 Player 1090 基线

| 层次 | 结果与边界 |
| --- | --- |
| Player JVM | 完整测试 18 项通过，其中包含 8 项画面预览与预览接口测试；专项统计有重叠，不与总数相加 |
| 管理器 Rust | 91 项常规库测试与 1 项命令权限测试通过；另行运行的 Rust 与独立 Kotlin 服务本机 TLS 互通检查通过 |
| 管理器前端 | 37 项单元测试通过，模拟 IPC 的节目库页面 E2E 通过；设备响应由测试夹具提供 |
| Windows 原生程序 | 本地 release EXE 在隐藏桌面通过 13 项 Tauri / WebView2 检查，覆盖编辑、网页与本地 H.264 预览、保存重开及 SMIL 导出回读；该套件显式跳过设备操作，文件选择路径由测试脚本提供 |
| 便携包 | 本地 Lite 包的 1,014 个文件、1,013 项摘要、597 项依赖及 929 份许可校验通过；EXE 与打包前 release 一致，未作 Authenticode 签名 |
| 现场 ARMv7 | Player 1090 同签名覆盖升级成功；真实管理器用已有主管理授权取得原网页 JPEG，两组同步采样的 ADB 屏幕图与原生 IPC 预览中，首页画面一致。截图时间推进、放大预览、暂停自动刷新、手动刷新及恢复自动刷新均通过。默认 HOME、原播放入口、授权和 228 个原文件 SHA-256 均保留 |
| Android 视频验证工具 | 独立 `preview-validation` instrumentation APK 离线编译通过，复用生产画面采集、Media 与 Stage 源码。该基线检查时本机尚无 emulator、AVD 或系统镜像，因此未执行真实 SurfaceView / PixelCopy 视频图像检查 |

[Manager CI 52939127621](https://github.com/sck03/LoopWall-Player/actions/runs/52939127621) 与 [Player CI 52939127720](https://github.com/sck03/LoopWall-Player/actions/runs/52939127720) 在 `57de973` 通过。[正式签名 Player 1090 构建 52937522447](https://github.com/sck03/LoopWall-Player/actions/runs/52937522447) 对应 `6aac2cd`，双 ABI 产物经独立校验，APK v2 签名、生产证书、包名、版本、ABI、清单及配套摘要均符合。

基线检查始终保留现场原网页节目，未投放测试媒体。通过的现场画面对照仅覆盖原网页首页的普通 DOM；后续自动展示页已确认存在应用预览漏图，详见上方修复记录。网页内 WebGL、加速 Canvas 和嵌入视频未专项验证。设备返回的 `missingLayers=0` 仅表示采集器未报告原生 SurfaceView 采集失败，不能证明所有 GPU 图层完整。Android 原生视频 SurfaceView / PixelCopy 工具尚未执行，Windows 本地 H.264 检查也不覆盖该路径；ARM64 未上机。独立工具的运行步骤见 [Android 视频预览验证说明](../player/src/player-ui/android/preview-validation/README.md)，详细原生与现场范围见[管理器测试](../windows-manager/docs/VALIDATION.md)和[设备记录](../windows-manager/docs/DEVICE-VALIDATION.md)。

## 2026-12-31 节目库交付

| 产品 | 构建与对应源码 | 验证结果 |
| --- | --- | --- |
| Windows x64 管理器 0.2.0 | [构建 52913180637](https://github.com/sck03/LoopWall-Player/actions/runs/52913180637) · [f8a2c2e](https://github.com/sck03/LoopWall-Player/tree/f8a2c2e248a5f781f4cb52bfc72e6b7f29b1b75b) | 34 项前端测试、86 项 Rust 常规测试和 1 项命令权限测试通过。Lite 包核对 1,014 个静态文件与 929 份依赖许可，EXE 未作 Authenticode 签名 |
| Launcher 1009、Player 1089 | [正式签名构建 52907915491](https://github.com/sck03/LoopWall-Player/actions/runs/52907915491) · [964373a](https://github.com/sck03/LoopWall-Player/tree/964373a73e1e63fbc5885c2ade8776a61da5f536) | 通用 Launcher 和两种 ARM Player 通过 APK v2 签名、包名、版本、ABI 和清单校验。ARMv7 在 RK3288 / Android 7.1.2 同签名覆盖，保留普通默认桌面。ARM64 未上机试播 |

管理器后端通过 TLS 投送并回读两份同名独立节目。临时播放开始后退出管理进程，设备到期自行切回原节目。隐藏、恢复并删除测试副本后，计划已清空，原目录 228 个文件的 SHA-256 逐项一致。保留已配对的管理端口，未启用固定密码或移交主管理权。固定密码登录在隔离环境验证。

Windows 页面在 600、840、1280 像素宽窗口使用模拟 IPC 验证。原生 EXE 只验证到 WebView2 首次许可页，设备操作由同一 Rust 后端执行。详见[设备记录](../windows-manager/docs/DEVICE-VALIDATION.md)、[管理器测试](../windows-manager/docs/VALIDATION.md)与[节目库复验步骤](PROGRAM-LIBRARY.md)。

交付后又移除了旧安装器、Launcher 未使用的下载逻辑和资源。[Launcher 主线检查](https://github.com/sck03/LoopWall-Player/actions/runs/52920709616)的 54 个测试套件共 688 项，全部通过、无跳过。[Player 两种 ARM 构建](https://github.com/sck03/LoopWall-Player/actions/runs/52916032975)与[核心同步检查](https://github.com/sck03/LoopWall-Player/actions/runs/52900363742)通过。这些检查不会更新现场应用。复现交付时应检出表中对应产品的源码提交。

## 历史本地验证 · 管理器 0.1.5 和 Launcher 1003

2026-12-31（Asia/Shanghai）在 RK3288 / Android 7.1.2 上完成三程序联测。以下结果来自本地构建和实机，未另发对应版本标签。现场配套签名与下方历史 CI 签名不同，不能混用。

| 项目 | 结果 |
| --- | --- |
| Launcher | JDK 21 下 677 项，673 通过、4 跳过、0 失败。JDK 17 下运行到 API 35，672 通过、4 跳过。Robolectric 覆盖 API 25、26、28、30、33、35、36 |
| 构建脚本 | 模拟 CI 运行号 1，基线 1003 生成 1004 普通版和测试版。核对测试标志、普通版非调试、相同一次性证书、SBOM、两组 SHA-256。仅用于本地构建验证 |
| 管理器 | 25 项前端单测、10 组应用维护页面检查、78 项 Rust 库测试和 1 项调用权限测试通过。真实 ADB 集成测试在离线套件中忽略。许可与数据保护见 [管理器验证](../windows-manager/docs/VALIDATION.md) |
| Windows 原生桌面 | Lite 版 13 项通过，覆盖排版、预览、跨午夜排期、SMIL 导出回读、未知 XML 保留、随包示例和切换保留选项。使用独立数据目录，跳过设备操作。原生文件选择器不在测试范围内 |
| 安装与管理 | 0.1.5 实测安装测试包并自动申请 Device Owner、回读、撤销和覆盖普通版。长期使用普通默认桌面，没有保留管理员或锁定任务 |
| 开机播放 | 现场普通版 Launcher 1003 与同签名、可调试的中文 Player 1083。移除旧助手后重新确认 HOME，实际重启约 40 秒恢复原节目。225 个原文件逐项核对一致 |
| 节目 | 竖屏及横屏布局、PNG、H.264、离线网页和一次定时切换实播通过。横屏布局在物理竖屏验证。部分切换采样主区短黑，之后加入的可选切换保留只做离线验证 |

本地 Windows x64 Lite 最终 ZIP 为 10,813,862 字节，SHA-256 为 `98165d35121044498644d96e893a709b6e89aaa65f2e1a1b8acdfac2cb010c3c`。解压后 978 个文件共 25,305,928 字节，977 项静态摘要和 ZIP 内容比对全部一致。EXE 的 SHA-256 为 `75b86dd2153d917b69d3cf075ae630a2b7ea189033b0e44788dad9b060a5d25a`。原生验收后仅更新随包验证文档和摘要清单，程序与示例逐字节未变。该包需系统 WebView2，未作 Authenticode 签名。重建或 CI 包需使用各自的摘要。

实播的三份 SMIL 逐字节回读成功。随包横竖屏示例与实播文件仅有测试目录名差异，随包路径固定为 `/sdcard/garlic-player/manager-demo/`。

[完整实机记录](../windows-manager/docs/DEVICE-VALIDATION.md) 说明各轮操作、短黑采样与未覆盖机型。下文保留 2026-12-30 的独立发布记录，各版 SHA-256 只适用于对应标签与构建。

## 历史发布验证 · 管理器应用维护与 Launcher 配套构建

管理器 0.1.4 增加“应用维护”模块，可读取设备及应用状态，查询本仓库发布，下载并核对 SHA-256，检查本地 APK，再用 `adb install -r` 安装。0.1.4 默认勾选安装后尝试 Device Owner，有独立尝试入口。下述标签验证阶段未向设备安装或授权。

本地前端 23 项单元测试、生产构建及未使用代码检查通过，9 组浏览器检查覆盖取消安装、断网、缺摘要、ABI/API 不兼容、播放器不触发授权、Launcher 授权选项及结果分离；测试使用夹具，不计为真实设备验收。完整 Rust 库测试 68 项通过、0 失败、1 项真实 ADB 测试默认忽略，其中 APK/模拟 ADB 19 项、发布目录 8 项通过；AXML 检查包含字符串复制预算、深度和属性数量限制。真实 GitHub APK 下载和缓存重新校验通过，两种 ABI 的历史 1082 APK 只读解析成功。579 项依赖的 894 份许可文本与原始字节摘要一致，6 项许可证回归测试通过。管理器最终标签构建与下载包静态复核结果见下文。

[Launcher 配套构建 52747439403](https://github.com/sck03/LoopWall-Player/actions/runs/52747439403) 对应源码 `16c4ea7ce926c6de82d8b9ff5e062387e2a89dae`，构建 Launcher 1.0.0-loopwall.1001 与双 ABI Player 2.0.0-loopwall.1083。此前 52744484167 因主线程对话框等待及中文版本断言导致 7 项测试失败；修复测试后重新运行，没有跳过失败测试。

[launcher-build-2 配套下载页](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) 已公开为预发布，共 21 个资产，含 3 份 APK、`PAIRING.txt`、对应源码、SBOM 和许可。构建/发布均成功，661 项测试通过、0 失败、0 错误、0 跳过。三包均最低 API 25、target API 29，应用名为中文；独立使用官方 apksig 验证 APK v2 签名有效、无警告，三包证书 SHA-256 均为 `09f1d53c1b1dd7b7f150d6b34145d9e4fa69d124599d2c42d28b2fffab8ab278`。本次临时开发证书不提供跨次构建的升级连续性。

| 配套资产 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `LoopWall-Launcher-1.0.0-loopwall.1001-universal-debug.apk` | 135200 | `154b571c3caa9d105c4f3b0b04c2c5a93b19a1e84089d8acf940d6655fff0301` |
| `LoopWall-Player-2.0.0-loopwall.1083-arm64-v8a-debug.apk` | 7711002 | `397b0d8250e9aa7f8926c3a3574d821c121846ceba3905a4f27dfb1d31e6f7d0` |
| `LoopWall-Player-2.0.0-loopwall.1083-armeabi-v7a-debug.apk` | 6261616 | `74ce6ad4481867105ced187bfbeb2643841e7c73f62f92507293237272735ad2` |
| `LoopWall-Player-source-16c4ea7ce926c6de82d8b9ff5e062387e2a89dae.tar.gz` | 12891394 | `b906e6841beffa485e56bcd8ed2d2ca4bb0a633989eb1a9d9aec126dba3cf3c3` |

独立下载核对 Release/API/artifact、三包签名、ABI/API 与源码归档摘要全部一致，源码归档包含两模块及相应构建入口。管理器真实目录查询已识别该发布中的 3 份 APK，均可下载。证据保存在仓库外 `loopwall-android-validation/launcher-52747439403-validation/`，包含 API 元数据、签名/包信息、目录识别与汇总 JSON。静态签名和契约测试不替代设备授权、播放及硬件控制验收。

## Android 中文播放器 1082 历史预发布

[player-v2.0.0-loopwall.1082 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/player-v2.0.0-loopwall.1082) 已公开，标记为 prerelease。[标签构建 52724718708](https://github.com/sck03/LoopWall-Player/actions/runs/52724718708) 的双 ABI 与发布 job 全部成功，源码提交为 `bccc1a4877a2978720d434e51f49a635de305f9b`。

| 资产 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `LoopWall-Player-2.0.0-loopwall.1082-arm64-v8a-debug.apk` | 7707674 | `4cb959a30bc76a1a82aa9733f5138dfd85071a6be0a27774736dfc6f73ed6909` |
| `LoopWall-Player-2.0.0-loopwall.1082-armeabi-v7a-debug.apk` | 6258480 | `22da10275d2194e0e73524df0d320d113a02cf2c0d7504f5c25b6d1182b30d60` |
| `LoopWall-Player-source-bccc1a4877a2978720d434e51f49a635de305f9b.tar.gz` | 12640079 | `83b84835aa0abb694ddfef4df87729fb8da6d5a582066b611209fcf6421950ec` |

发布页同时提供每种 ABI 的使用说明、AGPL 文本、第三方许可归档与校验清单，共 12 个上传资产。APK 保留兼容包名 `com.sagiadinos.garlic.player`，`versionCode=20001082`、`versionName=v2.0.0-loopwall.1082`，应用名称为“LoopWall 播放器”。本次是 debug 签名；不能直接覆盖官方不同签名的安装，CI 临时密钥也不保证跨构建覆盖升级。现有 RK3288 / Android 7.1.2 设备使用 ARMv7 包。

## Windows 管理器 0.1.4 历史发布

[manager-v0.1.4 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.4) 已公开，为非预发布版本，含 Full/Lite ZIP 与各自摘要文件共 4 个资产。对应源码 `83053febadaf525914b26a59286960ed45323bd2`，[标签构建 52749634139](https://github.com/sck03/LoopWall-Player/actions/runs/52749634139) 的 build/publish 均成功。

| 资产 | ZIP 字节数 | SHA-256 |
| --- | ---: | --- |
| `Garlic-Manager-Windows-x64-Lite.zip` | 10493634 | `5f5e8da8144a49e6f49e167ef8cc2b1d51362fdc32f35ac89e8be405e9c9c980` |
| `Garlic-Manager-Windows-x64.zip` | 464582909 | `07ec52847053dc7b339d69de32c477f22ceecb5464c96d71a2cf61527da1ae20` |

CI 中 6 项许可证回归、23 项前端测试、68 项 Rust 测试通过，0 失败，1 项需要明确真实 ADB 设备的测试默认忽略。Rust 测试编译与运行共 138.2 秒，测试执行 4.09 秒，release 构建 263.8 秒；核心构建/测试/打包 484 秒，build job 584 秒、publish 24 秒。源码及两种便携副本的 579 依赖、894 份许可文本均通过实际字节校验，目录与 ZIP 检查均无错误。Full 共 1,234 文件、1,233 清单项、解压静态体积 1,009,203,623 字节；Full 结论来自本标签 CI 与发布元数据，本地未另下载。

发布后独立下载 Lite ZIP 与 sidecar，确认 Release/tag/run/source、4 个资产及 GitHub digest 一致，976 个文件中的 975 项包内摘要全部通过，解压静态体积 24,939,485 字节；894 份许可文本摘要全部一致、错误为 0。Lite EXE 为 x64 PE32+、文件与产品版本均为 0.1.4.0；两包 EXE 与源构建摘要一致：`3c618088fd573c22157b0fd169e6c18704f55e0ba4d7b55dd515552f1172cb81`。独立重算 5 个原生二进制的 68 项普通导入，与包内检查记录一致，另覆盖 WebView2Loader 的 2 项系统延迟导入；非系统 DLL 均齐全且与对应进程架构匹配。管理器与 Loader 为 x64，独立 ADB 及其两 DLL 为 x86，后者逐字节符合 Google Platform Tools 37.0.3 原包，管理器没有同进程加载 ADB DLL。

Lite 约 10.01 MiB，使用目标电脑已有的 WebView2；Full 约 443.06 MiB，保留完整 Fixed Runtime。两者均应解压完整目录运行，首次启动在 EXE 旁创建 `data/`，ZIP 不含个人数据。Windows EXE 没有 Authenticode 签名。独立静态报告及成品保存在仓库外 `LoopWall-release/Windows/0.1.4-ci-52749634139/`；没有运行下载包界面、执行 ADB 或连接现场，不将历史原生界面验收记作本标签复验。

## Windows 管理器 0.1.3 历史发布

[manager-v0.1.3 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.3) 已公开，为非预发布版本，共 4 个资产（两个 ZIP 及各自 SHA-256 文件）。对应源码为 `ed8bbc5bf78c9d2f8deee20670260282d1871ff1`，[标签构建 52737427537](https://github.com/sck03/LoopWall-Player/actions/runs/52737427537) 的 build/publish 全部成功。

| 资产 | ZIP 字节数 | SHA-256 |
| --- | ---: | --- |
| `Garlic-Manager-Windows-x64-Lite.zip` | 10369113 | `600bf328bd6e70399ac9c7e8547f6cbbea856e93493ade586d70444011f3adbb` |
| `Garlic-Manager-Windows-x64.zip` | 464458408 | `3eb0475e60ac5d3ade8b2929953bbdad6fe12c8ddc9ff8ffcdf09e6202d3b8a1` |

CI 中 6 项许可证回归测试、17 项前端测试通过；Rust 41 项通过、0 失败、1 项真实 ADB 测试默认忽略。Cargo 测试耗时 136.4 秒，生产构建 248.8 秒。源码及 Full/Lite 打包副本均确认 578 依赖、892 份许可文件的原始字节摘要全部一致；两种目录及 ZIP 校验均为 `Errors=0`。两包内 EXE 均与本次构建源 EXE 摘要一致：`d1e0445d1f593fb1b8ad8412aedef4c33c6b537ff7aefa9c81fc94f7651ac15c`。

发布后独立下载 Lite ZIP 与 sidecar，重新核对官方 API 的 Release/tag/run/source 和资产 digest：ZIP 摘要、974 个文件中的 973 项包内摘要全部通过；408 Cargo + 170 npm 依赖的 892 份许可文本全部一致，缺失/摘要错误均为 0。静态确认 EXE 为 x64 PE32+、文件/产品版本均为 0.1.3，WebView2 Loader 存在、3 个非系统原生导入目标齐全，包内没有个人 `data/` 或 Fixed Runtime。API 元数据、187,754 字节官方 CI 日志及 JSON/摘要报告已保存至仓库外 `LoopWall-release/Windows/0.1.3-ci-52737427537/`。独立核验没有下载 Full 或运行 EXE；Full 的结论来自对应 CI，历史原生界面记录不冒充本标签复验。

Lite 约 9.89 MiB，需要目标电脑已有 Microsoft WebView2；Full 约 442.94 MiB，随附完整 Fixed Runtime。两种包都应解压完整目录运行，不打包个人数据；Windows EXE 未作 Authenticode 签名。

本版修复 7 份许可文本的 Git 字节与原始清单不一致：早期入库转换了 CRLF，后续 `-text` 属性只保护新内容，原有 Git blob 仍是 LF。现已把原始 CRLF 字节重新纳入版本控制，7 项 staged blob 均与原清单摘要一致，没有修改许可证文字或通过重算摘要掩盖差异。新增校验在源码和实际便携包两层核对完整清单；6 项 Node 回归测试覆盖内容/换行变化、路径越界、空许可与错误 JSON，以及全包摘要正确而内部许可清单过期的场景。本地 578 依赖、892 许可文件全部验证。

## Windows 管理器 0.1.2 历史发布

[manager-v0.1.2 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.2) 已公开，为非预发布版本，共 4 个资产（两个 ZIP 及各自 SHA-256 文件）。标签对应源码 `aeeb601d6d952d9a361bf851b9eed6e30dfb00ef`，[标签构建 52733962501](https://github.com/sck03/LoopWall-Player/actions/runs/52733962501) 的 build/publish 全部成功。

| 资产 | ZIP 字节数 | SHA-256 |
| --- | ---: | --- |
| `Garlic-Manager-Windows-x64-Lite.zip` | 10369091 | `1ca8db2cc764b547d96433bfe2040794ea36d0bcabe0327452008fdea070613f` |
| `Garlic-Manager-Windows-x64.zip` | 464458388 | `6ea531c616a895c21e7abdca74bdcdbcd14a2114ffb755703a0cdb0f082c3bf1` |

前端 4 个测试文件、17 项测试通过；Rust 41 项通过、0 失败、1 项真实 ADB 测试默认忽略。Cargo 测试耗时 138.9 秒，生产构建 268.5 秒。Full/Lite 的目录与 ZIP 校验均为 `Errors=0`，两包内 EXE 均与本次构建源 EXE 摘要一致：`5635a4ac14a95b82f2e1496bc4a572425de8d052aedf202253b25b4806ddd133`。

Lite 静态目录为 974 个文件、24,660,585 字节，ZIP 约 9.89 MiB，需要目标电脑已有 Microsoft WebView2；Full 为 1,232 个文件、1,008,924,723 字节，ZIP 约 442.94 MiB，随附完整 Fixed Runtime。两者都不打包个人 `data/`；Windows EXE 未作 Authenticode 签名。本次 CI 与静态包检查不替代新包的逐项原生界面复验。

独立下载 Lite 复核确认 ZIP、sidecar、973 项包内摘要、EXE x64/0.1.2 及原生依赖解析均符合；但额外深查发现许可证清单 892 项中有 7 项换行造成的旧摘要不一致，其他内容差异为 0。完整文本未缺失，归档没有把这项检查标为无缺陷；0.1.3 增加专项守卫并恢复原字节。0.1.2 公开资产不覆盖，保留用于追溯。

0.1.2 的界面版本直接读取 `package.json`；构建入口核对 npm、Cargo、Tauri 及锁文件版本，标签发布额外校验标签一致性。测试使用无调试信息、无 LTO 的 test profile；生产 release 的 LTO、strip 与 abort 保持启用。test/release 各有必要的中间产物，均不进入成品包。每条主要构建命令打印耗时。

此前 `manager-v0.1.1` 的 [构建 52725240795](https://github.com/sck03/LoopWall-Player/actions/runs/52725240795) 在构建步骤耗时异常后取消，没有发布成品。官方 job 日志存储返回 BlobNotFound，run 日志归档为空，无法据此认定具体耗时阶段；标签保留作源码追溯，下载入口使用新版本。更早成功的手动 CI 仅证明其对应提交，不能替代最终发布标签的验证。

## 早期构建验证

- [Android 双 ABI 完整构建 52722984536](https://github.com/sck03/LoopWall-Player/actions/runs/52722984536)：ARM64 `arm64-v8a`、ARMv7 `armeabi-v7a` 均成功，包含 APK 签名、ABI 和原生库检查。
- [Windows Full/Lite 完整构建 52722987429](https://github.com/sck03/LoopWall-Player/actions/runs/52722987429)：前端 17 项通过；Rust 41 项通过、0 失败、1 项真实 ADB 测试默认忽略；两种便携包和 ZIP 校验均无错误。
- [上游同步 52723238263](https://github.com/sck03/LoopWall-Player/actions/runs/52723238263)：识别已记录的上游 `755856e2a203fecab9d7a3f4f25f019facd63c98`，无新提交、PR 或分支。另有 subtree 同步夹具覆盖全新 CI clone、PR squash 后恢复与原浅仓库。

管理器组件拆分后，本地 17 项前端测试、生产构建及全前端未使用代码检查通过。JNI 设置验证另有 40 项独立用例通过；SDL 中文显示逻辑 16 用例、103 断言通过，202 个中文字形离屏渲染无缺失。这些检查分别证明其覆盖的行为，不替代完整设备播放验收。

## 历史桌面验证与范围

此前独立管理器 v0.1.1 的 Full/Lite 原生界面检查各 12 项通过，覆盖横竖屏、编辑、媒体预览、保存重开、SMIL 原文保留与导出；便携移动和关闭保护另有记录。历史包大小、EXE 与 ZIP 摘要见 [本地交付记录](WINDOWS-MANAGER-0.1.1.md)，详细范围见 [管理器验证](../windows-manager/docs/VALIDATION.md)。这些记录不应标成新标签包的逐项原生复验。额外的普通无调试启动加标题栏 X 复验因自动化宿主断联被阻塞，未记为通过。

历史 CI 的构建与静态验证不包含后续设备迁移。Android 系统 WebView 与硬件解码能力依赖目标固件。SDL 已有界面中文化，未在本轮交付完整桌面播放器。完整网页须启用 CEF，视频须实际找到 libmpv。

## 2026-12-30 维护与清理记录

本地与远端长期开发分支只保留 `main`，发布标签保留用于源码追溯。上游同步可创建临时 PR 分支，合并后自动删除，不自动合并、发布或部署。

历史各次清理后可能重新生成构建缓存。最新一轮按相同范围重新计量，详见[清理记录](CLEANUP.md)。开发依赖和构建缓存可由锁文件重建。

当时的只读审查核对了组件边界、15px 表单、画布缩放与便携存储。有关旧 Qt 源码和测试夹具的记录仅适用于当时的提交。
