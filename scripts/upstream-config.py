#!/usr/bin/env python3
"""Read the whitelisted upstream identity shared by both subtree workflows."""
import argparse
import json
import re
from pathlib import Path

COMPONENTS = {
    "player": {
        "config": "config/garlic-upstream.json",
        "name": "Garlic Player",
        "repository": "https://github.com/garlic-signage/garlic-player.git",
        "prefix": "player",
        "syncBranch": "automation/garlic-upstream",
    },
    "launcher": {
        "config": "config/launcher-upstream.json",
        "name": "Garlic Launcher",
        "repository": "https://github.com/garlic-signage/garlic-launcher.git",
        "prefix": "launcher",
        "syncBranch": "automation/launcher-upstream",
    },
}


def read_config(root: Path, component: str) -> list[str]:
    identity = COMPONENTS[component]
    config = json.loads((root / identity["config"]).read_text(encoding="utf-8"))
    expected = {"schemaVersion": 1, "branch": "master"}
    expected.update({key: identity[key] for key in ("repository", "prefix", "syncBranch")})
    for key, value in expected.items():
        if config.get(key) != value:
            raise ValueError(f"Unexpected {key}: review the sync source and paths before changing them")
    for key in ("baselineCommit", "lastSyncedCommit"):
        if not isinstance(config.get(key), str) or not re.fullmatch(r"[0-9a-f]{40}", config[key]):
            raise ValueError(f"{key} must contain the exact imported upstream SHA")
    return [config[key] for key in ("repository", "branch", "prefix", "syncBranch", "baselineCommit", "lastSyncedCommit")]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("component", choices=COMPONENTS)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--identity", action="store_true", help="print only config path and display name")
    args = parser.parse_args()
    if args.identity:
        print(COMPONENTS[args.component]["config"])
        print(COMPONENTS[args.component]["name"])
    else:
        try:
            print("\n".join(read_config(args.root, args.component)))
        except (ValueError, OSError) as error:
            parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
