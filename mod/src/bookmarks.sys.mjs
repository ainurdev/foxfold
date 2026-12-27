// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// The right-click menu of one super-bookmark row, with its prompts. The
// controller owns every change. This only chooses which one to ask for.
import Store from "./store.sys.mjs";
import Containers from "./containers.sys.mjs";
import { iconLabel } from "./icons.sys.mjs";

const MENU_ID = "sine-super-bookmark-menu";

export class SuperBookmarkMenu {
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

  // The keyboard's menu key has no pointer position. Open below the row.
  open(mark, event) {
    this.#fill(mark);
    if (event.screenX || event.screenY) this.popup.openPopupAtScreen(event.screenX, event.screenY, true, event);
    else this.popup.openPopup(event.currentTarget, "after_start", 0, 0, true, false, event);
  }

  #fill(mark) {
    const { c, doc, popup } = this;
    const { id } = mark;
    const tab = c.bookmarkTab(id);
    popup.replaceChildren();
    const item = (parent, label, command, attrs = {}) => {
      const node = doc.createXULElement("menuitem");
      node.setAttribute("label", label);
      for (const [key, value] of Object.entries(attrs)) {
        if (value !== false) node.setAttribute(key, value === true ? "true" : value);
      }
      node.addEventListener("command", command);
      parent.append(node);
      return node;
    };
    const radio = (parent, name, label, checked, command) =>
      item(parent, label, command, { type: "radio", name, checked });
    const rule = parent => parent.append(doc.createXULElement("menuseparator"));
    const submenu = label => {
      const menu = doc.createXULElement("menu");
      menu.setAttribute("label", label);
      const list = doc.createXULElement("menupopup");
      menu.append(list);
      popup.append(menu);
      return list;
    };

    if (tab) {
      const url = c.tools.url(tab);
      const away = url !== mark.url;
      item(popup, "Go to tab", () => c.openSuperBookmark(id));
      item(popup, "Back to bookmarked page", () => c.resetSuperBookmark(id), { disabled: !away });
      item(popup, "Bookmark this page instead", () => c.retargetSuperBookmark(id),
        { disabled: !away || !Store.canBookmark(url) });
      item(popup, "Close tab, keep bookmark", () => c.closeSuperBookmarkTab(id));
    } else {
      item(popup, "Open", () => c.openSuperBookmark(id));
      item(popup, "Open in background", () => c.openSuperBookmark(id, { select: false }));
    }
    rule(popup);
    item(popup, "Rename…", () => this.rename(mark));
    item(popup, "Copy address", () => {
      Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(mark.url);
    });
    rule(popup);

    // Where the shortcut shows, where its tab lives, and in which container.
    const home = Store.getWorkspace(mark.workspaceId) || Store.getWorkspace(Store.defaultId);
    radio(popup, "sine-sb-scope", "Show in every workspace", mark.scope === "all",
      () => Store.updateSuperBookmark(id, { scope: "all" }));
    radio(popup, "sine-sb-scope", "Show only in " + home.name, mark.scope === "workspace",
      () => Store.updateSuperBookmark(id, { scope: "workspace", workspaceId: home.id }));
    const spaces = submenu("Workspace");
    for (const ws of Store.workspaces) {
      radio(spaces, "sine-sb-workspace", iconLabel(ws), ws.id === home.id, () => c.moveSuperBookmark(id, ws.id));
    }
    const containers = Containers.list();
    if (containers.length) {
      const list = submenu("Container");
      const current = Containers.exists(mark.userContextId) ? mark.userContextId : 0;
      radio(list, "sine-sb-container", "No container", !current, () => c.setSuperBookmarkContainer(id, 0));
      for (const { userContextId, name } of containers) {
        radio(list, "sine-sb-container", name, userContextId === current,
          () => c.setSuperBookmarkContainer(id, userContextId));
      }
    }
    rule(popup);

    // Order among the rows on screen. Hidden workspace bookmarks keep their place.
    const all = Store.superBookmarks;
    const shown = c.visibleSuperBookmarks();
    const at = shown.indexOf(mark);
    item(popup, "Move up", () => Store.moveSuperBookmark(id, shown[at - 1].id), { disabled: at < 1 });
    item(popup, "Move down", () => {
      Store.moveSuperBookmark(id, all[all.indexOf(shown[at + 1]) + 1]?.id || null);
    }, { disabled: at < 0 || at === shown.length - 1 });
    rule(popup);
    item(popup, "Remove super-bookmark", () => this.remove(mark));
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
