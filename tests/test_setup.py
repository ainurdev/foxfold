"""Offline tests for profile setup and the install contract. Only temporary directories and in-memory ZIPs."""

import hashlib
import io
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile


ROOT = Path(__file__).resolve().parents[1]
loader = runpy.run_path(str(ROOT / "bin/setup-sine"))


def archive(name):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as package:
        package.writestr(name, "fixture")
    return data.getvalue()


class SetupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.profile = Path(tmp.name)
        self.chrome = self.profile / "chrome"
        self.responses = [archive("utils/chrome.manifest"), archive("JS/sine.sys.mjs")]
        releases = [(repo, tag, asset, hashlib.sha256(data).hexdigest())
                    for (repo, tag, asset, _), data in zip(loader["RELEASES"], self.responses)]
        mock = patch.dict(loader["download"].__globals__, RELEASES=releases)
        mock.start()
        self.addCleanup(mock.stop)
        request = patch("urllib.request.urlopen", side_effect=[io.BytesIO(d) for d in self.responses])
        self.fetch = request.start()
        self.addCleanup(request.stop)

    def test_setup_preserves_existing_files_and_repeated_setup_is_offline(self):
        self.chrome.mkdir()
        custom = self.chrome / "userChrome.css"
        custom.write_text("custom")
        loader["setup"](self.profile)
        loader["setup"](self.profile)
        self.assertEqual(self.fetch.call_count, 2)
        self.assertTrue((self.chrome / "utils/chrome.manifest").is_file())
        self.assertTrue((self.chrome / "JS/sine.sys.mjs").is_file())
        self.assertEqual(custom.read_text(), "custom")

    def test_rejects_bad_second_download_before_installing_first(self):
        self.fetch.side_effect = [io.BytesIO(self.responses[0]), io.BytesIO(b"wrong")]
        with self.assertRaisesRegex(SystemExit, "SHA-256"):
            loader["setup"](self.profile)
        self.assertFalse(self.chrome.exists())

    def test_refuses_partial_install(self):
        (self.chrome / "utils").mkdir(parents=True)
        with self.assertRaisesRegex(SystemExit, "overwrite"):
            loader["setup"](self.profile)
        self.fetch.assert_not_called()

    def test_checks_the_profiles_own_browser_hook(self):
        (self.profile / "compatibility.ini").write_text(
            f"[Compatibility]\nLastPlatformDir={self.profile}\n")
        with self.assertRaisesRegex(SystemExit, "startup hook"):
            loader["check_hook"](self.profile)
        (self.profile / "config.js").write_text("chrome://userscripts/content/sine.sys.mjs")
        loader["check_hook"](self.profile)


class InstallContractTests(unittest.TestCase):
    """Names that existing profiles and the website's install commands rely on."""

    entry = json.loads((ROOT / "mod.entry.json").read_text())

    def test_foxfold_keeps_its_technical_id_and_payload_paths(self):
        self.assertEqual(self.entry["name"], "Foxfold")
        self.assertEqual(self.entry["homepage"], "https://github.com/ainurdev/foxfold")
        self.assertEqual(self.entry["id"], "sine-workspaces")
        for path in (self.entry["style"]["chrome"], self.entry["chromeManifest"],
                     *("src/" + name for name in self.entry["scripts"]["src"])):
            self.assertTrue((ROOT / "mod" / path).is_file(), path)
        self.assertEqual((ROOT / "mod/sine-chrome.manifest").read_text().split(),
                         ["content", "sine-workspaces", "./"])
        # A shipped config would replace the user's workspaces on Windows.
        self.assertFalse((ROOT / "mod/config").exists())

    def test_update_replaces_the_old_entry_and_keeps_other_mods(self):
        merge = '. + {"sine-workspaces": $entry}'
        self.assertIn(merge, (ROOT / "deploy.sh").read_text())
        before = {"other": {"enabled": False}, "sine-workspaces": {"name": "Sine Workspaces"}}
        result = subprocess.run(["jq", "--argjson", "entry", json.dumps(self.entry), merge],
                                input=json.dumps(before), capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(result.stdout),
                         {"other": {"enabled": False}, "sine-workspaces": self.entry})


if __name__ == "__main__":
    unittest.main()
