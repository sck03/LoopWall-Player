# Android Launcher 与播放器边界

核查日期：2026-12-30。建议把未来的 **LoopWall Launcher** 作为独立 Android 应用维护，优先基于官方 Garlic Launcher 修改；不把启动器并入播放器，也不从零重复实现已有的设备管理逻辑。本页是后续模块设计，当前仓库尚未引入 Launcher 源码、构建工作流或安装包。

## 官方版本与兼容条件

官方 [garlic-launcher](https://github.com/garlic-signage/garlic-launcher) 当前核查提交为 [`5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c`](https://github.com/garlic-signage/garlic-launcher/commit/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c)，版本字段为 `1.0.0-dev`；Player 2.x 的 Android 前端对接 Launcher 1.x，不要求两者主版本相同。官方 Launcher 采用 AGPLv3，修改及分发须保留版权、许可、修改说明和对应源码。

Player 当前通过 `LauncherInterface`、`GarlicLauncher` 等平台适配与启动器通信，识别官方包名 `com.sagiadinos.garlic.launcher`。保留这些接口只表示代码协议继续兼容，不保证与任意签名的 Launcher 完整互通：官方 `SettingsProvider` 对查询和调用检查 Binder UID 的签名，安装接收器及 `SignatureVerifier` 也要求待安装 APK 与 Launcher 证书一致。我们的当前 CI debug 播放器不能据此宣称支持官方 Launcher 的完整配置同步或自动升级。

未来 LoopWall Launcher 和播放器应使用同一份长期受控的 Android 发布证书，并分别记录包名、版本及接口版本；密钥通过 CI secrets 注入，不入库。若改为 LoopWall 包名，必须同时调整播放器的 Launcher 发现、Provider authority、指定包名的广播/Intent 目标、Manifest queries，以及 Launcher 内部播放器标识、Device Owner 锁定任务名单、默认 HOME 和管理组件的适用配置。不能仅替换名称或取消签名检查来获得互通。现有临时 debug 包不作为长期升级链的起点。

官方旧 `CommandReceiver` 明确说明无调用方检查，并计划在 Launcher 2.0 移除；当前播放器仍使用该旧命令广播。因此不能保证未来 Launcher 2.0 无修改兼容。维护配套版本时，应在两端适配到带签名校验的 `SettingsProvider.call("command")`，同时验证授权及拒绝行为。证据见固定提交的 [SettingsProvider](https://github.com/garlic-signage/garlic-launcher/blob/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c/src/main/java/com/sagiadinos/garlic/launcher/SettingsProvider.java)、[CommandReceiver](https://github.com/garlic-signage/garlic-launcher/blob/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c/src/main/java/com/sagiadinos/garlic/launcher/receiver/CommandReceiver.java)、[SignatureVerifier](https://github.com/garlic-signage/garlic-launcher/blob/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c/src/main/java/com/sagiadinos/garlic/launcher/helper/SignatureVerifier.java) 与 [DeviceOwner](https://github.com/garlic-signage/garlic-launcher/blob/5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c/src/main/java/com/sagiadinos/garlic/launcher/helper/DeviceOwner.java)。

## 模块职责

| 模块 | 职责 | 技术与发布 |
| --- | --- | --- |
| Windows 管理器 | SMIL 可视化编排、素材、排期、目录管理及投放 | 现有 Rust/Tauri；独立 Windows ZIP |
| Android 播放器 | SMIL 解析与时序、资源缓存、图片/视频/网页、播放界面 | 现有 C++23 + Java；独立 APK |
| Android Launcher（规划） | HOME/Kiosk、开机拉起、退出及异常恢复策略、受权限约束的设备控制与升级 | 优先沿用官方 Android 原生工程；独立 APK、构建脚本及工作流 |

未来源码放在与 `player/` 并列的 `launcher/`，单独记录上游 URL、固定提交、修改说明和同步状态，不放入播放器的上游子树。通过明确的 Intent、Provider 与权限契约通信；不共享播放器内部类或数据库，不复制 SMIL 引擎。播放器应保留无 Launcher 时的独立播放能力，Launcher 也能独立升级和恢复。新增测试应覆盖配对签名、拒绝不匹配证书、正常退出不反复拉起、异常恢复，以及横竖屏下的设置界面。

Device Owner、默认 HOME、锁定任务、静默安装、重启和开关屏分别受 Android 版本、设备配置与厂商固件限制。安装 APK 本身不会自动获得这些能力；不能承诺普通应用在全部设备上实现系统级控制。现有 RK3288 使用 `local.bridge.boot`，本轮不替换、不配置 Device Owner、不恢复出厂设置。

## 上游更新

当前每日同步只覆盖 `player/`，见 [上游同步](UPSTREAM-SYNC.md)。未来引入 Launcher 后，应为它增加独立的上游记录、同步 PR、构建与配对兼容验证，不能把播放器更新成功等同于 Launcher 也已更新。两个 Android APK 分开发布，长期证书和接口兼容需要共同维护。
