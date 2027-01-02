# LoopWall Launcher

LoopWall Launcher 是独立的 Android 原生应用，源码位于 [`launcher/`](../launcher/)，保留 Garlic Launcher 的来源与许可，后续由 LoopWall 独立开发。它与播放器、Windows 管理器分别构建，设备管理独立于 SMIL 核心。原作者版权、AGPLv3 和对应源码入口见 [修改说明](../launcher/LOOPWALL.md)。

Launcher 1004 和 Player 1084 起的 GitHub 正式构建与本次现场交付使用同一长期签名。日常开机播放推荐使用**普通版 + Android 默认桌面**，无需 Device Owner。请保留原厂桌面。[历史预发布](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) 的 1001 和 1083 使用另一张临时开发证书，不能用于现场升级。

## 模块职责与界面

| 模块 | 职责 |
| --- | --- |
| Windows 管理器 | SMIL 编排、素材、排期、设备目录、投放，以及 APK 下载更新和可选 Device Owner 配置 |
| Android 播放器 | SMIL 时序、缓存、图片、视频与网页 |
| Android Launcher | HOME/Kiosk、开机拉起、倒计时、维护模式、异常恢复及权限允许的设备控制与升级 |

Launcher 使用 Kotlin 和 Android 原生控件，JVM 字节码目标为 17。默认显示中文和 LoopWall 品牌；主屏与配置页使用可滚动布局、系统字体和适合触摸的控件，支持横竖屏，不强行修改系统旋转。中文显示资源与协议值分开维护。布局、通用样式、对话框、配置存储、设备控制、安装和守护分属现有模块，界面不复制 SMIL 或播放实现。

首次运行不会自动尝试 root/Device Owner 配置，也不会从 Garlic 网站下载不同签名的播放器；缺少播放器或设备管理条件时显示操作说明。Launcher 不自动删除播放器的共享目录或缓存。播放器保留无 Launcher 时独立播放的能力。

## 配套签名与接口

为保留现有协议，Launcher 的应用 ID 仍为 `com.sagiadinos.garlic.launcher`，播放器仍为 `com.sagiadinos.garlic.player`。名称改为 LoopWall 不会获得官方签名；不同签名的本项目 APK 不能直接覆盖官方安装。不要在正在播放的设备上直接卸载旧应用。

完整互通要求两个 APK 由同一证书签名。Launcher 配套和 Player 单独构建使用同一个 GitHub 环境 `android-release`，均在独立作业中按固定证书签名。请核对最终归档的 `PAIRING.txt`，详细步骤见 [构建与发布](BUILD-RELEASE.md)。本地开发包使用调试证书，不要覆盖现场应用。

| 接口 | 约定 |
| --- | --- |
| Provider authority | `com.sagiadinos.garlic.launcher.SettingsProvider` |
| 配置读写 | 既有查询路径；`call("apply_config", xml, null)` |
| 温度能力 | `thermal_capability` 当前返回 `none`，不向不支持的设备请求温度 |
| 设备命令 | `call("command", command, extras)`；命令为 `reboot`、`screen_off`、`screen_on`、`deep_standby` |
| 正常退出 | `call("player_lifecycle", "closed", null)`；签名检查后转为限定包名的内部通知 |
| 结果 | Bundle 的 `result` 为 `accepted` 或 `rejected`；不支持、签名拒绝与通信异常须记录 |
| 兼容广播 | 命令/安装接收器要求 `com.sagiadinos.garlic.launcher.permission.CONTROL` 签名权限；APK 仍须通过证书校验 |

Provider 继续使用 Binder UID 和 Android `checkSignatures` 验证调用方。播放器把配置、命令与生命周期写入排入后台队列，失败可观察，不回退到无认证的命令广播。内部动态接收器在旧系统要求签名权限，在 API 33+ 另设 `RECEIVER_NOT_EXPORTED`。接口与方法名属于协议，不作中文翻译。

`accepted` 表示控制逻辑受理。重启要求有效管理权限，Debug 跳过重启并如实报告。锁屏前核对管理员状态，失败释放唤醒锁。深度待机要求受支持的机型和有效唤醒秒数。未知命令、配置解析失败和权限不足返回 `rejected`。播放器仅缓存已确认配置，临时通信异常在同一队列内重试一次，过期写入会被淘汰。

## USB、配置与安装

- 挂载广播、配置文件广播和 APK 安装广播只提交任务。JobScheduler 承担生命周期，工作线程串行处理。系统中止后不自动重放安装，也不重新读取可能已更换的 U 盘。
- 挂载时按 `SMIL/`、`config.xml`、`garlic-player.apk` 的顺序选择。USB 节目需要可读的 `SMIL/index.smil` 及其相对依赖。复制前后核对 XML 和文件，先写同卷暂存目录，切换后保留上一代。复制或切换失败时尝试恢复，启动时检查未完成的交换。
- 配置 XML 完整解析后应用。远程 Provider 不采用 Wi-Fi 字段，USB 文件路径沿用本机配置流程。系统存储权限与固件策略仍可能限制读取。
- 安装使用显式、非导出的回执接收器，等待系统实际结果。需要用户确认时请在设备上处理。USB 分发前请核对签名与版本，测试时保留可回退节目。

## 普通桌面与受管模式

| 场景 | 行为 |
| --- | --- |
| 开机播放 | 先确认 Player 正常播放。在管理器点“设为普通默认桌面”，或在 Launcher 点“选择默认桌面”后选 LoopWall。 |
| 返回 Launcher | 按 HOME，或在同签名 Player 菜单点“退出播放器”。正常退出通知会取消本次自动拉起。倒计时只在前台运行，延时范围 5 至 300 秒。 |
| 暂停与恢复 | 倒计时期间点倒计时按钮暂停，维护完点“恢复播放”。暂停也会停止旧版 Android 的启动守护，本次暂停不改变下次开机设置。 |
| 临时进入原厂桌面 | 点“临时进入系统桌面”。有多个可用系统桌面时在屏幕上选择。默认 HOME 仍是 LoopWall，按 HOME 返回后点“恢复播放”。 |
| 长期恢复原厂桌面 | 点“选择默认桌面”，在 Android 系统设置中选择原厂桌面。用管理器“检测设备”核对 HOME。要重新开机播放，再把 LoopWall 设为默认。 |
| 播放异常 | 启动后 10 秒内快速返回 HOME 时，前两次重试分别额外等待 0.5 秒、1 秒，连续第三次暂停。旋转屏幕保留暂停和计数，手动重试或维护恢复时重置。 |
| 受管设备 | 普通版获得 Device Owner 后可设持久 HOME。设备所有者或锁定任务模式下不提供普通维护切换，应按管理策略操作。 |
| 测试包 | 新版 Debug 标有 `testOnly`，跳过持久 HOME 和锁定任务。仅在隔离测试设备上使用，测试后先撤销并回读权限。 |

管理器 0.1.6 起的“应用维护”页可通过已授权 ADB 请求同样的暂停、恢复和临时切换。Launcher 1004 起的 `.Maintenance` 入口要求 Android 的 `DUMP` 权限，普通 MAIN/HOME 入口不处理维护指令。打开默认桌面设置后，需在设备上完成选择。无可用系统桌面或固件不支持时请检查系统默认应用设置，不会自动启用、卸载其他桌面。

部分固件在卸载其他开机助手或更新应用后会重置默认桌面。重新检测 HOME，开机播放时应指向 `com.sagiadinos.garlic.launcher/.MainActivity`。若返回系统选择器，重新设定并核对。

## 其他 Android 设备的适配与验收

源码基线是官方 [`5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c`](https://github.com/garlic-signage/garlic-launcher/commit/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c)，上游版本为 `1.0.0-dev`；Player 2.x 当前对接 Launcher 1.x，两者主版本无需一致。本项目 Launcher 使用 `1.0.0-loopwall.<构建号>`，独立于播放器和管理器版本。

最低 Android 7.1.1（API 25），编译 SDK 36，target SDK 29。Launcher 采用 Kotlin，发布为通用 APK。Player 需要按 Android 实际可用 ABI 选 ARMv7 或 ARM64，另行确认系统 WebView、媒体解码和共享存储访问。Launcher 可在没有共享存储授权时显示主界面，Player 读取节目仍需相应权限。

- 系统应用入口和电视 Leanback 入口均可用，触屏与电视特性均为可选。不同遥控器、定制桌面和屏幕方向仍要逐机检查。
- Android 8 及以上依靠默认桌面回到前台，不启动旧后台 WatchDog。系统允许打开其他应用或厂商限制 HOME 时，不能保证强行抢回前台。
- Android 11 起需考虑包可见性及存储限制。声明了 Player 和 HOME 查询。API 33 起内部动态接收器限制外部访问。默认应用、静默安装、硬件开关屏和深度待机仍受系统与固件限制。
- 新机先试同证书配套安装，检查 Player 手动播放、默认 HOME、主动退出、异常返回和维护入口，再在维护时段重启验证。厂商禁止换 HOME 时需厂商设置支持。仅在明确规划的受管设备上申请 Device Owner，流程见 [应用维护](APP-MAINTENANCE.md)。

现场 RK3288 / Android 7.1.2 已同签名覆盖至普通版 Launcher 1009 和 Player 1089（ARMv7），保留默认 HOME，未设置 Device Owner。此前 1003 版本验证过移除旧开机助手、重设桌面、重启后恢复节目。API 26、28、30、33、35、36 有 Robolectric 测试，其他品牌硬件和固件行为未作同等实机验证。详见 [实机记录](../windows-manager/docs/DEVICE-VALIDATION.md)。

## 独立构建与维护

构建和发布入口见 [构建说明](BUILD-RELEASE.md)，实际 CI、APK 摘要和验证边界见 [发布验证](VALIDATION.md)。Launcher 是不含本地媒体解码库的 Kotlin 应用，可生成通用 APK；播放器仍按 ARMv7/ARM64 分包。构建产物不含 Android SDK、Gradle 缓存、测试日志或私钥。

Launcher 自主维护，当前源码仅保留 `GarlicLauncher` 变体和 LoopWall 图标。旧的下载器、静默下载权限和备用品牌资源已移除。Gradle 任务、产物目录和 SBOM 沿用原变体名。安装请求仍经签名保护的接收器处理。Android 端无需另装 Linux 的 `garlic-daemon`。更新配套应用时验证 Provider 契约、签名与守护行为。见 [C++ 核心同步](UPSTREAM-SYNC.md)。
