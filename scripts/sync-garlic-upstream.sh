#!/usr/bin/env bash
# Run only in a clean, disposable clone. No build, release or device actions.
set -Eeuo pipefail

for dependency in git gh python3; do
  command -v "$dependency" >/dev/null 2>&1 || {
    printf 'Missing required command: %s\n' "$dependency" >&2
    exit 1
  }
done

repo_root=$(git -C "$(dirname "${BASH_SOURCE[0]}")/.." rev-parse --show-toplevel)
cd "$repo_root"
if [[ -n $(git status --porcelain) ]] || git rev-parse -q --verify MERGE_HEAD >/dev/null; then
  printf 'Refusing to sync a dirty working tree or an existing merge. Use a clean disposable clone.\n' >&2
  exit 1
fi

config_file=config/garlic-upstream.json
artifact_dir=${SYNC_ARTIFACT_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/garlic-upstream-sync.XXXXXX")}
mkdir -p "$artifact_dir"
artifact_dir=$(cd "$artifact_dir" && pwd -P)
exec > >(tee -a "$artifact_dir/sync.log") 2>&1

stage=preflight
merge_started=false
branch_pushed=false
sync_branch=unknown
upstream_commit=unknown
base_branch=${BASE_BRANCH:-main}
github_repository=${GITHUB_REPOSITORY:?Set GITHUB_REPOSITORY to owner/repository}
summary_file=${GITHUB_STEP_SUMMARY:-$artifact_dir/summary.md}

summary() {
  printf '%s\n' "$@" >> "$summary_file"
}

on_error() {
  local exit_code=$1 line=$2
  # A failed command substitution also reaches the parent assignment's ERR
  # trap. Collect evidence once in the parent, not into captured output.
  if (( BASH_SUBSHELL > 0 )); then
    exit "$exit_code"
  fi
  trap - ERR
  set +e
  printf 'Sync failed at stage=%s, line=%s, exit=%s\n' "$stage" "$line" "$exit_code"
  git status --short > "$artifact_dir/status.txt"
  git ls-files --unmerged > "$artifact_dir/unmerged.txt"
  git diff --binary --no-ext-diff > "$artifact_dir/worktree.patch"
  git diff --cached --binary --no-ext-diff > "$artifact_dir/index.patch"
  git diff --ours --binary --no-ext-diff > "$artifact_dir/ours.patch" 2>/dev/null
  git diff --theirs --binary --no-ext-diff > "$artifact_dir/theirs.patch" 2>/dev/null
  if [[ $merge_started == true ]] && git rev-parse -q --verify MERGE_HEAD >/dev/null; then
    if git merge --abort; then
      printf 'Aborted this script’s merge after saving conflict evidence.\n'
    else
      printf 'Automatic merge abort failed; inspect the retained working tree and evidence.\n' >&2
    fi
  fi
  summary '## Garlic 上游同步失败' \
    "- 阶段：$stage；退出码：$exit_code；脚本行：$line。" \
    "- 默认分支：$base_branch；同步分支：$sync_branch；上游提交：$upstream_commit。" \
    '- Actions artifact 保留日志、冲突列表与差异快照；冲突差异不保证可直接 git apply。' \
    "- 本次是否已推送同步分支：$branch_pushed；既有远端分支不会删除或强制覆盖。" \
    '- 若 gh 创建 PR 被禁用，请启用仓库 Workflow permissions 中的 Allow GitHub Actions to create and approve pull requests，再重跑；已经推送的分支会保留。' \
    '- 此工作流不发布二进制、不自动合并 PR，也不连接或部署设备。'
  exit "$exit_code"
}
trap 'on_error "$?" "$LINENO"' ERR

fail() {
  printf '%s\n' "$*" >&2
  return 1
}

read_config() {
  python3 - "$config_file" <<'PY'
import json, re, sys
from pathlib import Path

c = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
expected = {
    "schemaVersion": 1,
    "repository": "https://github.com/garlic-signage/garlic-player.git",
    "branch": "master",
    "prefix": "player",
    "syncBranch": "automation/garlic-upstream",
}
for key, value in expected.items():
    if c.get(key) != value:
        raise SystemExit(f"Unexpected {key}: review the sync script before changing its source or paths")
for key in ("baselineCommit", "lastSyncedCommit"):
    if not isinstance(c.get(key), str) or not re.fullmatch(r"[0-9a-f]{40}", c[key]):
        raise SystemExit(f"{key} must contain the exact imported upstream SHA")
for key in ("repository", "branch", "prefix", "syncBranch", "baselineCommit", "lastSyncedCommit"):
    print(c[key])
PY
}

[[ $github_repository =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail 'Invalid GITHUB_REPOSITORY'
git check-ref-format --branch "$base_branch" >/dev/null
config_values=$(read_config)
mapfile -t config <<< "$config_values"
upstream_repository=${config[0]}
upstream_branch=${config[1]}
prefix=${config[2]}
sync_branch=${config[3]}
baseline_commit=${config[4]}
[[ $base_branch != "$sync_branch" ]] || fail 'The base and sync branches must differ'
[[ -d $prefix ]] || fail 'The player subtree has not been imported'
if git show-ref --verify --quiet "refs/heads/$sync_branch"; then
  fail 'Local sync branch already exists; use a fresh disposable clone to preserve local work'
fi

git_actor() {
  git -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' "$@"
}

stage=fetch
# Updating local remote-tracking refs is distinct from force-pushing a branch.
git fetch --no-tags --prune origin '+refs/heads/*:refs/remotes/origin/*'
base_ref="refs/remotes/origin/$base_branch"
git rev-parse --verify "$base_ref^{commit}" >/dev/null
git fetch --no-tags --no-recurse-submodules "$upstream_repository" "$upstream_branch"
upstream_commit=$(git rev-parse FETCH_HEAD)
printf '%s\n' "$upstream_commit" > "$artifact_dir/upstream-commit.txt"
base_last_synced=$(git show "$base_ref:$config_file" | python3 -c 'import json,sys; print(json.load(sys.stdin)["lastSyncedCommit"])')
if [[ $base_last_synced == "$upstream_commit" ]]; then
  summary '## Garlic 上游已是最新' \
    "- 默认分支：$base_branch；官方 master：$upstream_commit。" \
    '- 没有创建提交、推送分支或改动 PR。'
  printf 'Default branch already records upstream %s\n' "$upstream_commit"
  exit 0
fi

stage=prepare-sync-branch
owner=${github_repository%%/*}
open_pr=$(gh api --method GET "repos/$github_repository/pulls" \
  -f state=open -f head="$owner:$sync_branch" -f base="$base_branch" \
  --jq '.[0].number // empty')
sync_ref="refs/remotes/origin/$sync_branch"
if git show-ref --verify --quiet "$sync_ref"; then
  starting_ref=$sync_ref
else
  # GitHub keeps refs/pull/N/head after merging, even when auto-delete removes
  # the branch. Recover that head to retain subtree metadata after squash PRs.
  merged_pr=$(gh api --method GET "repos/$github_repository/pulls" \
    -f state=closed -f head="$owner:$sync_branch" -f base="$base_branch" \
    -f sort=updated -f direction=desc -f per_page=100 \
    --jq '(map(select(.merged_at != null)) | first | .number) // empty')
  if [[ -n $merged_pr ]]; then
    [[ $merged_pr =~ ^[0-9]+$ ]] || fail 'Unexpected merged PR number'
    git fetch --no-tags origin "refs/pull/$merged_pr/head"
    starting_ref=$(git rev-parse FETCH_HEAD)
    printf 'Recovered sync history from merged PR #%s\n' "$merged_pr"
  else
    [[ -z $open_pr ]] || fail 'An open sync PR exists but its origin branch is missing'
    starting_ref=$base_ref
  fi
fi
git switch --create "$sync_branch" "$starting_ref"
merge_started=true
git_actor merge --no-edit "$base_ref"
merge_started=false

config_values=$(read_config)
mapfile -t config <<< "$config_values"
[[ ${config[4]} == "$baseline_commit" ]] || fail 'The baseline changed; review it manually'
last_synced=${config[5]}
git merge-base --is-ancestor "$last_synced" "$upstream_commit" || \
  fail 'Official master is no longer a descendant of the recorded SHA; manual review is required'

if [[ $last_synced != "$upstream_commit" ]]; then
  stage=subtree-merge
  merge_started=true
  # Merge the SHA already fetched, so configuration and actual source agree.
  git_actor subtree merge --prefix="$prefix" "$upstream_commit" --squash
  merge_started=false
  stage=record-upstream
  python3 - "$config_file" "$upstream_commit" <<'PY'
import datetime, json, sys
from pathlib import Path

path = Path(sys.argv[1])
c = json.loads(path.read_text(encoding="utf-8"))
c["lastSyncedCommit"] = sys.argv[2]
c["lastSyncedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
path.write_text(json.dumps(c, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
PY
  git add -- "$config_file"
  git_actor commit -m "chore(upstream): record Garlic ${upstream_commit:0:12}"
fi

stage=validate-diff
git diff --check "$base_ref...HEAD" -- "$config_file"
git diff --stat "$base_ref...HEAD" > "$artifact_dir/changes.txt"
git log --format='%h %s' "$base_ref..HEAD" > "$artifact_dir/commits.txt"
[[ -z $(git status --porcelain) ]] || fail 'The sync left unexpected uncommitted files'
if git diff --quiet "$base_ref...HEAD"; then
  summary '## Garlic 上游同步无差异' "- 上游：$upstream_commit；没有推送分支或改动 PR。"
  exit 0
fi

stage=push-sync-branch
# The branch retains its previous history and merges the base, so an ordinary
# push suffices. A concurrent remote change is rejected, never overwritten.
git push origin "HEAD:refs/heads/$sync_branch"
branch_pushed=true

stage=open-or-update-pr
python3 - "$artifact_dir/pr-body.md" "$upstream_repository" "$base_last_synced" "$upstream_commit" <<'PY'
import sys
from pathlib import Path

path, repository, previous, current = sys.argv[1:]
url = repository.removesuffix(".git")
Path(path).write_text(f"""同步 Garlic Player 官方 master 到 `player/`，保留 LoopWall 的品牌、中文界面及其他本地修改。

- 上游：{url}
- 默认分支已记录：`{previous}`
- 本次抓取并合并：`{current}`
- 上游差异：{url}/compare/{previous}...{current}
- 方法：精确 SHA 的 `git subtree merge --squash`；同步分支合并最新默认分支。

请检查上游变更，按 Android 与桌面构建要求验证后再合并。此工作流只同步源码，不自动发布、部署设备或验收播放效果。AGPL、原作者及第三方许可声明继续保留。

建议使用 merge commit 合并本 PR，然后删除临时同步分支，让仓库平时仅保留 main。后续有新上游提交时，工作流会从最近已合并 PR 的 head 恢复 subtree 历史，再创建同名临时分支。冲突证据和失败原因见该次 Actions summary 与 artifact。
""", encoding="utf-8")
PY
pr_title='chore(upstream): 同步 Garlic Player master'
if [[ -n $open_pr ]]; then
  [[ $open_pr =~ ^[0-9]+$ ]] || fail 'Unexpected open PR number'
  gh pr edit "$open_pr" --repo "$github_repository" \
    --title "$pr_title" --body-file "$artifact_dir/pr-body.md"
  pr_url="https://github.com/$github_repository/pull/$open_pr"
else
  pr_url=$(gh pr create --repo "$github_repository" --base "$base_branch" \
    --head "$sync_branch" --title "$pr_title" --body-file "$artifact_dir/pr-body.md")
fi
summary '## Garlic 上游同步已准备好审阅' \
  "- 上游提交：$upstream_commit。" \
  "- 审阅 PR：$pr_url。" \
  "- 同步分支：$sync_branch；使用普通 push，未强制覆盖远端历史。" \
  '- 日志及变更摘要保存在 Actions artifact；尚未构建、发布或部署设备。'
printf 'Review PR: %s\n' "$pr_url"
