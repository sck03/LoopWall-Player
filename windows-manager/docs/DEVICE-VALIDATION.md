# ADB 设备与投放验证

## 2026-12-31 配套应用与节目实播

在一台 RK3288 / Android 7.1.2（API 25、ARMv7、1080 × 1920 物理竖屏）实测。Launcher 1003 与中文 Player 1083 使用同一本地签名，Player 是由开发包重新签名的可调试构建。它们与旧发布页 APK 的签名不同。测试设备地址、签名材料、现场截图和原节目留在本地。

### 应用维护和开机恢复

1. Windows 管理器 0.1.4 验证了设备检测、浏览目录、发布查询、校验下载和 Player 安装。异签名迁移前单独备份，并取得卸载许可。普通更新不会自动卸载。
2. 0.1.5 首次测试发现撤销命令缺少 Tauri 调用权限。先通过标准系统命令撤销，再补齐注册、权限与回归测试。重新构建后在真实管理器页面安装 `testOnly` Launcher，勾选自动申请，系统回读为测试管理员和设备所有者。未锁定桌面。
3. 在管理器点击“撤销测试管理权限”，回读无所有者、无该管理员。以同证书同版本普通包保留数据覆盖。确认没有 `TEST_ONLY` 或 `DEBUGGABLE`，设为普通默认桌面。
4. 以 15 秒倒计时检查恢复。按 HOME 后约 15.75 秒、强行停止 Player 后约 15.38 秒恢复播放。主动选择“退出播放器”后观察超过 24 秒，保持停止，手动播放正常。
5. 卸载旧助手 `local.bridge.boot` 后该固件把 HOME 重置为系统选择器。重新指定并回读 LoopWall Launcher，保留原厂桌面。**卸载旧助手后要再查一次 HOME。**
6. 实际重启一次，启动标识变化，约 40 秒后见 Player 回到前台。系统日志显示 Launcher 先出现，随后由 Launcher 启动 Player 并读取原网页。已确认无设备所有者、无 Launcher 管理员、无旧助手，原节目继续播放。

### SMIL 实播与回读

在独立目录使用 0.1.5 的 Tauri 命令完成工程读写、编译、XML 校验、导入再编译、投放、下载和入口切换。下载文件与输出逐字节一致。每轮恢复原节目，结束后清除测试目录。随包两个示例的目标目录改为 `/sdcard/garlic-player/manager-demo/`。

| 节目 | 观察结果 |
| --- | --- |
| 竖屏 1080 × 1920 | 约 26 秒采集 18 帧，PNG 6 秒与无声 H.264 4 秒交替，下方离线网页时钟更新 |
| 定时插播 | 约 62 秒采集 25 帧，在设备本地时间 01:08:00 从循环视频切换至欢迎图 |
| 横屏 1920 × 1080 布局 | 约 18 秒采集 12 帧，观察到主画面和右侧时钟。物理屏幕与系统方向保持竖屏 |

定时样本里有 1 帧、横屏样本里有 2 帧主区短黑，时钟仍在更新。源视频完整解码 96 帧未发现黑帧，观察期间未见解码异常或崩溃日志。采样不足以判断精确持续时间或根因。之后新增的可选 `fill="transition"` 未在该硬件复测，不保证消除短黑。

最终入口为 `/sdcard/garlic-player/bridge.smil`。以部署前清单核对 225 个原节目文件，共 57,211,995 字节，SHA-1 逐项一致。受控重启与断电恢复是不同测试条件。其他型号、物理横屏、严格 Kiosk、关机断电和跨时区排期均未在本次验证。

---

# 2026-12-30 历史文件投放验证

以下保留早期 Garlic 1081 的文件传输基线。该阶段未切换入口，后续实播结果见上文。

设备基线：RK3288，Android 7.1.2 / API 25，Garlic Player `v2.0.0-dev.1081`（`com.sagiadinos.garlic.player`）。现场连接地址不随源码发布；下方使用保留示例地址，复现时必须替换为自己的设备地址。传输程序为已有 Android Platform Tools 的 `adb.exe`。

## 执行方式

设备专项测试直接使用应用的 `device.rs`、`model.rs` 和 `smil.rs`，不包含重复的后端实现。以下为发布源码中的复现命令，在 `windows-manager` 项目根目录执行；显式设置 ADB 路径、目标设备地址和一个已经存在的可访问管理根目录：

```powershell
$env:GARLIC_TEST_ADB = (Resolve-Path '.\tools\adb.exe').Path
$env:GARLIC_TEST_DEVICE = '192.0.2.10:5555' # 示例地址：替换为自己的设备地址
$env:GARLIC_TEST_ROOT = '/sdcard/garlic-player' # 替换为设备上已存在的可访问根目录
cargo test --manifest-path src-tauri/Cargo.toml --lib adb_roundtrip -- --ignored
```

实机测试名为 `device::tests::adb_roundtrip_in_isolated_directory`，默认忽略；上述命令仅选择并执行该实机测试。运行 `cargo test --manifest-path src-tauri/Cargo.toml --lib` 可执行未被忽略的离线单元测试。历史结果中的独立 harness 不随发布源码提供，测试计数仍按当时实际执行记录保留。

每轮实机测试创建唯一目录 `/sdcard/garlic-player/.gm-integration-<UUID>/`；新建后将该目录设为测试的管理根，所有上传、投放、下载、移动和删除均限制在此范围。测试不调用 `apply_player`，不切换播放器入口，最后由上一层根配置删除该唯一目录。本地临时源同样使用系统临时目录内对应的唯一名称。

## 已通过的真实设备检查

- 读取设备连接状态、Android 版本、播放器版本、时区和存储信息。
- 中文、空格和单引号文件名上传；暂存文件大小及 SHA-1 与本地逐项比对。SHA-1 用于传输完整性，不作为来源认证或签名。
- 目录列表显示中文名称、类型、大小和修改时间；NUL 分隔文件名，避免用空格切割文件列表。
- 下载后与原文件逐字节比较，内容一致。
- 重命名、删除和根范围校验；根目录自身与范围外路径的删除被拒绝。
- 网页目录包含 `web/index.html` 与同级依赖，完整目录暂存并投放；保留嵌套相对路径。
- 故意生成缺失本地资源引用的 SMIL，投放报错，已发布的旧 SMIL 哈希保持不变。
- 覆盖文件、网页目录与 SMIL 时保留 `.gm-backup-<UUID>` 备份。普通文件先复制备份，再 `mv -f` 原子替换；网页目录先移动旧目录备份，提交失败时尝试恢复。
- 运行中的 ADB 长任务可取消；取消标记消费后，后续读取与清理命令可正常执行。提交/回滚临界阶段延迟取消，避免打断备份恢复。

首轮实际执行耗时 20.65 秒，1 项实机测试通过；该轮另有 6 项设备纯单元测试通过。最终专项结果以本文件下方记录为准。

## 原播放内容保持情况

测试后再次只读检查，实际配置仍为：

```ini
index_uri=/sdcard/garlic-player/bridge.smil
last_played_index_path=/sdcard/garlic-player/bridge.smil
```

`bridge.smil` 的 SHA-1 在测试前后均为 `6de0c6e2fd97f6b7f62c98a894335df46af7a1a2`。首次测试后未发现 `.gm-integration-*` 残留目录。HTTP 服务保持 `enabled=false`，本工具无需开启它。

## 应用入口的核查与边界

已核查官方 Player 2.x Android 接口：动态接收器 action 为 `com.sagiadinos.garlic.player.java.SmilIndexReceiver`，字符串 extra 为 `smil_index_path`。JNI 把该路径交给 `changePlayerSettings`，后者保存 `index_uri` 并启动新入口。工具先启动 `.java.GarlicActivity`，随后发送限定目标包的广播，不要求安装官方 Launcher，也不直接修改应用私有配置。

1081 文件测试未发送切换广播。`Broadcast completed` 仅表示 Android 广播命令完成，仍应核对实际画面和播放器入口。

普通 ADB 文件系统不能提供跨多个目录的全局事务：全部资源先上传和验证，随后短暂依次替换资源，最后原子替换 SMIL；提交失败会尝试回滚已替换资源。断电、设备掉线或系统级进程终止期间的恢复依赖保留备份，不能宣称跨目录绝对原子。旧 SMIL 正在引用同名被覆盖素材时，也可能在入口切换前看到新素材；希望完全隔离应使用新的设备目标目录。工具允许管理已有目录，因此不会强制迁移用户内容。

## 最终专项结果

2026-12-30 14:32（Asia/Shanghai）完成修订后专项检查：`cargo test -- --include-ignored --nocapture` 共 **20 项通过、0 项失败、0 项忽略**，测试阶段耗时 **31.12 秒**；其中包含 7 项设备离线单元测试、1 项真实 ADB 集成测试，以及 12 项 SMIL 单元测试。真实集成同时复核了覆盖备份和运行中取消，全部通过。结束后再次检查：无测试目录残留，`bridge.smil` 哈希、`index_uri`、`last_played_index_path` 及 HTTP 关闭配置均保持上述值。
