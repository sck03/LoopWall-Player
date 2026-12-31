#!/usr/bin/env bash
# Run in a clean, disposable checkout of main. Never execute imported code in this job.
set -Eeuo pipefail
cd "$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)"
[[ -z $(git status --porcelain) ]] || { echo 'Use a clean disposable checkout.' >&2; exit 1; }
[[ -z ${SYNC_COMPONENT:-} ]] || { echo 'Component selection is no longer supported.' >&2; exit 1; }

artifact_dir=${SYNC_ARTIFACT_DIR:-$(mktemp -d)}
mkdir -p "$artifact_dir"
summary=${GITHUB_STEP_SUMMARY:-$artifact_dir/summary.md}
exec > >(tee -a "$artifact_dir/sync.log") 2>&1
stage=preflight
failed() {
  local code=$1
  if (( BASH_SUBSHELL > 0 )); then exit "$code"; fi
  trap - ERR
  set +e
  git status --short > "$artifact_dir/status.txt"
  git ls-files --unmerged > "$artifact_dir/unmerged.txt"
  git diff --binary --no-ext-diff > "$artifact_dir/worktree.patch"
  git diff --cached --binary --no-ext-diff > "$artifact_dir/index.patch"
  printf 'C++ 核心检查失败。阶段 %s，退出码 %s。请检查日志与差异文件。\n' "$stage" "$code" >> "$summary"
  exit "$code"
}
trap 'failed "$?"' ERR
fail() { printf '%s\n' "$*" >&2; return 1; }
bot() {
  git -c user.name='github-actions[bot]' \
      -c user.email='41898282+github-actions[bot]@users.noreply.github.com' "$@"
}
repository=${GITHUB_REPOSITORY:?Set GITHUB_REPOSITORY}
[[ $repository =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || fail 'Invalid repository'
base=$(git rev-parse HEAD)
[[ -z ${GITHUB_SHA:-} || $base == "$GITHUB_SHA" ]] || fail 'Unexpected base commit'
values=$(python3 scripts/upstream-config.py identity)
mapfile -t config <<< "$values"
source_url=${config[0]}
source_branch=${config[1]}
branch=${config[2]}
previous=${config[3]}

stage=fetch
git fetch --no-tags --no-recurse-submodules "$source_url" "$source_branch"
current=$(git rev-parse 'FETCH_HEAD^{commit}')
printf '%s\n' "$current" > "$artifact_dir/upstream-commit.txt"
if [[ $current == "$previous" ]]; then
  printf '已记录官方提交 %s。没有新的核心更新。\n' "$current" | tee -a "$summary"
  exit 0
fi
git fetch --no-tags --prune origin '+refs/heads/*:refs/remotes/origin/*'
[[ $(git rev-parse origin/main) == "$base" ]] || fail 'main changed during the check. Re-run on the latest commit.'
if git show-ref --verify --quiet "refs/heads/$branch"; then
  fail 'Local review branch already exists. Use a fresh checkout.'
fi
stage=prepare
if git show-ref --verify --quiet "refs/remotes/origin/$branch"; then
  tip=$(git rev-parse "origin/$branch")
  fork=$(git merge-base "$base" "$tip")
  python3 scripts/upstream-config.py verify "$fork" "$tip"
  git switch -c "$branch" "$tip"
  bot merge --no-edit "$base"
else
  git switch -c "$branch" "$base"
fi
python3 scripts/upstream-config.py prepare "$current" "$artifact_dir"
if ! git diff --cached --quiet; then
  bot commit -m "Update Player C++ core from ${current:0:12}"
fi
stage=verify
head=$(git rev-parse HEAD)
python3 scripts/upstream-config.py verify "$base" "$head"
[[ -z $(git status --porcelain) ]] || fail 'Unexpected local changes'
git diff --stat "$base" "$head" > "$artifact_dir/changes.txt"
if git diff --quiet "$base" "$head"; then
  echo '上游没有影响播放核心的 C++ 源码改动。已跳过提交和 PR。' | tee -a "$summary"
  exit 0
fi

stage=review
values=$(python3 scripts/upstream-config.py identity)
mapfile -t result <<< "$values"
recorded=${result[3]}
owner=${repository%%/*}
open_pr=$(gh api --method GET "repos/$repository/pulls" -f state=open \
  -f head="$owner:$branch" -f base=main --jq '.[0].number // empty')
if [[ -n $open_pr && ${tip:-} == "$head" && ${GITHUB_EVENT_NAME:-} == schedule ]]; then
  echo "C++ 核心更新已在 PR #$open_pr 等待审查。" | tee -a "$summary"
  exit 0
fi
cat > "$artifact_dir/pr-body.md" <<EOF
仅更新 player/src/core 中的 C++ 源文件、头文件及版本模板。同步记录位于 config/garlic-upstream.json。

- 起始提交 $previous
- 本次提交 $recorded
- [对比官方变更](${source_url%.git}/compare/$previous...$recorded)
- [检查 Android 两种 ARM 架构的编译和单元测试](https://github.com/$repository/actions/runs/${GITHUB_RUN_ID:-})

请检查 C++ 接口、日志中的冲突及 excluded-core-paths.json 中未同步的构建依赖，确认 JNI 兼容并完成试播后再合并。Kotlin、JNI 适配层、Launcher、管理器和构建脚本由 LoopWall 独立维护。
EOF
git push origin "HEAD:refs/heads/$branch"
title='更新 Player C++ 播放核心'
if [[ -n $open_pr ]]; then
  [[ $open_pr =~ ^[0-9]+$ ]] || fail 'Unexpected PR number'
  gh pr edit "$open_pr" --repo "$repository" --title "$title" --body-file "$artifact_dir/pr-body.md"
  url="https://github.com/$repository/pull/$open_pr"
else
  url=$(gh pr create --repo "$repository" --base main --head "$branch" \
    --title "$title" --body-file "$artifact_dir/pr-body.md")
fi
printf 'C++ 核心更新 %s 已提交审查。\n\n%s\n' "$recorded" "$url" >> "$summary"
if [[ -n ${GITHUB_OUTPUT:-} ]]; then printf 'review=%s\n' "$head" >> "$GITHUB_OUTPUT"; fi
