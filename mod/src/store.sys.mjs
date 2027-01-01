// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// Foxfold — persistent store + per-tab workspace tagging.
//
// This is a background (.sys.mjs) singleton shared across all browser windows.
// It owns:
//   - the workspaces.json config (definitions: name/icon/container/rules),
//   - per-tab workspace membership (via SessionStore custom tab values, so it
//     survives restart through normal session restore),
//   - a tiny change-notification channel so the Manage page can poke live windows.

// SessionStore's module URL moved in Firefox 156 (resource:///modules/… →
// moz-src:///browser/components/…). Importing a missing path throws at module
// eval, which would take the whole mod down (strip + engine), so try the known
// locations in order — newest first — and fall back across Firefox versions.
const SessionStore = (() => {
  const paths = [
    "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs", // Firefox 156+
    "resource:///modules/sessionstore/SessionStore.sys.mjs", // Firefox ≤155
  ];
  for (const path of paths) {
    try {
      return ChromeUtils.importESModule(path).SessionStore;
    } catch (_e) {
      /* try the next known location */
    }
  }
  throw new Error(
    "[Foxfold] SessionStore module not found at any known path: " +
      paths.join(", ")
  );
})();

const MOD_DIR = ["chrome", "sine-mods", "sine-workspaces", "config"];
const CONFIG_PATH = PathUtils.join(PathUtils.profileDir, ...MOD_DIR, "workspaces.json");
const DEFAULT_PATH = PathUtils.join(PathUtils.profileDir, ...MOD_DIR, "workspaces.default.json");

// SessionStore custom-tab-value keys.
const TAG_KEY = "sine-workspaces-id";
const MANUAL_KEY = "sine-workspaces-manual";
const TREE_KEY = "sine-workspaces-tree";
const SUPER_PIN_KEY = "sine-workspaces-super-pin";
const SUPER_ORDER_KEY = "sine-workspaces-super-order";
const BOOKMARK_KEY = "sine-workspaces-super-bookmark";

// Super-bookmarks outlive their tabs, so they live in the profile beside the
// snapshots. They stay out of workspaces.json, whose editors replace it whole.
const BOOKMARKS_PATH = PathUtils.join(PathUtils.profileDir, "sine-workspaces-super-bookmarks.json");
const BOOKMARK_URL = /^(https?|file):/i;
// Each window loads its own copy of this store. A window that saved a change
// bumps this pref, and the others read the list from disk again.
const BOOKMARKS_NONCE = "sine-workspaces.super-bookmarks-nonce";

// Pref used purely as a cross-window "config changed" signal (Manage page bumps it).
const NONCE_PREF = "sine-workspaces.config-nonce";

// Last workspace the user was on (any window), persisted across restarts. Used at
// startup to restore the active workspace when a window opens onto a fresh
// external / command-line tab that carries no workspace tag yet.
const LAST_ACTIVE_PREF = "sine-workspaces.last-active";

// Appearance is a live profile preference, independent of pending rules or
// workspace edits in any open Manage tab. Never use raw pref text as CSS.
const LOOK_PREF = "sine-workspaces.appearance";
const PALETTE_PREF = "sine-workspaces.palette.";
const FOLLOW_PREF = "sine-workspaces.font.follow-theme";
const FAMILY_PREF = "sine-workspaces.font.family";
const SIZE_PREF = "sine-workspaces.font.size";
const ROUND_PREF = "sine-workspaces.rounded-websites";
const INDICATOR_PREF = "sine-workspaces.container-indicator";
const LIVE_TABS_PREF = "sine-workspaces.live-tabs";
const PINS_PREF = "sine-workspaces.pins.";
// Applies until the user picks a look, and in place of an ID this version
// doesn't know. Never write it back: a saved "native" is a deliberate choice.
const DEFAULT_LOOK = "porcelain";
const hasChoice = (choices, id) => choices.some(([key]) => key === id);

export const Appearance = {
  // Keep the original preference IDs when adding their light/dark partners.
  choices: [
    ["native", "Follow Firefox"],
    ["copper-light", "Copper Light"],
    ["copper", "Copper Dark"],
    ["graphite-light", "Graphite Light"],
    ["graphite", "Graphite Dark"],
    ["porcelain", "Porcelain Light"],
    ["porcelain-dark", "Porcelain Dark"],
  ],
  palettes: [
    ["original", "Original"], ["ocean", "Ocean"], ["iris", "Iris"],
    ["rose", "Rose"], ["sand", "Sand"],
  ],
  families: [
    ["system", "System"], ["inter", "Inter"], ["plex", "IBM Plex Sans"],
    ["serif", "Noto Serif"], ["mono", "JetBrains Mono"],
  ],
  sizes: [12, 13, 14, 15, 16, 17, 18].map(px => [px, px + " px"]),
  get value() {
    const id = Services.prefs.getStringPref(LOOK_PREF, DEFAULT_LOOK);
    return hasChoice(this.choices, id) ? id : DEFAULT_LOOK;
  },
  set value(id) {
    if (hasChoice(this.choices, id)) Services.prefs.setStringPref(LOOK_PREF, id);
  },
  isLight(look) { return look === "porcelain" || look.endsWith("-light"); },
  // The same layout in the other mode, as [id, label]. Null for Follow Firefox.
  get counterpart() {
    const look = this.value;
    return this.choices.find(([id]) => id !== look && id.split("-")[0] === look.split("-")[0]) || null;
  },
  paletteFor(look) {
    if (look === "native") return "original";
    const id = Services.prefs.getStringPref(PALETTE_PREF + look, "original");
    return hasChoice(this.palettes, id) ? id : "original";
  },
  get palette() { return this.paletteFor(this.value); },
  set palette(id) {
    const look = this.value;
    if (look === "native" || !hasChoice(this.palettes, id)) return;
    if (id === "original") Services.prefs.clearUserPref(PALETTE_PREF + look);
    else Services.prefs.setStringPref(PALETTE_PREF + look, id);
  },
  get followTheme() { return Services.prefs.getBoolPref(FOLLOW_PREF, true); },
  set followTheme(on) { Services.prefs.setBoolPref(FOLLOW_PREF, on); },
  get family() {
    const id = Services.prefs.getStringPref(FAMILY_PREF, "inter");
    return hasChoice(this.families, id) ? id : "system";
  },
  set family(id) {
    if (hasChoice(this.families, id)) Services.prefs.setStringPref(FAMILY_PREF, id);
  },
  get size() {
    const px = Services.prefs.getIntPref(SIZE_PREF, 14);
    return hasChoice(this.sizes, px) ? px : 14;
  },
  set size(px) {
    if (hasChoice(this.sizes, px)) Services.prefs.setIntPref(SIZE_PREF, px);
  },
  // Apply the same validated overrides to browser chrome, Manage and the sample.
  applyStyle(node) {
    const palette = this.palette;
    if (palette === "original") delete node.dataset.sinePalette;
    else node.dataset.sinePalette = palette;
    if (this.followTheme) {
      delete node.dataset.sineFont;
      node.style.removeProperty("--sw-font-size");
    } else {
      node.dataset.sineFont = this.family;
      node.style.setProperty("--sw-font-size", this.size + "px");
    }
  },
  get rounded() { return Services.prefs.getBoolPref(ROUND_PREF, false); },
  set rounded(on) { Services.prefs.setBoolPref(ROUND_PREF, on); },
  indicators: [["line", "Left line"], ["gradient", "Gradient"], ["circle", "Circle"]],
  get indicator() {
    const id = Services.prefs.getStringPref(INDICATOR_PREF, "line");
    return hasChoice(this.indicators, id) ? id : "line";
  },
  set indicator(id) {
    if (hasChoice(this.indicators, id)) Services.prefs.setStringPref(INDICATOR_PREF, id);
  },
  liveTabModes: [["all", "All media"], ["capture", "Camera, mic and screen"], ["off", "Off"]],
  get liveTabs() {
    const mode = Services.prefs.getStringPref(LIVE_TABS_PREF, "all");
    return hasChoice(this.liveTabModes, mode) ? mode : "all";
  },
  set liveTabs(mode) {
    if (hasChoice(this.liveTabModes, mode)) Services.prefs.setStringPref(LIVE_TABS_PREF, mode);
  },
  pinStyles: [["framed", "Framed"], ["filled", "Filled"], ["minimal", "Minimal"]],
  pinColumns: [[0, "Firefox layout"], ...[2, 3, 4, 5, 6, 7, 8].map(n => [n, String(n)])],
  pinSizes: [32, 36, 40, 48].map(px => [px, px + " px"]),
  get pinStyle() {
    const style = Services.prefs.getStringPref(PINS_PREF + "style", "framed");
    return hasChoice(this.pinStyles, style) ? style : "framed";
  },
  set pinStyle(id) {
    if (hasChoice(this.pinStyles, id)) Services.prefs.setStringPref(PINS_PREF + "style", id);
  },
  get columns() {
    const count = Services.prefs.getIntPref(PINS_PREF + "columns", 6);
    return hasChoice(this.pinColumns, count) ? count : 6;
  },
  set columns(count) {
    if (hasChoice(this.pinColumns, count)) Services.prefs.setIntPref(PINS_PREF + "columns", count);
  },
  // Existing tile size choices now set the minimum before the grid wraps.
  get pinSize() {
    const size = Services.prefs.getIntPref(PINS_PREF + "size", 32);
    return hasChoice(this.pinSizes, size) ? size : 32;
  },
  set pinSize(px) {
    if (hasChoice(this.pinSizes, px)) Services.prefs.setIntPref(PINS_PREF + "size", px);
  },
  observe(callback) {
    const refresh = () => callback(this.value);
    const prefs = [LOOK_PREF, PALETTE_PREF, FOLLOW_PREF, FAMILY_PREF, SIZE_PREF, ROUND_PREF,
      INDICATOR_PREF, PINS_PREF, LIVE_TABS_PREF, "sine-workspaces.porcelain."];
    for (const pref of prefs) Services.prefs.addObserver(pref, refresh);
    return () => {
      for (const pref of prefs) Services.prefs.removeObserver(pref, refresh);
    };
  },
};

const Store = {
  _config: null,
  _loaded: false,
  _loadPromise: null,

  /** Loads once; concurrent windows share the same promise. */
  ensureLoaded() {
    return (this._loadPromise ??= this.load());
  },

  /** Loads workspaces.json, seeding from the bundled default on first run. */
  async load() {
    let raw;
    try {
      raw = await IOUtils.readJSON(CONFIG_PATH);
    } catch (_e) {
      try {
        raw = await IOUtils.readJSON(DEFAULT_PATH);
      } catch (_e2) {
        raw = { version: 1, workspaces: [] };
      }
      // Persist the seed so the user has an editable copy.
      try {
        await IOUtils.makeDirectory(PathUtils.parent(CONFIG_PATH), { createAncestors: true });
        await IOUtils.writeJSON(CONFIG_PATH, raw);
      } catch (e) {
        console.warn("[Foxfold] could not seed config:", e);
      }
    }
    this._config = this._normalize(raw);
    await this._loadBookmarks();
    this._loaded = true;
    return this._config;
  },

  /** Reloads config from disk (used after the Manage page writes changes). */
  async reload() {
    try {
      this._config = this._normalize(await IOUtils.readJSON(CONFIG_PATH));
    } catch (e) {
      console.warn("[Foxfold] reload failed:", e);
    }
    return this._config;
  },

  async save(config = this._config) {
    if (!config) return;
    await IOUtils.writeJSON(CONFIG_PATH, config, { tmpPath: CONFIG_PATH + ".tmp" });
    this._config = config;
  },

  // Both editors keep drafts. A snapshot can append workspaces while either
  // is open. Preserve those additions and reject conflicting edits instead
  // of silently replacing names, rules or the routing order.
  async saveDraft(baseline, draft) {
    const next = JSON.parse(JSON.stringify(draft));
    if (!next.workspaces.length) throw new Error("Keep at least one workspace.");
    for (const ws of next.workspaces) {
      ws.name = ws.name.trim() || ws.id;
      ws.icon = ws.icon.trim() || "•";
      ws.rules = ws.rules.filter(r => r.pattern.trim());
    }
    const current = this._normalize(await IOUtils.readJSON(CONFIG_PATH));
    const added = current.workspaces.splice(baseline.workspaces.length);
    const original = this._normalize(JSON.parse(JSON.stringify(baseline)));
    if (JSON.stringify(current) !== JSON.stringify(original)) {
      throw new Error("Workspaces changed in another tab. Reload before saving.");
    }
    next.workspaces.push(...added);
    await this.save(next);
    this.bumpNonce();
    return next;
  },

  // Publish a new workspace only once the write has succeeded. Callers can
  // then roll back any tabs staged for it if the profile isn't writable.
  async addWorkspace(workspace) {
    await this.save({ ...this.config, workspaces: [...this.workspaces, workspace] });
    this.bumpNonce();
  },

  _normalize(raw) {
    const cfg = raw && typeof raw === "object" ? raw : {};
    cfg.version = cfg.version || 1;
    cfg.badgeColor = typeof cfg.badgeColor === "string" ? cfg.badgeColor : "";
    cfg.workspaces = Array.isArray(cfg.workspaces) ? cfg.workspaces : [];
    if (!cfg.workspaces.length) {
      cfg.workspaces.push({ id: "default", name: "Default", icon: "🌐", color: "", containerId: null, rules: [] });
    }
    for (const ws of cfg.workspaces) {
      ws.id = String(ws.id || crypto.randomUUID());
      ws.name = ws.name || ws.id;
      ws.icon = ws.icon || "•";
      ws.color = ws.color || "";
      ws.containerId = ws.containerId ?? null;
      ws.rules = (Array.isArray(ws.rules) ? ws.rules : []).map((r) => ({
        ...r,
        type: r?.type === "regex" ? "regex" : "glob",
        pattern: String(r?.pattern ?? ""),
        // Rule container: an id, "none", or null = the workspace's default.
        containerId: r?.containerId ?? null,
      }));
    }
    return cfg;
  },

  get config() {
    return this._config;
  },

  get workspaces() {
    return this._config?.workspaces ?? [];
  },

  get defaultId() {
    return this.workspaces[0]?.id ?? "default";
  },

  getWorkspace(id) {
    return this.workspaces.find((w) => w.id === id) || null;
  },

  hasWorkspace(id) {
    return !!this.getWorkspace(id);
  },

  // ---- per-tab membership (persisted via SessionStore) --------------------

  nickname(tab) {
    try {
      return SessionStore.getCustomTabValue(tab, "sine-short-name") || "";
    } catch {
      return "";
    }
  },

  setNickname(tab, text) {
    SessionStore.setCustomTabValue(tab, "sine-short-name", text.trim());
  },

  treeData(tab) {
    try {
      const value = SessionStore.getCustomTabValue(tab, TREE_KEY);
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  },

  setTreeData(tab, data) {
    SessionStore.setCustomTabValue(tab, TREE_KEY, JSON.stringify(data));
  },

  isSuperPinned(tab) {
    try {
      return SessionStore.getCustomTabValue(tab, SUPER_PIN_KEY) === "1";
    } catch {
      return false;
    }
  },

  setSuperPinned(tab, enabled) {
    if (enabled) return SessionStore.setCustomTabValue(tab, SUPER_PIN_KEY, "1");
    SessionStore.deleteCustomTabValue(tab, SUPER_PIN_KEY);
    SessionStore.deleteCustomTabValue(tab, SUPER_ORDER_KEY);
  },

  // A super-pin's place among the shortcuts, or null before it has one.
  superOrder(tab) {
    try {
      const order = parseFloat(SessionStore.getCustomTabValue(tab, SUPER_ORDER_KEY));
      return Number.isFinite(order) ? order : null;
    } catch {
      return null;
    }
  },

  setSuperOrder(tab, order) {
    try {
      SessionStore.setCustomTabValue(tab, SUPER_ORDER_KEY, String(order));
    } catch (e) {
      console.warn("[Foxfold] setSuperOrder failed:", e);
    }
  },

  // ---- super-bookmarks (profile-wide, shared by every window) -------------

  _bookmarks: [],
  _bookmarkWatchers: new Set(),
  _bookmarkWrite: Promise.resolve(),
  _bookmarkStamp: -1, // the nonce this copy wrote last
  _bookmarkPref: null,

  canBookmark(url) {
    return BOOKMARK_URL.test(url || "");
  },

  // Tolerate a hand-edited file. Drop anything that could not be opened again.
  _bookmark(raw) {
    if (!raw || typeof raw !== "object" || !this.canBookmark(raw.url)) return null;
    let url;
    try {
      url = Services.io.newURI(String(raw.url)).spec;
    } catch {
      return null;
    }
    return {
      id: String(raw.id || crypto.randomUUID()),
      url,
      title: String(raw.title || "").trim().slice(0, 200) || url,
      workspaceId: raw.workspaceId ? String(raw.workspaceId) : null,
      userContextId: Math.max(0, parseInt(raw.userContextId, 10) || 0),
      // "all" shows the shortcut in every workspace, "workspace" only in its own.
      scope: raw.scope === "workspace" ? "workspace" : "all",
      // A name the user typed. Otherwise the title follows the bookmarked page.
      named: raw.named === true,
      // Its place among the shortcuts, super-pins included. Lower comes first.
      order: raw.order != null && Number.isFinite(Number(raw.order)) ? Number(raw.order) : null,
    };
  },

  async _loadBookmarks() {
    let raw = [];
    try {
      raw = (await IOUtils.readJSON(BOOKMARKS_PATH))?.bookmarks;
    } catch (_e) {
      /* no file yet */
    }
    const seen = new Set();
    const next = (Array.isArray(raw) ? raw : []).map(item => this._bookmark(item))
      .filter(item => item && !seen.has(item.id) && seen.add(item.id));
    // A list from before ordering has no places saved. It keeps the order it lists.
    let last = 0;
    for (const item of next) {
      item.order ??= Math.floor(last) + 1;
      last = Math.max(last, item.order);
    }
    next.sort((a, b) => a.order - b.order);
    // Rows and menus hold these objects. Keep the ones that are still listed.
    const known = new Map(this._bookmarks.map(item => [item.id, item]));
    this._bookmarks = next.map(item => known.has(item.id) ? Object.assign(known.get(item.id), item) : item);
  },

  get superBookmarks() {
    return this._bookmarks;
  },

  getSuperBookmark(id) {
    return this._bookmarks.find(item => item.id === id) || null;
  },

  addSuperBookmark(data) {
    const item = this._bookmark({ ...data, id: crypto.randomUUID() });
    if (!item) return null;
    item.order ??= Math.floor(Math.max(0, ...this._bookmarks.map(other => other.order))) + 1;
    this._bookmarks.push(item);
    this._bookmarks.sort((a, b) => a.order - b.order);
    this._bookmarksChanged();
    return item;
  },

  // Change fields of one bookmark. Unknown or invalid values are ignored.
  updateSuperBookmark(id, changes) {
    const item = this.getSuperBookmark(id);
    if (!item) return null;
    const next = this._bookmark({ ...item, ...changes, id });
    if (!next) return null;
    next.order ??= item.order;
    if (JSON.stringify(next) === JSON.stringify(item)) return item;
    Object.assign(item, next);
    this._bookmarks.sort((a, b) => a.order - b.order);
    this._bookmarksChanged();
    return item;
  },

  removeSuperBookmark(id) {
    const index = this._bookmarks.findIndex(item => item.id === id);
    if (index < 0) return false;
    this._bookmarks.splice(index, 1);
    this._bookmarksChanged();
    return true;
  },

  // Give bookmarks new places among the shortcuts, as [id, order] pairs,
  // with one write for all of them.
  orderSuperBookmarks(places) {
    let changed = false;
    for (const [id, order] of places) {
      const item = this.getSuperBookmark(id);
      if (!item || !Number.isFinite(order) || item.order === order) continue;
      item.order = order;
      changed = true;
    }
    if (!changed) return;
    this._bookmarks.sort((a, b) => a.order - b.order);
    this._bookmarksChanged();
  },

  // Writes queue behind each other, so the newest list always lands last.
  // Two windows changing the list at the same moment: the later write wins.
  _bookmarksChanged() {
    const data = { version: 1, bookmarks: JSON.parse(JSON.stringify(this._bookmarks)) };
    this._bookmarkWrite = this._bookmarkWrite
      .then(() => IOUtils.writeJSON(BOOKMARKS_PATH, data, { tmpPath: BOOKMARKS_PATH + ".tmp" }))
      .then(() => {
        this._bookmarkStamp = Services.prefs.getIntPref(BOOKMARKS_NONCE, 0) + 1;
        Services.prefs.setIntPref(BOOKMARKS_NONCE, this._bookmarkStamp);
      })
      .catch(e => console.warn("[Foxfold] could not save super-bookmarks:", e));
    this._notifyBookmarks();
  },

  _notifyBookmarks() {
    for (const watcher of [...this._bookmarkWatchers]) {
      try {
        watcher();
      } catch (e) {
        console.warn("[Foxfold] super-bookmark listener error:", e);
      }
    }
  },

  // Another window saved the list. Our own pending write, if any, lands first.
  async _bookmarksElsewhere() {
    if (Services.prefs.getIntPref(BOOKMARKS_NONCE, 0) === this._bookmarkStamp) return;
    await this._bookmarkWrite;
    await this._loadBookmarks();
    this._notifyBookmarks();
  },

  observeSuperBookmarks(callback) {
    this._bookmarkWatchers.add(callback);
    if (!this._bookmarkPref) {
      this._bookmarkPref = { observe: () => this._bookmarksElsewhere() };
      Services.prefs.addObserver(BOOKMARKS_NONCE, this._bookmarkPref);
    }
    return () => {
      this._bookmarkWatchers.delete(callback);
      if (this._bookmarkWatchers.size || !this._bookmarkPref) return;
      Services.prefs.removeObserver(BOOKMARKS_NONCE, this._bookmarkPref);
      this._bookmarkPref = null;
    };
  },

  // The tab that currently stands in for a bookmark carries its id.
  superBookmarkId(tab) {
    try {
      return SessionStore.getCustomTabValue(tab, BOOKMARK_KEY) || "";
    } catch {
      return "";
    }
  },

  bindSuperBookmark(tab, id) {
    try {
      if (id) SessionStore.setCustomTabValue(tab, BOOKMARK_KEY, String(id));
      else SessionStore.deleteCustomTabValue(tab, BOOKMARK_KEY);
    } catch (e) {
      console.warn("[Foxfold] bindSuperBookmark failed:", e);
    }
  },

  getTabWorkspace(tab) {
    try {
      return SessionStore.getCustomTabValue(tab, TAG_KEY) || null;
    } catch (_e) {
      return null;
    }
  },

  setTabWorkspace(tab, id) {
    try {
      SessionStore.setCustomTabValue(tab, TAG_KEY, String(id));
    } catch (e) {
      console.warn("[Foxfold] setTabWorkspace failed:", e);
    }
  },

  isManual(tab) {
    try {
      return SessionStore.getCustomTabValue(tab, MANUAL_KEY) === "1";
    } catch (_e) {
      return false;
    }
  },

  setManual(tab, manual) {
    try {
      SessionStore.setCustomTabValue(tab, MANUAL_KEY, manual ? "1" : "0");
    } catch (_e) {
      /* ignore */
    }
  },

  // ---- last-active workspace (persisted across restarts) ------------------

  getLastActiveId() {
    try {
      return Services.prefs.getStringPref(LAST_ACTIVE_PREF, "") || null;
    } catch (_e) {
      return null;
    }
  },

  setLastActiveId(id) {
    try {
      Services.prefs.setStringPref(LAST_ACTIVE_PREF, String(id || ""));
    } catch (_e) {
      /* ignore */
    }
  },

  // ---- cross-window change signal -----------------------------------------

  bumpNonce() {
    try {
      Services.prefs.setIntPref(NONCE_PREF, Services.prefs.getIntPref(NONCE_PREF, 0) + 1);
    } catch (_e) {
      /* ignore */
    }
  },

  observeConfigChange(callback) {
    const observer = {
      observe: () => callback(),
    };
    Services.prefs.addObserver(NONCE_PREF, observer);
    return () => Services.prefs.removeObserver(NONCE_PREF, observer);
  },
};

export default Store;
