#!/usr/bin/env python3
"""One Android version sequence per package, shared by both workflow entry points."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

# First compatible builds after the original field installation (1003 / 20001083).
FIRST = {"launcher": 1004, "player": 1084}
# Keep the highest builds distributed outside Releases here even after Actions
# artifacts expire. This does not change which existing signed APKs we can verify.
DELIVERED = {"launcher": 1009, "player": 1090}  # Launcher: 52907915491; Player: 52937522447
BASE = {"launcher": "1.0.0-loopwall", "player": "2.0.0-loopwall"}
MAX_BUILD = {"launcher": 2100000000, "player": 2079999999}
VERSION = r"[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+)?\.([1-9][0-9]{0,9})"
ASSET = re.compile(rf"LoopWall-(Launcher|Player)-{VERSION}-(?:universal|arm64-v8a|armeabi-v7a|x86_64|x86)-(?:release|debug)\.apk")
SIGNED = re.compile(r"LoopWall-Android-L([0-9]{1,10})-P([0-9]{1,10})")


def build_number(product, version):
    match = re.fullmatch(VERSION, version)
    if not match or len(version) > 80 or int(match[1]) > MAX_BUILD[product]:
        raise ValueError(f"Invalid {product} version. Use {BASE[product]}.{FIRST[product]} or newer.")
    return int(match[1])


def history(releases, artifacts, repository_id, run_id):
    floors = {product: max(first - 1, DELIVERED[product]) for product, first in FIRST.items()}
    for release in releases:
        if release["draft"]:
            continue
        # Inspect every asset, including both ABIs in a paired Launcher release.
        for asset in release["assets"]:
            match = ASSET.fullmatch(asset["name"])
            if match:
                product = match[1].lower()
                floors[product] = max(floors[product], int(match[2]))
    for artifact in artifacts:
        match = SIGNED.fullmatch(artifact["name"])
        run = artifact.get("workflow_run") or {}
        if (not match or str(run.get("head_repository_id")) != repository_id
                or str(run.get("id")) == run_id):
            continue
        branch = run.get("head_branch") or ""
        if branch != "main" and not branch.startswith(("launcher-v", "player-v")):
            continue
        for i, product in enumerate(("launcher", "player"), 1):
            floors[product] = max(floors[product], int(match[i]))
    return floors


def plan(product, paired, version, player_version, ref, floors):
    if product not in FIRST or (product == "player" and paired):
        raise ValueError("Invalid product selection")
    if ref.startswith("refs/tags/"):
        prefix = f"refs/tags/{product}-v"
        if not ref.startswith(prefix):
            raise ValueError("Tag does not match the requested product")
        version = ref[len(prefix):]
        build_number(product, version)
    elif ref != "refs/heads/main":
        raise ValueError("Use main or the matching Android release tag")
    elif version:
        version = version.removeprefix("v")
        build_number(product, version)
    selected = {product: version}
    if paired:
        selected["player"] = player_version.removeprefix("v")
        if player_version:
            build_number("player", selected["player"])
    elif player_version:
        raise ValueError("A paired Player version requires build_paired_player")
    result = {"launcher": "", "player": ""}
    numbers = {"launcher": 0, "player": 0}
    for kind, requested in selected.items():
        value = requested or f"{BASE[kind]}.{floors[kind] + 1}"
        number = build_number(kind, value)
        if number <= floors[kind]:
            raise ValueError(f"{kind} build {number} must be greater than {floors[kind]}")
        result[kind] = value
        numbers[kind] = number
    result["artifact"] = f"LoopWall-Android-L{numbers['launcher']}-P{numbers['player']}"
    result["tag"] = f"{product}-v{result[product]}"
    targets = ["universal"] if result["launcher"] else []
    if result["player"]:
        targets += ["arm64-v8a", "armeabi-v7a"]
    result["targets"] = json.dumps(targets)
    return result


def github_pages(route):
    data = subprocess.check_output(["gh", "api", "--paginate", "--slurp",
                                    f"repos/{os.environ['GITHUB_REPOSITORY']}/{route}?per_page=100"])
    pages = json.loads(data)
    if not isinstance(pages, list) or not pages:
        raise ValueError("Could not read GitHub build history")
    return pages


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--local", choices=FIRST, help="Print local build default without GitHub access")
    args = parser.parse_args()
    if args.local:
        print(f"{BASE[args.local]}.{FIRST[args.local]}")
        return
    releases = [r for page in github_pages("releases") for r in page]
    artifacts = [a for page in github_pages("actions/artifacts") for a in page["artifacts"]]
    floors = history(releases, artifacts, os.environ["GITHUB_REPOSITORY_ID"], os.environ["GITHUB_RUN_ID"])
    product = os.environ["PRODUCT"]
    selected = plan(product, os.environ.get("PAIRED") == "true", os.environ.get("INPUT_VERSION", ""),
                    os.environ.get("INPUT_PLAYER_VERSION", ""), os.environ["GITHUB_REF"], floors)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
        for key, value in selected.items():
            print(f"{key}={value}", file=output)
    print("Previous builds:", floors, "Selected:", selected)


if __name__ == "__main__":
    main()
