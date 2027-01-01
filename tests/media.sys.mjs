// Exercise native Firefox sharing updates and mute targets without capturing
// anything or requiring audio hardware in the headless test profile.
// Firefox clears a tab's speaker and title when its first page arrives, even
// for about:blank. Let that finish before simulating media on the tab.
const loaded = (win, tab) => new Promise((resolve, reject) => {
  const browser = tab.linkedBrowser;
  const { STATE_STOP, STATE_IS_NETWORK } = Ci.nsIWebProgressListener;
  let arrived = false;
  const finish = settle => {
    win.clearTimeout(timer);
    browser.removeProgressListener(listener);
    settle();
  };
  const listener = {
    QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
    onLocationChange(progress) { arrived ||= progress.isTopLevel; },
    onStateChange(progress, request, flags) {
      if (arrived && progress.isTopLevel && flags & STATE_STOP && flags & STATE_IS_NETWORK) finish(resolve);
    },
  };
  const timer = win.setTimeout(() => finish(() => reject(new Error("Media fixture page did not load"))), 30000);
  browser.addProgressListener(listener, Ci.nsIWebProgress.NOTIFY_LOCATION | Ci.nsIWebProgress.NOTIFY_STATE_NETWORK);
});

export async function runMedia(win, c, strip) {
  const { Appearance } = ChromeUtils.importESModule("chrome://sine-workspaces/content/src/store.sys.mjs");
  const b = win.gBrowser;
  const host = b.tabContainer;
  const sidebar = win.SidebarController._state;
  const expanded = sidebar.launcherExpanded;
  const selected = b.selectedTab;
  const add = () => b.addTrustedTab("about:blank", { inBackground: true, skipAnimation: true });
  const meeting = add(), music = add(), pin = add();
  await Promise.all([meeting, music, pin].map(tab => loaded(win, tab)));
  const enabled = Ci.nsIMediaManagerService.STATE_CAPTURE_ENABLED;
  const disabled = Ci.nsIMediaManagerService.STATE_CAPTURE_DISABLED;
  const share = (tab, webRTC) => b.updateBrowserSharing(tab.linkedBrowser, { webRTC });
  const state = { sharing: "screen", screen: "Window", camera: enabled, microphone: enabled };
  const activity = tab => tab.getAttribute("sine-media");
  const sound = (tab, on = true, attr = "soundplaying") => {
    tab.toggleAttribute(attr, on);
    b._tabAttrModified(tab, [attr]);
  };
  const check = (value, label) => {
    if (!value) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const icons = tab => [...tab.querySelectorAll(".sine-capture image")];
  const rect = node => node.getBoundingClientRect();
  const css = node => win.getComputedStyle(node);
  const wait = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  const visible = el => rect(el).width > 0 && css(el).visibility === "visible";
  const click = node => node.dispatchEvent(new win.MouseEvent("click", { bubbles: true, button: 0 }));
  const live = host.querySelector(".sine-live-tabs");
  const divider = () => css(live).borderBottomWidth === "1px";
  const first = () => live.querySelector(".sine-live-jump");
  // Changing the tab strip attribute alone leaves a collapsed sidebar at
  // icon width when the profile was last closed with the launcher folded.
  sidebar.launcherExpanded = true;
  c.select(meeting);
  b.pinTab(pin);
  await wait(100);
  check(!visible(live) && !divider(), "pins alone have no Live Tabs divider or reserved space");
  const order = [...b.tabs];
  sound(music);
  sound(meeting);
  share(meeting, state);
  share(pin, { sharing: "microphone", microphone: enabled });
  check([...live.children].map(node => node.getAttribute("sine-device")).join() === "screen,microphone,audio" &&
    first().querySelectorAll("[sine-device]").length === 3 && b.tabs.length === order.length &&
    order.every((tab, i) => tab === b.tabs[i]), "Live Tabs prioritizes capture and mirrors each tab once in place");
  meeting.setAttribute("label", "Design review");
  meeting.setAttribute("image", "chrome://browser/skin/tabs.svg");
  b._tabAttrModified(meeting, ["label", "image"]);
  check(first().querySelector("strong").textContent === "Design review" &&
    first().querySelector("img").src === meeting.getAttribute("image"),
    "live titles and favicons follow Firefox tab changes");
  for (const id of ["native", "porcelain", "porcelain-dark", "copper", "copper-light", "graphite", "graphite-light"]) {
    Appearance.value = id;
    const badges = icons(meeting);
    check(visible(live) && divider() && rect(live).bottom <= rect(pin).top &&
      live.scrollHeight > live.clientHeight && visible(live.querySelector('button[sine-device="audio"]')),
      id + " limits Live Tabs to a scrolling list above the visible pins");
    check(activity(meeting) === "screen camera microphone audio" && badges.length === 3 &&
      badges.every(el => visible(el) && css(el).backgroundImage.includes(el.getAttribute("sine-device") + ".svg")) &&
      new Set(badges.map(el => css(el).backgroundColor)).size === 3 &&
      visible(meeting.audioButton) && visible(music.audioButton) && visible(icons(pin)[0]) &&
      css(music.audioButton).backgroundColor !== "rgba(0, 0, 0, 0)" &&
      css(meeting.sharingIcon).display === "none" && css(pin.sharingIcon).display === "none",
      id + " shows simultaneous devices, background audio and a pinned mic");
  }
  Appearance.liveTabs = "capture";
  check(live.childElementCount === 2 && activity(music) === "audio", "capture mode omits only audio-only rows");
  Appearance.liveTabs = "off";
  check(!live.childElementCount && !visible(live) && !divider() && icons(meeting).length === 3,
    "disabling shortcuts keeps the original tab indicators");
  Appearance.liveTabs = "all";
  c.setSuperPinned([music, pin], true);
  const favorite = live.firstElementChild;
  check(live.childElementCount === 3 && favorite.hasAttribute("data-super-pinned") &&
    favorite.getAttribute("sine-device") === "audio" && visible(favorite.querySelector(".sine-unpin")) &&
    live.lastElementChild.getAttribute("sine-device") === "screen",
    "a super-pinned audio source appears only once, above automatic media rows");
  sound(music, false);
  check(live.firstElementChild === favorite && !favorite.hasAttribute("sine-device") &&
    favorite.textContent.includes("Super-pinned"), "stopping playback keeps a favorite in place");
  Appearance.liveTabs = "off";
  check(live.childElementCount === 2 && visible(favorite), "turning off automatic shortcuts keeps super-pins");
  favorite.querySelector(".sine-unpin").click();
  check(!c.superPins.has(music) && meeting.selected && music.isOpen && live.childElementCount === 1,
    "the shortcut pin removes only the favorite without switching tabs");
  c.setSuperPinned([pin], false);
  sound(music);
  Appearance.liveTabs = "all";
  strip.frame.show("sleeping");
  check(visible(live) && !divider(), "the divider disappears when a filter hides the pins");
  strip.frame.show("all");
  Appearance.value = "porcelain-dark";
  strip.frame.setReading(true);
  check(!visible(live), "reading mode keeps its narrow sidebar");
  strip.frame.setReading(false);
  Appearance.value = "graphite-light";
  share(meeting, { ...state, microphone: disabled });
  check(activity(meeting) === "screen camera audio" && icons(meeting).length === 2,
    "pausing only the microphone updates the badges while the primary device stays unchanged");
  share(meeting, { ...state, sharing: "camera", screen: "BrowserPaused", microphone: disabled });
  check(activity(meeting) === "camera audio", "paused tab sharing and a disabled mic are not live");
  share(meeting, { ...state, paused: true, camera: disabled, microphone: disabled, screen: "WindowPaused" });
  check(activity(meeting) === "audio" && !icons(meeting).length,
    "pausing every capture device leaves just the playing indicator");
  share(meeting, state);
  const screenIcon = icons(meeting)[0];
  const shortcutIcon = first().querySelector('[sine-device="screen"]');
  click(meeting.audioButton);
  check(meeting.muted && activity(meeting) === "screen camera microphone" && visible(meeting.audioButton) &&
    icons(meeting)[0] === screenIcon && first().contains(shortcutIcon) &&
    !visible(live.firstElementChild.querySelector('button[sine-device="audio"]')),
    "clicking Firefox's speaker mutes only playback and keeps capture visible");
  click(meeting.audioButton);
  check(!meeting.muted && activity(meeting)?.includes("audio"), "the same native control unmutes");
  sound(music, true, "soundplaying-scheduledremoval");
  check(!activity(music) && music.soundPlaying, "Firefox's delayed speaker removal does not imply live audio");
  sound(music, false, "soundplaying-scheduledremoval");
  sound(music, true, "activemedia-blocked");
  check(!activity(music), "blocked autoplay is not shown as playing");
  sound(music, false, "activemedia-blocked");
  host.removeAttribute("expanded");
  check(!visible(live) && icons(meeting).every(visible) && visible(music.querySelector(".tab-icon-overlay")) &&
    css(meeting.querySelector(".sine-capture")).position === "absolute",
    "collapsed rows keep capture visible and use Firefox's corner mute target");
  click(music.querySelector(".tab-icon-overlay"));
  check(music.muted && meeting.selected && !activity(music),
    "the compact speaker mutes the background tab without selecting it");
  click(music.querySelector(".tab-icon-overlay"));
  host.setAttribute("expanded", "true");
  const split = b.addTabSplitView([meeting, music]);
  await wait(120);
  const pane = rect(meeting);
  check([...icons(meeting), meeting.audioButton, meeting.querySelector(".tab-close-button")].every(el =>
    visible(el) && rect(el).left >= pane.left && rect(el).right <= pane.right),
    "split indicators and close target stay in their own pane");
  split.unsplitTabs();
  c.select(selected);
  // The snapshot test leaves a pin in ws6. Exercise a destination without pins.
  const other = [...strip._chips.keys()].find(id =>
    id !== c.activeId && !c.orderedTabs(id).some(tab => tab.pinned));
  const chip = strip._chips.get(other).chip;
  const name = chip.getAttribute("aria-label");
  const peer = add();
  c.moveTabsToWorkspace([meeting, peer], other);
  const callBrowser = meeting.linkedBrowser;
  const kept = () => c.isLoaded(meeting) && meeting.linkedBrowser === callBrowser;
  c.unloadWorkspace(other);
  check(kept() && !c.isLoaded(peer), "workspace unload keeps a live call and unloads its ordinary neighbor");
  c.setSuperPinned([peer], true);
  check(!c.isLoaded(peer) && first().getAttribute("aria-label").includes(name),
    "an unloaded favorite in another workspace stays asleep until selected");
  share(meeting, { ...state, paused: true, camera: disabled, microphone: disabled, screen: "WindowPaused" });
  sound(meeting, false);
  c.unloadWorkspace(other);
  check(kept() && !meeting.hasAttribute("sharing") && !activity(meeting),
    "a fully paused call stays loaded without a live device indicator");
  c.tree.unload(meeting, true);
  check(kept(), "branch parking protects a call even when every track is paused");
  c.tools.dismiss();
  b.removeTab(peer, { animate: false, skipSessionStore: true });
  check(!c.superPins.has(peer) && !live.querySelector("[data-super-pinned]"),
    "closing a sleeping favorite removes its shortcut");
  share(meeting, state);
  sound(meeting);
  c.moveTabsToWorkspace([music], other);
  check(first().getAttribute("aria-label").includes(name), "live shortcuts follow workspace moves");
  live.lastElementChild.querySelector('button[sine-device="audio"]').click();
  check(music.muted && selected.selected && c.activeId !== other && live.childElementCount === 3,
    "muting a remote shortcut keeps its row and leaves the workspace and selection alone");
  music.toggleMuteAudio();
  check(chip.getAttribute("sine-device") === "screen" &&
    ["Sharing screen", "Using microphone", "Using camera", "Playing audio"].every(s =>
      chip.getAttribute("aria-label").includes(s)) &&
    c.tools.entries().find(item => item.tab === meeting)?.meta.includes("Using microphone"),
    "hidden workspace names all live devices and tab search identifies their source");
  c.tools.search();
  const input = c.tools.panel.querySelector("input");
  input.value = "sharing screen";
  input.dispatchEvent(new win.Event("input"));
  input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter" }));
  check(meeting.selected && c.activeId === other && !chip.hasAttribute("sine-device"),
    "searching for screen sharing reveals the source and clears the destination workspace badge");
  check(visible(live) && !divider() && !visible(pin), "pins in other workspaces do not add a divider");
  Appearance.liveTabs = "off";
  check(!visible(live) && !divider(), "no shortcuts and no pins leave no separator");
  Appearance.liveTabs = "all";
  const folder = b.addTabGroup([music, meeting], { label: "Meetings", insertBefore: music });
  await wait(100);
  c.select(selected);
  c.tree.attach(meeting, music);
  c.tree.toggle(music);
  folder.collapsed = true;
  check(c.tree.folded(music) && folder.collapsed && divider(), "the source can be folded and hidden under a folder");
  strip.frame.show("loaded");
  first().click();
  check(meeting.selected && c.activeId === other && !c.tree.folded(music) && !folder.collapsed &&
    meeting.group === folder && c.tree.parent(meeting) === music && !host.hasAttribute("sine-filter"),
    "clicking Live Tabs reveals the original nested tab across workspaces and exits the filter");
  c.select(selected);
  b.resetBrowserSharing(meeting.linkedBrowser);
  sound(meeting, false);
  check(chip.getAttribute("sine-device") === "audio" && !activity(meeting) && !icons(meeting).length,
    "stopping sharing clears the tab and reveals remaining workspace activity");
  b.removeTab(music, { animate: false, skipSessionStore: true });
  check(!chip.hasAttribute("sine-device") && chip.getAttribute("aria-label") === name,
    "closing the last playing tab clears the workspace badge");
  b.resetBrowserSharing(pin.linkedBrowser);
  check(live.childElementCount === 1 && live.firstElementChild.querySelector("strong").textContent === meeting.label,
    "a call that ended keeps a row only for the tab that played audio");
  for (const tab of [meeting, pin]) b.removeTab(tab, { animate: false, skipSessionStore: true });
  check(!live.childElementCount && !visible(live) && !divider(), "closed tabs leave no shortcuts or divider");
  sidebar.launcherExpanded = expanded;
  Appearance.value = "native";
}

// A tab that has played audio keeps its row while paused, until it is
// dismissed, closed, unloaded or goes to another site. media-controls.sys.mjs
// checks the last one with real sound.
export async function runPausedAudio(win, c, strip) {
  const { Appearance } = ChromeUtils.importESModule("chrome://sine-workspaces/content/src/store.sys.mjs");
  const b = win.gBrowser;
  const { media } = strip;
  const live = media.section;
  const sidebar = win.SidebarController._state;
  const expanded = sidebar.launcherExpanded;
  const selected = b.selectedTab;
  const home = c.activeId;
  const check = (value, label) => {
    if (!value) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const wait = ms => new Promise(resolve => win.setTimeout(resolve, ms));
  // Dismiss ignores a press that was meant for the button it replaced.
  const settle = () => wait(550);
  const add = () => b.addTrustedTab("about:blank", { inBackground: true, skipAnimation: true });
  const close = tab => b.removeTab(tab, { animate: false, skipSessionStore: true });
  const sound = (tab, on = true, attr = "soundplaying") => {
    tab.toggleAttribute(attr, on);
    b._tabAttrModified(tab, [attr]);
  };
  const share = (tab, webRTC) => b.updateBrowserSharing(tab.linkedBrowser, { webRTC });
  const row = tab => media.rows.get(tab);
  const shown = node => node.getBoundingClientRect().width > 0;
  const rows = (...tabs) => live.childElementCount === tabs.length &&
    tabs.every((tab, i) => row(tab)?.node === live.children[i]);
  const quiet = (tab, status = "Not playing") => {
    const { node, status: text, mute, dismiss, unpin, jump } = row(tab);
    return !node.hasAttribute("sine-device") && node.hasAttribute("data-quiet") && text.textContent === status &&
      jump.getAttribute("aria-label").endsWith(" · " + status) && !shown(mute) && shown(dismiss) && !shown(unpin);
  };
  const playing = tab => {
    const { node, status, mute, dismiss } = row(tab);
    return node.getAttribute("sine-device") === "audio" && !node.hasAttribute("data-quiet") &&
      status.textContent === "Playing audio" && shown(mute) && !shown(dismiss);
  };
  const place = tab => [row(tab).node, row(tab).title].map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return [x, y, width, height].join();
  }).join(" ");

  sidebar.launcherExpanded = true;
  const one = add(), two = add(), three = add();
  await Promise.all([one, two, three].map(tab => loaded(win, tab)));
  const visit = (tab, path) => {
    const arrived = loaded(win, tab);
    tab.linkedBrowser.fixupAndLoadURIString(Services.env.get("SW_DUPLICATE_URL") + path, {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
    return arrived;
  };
  // A super-bookmark needs a page with an address.
  await visit(one, "/article");
  [one, two, three].forEach((tab, i) => {
    tab.setAttribute("label", "A long video title that does not fit in the row, part " + (i + 1));
    b._tabAttrModified(tab, ["label"]);
  });
  check(!live.childElementCount, "a tab that never played has no row");
  for (const tab of [one, two, three]) sound(tab);
  check(rows(one, two, three) && playing(one), "playing tabs get rows in the order they started");
  const { node } = row(one);
  for (const id of ["native", "porcelain", "porcelain-dark", "copper", "copper-light", "graphite", "graphite-light"]) {
    Appearance.value = id;
    for (const width of ["", "300px", "170px"]) {
      live.style.width = width;
      const before = place(one), fill = win.getComputedStyle(node).backgroundImage;
      const button = row(one).mute.getBoundingClientRect();
      sound(one, true, "soundplaying-scheduledremoval");
      const box = row(one).dismiss.getBoundingClientRect();
      const still = quiet(one) && place(one) === before && fill !== "none" &&
        win.getComputedStyle(node).backgroundImage === "none" &&
        ["x", "y", "width", "height"].every(side => box[side] === button[side]);
      sound(one, false, "soundplaying-scheduledremoval");
      if (!still || !playing(one) || place(one) !== before || row(one).node !== node || !rows(one, two, three)) {
        throw new Error(id + " moves a row on pause at width " + (width || "auto"));
      }
    }
    dump("SW PASS " + id + " swaps the speaker for Dismiss without moving the row or its title at any width\n");
  }
  live.style.width = "";
  Appearance.value = "porcelain";

  for (const tab of [one, two, three]) sound(tab, false);
  check(rows(one, two, three) && [one, two, three].every(tab => quiet(tab)), "paused rows all stay in place");
  sound(two);
  check(rows(one, two, three) && playing(two) && quiet(one), "a resumed tab keeps its place among paused rows");
  two.toggleMuteAudio();
  check(rows(one, two, three) && quiet(two, "Muted"), "muting keeps the row and names it");
  sound(two, false);
  two.toggleMuteAudio();
  check(quiet(two), "unmuting a paused tab updates its status");

  const other = [...strip._chips.keys()].find(id => id !== home);
  const { chip } = strip._chips.get(other);
  const name = chip.getAttribute("aria-label");
  c.moveTabsToWorkspace([two], other);
  check(rows(one, two, three) && !chip.hasAttribute("sine-device") && chip.getAttribute("aria-label") === name &&
    !two.hasAttribute("sine-media") && !c.tools.entries().find(item => item.tab === two)?.meta.includes("Playing"),
    "a paused tab shows no workspace badge, tab highlight or search entry for audio");
  sound(two);
  check(chip.getAttribute("sine-device") === "audio", "the badge returns with playback");
  sound(two, false);
  row(two).jump.click();
  check(two.selected && c.activeId === other && rows(one, two, three) && quiet(two),
    "visiting a paused tab in another workspace keeps every row");
  c.select(selected);

  await visit(one, "/article?next");
  check(rows(one, two, three), "the next page of the same site keeps a paused tab's row and place");

  const enabled = Ci.nsIMediaManagerService.STATE_CAPTURE_ENABLED;
  share(three, { sharing: "microphone", microphone: enabled });
  check(rows(three, one, two), "a paused tab that starts a call moves above the audio rows");
  Appearance.liveTabs = "capture";
  check(rows(three), "capture mode shows no paused rows");
  b.resetBrowserSharing(three.linkedBrowser);
  check(!live.childElementCount, "capture mode drops a call that ended even if it has played");
  Appearance.liveTabs = "off";
  check(!live.childElementCount, "turning Live Tabs off hides paused rows");
  Appearance.liveTabs = "all";
  check(rows(one, two, three), "All media brings paused rows back in their old order");

  c.setSuperPinned([two], true);
  check(rows(two, one, three) && shown(row(two).unpin) && !shown(row(two).dismiss) &&
    !row(two).node.hasAttribute("data-quiet"), "a paused super-pin has one row with only its pin button");
  row(two).unpin.click();
  check(rows(one, two, three) && quiet(two), "removing the super-pin leaves the paused row");
  row(two).dismiss.click();
  check(rows(one, two, three), "a second press on the pin's place does not dismiss the row");
  c.addSuperBookmarks([one]);
  const mark = c.bookmarkOf(one);
  check(rows(mark, two, three) && shown(row(mark).unpin) && !shown(row(mark).dismiss),
    "a super-bookmark replaces the paused row and has no Dismiss");
  c.removeSuperBookmark(mark.id);
  check(rows(one, two, three) && quiet(one), "removing the super-bookmark leaves the paused row");

  sound(one);
  row(one).mute.focus();
  row(one).mute.click();
  check(one.muted && win.document.activeElement === row(one).dismiss, "muting by keyboard moves the focus to Dismiss");
  row(one).dismiss.click();
  check(rows(one, two, three), "a double press on the speaker does not dismiss the row");
  one.toggleMuteAudio();
  check(playing(one) && win.document.activeElement === row(one).mute, "playback hands the focus back to the speaker");
  sound(one, false);
  await settle();
  const { dismiss } = row(one);
  check(dismiss.localName === "button" && dismiss.tabIndex === 0 &&
    dismiss.getAttribute("aria-label").startsWith("Dismiss " + row(one).title.textContent + " from Live Tabs"),
    "Dismiss is a named button in the tab order");
  const browser = one.linkedBrowser;
  dismiss.click();
  check(rows(two, three) && one.isOpen && !one.muted && c.isLoaded(one) && one.linkedBrowser === browser &&
    selected.selected && c.activeId === home, "Dismiss removes only the row and leaves the tab open, loaded and unselected");
  c.emit();
  check(rows(two, three), "a dismissed row stays away while the tab is quiet");
  sound(one);
  check(rows(two, three, one) && playing(one), "a dismissed tab returns when it plays again");
  c.setSuperPinned([two], true);
  sound(one, false);
  await settle();
  row(one).dismiss.click();
  c.setSuperPinned([one], true);
  c.setSuperPinned([one, two], false);
  check(rows(two, three), "a dismissed tab gets no row back from a removed super-pin");

  b.discardBrowser(two, true);
  check(!c.isLoaded(two) && two.isOpen && rows(three), "unloading a paused tab clears its row");
  c.select(two);
  check(rows(three), "waking an unloaded tab does not bring its row back");
  c.select(selected);
  sound(three);
  b.discardBrowser(three, true);
  check(!c.isLoaded(three) && !live.childElementCount && !three.hasAttribute("sine-media"),
    "unloading a tab in the middle of playback clears its row");
  sound(one);
  sound(one, false);
  check(rows(one), "one paused row is left to close");
  close(one);
  check(!live.childElementCount && !media.played.size && !shown(live), "closing the last paused tab leaves nothing behind");
  for (const tab of [two, three]) close(tab);
  sidebar.launcherExpanded = expanded;
  Appearance.value = "native";
}
