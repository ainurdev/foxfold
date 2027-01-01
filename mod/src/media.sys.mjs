// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// Show Firefox's current media activity without opening a device, changing
// permissions or binding a discarded browser. Live Tabs mirrors each source
// in this window while leaving its native tab and audio controls in place. A tab
// that has played audio keeps its row while quiet, until it is dismissed,
// closed, unloaded or goes to another site.
import Store from "./store.sys.mjs";
import { displayedIcon } from "./tab-display.sys.mjs";
import { SuperMenu } from "./bookmarks.sys.mjs";
import { RowReorder } from "./reorder.sys.mjs";
import { icons } from "./symbols.sys.mjs";
import { Volume, VolumeControl } from "./volume-control.sys.mjs";

const labels = {
  screen: "Sharing screen",
  camera: "Using camera",
  microphone: "Using microphone",
  audio: "Playing audio",
};
const events = ["TabAttrModified", "TabOpen", "TabClose", "TabBrowserDiscarded"];
const attributes = new Set(["sharing", "soundplaying", "soundplaying-scheduledremoval", "muted", "activemedia-blocked"]);
const priority = Object.keys(labels);
const silent = [];
// How long a press meant for the button that Dismiss just replaced is ignored.
const SWAP_GRACE = 500;
// How long sound after a move to another site may still be the old page's.
const LEAVE_GRACE = 1000;
const playback = ["activated", "deactivated", "playbackstatechange"];

// Firefox's own media controls for a tab, the ones behind the media keys. They
// cover ordinary players in every frame and leave out call streams, Web Audio
// and very short clips. A tab in a call gets none, whatever else it plays.
function mediaController(tab) {
  return (tab?.linkedPanel && tab.linkedBrowser?.browsingContext?.mediaController) || null;
}

// The site a page belongs to: its registrable domain, so that subdomains count
// as one. IP addresses and names like localhost are a site of their own, local
// files are one together, and any other page without a host is one by itself.
function siteOf(uri) {
  try {
    return Services.eTLD.getBaseDomain(uri);
  } catch {}
  try {
    if (uri.host) return uri.host;
  } catch {}
  return uri.schemeIs("file") ? "file:" : uri.specIgnoringRef;
}

// Firefox clears the visible sharing attribute when all tracks are paused.
// The capture session still belongs to the page and must survive an unload.
export function hasCaptureSession(tab) {
  return tab.hasAttribute("sharing") ||
    !!(tab.linkedPanel && tab.linkedBrowser?._sharingState?.webRTC?.sharing);
}

function activity(tab) {
  const devices = [];
  const primary = tab.getAttribute("sharing");
  if (["screen", "camera", "microphone"].includes(primary)) {
    // The tab attribute reports only the highest-priority live device.
    // getTabSharingState normalizes paused streams to true, so read the
    // individual capture states before Firefox discards that distinction.
    const rtc = tab.linkedBrowser?._sharingState?.webRTC;
    if (!rtc?.paused) {
      if (rtc?.screen && !String(rtc.screen).endsWith("Paused")) devices.push("screen");
      for (const kind of ["camera", "microphone"]) {
        if (rtc?.[kind] === Ci.nsIMediaManagerService.STATE_CAPTURE_ENABLED) devices.push(kind);
      }
      if (!devices.includes(primary)) devices.unshift(primary);
    }
  }
  if (tab.soundPlaying && !tab.muted && !tab.hasAttribute("soundplaying-scheduledremoval") &&
      !tab.hasAttribute("activemedia-blocked")) devices.push("audio");
  return devices;
}

export function mediaDescription(tab) {
  return activity(tab).map(kind => labels[kind]).join(", ");
}

export class TabMedia {
  constructor(owner) {
    this.owner = owner;
    this.host = owner.win.gBrowser.tabContainer;
    this.live = new Map();
    // Tabs that have played audio and the site that did, in the order they
    // first did. This only keeps rows and their places. What is live now is in
    // `live` alone.
    this.played = new Map();
    // Tabs that just went to another site, with the timer that ends the wait.
    this.leaving = new Map();
    this.heard = new WeakMap(); // tab -> the media controller its speaker follows
    // One row per shortcut, keyed by its tab or by its super-bookmark.
    this.rows = new Map();
    this.menu = new SuperMenu(owner);
    this.volume = new VolumeControl(owner, tab => this.#refreshTab(tab));
    this.section = owner.controller.tools.element("div");
    this.section.className = "sine-live-tabs";
    this.section.setAttribute("role", "group");
    this.section.setAttribute("aria-label", "Live Tabs");
    // The tab strip treats clicks in its empty space as browser commands.
    for (const type of ["click", "dblclick", "mousedown", "keydown"]) {
      this.section.addEventListener(type, e => e.stopPropagation());
    }
    // Super-bookmarks and super-pins can be dragged into a new order, or moved
    // with Alt+Up and Alt+Down. Automatic Live Tabs keep their own order below.
    this.reorder = new RowReorder(owner.win, this.section, {
      peers: () => this.#superNodes(),
      ignore: "button:not(.sine-live-jump)",
      move: (node, target, after) => this.#move(node, target, after),
    });
    this.section.addEventListener("keydown", event => this.#nudge(event));
    for (const type of events) this.host.addEventListener(type, this);
    for (const tab of owner.win.gBrowser.tabs) this.update(tab);
    // Firefox reports only pages that arrived. Downloads, links to other apps
    // and cancelled loads never get here. A change within the page, as from
    // pushState, can't leave the site.
    this.progress = {
      onLocationChange: (browser, progress, _request, location, flags) => {
        if (!progress?.isTopLevel || flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT) return;
        const tab = owner.win.gBrowser.getTabForBrowser(browser);
        if (!tab) return;
        this.#arrive(tab, location);
        this.#hear(tab);
      },
    };
    owner.win.gBrowser.addTabsProgressListener(this.progress);
  }

  // A page that Back restores brings its own media controller, but Firefox's
  // speaker keeps listening to the previous one and misses the sound. Connect
  // it again, and catch up if the page already plays.
  #hear(tab) {
    const media = mediaController(tab);
    if (!media || this.heard.get(tab) === media) return;
    this.heard.set(tab, media);
    tab.registerAudibleChangeHandler?.();
    if (media.isAudible && !tab.soundPlaying) media.dispatchEvent(new this.owner.win.Event("audiblechange"));
  }

  // A tab's history of playing belongs to the site that played. Sound right
  // after the move can be the old page's, so it counts only once it lasts.
  #arrive(tab, location) {
    const waiting = this.leaving.has(tab);
    if (!waiting && (!this.played.has(tab) || this.played.get(tab) === siteOf(location))) return;
    const { win } = this.owner;
    win.clearTimeout(this.leaving.get(tab));
    this.leaving.set(tab, win.setTimeout(() => {
      this.leaving.delete(tab);
      if (!this.live.get(tab)?.includes("audio")) return;
      this.#remember(tab);
      this.#syncRows();
    }, LEAVE_GRACE));
    if (this.played.delete(tab)) this.#syncRows();
  }

  #remember(tab) {
    if (!this.leaving.has(tab)) this.played.set(tab, siteOf(tab.linkedBrowser.currentURI));
  }

  #settle(tab) {
    this.owner.win.clearTimeout(this.leaving.get(tab));
    this.leaving.delete(tab);
  }

  handleEvent({ type, target, detail }) {
    if (type === "TabClose" && detail?.adoptedBy) Volume.adopt(target, detail.adoptedBy);
    if (type !== "TabAttrModified" || detail.changed.some(key => attributes.has(key))) {
      if (this.update(target, type === "TabClose" || type === "TabBrowserDiscarded")) return this.updateChips();
    }
    if (type === "TabBrowserDiscarded") return this.#refreshTab(target);
    if (type === "TabAttrModified" && detail.changed.some(key => ["image", "label", "muted", "sharing"].includes(key))) {
      this.#refreshTab(target);
    }
  }

  #refreshTab(tab) {
    const key = this.rows.has(tab) ? tab : this.owner.controller.bookmarkOf(tab);
    if (this.rows.has(key)) this.#refreshRow(key, this.rows.get(key));
  }

  // A bookmark's row outlives its tabs. Every other row belongs to one tab.
  #tabOf(key) {
    return key.localName ? key : this.owner.controller.bookmarkTab(key.id);
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.#syncRows();
  }

  #superNodes() {
    return [...this.section.children].filter(node => node.hasAttribute("data-super-pinned"));
  }

  #keyOf(node) {
    for (const [key, row] of this.rows) {
      if (row.node === node) return key;
    }
    return null;
  }

  #move(node, target, after) {
    const key = this.#keyOf(node);
    const other = this.#keyOf(target);
    if (key && other) this.owner.controller.moveSuper(key, other, after);
  }

  #nudge(event) {
    const step = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const node = step && event.target.closest?.(".sine-live-row[data-super-pinned]");
    if (!node) return;
    event.preventDefault();
    const peers = this.#superNodes();
    const target = peers[peers.indexOf(node) + step];
    if (!target) return;
    this.#move(node, target, step > 0);
    // Moving the row in the document drops its focus.
    event.target.focus();
  }

  #makeRow(key) {
    const { controller, frame } = this.owner;
    const { tools } = controller;
    const mark = key.localName ? null : key;
    const node = tools.element("div");
    node.className = "sine-live-row";
    const jump = tools.button("", () => {
      const tab = this.#tabOf(key);
      if (tab ? !tab.isOpen : !mark) return;
      if (frame.view !== "all") frame.show("all");
      if (!tab) return void controller.openSuperBookmark(mark.id);
      controller.select(tab);
      if (tab.selected) tab.scrollIntoView({ block: "nearest" });
    });
    jump.className = "sine-live-jump";
    const icon = tools.element("img");
    icon.alt = "";
    icon.draggable = false;
    const text = tools.element("span");
    const title = tools.element("strong");
    const detail = tools.element("small");
    const workspace = tools.element("span");
    const status = tools.element("span");
    detail.append(workspace, status);
    text.append(title, detail);
    const badges = tools.element("span");
    badges.className = "sine-live-devices";
    jump.append(icon, text, badges);
    const mute = tools.button("", () => {
      const tab = this.#tabOf(key);
      if (tab?.isOpen && !tab.muted && this.live.get(tab)?.includes("audio")) tab.toggleMuteAudio();
    });
    mute.setAttribute("sine-device", "audio");
    this.volume.attach(mute, () => this.#tabOf(key));
    const play = tools.button("", () => {
      const { controller: media } = row;
      if (!media?.isActive) return;
      if (media.isPlaying) media.pause("user");
      else media.play();
    });
    play.className = "sine-live-play";
    play.hidden = true;
    play.append(frame.icon("play"));
    const unpin = tools.button("", () => {
      if (mark) this.menu.remove(mark);
      else controller.setSuperPinned([key], false);
    });
    unpin.className = "sine-unpin";
    unpin.append(frame.icon(mark ? "bookmark" : "pin"));
    // Only the row goes. The tab stays open and returns here when it plays.
    const dismiss = tools.button("", () => {
      if (this.owner.win.performance.now() - row.offered < SWAP_GRACE) return;
      const focused = dismiss.matches(":focus-visible");
      const near = node.nextElementSibling || node.previousElementSibling;
      this.played.delete(key);
      this.#syncRows();
      if (focused) (near?.querySelector(".sine-live-jump") || this.owner.win.gBrowser.selectedTab).focus();
    });
    dismiss.className = "sine-live-dismiss";
    dismiss.hidden = true;
    dismiss.append(frame.icon("close"));
    node.append(jump, play, mute, dismiss, unpin);
    if (mark) node.setAttribute("data-super-bookmark", "");
    node.addEventListener("contextmenu", event => {
      // An automatic Live Tab is no shortcut of its own. It has no menu.
      if (!mark && !controller.superPins.has(key)) return;
      event.preventDefault();
      event.stopPropagation();
      this.menu.open(key, event);
    });
    const row = { node, jump, icon, title, workspace, status, badges, play, mute, dismiss, unpin, mark };
    row.playback = () => this.#refreshRow(key, row);
    // Follow the painted image. Fallbacks and color scheme changes replace it
    // without a TabAttrModified event. A closed bookmark shows the icon
    // Firefox already keeps for its page, without asking the site.
    row.paint = () => {
      const src = row.tab ? displayedIcon(row.tab) : "page-icon:" + mark.url;
      if (icon.getAttribute("src") !== src) icon.setAttribute("src", src);
    };
    row.observer = new this.owner.win.MutationObserver(row.paint);
    return row;
  }

  // A page in another process brings a new controller. Follow the current one.
  #follow(row, media) {
    if (row.controller === media) return;
    for (const type of playback) {
      row.controller?.removeEventListener(type, row.playback);
      media?.addEventListener(type, row.playback);
    }
    row.controller = media;
  }

  #dropRow(row) {
    row.observer.disconnect();
    this.#follow(row, null);
  }

  #refreshRow(key, row) {
    const { controller } = this.owner;
    const { mark } = row;
    const tab = this.#tabOf(key);
    if (row.tab !== tab) {
      row.observer.disconnect();
      row.tab = tab;
      if (tab?.iconImage) row.observer.observe(tab.iconImage, { attributeFilter: ["src"] });
      row.node.toggleAttribute("data-dormant", !tab);
    }
    const devices = (tab && this.live.get(tab)) || silent;
    const pinned = !!mark || controller.superPins.has(tab);
    if (row.pinned !== pinned) {
      row.pinned = pinned;
      row.node.toggleAttribute("data-super-pinned", pinned);
      row.unpin.hidden = !pinned;
    }
    const home = tab ? Store.getTabWorkspace(tab) : mark.workspaceId;
    const name = Store.getWorkspace(home || Store.defaultId)?.name || "";
    const title = (mark && (mark.named || !tab) ? mark.title : tab.label) || mark?.title || "Untitled tab";
    row.paint();
    if (row.title.textContent !== title) {
      row.title.textContent = title;
      // No tooltip here: the volume opens in its place.
      row.mute.setAttribute("aria-label", "Mute playback on " + title);
      row.dismiss.title = "Dismiss " + title + " from Live Tabs. The tab stays open.";
      row.dismiss.setAttribute("aria-label", row.dismiss.title);
      row.unpin.title = (mark ? "Remove super-bookmark " : "Remove super-pin from ") + title;
      row.unpin.setAttribute("aria-label", row.unpin.title);
    }
    if (row.workspace.textContent !== name) row.workspace.textContent = name;
    const kind = !mark ? pinned && "Super-pinned"
      : mark.scope === "workspace" ? "Workspace bookmark" : "Super-bookmark";
    this.#follow(row, mediaController(tab));
    const media = row.controller?.isActive && !hasCaptureSession(tab) ? row.controller : null;
    const action = media ? (media.isPlaying ? "Pause " : "Play ") + title : "";
    if (row.play.title !== action) {
      row.play.title = action;
      row.play.setAttribute("aria-label", action);
      row.play.hidden = !media;
      row.node.toggleAttribute("data-playable", !!media);
      row.play.querySelector("path").setAttribute("d", media?.isPlaying ? icons.pause : icons.play);
    }
    const retained = !pinned && !devices.length;
    const quiet = retained && (tab.muted ? "Muted" : media && !media.isPlaying ? "Paused" : "Not playing");
    const level = devices.includes("audio") && Volume.get(tab) < 1 ? "Playing at " + Math.round(Volume.get(tab) * 100) + "%" : "";
    const idle = mark && !tab ? "Not open" : kind || quiet || "";
    const description = [title, name, kind, mark && !tab && "Not open", quiet, ...devices.map(device => (device === "audio" && level) || labels[device])]
      .filter(Boolean).join(" · ");
    if (row.jump.title !== description) {
      row.jump.title = description;
      row.jump.setAttribute("aria-label", description);
    }
    if (row.devices === devices && row.idle === idle && row.level === level) return;
    row.level = level;
    row.devices = devices;
    row.idle = idle;
    // The speaker and Dismiss share one place, so the title never shifts. Hand
    // over the keyboard's focus too.
    const { activeElement } = this.owner.win.document;
    const swapped = activeElement === row.mute || activeElement === row.dismiss;
    row.mute.hidden = !devices.includes("audio");
    if (row.dismiss.hidden && retained) row.offered = this.owner.win.performance.now();
    row.dismiss.hidden = !retained;
    row.node.toggleAttribute("data-quiet", retained);
    if (swapped && activeElement.hidden) [row.mute, row.dismiss].find(button => !button.hidden)?.focus();
    this.volume.sync();
    if (devices.length) row.node.setAttribute("sine-device", devices[0]);
    else row.node.removeAttribute("sine-device");
    row.status.textContent = devices[0] === "camera" && devices.includes("microphone")
      ? "Camera and mic" : (devices[0] === "audio" && level) || labels[devices[0]] || idle || "Super-pinned";
    // Audio can come and go between sentences. Leave capture badges alone.
    const capture = devices.filter(kind => kind !== "audio");
    const captured = capture.join();
    if (row.capture === captured) return;
    row.capture = captured;
    row.badges.replaceChildren();
    for (const kind of capture) {
      const badge = this.owner.controller.tools.element("span");
      badge.setAttribute("sine-device", kind);
      badge.title = labels[kind];
      row.badges.append(badge);
    }
  }

  // Keep the original tabs in place and preserve focus on unchanged shortcuts.
  // Stable sorting keeps sources with equal priority in their original order.
  #syncRows() {
    const { controller } = this.owner;
    const supers = controller.visibleSupers();
    if (!this.live.size && !this.played.size && !this.rows.size && !supers.length) return;
    // Bookmarks and pins come first, in the order the user gave them. A tab
    // shown by its bookmark gets no second row. The preference filters
    // automatic shortcuts only: a favorite playing audio stays in place with
    // the usual speaker button.
    const keys = new Set(supers);
    const shown = new Set(supers.map(key => this.#tabOf(key)));
    if (this.mode !== "off") {
      const capturing = [...this.live].filter(([, devices]) => devices[0] !== "audio");
      capturing.sort(([, a], [, b]) => priority.indexOf(a[0]) - priority.indexOf(b[0]));
      // Audio rows keep the place they first got, playing or not.
      const audio = this.mode === "all" ? this.played.keys() : [];
      for (const tab of [...capturing.map(([tab]) => tab), ...audio]) {
        if (!shown.has(tab)) keys.add(tab);
      }
    }
    for (const [key, row] of this.rows) {
      if (keys.has(key)) continue;
      this.#dropRow(row);
      row.node.remove();
      this.rows.delete(key);
    }
    const first = this.section.firstChild;
    let next = first;
    for (const key of keys) {
      if (!this.rows.has(key)) this.rows.set(key, this.#makeRow(key));
      const row = this.rows.get(key);
      this.#refreshRow(key, row);
      if (row.node !== next) this.section.insertBefore(row.node, next);
      next = row.node.nextSibling;
    }
    if (this.section.firstChild !== first && this.section.firstChild?.getAttribute("sine-device") === "screen") {
      this.section.scrollTop = 0;
    }
  }

  // `gone` means the tab closed or was unloaded, which also ends its history.
  // Returns whether any row or badge has to change.
  update(tab, gone = false) {
    const forgotten = gone && this.played.delete(tab);
    if (gone) this.#settle(tab);
    const devices = gone || tab.closing ? [] : activity(tab);
    const before = this.live.get(tab) || [];
    if (before.length === devices.length && before.every((kind, i) => kind === devices[i])) return forgotten;
    if (devices.length) this.live.set(tab, devices);
    else this.live.delete(tab);
    if (devices.includes("audio")) {
      this.heard.set(tab, mediaController(tab));
      this.#remember(tab);
      Volume.refresh(tab);
    }

    if (devices.length) tab.setAttribute("sine-media", devices.join(" "));
    else tab.removeAttribute("sine-media");

    // Audio may start and stop frequently on calls. Leave the other devices
    // and their tooltips in place when only the speaker changes.
    const capture = devices.filter(kind => kind !== "audio");
    if (capture.join() === before.filter(kind => kind !== "audio").join()) return true;
    const content = tab.querySelector(".tab-content");
    content?.querySelector(".sine-capture")?.remove();
    if (content && capture.length) {
      const group = tab.ownerDocument.createXULElement("hbox");
      group.className = "sine-capture";
      for (const kind of capture) {
        const icon = tab.ownerDocument.createXULElement("image");
        icon.setAttribute("sine-device", kind);
        icon.setAttribute("role", "img");
        icon.setAttribute("aria-label", labels[kind]);
        icon.setAttribute("tooltiptext", labels[kind]);
        group.append(icon);
      }
      content.append(group);
    }
    return true;
  }

  // Only visit live tabs on workspace changes. A hidden workspace gets one
  // badge (screen first), with the full set in its accessible name and tooltip.
  updateChips() {
    this.#syncRows();
    const byWorkspace = new Map();
    for (const [tab, devices] of this.live) {
      const id = Store.getTabWorkspace(tab) || Store.defaultId;
      if (id === this.owner.controller.activeId) continue;
      if (!byWorkspace.has(id)) byWorkspace.set(id, new Set());
      for (const kind of devices) byWorkspace.get(id).add(kind);
    }
    for (const [id, { chip, name }] of this.owner._chips) {
      const live = byWorkspace.get(id);
      if (!live && !chip.hasAttribute("sine-device")) continue;
      const kinds = priority.filter(kind => live?.has(kind));
      const title = [name, ...kinds.map(kind => labels[kind])].join(" · ");
      if (title === chip.getAttribute("tooltiptext")) continue;
      if (live) chip.setAttribute("sine-device", kinds[0]);
      else chip.removeAttribute("sine-device");
      chip.setAttribute("tooltiptext", title);
      chip.setAttribute("aria-label", title);
    }
  }

  destroy() {
    for (const type of events) this.host.removeEventListener(type, this);
    this.owner.win.gBrowser.removeTabsProgressListener(this.progress);
    for (const tab of this.leaving.keys()) this.#settle(tab);
    this.menu.destroy();
    this.reorder.destroy();
    this.section.remove();
    this.section.replaceChildren();
    this.volume.destroy();
    for (const row of this.rows.values()) this.#dropRow(row);
    this.rows.clear();
    for (const tab of this.live.keys()) this.update(tab, true);
    this.played.clear();
  }
}
