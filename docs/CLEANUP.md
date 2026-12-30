# 本地清理与仓库体积

构建、测试数据和源码分开存放。Git 不跟踪 `node_modules/`、`target/`、`build-cache/`、`build/`、`dist/`、`validation/`、`release/`、个人 `data/`、日志和私钥；发布通过 Actions artifacts / Releases 分发。锁文件、测试源码、示例素材、许可证、构建入口、上游来源和数据库迁移逻辑应保留。

清理入口默认预览：

```powershell
pwsh -File scripts/clean-workspace.ps1
# 也清理原来的独立管理器工程（用自己的绝对路径）
pwsh -File scripts/clean-workspace.ps1 -LegacyManagerRoot 'D:\projects\garlic-windows-manager'
# 先保存验证摘要、关闭该工程的应用/编译进程，再执行相同计划
pwsh -File scripts/clean-workspace.ps1 -Execute
```

脚本只清理明确的构建缓存、依赖、测试产物及 `.previous-*` 旧便携包，不删除当前 Full/Lite 成品、源码、工程、素材、工具或许可。旧包发现实际 `data/` 时拒绝删除；先检查迁移与备份。`validation/` 是测试专用目录，运行副本和旧浏览器测试数据库可清理，需留证的报告/图片应先复制到其他本地目录。脚本不触碰 AppData、系统用户数据、ADB 密钥或广告机目录。

便携程序正在使用的 `data/`、`device.json`、网页包、工程 JSON、素材与播放缓存属于有效数据，不按“旧数据库”自动删除。管理器本身不需要外部数据库。运行数据库在测试浏览器 profile 中产生，随对应测试副本一并清理即可。清理浏览器数据前应确认它不是当前程序的 profile。

清理不会缩减 Full 包中的 Chromium 组件；任意删其中的 DLL/资源会破坏网页功能。日常推荐 Lite，目标电脑使用系统已有 WebView2。开发依赖删后通过 `npm ci`、Cargo/Gradle/CMake 重新生成，首次构建会花更长时间。

仓库长期仅维护 `main`。清理分支前检查有无未合并提交；有价值的修改合并后再删，不能强制覆盖 main。上游自动同步使用临时 PR 分支，合并后删除；上游 master 通过配置 URL 抓取，不需要在本地常驻同名开发分支。保留 `player/legacy` 作为上游子树的一部分，避免仅为减小少量源码而增加后续同步冲突；它不进入成品构建。
