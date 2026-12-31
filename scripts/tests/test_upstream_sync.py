"""Run the production sync script against isolated local Git remotes and a fake gh."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
CONFIG = "config/garlic-upstream.json"
BRANCH = "automation/player-cpp-core"


@unittest.skipUnless(shutil.which("bash") and shutil.which("python3"), "requires bash and python3")
class SyncFlow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.source = self.base / "source"
        self.main = self.base / "main"
        self.origin = self.base / "origin.git"
        self.tools = self.base / "bin"
        self.tools.mkdir()
        self.ghlog = self.base / "gh.log"
        self.ghlog.touch()
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("GIT_", "GITHUB_", "GH_", "SYNC_"))}
        self.env.update({
            "PATH": str(self.tools) + os.pathsep + self.env["PATH"],
            "GIT_ALLOW_PROTOCOL": "file", "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": (self.base / "empty.gitconfig").as_posix(),
            "GIT_AUTHOR_NAME": "Fixture", "GIT_AUTHOR_EMAIL": "fixture@example.org",
            "GIT_COMMITTER_NAME": "Fixture", "GIT_COMMITTER_EMAIL": "fixture@example.org",
            "GITHUB_REPOSITORY": "fixture/project", "GH_LOG": self.ghlog.as_posix(),
            "GITHUB_EVENT_NAME": "schedule",
        })
        gh = self.tools / "gh"
        gh.write_bytes(b"""#!/usr/bin/env bash
set -eu
echo "$*" >> "$GH_LOG"
case "$1 $2" in
  "api --method") echo "$OPEN_PR";;
  "pr create") echo "https://example.org/review/1";;
  "pr edit") exit 0;;
  *) exit 1;;
esac
""")
        gh.chmod(0o755)
        self.git(self.base, "init", "-b", "master", "source")
        self.git(self.base, "init", "-b", "main", "main")
        self.git(self.base, "init", "--bare", "-b", "main", "origin.git")
        first = self.commit(self.source, {"src/core/base.cpp": "int before;\n"})
        self.config = json.loads((ROOT / CONFIG).read_bytes())
        self.config["lastSyncedCommit"] = first
        self.commit(self.main, {
            CONFIG: json.dumps(self.config),
            "player/src/core/base.cpp": "int before;\n",
            "player/src/core/CMakeLists.txt": "local\n",
            **{p: (ROOT / p).read_text(encoding="utf-8")
               for p in ("scripts/upstream-config.py", "scripts/sync-garlic-upstream.sh")},
        })
        self.git(self.main, "push", self.origin.as_posix(), "main")
        self.counter = 0

    def git(self, cwd, *args):
        proc = subprocess.run(["git", *args], cwd=cwd, env=self.env, capture_output=True)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode(errors="replace"))
        return proc.stdout.decode().strip()

    def commit(self, cwd, changes):
        for path, text in changes.items():
            dest = cwd / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(text.encode())
        self.git(cwd, "add", ".")
        self.git(cwd, "commit", "-m", "fixture")
        return self.git(cwd, "rev-parse", "HEAD")

    def sync(self, pr="", success=True):
        self.counter += 1
        checkout = self.base / f"checkout{self.counter}"
        out = self.base / f"out{self.counter}"
        self.git(self.base, "clone", self.origin.as_posix(), checkout.name)
        self.git(checkout, "config", f"url.{self.source.as_uri()}.insteadOf", self.config["repository"])
        env = dict(self.env, OPEN_PR=pr, SYNC_ARTIFACT_DIR=out.as_posix(),
                   GITHUB_OUTPUT=(out / "output").as_posix(), GITHUB_SHA=self.git(checkout, "rev-parse", "HEAD"))
        proc = subprocess.run(["bash", "scripts/sync-garlic-upstream.sh"], cwd=checkout,
                              env=env, capture_output=True, timeout=60)
        log = (proc.stdout + proc.stderr).decode(errors="replace")
        self.assertEqual(proc.returncode == 0, success, log)
        return out, log

    def test_real_script_skips_ui_and_only_proposes_core_for_review(self):
        self.sync()
        self.commit(self.source, {"src/player-ui/Android.kt": "UI\n",
                                  "src/core/CMakeLists.txt": "upstream\n"})
        self.sync()
        self.assertEqual(self.ghlog.read_text(encoding="utf-8"), "")
        self.assertEqual(self.git(self.origin, "branch", "--format=%(refname:short)"), "main")
        self.commit(self.source, {"src/core/base.cpp": "int after;\n", "src/core/added.hpp": "// header\n",
                                  "src/player-ui/jni.cpp": "JNI\n", "src/core/stray.kt": "Kotlin\n"})
        out, _ = self.sync()
        tip = self.git(self.origin, "rev-parse", BRANCH)
        self.assertEqual((out / "output").read_text().strip(), "review=" + tip)
        changes = self.git(self.origin, "diff", "--name-only", "main", tip).splitlines()
        self.assertEqual(changes, [CONFIG, "player/src/core/added.hpp", "player/src/core/base.cpp"])
        self.assertEqual(self.git(self.origin, "show", f"{tip}:player/src/core/base.cpp"), "int after;")
        self.assertEqual(self.git(self.origin, "show", f"{tip}:player/src/core/CMakeLists.txt"), "local")
        out, _ = self.sync("1")
        self.assertFalse((out / "output").exists())
        self.assertEqual(self.ghlog.read_text(encoding="utf-8").count("pr create"), 1)
        self.assertNotIn("pr edit", self.ghlog.read_text(encoding="utf-8"))
        self.commit(self.source, {"src/core/base.cpp": "int next;\n"})
        self.commit(self.main, {"launcher/local.kt": "local\n"})
        self.git(self.main, "push", self.origin.as_posix(), "main")
        out, _ = self.sync("1")
        new_tip = self.git(self.origin, "rev-parse", BRANCH)
        self.assertNotEqual(tip, new_tip)
        self.assertIn("pr edit 1", self.ghlog.read_text(encoding="utf-8"))
        self.git(self.origin, "merge-base", "--is-ancestor", "main", new_tip)
        self.assertEqual((out / "output").read_text().strip(), "review=" + new_tip)

    def test_existing_review_with_out_of_scope_change_stops_before_push(self):
        self.git(self.main, "switch", "-c", BRANCH)
        tip = self.commit(self.main, {"launcher/unrelated.kt": "other\n"})
        self.git(self.main, "push", self.origin.as_posix(), BRANCH)
        self.commit(self.source, {"src/core/base.cpp": "int next;\n"})
        out, log = self.sync("1", success=False)
        self.assertIn("Out-of-scope change", log)
        self.assertTrue((out / "status.txt").is_file())
        self.assertEqual(self.git(self.origin, "rev-parse", BRANCH), tip)
        self.assertEqual(self.ghlog.read_text(encoding="utf-8"), "")
