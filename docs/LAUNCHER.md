# LoopWall Launcher

LoopWall Launcher 是独立 Android 原生应用，源码位于 [`launcher/`](../launcher/)，基于官方 Garlic Launcher 维护。它与播放器、Windows 管理器分别构建，不把设备管理逻辑放进 SMIL 核心。修改日期为 2026-12-30，原作者版权、AGPLv3 和对应源码入口保留；见 [修改说明](../launcher/LOOPWALL.md)。

当前配套预发布为 [launcher-build-2](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2)：Launcher `1.0.0-loopwall.1001` 通用 APK 与 Player `2.0.0-loopwall.1083` 双 ABI，三包同一次临时开发证书，配对证据为同页 `PAIRING.txt`。661 项测试通过，APK 签名与对应源码均已独立静态核验；未在现场安装或完成硬件守护验收。

## 模块职责与界面

| 模块 | 职责 |
| --- | --- |
| Windows 管理器 | SMIL 编排、素材、排期、设备目录、投放，以及 APK 下载更新和可选 Device Owner 配置 |
| Android 播放器 | SMIL 时序、缓存、图片、视频与网页 |
| Android Launcher | HOME/Kiosk、开机拉起、倒计时、维护模式、异常恢复及权限允许的设备控制与升级 |

Launcher 沿用 Java 17 原生 Android 界面，避免引入第二个网页引擎。默认显示中文和 LoopWall 品牌；主屏与配置页使用可滚动布局、系统字体和适合触摸的控件，支持横竖屏，不强行修改系统旋转。中文显示资源与协议值分开维护。布局、通用样式、对话框、配置存储、设备控制、安装和守护分属现有模块，界面不复制 SMIL 或播放实现。

首次运行不会自动尝试 root/Device Owner 配置，也不会从 Garlic 网站下载不同签名的播放器；缺少播放器或设备管理条件时显示操作说明。Launcher 不自动删除播放器的共享目录或缓存。播放器保留无 Launcher 时独立播放的能力。

## 配套签名与接口

为保留现有协议，Launcher 的应用 ID 仍为 `com.sagiadinos.garlic.launcher`，播放器仍为 `com.sagiadinos.garlic.player`。名称改为 LoopWall 不会获得官方签名；不同签名的本项目 APK 不能直接覆盖官方安装。不要在正在播放的设备上直接卸载旧应用。

完整互通需要两个 APK 使用同一证书。生产构建使用长期受控的 `ANDROID_KEYSTORE_PATH`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`；CI 从 secrets 注入，不入库。配套开发构建在同一 job 内为两个产品生成一次临时证书，构建后比较证书摘要，不上传私钥。不同 CI 运行的临时证书不形成稳定升级链；此前 1082 debug 播放器也不能当作任意新 Launcher 的配套版本。

| 接口 | 约定 |
| --- | --- |
| Provider authority | `com.sagiadinos.garlic.launcher.SettingsProvider` |
| 配置读写 | 既有查询路径；`call("apply_config", xml, null)` |
| 设备命令 | `call("command", command, extras)`；命令为 `reboot`、`screen_off`、`screen_on`、`deep_standby` |
| 正常退出 | `call("player_lifecycle", "closed", null)`；签名检查后转为限定包名的内部通知 |
| 结果 | Bundle 的 `result` 为 `accepted` 或 `rejected`；不支持、签名拒绝与通信异常须记录 |
| 兼容广播 | 命令/安装接收器要求 `com.sagiadinos.garlic.launcher.permission.CONTROL` 签名权限；APK 仍须通过证书校验 |

Provider 继续使用 Binder UID 和 Android `checkSignatures` 验证调用方。播放器把配置、命令与生命周期写入排入后台队列，失败可观察，不回退到无认证的命令广播。内部动态接收器在旧系统要求签名权限，在 API 33+ 另设 `RECEIVER_NOT_EXPORTED`。接口与方法名属于协议，不作中文翻译。

`accepted` 表示识别并交给设备控制逻辑，不代表硬件已经完成重启或待机；系统权限异常、固件不支持以及 debug 构建主动跳过真实重启需要分别判断。旧官方命令广播计划在未来 Launcher 2.0 移除，本项目已迁移至 Provider，后续仍须检查上游接口变化。

## Android 与现场边界

源码基线是官方 [`5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c`](https://github.com/garlic-signage/garlic-launcher/commit/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c)，上游版本为 `1.0.0-dev`；Player 2.x 当前对接 Launcher 1.x，两者主版本无需一致。本项目 Launcher 使用 `1.0.0-loopwall.<构建号>`，独立于播放器和管理器版本。

编译 SDK 为 36，最低 API 25 / Android 7.1.1，target SDK 29 与当前播放器兼容基线一致。Device Owner、默认 HOME、锁定任务、静默安装、重启和开关屏分别受系统版本、受管设备配置与厂商固件限制。安装 APK 本身不会授予这些能力，也不能保证深度待机和断电恢复在全部固件可用。

管理器“应用维护”支持安装后尝试或独立尝试 Device Owner，先读取现有所有者，不覆盖其他所有者。也可在已规划的测试设备上手工配置，例如确认满足 Android 前提后执行：

```sh
adb shell dpm set-device-owner --user 0 com.sagiadinos.garlic.launcher/.receiver.AdminReceiver
```

管理器会将安装与授权结果分开显示，详见 [应用维护](APP-MAINTENANCE.md)。设备若已有账号、管理应用或其他所有者，命令可能被系统拒绝；程序不会自动删除账号、root 或恢复出厂。Launcher 自身首次启动和构建脚本均不执行设备配置。现有 RK3288 的 `local.bridge.boot` 与播放入口不由本轮代码变更替换。

## 独立构建与维护

构建和发布入口见 [构建说明](BUILD-RELEASE.md)，实际 CI、APK 摘要和验证边界见 [发布验证](VALIDATION.md)。Launcher 是不含本地媒体解码库的 Java 应用，可生成通用 APK；播放器仍按 ARMv7/ARM64 分包。构建产物不含 Android SDK、Gradle 缓存、测试日志或私钥。

Launcher 与播放器各有上游状态文件、同步 PR 和构建工作流。仅合并播放器上游不会更新 Launcher；升级其中一个时要重新验证 Provider 契约和签名配对。具体规则见 [上游同步](UPSTREAM-SYNC.md)。不把依赖、构建缓存、测试浏览器数据库或个人数据提交到 Git。
