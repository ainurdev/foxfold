// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// The right-click menu of one shortcut row, a super-bookmark or a super-pin,
// with its prompts. The controller owns every change. This only chooses
// which one to ask for.
import Store from "./store.sys.mjs";
import Containers from "./containers.sys.mjs";
import { iconLabel } from "./icons.sys.mjs";

const MENU_ID = "sine-super-bookmark-menu";

export class SuperMenu {
  constructor(owner) {
    this.win = owner.win;
    this.doc = owner.doc;
    this.c = owner.controller;
    this.doc.getElementById(MENU_ID)?.remove();
    this.popup = this.doc.createXULElement("menupopup");
    this.popup.id = MENU_ID;
    (this.doc.getElementById("mainPopupSet") || this.doc.documentElement).append(this.popup);
  }

  destroy() {
    this.popup.remove();
  }

  // `key` is a super-bookmark, or the tab of a super-pin. The keyboard's
  // menu key has no pointer position. Open below the row.
  open(key, event) {
    this.popup.replaceChildren();
    if (key.localName) this.#fillPin(key);
    else this.#fill(key);
    if (event.screenX || event.screenY) this.popup.openPopupAtScreen(event.screenX, event.screenY, true, event);
    else this.popup.openPopup(event.currentTarget, "after_start", 0, 0, true, false, event);
  }

  #item(parent, label, command, attrs = {}) {
    const node = this.doc.createXULElement("menuitem");
    node.setAttribute("label", label);
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== false) node.setAttribute(key, value === true ? "true" : value);
    }
    node.addEventListener("command", command);
    parent.append(node);
    return node;
  }

  #radio(parent, name, label, checked, command) {
    return this.#item(parent, label, command, { type: "radio", name, checked });
  }

  #rule() {
    this.popup.append(this.doc.createXULElement("menuseparator"));
  }

  #submenu(label) {
    const menu = this.doc.createXULElement("menu");
    menu.setAttribute("label", label);
    const list = this.doc.createXULElement("menupopup");
    menu.append(list);
    this.popup.append(menu);
    return list;
  }

  // Order among the rows on screen, pins and bookmarks alike. A bookmark
  // hidden in this workspace keeps its place.
  #order(key) {
    const { c, popup } = this;
    const shown = c.visibleSupers();
    const at = shown.indexOf(key);
    this.#item(popup, "Move up", () => c.moveSuper(key, shown[at - 1]), { disabled: at < 1 });
    this.#item(popup, "Move down", () => c.moveSuper(key, shown[at + 1], true),
      { disabled: at < 0 || at === shown.length - 1 });
    this.#item(popup, "Move to top", () => c.moveSuper(key, shown[0]), { disabled: at < 1 });
  }

  #fillPin(tab) {
    const { c, popup } = this;
    this.#item(popup, "Go to tab", () => c.select(tab));
    this.#item(popup, "Keep after closing (super-bookmark)", () => c.addSuperBookmarks([tab]),
      { disabled: !c.superBookmarksAvailable || !Store.canBookmark(c.tools.url(tab)) });
    this.#rule();
    this.#order(tab);
    this.#rule();
    this.#item(popup, "Remove super-pin", () => c.setSuperPinned([tab], false));
  }

  #fill(mark) {
    const { c, popup } = this;
    const { id } = mark;
    const tab = c.bookmarkTab(id);
    if (tab) {
      const url = c.tools.url(tab);
      const away = url !== mark.url;
      this.#item(popup, "Go to tab", () => c.openSuperBookmark(id));
      this.#item(popup, "Back to bookmarked page", () => c.resetSuperBookmark(id), { disabled: !away });
      this.#item(popup, "Bookmark this page instead", () => c.retargetSuperBookmark(id),
        { disabled: !away || !Store.canBookmark(url) });
      this.#item(popup, "Close tab, keep bookmark", () => c.closeSuperBookmarkTab(id));
    } else {
      this.#item(popup, "Open", () => c.openSuperBookmark(id));
      this.#item(popup, "Open in background", () => c.openSuperBookmark(id, { select: false }));
    }
    this.#rule();
    this.#item(popup, "Rename…", () => this.rename(mark));
    this.#item(popup, "Copy address", () => {
      Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(mark.url);
    });
    this.#rule();

    // Where the shortcut shows, where its tab lives, and in which container.
    const home = Store.getWorkspace(mark.workspaceId) || Store.getWorkspace(Store.defaultId);
    this.#radio(popup, "sine-sb-scope", "Show in every workspace", mark.scope === "all",
      () => Store.updateSuperBookmark(id, { scope: "all" }));
    this.#radio(popup, "sine-sb-scope", "Show only in " + home.name, mark.scope === "workspace",
      () => Store.updateSuperBookmark(id, { scope: "workspace", workspaceId: home.id }));
    const spaces = this.#submenu("Workspace");
    for (const ws of Store.workspaces) {
      this.#radio(spaces, "sine-sb-workspace", iconLabel(ws), ws.id === home.id, () => c.moveSuperBookmark(id, ws.id));
    }
    const containers = Containers.list();
    if (containers.length) {
      const list = this.#submenu("Container");
      const current = Containers.exists(mark.userContextId) ? mark.userContextId : 0;
      this.#radio(list, "sine-sb-container", "No container", !current, () => c.setSuperBookmarkContainer(id, 0));
      for (const { userContextId, name } of containers) {
        this.#radio(list, "sine-sb-container", name, userContextId === current,
          () => c.setSuperBookmarkContainer(id, userContextId));
      }
    }
    this.#rule();
    this.#order(mark);
    this.#rule();
    this.#item(popup, "Remove super-bookmark", () => this.remove(mark));
  }

  rename(mark) {
    const input = { value: mark.title };
    if (Services.prompt.prompt(this.win, "Rename super-bookmark",
      "Name (clear to use the page title)", input, null, {})) {
      this.c.renameSuperBookmark(mark.id, input.value);
    }
  }

  // An open tab keeps the address. A closed bookmark is the only copy of it.
  remove(mark) {
    if (!Store.getSuperBookmark(mark.id)) return;
    if (!this.c.bookmarkTab(mark.id) && !Services.prompt.confirm(this.win, "Remove super-bookmark",
      `Remove “${mark.title}”? Its tab is closed, so the address goes with it.`)) return;
    this.c.removeSuperBookmark(mark.id);
  }
}
