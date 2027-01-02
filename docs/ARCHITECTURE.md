# 架构与维护约定

`windows-manager/` 是独立 Rust/Tauri 应用。`player/` 由 C++ 播放核心、Android Kotlin 前端及独立桌面前端组成。`launcher/` 以 Kotlin 实现 Android HOME 和守护。三者分别构建、测试和升级，通过 SMIL、TLS、ADB 或同签名 Provider 互通。

Launcher 是独立 Android APK，负责设备运行管理。包名、同签名通信及已有配置继续兼容，源码、界面、测试与构建由 LoopWall 维护。上游检查只处理 Player 的 C++ 核心源码。见 [Launcher 说明](LAUNCHER.md) 和 [同步边界](UPSTREAM-SYNC.md)。

## Android 兼容性与语言统计

Player 和 Launcher 统一使用 `compileSdk 36` 编译。`minSdk 25` 保留 Android 7.1 设备的安装能力，`targetSdk 29` 保持已验证的系统行为。调用 API 25 之后引入的接口时要检查系统版本并提供兼容路径。提高目标版本前，分别复验存储访问、后台启动、默认桌面与应用间通信。

两个应用的界面、业务和播放器的 JVM 侧 JNI 声明均位于各自模块的 `src/main/kotlin/`。播放器保留原类路径中的 `.java` 包名片段，以兼容 JNI 查找、已有组件名和外部调用。仓库里的 `.java` 文件用于回归测试和测试辅助程序。GitHub 按默认分支可识别源码的字节数统计语言，测试源码也会计入，百分比不能用于判断 APK 组成。核查迁移范围时应分别检查正式源码集、测试源码集和生成的安装包。

## 模块职责

| 位置 | 职责 | 边界 |
| --- | --- | --- |
| `windows-manager/src/App.tsx` | 顶层导航、工作区装配、关闭及许可提示 | 页面功能下沉至 `features/`，不在入口实现投放和文件命令 |
| `src/features/editor/` | 工程会话、保存与编译、历史、画布和列表 | 历史共享未改动对象，限制步数与 XML 占用。异步结果关联工程修订号，拖动按显示帧合并，松手只提交一次 |
| `src/features/assets/`、`schedule/`、`deployment/` | 素材导入与重新关联、排期检查、原文与发布回执 | 编排警告在提交前确认，原文模式保留未经识别的信息 |
| `src/features/devices/`、`files/`、`maintenance/` | 设备会话、目录、备份、应用和桌面维护 | 目标改变后隔离旧结果。TLS 管理地址与 ADB 目标分开核对 |
| `src/features/tasks/` | 串行调度、进度、日志、重试和取消 | 只有后端支持的调用显示取消，自动重试入口限只读操作 |
| `src/components/ui.tsx`、`Modal.tsx`、`FormDialog.tsx`、`VirtualList.tsx` | 基础控件、对话框和定高长列表 | 管理焦点、键盘和滚动，避免一次挂载全部行 |
| `src/components/PreviewMedia.tsx`、`ScheduleFields.tsx`、`timing.ts` | 素材预览、分区轮播模拟、排期表单及时间换算 | 预览通过 `api.ts` 获取受限资源地址，编辑表单通过回调提交变更 |
| `src/project.ts`、`canvas.ts`、`closeGuard.ts`、`runtimeConsent.ts` | 工程变换、画布几何、关闭保护、许可状态 | 纯逻辑可独立测试；设计像素与屏幕缩放明确换算 |
| `src/api.ts`、`types.ts` | IPC 适配与前端类型 | 业务错误向用户中文呈现；浏览器演示不得伪造设备成功 |
| `src/components/AppMaintenance.tsx`、`src/appMaintenance.ts` | 应用维护页、版本排序、兼容性规则和确认提示 | 普通 HOME、申请授权与撤销测试管理分开确认，默认不申请 |
| `src-tauri/src/model.rs`、`smil.rs`、`smil/generated.rs` | 工程模型、校验、SMIL 编译、从可识别的播放结构恢复可编辑工程 | 不在播放文件中嵌入本机工程。重编译不匹配时保留原文 |
| `project_io.rs` | 工程读写、重复原文与相对路径 | 读写共用体积限制，改写后的 XML 与原始导入分别保留 |
| `device.rs`、`device/{adb,task,files,backups}.rs` | 根目录边界、ADB 进程、任务互斥、文件与保留策略 | 清理前重新列举和校验，操作期间的取消不打断提交和恢复 |
| `device/{transfer,deploy}.rs` | 本机清单、设备校验、增量暂存与入口回执 | 内容和空间检查通过后先提交素材、最后提交 SMIL，应用入口单独反馈 |
| `app_catalog.rs` | 固定 GitHub 仓库发布查询、受限下载与摘要验证 | 不接受前端 URL；下载只写便携 `data/downloads` |
| `app_maintenance.rs`、`app_maintenance/manifest.rs` | APK 检查、文本/二进制清单、保留数据更新、管理状态与申请 | 固定包名和组件，复用 ADB 任务锁，回读版本号和测试标记 |
| `app_maintenance/launcher_policy.rs` | 用户 0 的普通 HOME 读取及切换、撤销本应用测试所有者 | 先核对现有管理关系，操作后回读实际 HOME 或设备策略 |
| `local.rs`、`preview.rs`、`storage.rs` | 素材/ZIP、受限预览服务、便携目录 | 不将预览网页升级为本地文件/设备的任意访问入口 |
| `lib.rs`、`main.rs` | Tauri 命令与启动装配 | 阻塞任务移出 UI 线程，保持 IPC 接口稳定 |
| `player/src/core/` | SMIL、下载缓存、配置、运行时与协议 | 核心不依赖 Android 或 SDL 界面；技术协议值不做显示层翻译 |
| `player/src/player-ui/android/` | Android Kotlin/JNI、系统媒体与 WebView | 中文资源放 `res/values/strings.xml`；保留 Launcher/JNI 身份 |
| Android `PlaybackPass.kt`、`ImageRequest.kt`、`Media.kt`、`Stage.kt` | 复播轮次、后台采样解码、媒体释放及布局 | 解码按目标尺寸和内存限额采样，换片后丢弃过期回调 |
| Android `IndexRequests.kt`、`GarlicActivity.kt` | 冷启动入口排队和核心设置回读 | 同一活动只保留最后一次待处理请求，区分配置确认和首帧 |
| `player/src/player-ui/sdl/` | SDL 桌面界面、mpv 视频、CEF 网页 | 中文字体需覆盖实际字形；缺视频/网页依赖的降级包不可作为全功能包 |
| `launcher/src/main/res/`、Activity 与 dialogs | 中文原生 HOME 与配置界面 | 共享样式、滚动表单、横竖屏；显示文字不改协议 |
| `launcher/.../SettingsProvider.kt`、receiver、helper | 同签名配置与命令、内部通知、设备控制 | 先验证调用身份；内部广播不对普通第三方开放；不自动清理 Player 缓存 |
| Launcher `TransferJobService.kt`、`UsbProgramStore.kt`、`InstallResultReceiver.kt` | 挂载导入、配置与安装任务、安装回执 | 广播只入队，后台串行处理。USB 内容先校验再切换，保留上一代 |
| Player `LauncherProviderClient.kt`、`LauncherSettings.kt` | 同签名配置、命令与退出通知 | 写入成功后才更新缓存，失败可观察，不回退到未认证的广播 |
| `src/components/ProgramLibrary.tsx`、`components/programs/` | 页面装配、会话、连接、授权状态与节目列表 | 统一经 `api.ts` 发送类型化请求，筛选、保护条件、设备时钟和文件投送模型集中在 `programs.ts` |
| `components/programs/PlayerPreview.tsx`、`usePlayerPreview.ts`、`playerPreview.ts` | 播放器画面、采集会话与纯状态判定 | 单项请求串行刷新；用接收时间判定新鲜度；变更设备或节目时丢弃旧画面，隐藏页面停止自动采集 |
| `src-tauri/src/programs/mod.rs`、`package.rs` | 分派允许的操作、打包和下载校验 | UI 不能提交任意网络请求，下载与节目目录按清单校验 |
| `programs/preview.rs` | 有界预览响应解析、图像与状态校验 | 复用固定证书和现有授权；不接收路径或 URL；独立预览锁，不占用文件投送任务与进度 |
| `programs/enrollment.rs`、`transport.rs`、`vault.rs` | 已授权 ADB 开通与指纹复核、TLS 传输、Windows DPAPI | 普通 LAN 连接不得更新固定指纹，临时密码登录保留主管理记录 |
| Android `ManagementController.kt`、`ManagementDialog.kt` | 端口生命周期、设备身份和 UI 线程交接 | 显示文字放在资源中，关闭端口不停止本地切回计划 |
| `ManagementServer.kt`、`ManagerAccess.kt`、`ManagementProvisioning.kt` | TLS 操作、角色校验、已授权 shell 开通 | 主管理授权与操作员密码分开。证书复核只能读取公开指纹 |
| `ProgramLibrary.kt`、`ProgramFiles.kt` | 独立节目目录、清单、定时和文件操作 | 保护当前入口和返回目标，旧共享目录只能隐藏及恢复，不能连带清理素材 |
| Android `PlaybackPreview.kt`、`PlayerPreviewSource.kt`、`PlaybackCompositor.kt` | 采集限速、UI 线程交接、播放器与视频图层合成 | 只采集 Player 自身；权限通过后采集；缩小和编码有界，明确报告不可用状态与缺失图层 |
| 根 `scripts/`、`config/`、`.github/` | 构建入口、依赖基线、CI/发布/同步 | 仅同步播放器 C++ 源码，三个产品分别构建 |

管理器的 `src/` 和 `src-tauri/` 路径相对 `windows-manager/`。页面通过 props 和回调接入工作区，禁止反向导入 `App.tsx`。纯模型与校验可独立测试。按功能组织页面、状态逻辑和样式，共享控件留在 `components/`。阻塞操作放在 Rust 或 Android 后台，接口定义和副作用各自集中。

## 界面约定

管理器默认窗口为 1480×940，最小为 800×420 逻辑像素。Tauri 在启动时按显示器工作区限制窗口，避免任务栏遮挡操作。正文与表单基准 15px，使用系统中文字体；主编排区优先占据空间，属性栏独立滚动，窄窗口上下排布。支持自适应与 10%–200% 缩放、100% 双轴滚动、专注画布和 Escape 返回。默认竖屏 1080×1920，横屏 1920×1080 与自定义尺寸同等支持。拖动、数字属性和撤销/重做使用同一份工程状态，缩放不可改变输出布局。

错误提示说明操作、影响与可执行的修复方式；未知底层错误可附原始技术详情。删除、覆盖、播放入口切换保留明确反馈，长任务显示进度。素材预览不等于完整 SMIL 引擎，预览与真实投放状态要在界面上区分。不能仅靠颜色表示状态；按钮保持文字或可访问名称，键盘焦点可见。

设备节目库以列表为主，预览面板可收起。默认 5 秒刷新，可选 10 秒、30 秒或手动。失败或画面接收已满 15 秒需明确标注。整屏与应用采集分别说明来源和时间，视频状态只代表 Player 报告。编排模拟、入口确认与真实播放分开呈现。旧 Player 能力缺失时提示升级并保留节目管理。

Android 和 SDL 的中文化放在各自显示层；不翻译配置键、协议事件名、JNI 符号、包名、路径和第三方版权声明。用户网页与媒体内容不做翻译。新增语言时可扩展资源/显示适配，不修改核心协议。

Launcher 主界面和配置页使用原生系统中文字体、18sp 基本文字、48dp 以上触摸控件与可滚动布局，不锁定方向；密码、数值选择和许可说明分别封装。首次运行不执行 root、设备所有者配置、官方下载或跨包缓存删除。设备控制能力由 Android 权限及固件决定，界面应清楚显示前提与失败原因。

[应用维护](APP-MAINTENANCE.md) 的安装、普通桌面与管理关系各自回读结果。测试管理权限须先撤销再换普通版。新增 Tauri 命令时同时维护 `build.rs`、`lib.rs`、生成的命令权限和 `capabilities/main.json`，运行 Rust 权限测试与[管理器接口测试](../windows-manager/CONTRACT.md#扩展和复验)，核对界面调用、参数名、命令清单和授权范围。APK 临时副本和下载保存在便携数据目录，发布包排除个人数据。

## 扩展与兼容

新增节目库操作时同步 TypeScript `LibraryAction`、Rust `Action` 与测试。管理器本地操作如 `check` 不发往设备。跨端操作还需同步 Android 服务分派、权限与回环验证。Player 验证角色、目录和节目保护条件。每次投送独立入库，只有完整校验后才可见。Windows 按设备时间估算刷新时机，切回由 Player 在本机执行。详见[设备节目库](PROGRAM-LIBRARY.md)。

管理器对外名称和分发文件为 LoopWall Manager；`local.garlic.manager`、`GARLIC_MANAGER_DATA_DIR`、浏览器许可确认键、DPAPI 用途标识与 `.garlic.json` 扩展名保留兼容。更名不自动迁移其他便携目录的个人数据，迁移流程见[便携数据](../windows-manager/docs/PORTABLE-DATA.md)。

新增素材格式先扩展模型、校验与 SMIL 映射，再增加 UI 和目标播放器能力检查。新增设备传输可在后端引入适配接口，但没有第二种实现前不添加空抽象层。数据模型变更需明确版本与迁移；未知高级 SMIL 继续原文保留。管理器无需外部数据库，`data/`、用户工程与播放缓存都不能作为构建垃圾处理。

C++ 核心负责 SMIL 解析、时序、区域事件和资源调度。Android 音视频由系统 `MediaPlayer` 解码，网页由 `WebView` 显示。核心跟进不会自动更换设备编解码器。Launcher 负责开机、返回桌面和重试，Android 部署无需 Linux 的 `garlic-daemon`。详见 [C++ 同步边界](UPSTREAM-SYNC.md)。保留锁文件与准确源码版本。发布包排除开发缓存、截图、日志、私钥和现场配对数据。

清理规则见 [CLEANUP.md](CLEANUP.md)，构建见 [BUILD-RELEASE.md](BUILD-RELEASE.md)。
