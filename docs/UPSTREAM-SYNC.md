# 只跟进播放器 C++ 核心

LoopWall 独立维护 Android 播放器界面、JNI、Launcher、Windows 管理器及构建流程。旧项目导入历史与 AGPLv3 声明保留。Launcher 和管理器不设上游任务，也不从上游自动下载成品 APK。

[Check Player C++ core updates](https://github.com/sck03/LoopWall-Player/actions/workflows/sync-garlic-upstream.yml) 每日 02:17 UTC（北京时间 10:17）从 `main` 检查，也可在该分支手动运行。GitHub 定时任务可能延迟。仓库需允许 GitHub Actions 创建 PR。

| 项目 | 范围 |
| --- | --- |
| 来源 | [garlic-signage/garlic-player](https://github.com/garlic-signage/garlic-player) 的 `master`，仅 `src/core/` |
| 目标 | `player/src/core/` 中的普通 C++ 源文件、头文件、内联文件和 C++ 版本模板，后缀清单见 [upstream-config.py](../scripts/upstream-config.py) |
| 不导入 | Kotlin、平台前端、JNI、CMake、vcpkg、工作流、脚本、二进制、符号链接及其他目录 |
| 基线与审查 | [config/garlic-upstream.json](../config/garlic-upstream.json) 记录来源与提交，唯一审查分支为 `automation/player-cpp-core` |

## 从检查到合并

1. 在干净检出中运行隔离测试，读取已记录的官方 SHA，获取官方分支。相同提交直接结束。只改动界面或其他范围外文件时，保留原基线，不建空 PR。
2. 如果已有审查分支，先检查相对共同祖先的全部改动，再合并最新 `main`。只允许受控的核心文件和同步记录。脚本不强推，也不自动改写默认分支。
3. 从上一次同步的官方提交计算增量，要求是当前官方提交的祖先。禁用重命名检测，跨目录移动按受控新增或删除处理。用 `git apply --3way --index` 保留本地修改。冲突时停止，禁止直接覆盖目录。
4. 再次检查与 `main` 的完整差异后提交审查 PR。仅负责准备 PR 的任务有分支/PR 写权限。另一个只读任务按 PR 的精确提交运行 ARMv7、ARM64 构建及播放器单元测试。它不接收正式签名凭据。已在审查且没有新变化时，定时检查跳过重复构建。
5. 维护者检查 PR 和构建日志，核对 `excluded-core-paths.json`。如上游依赖新版 CMake、vcpkg 或 JNI，另行在本项目审查适配。测试 SMIL 排期、素材加载、媒体事件、退出与 Launcher 联动。只有人工合并后才改变主分支。合并后删除临时审查分支，长期只保留 `main`。

同步不会签名、发布、部署或重启广告机。正式版本从 [独立构建入口](BUILD-RELEASE.md) 生成。

## 失败处理

查看 Actions 摘要及保留 14 天的 `garlic-upstream-sync-<run>-<attempt>`。失败时包含阶段、状态、未合并索引和差异，获取上游后还会记录官方 SHA。不要盲目应用冲突快照。先在独立克隆检出审查分支或 `main`，获取相应的官方提交，运行 `python3 scripts/upstream-config.py prepare <官方SHA> <仓库外日志目录>`。解决冲突并复核同步记录、依赖与路径，提交前后核对差异。范围外适配应单独审查。上游历史重写时需先确认新的可信基线。

本地用 Git、Bash 和 Python 3 运行规则及同步流程测试。测试使用临时仓库，无需远端写权限。Windows 可使用 Git Bash，并确认 `python3` 可用。

```bash
bash -n scripts/sync-garlic-upstream.sh
python3 -B -m unittest discover -s scripts/tests -p 'test_upstream*.py' -v
python3 scripts/upstream-config.py identity
```

完整同步脚本会在有更新时推送审查分支并创建或更新 PR，仅在干净的独立克隆或工作流中执行。历史来源和许可见 [源码与许可核查](UPSTREAM-GARLIC.md)。
