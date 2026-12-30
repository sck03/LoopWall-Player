# Player 与 Launcher 上游同步

播放器源码在 `player/`，以 Git subtree 引入官方 [garlic-signage/garlic-player](https://github.com/garlic-signage/garlic-player) 的 `master`。LoopWall 的品牌、中文界面及其他修改继续作为本仓库提交维护；同步采用三方合并，有冲突时交由维护者处理。

Launcher 源码在 `launcher/`，同样通过 subtree 引入官方 [garlic-signage/garlic-launcher](https://github.com/garlic-signage/garlic-launcher) 的 `master`，基线为 `5ef4f7f3974950cf80e1eab7e59ea97f0b6e9c0c`。两模块复用同步实现，各自配置、临时分支、PR 和日志，不能互相修改来源或前缀。更新审查后分别运行构建；接口改变时重新验证 Provider 契约、同签名配对与目标设备。C++/JNI、Java、工具链或固件差异可能需要人工修复。管理器通常无需随播放端重编；SMIL 或设备协议变更时须检查兼容层。

| 组件 | 配置 | 工作流 / UTC 时间 | 临时分支 |
| --- | --- | --- | --- |
| Player | `config/garlic-upstream.json` | `sync-garlic-upstream.yml` / 02:17 | `automation/garlic-upstream` |
| Launcher | `config/launcher-upstream.json` | `sync-launcher-upstream.yml` / 02:47 | `automation/launcher-upstream` |

两个 workflow 都调用 `scripts/sync-garlic-upstream.sh`，Launcher 设置 `SYNC_COMPONENT=launcher`，Player 默认 `player`。`scripts/upstream-config.py` 白名单校验来源 URL、`master`、子树前缀和分支，fixture 验证模块隔离。下文以 Player 为例，Launcher 使用上表对应值。

## 自动运行

根目录工作流 `.github/workflows/sync-garlic-upstream.yml` 每日 **02:17 UTC（北京时间 10:17）** 检查，也可在 GitHub Actions 中选择 **Sync Garlic Player upstream → Run workflow** 手动运行。GitHub 的定时任务可能延迟；公共仓库长期无活动时，GitHub 可能暂停定时任务，需要重新启用。

首次启用时，在仓库 **Settings → Actions → General → Workflow permissions** 允许 Actions 创建 Pull Request：勾选 **Allow GitHub Actions to create and approve pull requests**。组织策略也必须允许。工作流显式只申请 `contents: write`、`pull-requests: write`，使用内置 `GITHUB_TOKEN`，无需添加 PAT 或其他秘密。若仓库/组织策略禁止建 PR，步骤会明确失败，已经推送的分支保留，可从该分支手动建立 PR；修正设置后也可重跑。

在 **Settings → General → Pull Requests** 启用 **Automatically delete head branches**。仓库平时只保留 `main`；两个 `automation/*-upstream` 分支仅在有待审同步 PR 时临时存在，合并后删除。工作流不会自动把上游代码合入 `main`。

运行顺序：

1. 抓取默认分支与官方 `master`，记录此次抓取的精确 SHA。
2. 默认分支已记录该 SHA 时结束，不制造空提交或重复 PR。
3. 创建或更新同名临时分支 `automation/garlic-upstream`，从远端分支或最近已合并 PR 恢复同步历史，先合并最新默认分支，再执行 `git subtree merge --prefix=player <精确SHA> --squash`。该操作保留已提交的 LoopWall 修改；同一位置双方改动可能产生需要人工处理的冲突。
4. 更新 `config/garlic-upstream.json` 的 `lastSyncedCommit` 与 UTC 时间，以普通 push 更新分支，然后建立或更新同一分支的 PR。并发远端提交会使推送失败，不会被覆盖。
5. 维护者检查、构建并测试后合并。建议选择 **Create a merge commit**，合并后删除临时分支；工作流不自动合并、发布二进制、连接广告机或部署设备。`GITHUB_TOKEN` 创建的 PR 默认不会触发其他 Actions 工作流，所需构建检查应通过手动工作流或单独明确配置执行，不要假定它们已自动运行。

临时分支删除后，脚本从最近已合并同步 PR 的 `refs/pull/N/head` 恢复历史，再合并当前默认分支。这样即使此前 PR 使用 squash merge，原来的 subtree 提交仍可继续使用。若 PR 历史不可获取，脚本会失败并保留证据，应人工恢复历史后重跑。不要向临时自动分支提交与上游同步无关的功能；日常修改合并到默认分支。关闭而未合并的 PR 或失败后保留的分支，应由维护者处理后删除，避免丢失待审改动。

## 基线记录

`config/garlic-upstream.json` 位于子树之外，不会被上游目录替换：

| 字段 | 含义 |
| --- | --- |
| `repository` / `branch` | 官方仓库与 `master`；脚本会校验来源 |
| `prefix` | 固定为 `player` |
| `syncBranch` | 临时 PR 分支固定使用名称 `automation/garlic-upstream`，合并后删除 |
| `baselineCommit` | 首次引入的官方 SHA，保持不变 |
| `lastSyncedCommit` | 本分支已完成 subtree 合并的官方 SHA |
| `lastSyncedAt` | 后续自动同步成功时的 UTC 时间；首次引入未另记时间时为 null |

初始基线为 `755856e2a203fecab9d7a3f4f25f019facd63c98`。PR 中的配置表示该 PR 已完成源码合并，合入默认分支后才代表默认分支已更新。配置不证明 Android/Windows 已编译、设备已升级或播放已验收。若官方 `master` 被改写、不再包含已记录 SHA，脚本拒绝自动回退，需要人工检查。

脚本和工作流保留在仓库根目录 `scripts/`、`.github/` 下。不要挪入 `player/`；上游自带的 `player/.github/workflows/` 不会作为本仓库根工作流自动运行。第三方 Actions 均固定到官方项目的完整提交 SHA。

## 失败与冲突

每次运行的 **Actions summary** 显示阶段、上游 SHA 与分支状态。`garlic-upstream-sync-<run>-<attempt>` artifact 保留 14 天，包括日志、状态、未合并索引和冲突差异快照。冲突发生后，脚本先保存证据，再仅中止本次开始的 merge；既有已提交代码、远端默认分支和同步分支不被删除。差异快照包含冲突标记或合并索引信息，不保证可以直接 `git apply`。

处理时在本地独立克隆检出同步分支，合并最新默认分支，再根据日志中的官方 SHA 重做 subtree 合并，逐文件解决冲突并提交。若首次失败尚未创建远端同步分支，则从默认分支开始；若旧分支被删除，则先从对应已合并 PR 的 `refs/pull/N/head` 恢复。需要撤回自己正在进行的冲突合并时使用 `git merge --abort`；不要对未提交修改执行整仓 `git restore`、`reset --hard` 或强制覆盖。解决后普通 push 同步分支，再重新运行工作流补齐配置记录及更新 PR。

## 本地检查

修改同步机制后可先运行以下只读检查：

```bash
bash -n scripts/sync-garlic-upstream.sh
python3 -B -m unittest discover -s scripts/tests -p 'test_upstream_config.py' -v
python3 -m json.tool config/garlic-upstream.json > /dev/null
python3 -m json.tool config/launcher-upstream.json > /dev/null
```

实际执行同步脚本会推送分支并创建/修改 PR，只应在干净的独立克隆中执行。需要 Bash、Git（含 subtree）、Python 3 与已认证的 GitHub CLI，并设置 `GITHUB_REPOSITORY=owner/repository`、`BASE_BRANCH=main` 和合适的 `GH_TOKEN`；本地已有同名同步分支时脚本拒绝运行，以保留本地工作。CI 通过内置 token 认证即可。源码与许可边界见 [上游源码与许可核查](UPSTREAM-GARLIC.md)。
