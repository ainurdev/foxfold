#!/usr/bin/env python3
"""Check how run-firefox.py hides and restores files, on made-up temporary folders only."""

import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SPEC = importlib.util.spec_from_file_location("run_firefox", Path(__file__).with_name("run-firefox.py"))
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


class SetAside(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="foxfold-runner-")
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.config, self.ipc, self.snapshots, self.home = self.paths = [
            root / "config/workspaces.json", root / "ipc", root / "snapshots", root / "home"]
        self.config.parent.mkdir()
        self.config.write_text("original")
        for path in (self.ipc, self.snapshots):
            path.mkdir()
            (path / "keep.txt").write_text("original " + path.name)

    def assert_original(self):
        self.assertEqual(self.config.read_text(), "original")
        for path in (self.ipc, self.snapshots):
            self.assertEqual([item.name for item in path.iterdir()], ["keep.txt"])
            self.assertEqual((path / "keep.txt").read_text(), "original " + path.name)
        self.assertFalse(self.home.exists())
        self.assertEqual([path for path in self.config.parent.parent.rglob("*.aside")], [])

    def write_test_data(self):
        self.config.write_text("from the test")
        for path in (self.ipc, self.home):
            path.mkdir()
            (path / "test.txt").write_text("from the test")

    def test_restores_after_a_run(self):
        with RUNNER.set_aside(self.paths):
            self.assertFalse(any(path.exists() for path in self.paths))
            self.write_test_data()
        self.assert_original()

    def test_restores_when_the_run_stops(self):
        with self.assertRaises(SystemExit), RUNNER.set_aside(self.paths):
            self.write_test_data()
            raise SystemExit("a check failed")
        self.assert_original()

    def test_failed_move_deletes_no_original(self):
        rename = Path.rename
        for blocked in (self.config, self.ipc, self.snapshots):
            def fail(path, target, blocked=blocked):
                if path == blocked:
                    raise PermissionError("made-up failure")
                return rename(path, target)

            with self.subTest(blocked=blocked.name), mock.patch.object(Path, "rename", fail):
                with self.assertRaises(PermissionError), RUNNER.set_aside(self.paths):
                    self.fail("the run must not start")
            self.assert_original()

    def test_failed_restore_keeps_the_original_and_goes_on(self):
        rename, kept = Path.rename, self.ipc.with_name("ipc.aside")

        def fail(path, target):
            if path == kept:
                raise PermissionError("made-up failure")
            return rename(path, target)

        with mock.patch.object(Path, "rename", fail):
            with self.assertRaisesRegex(SystemExit, "ipc.aside"), RUNNER.set_aside(self.paths):
                self.write_test_data()
        self.assertEqual((kept / "keep.txt").read_text(), "original ipc")
        kept.rename(self.ipc)
        self.assert_original()

    def test_refuses_a_link_or_an_old_copy(self):
        self.home.symlink_to(self.ipc, target_is_directory=True)
        with self.assertRaises(SystemExit), RUNNER.set_aside(self.paths):
            self.fail("the run must not start")
        self.home.unlink()
        old = self.ipc.with_name("ipc.aside")
        old.mkdir()
        with self.assertRaises(SystemExit), RUNNER.set_aside(self.paths):
            self.fail("the run must not start")
        self.assertTrue(old.is_dir())
        old.rmdir()
        self.assert_original()


if __name__ == "__main__":
    unittest.main()
