"""Exercise real Git diffs, 3-way merges and the PR path boundary without network access."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("upstream_config", ROOT / "scripts/upstream-config.py")
SYNC = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SYNC)


class Configuration(unittest.TestCase):
    def test_only_core_is_tracked(self):
        config = SYNC.read_config(ROOT)
        self.assertEqual("src/core", config["source"])
        self.assertEqual("player/src/core", config["prefix"])
        self.assertEqual("automation/player-cpp-core", config["syncBranch"])
        workflows = ROOT / ".github/workflows"
        self.assertEqual(["sync-garlic-upstream.yml"], [p.name for p in workflows.glob("sync-*.yml")])
        self.assertEqual([ROOT / SYNC.CONFIG], list((ROOT / "config").glob("*-upstream.json")))
        for name in ("launcher", "manager", "player"):
            self.assertTrue((workflows / f"build-{name}.yml").is_file())

    def test_reject_redirected_sources_and_invalid_commits(self):
        original = SYNC.read_config(ROOT)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "config").mkdir()
            for key, value in [("repository", "https://example.com/other"), ("branch", "main"),
                               ("prefix", "player"), ("source", "../launcher"), ("syncBranch", "main"),
                               ("baselineCommit", "b" * 40), ("lastSyncedCommit", "A" * 40),
                               ("lastSyncedCommit", "b" * 40 + "\n"), ("lastSyncedCommit", "HEAD")]:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    (root / SYNC.CONFIG).write_text(json.dumps({**original, key: value}), encoding="utf-8")
                    SYNC.read_config(root)

    def test_allow_only_cpp(self):
        for name in ("a.cpp", "include/a.hpp", "native/foo.h", "common/version.cpp.in"):
            self.assertTrue(SYNC.is_cpp("src/core/" + name, "src/core"))
        for name in ("src/core/../x.cpp", "src/core/.git/x.hpp", "src/corex/a.cpp", "src/core/k.kt",
                     "src/core/test.java", "src/core/CMakeLists.txt", "src/player-ui/android/native/jni.cpp",
                     "src/core/ports/x.cmake", "src/core/a.cpp.sh", "src/core/a\\b.cpp"):
            self.assertFalse(SYNC.is_cpp(name, "src/core"))


class ScopedMerge(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "repo"
        self.root.mkdir()
        self.out = self.root.parent / "logs"
        self.git("init", "-q", "-b", "upstream")
        self.git("config", "user.name", "fixture")
        self.git("config", "user.email", "fixture@example.com")
        self.git("config", "core.autocrlf", "false")
        self.git("config", "commit.gpgsign", "false")
        self.original = "int source = 1;\n" + "// padding\n" * 10 + "int local = 1;\n"
        self.write("src/core/runtime.cpp", self.original)
        self.write("src/core/old.hpp", "old")
        self.old = self.commit()

    def git(self, *args):
        return SYNC.git(self.root, *args).decode().strip()

    def write(self, path, data):
        file = self.root / path
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_bytes(data.encode())

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def fork(self):
        current = self.commit()
        self.git("switch", "-q", "--orphan", "main")
        self.write(SYNC.CONFIG, json.dumps({**SYNC.IDENTITY, "lastSyncedCommit": self.old, "lastSyncedAt": None}))
        self.write("player/src/core/runtime.cpp", self.original.replace("local = 1", "local = 2"))
        self.write("player/src/core/old.hpp", "old")
        for path in ("player/src/player-ui/android/native/jni.cpp", "player/src/player-ui/android/Player.kt",
                     "launcher/Main.kt", "windows-manager/src/main.rs", "player/src/core/CMakeLists.txt"):
            self.write(path, "LoopWall")
        self.base = self.commit()
        return current

    def test_preserves_local_edits_and_scopes_cross_directory_moves(self):
        self.write("src/core/runtime.cpp", self.original.replace("source = 1", "source = 3"))
        self.write("src/core/added.hpp", "new")
        self.write("src/core/CMakeLists.txt", "custom build")
        self.write("src/player-ui/android/native/jni.cpp", "jni")
        self.write("src/player-ui/android/Player.kt", "android")
        self.write("src/core/extra.kt", "core")
        self.write("launcher/Main.kt", "launcher")
        self.write("windows-manager/src/main.rs", "manager")
        self.git("mv", "src/core/old.hpp", "src/player-ui/moved.hpp")
        current = self.fork()
        self.assertTrue(SYNC.prepare(self.root, current, self.out))
        head = self.commit()
        SYNC.verify(self.root, self.base, head)
        self.assertEqual({path for path, _ in SYNC.diff(self.root, self.base, head)},
                         {SYNC.CONFIG, "player/src/core/" + "added.hpp", "player/src/core/old.hpp",
                          "player/src/core/runtime.cpp"})
        content = (self.root / "player/src/core/runtime.cpp").read_text()
        self.assertIn("source = 3", content)
        self.assertIn("local = 2", content)
        self.assertEqual(current, SYNC.read_config(self.root)["lastSyncedCommit"])
        self.assertFalse(SYNC.prepare(self.root, current, self.out))

    def test_no_change_for_ui_or_build_files(self):
        self.write("src/player-ui/android/Player.kt", "upstream")
        self.write("src/core/vcpkg.json", "{}")
        current = self.fork()
        self.assertFalse(SYNC.prepare(self.root, current, self.out))
        self.assertEqual("", self.git("status", "--porcelain"))
        self.assertEqual(self.old, SYNC.read_config(self.root)["lastSyncedCommit"])
        self.assertIn("vcpkg.json", (self.out / "excluded-core-paths.json").read_text())

    def test_overlapping_change_stops_for_review(self):
        self.write("src/core/runtime.cpp", self.original.replace("local = 1", "local = 4"))
        current = self.fork()
        with self.assertRaises(subprocess.CalledProcessError):
            SYNC.prepare(self.root, current, self.out)
        self.assertTrue(self.git("ls-files", "--unmerged"))
        self.assertEqual(self.old, SYNC.read_config(self.root)["lastSyncedCommit"])

    def test_existing_review_branch_is_checked_as_a_whole(self):
        self.write("src/core/added.cpp", "new")
        self.fork()
        self.write("launcher/Main.kt", "change outside core")
        with self.assertRaisesRegex(ValueError, "Out-of-scope"):
            SYNC.verify(self.root, self.base, self.commit())

    def test_nonregular_or_executable_files_are_refused(self):
        for mode in (b"120000", b"160000", b"100755"):
            with self.assertRaisesRegex(ValueError, "mode"):
                SYNC.regular_file("src/core/foo.cpp", {b"000000", mode})


if __name__ == "__main__":
    unittest.main()
