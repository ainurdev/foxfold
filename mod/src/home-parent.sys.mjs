// Answers the messages of a Foxfold Home or Welcome page. Everything the page
// sends is checked here, because a page is never trusted with more than this
// list. Titles, addresses and icons go out as text for the page to print.
import { Home, HOME_URL, WELCOME_URL } from "./home.sys.mjs";
import { HomeData } from "./home-data.sys.mjs";
import { Weather } from "./home-weather.sys.mjs";
import { LAYOUTS, findPlaces, parseAddress, resolvePlace } from "./home-model.sys.mjs";
import { Appearance } from "./store.sys.mjs";
import Containers from "./containers.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
});

const VERTICAL_PREF = "sidebar.verticalTabs";
const OPEN_TABS = 6;
const MATCHES = 12;
const imageOnly = src => /^data:image\/[a-z0-9.+-]+[;,]/i.test(src || "") && src.length < 2e5 ? src : "";
const winOf = node => node?.ownerDocument?.defaultView || null; // see api.sys.mjs
const isWeb = url => /^https?:/i.test(url);

// Follows the clock setting of the computer where Firefox can read it.
const twelveHour = () => /^h1[12]$/.test(
  new Services.intl.DateTimeFormat(undefined, { timeStyle: "short" }).resolvedOptions().hourCycle);

export class FoxfoldHomeParent extends JSWindowActorParent {
  actorCreated() {
    this.shown = new Set(); // addresses this page already knows
    Home.pages.add(this);
  }

  didDestroy() {
    Home.detach(this);
  }

  // A page can move to another window or container, so look its tab up each time.
  get tab() {
    const browser = this.browsingContext?.top.embedderElement;
    return winOf(browser)?.gBrowser?.getTabForBrowser(browser) || null;
  }
  get win() { return winOf(this.browsingContext?.top.embedderElement); }

  // Which page this is: "home", "welcome" or null for anything unexpected. The
  // actor only matches our addresses, but a frame or another principal must
  // not pass either.
  get kind() {
    try {
      const { documentPrincipal: principal, documentURI } = this.manager;
      if (this.browsingContext.parent || !principal.isContentPrincipal || !this.tab) return null;
      const [address] = documentURI.spec.split(/[?#]/);
      if (principal.spec.split(/[?#]/)[0] !== address) return null;
      return { [HOME_URL]: "home", [WELCOME_URL]: "welcome" }[address] || null;
    } catch {
      return null;
    }
  }
  get isPrivate() {
    return this.manager.documentPrincipal.privateBrowsingId > 0 || lazy.PrivateBrowsingUtils.isWindowPrivate(this.win);
  }

  // A refusal is an answer the page can show, not a browser error.
  async receiveMessage(message) {
    try {
      return { answer: await this.answer(message) };
    } catch (error) {
      return { error: error.message };
    }
  }

  answer({ name, data }) {
    const { kind } = this;
    if (!kind) throw new Error("Unknown page.");
    if (this.isPrivate) return { private: true };
    const handler = Object.hasOwn(MESSAGES, name) ? MESSAGES[name] : kind === "welcome" && Object.hasOwn(WELCOME, name) && WELCOME[name];
    if (!handler) throw new Error("Unknown message.");
    return handler.call(this, data && typeof data === "object" ? data : {});
  }

  async push() {
    try {
      if (!this.browsingContext?.isActive || this.isPrivate) return;
      const state = await this.state();
      if (state) this.sendAsyncMessage("state", state);
    } catch { /* The page closed in the meantime. */ }
  }

  // Which workspace and container this tab belongs to. While you view another
  // workspace the page keeps its own, exactly like its row in the sidebar.
  context() {
    const { tab, win } = this;
    const entry = Home.windows.get(win);
    const store = entry?.store;
    const id = store && (store.getTabWorkspace(tab) || store.defaultId);
    const ws = store?.getWorkspace(id) || store?.workspaces[0] || { id: "default", name: "Tabs", icon: "🌐" };
    return { tab, win, store, controller: entry?.controller, ws };
  }

  async state() {
    if (this.kind === "welcome") return this.welcomeState();
    const data = await HomeData.load();
    const { tab, store, controller, ws } = this.context();
    const containersOn = Services.prefs.getBoolPref("privacy.userContext.enabled", false);
    for (const link of data.links) this.shown.add(link.url);
    this.refreshWeather(data.places);
    return {
      layout: Home.layout, layouts: LAYOUTS, enabled: Home.enabled, active: Home.active, owner: Home.otherOwner,
      dark: this.dark, locale: Services.locale.regionalPrefsLocales[0] || "en-US", h12: twelveHour(),
      ws: { id: ws.id, name: ws.name, icon: ws.icon },
      ct: containersOn ? tab.userContextId : null,
      spaces: (store?.workspaces || [ws]).map(({ id, name, icon }) => ({ id, name, icon })),
      containers: containersOn ? [{ id: 0, name: "No container", color: "" },
        ...Containers.list().map(({ userContextId: id, name, color }) => ({ id, name, color }))] : [],
      links: data.links, tone: data.tone, readOnly: HomeData.readOnly,
      unit: data.unit || (/-(US|LR|BS|BZ|KY|PW)\b/.test(Services.locale.regionalPrefsLocales[0]) ? "f" : "c"),
      places: data.places.map(({ id, weather }) => ({ ...resolvePlace(id), weather })), main: data.main,
      weather: Weather.view(data.places),
      ...this.work(controller, ws.id, tab),
    };
  }

  // Light or dark, from the chosen look. Follow Firefox uses the window's.
  get dark() {
    const look = Appearance.value;
    return look === "native" ? this.win.matchMedia("(prefers-color-scheme: dark)").matches : !Appearance.isLight(look);
  }

  refreshWeather(places) {
    // A Home tab in the background may ask for its state, but not for weather.
    // It asks again when it is shown.
    if (!this.browsingContext?.isActive || (!places.some(place => place.weather) && !Weather.readings)) return;
    Weather.refresh(places).then(changed => { if (changed) Home.changed(); });
  }

  // Tabs to go back to. Reads what the strip already knows and never wakes one.
  work(controller, wsId, own) {
    const result = { tabs: [], parked: [], resume: null };
    if (!controller) return result;
    const { tree } = controller;
    const tabs = controller.orderedTabs(wsId).filter(tab => tab !== own && this.isPage(controller, tab));
    // The same test as Parked branches in the sidebar: a folded branch whose
    // first tab is asleep, outside any other fold.
    result.parked = tabs.filter(tab => this.isParked(controller, tab)).map(tab => this.describe(controller, tab));
    const recent = tabs.sort((a, b) => b.lastAccessed - a.lastAccessed);
    result.tabs = recent.filter(tab => !this.isParked(controller, tab) && !tree.hidden(tab)).slice(0, OPEN_TABS)
      .map(tab => this.describe(controller, tab));
    if (recent.length) result.resume = this.describe(controller, recent[0]);
    return result;
  }

  isPage(controller, tab) {
    const url = controller.tools.url(tab);
    return !tab.closing && !!url && url !== "about:blank" && !controller.isNewTab(url) && !url.startsWith(HOME_URL);
  }

  isParked({ tree, isLoaded }, tab) {
    return tree.folded(tab) && !tree.hidden(tab) && !isLoaded(tab);
  }

  describe(controller, tab) {
    const { tree } = controller;
    const store = Home.windows.get(controller.win).store;
    const branch = tree.branch(tab);
    const url = controller.tools.url(tab);
    let root = tab;
    while (tree.parent(root)) root = tree.parent(root);
    if (isWeb(url)) this.shown.add(url);
    return {
      id: Home.idOf(tab), title: store.nickname(tab) || tab.label || url, url, ct: tab.userContextId,
      ws: store.getTabWorkspace(tab) || store.defaultId, loaded: controller.isLoaded(tab),
      nested: branch.length - 1, asleep: branch.filter(item => !controller.isLoaded(item)).length,
      parked: this.isParked(controller, tab),
      under: root === tab ? "" : store.nickname(root) || root.label,
      icon: imageOnly(tab.getAttribute("image")),
    };
  }

  // ---- Welcome ---------------------------------------------------------------

  welcomeState() {
    const { tab, store, controller, ws } = this.context();
    const spaces = store?.workspaces || [ws];
    return {
      welcome: true, layout: Home.layout, picked: Home.chosenLayout, layouts: LAYOUTS, dark: this.dark,
      vertical: Services.prefs.getBoolPref(VERTICAL_PREF, false),
      look: Appearance.value, looks: Appearance.choices,
      ws: controller?.activeId || ws.id, newTab: Home.enabled, owner: Home.otherOwner,
      containers: Services.prefs.getBoolPref("privacy.userContext.enabled", false)
        ? Containers.list().map(({ userContextId: id, name, color }) => ({ id, name, color })) : [],
      spaces: spaces.map(({ id, name, icon, containerId }) => ({ id, name, icon, ct: Number(containerId || 0),
        tabs: controller ? controller.orderedTabs(id).filter(item => item !== tab && this.isPage(controller, item))
          .slice(0, 4).map(item => ({ title: item.label, icon: imageOnly(item.getAttribute("image")) })) : [] })),
    };
  }
}

// ---- messages from both pages ------------------------------------------------

const MESSAGES = {
  state() { return this.state(); },

  // Icons Firefox already has. Never asks a site for one, and only answers for
  // addresses this page was given.
  async icons({ urls }) {
    const result = {};
    for (const url of (Array.isArray(urls) ? urls : []).slice(0, 200)) {
      if (!this.shown.has(url)) continue;
      try {
        const icon = await lazy.PlacesUtils.favicons.getFaviconForPage(Services.io.newURI(url), 64);
        const src = imageOnly(icon?.dataURI?.spec);
        if (src) result[url] = src;
      } catch { /* No icon stored. The page draws an initial. */ }
    }
    return result;
  },

  // Firefox bookmarks to copy from. Reading them changes nothing.
  async bookmarks({ query }) {
    const words = String(query || "").trim().slice(0, 200);
    const { bookmarks } = lazy.PlacesUtils;
    const found = words ? await bookmarks.search({ query: words }) : await bookmarks.getRecent(40);
    const seen = new Set(), result = [];
    for (const item of found) {
      const url = isWeb(item.url?.href) ? parseAddress(item.url.href) : null;
      if (!url || seen.has(url)) continue;
      seen.add(url);
      this.shown.add(url);
      result.push({ title: item.title || "", url });
      if (result.length >= MATCHES) break;
    }
    return result;
  },

  saveLink({ id, title, address, ws, ct }) {
    const { store } = this.context();
    const old = id && HomeData.current?.links.find(link => link.id === id);
    if (ws != null && !store?.hasWorkspace(ws) && old?.ws !== ws) throw new Error("That workspace no longer exists.");
    if (ct != null && ct !== 0 && !Containers.exists(ct) && old?.ct !== ct) throw new Error("That container no longer exists.");
    return HomeData.saveLink({ id, title, address, ws, ct });
  },
  removeLink({ id, expect }) { return HomeData.removeLink(id, expect); },
  restoreLink({ link, index, expect }) { return HomeData.restoreLink(link, { index, expect }); },

  places({ query, taken }) {
    return findPlaces(String(query || "").slice(0, 80), Array.isArray(taken) ? taken : []);
  },
  addPlace({ id }) { return HomeData.addPlace(id); },
  editPlace({ id, weather, remove, main }) { return HomeData.editPlace(id, { weather, remove, main }); },
  setChoices({ unit, layout, tone }) { return HomeData.setChoices({ unit, layout, tone }); },

  setHome({ enabled, layout }) {
    if (typeof enabled === "boolean") Home.enabled = enabled;
    if (layout) Home.layout = layout;
  },

  async openLink({ id, where }) {
    const data = await HomeData.load();
    const link = data.links.find(item => item.id === id);
    const { controller, win, tab } = this.context();
    if (!link || !tab) throw new Error("This shortcut was removed.");
    if (where === "window") {
      win.openWebLinkIn(link.url, "window", { userContextId: tab.userContextId,
        triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({ userContextId: tab.userContextId }) });
    } else if (controller) controller.openLink(tab, link.url, ["tab", "background"].includes(where) ? where : "current");
    else tab.linkedBrowser.loadURI(Services.io.newURI(link.url), {
      triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({ userContextId: tab.userContextId }) });
  },

  // Open tabs and parked branches from every normal window.
  find({ query }) {
    const { controller, tab: own } = this.context();
    const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    if (!controller || !words.length) return { tabs: [], parked: [] };
    const result = { tabs: [], parked: [] };
    for (const { controller: other, tab, text } of controller.tools.entries()) {
      if (tab === own || !this.isPage(other, tab) || !words.every(word => text.some(part => part.includes(word)))) continue;
      const list = this.isParked(other, tab) ? result.parked : result.tabs;
      if (list.length < MATCHES) list.push(this.describe(other, tab));
    }
    return result;
  },

  // Choosing a tab may wake it. Choosing a parked branch only unfolds it.
  goTo({ id }) {
    const tab = Home.tabFor(String(id));
    const controller = tab && Home.windows.get(winOf(tab))?.controller;
    if (!controller) throw new Error("This tab was closed.");
    if (this.isParked(controller, tab)) controller.expandParked(tab);
    else if (controller === this.context().controller) controller.leaveFor(this.tab, tab);
    else controller.select(tab);
    if (controller.win !== this.win) controller.win.focus();
  },

  // The link Open-Meteo asks for beside its readings.
  credit() {
    this.win.openWebLinkIn("https://open-meteo.com/", "tab", {
      triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal({}) });
  },
  settings() { this.win.openPreferences("paneWorkspaces"); },
  // Firefox's own way to type an address or a search.
  addressBar() { this.win.openLocation(); },
  replay() { Home.open(this.win, WELCOME_URL); },
};

// ---- messages from Welcome only ------------------------------------------------

const WELCOME = {
  // Welcome changes nothing until this arrives, and then only what its owner
  // touched. Skip sends nothing but "close". It applies everything or nothing:
  // first the checks, then the two files that can refuse, and the preferences
  // last, because those can't fail.
  async apply({ vertical, look, workspace, addWorkspace, layout, newTab, link }) {
    const { store, controller } = this.context();
    const name = typeof addWorkspace === "string" ? addWorkspace.trim().slice(0, 60) : "";
    const added = name && store ? Services.uuid.generateUUID().toString().slice(1, -1) : null;
    const spaceId = id => id === "new" ? added : id ?? null;
    let saved = null;
    if (link?.address) {
      const ws = spaceId(link.ws), ct = link.ct ?? null;
      if (link.ws != null && ws !== added && !store?.hasWorkspace(ws)) throw new Error("That workspace no longer exists.");
      if (ct !== null && ct !== 0 && !Containers.exists(ct)) throw new Error("That container no longer exists.");
      saved = await HomeData.saveLink({ address: link.address, title: link.title, ws, ct });
    }
    if (added) {
      try {
        await store.addWorkspace({ id: added, name, icon: "✨", color: "", containerId: null, rules: [] });
      } catch (error) {
        console.error("[Foxfold] could not add a workspace:", error);
        if (saved) await HomeData.removeLink(saved.link.id);
        throw new Error("Foxfold couldn’t save the new workspace. Nothing was changed.");
      }
    }
    if (typeof vertical === "boolean") Services.prefs.setBoolPref(VERTICAL_PREF, vertical);
    if (typeof look === "string") Appearance.value = look;
    if (newTab === true && LAYOUTS.some(([id]) => id === layout)) Home.layout = layout;
    if (typeof newTab === "boolean") Home.enabled = newTab;
    const wsId = spaceId(workspace);
    if (wsId && store?.hasWorkspace(wsId) && controller && wsId !== controller.activeId) controller.switchTo(wsId);
  },

  close({ open }) {
    const { win, tab } = this;
    const { gBrowser } = win;
    const last = gBrowser.tabs.filter(item => item.isOpen).length === 1;
    if (open || last) win.BrowserCommands.openTab();
    gBrowser.removeTab(tab, { animate: false, skipSessionStore: true });
  },
};
