# 构建与发布验证

记录日期：2026-12-30。下载包以标签对应的源码、工作流和发布页摘要为准；本页区分本轮 CI 与此前独立管理器的本地验证，不把不同构建的 SHA-256 混用。

## 管理器应用维护与 Launcher 配套构建

管理器 0.1.4 增加独立“应用维护”模块：读取 Android/API/ABI、已安装应用和 Device Owner 状态，查询本仓库发布、下载并核对 SHA-256、检查本地 APK，再通过保留数据的 `adb install -r` 安装更新。Launcher 安装后可自动尝试设置 Device Owner，也有独立尝试入口；安装结果与授权结果分别显示。现场广告机未执行安装或授权操作。

本地前端 23 项单元测试、生产构建及未使用代码检查通过，9 组浏览器检查覆盖取消安装、断网、缺摘要、ABI/API 不兼容、播放器不触发授权、Launcher 授权选项及结果分离；测试使用夹具，不计为真实设备验收。完整 Rust 库测试 68 项通过、0 失败、1 项真实 ADB 测试默认忽略，其中 APK/模拟 ADB 19 项、发布目录 8 项通过；AXML 检查包含字符串复制预算、深度和属性数量限制。真实 GitHub APK 下载和缓存重新校验通过，两种 ABI 的历史 1082 APK 只读解析成功。579 项依赖的 894 份许可文本与原始字节摘要一致，6 项许可证回归测试通过。管理器发布构建结果完成后另行记录。

[Launcher 配套构建 52747439403](https://github.com/sck03/LoopWall-Player/actions/runs/52747439403) 对应源码 `16c4ea7ce926c6de82d8b9ff5e062387e2a89dae`，构建 Launcher 1.0.0-loopwall.1001 与双 ABI Player 2.0.0-loopwall.1083。此前 52744484167 因主线程对话框等待及中文版本断言导致 7 项测试失败；修复测试后重新运行，没有跳过失败测试。

## Android 中文播放器预发布

[player-v2.0.0-loopwall.1082 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/player-v2.0.0-loopwall.1082) 已公开，标记为 prerelease。[标签构建 52724718708](https://github.com/sck03/LoopWall-Player/actions/runs/52724718708) 的双 ABI 与发布 job 全部成功，源码提交为 `bccc1a4877a2978720d434e51f49a635de305f9b`。

| 资产 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `LoopWall-Player-2.0.0-loopwall.1082-arm64-v8a-debug.apk` | 7707674 | `4cb959a30bc76a1a82aa9733f5138dfd85071a6be0a27774736dfc6f73ed6909` |
| `LoopWall-Player-2.0.0-loopwall.1082-armeabi-v7a-debug.apk` | 6258480 | `22da10275d2194e0e73524df0d320d113a02cf2c0d7504f5c25b6d1182b30d60` |
| `LoopWall-Player-source-bccc1a4877a2978720d434e51f49a635de305f9b.tar.gz` | 12640079 | `83b84835aa0abb694ddfef4df87729fb8da6d5a582066b611209fcf6421950ec` |

发布页同时提供每种 ABI 的使用说明、AGPL 文本、第三方许可归档与校验清单，共 12 个上传资产。APK 保留兼容包名 `com.sagiadinos.garlic.player`，`versionCode=20001082`、`versionName=v2.0.0-loopwall.1082`，应用名称为“LoopWall 播放器”。本次是 debug 签名；不能直接覆盖官方不同签名的安装，CI 临时密钥也不保证跨构建覆盖升级。现有 RK3288 / Android 7.1.2 设备使用 ARMv7 包。

## Windows 管理器 0.1.3

[manager-v0.1.3 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.3) 已公开，为非预发布版本，共 4 个资产（两个 ZIP 及各自 SHA-256 文件）。对应源码为 `ed8bbc5bf78c9d2f8deee20670260282d1871ff1`，[标签构建 52737427537](https://github.com/sck03/LoopWall-Player/actions/runs/52737427537) 的 build/publish 全部成功。

| 资产 | ZIP 字节数 | SHA-256 |
| --- | ---: | --- |
| `Garlic-Manager-Windows-x64-Lite.zip` | 10369113 | `600bf328bd6e70399ac9c7e8547f6cbbea856e93493ade586d70444011f3adbb` |
| `Garlic-Manager-Windows-x64.zip` | 464458408 | `3eb0475e60ac5d3ade8b2929953bbdad6fe12c8ddc9ff8ffcdf09e6202d3b8a1` |

CI 中 6 项许可证回归测试、17 项前端测试通过；Rust 41 项通过、0 失败、1 项真实 ADB 测试默认忽略。Cargo 测试耗时 136.4 秒，生产构建 248.8 秒。源码及 Full/Lite 打包副本均确认 578 依赖、892 份许可文件的原始字节摘要全部一致；两种目录及 ZIP 校验均为 `Errors=0`。两包内 EXE 均与本次构建源 EXE 摘要一致：`d1e0445d1f593fb1b8ad8412aedef4c33c6b537ff7aefa9c81fc94f7651ac15c`。

发布后独立下载 Lite ZIP 与 sidecar，重新核对官方 API 的 Release/tag/run/source 和资产 digest：ZIP 摘要、974 个文件中的 973 项包内摘要全部通过；408 Cargo + 170 npm 依赖的 892 份许可文本全部一致，缺失/摘要错误均为 0。静态确认 EXE 为 x64 PE32+、文件/产品版本均为 0.1.3，WebView2 Loader 存在、3 个非系统原生导入目标齐全，包内没有个人 `data/` 或 Fixed Runtime。API 元数据、187,754 字节官方 CI 日志及 JSON/摘要报告已保存至仓库外 `LoopWall-release/Windows/0.1.3-ci-52737427537/`。独立核验没有下载 Full 或运行 EXE；Full 的结论来自对应 CI，历史原生界面记录不冒充本标签复验。

Lite 约 9.89 MiB，需要目标电脑已有 Microsoft WebView2；Full 约 442.94 MiB，随附完整 Fixed Runtime。两种包都应解压完整目录运行，不打包个人数据；Windows EXE 未作 Authenticode 签名。

本版修复 7 份许可文本的 Git 字节与原始清单不一致：早期入库转换了 CRLF，后续 `-text` 属性只保护新内容，原有 Git blob 仍是 LF。现已把原始 CRLF 字节重新纳入版本控制，7 项 staged blob 均与原清单摘要一致，没有修改许可证文字或通过重算摘要掩盖差异。新增校验在源码和实际便携包两层核对完整清单；6 项 Node 回归测试覆盖内容/换行变化、路径越界、空许可与错误 JSON，以及全包摘要正确而内部许可清单过期的场景。本地 578 依赖、892 许可文件全部验证。

## Windows 管理器 0.1.2 历史发布

[manager-v0.1.2 下载页](https://github.com/sck03/LoopWall-Player/releases/tag/manager-v0.1.2) 已公开，为非预发布版本，共 4 个资产（两个 ZIP 及各自 SHA-256 文件）。标签对应源码 `aeeb601d6d952d9a361bf851b9eed6e30dfb00ef`，[标签构建 52733962501](https://github.com/sck03/LoopWall-Player/actions/runs/52733962501) 的 build/publish 全部成功。

| 资产 | ZIP 字节数 | SHA-256 |
| --- | ---: | --- |
| `Garlic-Manager-Windows-x64-Lite.zip` | 10369091 | `1ca8db2cc764b547d96433bfe2040794ea36d0bcabe0327452008fdea070613f` |
| `Garlic-Manager-Windows-x64.zip` | 464458388 | `6ea531c616a895c21e7abdca74bdcdbcd14a2114ffb755703a0cdb0f082c3bf1` |

前端 4 个测试文件、17 项测试通过；Rust 41 项通过、0 失败、1 项真实 ADB 测试默认忽略。Cargo 测试耗时 138.9 秒，生产构建 268.5 秒。Full/Lite 的目录与 ZIP 校验均为 `Errors=0`，两包内 EXE 均与本次构建源 EXE 摘要一致：`5635a4ac14a95b82f2e1496bc4a572425de8d052aedf202253b25b4806ddd133`。

Lite 静态目录为 974 个文件、24,660,585 字节，ZIP 约 9.89 MiB，需要目标电脑已有 Microsoft WebView2；Full 为 1,232 个文件、1,008,924,723 字节，ZIP 约 442.94 MiB，随附完整 Fixed Runtime。两者都不打包个人 `data/`；Windows EXE 未作 Authenticode 签名。本次 CI 与静态包检查不替代新包的逐项原生界面复验。

独立下载 Lite 复核确认 ZIP、sidecar、973 项包内摘要、EXE x64/0.1.2 及原生依赖解析均符合；但额外深查发现许可证清单 892 项中有 7 项换行造成的旧摘要不一致，其他内容差异为 0。完整文本未缺失，归档没有把这项检查标为无缺陷；0.1.3 增加专项守卫并恢复原字节。0.1.2 公开资产不覆盖，保留用于追溯。

0.1.2 的界面版本直接读取 `package.json`；构建入口核对 npm、Cargo、Tauri 及锁文件版本，标签发布额外校验标签一致性。测试使用无调试信息、无 LTO 的 test profile；生产 release 的 LTO、strip 与 abort 保持启用。test/release 各有必要的中间产物，均不进入成品包。每条主要构建命令打印耗时。

此前 `manager-v0.1.1` 的 [构建 52725240795](https://github.com/sck03/LoopWall-Player/actions/runs/52725240795) 在构建步骤耗时异常后取消，没有发布成品。官方 job 日志存储返回 BlobNotFound，run 日志归档为空，无法据此认定具体耗时阶段；标签保留作源码追溯，下载入口使用新版本。更早成功的手动 CI 仅证明其对应提交，不能替代最终发布标签的验证。

## 构建验证

- [Android 双 ABI 完整构建 52722984536](https://github.com/sck03/LoopWall-Player/actions/runs/52722984536)：ARM64 `arm64-v8a`、ARMv7 `armeabi-v7a` 均成功，包含 APK 签名、ABI 和原生库检查。
- [Windows Full/Lite 完整构建 52722987429](https://github.com/sck03/LoopWall-Player/actions/runs/52722987429)：前端 17 项通过；Rust 41 项通过、0 失败、1 项真实 ADB 测试默认忽略；两种便携包和 ZIP 校验均无错误。
- [上游同步 52723238263](https://github.com/sck03/LoopWall-Player/actions/runs/52723238263)：识别已记录的上游 `755856e2a203fecab9d7a3f4f25f019facd63c98`，无新提交、PR 或分支。另有 subtree 同步夹具覆盖全新 CI clone、PR squash 后恢复与原浅仓库。

管理器组件拆分后，本地 17 项前端测试、生产构建及全前端未使用代码检查通过。JNI 设置验证另有 40 项独立用例通过；SDL 中文显示逻辑 16 用例、103 断言通过，202 个中文字形离屏渲染无缺失。这些检查分别证明其覆盖的行为，不替代完整设备播放验收。

## 历史桌面验证与范围

此前独立管理器 v0.1.1 的 Full/Lite 原生界面检查各 12 项通过，覆盖横竖屏、编辑、媒体预览、保存重开、SMIL 原文保留与导出；便携移动和关闭保护另有记录。历史包大小、EXE 与 ZIP 摘要见 [本地交付记录](WINDOWS-MANAGER-0.1.1.md)，详细范围见 [管理器验证](../windows-manager/docs/VALIDATION.md)。这些记录不应标成新标签包的逐项原生复验。额外的普通无调试启动加标题栏 X 复验因自动化宿主断联被阻塞，未记为通过。

本轮没有向现场广告机安装 APK、升级 Launcher 或切换 `/sdcard/garlic-player/bridge.smil`。Android 新包仍需在独立设备验证图片、视频、网页、横竖屏和日历排期；Android 系统 WebView 与硬件编解码能力依赖目标固件。SDL 已有界面中文化，但未在本轮交付完整桌面播放器；完整网页须启用 CEF，视频须实际找到 libmpv。

## 维护与清理

本地与远端长期开发分支只保留 `main`，发布标签保留用于源码追溯。上游同步可创建临时 PR 分支，合并后自动删除，不自动合并、发布或部署。

按清理前文件长度累计移除 11,353,057,134 字节（10.573 GiB），保留当前交付包、源码、有效数据与小型验证证据。清理范围、实际计量与路径保护夹具见 [清理记录](CLEANUP.md)。开发依赖和构建缓存可由锁文件重建。

最终只读审查确认架构、组件边界、15px 表单、画布缩放和便携存储文档与实现一致。审查时 Git 跟踪内容约 32 MB，没有误纳入构建依赖、缓存、个人数据、截图日志、密钥或发布包，也没有超过 10 MiB 的跟踪文件。保留的数据库、视频及 ZIP 小文件属于上游测试夹具；它们是测试源码资产，不按运行残留删除。
