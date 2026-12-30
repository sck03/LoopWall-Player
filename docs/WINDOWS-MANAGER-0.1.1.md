# Windows 管理器 v0.1.1 交付记录

记录日期：2026-12-30。对应独立管理器的本地交付验证；不是本轮 LoopWall 播放器的构建结果。发布目录沿用 `Garlic-Manager` 文件名以兼容已有便携包与脚本。

本页是历史本地包记录。后续 GitHub `manager-v0.1.3` 标签包的结果与摘要见 [发布验证记录](VALIDATION.md)，不能沿用下表摘要校验新包。`manager-v0.1.1` 的标签构建已取消，未发布成品；0.1.2 的许可证清单换行摘要问题另有记录。

| 包 | ZIP 字节数 | 解压静态文件字节数 | ZIP SHA256 |
| --- | ---: | ---: | --- |
| Windows x64 Full | 464457450 | 1008922352 | `b37b8a4d0a8cccaa6922b57ee8e51a975ed442fcef581a4c3df9a9c0365e29a0` |
| Windows x64 Lite | 10368160 | 24658214 | `c2677c83bd3ff2099ef020cabf2be36ecfee775d71e631186acd910d7d746c67` |

EXE 为 7,077,376 字节，SHA256 `74ab8b711a7d8320b7f3bf0a67cd969e136a1c929be20a88eb87a7f3963aa8d9`。Lite ZIP 约 9.89 MiB，Full 约 442.94 MiB，减少约 97.77%；差别主要来自是否携带完整 WebView2。ZIP 排除个人 `data/`，两版 EXE 相同。

验证包括前端构建和 17 项测试、Rust 41 项通过（1 项需设备的测试忽略）、两版各 12 项 Windows 原生界面检查、包内文件/原生 DLL/摘要/ZIP 校验、图片与 H.264 视频 seek、网页相对依赖、排期 SMIL、保存重开、原文 SMIL 保留、便携目录移动与数据保留、关闭保护和运行时许可确认。未改变现场广告机播放入口。

额外的“无调试参数普通启动后点击标题栏 X”复验受到桌面自动化连接中断影响，记为 blocked；启动与无调试端口已确认，不能将该项写为通过。此前通过的其他关闭检查仍各自保留其验证范围。

应用数据默认在 EXE 旁 `data/`，可用 `GARLIC_MANAGER_DATA_DIR` 指向其他可写绝对目录；不可写时提示并退出。ADB 主密钥和 Windows 自身仍可能写系统盘。完整说明见 [便携数据](../windows-manager/docs/PORTABLE-DATA.md)。
