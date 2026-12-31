# 便携数据与升级

v0.1.1 起，应用默认在可执行文件同目录创建 `data`，不再将应用设置和 ZIP 解压资源默认写入 `%LOCALAPPDATA%`。在本地可写目录解压完整便携包后运行，移动程序时一起移动 `data`。

| 路径 | 用途 |
| --- | --- |
| `data/device.json` | 默认设备连接与目标目录设置 |
| `data/players/` | 已保存的播放器地址、固定证书指纹和受 Windows DPAPI 保护的凭据 |
| `data/packages/` | 导入 ZIP 后保留目录结构的网页资源 |
| `data/downloads/` | 应用维护中下载并通过摘要验证的 Player / Launcher APK |
| `data/webview/` | WebView2 配置、缓存、网页存储及运行组件许可确认 |
| `data/temp/` | 应用临时文件 |
| `data/adb/` | 本工具新启动 ADB 服务的日志目标 |

工程 JSON、导出的 SMIL、用户原始素材和设备文件页下载的文件仍保存在用户选择的位置。应用维护 APK 缓存保存在 `data/downloads/`，安装使用 `data/temp/` 中的隔离副本并在任务结束后清理；缓存不随发布 ZIP 分发。将工程及素材目录一同迁移可保留工程中的相对引用；其他绝对路径需要在素材属性中更新。操作系统的日志、崩溃记录及其他系统行为不属于应用数据目录承诺，不能据此保证 Windows 对 C 盘零写入。

应用将进程 `TEMP`/`TMP` 指向 `data/temp`，将 `ANDROID_ADB_LOG_PATH` 指向 `data/adb/adb.log`，首次由本工具启动的 ADB 服务可继承这些位置。已有共享 ADB 服务保持原有环境，程序不会为了迁移日志停止或重启它。官方 Windows ADB 主密钥可能仍使用系统用户配置中的 `.android/adbkey`；设置其他 ADB 环境变量不能保证主密钥也迁入便携目录，因此不承诺 ADB 对系统磁盘零写入。

## 指定数据目录

在启动前设置 `GARLIC_MANAGER_DATA_DIR` 可覆盖默认位置；值必须是绝对、可写的目录。例如在 PowerShell 中：

```powershell
$env:GARLIC_MANAGER_DATA_DIR = 'E:\LoopWallManagerData'
.\LoopWall-Manager.exe
```

同一目录中的设置、网页包和浏览器数据作为一个整体保留。设备设置页显示本次实际使用的数据目录，避免仅凭环境变量推测位置。数据根目录或任一必需子目录不可写时，程序会显示 Windows 原生中文错误提示并停止，不会回退到 AppData；可将完整程序移到可写目录，或指定其他可写位置。日常运行通常无需设置覆盖变量。

程序会将 `WEBVIEW2_USER_DATA_FOLDER` 设为本次数据根下的 `webview`，因此仅设置微软的这个环境变量不会改变本程序的隔离目录。自动测试应覆盖整个 `GARLIC_MANAGER_DATA_DIR`，或使用独立的可执行文件副本，不能用正式 `data` 保存测试许可确认。

## 保留设备授权

在同一台机器、同一 Windows 用户下升级前，关闭管理器并备份完整 `data`。更新后用「已保存授权」连接，核对设备身份、当前节目和定时计划。主管理凭据和选择记住的固定密码受当前 Windows 用户的 DPAPI 保护。不能靠复制目录把权限转给其他用户或电脑。

换电脑时先保留旧主管理器的访问能力。按[节目库操作指南](PROGRAM-LIBRARY.md)办理一次性转移，或用独立的固定密码管理节目。切勿把本机运行目录作为分发包。

## 从旧版迁移

0.3.0 起名称和分发目录改为 LoopWall Manager，执行文件为 `LoopWall-Manager.exe`。旧版 `Garlic-Manager-Windows-x64` 或 `Garlic-Manager-Windows-x64-Lite` 的 `data` 不会因改名自动迁入新目录。请在同一 Windows 用户下关闭两版管理器，备份旧目录，将完整 `data` 复制到新目录，再用「已保存授权」连接并核对原节目。不要只复制 `device.json`，否则无法带上节目库授权、网页资源和许可状态；工程和素材仍需另行保留。确认新版本可用后再清理旧程序。也可继续指定原来的 `GARLIC_MANAGER_DATA_DIR`，同一时间仅运行一个使用该目录的管理器。

为兼容已有数据，应用标识 `local.garlic.manager`、`GARLIC_MANAGER_DATA_DIR`、原浏览器许可确认键和 `.garlic.json` 工程扩展名保留。它们不决定窗口和文件的显示名称。

当新数据目录尚无设备设置时，仅从旧版 `%LOCALAPPDATA%/local.garlic.manager/device.json` 复制能够通过解析的设置；不覆盖新目录已有设置，不删除旧设置。

旧版 `packages` 与浏览器配置不自动搬移或删除。旧工程可能仍以绝对路径引用旧解压目录，重新导入原 ZIP 或更新素材来源、验证预览与投放后，再自行决定是否清理旧资源。新的浏览器数据目录不会沿用旧许可确认，首次运行需重新阅读并确认。临时发布 SMIL 在正常完成、失败或取消后清理；异常退出可能在 `data/temp` 留下小文件。

## 打包及升级保护

`scripts/package.ps1 -KeepPrevious -Zip` 先构建静态发布目录，确认现有便携目录没有运行中的程序，再将当前 `data` 复制到暂存目录。复制时校验目录、每个文件的大小与 SHA-256，拒绝越界路径、Junction 和符号链接；复制失败或源数据发生变化时不替换现有目录。

提交时，原始便携目录及其原始 `data` 保留在 `.previous-*`，新便携目录包含校验后的数据副本，因此同路径更新后仍可访问原数据。使用 `-KeepPrevious` 保留回退副本。清理脚本只删除不含 `data` 的旧包。正式打包仅继承当前便携目录下的 `data`，不会读取 `validation` 中的测试数据。

完整版目录为 `LoopWall-Manager-Windows-x64`，精简版目录为 `LoopWall-Manager-Windows-x64-Lite`，两者的默认 `data` 各自独立；打包只继承同模式目的目录中的数据，不自动从另一模式目录迁移。精简版只省略随包 `webview2` 引擎，需要电脑已有 Microsoft WebView2 Runtime；它仍将浏览器配置、缓存和许可确认保存在自己的 `data/webview`。若要在两版之间沿用数据，请先关闭程序，备份后复制完整 `data`，或为两版设置同一个明确的数据目录；不要同时用同一数据目录运行。

精简版启动时会清除继承的 Fixed Runtime 路径，自动寻找本机 Evergreen Runtime；没有可用引擎时显示原生中文提示，用户可安装微软 WebView2 Runtime 或改用完整版。完整版优先使用自身 `webview2`，不对引擎内部文件做体积裁剪。

发布 ZIP 明确排除根 `data/`，不会分发设备设置、许可确认或浏览器记录。`SHA256SUMS` 只列静态发布文件，包括声明包名与运行模式的 `PACKAGE.json`；`verify-package.mjs` 忽略根 `data` 的可变内容，继续检查应用、运行组件和静态清单；`verify-zip.ps1` 自动读取包内元数据，只接受完整版和精简版的既定名称与目录结构，拒绝包含根 `data`、完整包缺浏览器或精简包混入浏览器的 ZIP。向另一台电脑分发 ZIP 时由接收方首次运行创建自己的 `data`。

源码中的 `scripts/package-data.test.ps1` 可独立验证数据保护。脚本只在 `validation/package-data` 中创建测试夹具和 `report.json`，不构建、启动或替换正式程序，也不删除原始数据或旧包。测试报告不随便携包分发。
