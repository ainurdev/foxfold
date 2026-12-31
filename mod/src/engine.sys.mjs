// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// Foxfold — per-window workspace controller.
//
// One instance per browser window. Owns tab visibility for that window: it hides
// tabs (pinned + normal + grouped) that don't belong to the active workspace and
// shows the ones that do. It also routes new tabs: URL rules on tab creation
// pick a workspace + container, otherwise the active workspace's default
// container applies. A new tab that is in front of you (an external link from
// Slack/Telegram, or a selected tab a rule moves) takes you to its workspace;
// background tabs move quietly.
//
// Visiting a workspace never opens a tab. If it has no loaded tab and no New
// Tab, the window VIEWS it: the sidebar lists its tabs with no active row, and
// Firefox keeps the page from the previous workspace selected (see `viewing`).
//
// Tab groups (folders) are workspace-bound: every tab in a group carries the
// group's workspace. A tab joining a group (drag, "Move to group") is retagged
// to that group's workspace, and moving a grouped tab to another workspace
// takes it out of the group — so a folder never straddles workspaces and its
// tabs show wherever the folder shows.

import Store from "./store.sys.mjs";
import Rules from "./rules.sys.mjs";
import Containers from "./containers.sys.mjs";
import { TabTree } from "./tree.sys.mjs";
import { WorkspaceTools, isPrivate } from "./tools.sys.mjs";
import { WorkspaceSnapshots } from "./snapshots.sys.mjs";
import { hasCaptureSession } from "./media.sys.mjs";

// Genuine "fresh tab" pages. A bare about:blank / "" is deliberately excluded:
// Firefox's real new tab is about:newtab/home, so a bare about:blank with no
// typed URL is a special trusted tab (e.g. Customize Toolbar) we must not touch.
// Foxfold Home stays on the list while it is turned off: a tab may still show it.
const NEWTAB = new Set(["about:newtab", "about:home", "chrome://browser/content/blanktab.html", "about:foxfold"]);

export class WorkspacesController {
  constructor(win) {
    this.win = win;
    this.gBrowser = win.gBrowser;
    this.tree = new TabTree(this);
    this.tools = new WorkspaceTools(this);
    this.snapshots = new WorkspaceSnapshots(this);
    this.activeId = null;
    this.superPins = new Set();
    this._superOrder = new WeakMap(); // super-pinned tab -> its place among the shortcuts
    this._startupTabs = new WeakSet(); // blank tabs Firefox opened before the workspaces existed
    this.bookmarkTabs = new Map(); // super-bookmark id -> its open tab in this window
    this._bookmarkSeen = new WeakMap(); // bound tab -> the state its bookmark last took from it
    this.lastActiveByWs = new Map(); // wsId -> tab (remembered active tab)
    // tab -> when it was last in front, as a running number. Firefox's own
    // lastAccessed also counts opening a tab in the background.
    this._focusOrder = new WeakMap();
    this._focusCount = 0;
    this.listeners = new Set();
    // Keep the original selection until the first real navigation, in case
    // a typed URL routes away. Never retain a closed source tab.
    this._pendingRule = new WeakMap();
    this._adopt = null; // { wsId, manual } for the next tab WE open (see #openTab)
    this._switching = false;
    this._source = null; // the selected tab left behind while viewing
    this._heir = null; // the tab replacing it, without leaving the view
    this._boundHandlers = {};
    this._tabsProgress = null;
  }

  // ---- lifecycle -----------------------------------------------------------

  init() {
    // Heal folders that already straddle workspaces (tabs moved into another
    // workspace's group before groups were workspace-bound) so their stray
    // tabs show up in the folder instead of staying hidden.
    this.#normalizeGroups();

    // Choose the initial active workspace. Normally it's the restored selected
    // tab's workspace. But on a cold start triggered by an external link (a
    // Slack message, etc.), Firefox creates and selects that tab before this
    // controller exists, so it carries no workspace tag. Falling back to the
    // default here would yank the user out of the workspace they left — and hide
    // it — which reads as "the link just opened an empty new tab". So when the
    // selected tab is untagged, restore the last workspace the user was on.
    const selTag = Store.getTabWorkspace(this.gBrowser.selectedTab);
    if (selTag && Store.hasWorkspace(selTag)) {
      this.activeId = selTag;
    } else {
      const last = Store.getLastActiveId();
      this.activeId = last && Store.hasWorkspace(last) ? last : Store.defaultId;
    }

    // Tag any untagged tabs (fresh profile / imported session / a brand-new
    // external tab created before we wired up) into the ACTIVE workspace, so
    // they stay visible instead of being hidden away in the default one.
    const untagged = [];
    for (const tab of this.gBrowser.tabs) {
      if (Store.isSuperPinned(tab)) this.#pin(tab);
      this.#adoptBookmark(tab);
      const id = Store.getTabWorkspace(tab);
      if (!id) {
        Store.setTabWorkspace(tab, this.activeId);
        untagged.push(tab);
      } else if (!Store.hasWorkspace(id)) Store.setTabWorkspace(tab, Store.defaultId);
    }
    Store.setLastActiveId(this.activeId);
    this.#noteFocus(this.gBrowser.selectedTab);
    this._stopBookmarks = Store.observeSuperBookmarks(() => this.#bookmarksChanged());

    this.tree.init();
    this.#wire();
    this.applyVisibility();
    this.emit();
    for (const tab of untagged) this.#watchStartupTab(tab);
  }

  destroy() {
    this.tools.destroy();
    this.tree.destroy();
    const c = this.gBrowser.tabContainer;
    c.removeEventListener("TabOpen", this._boundHandlers.open);
    c.removeEventListener("TabClose", this._boundHandlers.close);
    c.removeEventListener("TabSelect", this._boundHandlers.select);
    c.removeEventListener("TabMultiSelect", this._boundHandlers.multi);
    c.removeEventListener("mousedown", this._boundHandlers.mousedown, true);
    c.removeEventListener("TabGrouped", this._boundHandlers.grouped);
    c.removeEventListener("SSTabRestoring", this._boundHandlers.restore);
    this.superPins.clear();
    this._stopBookmarks?.();
    this.bookmarkTabs.clear();
    this._restoreAddTab?.();
    this._restoreRemoveTab?.();
    this._restoreBulkClose?.();
    this._source = null;
    if (this._tabsProgress) this.gBrowser.removeTabsProgressListener(this._tabsProgress);
    this.listeners.clear();
  }

  #wire() {
    const c = this.gBrowser.tabContainer;
    this._boundHandlers.open = (e) => this.#onTabOpen(e.target, e.detail);
    this._boundHandlers.close = (e) => this.#onTabClose(e.target);
    this._boundHandlers.select = (e) => this.#onTabSelect(e.target, e.detail?.previousTab);
    // Firefox dispatches TabGrouped on the GROUP (bubbling) with the tab in
    // `detail` — see tab.js #updateOnTabGrouped.
    this._boundHandlers.grouped = (e) => this.#onTabGrouped(e.detail);
    this._boundHandlers.restore = ({ target: tab }) => {
      if (!tab.isOpen) return;
      // A restored tab keeps the container it was saved with.
      this._startupTabs.delete(tab);
      const adopted = this.#adoptBookmark(tab);
      const pinned = Store.isSuperPinned(tab);
      const order = pinned ? Store.superOrder(tab) : null;
      if (this.superPins.has(tab) === pinned && (order === null || order === this._superOrder.get(tab))) {
        if (adopted) this.emit();
        return;
      }
      if (pinned) this.#pin(tab);
      else this.superPins.delete(tab);
      this.emit();
    };
    c.addEventListener("SSTabRestoring", this._boundHandlers.restore);
    c.addEventListener("TabOpen", this._boundHandlers.open);
    c.addEventListener("TabClose", this._boundHandlers.close);
    c.addEventListener("TabSelect", this._boundHandlers.select);
    c.addEventListener("TabGrouped", this._boundHandlers.grouped);
    // Firefox adds the selected tab to every multi-selection. While viewing,
    // drop that hidden page again. Firefox then selects one of the others.
    this._boundHandlers.multi = () => {
      if (this.viewing) this.gBrowser.removeFromMultiSelectedTabs(this._source);
    };
    // Alt+click pairs a row with the selected tab in a split view.
    this._boundHandlers.mousedown = (e) => {
      const tab = e.button === 0 && e.altKey && this.viewing && e.target.closest?.(".tabbrowser-tab");
      if (tab) this.select(tab);
    };
    c.addEventListener("TabMultiSelect", this._boundHandlers.multi);
    c.addEventListener("mousedown", this._boundHandlers.mousedown, true);
    this.#installOpenHandler();
    this.#installCloseHandler();
    this.#installBulkCloseHandler();

    // Rule fallback for new tabs whose URL wasn't known when they opened (a
    // Ctrl+T tab the user then types into): evaluate once, on the first real
    // top-level URL. New-tab pages don't count — they'd use the one shot up.
    this._tabsProgress = {
      onLocationChange: (browser, webProgress, _request, location, _flags) => {
        if (!webProgress?.isTopLevel) return;
        const tab = this.gBrowser.getTabForBrowser(browser);
        if (!tab) return;
        const spec = location?.spec || "";
        this.tools.navigated(tab, spec);
        if (spec && spec !== "about:blank" && this._startupTabs.delete(tab) && this.#isFresh(spec)) {
          this.win.setTimeout(() => this.#containBlankTab(tab), 0);
        }
        if (!this._pendingRule.has(tab)) return;
        if (!spec || spec === "about:blank" || this.isNewTab(spec)) return;
        const pending = this._pendingRule.get(tab);
        this._pendingRule.delete(tab); // creation-only: evaluate exactly once
        if (Store.isManual(tab)) return;
        const hit = Rules.match(Store.workspaces, spec);
        if (!hit) return this.tools.track(tab, spec);
        // Removing the old tab inside this callback destroys the native
        // progress listener while Firefox is still dispatching the event.
        this.win.setTimeout(() => {
          if (!tab.isOpen || tab.linkedBrowser !== browser || Store.isManual(tab) ||
              !Store.hasWorkspace(hit.workspace.id)) return;
          this.#route(tab, hit, spec, pending);
        }, 0);
      },
    };
    this.gBrowser.addTabsProgressListener(this._tabsProgress);
  }

  // ---- observers -----------------------------------------------------------

  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  emit(snapshot = null) {
    this.#followBookmarks();
    for (const cb of this.listeners) {
      try {
        cb(this, snapshot);
      } catch (e) {
        console.warn("[Foxfold] listener error:", e);
      }
    }
  }

  // ---- queries -------------------------------------------------------------

  #workspaceOf(tab) {
    return Store.getTabWorkspace(tab) || Store.defaultId;
  }

  // The sidebar shows a workspace while the selected page belongs to another.
  get viewing() {
    return !!this._source?.selected && this.#workspaceOf(this._source) !== this.activeId;
  }

  // Every page this window opens for a new tab: Firefox's own, Foxfold Home, an
  // extension's, or the private page. The only place that decides this.
  isNewTab(url) {
    return NEWTAB.has(url) || (!!url && url === this.win.BROWSER_NEW_TAB_URL && url !== "about:blank");
  }

  // What Ctrl+T would open here. Private windows keep Firefox's private page.
  get newTabURL() {
    const url = this.win.BROWSER_NEW_TAB_URL;
    return this.isNewTab(url) ? url : "about:newtab";
  }

  isLoaded(tab) {
    return tab.isOpen && !!tab.linkedPanel &&
      !tab.hasAttribute("pending") && !tab.hasAttribute("discarded");
  }

  // gBrowser.tabs already follows strip order (pins, then flattened groups).
  #tabsFor(wsId) {
    return this.gBrowser.tabs.filter(
      (t) => !t.closing && (Store.getTabWorkspace(t) || Store.defaultId) === wsId
    );
  }

  // Short-lived so native moves, restores and pin changes need no cache invalidation.
  workspaceTabs() {
    const snapshot = new Map();
    for (const tab of this.gBrowser.tabs) {
      if (tab.closing) continue;
      const id = Store.getTabWorkspace(tab) || Store.defaultId;
      if (!snapshot.has(id)) snapshot.set(id, []);
      snapshot.get(id).push(tab);
    }
    return snapshot;
  }

  count(wsId) {
    return this.#tabsFor(wsId).length;
  }

  // Super-pins are shortcuts. Keep native pinning, order, grouping, and
  // whether the tab has a loaded browser independent of this setting.
  setSuperPinned(tabs, enabled) {
    for (const tab of tabs) {
      if (!tab.isOpen || tab.container !== this.gBrowser.tabContainer || this.superPins.has(tab) === enabled) continue;
      Store.setSuperPinned(tab, enabled);
      if (enabled) this.#pin(tab);
      else this.superPins.delete(tab);
    }
    this.emit();
  }

  // Every super-pin has a place among the shortcuts, saved on its tab. A new
  // pin, or one from before ordering existed, takes the end.
  #pin(tab, order = Store.superOrder(tab) ?? this.#nextSuperOrder()) {
    this.superPins.add(tab);
    this._superOrder.set(tab, order);
    if (Store.superOrder(tab) !== order) Store.setSuperOrder(tab, order);
  }

  // ---- order of the shortcuts ------------------------------------------------
  //
  // Super-bookmarks and super-pins share one order. Each has a number, and
  // lower comes first. Bookmarks keep theirs in the shared list, so every
  // window agrees on it. A pin keeps its own on the tab.

  // Every shortcut this window knows, in order, with the bookmarks that are
  // hidden in this workspace.
  #supers() {
    const list = Store.superBookmarks.map(mark => ({ key: mark, order: mark.order }));
    for (const tab of this.superPins) list.push({ key: tab, order: this._superOrder.get(tab) ?? 0 });
    return list.sort((a, b) => a.order - b.order);
  }

  #nextSuperOrder() {
    return Math.floor(Math.max(0, ...this.#supers().map(item => item.order))) + 1;
  }

  // The shortcuts this window shows now: bookmarks and pins, top to bottom.
  // A tab shown by its bookmark gets no second row as a pin.
  visibleSupers() {
    const marks = new Set(this.visibleSuperBookmarks());
    const shown = new Set([...marks].map(mark => this.bookmarkTab(mark.id)));
    return this.#supers().map(item => item.key)
      .filter(key => key.localName ? !shown.has(key) : marks.has(key));
  }

  // Put one shortcut directly before another, or directly after it. A move
  // rewrites that one shortcut, with a number between its new neighbours.
  // Once two neighbours leave no room between them, all are numbered again.
  moveSuper(key, target, after = false) {
    const all = this.#supers();
    const from = all.findIndex(item => item.key === key);
    const list = all.filter(item => item.key !== key);
    let at = list.findIndex(item => item.key === target);
    if (from < 0 || at < 0) return;
    if (after) at++;
    if (at === from) return;
    const prev = list[at - 1]?.order;
    const next = list[at]?.order;
    let places;
    if (prev === undefined) places = [[key, next - 1]];
    else if (next === undefined) places = [[key, prev + 1]];
    else if (next - prev > 1e-6) places = [[key, (prev + next) / 2]];
    else {
      list.splice(at, 0, { key });
      places = list.map((item, index) => [item.key, index + 1]);
    }
    const marks = [];
    for (const [item, order] of places) {
      if (item.localName) this.#pin(item, order);
      else marks.push([item.id, order]);
    }
    this.#quietly(() => Store.orderSuperBookmarks(marks));
    this.emit();
  }

  // ---- super-bookmarks ------------------------------------------------------
  //
  // A super-bookmark is a super-pin that outlives its tab. The list is shared
  // by the profile. Each window binds a bookmark to at most one of its tabs,
  // and brings a closed one back in the bookmark's workspace and container.

  // Addresses from a private window must never reach the profile.
  get superBookmarksAvailable() {
    return !isPrivate(this.win);
  }

  // The bookmarks this window shows now, in order. A workspace bookmark shows
  // only at home, or everywhere once its workspace is gone.
  visibleSuperBookmarks() {
    if (!this.superBookmarksAvailable) return [];
    return Store.superBookmarks.filter(mark => mark.scope !== "workspace" ||
      mark.workspaceId === this.activeId || !Store.hasWorkspace(mark.workspaceId));
  }

  bookmarkTab(id) {
    const tab = this.bookmarkTabs.get(id);
    return tab?.isOpen && !tab.closing ? tab : null;
  }

  bookmarkOf(tab) {
    for (const [id, bound] of this.bookmarkTabs) {
      if (bound === tab) return Store.getSuperBookmark(id);
    }
    return null;
  }

  // Session restore, undo close and duplicated tabs can all carry an id.
  // Only one tab stands in for a bookmark, and only while it still exists.
  #adoptBookmark(tab) {
    const id = Store.superBookmarkId(tab);
    if (!id) return false;
    const bound = this.bookmarkTabs.get(id);
    if (bound === tab) return false;
    if (!this.superBookmarksAvailable || !Store.getSuperBookmark(id) || (bound?.isOpen && !bound.closing)) {
      Store.bindSuperBookmark(tab, null);
      return false;
    }
    this.bookmarkTabs.set(id, tab);
    // The list may have changed while this tab was away. Start from the tab
    // as it is, and follow only what changes from here on.
    this._bookmarkSeen.set(tab, this.#bookmarkState(tab, Store.getSuperBookmark(id)));
    return true;
  }

  #bind(tab, id) {
    Store.bindSuperBookmark(tab, id);
    this.bookmarkTabs.set(id, tab);
    // The bookmark already keeps this shortcut in place.
    if (this.superPins.delete(tab)) Store.setSuperPinned(tab, false);
  }

  get superBookmarks() {
    return Store.superBookmarks;
  }

  // The title counts once the bookmarked page itself has finished loading.
  #bookmarkState(tab, mark) {
    const settled = !tab.hasAttribute("busy") && !tab.hasAttribute("pending") &&
      this.tools.url(tab) === mark.url;
    return {
      workspaceId: this.#workspaceOf(tab),
      userContextId: parseInt(tab.getAttribute("usercontextid") || "0", 10),
      label: (settled && (Store.nickname(tab) || tab.label)) || null,
    };
  }

  // A bookmark follows its tab between workspaces and containers, so a closed
  // one reopens where its tab last lived. Its title follows the bookmarked
  // page until the user names it. Only a change in this window counts: the
  // same bookmark can be open in two windows, which must not argue over it.
  #followBookmarks() {
    if (this._quietBookmarks || !this.bookmarkTabs.size) return;
    this.#quietly(() => {
      for (const [id, tab] of this.bookmarkTabs) {
        const mark = Store.getSuperBookmark(id);
        if (!mark || !tab.isOpen || tab.closing) continue;
        const now = this.#bookmarkState(tab, mark);
        const seen = this._bookmarkSeen.get(tab);
        now.label ??= seen?.label ?? null;
        this._bookmarkSeen.set(tab, now);
        const changes = {};
        if (seen?.workspaceId !== now.workspaceId) changes.workspaceId = now.workspaceId;
        if (seen?.userContextId !== now.userContextId) changes.userContextId = now.userContextId;
        if (now.label && now.label !== seen?.label && !mark.named) changes.title = now.label;
        if (Object.keys(changes).length) Store.updateSuperBookmark(id, changes);
      }
    });
  }

  // The list changed here or in another window.
  #bookmarksChanged() {
    for (const [id, tab] of this.bookmarkTabs) {
      if (Store.getSuperBookmark(id)) continue;
      this.bookmarkTabs.delete(id);
      if (tab.isOpen) Store.bindSuperBookmark(tab, null);
    }
    if (!this._quietBookmarks) this.emit();
  }

  #quietly(change) {
    const before = this._quietBookmarks;
    this._quietBookmarks = true;
    try {
      return change();
    } finally {
      this._quietBookmarks = before;
    }
  }

  // `scope` is "all" for every workspace or "workspace" for the tab's own.
  addSuperBookmarks(tabs, scope = "all") {
    if (!this.superBookmarksAvailable) return [];
    const added = this.#quietly(() => {
      const list = [];
      for (const tab of tabs) {
        if (!tab.isOpen || tab.container !== this.gBrowser.tabContainer || this.bookmarkOf(tab)) continue;
        const mark = Store.addSuperBookmark({
          url: this.tools.url(tab),
          title: Store.nickname(tab) || tab.label,
          workspaceId: this.#workspaceOf(tab),
          userContextId: parseInt(tab.getAttribute("usercontextid") || "0", 10),
          scope,
          // A super-pin that becomes a bookmark stays where it is.
          order: this.superPins.has(tab) ? this._superOrder.get(tab) : this.#nextSuperOrder(),
        });
        if (!mark) continue;
        this.#bind(tab, mark.id);
        list.push(mark);
      }
      return list;
    });
    if (added.length) this.emit();
    return added;
  }

  removeSuperBookmark(id) {
    Store.removeSuperBookmark(id);
  }

  // Go to a bookmark's tab, or bring it back first.
  openSuperBookmark(id, { select = true } = {}) {
    const mark = Store.getSuperBookmark(id);
    if (!mark || !this.superBookmarksAvailable) return null;
    let tab = this.bookmarkTab(id);
    if (!tab) {
      const wsId = Store.hasWorkspace(mark.workspaceId) ? mark.workspaceId : this.activeId;
      const userContextId = Containers.exists(mark.userContextId) ? mark.userContextId : 0;
      tab = this.#openTab(mark.url, {
        wsId, manual: true, userContextId, tabIndex: Infinity, inBackground: true,
      });
      if (!tab) return null;
      this.moveToWorkspaceEnd(tab);
      this.#bind(tab, id);
      this.#setTabHidden(tab, wsId !== this.activeId);
    }
    if (select) this.select(tab);
    this.emit();
    return tab;
  }

  // Load the bookmarked address in its tab again.
  resetSuperBookmark(id) {
    const mark = Store.getSuperBookmark(id);
    const tab = this.bookmarkTab(id);
    if (!mark || !tab) return;
    this.select(tab);
    tab.linkedBrowser.fixupAndLoadURIString(mark.url, {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
  }

  // Bookmark the page its tab shows now.
  retargetSuperBookmark(id) {
    const mark = Store.getSuperBookmark(id);
    const tab = this.bookmarkTab(id);
    if (!mark || !tab) return;
    const url = this.tools.url(tab);
    if (!Store.canBookmark(url)) return;
    Store.updateSuperBookmark(id, mark.named ? { url } : { url, title: Store.nickname(tab) || tab.label });
  }

  // An empty name returns to the page title.
  renameSuperBookmark(id, name) {
    const title = String(name || "").trim();
    const tab = this.bookmarkTab(id);
    Store.updateSuperBookmark(id, title ? { title, named: true }
      : { named: false, title: tab?.label || Store.getSuperBookmark(id)?.url });
  }

  // Take the bookmark, and its tab when open, to another workspace.
  moveSuperBookmark(id, wsId) {
    if (!Store.hasWorkspace(wsId)) return;
    const tab = this.bookmarkTab(id);
    if (tab) this.moveTabsToWorkspace([tab], wsId);
    else Store.updateSuperBookmark(id, { workspaceId: wsId });
  }

  // An open tab is reopened in the container, which loses its history.
  setSuperBookmarkContainer(id, userContextId) {
    const tab = this.bookmarkTab(id);
    if (!tab) return void Store.updateSuperBookmark(id, { userContextId });
    if (parseInt(tab.getAttribute("usercontextid") || "0", 10) === userContextId) return;
    this.reopenInContainer(tab, userContextId);
    this.emit();
  }

  closeSuperBookmarkTab(id) {
    const tab = this.bookmarkTab(id);
    if (tab) this.gBrowser.removeTab(tab);
  }

  // Public, ordered (pinned-first) view of a workspace's tabs — used by shortcuts.
  orderedTabs(wsId) {
    return this.#tabsFor(wsId);
  }

  // ---- visibility ----------------------------------------------------------

  // Hide/show a tab. Firefox's gBrowser.hideTab REFUSES pinned tabs, so we drive
  // visibility with our own attribute (CSS hides it — works for pinned too) and
  // additionally call hideTab for normal tabs to get proper internal semantics
  // (excluded from Ctrl+Tab, alltabs menu, etc.).
  #setTabHidden(tab, hidden) {
    hidden ||= this.tree.hidden(tab);
    if (hidden) {
      // Never hide the active tab in its own workspace. While viewing another
      // one, hide just its row. Firefox must keep treating it as an open tab,
      // or closing the last row on view would close the window.
      const source = tab.selected;
      if (source && !this.viewing) return;
      if (!tab.hasAttribute("sine-ws-hidden")) tab.setAttribute("sine-ws-hidden", "true");
      if (source) {
        if (tab.hidden) this.gBrowser.showTab(tab);
      } else if (!tab.pinned && !tab.hidden) {
        try { this.gBrowser.hideTab(tab); } catch (_e) { /* ignore */ }
      }
    } else {
      if (tab.hasAttribute("sine-ws-hidden")) tab.removeAttribute("sine-ws-hidden");
      if (!tab.pinned && tab.hidden) {
        try { this.gBrowser.showTab(tab); } catch (_e) { /* ignore */ }
      }
    }
  }

  syncVisibility(tab) {
    this.#setTabHidden(tab, (Store.getTabWorkspace(tab) || Store.defaultId) !== this.activeId);
  }

  applyVisibility() {
    for (const tab of this.gBrowser.tabs) this.syncVisibility(tab);
    this.#updateGroups();
  }

  select(tab) {
    if (!tab?.isOpen) return;
    this.tools.rememberLazyURL(tab);
    this.tree.reveal(tab);
    if (tab.group?.collapsed) tab.group.collapsed = false;
    // Firefox sends no TabSelect for the page that is already in front.
    if (tab.selected && this.viewing) return this.#activate(this.#workspaceOf(tab), tab);
    this.#setTabHidden(tab, false);
    this.gBrowser.selectedTab = tab;
  }

  focusOutside(tabs) {
    const active = this.gBrowser.selectedTab;
    if (!tabs.includes(active)) return true;
    const next = this.#nextLoadedNeighbor(active, new Set(tabs)) || this.#freshTab(this.activeId);
    if (!next) return false;
    this.select(next);
    this.emit();
    return next.selected;
  }

  #updateGroups(affected = null) {
    let groups;
    try {
      groups = affected || this.gBrowser.tabGroups || [];
    } catch (_e) {
      return;
    }
    for (const group of groups) {
      try {
        const allHidden = [...group.tabs].every(
          (t) => t.hidden || t.hasAttribute("sine-ws-hidden")
        );
        if (group.hidden !== allHidden) group.hidden = allHidden;
      } catch (_e) {
        /* best-effort */
      }
    }
  }

  // ---- tab groups ----------------------------------------------------------

  // A group's workspace = the workspace of its first tagged tab (ignoring
  // `exclude`, the tab that is just joining). Null for a group with no other
  // tagged tabs — e.g. a brand-new group, which then takes its tabs' workspace.
  #groupWorkspace(group, exclude = null) {
    if (!group) return null;
    for (const t of group.tabs || []) {
      if (t === exclude || t.closing) continue;
      const wid = Store.getTabWorkspace(t);
      if (wid && Store.hasWorkspace(wid)) return wid;
    }
    return null;
  }

  // Retag any tab whose workspace differs from its group's.
  #normalizeGroups() {
    let groups = [];
    try {
      groups = this.gBrowser.tabGroups || [];
    } catch (_e) {
      return;
    }
    for (const group of groups) {
      const wid = this.#groupWorkspace(group);
      if (!wid) continue;
      for (const t of group.tabs || []) {
        if (Store.getTabWorkspace(t) && Store.getTabWorkspace(t) !== wid) {
          Store.setTabWorkspace(t, wid);
        }
      }
    }
  }

  // A tab joined a group: it now lives in that group's workspace. Untagged tabs
  // (still opening) are left to #onTabOpen, which reads the group itself.
  #onTabGrouped(tab) {
    if (!tab || tab.closing || !this.gBrowser.tabs.includes(tab)) return;
    const tag = Store.getTabWorkspace(tab);
    if (!tag) return;
    const wid = this.#groupWorkspace(tab.group, tab);
    if (wid && wid !== tag) this.moveTabsToWorkspace([tab], wid);
  }

  // Take tabs that are leaving for another workspace out of their group,
  // unless the whole group is going with them.
  #detachFromGroups(tabs, wsId) {
    const moving = new Set(tabs);
    // ungroupTab inserts directly after the folder on every call.
    // Detach from the end so a partial folder keeps its original order.
    for (const tab of [...tabs].sort((a, b) => b.index - a.index)) {
      const group = tab.group;
      if (!group || this.#groupWorkspace(group, tab) === wsId) continue;
      if ((group.tabs || []).every((t) => moving.has(t))) continue;
      try {
        this.gBrowser.ungroupTab(tab);
      } catch (e) {
        console.warn("[Foxfold] ungroupTab failed:", e);
      }
    }
  }

  // ---- switching -----------------------------------------------------------

  switchTo(wsId) {
    if (!Store.hasWorkspace(wsId) || this._switching) return;
    if (wsId === this.activeId) return;

    const prevSel = this.gBrowser.selectedTab;
    const snapshot = this.workspaceTabs();
    const leaving = snapshot.get(this.activeId) || [];
    const entering = snapshot.get(wsId) || [];
    if (leaving.includes(prevSel)) this.lastActiveByWs.set(this.activeId, prevSel);

    // Coming back from a view, the page never lost its selection. With no
    // target the window only views the workspace.
    const target = entering.includes(prevSel) ? prevSel : this.#landingTab(wsId, entering);
    if (target === prevSel) this.tree.reveal(target);
    else if (target) this.tools.rememberLazyURL(target);
    // Selecting a tab does this too. Commands must not reach hidden tabs.
    else this.gBrowser.clearMultiSelectedTabs();

    this._switching = true;
    try {
      // Selection may flush layout. Swap the lists first, keeping the old
      // selection visible until Firefox accepts the new one. The target now
      // has its final neighbors when Firefox scrolls it into view.
      const groups = new Set();
      for (const tab of leaving) {
        if (tab !== prevSel) this.#setTabHidden(tab, true);
        if (tab.group) groups.add(tab.group);
      }
      for (const tab of entering) {
        this.#setTabHidden(tab, false);
        if (tab.group) groups.add(tab.group);
      }
      this.#updateGroups(groups);
      if (target) {
        this.gBrowser.selectedTab = target;
        if (this.gBrowser.selectedTab !== target) {
          // Firefox can refuse a switch during a modal dialog.
          this.applyVisibility();
          return;
        }
        this.lastActiveByWs.set(wsId, target);
      }
      this.activeId = wsId;
      this._source = target ? null : prevSel;
      Store.setLastActiveId(wsId);
      if (prevSel !== target) {
        this.#setTabHidden(prevSel, true);
        if (prevSel.group) this.#updateGroups([prevSel.group]);
      }
    } finally {
      this._switching = false;
    }
    this.emit(snapshot);
  }

  // A visit may select a loaded tab, or else wake a New Tab. Only an explicit
  // user selection may wake any other page. Folded rows don't qualify, so a
  // visit never expands a branch.
  #landingTab(wsId, tabs) {
    return this.#nearestTab(wsId, tabs, t => this.isLoaded(t)) ||
      this.#nearestTab(wsId, tabs, t => this.#isSleepingNewTab(t));
  }

  // Use the destination's own remembered position. On a tie prefer the next tab.
  #nearestTab(wsId, tabs, eligible) {
    const index = Math.max(0, tabs.indexOf(this.lastActiveByWs.get(wsId)));
    for (let distance = 0; distance < tabs.length; distance++) {
      const next = tabs[index + distance];
      if (next && !this.tree.hidden(next) && eligible(next)) return next;
      const prev = tabs[index - distance];
      if (distance && prev && !this.tree.hidden(prev) && eligible(prev)) return prev;
    }
    return null;
  }

  // Go by the page that waking would restore, never by a title. about:blank
  // can stand in for a page Firefox has yet to restore, and an address that
  // was still loading when the tab went to sleep takes the place of its page.
  #isSleepingNewTab(tab) {
    const url = this.tools.url(tab);
    if (this.isLoaded(tab) || (url && url !== "about:blank" && !this.isNewTab(url))) return false;
    try {
      const { entries, index, userTypedValue, userTypedClear } =
        JSON.parse(this.win.SessionStore.getTabState(tab));
      return this.isNewTab((userTypedClear && userTypedValue) || entries[(index || entries.length) - 1]?.url);
    } catch (e) {
      console.warn("[Foxfold] unreadable session state:", e);
      return false;
    }
  }

  // ---- tab lifecycle -------------------------------------------------------

  // Resolve known URLs BEFORE insertion. A TabOpen listener alone is too
  // late: Firefox has already joined the opener's folder by then. Preserve
  // the original load (including its principal, referrer and POST data).
  #installOpenHandler() {
    const browser = this.gBrowser;
    const add = browser.addTab;
    const wrapped = (url, options = {}) => {
      // The page a tab was opened from, as Firefox reports it. A page outside
      // this strip, such as a popup window's or a sidebar's, has no tab here,
      // and the selected tab must not stand in for it.
      const opener = options.openerBrowser && browser.getTabForBrowser(options.openerBrowser);
      let related = !!opener || (!options.openerBrowser &&
        (options.relatedToCurrent ?? !!options.referrerInfo?.originalReferrer));
      // While viewing, only links on the selected page belong with that page.
      // Everything else opens at the end of the workspace on view, without
      // the page's position, folder, opener or container.
      const detached = this.viewing && !this._adopt && !opener &&
        (this.isNewTab(url) || options.fromExternal || !related);
      if (detached) {
        related = false;
        options = { ...options, relatedToCurrent: false };
        if (options.tabIndex == null && options.elementIndex == null && !options.tabGroup) {
          Object.assign(options, { tabIndex: Infinity, tabGroup: false });
        }
      }
      if (this._adopt || options.insertTab === false || options.createLazyBrowser ||
          options.pinned || typeof url !== "string") {
        return add.call(browser, url, options);
      }
      // A page opens its own tabs (target=_blank, window.open, a form) empty.
      // Firefox loads the address into them later, with the page's principal,
      // referrer and POST data. Only the opener is known now, so place the tab
      // and leave the rules to the first address. See _tabsProgress.
      const late = !!options.openerBrowser && !options.fromExternal && (url === "about:blank" || !!options.skipLoad);
      if (options.skipLoad && !late) return add.call(browser, url, options);
      const fresh = !late && this.isNewTab(url) && url !== "about:privatebrowsing";
      if (!fresh && !late && (!url || url === "about:blank" || /^(about|chrome|resource):/i.test(url))) {
        return add.call(browser, url, options);
      }

      const opts = { ...options };
      const external = !!opts.fromExternal;
      // Ctrl+T has no opener. Use the selection for position, independently
      // of Firefox's related-tab rules for inheriting the page's container.
      const source = opener || (detached ? null : browser.selectedTab);
      const group = opts.tabGroup || source?.group;
      const origin = this.#groupWorkspace(group) ||
        (source && Store.getTabWorkspace(source)) || this.activeId;
      const hit = fresh || late ? null : Rules.match(Store.workspaces, url);
      const wsId = hit?.workspace.id || origin;
      const def = Store.getWorkspace(wsId)?.containerId;
      let container = null;
      if (hit) container = Rules.containerFor(hit);
      else if (external || (!opts.openerBrowser && !related)) container = Number(def || 0);
      if (external) container ??= 0;

      // Preserve explicit containers. For external links Firefox's guessed
      // context isn't an explicit choice, so enforce the destination exactly.
      let provisional = false;
      if ((external || !opts.userContextId) && container != null &&
          (container === 0 || Containers.exists(container))) {
        opts.userContextId = container;
        provisional = fresh && !!container;
      }
      let parent = null;
      if (wsId !== origin) {
        // Firefox uses tabGroup ?? openerTab.group. A false value opts out
        // of inheritance, and an explicit index bypasses insertAfterCurrent.
        opts.tabGroup = false;
        opts.elementIndex = undefined;
        opts.tabIndex = Infinity;
      } else if (source?.isOpen && !opts.bulkOrderedOpen && !external &&
                 opts.tabIndex == null && opts.elementIndex == null &&
                 (!opts.tabGroup || opts.tabGroup === source.group)) {
        const child = !fresh && related;
        const anchor = child ? source : this.tree.branch(source).at(-1);
        opts.tabIndex = source.pinned ? browser.pinnedTabCount
          : (anchor.splitview?.tabs.at(-1) || anchor).index + 1;
        opts.tabGroup = source.pinned ? false : source.group;
        if (!source.pinned && !source.splitview) {
          parent = child ? source : this.tree.parent(source);
        }
      }
      opts.eventDetail = {
        ...opts.eventDetail,
        sineWorkspace: { wsId, provisional, fresh, late, parent, url },
      };
      return add.call(browser, url, opts);
    };
    browser.addTab = wrapped;
    this._restoreAddTab = () => {
      if (browser.addTab === wrapped) browser.addTab = add;
    };
  }

  #onTabOpen(tab, detail) {
    // Internal opens and restored tabs already have an explicit destination.
    const adopt = this._adopt;
    if (adopt) {
      this._adopt = null;
      Store.setTabWorkspace(tab, adopt.wsId);
      Store.setManual(tab, adopt.manual);
      return;
    }
    if (Store.getTabWorkspace(tab)) {
      if (Store.isSuperPinned(tab)) this.#pin(tab);
      this.#adoptBookmark(tab);
      this.tree.scheduleRestore();
      this.emit();
      return;
    }

    const plan = detail?.sineWorkspace;
    const wsId = plan?.wsId || this.#groupWorkspace(tab.group, tab) || this.activeId;
    Store.setTabWorkspace(tab, wsId);
    Store.setManual(tab, false);
    if (plan?.parent) this.tree.attach(tab, plan.parent);
    if (!plan || plan.fresh || plan.late) {
      this._pendingRule.set(tab, {
        source: this.gBrowser.selectedTab ? new WeakRef(this.gBrowser.selectedTab) : null,
        provisional: plan?.provisional,
      });
    }
    if (wsId !== this.activeId) this.#setTabHidden(tab, true);
    else if (this.viewing) tab.owner = null; // don't return to the hidden page
    if (plan && !plan.fresh && !plan.late) this.tools.track(tab, plan.url, { opening: true });
    // Firefox selects foreground opens after TabOpen. External launches
    // should also follow when the caller initially opened in the background.
    if (detail?.fromExternal) {
      this.win.setTimeout(() => {
        if (tab.isOpen && !tab.selected && !Store.isManual(tab)) this.gBrowser.selectedTab = tab;
      }, 0);
    }
    this.emit();
  }

  // Open a shortcut from Foxfold Home. In the same tab it counts as the first
  // address typed there, so rules still apply. A new tab nests under Home like
  // any link and keeps its container, unless that was only the workspace's
  // default and a rule asks for another one. Never load it as the browser.
  openLink(tab, url, where = "current") {
    const { userContextId } = tab;
    const triggeringPrincipal = Services.scriptSecurityManager.createNullPrincipal({ userContextId });
    if (where === "current") {
      tab.linkedBrowser.loadURI(Services.io.newURI(url), { triggeringPrincipal });
      return tab;
    }
    const hit = Rules.match(Store.workspaces, url);
    const guessed = this._pendingRule.get(tab)?.provisional && hit && Rules.containerFor(hit) != null;
    const opened = this.gBrowser.addTab(url, {
      triggeringPrincipal, openerBrowser: tab.linkedBrowser, relatedToCurrent: true,
      userContextId: guessed ? 0 : userContextId, inBackground: where !== "tab", skipAnimation: true,
    });
    if (where === "tab") this.select(opened);
    return opened;
  }

  // Go to a tab picked on Foxfold Home. Like Firefox's own "Switch to Tab", an
  // untouched New Tab closes behind it.
  leaveFor(home, tab) {
    this.select(tab);
    if (tab.selected && home !== tab && home.isOpen && !home.pinned && this._pendingRule.has(home) &&
        !home.linkedBrowser.canGoBack && !home.linkedBrowser.userTypedValue && this.tree.branch(home).length === 1) {
      this.gBrowser.removeTab(home, { animate: false, skipSessionStore: true });
    }
  }

  // Show a parked branch without waking any of its pages.
  expandParked(tab) {
    const wsId = this.#workspaceOf(tab);
    if (wsId !== this.activeId) this.switchTo(wsId);
    if (tab.group?.collapsed) tab.group.collapsed = false;
    if (this.tree.folded(tab)) this.tree.toggle(tab);
    tab.scrollIntoView({ block: "nearest" });
  }

  // Late URL (e.g. typing into Ctrl+T). Only a workspace default can be
  // overridden by a rule once the tab already has a container.
  #route(tab, hit, url, { source, provisional }) {
    const wsId = hit.workspace.id;
    const containerId = Rules.containerFor(hit);
    const origin = Store.getTabWorkspace(tab);
    const previous = source?.deref();
    if (wsId !== origin && this.lastActiveByWs.get(origin) === tab &&
        previous?.isOpen && Store.getTabWorkspace(previous) === origin) {
      this.lastActiveByWs.set(origin, previous);
    }
    let t = tab;
    const current = parseInt(tab.getAttribute("usercontextid") || "0", 10);
    const wanted = containerId != null && containerId !== current &&
      (provisional || current === 0) &&
      (containerId === 0 || Containers.exists(containerId));
    if (wanted && url) {
      t = this.#reopen(tab, url, { userContextId: containerId, wsId, manual: false }) || tab;
    }
    if (Store.getTabWorkspace(t) !== wsId) {
      this.tree.separate([t]);
      if (t.group) this.gBrowser.ungroupTab(t);
      Store.setTabWorkspace(t, wsId);
      this.moveToWorkspaceEnd(t);
    }
    // Only a container replacement is about to load this address again.
    this.tools.track(t, url, { opening: t !== tab });
    if (t.selected && wsId !== this.activeId) return this.#activate(wsId, t);
    this.#setTabHidden(t, wsId !== this.activeId);
    this.#updateGroups();
    this.emit();
  }

  // The old folder and index only make sense inside the same workspace.
  #reopen(tab, url, { userContextId, wsId, manual }) {
    const local = wsId === (Store.getTabWorkspace(tab) || Store.defaultId);
    const newTab = this.#openTab(url, {
      wsId,
      manual,
      userContextId,
      tabIndex: local ? tab.index + 1 : Infinity,
      tabGroup: local ? tab.group : false,
      inBackground: !tab.selected,
    });
    if (!newTab) return null;
    if (local) this.tree.replace(tab, newTab);
    if (this.superPins.has(tab)) {
      Store.setSuperPinned(newTab, true);
      this.#pin(newTab, this._superOrder.get(tab));
    }
    const mark = this.bookmarkOf(tab);
    if (mark) {
      Store.bindSuperBookmark(newTab, mark.id);
      this.bookmarkTabs.set(mark.id, newTab);
    }
    // The same page in a new tab keeps its place in the focus order.
    if (this._focusOrder.has(tab)) this._focusOrder.set(newTab, this._focusOrder.get(tab));
    if (tab.selected) {
      this._heir = newTab;
      try {
        this.gBrowser.selectedTab = newTab;
      } finally {
        this._heir = null;
      }
    }
    this.gBrowser.removeTab(tab, { animate: false, skipSessionStore: true });
    return newTab;
  }

  // Open a tab that is already routed: tagged `wsId` (and `manual`) before
  // TabOpen handlers run, so rules / container defaults / placement skip it.
  // Remaining options go to gBrowser.addTab (userContextId, tabIndex,
  // tabGroup, createLazyBrowser, lazyTabTitle, inBackground, ...).
  #openTab(url, { wsId, manual = false, ...opts }) {
    this._adopt = { wsId, manual };
    try {
      return this.#addTab(url, { skipAnimation: true, ...opts });
    } finally {
      this._adopt = null;
    }
  }

  // Move a tab so it sits just after the last (non-pinned) tab of its
  // workspace. No-op when there are no other normal tabs (Firefox already
  // appends at the end). Public: the script API uses it to order tabs.
  moveToWorkspaceEnd(tab) {
    const wsId = Store.getTabWorkspace(tab) || Store.defaultId;
    const peers = this.#tabsFor(wsId).filter((t) => t !== tab && !t.pinned);
    if (!peers.length) return;
    const last = peers[peers.length - 1];
    const target = tab.index > last.index ? last.index + 1 : last.index;
    if (tab.index !== target) {
      this.gBrowser.moveTabTo(tab, { tabIndex: target, forceUngrouped: !tab.group });
    }
  }

  #onTabClose(tab) {
    this.superPins.delete(tab);
    // The bookmark stays. Only its tab is gone.
    for (const [id, bound] of this.bookmarkTabs) {
      if (bound === tab) this.bookmarkTabs.delete(id);
    }
    this.tree.remove(tab);
    this.lastActiveByWs.forEach((v, k) => {
      if (v === tab) this.lastActiveByWs.delete(k);
    });
    this.emit();
  }

  #noteFocus(tab) {
    this._focusOrder.set(tab, ++this._focusCount);
  }

  // A row on screen that is already loaded, so collapsed folders and other
  // workspaces cannot steal focus. While viewing, stay in the page's own
  // workspace, where every row is hidden.
  #focusable(tab) {
    const wsId = this.viewing ? this.#workspaceOf(tab) : this.activeId;
    const shown = this.viewing ? t => !this.tree.hidden(t) && !t.group?.collapsed
      : t => t.visible && !t.hasAttribute("sine-ws-hidden");
    return t => t !== tab && shown(t) && this.isLoaded(t) && this.#workspaceOf(t) === wsId;
  }

  // The tab that was in front most recently, for a close. Null when none of
  // the tabs that qualify has been in front since this window opened.
  #lastFocused(tab) {
    const eligible = this.#focusable(tab);
    let best = null, latest = 0;
    for (const t of this.gBrowser.tabs) {
      const order = this._focusOrder.get(t) || 0;
      if (order > latest && eligible(t)) [best, latest] = [t, order];
    }
    return best;
  }

  // The nearest tab in strip order. A move can take several neighboring tabs
  // with it.
  #nextLoadedNeighbor(tab, moving = null) {
    const tabs = this.gBrowser.tabs;
    const index = tabs.indexOf(tab);
    const focusable = this.#focusable(tab);
    const eligible = t => !moving?.has(t) && focusable(t);
    for (let i = index + 1; i < tabs.length; i++) {
      if (eligible(tabs[i])) return tabs[i];
    }
    for (let i = index - 1; i >= 0; i--) {
      if (eligible(tabs[i])) return tabs[i];
    }
    return null;
  }

  // Firefox chooses before TabClose. Set the successor immediately before
  // native removal, so a reorder, discard, pin or restore cannot leave it stale.
  // This also avoids rescanning every tab on every selection or badge change.
  #installCloseHandler() {
    const browser = this.gBrowser;
    const remove = browser.removeTab;
    const wrapped = (tab, options) => {
      if (!tab?.selected || tab.closing || this._switching || this.win.closed) {
        return remove.call(browser, tab, options);
      }
      // The page behind a view hands over to its neighbor. See heir below.
      let target = (!this.viewing && this.#lastFocused(tab)) || this.#nextLoadedNeighbor(tab);
      // Closing the page behind a view leaves the view open. When its own
      // workspace has nothing loaded, continue in the one on view.
      const heir = this.viewing ? target : null;
      if (!target && this.viewing) {
        target = this.#landingTab(this.activeId, this.#tabsFor(this.activeId));
      }
      // Firefox considers a window with only hidden peers empty. Keep those
      // workspaces intact, but honor native behavior for the actual last tab.
      let fresh = null;
      if (!target && browser.tabs.some((t) => t !== tab && t.isOpen)) {
        fresh = this.#freshTab(this.activeId);
        target = fresh;
      }
      if (!target) return remove.call(browser, tab, options);
      const previous = browser.getSuccessor(tab);
      browser.setSuccessor(tab, target);
      this._heir = heir;
      try {
        return remove.call(browser, tab, options);
      } finally {
        this._heir = null;
        // A beforeunload prompt may have cancelled the close.
        if (tab.isConnected && !tab.closing) {
          browser.setSuccessor(tab, previous?.isConnected ? previous : null);
          if (fresh?.isConnected && !fresh.selected && fresh.isEmptyIgnoringLoad) {
            remove.call(browser, fresh, { animate: false, skipSessionStore: true });
          }
        }
      }
    };
    browser.removeTab = wrapped;
    this._restoreRemoveTab = () => {
      if (browser.removeTab === wrapped) browser.removeTab = remove;
    };
  }

  // These menu commands act on every tab Firefox considers visible, which
  // includes the page behind a view. Keep them to the rows on screen.
  #installBulkCloseHandler() {
    const browser = this.gBrowser;
    const undo = [];
    const wrap = (name, make) => {
      const original = browser[name];
      const wrapped = make(original);
      browser[name] = wrapped;
      undo.push(() => {
        if (browser[name] === wrapped) browser[name] = original;
      });
    };
    for (const name of ["_getTabsToTheStartFrom", "_getTabsToTheEndFrom"]) {
      wrap(name, original => (...args) => {
        const tabs = original.apply(browser, args);
        return this.viewing ? tabs.filter(t => t !== this._source) : tabs;
      });
    }
    // The tab that stays open ends up selected anyway.
    wrap("removeAllTabsBut", original => (tab, ...args) => {
      if (this.viewing && tab && this.#workspaceOf(tab) === this.activeId) this.select(tab);
      return original.call(browser, tab, ...args);
    });
    this._restoreBulkClose = () => undo.forEach(restore => restore());
  }

  #onTabSelect(tab, previous) {
    this.#noteFocus(tab);
    this.tools.selected(tab);
    if (this._switching) return;
    const source = this._source;
    this._source = null;
    if (source && source === previous && this.#workspaceOf(source) !== this.activeId) {
      // The other pane of a split page, or the replacement for a page that
      // closed. The page changed, but nobody chose another workspace.
      const pane = tab.splitview && tab.splitview === source.splitview;
      if (pane) Store.setTabWorkspace(tab, this.#workspaceOf(source));
      if (pane || (tab === this._heir && this.#workspaceOf(tab) !== this.activeId)) {
        this._source = tab;
        this.lastActiveByWs.set(this.#workspaceOf(tab), tab);
        this.syncVisibility(tab);
        this.syncVisibility(source);
        this.#updateGroups([tab.group, source.group].filter(Boolean));
        return;
      }
      // Its row was already hidden. Now Firefox can hide the tab as well.
      this.syncVisibility(source);
    }
    this.tree.reveal(tab);
    // Selecting a tab that lives in another workspace switches to that workspace.
    const wid = this.#workspaceOf(tab);
    if (wid !== this.activeId && Store.hasWorkspace(wid)) {
      this.#activate(wid, tab);
    } else {
      this.lastActiveByWs.set(this.activeId, tab);
    }
  }

  // Make `wsId` the active workspace with `tab` (already selected) in front.
  #activate(wsId, tab) {
    this.lastActiveByWs.set(wsId, tab);
    this.activeId = wsId;
    this._source = null;
    Store.setLastActiveId(wsId);
    this.applyVisibility();
    this.emit();
  }

  // ---- assignment / creation ----------------------------------------------

  // Move a tab into a workspace. `manual` marks it sticky (rules stop touching it).
  assignTab(tab, wsId, manual = true) {
    if (!Store.hasWorkspace(wsId)) return;
    if (Store.getTabWorkspace(tab) !== wsId) this.tree.separate([tab]);
    this.#detachFromGroups([tab], wsId);
    Store.setTabWorkspace(tab, wsId);
    if (manual) Store.setManual(tab, true);
    this.#setTabHidden(tab, wsId !== this.activeId);
    this.#updateGroups();
    this.emit();
  }

  // Move one or more tabs (e.g. dropped on a workspace chip) into a workspace.
  // Marks them manual (sticky). If the active tab is among them and the target
  // isn't the active workspace, picks a replacement active tab first so the
  // moved tabs can be safely hidden.
  moveTabsToWorkspace(tabs, wsId) {
    if (!Store.hasWorkspace(wsId)) return;
    const list = [...new Set(tabs)].filter(
      (t) => t && !t.closing && this.gBrowser.tabs.includes(t)
    );
    if (!list.length) return;

    const active = this.gBrowser.selectedTab;
    let replacement = null;
    // The page behind a view has no row here to replace.
    if (wsId !== this.activeId && list.includes(active) && !this.viewing) {
      replacement = this.#nextLoadedNeighbor(active, new Set(list)) || this.#freshTab(this.activeId);
      if (!replacement) return;
    }

    if (list.some(t => Store.getTabWorkspace(t) !== wsId)) this.tree.separate(list);
    this.#detachFromGroups(list, wsId);
    for (const tab of list) {
      Store.setTabWorkspace(tab, wsId);
      Store.setManual(tab, true);
    }

    if (replacement) this.gBrowser.selectedTab = replacement;

    for (const tab of list) this.#setTabHidden(tab, wsId !== this.activeId);
    this.#updateGroups();
    this.emit();
  }

  #containerOf(tab) {
    return parseInt(tab.getAttribute("usercontextid") || "0", 10);
  }

  // A new-tab page that can live in a container. The private page cannot.
  #isFresh(url) {
    return this.isNewTab(url) && url !== "about:privatebrowsing";
  }

  // Firefox opens a window's first tab before its workspaces exist, so that
  // tab has no container, and sites signed in for the workspace look signed
  // out in it. Wait for its first page. Only a new-tab page is ours to
  // replace: a link, a detached tab or a restored one keeps what it has.
  #watchStartupTab(tab) {
    if (!tab.isOpen || tab.pinned || tab.hasAttribute("pending") || this.#containerOf(tab)) return;
    const spec = tab.linkedBrowser?.currentURI?.spec || "";
    if (!spec || spec === "about:blank") this._startupTabs.add(tab);
    else if (this.#isFresh(spec)) this.win.setTimeout(() => this.#containBlankTab(tab), 0);
  }

  // Swap an untouched new-tab page for one in its workspace's own container,
  // the same tab Ctrl+T would have opened there.
  #containBlankTab(tab) {
    const browser = tab.linkedBrowser;
    if (!tab.isOpen || tab.closing || tab.pinned || this.#containerOf(tab) ||
        Store.isManual(tab) || browser?.userTypedValue || !this.#isFresh(browser?.currentURI?.spec)) return;
    const id = Store.getWorkspace(this.#workspaceOf(tab))?.containerId;
    if (!id || !Containers.exists(id)) return;
    const typing = tab.selected && this.win.gURLBar?.focused;
    const fresh = this.reopenInContainer(tab, Number(id));
    if (!fresh) return;
    this._pendingRule.set(fresh, { provisional: true });
    if (typing) this.win.gURLBar.focus();
  }

  // Explicit insertion at the end prevents Firefox inheriting the selected
  // tab's folder, even with browser.tabs.insertAfterCurrent enabled.
  #freshTab(wsId) {
    const id = Store.getWorkspace(wsId)?.containerId;
    const userContextId = id && Containers.exists(id) ? Number(id) : 0;
    const tab = this.#openTab(this.newTabURL, {
      wsId, userContextId, tabIndex: Infinity, inBackground: true,
    });
    if (tab) {
      this._pendingRule.set(tab, { provisional: !!userContextId });
    }
    return tab;
  }

  newTabInWorkspace(wsId, { select = true } = {}) {
    const tab = this.#freshTab(wsId);
    if (!tab) return null;
    if (select) this.gBrowser.selectedTab = tab;
    else this.#setTabHidden(tab, wsId !== this.activeId);
    this.emit();
    return tab;
  }

  // ---- script API (api.sys.mjs) ------------------------------------------

  groupWorkspace(group) {
    return this.#groupWorkspace(group);
  }

  // Open URLs straight into a workspace (+ container, + folder) without
  // touching selection. `lazy` tabs don't load until clicked. Returns the tabs.
  openTabs(entries, { wsId, userContextId = 0, group = null, lazy = true, restoring = false }) {
    const tabs = [];
    for (const entry of entries) {
      const { url, title } = entry;
      const lazyOk = lazy && !/^about:/i.test(url);
      const tab = this.#openTab(url, {
        wsId,
        manual: true,
        userContextId: restoring ? entry.userContextId : userContextId,
        tabIndex: Infinity,
        tabGroup: group || false,
        inBackground: true,
        createLazyBrowser: lazyOk,
        lazyTabTitle: lazyOk ? title || url : undefined,
      });
      if (!tab) continue;
      // When restoring, the entire workspace is already in strip order.
      if (!group && !restoring) this.moveToWorkspaceEnd(tab);
      this.#setTabHidden(tab, wsId !== this.activeId);
      tabs.push(tab);
    }
    this.#updateGroups();
    return tabs;
  }

  // Move a tab to another container (reopens it: back/forward history is lost).
  reopenInContainer(tab, userContextId) {
    const browser = tab.linkedBrowser;
    const url = browser?.currentURI?.spec || browser?.userTypedValue || this.newTabURL;
    const wsId = Store.getTabWorkspace(tab) || Store.defaultId;
    const t = this.#reopen(tab, url, { userContextId, wsId, manual: Store.isManual(tab) });
    if (t) this.#setTabHidden(t, wsId !== this.activeId);
    return t;
  }

  #addTab(url, opts = {}) {
    try {
      const params = {
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
        ...opts,
      };
      return this.gBrowser.addTab(url, params);
    } catch (e) {
      console.warn("[Foxfold] addTab failed:", e);
      return null;
    }
  }

  // Unload (discard) every tab in a workspace — used by the strip context menu.
  unloadWorkspace(wsId) {
    for (const tab of this.#tabsFor(wsId)) {
      if (tab.selected || tab.pinned || hasCaptureSession(tab)) continue;
      try {
        this.gBrowser.discardBrowser(tab);
      } catch (_e) {
        /* ignore */
      }
    }
    this.emit();
  }

  // Keep open tabs accessible when their workspace was removed in Settings.
  onConfigReloaded() {
    for (const tab of this.gBrowser.tabs) {
      const id = Store.getTabWorkspace(tab);
      if (id && !Store.hasWorkspace(id)) Store.setTabWorkspace(tab, Store.defaultId);
    }
    for (const id of this.lastActiveByWs.keys()) {
      if (!Store.hasWorkspace(id)) this.lastActiveByWs.delete(id);
    }
    if (!Store.hasWorkspace(this.activeId)) {
      this.activeId = this.#workspaceOf(this.gBrowser.selectedTab);
      Store.setLastActiveId(this.activeId);
    }
    this.#normalizeGroups();
    this.applyVisibility();
    this.emit();
  }
}
