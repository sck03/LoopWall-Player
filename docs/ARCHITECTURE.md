# 架构与维护约定

`windows-manager/` 是独立 Rust/Tauri 应用。`player/` 由 C++ 播放核心、Android Kotlin 前端及独立桌面前端组成。`launcher/` 以 Kotlin 实现 Android HOME 和守护。三者分别构建、测试和升级，通过 SMIL、TLS、ADB 或同签名 Provider 互通。

Android Launcher 已采用独立 APK，负责设备运行管理；保留官方子树与技术身份，中文显示层和构建维护位于各自模块。签名配对、通信与设备权限见 [Launcher 说明](LAUNCHER.md)。

## 模块职责

| 位置 | 职责 | 边界 |
| --- | --- | --- |
| `windows-manager/src/App.tsx` | 编辑器工作区及用户操作协调 | 通过 `api.ts` 调后端，避免在视图中执行文件或设备操作 |
| `src/components/ui.tsx`、`FormDialog.tsx` | 通用按钮、空态、表单控件与字段对话框 | 对话框字段与规格类型在组件模块定义；不依赖工作区状态 |
| `src/components/PreviewMedia.tsx`、`ScheduleFields.tsx` | 素材预览、分区轮播模拟与排期表单 | 预览通过 `api.ts` 获取受限资源地址；排期判定复用 `project.ts`，表单只传递值和回调 |
| `src/project.ts`、`canvas.ts`、`closeGuard.ts`、`runtimeConsent.ts` | 工程变换、画布几何、关闭保护、许可状态 | 纯逻辑可独立测试；设计像素与屏幕缩放明确换算 |
| `src/api.ts`、`types.ts` | IPC 适配与前端类型 | 业务错误向用户中文呈现；浏览器演示不得伪造设备成功 |
| `src/components/AppMaintenance.tsx`、`src/appMaintenance.ts` | 应用维护页、版本排序、兼容性规则和确认提示 | 普通 HOME、申请授权与撤销测试管理分开确认，默认不申请 |
| `src-tauri/src/model.rs`、`smil.rs`、`smil/generated.rs` | 工程模型、校验、SMIL 编译、从可识别的播放结构恢复可编辑工程 | 不在播放文件中嵌入本机工程。重编译不匹配时保留原文 |
| `device.rs` | ADB、路径约束、资源投放 | 先暂存和校验资源，最后提交入口；切换播放须显式操作 |
| `app_catalog.rs` | 固定 GitHub 仓库发布查询、受限下载与摘要验证 | 不接受前端 URL；下载只写便携 `data/downloads` |
| `app_maintenance.rs`、`app_maintenance/manifest.rs` | APK 检查、文本/二进制清单、保留数据更新、管理状态与申请 | 固定包名和组件，复用 ADB 任务锁，回读版本号和测试标记 |
| `app_maintenance/launcher_policy.rs` | 用户 0 的普通 HOME 读取及切换、撤销本应用测试所有者 | 先核对现有管理关系，操作后回读实际 HOME 或设备策略 |
| `local.rs`、`preview.rs`、`storage.rs` | 素材/ZIP、受限预览服务、便携目录 | 不将预览网页升级为本地文件/设备的任意访问入口 |
| `lib.rs`、`main.rs` | Tauri 命令与启动装配 | 阻塞任务移出 UI 线程，保持 IPC 接口稳定 |
| `player/src/core/` | SMIL、下载缓存、配置、运行时与协议 | 核心不依赖 Android 或 SDL 界面；技术协议值不做显示层翻译 |
| `player/src/player-ui/android/` | Android Kotlin/JNI、系统媒体与 WebView | 中文资源放 `res/values/strings.xml`；保留 Launcher/JNI 身份 |
| `player/src/player-ui/sdl/` | SDL 桌面界面、mpv 视频、CEF 网页 | 中文字体需覆盖实际字形；缺视频/网页依赖的降级包不可作为全功能包 |
| `launcher/src/main/res/`、Activity 与 dialogs | 中文原生 HOME 与配置界面 | 共享样式、滚动表单、横竖屏；显示文字不改协议 |
| `launcher/.../SettingsProvider.kt`、receiver、helper | 同签名配置与命令、内部通知、设备控制 | 先验证调用身份；内部广播不对普通第三方开放；不自动清理 Player 缓存 |
| `player/.../LauncherProviderClient.kt` | Android Launcher 写操作适配 | 注入 transport/queue/observer，命令与退出有序执行，失败可观察，无不安全广播回退 |
| `windows-manager/src-tauri/src/programs/`、`ProgramLibrary.tsx` | TLS 连接、设备授权、投放与回读 | 凭据由 Windows 当前用户 DPAPI 保护 |
| Android `ManagementServer.kt`、`ProgramLibrary.kt` | 专用管理端口、独立节目目录、定时切回 | 播放器保存返回计划，保护当前和待恢复节目 |
| 根 `scripts/`、`config/`、`.github/` | 构建入口、依赖基线、CI/发布/同步 | 仅同步播放器 C++ 源码，三个产品分别构建 |

表中管理器 `src/` 与 `src-tauri/` 相对 `windows-manager/`。`App.tsx` 保留工作区状态、工程编辑和用户操作协调，通用 UI、字段对话框、预览与排期表单已提取到 `src/components/`。组件通过 props 与回调交互，不能反向导入 `App.tsx`；纯工程、画布和许可逻辑保留在各自模块。后续新增大型面板应提取为组件与独立状态逻辑，不继续把业务或设备命令堆入视图。

## 界面约定

管理器正文与表单基准 15px，使用系统中文字体；主编排区优先占据空间，属性栏独立滚动，窄窗口上下排布。支持自适应与 10%–200% 缩放、100% 双轴滚动、专注画布和 Escape 返回。默认竖屏 1080×1920，横屏 1920×1080 与自定义尺寸同等支持。拖动、数字属性和撤销/重做使用同一份工程状态，缩放不可改变输出布局。

错误提示说明操作、影响与可执行的修复方式；未知底层错误可附原始技术详情。删除、覆盖、播放入口切换保留明确反馈，长任务显示进度。素材预览不等于完整 SMIL 引擎，预览与真实投放状态要在界面上区分。不能仅靠颜色表示状态；按钮保持文字或可访问名称，键盘焦点可见。

Android 和 SDL 的中文化放在各自显示层；不翻译配置键、协议事件名、JNI 符号、包名、路径和第三方版权声明。用户网页与媒体内容不做翻译。新增语言时可扩展资源/显示适配，不修改核心协议。

Launcher 主界面和配置页使用原生系统中文字体、18sp 基本文字、48dp 以上触摸控件与可滚动布局，不锁定方向；密码、数值选择和许可说明分别封装。首次运行不执行 root、设备所有者配置、官方下载或跨包缓存删除。设备控制能力由 Android 权限及固件决定，界面应清楚显示前提与失败原因。

[应用维护](APP-MAINTENANCE.md) 的安装、普通桌面与管理关系各自回读结果。测试管理权限须先撤销再换普通版。新增 Tauri 命令时同时维护 `build.rs`、`lib.rs`、生成的命令权限和 `capabilities/main.json`，运行 `tests/command_permissions.rs` 防止命令注册后界面无权调用。APK 临时副本和下载保存在便携数据目录，发布包排除个人数据。

## 扩展与兼容

新增素材格式先扩展模型、校验与 SMIL 映射，再增加 UI 和目标播放器能力检查。新增设备传输可在后端引入适配接口，但没有第二种实现前不添加空抽象层。数据模型变更需明确版本与迁移；未知高级 SMIL 继续原文保留。管理器无需外部数据库，`data/`、用户工程与播放缓存都不能作为构建垃圾处理。

C++ 核心负责 SMIL 解析、时序、区域事件和资源调度。Android 音视频由系统 `MediaPlayer` 解码，网页由 `WebView` 显示。核心跟进不会自动更换设备编解码器。Launcher 负责开机、返回桌面和重试，Android 部署无需 Linux 的 `garlic-daemon`。详见 [C++ 同步边界](UPSTREAM-SYNC.md)。保留锁文件与准确源码版本。发布包排除开发缓存、截图、日志、私钥和现场配对数据。

清理规则见 [CLEANUP.md](CLEANUP.md)，构建见 [BUILD-RELEASE.md](BUILD-RELEASE.md)。
