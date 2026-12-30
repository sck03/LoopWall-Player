# 本地清理与仓库体积

构建、测试数据和源码分开存放。Git 不跟踪 `node_modules/`、`target/`、`build-cache/`、`build/`、`dist/`、`validation/`、`release/`、个人 `data/`、日志和私钥；发布通过 Actions artifacts / Releases 分发。锁文件、测试源码、示例素材、许可证、构建入口、上游来源和数据库迁移逻辑应保留。

清理入口默认预览：

```powershell
pwsh -File scripts/clean-workspace.ps1
# 也清理原来的独立管理器工程（用自己的绝对路径）
pwsh -File scripts/clean-workspace.ps1 -LegacyManagerRoot 'D:\projects\garlic-windows-manager'
# 先保存验证摘要、关闭该工程的应用/编译进程，再执行相同计划
pwsh -File scripts/clean-workspace.ps1 -LegacyManagerRoot 'D:\projects\garlic-windows-manager' -Execute
```

脚本只清理明确的构建缓存、依赖、测试产物及 `.previous-*` 旧便携包，不删除当前 Full/Lite 成品、源码、工程、素材、工具或许可。旧包发现实际 `data/` 时拒绝删除；先检查迁移与备份。`validation/` 是测试专用目录，运行副本和旧浏览器测试数据库可清理，需留证的报告/图片应先复制到其他本地目录。脚本不触碰 AppData、系统用户数据、ADB 密钥或广告机目录。

便携程序正在使用的 `data/`、`device.json`、网页包、工程 JSON、素材与播放缓存属于有效数据，不按“旧数据库”自动删除。管理器本身不需要外部数据库。运行数据库在测试浏览器 profile 中产生，随对应测试副本一并清理即可。清理浏览器数据前应确认它不是当前程序的 profile。

清理不会缩减 Full 包中的 Chromium 组件；任意删其中的 DLL/资源会破坏网页功能。日常推荐 Lite，目标电脑使用系统已有 WebView2。开发依赖删后通过 `npm ci`、Cargo/Gradle/CMake 重新生成，首次构建会花更长时间。

仓库长期仅维护 `main`。清理分支前检查有无未合并提交；有价值的修改合并后再删，不能强制覆盖 main。上游自动同步使用临时 PR 分支，合并后删除；上游 master 通过配置 URL 抓取，不需要在本地常驻同名开发分支。保留 `player/legacy` 作为上游子树的一部分，避免仅为减小少量源码而增加后续同步冲突；它不进入成品构建。

## 2026-12-30 本地清理记录

清理前将旧独立管理器 0.1.1 的 12 份最终 JSON 报告按原相对路径另存至工程外的 `loopwall-validation-evidence/manager-v0.1.1` 本地证据目录，并逐份校验 SHA-256；共 29,187 字节，未复制测试运行副本或浏览器 profile。清理后再次核对报告哈希与两个工程当前 release 的文件数、目录数和总字节数，均与清理前一致。

本次删除公共工程与旧工程共 10 个允许清理的缓存、依赖、测试产物和 `.previous-*` 目录。按清理前文件长度累计，移除 11,353,057,134 字节（10.573 GiB）；旧工程由 12,741,981,943 字节降为 1,526,978,917 字节（1.422 GiB）。源码、当前发布包、用户工程、素材与有效数据均保留。这是文件数据长度统计，不是磁盘簇占用的精确计量；分阶段执行中记录的卷可用空间增量仅覆盖恢复执行阶段，不能作为完整清理总量。

清理入口要求 PowerShell 7，使用 .NET 长路径 API 逐项移除文件和目录，按需清除普通项的只读属性；遇缓存内部的 junction 或其他 reparse 项时只删除入口，不遍历目标或修改目标属性。候选及祖先目录的 reparse 检查、旧归档中任意层级 `data/` 的拒绝规则继续生效。独立 fixture 已实际验证祖先 junction 拒绝、500 字符长路径、只读文件、内部 junction 目标保留、当前 release 保留，以及嵌套大小写混合 `DATA/` 拒绝；测试临时目录已清除。

额外下载的 Android 校验临时工具 `commandlinetools-linux-13114758_latest.zip` 和 `cli19/` 未删除：自动审批在创建清理进程前返回 `blocked by policy`，没有提供更具体原因；实际删除量为 0，未换工具重试，也未计入上述清理总量。它们位于工程外的本地校验目录，不进入 Git 或成品。

本轮另尝试清理工程外 Windows 0.1.2 历史验证的 Lite ZIP、验证 EXE 与原始日志，自动审批同样在执行前返回 `blocked by policy`。三项均未删除，未换工具重试，不计入清理量；保留当前成品、有效 `data/` 与小型验证报告。

管理器 0.1.4 完成本地测试后，再次清理本轮生成的 `windows-manager/src-tauri/target`、`build-cache`、`node_modules`、`dist` 与 `validation` 共 5 个目录。执行前确认无该工程的 Node、Cargo、Rust 或管理器进程，浏览器验证报告与截图已另存至工程外；按删除前文件长度统计，本轮实际移除 3,251,033,214 字节（3.028 GiB）。计量 JSON 保存在工程外 `loopwall-android-validation/manager-014-cleanup.json`。与前轮累计为 14,604,090,348 字节（13.601 GiB），不包含任何被审批拒绝的项目；源码、当前成品、用户数据与测试源码夹具均保留。

## 2026-12-31 配套应用与管理器 0.1.5

已归档 Launcher 1003 测试报告、管理器页面与打包检查、Windows 原生检查摘要、关键画面和 SMIL 回读证据。交付与 Git 工作区分开存放，未提交现场截图、访问地址、用户数据、APK 或升级密钥。

| 范围 | 结果 | 按文件长度计 |
| --- | --- | ---: |
| 旧助手、过期安装包及临时副本 | 删除 16 个文件 | 29,555,384 字节 |
| Launcher 的 `build`、`.gradle` 和管理器的 `src-tauri/target`、`node_modules`、`dist`、`validation` | 预览后清理 6 个目录，再预览无候选 | 3,215,673,639 字节 |
| 本轮实际删除合计 | 不含广告机文件和待手动清理的副本 | 3,245,229,023 字节（3.022 GiB） |

仓库外的合并清理命令在预览时被自动审批拦截，返回 `blocked by policy`。按用户先前指示，将核对过的旧解压副本、独立测试浏览器数据、临时 Gradle 缓存、已展开的工具下载包、一次性测试产物和部分连续截图集中移到本地手动清理目录，附原路径清单。共 9,025 个文件、2,471,376,583 字节（2.302 GiB），仍占磁盘空间，不计入删除量。0.1.1 Full/Lite 与 0.1.4 Lite 的旧解压副本合计 3,182 个文件，移动前逐文件核对保留的 ZIP，未发现差异或用户数据。

保留当前可运行程序、历史 ZIP、源码、现场节目备份、配套安装包、签名材料、SDK 和 JDK。下一次构建需要重新获取已清理的依赖及 Gradle 发行包。
