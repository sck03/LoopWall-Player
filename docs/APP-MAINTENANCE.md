# 管理器应用维护

Windows 管理器从 0.1.4 起提供独立的“应用维护”页面，管理 Android Player 与 Launcher 的下载、安装和更新。它复用设备设置中的 ADB 路径和目标地址，与 SMIL 编排、素材投放相互独立。打开页面不会自动安装、切换 HOME 或修改当前播放入口。

## 操作流程

1. 在设备设置中连接自己的广告机，打开“应用维护”并点击“检测设备”。核对 Android 版本、可用 ABI、两款应用的版本和测试标记、当前默认桌面与 Device Owner。
2. 检查本项目 GitHub Releases；测试版本需要勾选“包含预发布”。按 Player / Launcher 和设备架构选择 APK，也可选择本地完整 APK。
3. 下载文件放在 EXE 旁的 `data/downloads/`，后端重新获取固定仓库的 Release/asset 元数据，并校验 GitHub API 的 SHA-256 与精确长度。没有有效摘要的资产只能查看，不能通过本页下载。下载失败的临时文件自动清理。
4. 检查 APK 包名、版本号、最低 Android API、原生 ABI、文件大小及摘要。只接受 `com.sagiadinos.garlic.player` 和 `com.sagiadinos.garlic.launcher` 的完整 APK。以 Manifest 中的 `testOnly` 判断安装模式，文件名里的 Debug 和 Release 都不能证明能否撤销管理。
5. 确认设备、应用和版本后安装。后端对临时副本再次核对摘要，普通包用 `adb install -r`，仅测试包加 `-t`。安装后回读版本号和测试标记，不匹配时停止后续授权。管理器不会卸载旧应用、清除数据或强制降级。

Android Package Manager 强制检查 APK 签名和更新签名一致性。管理器不捆绑 JDK、Android SDK 或 apksigner。签名冲突、降级、空间不足和架构不符会显示具体原因；下载校验成功不等于签名可以覆盖安装。

## 日常开机播放

1. 安装同证书的 Player 和普通版 Launcher。首次使用先在 Player 中确认节目能播放，检查读取权限、存储路径和 Launcher 的启动配置。
2. 在无设备所有者的机器上点击“设为普通默认桌面”，确认后回读用户 0 实际的 HOME。固件拒绝时，在 Launcher 中选“选择默认桌面”，或进入 Android 默认应用设置。保留原厂桌面作为维护入口。
3. **卸载旧助手、更新桌面应用或修改系统设置后，再检测一次默认桌面**。部分固件会重置为系统选择器。只有实际组件仍是 LoopWall 时才能依赖它开机播放。
4. 在维护时间验证重启后自动播放。主动退出 Player 会暂停自动拉起，完成维护后手动启动即可恢复。

## 可选的 Device Owner

0.1.5 默认只安装。明确勾选“Launcher 安装成功后，自动尝试配置 Device Owner”才会在本次安装后申请，也可给已安装的 Launcher 单独申请。Player 不触发申请。0.1.4 的选项曾默认勾选，使用旧版时请先核对。

**普通包获得设备所有者后，标准 ADB 撤销通常不可用。** 丢失签名或改用其他证书可能需要恢复出厂。只需要开机播放时请保持关闭。设备已有账号、其他所有者、管理策略或厂商限制时可能申请失败。管理器先查状态，已有其他所有者或无法确认时停止。安装和授权分别报告，不自动删除账号、root 或恢复出厂。

### 可撤销测试的顺序

1. 备好同证书的普通版和明确声明 `android:testOnly="true"` 的 Launcher，普通版版本号不得低于测试版。安装测试包，先核对设备回读的“测试包”标记。需要测试自动申请时，可在安装确认前勾选上面的选项。
2. 申请后检查系统识别的所有者。测试包不设置持久 HOME，授权本身不代表锁定任务或屏幕控制可用。
3. 点击“撤销测试管理权限”并确认。只处理该测试包的固定管理员组件。系统回读必须同时显示无设备所有者、无该管理员。若失败，保留测试包并先查明原因。管理器会拦截受管测试版直接换普通版。
4. 撤销成功后，用同证书的普通包保留数据覆盖，检查测试标记消失，再设置、回读普通默认桌面。

下列是管理器在对应确认步骤使用的系统命令。勿在普通包上试验第一条。

```sh
adb shell dpm set-device-owner --user 0 com.sagiadinos.garlic.launcher/.receiver.AdminReceiver
adb shell dpm remove-active-admin --user 0 com.sagiadinos.garlic.launcher/.receiver.AdminReceiver
adb shell dumpsys device_policy
```

## 签名配套与更新

Player 与 Launcher 完整互通需要同一证书。优先选择同一次 Launcher 配套构建的 APK；不同 CI 运行的临时开发密钥不能形成持续覆盖升级链，官方 APK 也不能被本项目不同签名直接覆盖。长期升级应先配置受控的持续签名 secrets，见 [构建与发布](BUILD-RELEASE.md)。管理器不会为解决签名不一致自动卸载现有播放器。

[launcher-build-2](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) 是历史预发布，包含 Launcher 1001 与 Player 1083。该 Launcher 没有 `testOnly`，不可作为上述测试包。新工作流区分普通版和测试版，Release 也可能采用临时证书。安装前检查同页 `PAIRING.txt` 和 [构建说明](BUILD-RELEASE.md)。

发布检查和下载需要网络，离线时可继续编辑 SMIL、选择本地 APK及通过已连接 ADB 安装。网络来源固定为本项目 Releases，不接收前端传入的任意下载 URL；远程素材预览页面不获得这些 IPC 权限。ADB 维护任务复用现有互斥、超时与取消机制，避免与文件投放并发。

已在 RK3288 / Android 7.1.2 实测 0.1.5 的安装、自动申请、撤销、换普通版及 HOME 回读，并在实际重启后核对原节目恢复。其他设备与限制见 [实机记录](../windows-manager/docs/DEVICE-VALIDATION.md)。
