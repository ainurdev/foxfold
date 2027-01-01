#!/usr/bin/env python3
"""Exercise the repository modules in headless Firefox with the Sine autoconfig hook."""

import base64
import configparser
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
from threading import Thread, Timer
import time
import wave

TESTS = Path(__file__).resolve().parent
NAME = "sine-workspaces-test"
ROOT = Path.home() / ".mozilla/firefox"
PROFILE = ROOT / NAME
# Seconds without a new check. A busy machine slows the whole run down, so a
# limit on the total time would stop runs that are still making progress.
STALL = 60


def check_profile():
    # Never infer the profile from a running Firefox or accept an arbitrary path.
    registry = configparser.RawConfigParser()
    registry.read(ROOT / "profiles.ini")
    matches = [registry[s] for s in registry.sections() if registry[s].get("Name") == NAME]
    if (len(matches) != 1 or matches[0].get("Path") != NAME or
            matches[0].get("IsRelative") != "1" or not PROFILE.is_dir() or
            PROFILE.resolve() != PROFILE):
        sys.exit(f"Expected a dedicated {NAME} profile at {PROFILE}")
    if matches[0].get("Default") == "1" or any(
        NAME in registry[s].get("Default", "") for s in registry.sections()
    ):
        sys.exit("Refusing to use a default profile")
    lock = PROFILE / "lock"
    if lock.is_symlink():
        # Firefox can leave a stale lock symlink on exit. Firefox itself
        # also enforces its native lock when opening the profile.
        pid = os.readlink(lock).split("+")[-1]
        if not pid.isdecimal() or Path("/proc", pid).exists():
            sys.exit("Close the test instance before running this check")
    chrome = PROFILE / "chrome"
    if chrome.is_symlink() or os.path.lexists(chrome / "utils"):
        sys.exit("Test profile already has a chrome loader or a redirected chrome directory")
    config_dir = chrome / "sine-mods/sine-workspaces/config"
    for path in (config_dir / "workspaces.json", config_dir / "workspaces.json.tmp",
                 PROFILE / "sine-workspaces-snapshots", PROFILE / "sine-workspaces-porcelain",
                 PROFILE / "sessionstore-backups"):
        if path.resolve() != path:
            sys.exit("Refusing to use a redirected test workspace path")
    config = Path("/usr/lib/firefox/config.js")
    if not config.exists() or "chrome://userscripts/content/sine.sys.mjs" not in config.read_text():
        sys.exit("This check requires Firefox with the Sine autoconfig hook")


def clear_session():
    # A failed run leaves its pinned fixtures behind. Firefox restores pins at
    # the next start, and their half-loaded error pages can fail that run too.
    for path in (PROFILE / "sessionstore.jsonlz4",
                 *(PROFILE / "sessionstore-backups").glob("*.jsonlz4*"),
                 *(PROFILE / "sessionstore-backups").glob("*.baklz4*")):
        path.unlink(missing_ok=True)


# Solid green PNG and orange SVG favicons, so a check can tell them apart.
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR42mPQ7rKjKWIYtWDUglEL"
    "Ri0YtWDUglELRi0YtWDUglELhooFANlrzC7L3KTOAAAAAElFTkSuQmCC"
)
SVG = b"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
<rect width="32" height="32" fill="#e8590c"/></svg>"""


# Links that open tabs, one per 40 px row in the order links.sys.mjs lists.
LINKS = """<!doctype html><title>loading</title><style>
body { margin: 0 } form, iframe { display: block; margin: 0; border: 0; width: 300px }
body > a, button, iframe { display: block; box-sizing: border-box; width: 300px; height: 40px; overflow: hidden }</style>
<a href="target">plain</a>
<a href="target" target="_blank">blank</a>
<a href="target" target="_blank" rel="opener">opener</a>
<a href="target" target="_blank" rel="noopener">noopener</a>
<a href="target" target="_blank" rel="noreferrer">noreferrer</a>
<button onclick="window.open('target')">script</button>
<button onclick="window.open('target', '_blank', 'noopener')">script-noopener</button>
<button onclick="const w = window.open(); setTimeout(() => w.location = 'target', 300)">script-late-url</button>
<form action="target" method="post" target="_blank"><button>post</button></form>
<button onclick="window.open()">script-blank</button>
<button onclick="setTimeout(() => window.open('target'), 400)">script-delayed</button>
<button onclick="window.open('page', '', 'width=500,height=700')">popup</button>
<iframe src="//localhost:PORT/links/frame"></iframe>
<a href="target?ruled" target="_blank">ruled</a>
<button onclick="window.open('target?ruled')">ruled-opener</button>
<script>onload = () => requestAnimationFrame(() => requestAnimationFrame(() => document.title = "ready"))</script>"""
FRAME = """<!doctype html><style>body { margin: 0 } a { display: block; height: 40px }</style>
<a href="//127.0.0.1:PORT/links/target" target="_blank">frame</a>"""
# The opened page reports whether it has an opener, its method and its referrer.
TARGET = """<!doctype html><script>const from = document.referrer && new URL(document.referrer);
document.title = `got ${opener ? 1 : 0} METHOD ${!from ? "none" : from.hostname === "localhost" ? "frame" : from.pathname.split("/").pop()}`</script>"""


def tone(seconds, rate=8000):
    """A real sound file. Firefox counts it as audible, people can't hear it."""
    data = io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(b"".join(round(130 * math.sin(i * 440 * math.tau / rate)).to_bytes(2, "little", signed=True)
                                 for i in range(seconds * rate)))
    return data.getvalue()


TONES = {"/media/long.wav": tone(60), "/media/short.wav": tone(1)}
# Pages that play by themselves, one for each way a site can make sound. The
# title tells the state, the volume the page sees and how many volume events
# reached it. A new #fragment runs as a command of the page.
MEDIA_PAGE = """<!doctype html><title>loading</title><script>
let seen = 0;
addEventListener("volumechange", () => seen++, true);
onhashchange = () => eval(decodeURIComponent(location.hash.slice(1)));
onmessage = event => { document.title = event.data };
setInterval(() => {
  if (!window.a) return;
  const text = [a.paused ? "paused" : "playing", a.volume.toFixed(2), seen].join(" ");
  if (parent !== window) parent.postMessage(text, "*");
  else if (text !== document.title) document.title = text;
}, 50)</script>"""
MEDIA = {
    "plain": '<audio id="a" src="long.wav" loop autoplay controls></audio>',
    "short": '<audio id="a" src="short.wav" loop autoplay></audio>',
    "silent": '<audio id="a" src="long.wav" loop autoplay muted></audio>',
    "frame": '<iframe allow="autoplay" src="//localhost:PORT/media/plain"></iframe>',
    "detached": '<script>window.a = new Audio("long.wav"); a.loop = true; a.play()</script>',
    "shadow": """<div id="host"></div><script>
const root = host.attachShadow({ mode: "closed" });
root.innerHTML = '<audio src="long.wav" loop autoplay></audio>'; window.a = root.firstChild</script>""",
    "webaudio": """<script>const c = new AudioContext(), o = c.createOscillator(), g = c.createGain();
g.gain.value = .004; o.connect(g).connect(c.destination); o.start()</script>""",
    "stream": """<audio id="a" autoplay></audio><script>
const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(), d = c.createMediaStreamDestination();
g.gain.value = .004; o.connect(g).connect(d); o.start(); a.srcObject = d.stream</script>""",
}


class Fixture(BaseHTTPRequestHandler):
    """Local pages, a redirect and favicons for Firefox's real navigation events."""

    icons = {"/icons/a.svg": ("image/svg+xml", SVG), "/icons/a.png": ("image/png", PNG)}
    icon_requests = 0

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.do_GET()

    def do_GET(self):
        kind, body = "text/html", b"<title>Duplicate test</title>"
        if self.path == "/favicon.ico":
            Fixture.icon_requests += 1
            self.send_error(404)
            return
        if self.path == "/empty":
            self.send_response(204)  # The tab stays where it is, as for a download.
            self.end_headers()
            return
        if self.path == "/slow":
            time.sleep(2)  # Long enough to cancel the load.
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/article")
        elif self.path.startswith("/to?"):
            self.send_response(302)
            self.send_header("Location", self.path[4:])
        else:
            self.send_response(200)
        if self.path in self.icons:
            Fixture.icon_requests += 1
            kind, body = self.icons[self.path]
        elif self.path == "/icons/requests":
            kind, body = "text/plain", str(Fixture.icon_requests).encode()
        elif self.path in ("/icons/svg", "/icons/png"):
            name = self.path.removeprefix("/icons/")
            body = f'<title>{name}</title><link rel="icon" href="/icons/a.{name}">'.encode()
        elif self.path.split("?")[0] in TONES:
            kind, body = "audio/wav", TONES[self.path.split("?")[0]]
        elif self.path.startswith("/media/"):
            page = MEDIA.get(self.path[7:].split("?")[0])
            if page:
                body = (MEDIA_PAGE + page.replace("PORT", str(self.server.server_port))).encode()
        elif self.path.startswith("/links/"):
            page = {"page": LINKS, "frame": FRAME, "target": TARGET}.get(self.path[7:].split("?")[0])
            if page:
                body = page.replace("PORT", str(self.server.server_port)).replace("METHOD", self.command).encode()
        if self.path.endswith("?isolated"):
            # Firefox gives such a page a new process and media controller.
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            pass  # The page went away while its sound was still loading.

    def log_message(self, *args):
        pass


def run_firefox(restart=False, base_url="", look="", home="", only=""):
    command = ["/usr/bin/firefox", "-headless", "-no-remote", "-profile", str(PROFILE),
               "-purgecaches"]
    if not restart:
        command.append("about:blank")
    process = subprocess.Popen(
        command,
        env={**os.environ, "SINE_WORKSPACES_TEST": str(PROFILE), "SW_DUPLICATE_URL": base_url,
             "SINE_WORKSPACES_RESTART": "1" if restart else "0", "SINE_WORKSPACES_LOOK": look,
             "SINE_WORKSPACES_HOME": home, "SINE_WORKSPACES_ONLY": only},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
    )
    log, stalled = "", False

    def stop():
        nonlocal stalled
        stalled = True
        process.kill()

    def watch():
        timer = Timer(STALL, stop)
        timer.daemon = True
        timer.start()
        return timer

    timer = watch()
    try:
        for line in process.stdout:
            log += line
            if line.startswith("SW "):
                print(line, end="", flush=True)
                timer.cancel()
                timer = watch()
        process.wait()
    finally:
        timer.cancel()
        if process.poll() is None:
            process.kill()
            process.wait()
    if stalled:
        sys.exit(f"{log}\nFirefox reported nothing new for {STALL} seconds")
    if (process.returncode or "SW DONE" not in log or "SW FAIL" in log or
            "JavaScript error:" in log.split("SW DONE")[0]):
        sys.exit(log)


# What Foxfold leaves in a profile. An empty profile is a new install.
TRACES = [PROFILE / "chrome/sine-mods/sine-workspaces/config/workspaces.json",
          PROFILE / "sine-workspaces-ipc", PROFILE / "sine-workspaces-snapshots", PROFILE / "sine-workspaces-home"]


@contextmanager
def set_aside(paths):
    """Hide files and folders for a while, then put back exactly what was there.

    Only what the block itself created is deleted: something at a path that was
    empty before, or at one whose original sits safely in its .aside place. An
    original that could not be moved is never touched.
    """
    aside = [(path, path.with_name(path.name + ".aside")) for path in paths]
    for path, kept in aside:
        if path.is_symlink() or os.path.lexists(kept):
            sys.exit(f"Refusing to move {path}: it is redirected or {kept} exists")
    absent = {path for path in paths if not os.path.lexists(path)}
    try:
        for path, kept in aside:
            if path not in absent:
                path.rename(kept)
        yield
    finally:
        problems = []
        for path, kept in aside:
            moved = os.path.lexists(kept)
            try:
                if moved or path in absent:
                    if path.is_dir() and not path.is_symlink():
                        shutil.rmtree(path)
                    else:
                        path.unlink(missing_ok=True)
                if moved:
                    kept.rename(path)
            except OSError as error:
                # Go on with the others. This original stays in its .aside place.
                problems.append(f"{path}: {error}" + (f". The original is in {kept}" if moved else ""))
        if problems:
            sys.exit("Could not put everything back:\n" + "\n".join(problems))


def run_home(base_url):
    """Foxfold Home and Welcome through the real entry script: a new install, then a restart."""
    with set_aside(TRACES):
        clear_session()
        run_firefox(base_url=base_url, home="new")
        run_firefox(restart=True, base_url=base_url, home="restart")


def main():
    only = sys.argv[1] if len(sys.argv) == 2 else ""
    if sys.argv[1:] and only not in ("home", "links", "media"):
        sys.exit("Usage: run-firefox.py [home|links|media]")
    check_profile()
    clear_session()
    # Map the test entry point and the real source directly. No Sine payload,
    # user settings or personal tabs need to be copied into the test profile.
    utils = PROFILE / "chrome/utils"
    utils.mkdir(parents=True)
    manifest = utils / "chrome.manifest"
    payload = utils / "sine-workspaces"
    try:
        # Mirror Sine's chrome://sine/content/sine-workspaces/ path for Manage.
        payload.symlink_to(TESTS.parent / "mod", target_is_directory=True)
        manifest.write_text(
            f"content userscripts {TESTS.as_uri()}/\n"
            f"content sine-workspaces {(TESTS.parent / 'mod').as_uri()}/\n"
            f"content sine {utils.as_uri()}/\n"
        )
        with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            base_url = f"http://127.0.0.1:{server.server_port}"
            try:
                if only in ("links", "media"):
                    run_firefox(base_url=base_url, only=only)
                    return
                if not only:
                    run_firefox(restart=False, base_url=base_url)
                    run_firefox(restart=True)
                run_home(base_url)
            finally:
                server.shutdown()
        if only:
            return
        # The run above cleared every appearance preference. Start fresh, then
        # start again with each choice the previous process saved.
        for look in (">native", "native>graphite", "graphite>copper-light", "copper-light>"):
            run_firefox(look=look)
    finally:
        manifest.unlink(missing_ok=True)
        payload.unlink(missing_ok=True)
        utils.rmdir()


if __name__ == "__main__":
    main()
