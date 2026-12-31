#!/usr/bin/env python3
"""Prepare a scoped, three-way C++ update in a disposable checkout."""
import argparse
import datetime
import json
from pathlib import Path
import re
import subprocess
import sys

CONFIG = "config/garlic-upstream.json"
SOURCE = "src/core"
PREFIX = f"player/{SOURCE}"
IDENTITY = {
    "schemaVersion": 2,
    "repository": "https://github.com/garlic-signage/garlic-player.git",
    "branch": "master",
    "source": SOURCE,
    "prefix": PREFIX,
    "syncBranch": "automation/player-cpp-core",
    "baselineCommit": "755856e2a203fecab9d7a3f4f25f019facd63c98",
}
EXTENSIONS = (".cpp", ".cc", ".cxx", ".hpp", ".hh", ".h", ".hxx", ".inl", ".ipp", ".cpp.in", ".hpp.in")


def git(root, *args, data=None):
    return subprocess.run(["git", *args], cwd=root, input=data, stdout=subprocess.PIPE, check=True).stdout


def sha(value):
    if not isinstance(value, str) or not re.fullmatch("[0-9a-f]{40}", value):
        raise ValueError("Expected an exact lowercase commit SHA")
    return value


def read_config(root, revision=None):
    data = git(root, "show", f"{sha(revision)}:{CONFIG}") if revision else (root / CONFIG).read_bytes()
    config = json.loads(data)
    if set(config) != {*IDENTITY, "lastSyncedCommit", "lastSyncedAt"}:
        raise ValueError("Unexpected configuration keys")
    for key, value in IDENTITY.items():
        if config[key] != value:
            raise ValueError(f"Unexpected {key}")
    sha(config["lastSyncedCommit"])
    if config["lastSyncedAt"] is not None:
        datetime.datetime.strptime(config["lastSyncedAt"], "%Y-%m-%dT%H:%M:%SZ")
    return config


def is_cpp(path, directory):
    if not path.startswith(directory + "/") or not path.endswith(EXTENSIONS):
        return False
    return all(re.fullmatch(r"[a-zA-Z0-9_+-][a-zA-Z0-9_.+-]*", part)
               for part in path[len(directory) + 1:].split("/"))


def diff(root, before, after, *paths):
    raw = git(root, "diff", "--raw", "-z", "--no-renames", "--no-ext-diff", "--no-textconv",
              sha(before), sha(after), "--", *paths)
    fields = iter(raw.rstrip(b"\0").split(b"\0") if raw else [])
    for info in fields:
        old, new = info[1:].split()[:2]
        yield next(fields).decode("utf-8"), {old, new}


def regular_file(path, modes):
    if modes - {b"000000", b"100644"}:
        raise ValueError(f"Unexpected file mode for {path!r}")


def verify(root, base, commit):
    """Check the complete proposed change again, including any existing PR branch."""
    read_config(root, base)
    read_config(root, commit)
    for path, modes in diff(root, base, commit):
        if path != CONFIG and not is_cpp(path, PREFIX):
            raise ValueError(f"Out-of-scope change: {path!r}")
        regular_file(path, modes)


def prepare(root, current, output):
    """Leave an unchanged index for upstream changes outside our C++ sources."""
    if git(root, "status", "--porcelain"):
        raise ValueError("Use a clean disposable clone")
    config = read_config(root)
    previous = config["lastSyncedCommit"]
    git(root, "merge-base", "--is-ancestor", sha(previous), sha(current))
    sources, skipped = [], []
    for path, modes in diff(root, previous, current, SOURCE):
        if is_cpp(path, SOURCE):
            regular_file(path, modes)
            sources.append(path)
        else:
            skipped.append(path)
    output.mkdir(parents=True, exist_ok=True)
    (output / "excluded-core-paths.json").write_text(json.dumps(skipped, indent=2) + "\n", encoding="utf-8")
    if not sources:
        print("No C++ source changes. Skipped core paths:", len(skipped))
        return False
    # Disable rename detection so moves across the boundary become a scoped add or delete.
    patch = git(root, "diff", "--full-index", "--binary", "--no-renames", "--no-ext-diff",
                "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", previous, current, "--", *sources)
    (output / "upstream-core.patch").write_bytes(patch)
    git(root, "apply", "--3way", "--index", "--directory=player", "--whitespace=nowarn", "-", data=patch)
    config["lastSyncedCommit"] = current
    config["lastSyncedAt"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    (root / CONFIG).write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    git(root, "add", "--", CONFIG)
    print("Applied C++ source changes:", len(sources), "Skipped core paths:", len(skipped))
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("identity")
    apply = sub.add_parser("prepare")
    apply.add_argument("commit")
    apply.add_argument("artifacts", type=Path)
    check = sub.add_parser("verify")
    check.add_argument("base")
    check.add_argument("commit")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    if args.command == "identity":
        # Bash reads the four fields with mapfile, including on Windows.
        sys.stdout.reconfigure(newline="\n")
        config = read_config(root)
        for key in ("repository", "branch", "syncBranch", "lastSyncedCommit"):
            print(config[key])
    elif args.command == "prepare":
        prepare(root, args.commit, args.artifacts)
    else:
        verify(root, args.base, args.commit)


if __name__ == "__main__":
    main()
