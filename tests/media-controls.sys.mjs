// Pause, resume and turn down real, nearly silent media from its Live Tabs
// row. The pages are in run-firefox.py. Their titles report what they see.
export async function runMediaControls(win, c, strip) {
  const { Appearance } = ChromeUtils.importESModule("chrome://sine-workspaces/content/src/store.sys.mjs");
  const { Volume } = ChromeUtils.importESModule("chrome://sine/content/sine-workspaces/src/volume.sys.mjs");
  const b = win.gBrowser;
  const { media } = strip;
  const base = Services.env.get("SW_DUPLICATE_URL") + "/media/";
  const sidebar = win.SidebarController._state;
  const expanded = sidebar.launcherExpanded;
  const selected = b.selectedTab;
  const home = c.activeId;
  const system = Services.scriptSecurityManager.getSystemPrincipal();
  const check = (value, label) => {
    if (!value) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const wait = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (condition, label) => {
    for (let i = 0; i < 400; i++) {
      if (condition()) return dump("SW PASS " + label + "\n");
      await wait(25);
    }
    throw new Error("Timed out: " + label + " (" + b.tabs.map(tab => tab.linkedBrowser.contentTitle).join(" | ") + ")");
  };
  const open = kind => b.addTrustedTab(base + kind, { inBackground: true, skipAnimation: true });
  const close = tab => b.removeTab(tab, { animate: false, skipSessionStore: true });
  const go = (tab, url) => tab.linkedBrowser.fixupAndLoadURIString(url, { triggeringPrincipal: system });
  const run = (tab, code) => go(tab, tab.linkedBrowser.currentURI.specIgnoringRef + "#" + encodeURIComponent(code));
  const page = tab => {
    const [state, volume, seen] = tab.linkedBrowser.contentTitle.split(" ");
    return { state, volume: Number(volume), seen: Number(seen) };
  };
  const at = (tab, volume) => Math.abs(page(tab).volume - volume) < 0.011;
  const row = tab => media.rows.get(tab);
  const shown = node => node.getBoundingClientRect().width > 0 && win.getComputedStyle(node).visibility === "visible";
  const label = tab => row(tab).play.getAttribute("aria-label");
  const box = () => win.document.querySelector(".sine-live-volume");
  const place = (tab, ...parts) => parts.map(part => {
    const { x, y, width, height } = row(tab)[part].getBoundingClientRect();
    return [x, y, width, height].join();
  }).join(" ");
  const key = (node, name, options = {}) => node.dispatchEvent(new win.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options }));
  const slide = value => {
    const slider = box().querySelector("input");
    slider.value = value;
    slider.dispatchEvent(new win.Event("input", { bubbles: true }));
  };

  // Let background tabs play without a click.
  Services.prefs.setIntPref("media.autoplay.default", 0);
  Services.prefs.setBoolPref("media.block-autoplay-until-in-foreground", false);
  sidebar.launcherExpanded = true;
  const tabs = [];
  try {
    // Pause and resume.
    for (const kind of ["plain", "frame", "detached", "shadow"]) {
      const tab = open(kind);
      tabs.push(tab);
      await until(() => page(tab).state === "playing" && tab.soundPlaying && row(tab) && shown(row(tab).play) &&
        label(tab) === "Pause " + tab.label, kind + " media gets a pause button");
      row(tab).play.click();
      await until(() => page(tab).state === "paused" && label(tab).startsWith("Play ") && row(tab).status.textContent === "Paused" &&
        shown(row(tab).dismiss), kind + " media pauses and its row stays");
      row(tab).play.click();
      await until(() => page(tab).state === "playing" && label(tab).startsWith("Pause ") && shown(row(tab).mute),
        kind + " media resumes in the background");
      if (!selected.selected || c.activeId !== home) throw new Error("Playback controls changed the selection");
    }
    const [plain, frame, detached, shadow] = tabs;
    for (const kind of ["short", "webaudio", "stream"]) {
      const tab = open(kind);
      await until(() => tab.soundPlaying && row(tab) && shown(row(tab).mute), kind + " sound gets a row");
      await wait(300);
      check(!shown(row(tab).play), kind + " sound offers no pause button that would do nothing");
      close(tab);
    }
    b.updateBrowserSharing(plain.linkedBrowser, { webRTC: {
      sharing: "microphone", microphone: Ci.nsIMediaManagerService.STATE_CAPTURE_ENABLED } });
    check(!shown(row(plain).play) && shown(row(plain).mute), "a tab in a call offers no pause button");
    b.resetBrowserSharing(plain.linkedBrowser);
    check(shown(row(plain).play), "the pause button returns after the call");

    // Nothing moves, in every look and width, on a plain row and a super-pin.
    const still = async (tab, what) => {
      const live = media.section;
      const looks = ["native", "porcelain", "porcelain-dark", "copper", "copper-light", "graphite", "graphite-light"];
      const measure = () => looks.flatMap(id => ["", "300px", "170px"].map(width => {
        Appearance.value = id;
        live.style.width = width;
        const room = row(tab).title.getBoundingClientRect().width;
        const edge = row(tab).node.getBoundingClientRect().right;
        const last = [...row(tab).node.querySelectorAll("button")].filter(shown).at(-1).getBoundingClientRect().right;
        if (last > edge || room < 60) throw new Error(`${id} leaves ${room}px for the title at ${width || "auto"}`);
        return `${id} ${width}: ${place(tab, "node", "title", "play")}`;
      })).join("\n");
      const before = measure();
      row(tab).play.click();
      await until(() => label(tab).startsWith("Play ") && !tab.hasAttribute("sine-media"), what + " pauses");
      const paused = measure();
      row(tab).play.click();
      await until(() => label(tab).startsWith("Pause ") && tab.hasAttribute("sine-media"), what + " resumes");
      const after = measure();
      live.style.width = "";
      Appearance.value = "porcelain";
      const lines = before.split("\n");
      const moved = [paused, after].flatMap(now => now.split("\n").filter((line, i) => line !== lines[i]));
      if (moved.length) throw new Error(what + " moved: " + moved.slice(0, 3).join(" / ") + " from " + lines.slice(0, 3).join(" / "));
      check(true, what + " keeps its row, title and play button in place in every look and width");
    };
    await still(plain, "a playing row");
    c.setSuperPinned([plain], true);
    await still(plain, "a super-pin");
    row(plain).play.click();
    await until(() => page(plain).state === "paused" && !shown(row(plain).mute) && !shown(row(plain).dismiss) && shown(row(plain).unpin),
      "a paused super-pin has Play and its pin only");
    row(plain).play.click();
    await until(() => page(plain).state === "playing" && plain.hasAttribute("sine-media"), "a super-pin resumes its tab");
    c.setSuperPinned([plain], false);

    // The slider, by keyboard.
    const { mute } = row(plain);
    mute.focus();
    key(mute, "ArrowDown");
    await media.volume.ready;
    const slider = box().querySelector("input");
    check(shown(slider) && win.document.activeElement === slider && slider.value === "100" &&
      slider.getAttribute("aria-label") === "Tab volume" && mute.getAttribute("aria-expanded") === "true" &&
      page(plain).seen === 0, "Arrow Down on the speaker opens the volume and changes nothing yet");
    slide(40);
    await until(() => at(plain, 0.4), "the slider turns the page's audio down");
    check(row(plain).status.textContent === "Playing at 40%" && row(plain).jump.getAttribute("aria-label").includes("Playing at 40%"),
      "the row tells the lowered volume");
    check(at(frame, 1) && at(shadow, 1), "other tabs keep their volume");
    slide(50);
    await until(() => at(plain, 0.5), "a second step starts from the page's own volume");
    key(slider, "Escape");
    check(!box() && win.document.activeElement === mute && mute.getAttribute("aria-expanded") === "false",
      "Escape closes the volume and returns to the speaker");
    await wait(300);
    check(page(plain).seen === 0, "the page hears nothing of our changes");
    for (const id of ["native", "porcelain", "porcelain-dark", "copper", "copper-light", "graphite", "graphite-light"]) {
      Appearance.value = id;
      for (const width of ["", "300px", "170px"]) {
        media.section.style.width = width;
        media.volume.show(mute, plain, true);
        await media.volume.ready;
        const { left, right, top, bottom } = box().getBoundingClientRect();
        const { color, backgroundColor } = win.getComputedStyle(box());
        if (left < 0 || top < 0 || right > win.innerWidth || bottom > win.innerHeight || color === backgroundColor ||
            box().querySelector("input").value !== "50") throw new Error(id + " volume does not fit at " + width);
        media.volume.close();
      }
    }
    media.section.style.width = "";
    Appearance.value = "porcelain";
    check(!box(), "the volume fits in every look and width");

    // Living with the page's own slider.
    run(plain, "a.volume = .6");
    await until(() => at(plain, 0.3) && page(plain).seen === 1, "the page's own slider still works, relative to the tab's volume");
    run(plain, "a.volume = .8; a.volume = .2; a.volume = 1");
    await until(() => at(plain, 0.5), "a dragged page slider ends at the right volume");
    await wait(200);
    check(at(plain, 0.5), "the page and the tab's volume settle");
    run(plain, "a.pause(); const n = new Audio('long.wav'); n.loop = true; document.body.append(n); n.id = 'b'; window.a = n; n.play().catch(() => {})");
    await until(() => page(plain).state === "playing" && at(plain, 0.5), "media added later follows the tab's volume");
    run(plain, "a.src = 'long.wav?next'; a.play().catch(() => {})");
    await wait(600);
    check(page(plain).state === "playing" && at(plain, 0.5), "the next track in the same player keeps the volume");
    go(plain, base + "plain?next");
    await until(() => plain.linkedBrowser.currentURI.spec.endsWith("?next") && page(plain).state === "playing" && at(plain, 0.5),
      "the next page in the tab keeps the volume");
    await until(() => row(plain) && shown(row(plain).play) && label(plain).startsWith("Pause "), "the next page gets the pause button");
    go(plain, base + "frame?other");
    await until(() => plain.linkedBrowser.currentURI.spec.endsWith("?other") && page(plain).state === "playing" && at(plain, 0.5),
      "a player from another site in the page keeps the volume");
    await Volume.set(frame, 0.3);
    await until(() => at(frame, 0.3), "embedded players from another site can be turned down");
    await Volume.set(shadow, 0.3);
    await until(() => at(shadow, 0.3), "players inside a web component can be turned down");
    run(shadow, "a.volume = .5");
    await until(() => at(shadow, 0.15), "their page slider works too");
    await Volume.set(shadow, 1);
    await until(() => at(shadow, 0.5), "full volume gives the page its own volume back");

    // Where it can't work, it says so.
    for (const tab of [detached, open("webaudio")]) {
      if (tab !== detached) tabs.push(tab);
      await until(() => row(tab) && shown(row(tab).mute), "sound without a reachable player has a speaker");
      media.volume.show(row(tab).mute, tab, true);
      await media.volume.ready;
      check(!box().querySelector("input") && box().textContent.includes("only be muted"), "and its volume explains that it can only be muted");
      media.volume.close();
    }

    // The pointer.
    const point = (x, y) => win.synthesizeMouseEvent("mousemove", x, y, { button: 0, clickCount: 0 }, {});
    const over = async node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      point(x + width / 2, y + height / 2);
      await wait(500);
    };
    row(frame).node.scrollIntoView({ block: "nearest" });
    await over(row(frame).mute);
    check(box() && win.document.activeElement !== box().querySelector("input"), "resting the pointer on the speaker opens the volume");
    await over(box());
    await wait(400);
    check(box(), "it stays while the pointer is on it");
    point(win.innerWidth - 5, win.innerHeight - 5);
    await wait(700);
    check(!box(), "and closes when the pointer leaves");
    media.volume.show(row(frame).mute, frame, true);
    row(frame).play.click();
    await until(() => page(frame).state === "paused" && !box(), "the volume closes when its speaker makes room for Dismiss");
    check([row(frame).play, row(frame).dismiss].some(node => node === win.document.activeElement),
      "the keyboard focus stays on the row");

    // Unloading keeps the level for the tab. Closing forgets it.
    const { TabStateFlusher } = ChromeUtils.importESModule(
      "moz-src:///browser/components/sessionstore/TabStateFlusher.sys.mjs"
    );
    await TabStateFlusher.flush(plain.linkedBrowser);
    b.discardBrowser(plain, true);
    check(!c.isLoaded(plain) && !row(plain) && Volume.get(plain) === 0.5, "an unloaded tab remembers its volume");
    c.select(plain);
    await until(() => page(plain).state === "playing" && at(plain, 0.5), "the page returns at that volume");
    c.select(selected);
    const second = await new Promise(resolve => {
      const next = win.gBrowser.replaceTabWithWindow(plain);
      next.addEventListener("load", () => resolve(next), { once: true });
    });
    await until(() => second.gBrowser?.tabs.length === 1 && Volume.get(second.gBrowser.selectedTab) === 0.5,
      "a tab moved to a new window keeps its volume");
    Volume.leave(second);
    await new Promise(resolve => {
      second.addEventListener("unload", () => win.setTimeout(resolve, 200), { once: true });
      second.close();
    });
  } finally {
    for (const tab of tabs) if (tab.isOpen) close(tab);
    Services.prefs.clearUserPref("media.autoplay.default");
    Services.prefs.clearUserPref("media.block-autoplay-until-in-foreground");
  }
  check(!media.section.childElementCount && !box(), "closed tabs leave no control behind");
  sidebar.launcherExpanded = expanded;
  Appearance.value = "native";
}
