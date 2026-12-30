"""Offline fixtures for the two isolated, whitelisted upstream identities."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).resolve().parents[1] / "upstream-config.py"
SPEC = importlib.util.spec_from_file_location("upstream_config", MODULE_PATH)
CONFIG = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CONFIG)


class UpstreamConfigFixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="loopwall-upstream-fixture-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "config").mkdir()
        for component, identity in CONFIG.COMPONENTS.items():
            value = {key: identity[key] for key in ("repository", "prefix", "syncBranch")}
            value.update(schemaVersion=1, branch="master", baselineCommit="a" * 40,
                         lastSyncedCommit="a" * 40, lastSyncedAt=None)
            self.write(component, value)

    def read(self, component):
        return json.loads((self.root / CONFIG.COMPONENTS[component]["config"]).read_text(encoding="utf-8"))

    def write(self, component, value):
        (self.root / CONFIG.COMPONENTS[component]["config"]).write_text(json.dumps(value), encoding="utf-8")

    def test_player_and_launcher_have_separate_sources_prefixes_and_branches(self):
        player = CONFIG.read_config(self.root, "player")
        launcher = CONFIG.read_config(self.root, "launcher")
        self.assertEqual(player[:4], ["https://github.com/garlic-signage/garlic-player.git",
                                     "master", "player", "automation/garlic-upstream"])
        self.assertEqual(launcher[:4], ["https://github.com/garlic-signage/garlic-launcher.git",
                                       "master", "launcher", "automation/launcher-upstream"])

    def test_advancing_launcher_does_not_advance_player(self):
        launcher = self.read("launcher")
        launcher["lastSyncedCommit"] = "b" * 40
        self.write("launcher", launcher)
        self.assertEqual(CONFIG.read_config(self.root, "launcher")[5], "b" * 40)
        self.assertEqual(CONFIG.read_config(self.root, "player")[5], "a" * 40)

    def test_cross_component_config_is_rejected(self):
        self.write("player", self.read("launcher"))
        with self.assertRaisesRegex(ValueError, "Unexpected repository"):
            CONFIG.read_config(self.root, "player")

    def test_redirected_repository_prefix_or_branch_is_rejected(self):
        for component in CONFIG.COMPONENTS:
            original = self.read(component)
            for key, value in [("repository", "https://example.com/other.git"),
                               ("prefix", "../other"), ("syncBranch", "main"),
                               ("branch", "other")]:
                with self.subTest(component=component, key=key):
                    self.write(component, {**original, key: value})
                    with self.assertRaisesRegex(ValueError, f"Unexpected {key}"):
                        CONFIG.read_config(self.root, component)
            self.write(component, original)

    def test_only_exact_lowercase_shas_are_accepted(self):
        for value in ["main", "a" * 39, "A" * 40, "a" * 40 + "\n", None]:
            with self.subTest(value=value):
                data = self.read("launcher")
                data["lastSyncedCommit"] = value
                self.write("launcher", data)
                with self.assertRaisesRegex(ValueError, "exact imported upstream SHA"):
                    CONFIG.read_config(self.root, "launcher")


if __name__ == "__main__":
    unittest.main()
