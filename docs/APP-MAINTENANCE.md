# 管理器应用维护

Windows 管理器从 0.1.4 起提供独立的“应用维护”页面，管理 Android Player 与 Launcher 的下载、安装和更新。它复用设备设置中的 ADB 路径和目标地址，与 SMIL 编排、素材投放相互独立。打开页面不会自动安装、切换 HOME 或修改当前播放入口。

## 操作流程

1. 在「设备文件」核对 ADB 地址和管理根目录并连接，打开「应用维护」后点「检测设备」。核对 Android 版本、ABI、应用版本、测试标记、当前桌面及 Device Owner。更换目标后需要重新检测。桌面操作在「默认桌面与播放控制」，设备所有者操作在「高级管理权限 · 设备所有者」。两组操作默认收起。
2. 已公开版本从本项目 GitHub Releases 获取，预发布需要勾选“包含预发布”。只生成 Actions 下载包的版本不会出现在这里，请解压 `LoopWall-Android-L…-P…`，选择本地完整 APK。按设备架构选择 Player，只需一个 ABI。
3. 下载文件放在 EXE 旁的 `data/downloads/`，后端重新获取固定仓库的 Release/asset 元数据，并校验 GitHub API 的 SHA-256 与精确长度。没有有效摘要的资产只能查看，不能通过本页下载。下载失败的临时文件自动清理。
4. 检查 APK 包名、版本号、最低 Android API、原生 ABI、文件大小及摘要。只接受 `com.sagiadinos.garlic.player` 和 `com.sagiadinos.garlic.launcher` 的完整 APK。以 Manifest 中的 `testOnly` 判断安装模式，文件名里的 Debug 和 Release 都不能证明能否撤销管理。
5. 确认设备、应用和版本后安装。后端对临时副本再次核对摘要，普通包用 `adb install -r`，仅测试包加 `-t`。安装后回读版本号和测试标记，不匹配时停止后续授权。管理器不会卸载旧应用、清除数据或强制降级。

Android Package Manager 强制检查 APK 签名和更新签名一致性。管理器不捆绑 JDK、Android SDK 或 apksigner。签名冲突、降级、空间不足和架构不符会显示具体原因；下载校验成功不等于签名可以覆盖安装。

## 日常开机播放

1. 安装同证书的 Player 和普通版 Launcher。首次使用先在 Player 中确认节目能播放，检查读取权限、存储路径和 Launcher 的启动配置。
2. 在无设备所有者的机器上点击“设为普通默认桌面”，确认后回读用户 0 实际的 HOME。固件拒绝时，在 Launcher 中选“选择默认桌面”，或进入 Android 默认应用设置。保留原厂桌面作为维护入口。
3. **卸载旧助手、更新桌面应用或修改系统设置后，再检测一次默认桌面**。部分固件会重置为系统选择器。只有实际组件仍是 LoopWall 时才能依赖它开机播放。
4. 在维护时间验证重启后自动播放。当前 APK 更新或手动暂停不会代替默认桌面设置。

## 临时维护或恢复原厂桌面

管理器 0.1.6 起的“应用维护”页在检测设备后启用以下按钮。需要普通模式的 Launcher 1004 或更新版、用户 0 的 ADB 授权和可用的原厂桌面。管理器收到 Android 启动响应后，请在设备上核对实际画面。未升级管理器时也可以直接使用 Launcher 的按钮。

| 目的 | 操作 | 默认 HOME |
| --- | --- | --- |
| 留在维护页面 | 点“暂停自动播放”。在 Launcher 也可以点倒计时暂停。 | 不变 |
| 暂时回到 Android 桌面 | 点“临时进入系统桌面”，有多个候选时在设备上选择。 | 不变，下次开机仍按原设置启动 |
| 回到节目 | 管理器点“恢复播放”，或在默认 HOME 仍为 LoopWall 时按 HOME 回到 Launcher 再点“恢复播放”。 | 不变 |
| 以后开机进原厂桌面 | 点“打开默认桌面设置”，在设备上选原厂桌面，再点“检测设备”核对。若只打开总设置，请找到默认应用中的桌面选项。 | 选定后改变 |
| 恢复开机播放 | 点“设为普通默认桌面”，核对回读结果，再点“恢复播放”。 | 切换为 LoopWall |

在广告机上操作时，可按 HOME 或在 Player 菜单点“退出播放器”回到 Launcher。永久切换按钮在 Launcher 中叫“选择默认桌面”。受管、锁定任务或厂商限制设备应按相应策略处理。不要为切换桌面卸载应用。

## 可选的 Device Owner

0.1.5 起默认只安装。明确勾选“Launcher 安装成功后，自动尝试配置 Device Owner”才会在本次安装后申请，也可给已安装的 Launcher 单独申请。Player 不触发申请。0.1.4 的选项曾默认勾选，使用旧版时请先核对。

**普通包获得设备所有者后，标准 ADB 撤销通常不可用。** 丢失签名或改用其他证书可能需要恢复出厂。只需要开机播放时请保持关闭。设备已有账号、其他所有者、管理策略或厂商限制时可能申请失败。管理器先查状态，已有其他所有者或无法确认时停止。安装和授权分别报告，不自动删除账号、root 或恢复出厂。

### 可撤销测试的顺序

1. 仅在独立测试机使用隔离测试证书。需要测试结束后保留数据换包时，预先备好使用同一测试证书的普通包与明确声明 `android:testOnly="true"` 的 Launcher，普通包版本号不得低于测试包。GitHub 正式归档不提供测试包，本地 `--also-test` 的 Debug 与正式版证书不同。安装测试包并核对设备回读的“测试包”标记。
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

GitHub 两个 Android 工作流使用同一个长期签名，配套构建或独立更新都要核对 `PAIRING.txt`。管理器显示现场证书的参考指纹和当前 APK 的文件 SHA-256，二者用途不同。管理器按版本和构建类型提示旧包风险，实际覆盖时由 Android 校验签名。详见 [构建与发布](BUILD-RELEASE.md)。

已交付 Launcher 1009 与 Player 1089（`versionCode` 分别为 `1009` 和 `20001089`）。现场 RK3288 使用 `armeabi-v7a`。后续升级请选择同证书且 `versionCode` 更高的包。请备份节目与配置，在维护时间依次更新 Player 和 Launcher，每次均核对回读。保留原应用和默认桌面，不要以卸载或清空数据处理签名冲突。[launcher-build-2](https://github.com/sck03/LoopWall-Player/releases/tag/launcher-build-2) 和独立 Player 1082 为其他临时签名，不适用于该现场。

查询发布和下载需要网络，离线时可继续编辑 SMIL、选择本机 APK 及通过已连接的 ADB 安装。下载来源固定为本项目 Releases，网页预览无设备命令权限。查询或下载中可请求取消，安装、切换默认桌面与管理权限变更请等待回读。Launcher 接收的安装任务另由 Android JobScheduler 调度并等待系统安装回执，待用户确认时请在设备上完成操作。

已在 RK3288 / Android 7.1.2 实测 0.1.5 的安装、自动申请、撤销、换普通版及 HOME 回读，并在实际重启后核对原节目恢复。其他设备与限制见 [实机记录](../windows-manager/docs/DEVICE-VALIDATION.md)。
