"""Offline tests for install.sh and install.ps1. Fake profiles, fake Firefox folders and stubbed downloads.

install.sh runs in a pseudo-terminal, fed through a pipe the way curl feeds it.
install.ps1 runs through Invoke-Expression in every PowerShell found here. A test
copy of each script carries the digests of the fixtures instead of Sine's.
"""

import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = os.name == "nt"
ENTRY = json.loads((ROOT / "mod.entry.json").read_text("utf-8"))
HOOK = 'ChromeUtils.importESModule("chrome://userscripts/content/sine.sys.mjs");\n'
PREFS = ('pref("general.config.filename", "config.js");\npref("general.config.obscure_value", 0);\n'
         'pref("general.config.sandbox_enabled", false);\n')
# Odd key order, a date, a big number and an escape that a JSON rewrite would change.
OTHER = '"other": {"updatedAt": "2025-01-02T03:04:05.600+01:00", "big": 12345678901234567890, "e": "\\u00e9}\\""}'
MANIFEST = "content userscripts ../JS/\ncontent sine ../sine-mods/\n"
SHELLS = [s for s in ("powershell", "pwsh") if shutil.which(s)]


def make_zip(files):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as package:
        for name, text in files.items():
            package.writestr(name, text)
    return data.getvalue()


def foxfold_files():
    files = {"foxfold-main/mod.entry.json": (ROOT / "mod.entry.json").read_bytes()}
    for path in sorted((ROOT / "mod").rglob("*")):
        if path.is_file():
            files["foxfold-main/" + path.relative_to(ROOT).as_posix()] = path.read_bytes()
    return files


def make_tar(files):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as package:
        for name, content in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(content)
            package.addfile(info, io.BytesIO(content))
    return data.getvalue()


def snapshot(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes() if p.is_file() else None
            for p in folder.rglob("*")}


class Scenarios:
    """What both installers must do. Subclasses say how to run one."""

    loader_lock = None

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        # resolve() matches the physical path the script prints on macOS.
        self.home = Path(tmp.name).resolve()
        self.app = self.home / "Fire fox"
        (self.app / "defaults").mkdir(parents=True)
        (self.app / "application.ini").write_text("[App]\n")
        self.pwned = self.home / "pwned"
        # A name that would run a command if anything evaluated it.
        self.profile = self.make_profile("Profilés $(touch pwned) `touch pwned` it's/ab12.default")
        self.other = self.make_profile("other")
        self.chrome = self.profile / "chrome"
        self.mods = self.chrome / "sine-mods"
        self.fixtures = self.home / "fixtures"
        self.fixtures.mkdir()
        self.fetched = self.home / "fetched"
        self.put("program.zip", make_zip({"config.js": HOOK, "defaults/pref/config-prefs.js": PREFS}))
        self.put("profile.zip", make_zip({"utils/chrome.manifest": MANIFEST}))
        self.put("engine.zip", make_zip({"JS/sine.sys.mjs": "sine", "JS/engine.json": "{}"}))
        self.put_foxfold(foxfold_files())
        self.make_script()

    def make_profile(self, name):
        profile = self.home / name
        profile.mkdir(parents=True)
        (profile / "prefs.js").write_text("user_pref('a', 1);\n")
        (profile / "compatibility.ini").write_text(
            f"[Compatibility]\nLastVersion=1\nLastPlatformDir={self.app}\nLastAppDir={self.app}\n", "utf-8")
        return profile

    def put(self, name, data):
        (self.fixtures / name).write_bytes(data)

    def script_text(self, name):
        text = (ROOT / name).read_text("ascii")
        for package in ("program", "profile", "engine"):
            digest = hashlib.sha256((self.fixtures / f"{package}.zip").read_bytes()).hexdigest()
            text, count = re.subn(rf"(?i)({package}_?sha256 ?= ?'?)[0-9a-f]{{64}}", rf"\g<1>{digest}", text)
            self.assertEqual(count, 1)
        return text

    def add_hook(self):
        (self.app / "defaults/pref").mkdir()
        (self.app / "config.js").write_text(HOOK)
        (self.app / "defaults/pref/config-prefs.js").write_text(PREFS)

    def add_sine(self):
        self.add_hook()
        for name, text in {"utils/chrome.manifest": "old loader", "JS/sine.sys.mjs": "old engine",
                           "sine-mods/other/style.css": "theirs", "sine-mods/mods.json": "{%s}" % OTHER,
                           "userChrome.css": "custom"}.items():
            path = self.chrome / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)

    def add_old_foxfold(self):
        self.add_sine()
        (self.mods / "mods.json").write_text(
            '{"sine-workspaces": {"name": "Sine Workspaces", "enabled": true}, %s}' % OTHER)
        old = self.mods / "sine-workspaces"
        (old / "config").mkdir(parents=True)
        (old / "gone.mjs").write_text("old")
        (old / "config/workspaces.json").write_text('{"mine": "é"}', "utf-8")
        (old / "config/extra.json").write_text("{}")

    def run_ok(self, *answers):
        code, out = self.run_script(*(answers or (str(self.profile), "y")))
        self.assertEqual(code, 0, out)
        self.assertIn("Foxfold is installed", out)
        self.check_installed()
        return out

    def run_unchanged(self, expected, *answers):
        """The run stops with this message and leaves every profile and Firefox alone."""
        before = [snapshot(p) for p in (self.profile, self.other, self.app)]
        code, out = self.run_script(*(answers or (str(self.profile), "y")))
        self.assertNotIn("Foxfold is installed", out)
        # Consoles wrap long lines, so compare without spaces.
        self.assertIn("".join(expected.split()), "".join(out.split()))
        self.assertEqual([snapshot(p) for p in (self.profile, self.other, self.app)], before, out)
        self.assertFalse(self.pwned.exists())
        return code, out

    def check_installed(self):
        dest = self.mods / "sine-workspaces"
        for name, data in foxfold_files().items():
            if "/mod/" in name:
                self.assertEqual((dest / name.split("/mod/")[1]).read_bytes(), data)
        self.assertEqual(json.loads((self.mods / "mods.json").read_text("utf-8"))["sine-workspaces"], ENTRY)
        self.assertIn("sine.sys.mjs", (self.app / "config.js").read_text())
        self.assertIn("config.js", (self.app / "defaults/pref/config-prefs.js").read_text())
        self.assertTrue((self.chrome / "utils/chrome.manifest").is_file())
        self.assertTrue((self.chrome / "JS/sine.sys.mjs").is_file())
        self.assertEqual((self.profile / "compatibility.ini").read_text("utf-8").count("InvalidateCaches=1"), 1)
        self.assertEqual(list(self.profile.glob(".foxfold-install*")), [])
        self.assertFalse(self.pwned.exists())

    def downloads(self):
        return self.fetched.read_text().split() if self.fetched.exists() else []

    # --- installs that work ---

    def test_fresh_firefox_gets_the_hook_the_loader_and_foxfold(self):
        other = snapshot(self.other)
        out = self.run_ok()
        self.assertEqual(len(self.downloads()), 4)
        self.assertIn("config.js", out)
        self.assertEqual(snapshot(self.other), other)
        self.assertFalse((self.profile / "foxfold-backups").exists())

    def test_existing_sine_is_kept_with_its_mods(self):
        self.add_sine()
        self.run_ok()
        self.assertEqual(len(self.downloads()), 1)
        self.assertEqual((self.chrome / "utils/chrome.manifest").read_text(), "old loader")
        self.assertEqual((self.chrome / "JS/sine.sys.mjs").read_text(), "old engine")
        self.assertEqual((self.chrome / "userChrome.css").read_text(), "custom")
        self.assertEqual((self.mods / "other/style.css").read_text(), "theirs")
        self.assertIn(OTHER, (self.mods / "mods.json").read_text("utf-8"))

    def test_update_keeps_config_and_saves_the_old_copy(self):
        self.add_old_foxfold()
        old = snapshot(self.mods / "sine-workspaces")
        old_list = (self.mods / "mods.json").read_bytes()
        self.run_ok()
        dest = self.mods / "sine-workspaces"
        self.assertEqual((dest / "config/workspaces.json").read_text("utf-8"), '{"mine": "é"}')
        self.assertTrue((dest / "config/extra.json").is_file())
        self.assertFalse((dest / "gone.mjs").exists())
        self.assertIn(OTHER, (self.mods / "mods.json").read_text("utf-8"))
        backup, = (self.profile / "foxfold-backups").iterdir()
        self.assertEqual(snapshot(backup / "sine-workspaces"), old)
        self.assertEqual((backup / "mods.json").read_bytes(), old_list)

    def test_running_twice_changes_nothing_else(self):
        self.run_ok()
        first = snapshot(self.chrome)
        app = snapshot(self.app)
        self.run_ok()
        self.assertEqual(snapshot(self.chrome), first)
        self.assertEqual(snapshot(self.app), app)

    def test_hook_lost_in_a_firefox_update_is_added_again(self):
        self.add_sine()
        shutil.rmtree(self.app / "defaults")
        (self.app / "config.js").unlink()
        self.run_ok()
        self.assertEqual((self.chrome / "JS/sine.sys.mjs").read_text(), "old engine")

    def test_a_sine_update_that_stopped_halfway_is_repaired(self):
        for missing, kept in (("utils", "JS/sine.sys.mjs"), ("JS", "utils/chrome.manifest")):
            with self.subTest(missing=missing):
                if not self.chrome.exists():
                    self.add_sine()
                (self.chrome / kept).write_text(MANIFEST)
                shutil.rmtree(self.chrome / missing)
                self.assertIn("repair Sine", self.run_ok())
                self.assertEqual((self.chrome / kept).read_text(), MANIFEST)
                self.assertIn(OTHER, (self.mods / "mods.json").read_text("utf-8"))

    def test_a_wrong_path_is_explained_and_asked_again(self):
        out = self.run_ok("relative/path", str(self.home / "missing"), str(self.app),
                          f'  "{self.profile}{os.sep}"  ', "y")
        for text in ("Paste the full path", "There is no folder", "isn't a used Firefox profile"):
            self.assertIn(text, out)

    # --- runs that must change nothing ---

    def test_cancelling(self):
        for answers in ([""], [str(self.profile), ""], [str(self.profile), "n"], [str(self.profile), "maybe"]):
            with self.subTest(answers=answers[1:]):
                self.run_unchanged("Cancelled. Nothing was changed.", *answers)
        self.assertEqual(self.downloads(), [])

    def test_a_download_that_fails_its_checksum(self):
        for name in ("program.zip", "profile.zip", "engine.zip"):
            with self.subTest(name=name):
                good = (self.fixtures / name).read_bytes()
                self.put(name, good + b"x")
                code, _ = self.run_unchanged(f"{name} doesn't match its published checksum")
                self.assertNotEqual(code, 0)
                self.put(name, good)

    def test_a_download_that_fails(self):
        for name in ("program.zip", "engine.zip", self.foxfold):
            with self.subTest(name=name):
                (self.fixtures / name).rename(self.fixtures / "away")
                code, _ = self.run_unchanged("The download failed. Nothing was changed.")
                self.assertNotEqual(code, 0)
                (self.fixtures / "away").rename(self.fixtures / name)

    def test_a_broken_or_wrong_foxfold_package(self):
        package = (self.fixtures / self.foxfold).read_bytes()
        self.put(self.foxfold, package[:len(package) // 2])
        self.run_unchanged("Nothing was changed.")
        files = foxfold_files()
        for change in ({"foxfold-main/mod/config/workspaces.json": b"{}"},
                       {"foxfold-main/mod.entry.json": b'{"id": "something-else"}'}):
            self.put_foxfold({**files, **change})
            self.run_unchanged("isn't a complete copy of Foxfold")

    def test_a_broken_mod_list(self):
        self.add_sine()
        for text in ("", "[]", '{"a": 1', '{"a" 1}', "null"):
            with self.subTest(text=text):
                (self.mods / "mods.json").write_text(text)
                self.run_unchanged("isn't valid JSON, so it was left alone")

    def test_another_startup_configuration(self):
        pref = self.app / "defaults/pref"
        pref.mkdir()
        (self.app / "config.js").write_text("// company settings\n")
        self.run_unchanged("already has a different startup configuration")
        (self.app / "config.js").unlink()
        (pref / "work.js").write_text('pref("general.config.filename", "work.cfg");\n')
        self.run_unchanged("already has a different startup configuration")
        self.assertEqual(self.downloads(), [])

    def test_another_script_loader(self):
        (self.chrome / "utils").mkdir(parents=True)
        (self.chrome / "utils/boot.sys.mjs").write_text("fx-autoconfig")
        self.run_unchanged("already has a utils or JS folder")
        (self.chrome / "utils/chrome.manifest").write_text("content userscripts ../JS/\n")
        self.run_unchanged("already has a utils or JS folder")
        shutil.rmtree(self.chrome / "utils")
        (self.chrome / "JS").mkdir()
        (self.chrome / "JS/mine.uc.js").write_text("mine")
        self.run_unchanged("already has a utils or JS folder")
        self.assertEqual(self.downloads(), [])

    def test_a_profile_without_its_firefox(self):
        (self.app / "application.ini").unlink()
        self.run_unchanged("Can't find the Firefox that uses this profile", str(self.profile), "")

    def test_a_redirected_folder(self):
        real = self.home / "elsewhere"
        real.mkdir()
        self.chrome.mkdir()
        try:
            self.mods.symlink_to(real, target_is_directory=True)
        except OSError:
            self.skipTest("links need a privilege here")
        self.run_unchanged("is a link to somewhere else", str(self.profile), "")

    def test_firefox_is_open(self):
        with self.hold_lock():
            self.run_unchanged("Firefox is using this profile", str(self.profile), "", "q")
        self.assertEqual(self.downloads(), [])
        # The files Firefox leaves behind must not count as open.
        self.run_ok()

    def test_input_that_ends_early(self):
        self.run_unchanged("Cancelled", str(self.profile))
        with self.hold_lock():
            self.run_unchanged("Cancelled", str(self.profile))

    def test_half_a_script_does_nothing(self):
        text = self.script.read_text("utf-8")
        for part in (0.5, 0.9, 0.98):
            self.script.write_text(text[:int(len(text) * part)], "utf-8")
            before = [snapshot(p) for p in (self.profile, self.app)]
            _, out = self.run_script(str(self.profile), "y")
            self.assertNotIn("Open about:profiles", out)
            self.assertEqual([snapshot(p) for p in (self.profile, self.app)], before)
            self.assertEqual(self.downloads(), [])


@unittest.skipIf(WINDOWS, "install.sh is for Linux and macOS")
class ShellTests(Scenarios, unittest.TestCase):
    foxfold = "main.tar.gz"
    # macOS runs the piped script with its own bash 3.2.
    bash = os.environ.get("TEST_BASH") or ("/bin/bash" if sys.platform == "darwin" else "bash")

    def put_foxfold(self, files):
        self.put("main.tar.gz", make_tar(files))

    def make_script(self):
        self.script = self.home / "install.sh"
        self.script.write_text(self.script_text("install.sh"))
        self.bin = self.home / "bin"
        self.bin.mkdir()
        self.stub("curl", f'''
while [ $# -gt 1 ]; do [ "$1" != -o ] || out=$2; shift; done
case "$1" in https://github.com/*) ;; *) exit 3 ;; esac
echo "$1" >> '{self.fetched}'
cp '{self.fixtures}'/"${{1##*/}}" "$out" 2>/dev/null || exit 22
''')
        self.stub("sudo", "echo UNEXPECTED SUDO; exit 1")

    def stub(self, name, body):
        path = self.bin / name
        path.write_text(f"#!/bin/sh\n{body}\n")
        path.chmod(0o755)

    def run_script(self, *answers, on_text=None):
        import pty
        pid, tty = pty.fork()
        if pid == 0:
            os.chdir(self.home)
            env = {**os.environ, "HOME": str(self.home), "PATH": f"{self.bin}:{os.environ['PATH']}"}
            os.execvpe(self.bash, [self.bash, "-c", 'cat "$1" | "$2"', "sh", str(self.script), self.bash], env)
        # The terminal keeps the lines until a prompt reads them. The final
        # control characters are ends of input.
        if answers:
            os.write(tty, ("\n".join(answers) + "\n").encode())
        if not on_text:
            os.write(tty, b"\x04\x04")
        out = b""
        while True:
            try:
                data = os.read(tty, 65536)
            except OSError:
                break
            if not data:
                break
            out += data
            if on_text and on_text[0].encode() in out:
                os.write(tty, on_text[1]())
                on_text = None
        os.close(tty)
        return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), out.decode(errors="replace")

    def hold_lock(self):
        # Another process holds it, like Firefox. Its file stays afterwards.
        code = ("import fcntl,sys,time; f=open(sys.argv[1],'w'); fcntl.lockf(f,fcntl.LOCK_EX); "
                "print('held',flush=True); time.sleep(60)")
        process = subprocess.Popen([sys.executable, "-c", code, str(self.profile / ".parentlock")],
                                   stdout=subprocess.PIPE)
        process.stdout.readline()
        self.holder = process
        return _Stop(process)

    def test_closing_firefox_lets_it_continue(self):
        with self.hold_lock():
            def close():
                self.holder.kill()
                self.holder.wait()
                return b"\ny\n"
            code, out = self.run_script(str(self.profile), on_text=("Quit Firefox", close))
        self.assertEqual(code, 0, out)
        self.check_installed()

    def test_firefox_opened_during_the_download(self):
        lock = self.profile / ".parentlock"
        # Detached twice, because busybox tar waits for children it inherits.
        self.stub("tar", f'''
("{sys.executable}" -c "import fcntl,os,time; f=open('{self.home}/link','w'); fcntl.lockf(f,fcntl.LOCK_EX)
open('{self.home}/pid','w').write(str(os.getpid())); os.rename('{self.home}/pid','{self.home}/held')
time.sleep(20)" >/dev/null 2>&1 &)
n=0; while [ ! -e '{self.home}/held' ] && [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done
exec {shutil.which("tar")} "$@"''')
        lock.touch()
        (self.home / "link").symlink_to(lock)
        try:
            self.run_unchanged("Firefox is using this profile", str(self.profile), "y", "q")
        finally:
            with contextlib.suppress(ProcessLookupError):
                os.kill(int((self.home / "held").read_text()), 9)

    @unittest.skipIf(not WINDOWS and os.geteuid() == 0, "root can write everywhere")
    def test_sudo_copies_only_the_startup_files(self):
        self.app.chmod(0o555)
        (self.app / "defaults").chmod(0o555)
        self.addCleanup(self.app.chmod, 0o755)
        self.stub("sudo", "echo 'sudo: no'; exit 1")
        code, _ = self.run_unchanged("could not be added")
        self.assertEqual(code, 1)
        self.stub("sudo", f'''echo "$@" >> '{self.home}/sudo.log'
chmod 755 '{self.app}' '{self.app}/defaults'; "$@"''')
        self.run_ok()
        self.assertEqual((self.home / "sudo.log").read_text().count("sh -c"), 1)
        self.assertEqual((self.app / "config.js").stat().st_mode & 0o777, 0o644)

    def test_a_failed_last_step_is_undone(self):
        self.stub("mv", f'case "$2" in */chrome/utils) exit 1 ;; esac\nexec {shutil.which("mv")} "$@"')
        for prepare in (lambda: None, self.add_old_foxfold):
            prepare()
            for name in ("utils", "JS"):
                shutil.rmtree(self.chrome / name, ignore_errors=True)
            before = snapshot(self.profile)
            code, out = self.run_script(str(self.profile), "y")
            self.assertEqual(code, 1)
            self.assertIn("were undone", out)
            after = {k: v for k, v in snapshot(self.profile).items() if not k.startswith("foxfold-backups")}
            self.assertEqual(after, before)
            shutil.rmtree(self.app / "defaults")
            (self.app / "defaults").mkdir()
            (self.app / "config.js").unlink()

    def test_read_only_firefox_packages(self):
        for folder in ("/snap/firefox/1/usr/lib/firefox", "/app/lib/firefox"):
            (self.profile / "compatibility.ini").write_text(f"[Compatibility]\nLastPlatformDir={folder}\n")
            self.run_unchanged("Snap, Flatpak or Nix", str(self.profile), "")

    def test_without_a_terminal(self):
        with self.script.open() as stdin:
            result = subprocess.run([self.bash], stdin=stdin, capture_output=True, text=True, start_new_session=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn("Run this in a terminal", result.stderr)


class _Stop:
    def __init__(self, process):
        self.process = process

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.process.kill()
        self.process.wait()
        self.process.stdout.close()


class PowerShellScenarios(Scenarios):
    foxfold = "main.zip"
    shell = ""

    def put_foxfold(self, files):
        self.put("main.zip", make_zip(files))

    def make_script(self):
        self.script = self.home / "install.ps1"
        self.script.write_text(self.script_text("install.ps1"))
        self.elevated = "throw 'UNEXPECTED ELEVATION'"
        self.during = ""

    def run_script(self, *answers, typed=False):
        quote = lambda p: "'" + str(p).replace("'", "''") + "'"
        # Read-Host is replaced by a queue, because a redirected console can't
        # carry every character. One test below types at the real one.
        (self.home / "answers.json").write_text(json.dumps({"a": list(answers)}))
        wrapper = self.home / "wrapper.ps1"
        wrapper.write_text(f'''
$global:answers = New-Object Collections.Queue
foreach ($a in (Get-Content -Raw -LiteralPath {quote(self.home / "answers.json")} | ConvertFrom-Json).a) {{ $global:answers.Enqueue($a) }}
{"" if typed else "function Read-Host($Prompt) { Write-Host $Prompt; if ($global:answers.Count) { $global:answers.Dequeue() } }"}
function Invoke-WebRequest($Uri, $OutFile, [switch]$UseBasicParsing) {{
  if ($Uri -notlike 'https://github.com/*') {{ throw 'wrong host' }}
  [IO.File]::AppendAllText({quote(self.fetched)}, "$Uri`n")
  $name = $Uri.Substring($Uri.LastIndexOf('/') + 1)
  Copy-Item -LiteralPath (Join-Path {quote(self.fixtures)} $name) -Destination $OutFile
  if ($name -eq 'main.zip') {{ {self.during} }}
}}
function Start-Process($FilePath, $Verb, [switch]$Wait, $WindowStyle, $ArgumentList) {{ {self.elevated} }}
Get-Content -Raw -LiteralPath {quote(self.script)} | Invoke-Expression
''', "utf-8-sig")
        result = subprocess.run([self.shell, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(wrapper)],
                                input="\n".join(answers).encode() + b"\n" if typed else b"", cwd=self.home,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        out = result.stdout.decode(errors="replace")
        return result.returncode, re.sub(r"\x1b\[[0-9;]*m|\n\s*\|", "", out)

    def hold_lock(self):
        # No sharing, as Firefox opens it. Its file stays afterwards.
        lock = str(self.profile / "parent.lock").replace("'", "''")
        process = subprocess.Popen(
            [self.shell, "-NoProfile", "-Command",
             f"$f=[IO.File]::Open('{lock}','OpenOrCreate','ReadWrite','None'); 'held'; Start-Sleep 60"],
            stdout=subprocess.PIPE)
        process.stdout.readline()
        return _Stop(process)

    def test_the_real_prompt(self):
        plain = self.make_profile("plain")
        code, out = self.run_script(str(plain), "y", typed=True)
        self.assertEqual(code, 0, out)
        self.assertTrue((plain / "chrome/sine-mods/sine-workspaces/src").is_dir())

    def test_permission_prompt(self):
        # A file in the way makes the direct copy fail, like a protected folder.
        shutil.rmtree(self.app / "defaults")
        (self.app / "defaults").write_text("")
        self.elevated = "throw 'The operation was canceled by the user.'"
        code, _ = self.run_unchanged("could not be added")
        self.assertNotEqual(code, 0)
        self.elevated = '''
  if ($Verb -ne 'RunAs' -or $FilePath -ne 'powershell.exe') { throw 'wrong elevation' }
  Remove-Item -LiteralPath (Join-Path $App 'defaults')
  $code = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String(($ArgumentList -split ' ')[-1]))
  & ([scriptblock]::Create($code))'''
        self.run_ok()

    def test_a_failed_last_step_is_undone(self):
        self.add_old_foxfold()
        for name in ("utils", "JS"):
            shutil.rmtree(self.chrome / name)
        before = snapshot(self.profile)
        # Something else creates chrome/utils while the download runs.
        self.during = "[void](New-Item -ItemType Directory (Join-Path $Chrome 'utils'))"
        code, out = self.run_script(str(self.profile), "y")
        self.assertNotEqual(code, 0)
        self.assertIn("wereundone", "".join(out.split()))
        (self.chrome / "utils").rmdir()
        after = {k: v for k, v in snapshot(self.profile).items() if not k.startswith("foxfold-backups")}
        self.assertEqual(after, before)


for name in SHELLS:
    globals()[f"{name.title()}Tests"] = type(f"{name.title()}Tests", (PowerShellScenarios, unittest.TestCase),
                                             {"shell": name})


class SourceTests(unittest.TestCase):
    """The two scripts and bin/setup-sine must install the same Sine."""

    def test_pinned_releases_agree(self):
        shell, power, setup = ((ROOT / name).read_text("ascii") for name in
                               ("install.sh", "install.ps1", "bin/setup-sine"))
        digest = r"[0-9a-f]{64}"
        self.assertEqual(re.findall(digest, shell), re.findall(digest, power))
        self.assertEqual(re.findall(digest, shell)[1:], re.findall(digest, setup))
        for url in re.findall(r"https://\S+/releases/download/v[\d.]+", shell):
            self.assertIn(url, power)
            repo, tag = re.fullmatch(r"https://github.com/(.+)/releases/download/(.+)", url).groups()
            self.assertIn(f'"{repo}", "{tag}"', setup)


if __name__ == "__main__":
    unittest.main()
