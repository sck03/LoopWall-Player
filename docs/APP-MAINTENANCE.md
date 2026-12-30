# 管理器应用维护

Windows 管理器从 0.1.4 起提供独立的“应用维护”页面，管理 Android Player 与 Launcher 的下载、安装和更新。它复用设备设置中的 ADB 路径和目标地址，与 SMIL 编排、素材投放相互独立。打开页面不会自动安装、切换 HOME 或修改当前播放入口。

## 操作流程

1. 在设备设置中填写并连接自己的设备，进入“应用维护”，检测 Android 版本、CPU ABI、已安装应用版本及 Device Owner。
2. 检查本项目 GitHub Releases；测试版本需要勾选“包含预发布”。按 Player / Launcher 和设备架构选择 APK，也可选择本地完整 APK。
3. 下载文件放在 EXE 旁的 `data/downloads/`，后端重新获取固定仓库的 Release/asset 元数据，并校验 GitHub API 的 SHA-256 与精确长度。没有有效摘要的资产只能查看，不能通过本页下载。下载失败的临时文件自动清理。
4. 检查 APK 包名、版本号、最低 Android API、native ABI、文件大小及摘要。目标包名固定为 `com.sagiadinos.garlic.player` 与 `com.sagiadinos.garlic.launcher`；拆分 APK 不支持单独安装。
5. 确认目标、应用和版本后安装。后端先建立不可变临时副本，复核界面确认的摘要，再执行 `adb install -r`。安装结束读取设备版本；不会卸载旧应用、清除应用数据或加参数绕过降级。

Android Package Manager 强制检查 APK 签名和更新签名一致性。管理器不捆绑 JDK、Android SDK 或 apksigner。签名冲突、降级、空间不足和架构不符会显示具体原因；下载校验成功不等于签名可以覆盖安装。

## Device Owner

Launcher 安装选项默认勾选“安装后尝试 Device Owner”，用户可取消。Player 安装不会触发该操作；已安装 Launcher 也可通过独立按钮尝试。

先只读检查当前所有者。Launcher 已是所有者时直接报告成功；存在其他所有者时保留现有管理关系。仅在确认没有所有者且 Launcher 已安装时，执行：

```sh
adb shell dpm set-device-owner --user 0 com.sagiadinos.garlic.launcher/.receiver.AdminReceiver
```

命令返回后重新读取状态。安装与 Device Owner 分开呈现：应用安装成功但授权失败，仍保留安装成功结果和系统原因。已有账号、设备配置状态、厂商固件和其他管理者都可能阻止授权；程序不执行 root、删除账号、移除其他管理员或恢复出厂。Device Owner 不等于所有硬件控制都可用，也不自动把 Launcher 设为默认 HOME。

## 签名配套与更新

Player 与 Launcher 完整互通需要同一证书。优先选择同一次 Launcher 配套构建的 APK；不同 CI 运行的临时开发密钥不能形成持续覆盖升级链，官方 APK 也不能被本项目不同签名直接覆盖。长期升级应先配置受控的持续签名 secrets，见 [构建与发布](BUILD-RELEASE.md)。管理器不会为解决签名不一致自动卸载现有播放器。

当前可勾选“包含预发布”，选择 [launcher-build-2](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) 中的 Launcher 1001 与 Player 1083 配套包；现有 RK3288 的 Player 选择 `armeabi-v7a`，Launcher 为通用 APK。配对与摘要以该页 `PAIRING.txt` 和 [发布验证](VALIDATION.md) 为准。

发布检查和下载需要网络，离线时可继续编辑 SMIL、选择本地 APK及通过已连接 ADB 安装。网络来源固定为本项目 Releases，不接收前端传入的任意下载 URL；远程素材预览页面不获得这些 IPC 权限。ADB 维护任务复用现有互斥、超时与取消机制，避免与文件投放并发。

本轮验证使用模拟 ADB 与隔离数据目录，没有向现场 RK3288 安装 APK、尝试 Device Owner、替换 `local.bridge.boot` 或切换 `bridge.smil`。完整安装、设备授权与硬件守护需在独立测试设备验收。
