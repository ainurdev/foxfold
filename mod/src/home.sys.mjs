// Foxfold Home and Welcome, the browser side. One instance per process, loaded
// from its chrome://sine/ address by every window, like api.sys.mjs.
//
// Both pages are about: pages with an ordinary content principal, never the
// browser's own. All they can do is send home-parent.sys.mjs a short list of
// messages. Private windows get no data, even when the address is typed there.
//
// Home is off until its owner turns it on. It uses the same switch extensions
// use for the New Tab page and never takes that switch from another owner.
import { HomeData } from "./home-data.sys.mjs";
import { LAYOUTS, suggestedLayout } from "./home-model.sys.mjs";
import { smoothLeaving } from "./home-leave.sys.mjs";
import { Appearance } from "./store.sys.mjs";
import { setTimeout, clearTimeout } from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AboutNewTab: "resource:///modules/AboutNewTab.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

export const HOME_URL = "about:foxfold";
export const WELCOME_URL = "about:foxfold-welcome";
const PAGES = { foxfold: "home.html", "foxfold-welcome": "welcome.html" };
const CODE = "chrome://sine/content/sine-workspaces/src/";

const ENABLED_PREF = "sine-workspaces.home.enabled";
const LAYOUT_PREF = "sine-workspaces.home.layout";
// "pending" from the moment a new install is recognized until Welcome opens.
const WELCOME_PREF = "sine-workspaces.welcome";
// Firefox keeps private windows on their own page while this is true and no
// extension says otherwise. Home needs that only while new tabs open Home, so
// it changes the default for this run then, and puts the old one back after.
const GUARD_PREF = "browser.newtab.extensionControlled";

const isPrivate = win => lazy.PrivateBrowsingUtils.isWindowPrivate(win);

function registerPage(name, file) {
  const page = Services.io.newURI("chrome://sine-workspaces/content/home/" + file);
  const flags = Ci.nsIAboutModule.ALLOW_SCRIPT | Ci.nsIAboutModule.HIDE_FROM_ABOUTABOUT |
    Ci.nsIAboutModule.IS_SECURE_CHROME_UI;
  const module = {
    QueryInterface: ChromeUtils.generateQI(["nsIAboutModule"]),
    getURIFlags: () => flags,
    getChromeURI: () => page,
    newChannel(uri, loadInfo) {
      const channel = Services.io.newChannelFromURIWithLoadInfo(page, loadInfo);
      channel.originalURI = uri;
      // A chrome: file would otherwise run as the browser itself.
      channel.owner = Services.scriptSecurityManager.createContentPrincipal(uri, loadInfo.originAttributes);
      return channel;
    },
  };
  Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
    Components.ID(Services.uuid.generateUUID().toString()), "Foxfold " + name,
    "@mozilla.org/network/protocol/about;1?what=" + name,
    { QueryInterface: ChromeUtils.generateQI(["nsIFactory"]), createInstance: iid => module.QueryInterface(iid) });
}

export const Home = {
  available: false,
  URL: HOME_URL,
  WELCOME: WELCOME_URL,
  layouts: LAYOUTS,
  watchers: new Set(), // open Settings pages
  windows: new Map(), // window -> { controller, store, stop }
  pages: new Set(), // live parent actors
  tabIds: new WeakMap(),
  tabsById: new Map(),

  // Runs as soon as the first window loads Foxfold, before session restore
  // opens tabs. If any part fails, Firefox keeps its own New Tab.
  start() {
    if (this.started) return;
    this.started = true;
    try {
      if (typeof lazy.AboutNewTab.newTabURL !== "string") throw new Error("no New Tab switch");
      for (const [name, file] of Object.entries(PAGES)) registerPage(name, file);
      ChromeUtils.registerWindowActor("FoxfoldHome", {
        parent: { esModuleURI: CODE + "home-parent.sys.mjs" },
        child: { esModuleURI: CODE + "home-child.sys.mjs", events: { DOMDocElementInserted: {} } },
        matches: [HOME_URL + "*"],
      });
      this.available = true;
    } catch (error) {
      console.error("[Foxfold] Home is unavailable, keeping Firefox's New Tab:", error);
      return;
    }
    const announce = () => {
      this.reconcile();
      this.changed();
      for (const watcher of this.watchers) watcher();
    };
    Services.prefs.addObserver(ENABLED_PREF, announce);
    Services.prefs.addObserver(LAYOUT_PREF, announce);
    Services.obs.addObserver(announce, "newtab-url-changed");
    Appearance.observe(() => this.changed());
    HomeData.listeners.add(() => this.changed());
    this.reconcile();
  },

  // ---- the New Tab switch --------------------------------------------------

  get enabled() { return Services.prefs.getBoolPref(ENABLED_PREF, false); },
  set enabled(on) { Services.prefs.setBoolPref(ENABLED_PREF, !!on); },

  get chosenLayout() {
    const id = Services.prefs.getStringPref(LAYOUT_PREF, "");
    return LAYOUTS.some(([known]) => known === id) ? id : null;
  },
  get layout() { return this.chosenLayout || suggestedLayout(Appearance.value); },
  set layout(id) {
    if (LAYOUTS.some(([known]) => known === id)) Services.prefs.setStringPref(LAYOUT_PREF, id);
  },

  // Whether new tabs open Home right now, and otherwise who has the switch.
  get active() { return this.available && lazy.AboutNewTab.newTabURL === HOME_URL; },
  get otherOwner() {
    if (!this.available) return null;
    const { newTabURL, newTabURLOverridden } = lazy.AboutNewTab;
    if (!newTabURLOverridden || newTabURL === HOME_URL) return null;
    try {
      const policy = WebExtensionPolicy.getByURI(Services.io.newURI(newTabURL));
      if (policy) return policy.name;
    } catch { /* Not an extension. */ }
    return "Another add-on or setting";
  },

  // Take the switch only when nobody else has it, and give back only our own
  // value. When the other owner lets go, Firefox announces it and this runs
  // again, so there is no polling and no fight.
  reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const { AboutNewTab } = lazy;
      const want = this.available && this.enabled;
      if (want && !AboutNewTab.newTabURLOverridden) {
        this.guardPrivate(true); // before any private window can look
        AboutNewTab.newTabURL = HOME_URL;
      } else if (!want && AboutNewTab.newTabURL === HOME_URL) {
        AboutNewTab.resetNewTabURL();
      }
    } catch (error) {
      console.error("[Foxfold] could not change the New Tab page:", error);
    } finally {
      this.guardPrivate(this.active);
      this.reconciling = false;
    }
  },

  // `guard` holds the default from before, null for none, while Home changes it.
  guardPrivate(on) {
    const { prefs } = Services, defaults = prefs.getDefaultBranch("");
    if (on === (this.guard !== undefined)) return;
    if (on) {
      try {
        this.guard = defaults.getBoolPref(GUARD_PREF);
      } catch {
        this.guard = null; // no default, only a saved value or nothing
      }
      defaults.setBoolPref(GUARD_PREF, true);
      return;
    }
    const before = this.guard;
    this.guard = undefined;
    if (before !== null) defaults.setBoolPref(GUARD_PREF, before);
    else {
      // Deleting a default also deletes a saved value, which isn't ours.
      const saved = prefs.prefHasUserValue(GUARD_PREF) ? prefs.getBoolPref(GUARD_PREF) : null;
      defaults.deleteBranch(GUARD_PREF);
      if (saved !== null) prefs.setBoolPref(GUARD_PREF, saved);
    }
  },

  // ---- windows and pages ---------------------------------------------------

  register(controller, store) {
    const { win } = controller;
    const stop = controller.onChange(() => this.changed(win));
    const stopSmoothing = !this.available ? () => {} : smoothLeaving(win, {
      isHome: url => [HOME_URL, WELCOME_URL].includes(String(url).split(/[?#]/)[0]),
      blank: Services.io.newURI("about:blank"),
      later: run => Services.tm.dispatchToMainThread(run),
    });
    this.windows.set(win, { controller, store, stop: () => { stop(); stopSmoothing(); } });
    // A restored Home tab can load before the page exists on a slow start.
    const browser = win.gBrowser.selectedBrowser;
    if (this.available && browser.currentURI?.spec.startsWith(HOME_URL) &&
        browser.documentURI && !browser.documentURI.spec.startsWith(HOME_URL)) browser.reload();
    this.changed(win);
  },

  unregister(controller) {
    this.windows.get(controller.win)?.stop();
    this.windows.delete(controller.win);
  },

  // Tab events come in bursts. Send visible pages one update per burst.
  // Hidden pages ask again when they are shown.
  changed(win = null) {
    if (!this.pages.size || this.timer) return;
    if (win && ![...this.pages].some(page => page.win === win)) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      for (const page of this.pages) page.push();
    }, 120);
  },

  // Nothing is kept while no page is open.
  detach(page) {
    this.pages.delete(page);
    if (this.pages.size) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.tabIds = new WeakMap();
    this.tabsById.clear();
  },

  // Names for tabs that mean nothing outside this process.
  idOf(tab) {
    if (!this.tabIds.has(tab)) {
      const id = "t" + (this.lastTabId = (this.lastTabId || 0) + 1);
      this.tabIds.set(tab, id);
      this.tabsById.set(id, new WeakRef(tab));
    }
    return this.tabIds.get(tab);
  },

  tabFor(id) {
    const tab = this.tabsById.get(id)?.deref();
    if (tab?.isOpen) return tab;
    this.tabsById.delete(id);
    return null;
  },

  // Open Home or Welcome in a tab of its own, whatever new tabs show.
  open(win, url = HOME_URL) {
    if (!this.available || isPrivate(win)) return null;
    const { gBrowser } = win;
    const open = url === WELCOME_URL &&
      [...gBrowser.tabs].find(tab => tab.linkedBrowser?.currentURI?.spec === WELCOME_URL);
    const tab = open || gBrowser.addTrustedTab(url, { skipAnimation: true });
    const controller = this.windows.get(win)?.controller;
    if (controller) controller.select(tab);
    else gBrowser.selectedTab = tab;
    return tab;
  },

  // ---- first run -----------------------------------------------------------

  // Must run before Store.load() writes the first workspaces.json. An existing
  // user is anyone with a workspace file, any Foxfold preference or any of the
  // folders older versions made. They never see Welcome on their own.
  checkInstall(profile = PathUtils.profileDir) {
    return (this.installCheck ??= (async () => {
      if (Services.prefs.getStringPref(WELCOME_PREF, "")) return;
      const traces = [
        ["chrome", "sine-mods", "sine-workspaces", "config", "workspaces.json"],
        ["sine-workspaces-ipc"], ["sine-workspaces-snapshots"], ["sine-workspaces-home"],
      ];
      const known = Services.prefs.getChildList("sine-workspaces.").some(pref => Services.prefs.prefHasUserValue(pref));
      const found = known || (await Promise.all(traces.map(path =>
        IOUtils.exists(PathUtils.join(profile, ...path)).catch(() => true)))).includes(true);
      Services.prefs.setStringPref(WELCOME_PREF, found ? "done" : "pending");
    })());
  },

  // Show Welcome once, in the first normal window. A popup or private window
  // leaves it for the next one. Every later window sees "done".
  async welcome(win) {
    const waiting = () => Services.prefs.getStringPref(WELCOME_PREF, "") === "pending";
    if (!this.available || !waiting() || isPrivate(win) || !win.toolbar.visible) return null;
    await win.SessionStore?.promiseAllWindowsRestored;
    if (!waiting() || win.closed) return null;
    Services.prefs.setStringPref(WELCOME_PREF, "done");
    // Firefox was started by a link. Leave that page in front.
    const start = win.arguments?.[0];
    const link = typeof start === "string" && /^(https?|file):/i.test(start) &&
      start !== win.HomePage?.get() && win.gBrowser.selectedTab;
    const tab = this.open(win, WELCOME_URL);
    if (tab && link?.isOpen) this.windows.get(win)?.controller.select(link);
    return tab;
  },
};
