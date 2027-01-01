// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// Optional browser frame for native vertical tabs. Keep the actual tab nodes,
// the pinned splitter, tab order and Firefox's selection model intact.
import Store from "./store.sys.mjs";
import { AppearanceMenu } from "./appearance-menu.sys.mjs";
import { clearImage, imageChoice, paintImage } from "./porcelain.sys.mjs";
import { icons, symbols } from "./symbols.sys.mjs";

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

export class WorkspaceFrame {
  constructor(owner) {
    this.owner = owner;
    this.win = owner.win;
    this.doc = owner.doc;
    this.c = owner.controller;
    this.root = this.doc.documentElement;
    this.host = this.c.gBrowser.tabContainer;
    this.parts = [];
    this.menu = new AppearanceMenu(owner);
    this.view = "all";
    this.refresh = () => {
      if (this.frameId || !this.enabled) return;
      this.frameId = this.win.requestAnimationFrame(() => {
        this.frameId = 0;
        this.update(this.c.orderedTabs(this.c.activeId));
      });
    };
    this.onSelect = () => {
      if (this.view !== "all") this.show("all");
    };
  }

  get enabled() { return this.look && this.look !== "native"; }
  get attached() {
    return !this.enabled || (this.host === this.c.gBrowser.tabContainer &&
      this.parts.every(p => p.parentNode === this.host));
  }

  apply(look) {
    // Both modes of a layout share the controls and transient window state.
    if (this.enabled && this.host === this.c.gBrowser.tabContainer &&
        this.look.split("-")[0] === look.split("-")[0]) {
      this.look = look;
      this.syncLayout();
      this.syncImage();
      this.menu.sync();
      return;
    }
    this.destroy();
    this.look = look;
    if (!this.enabled) return;
    this.host = this.c.gBrowser.tabContainer;
    if (!this.parts.length) this.build();
    this.syncImage();
    this.mount();
    // Discard and lazy restore can happen without a workspace notification.
    // Coalesce bursts (e.g. unloading a full workspace) into one repaint.
    this.observer = new this.win.MutationObserver(records => {
      if (records.some(r => r.target === this.host)) this.syncLayout();
      this.refresh();
    });
    this.observer.observe(this.host, {
      attributes: true, subtree: true,
      attributeFilter: ["expanded", "orient", "pending", "discarded", "linkedpanel", "sine-tree-folded"],
    });
    this.host.addEventListener("TabSelect", this.onSelect);
    this.host.addEventListener("TabBrowserDiscarded", this.refresh);
    this.syncLayout();
  }

  mount() {
    if (!this.enabled || this.attached) return;
    if (this.host !== this.c.gBrowser.tabContainer) {
      this.apply(this.look);
      this.refresh();
      return;
    }
    for (const part of this.parts) this.host.insertBefore(part, this.host.firstChild);
  }

  syncLayout() {
    if (this.host.verticalMode) this.root.setAttribute("data-sine-look", this.look);
    else delete this.root.dataset.sineLook;
    if (!this.host.verticalMode || !this.host.hasAttribute("expanded")) {
      this.menu.close(false);
      this.setReading(false);
      this.resetView();
    }
  }

  destroy() {
    this.menu.close(false);
    if (this.heading) clearImage(this.heading);
    this.observer?.disconnect();
    this.host.removeEventListener("TabSelect", this.onSelect);
    this.host.removeEventListener("TabBrowserDiscarded", this.refresh);
    if (this.frameId) this.win.cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.look = null;
    this.resetView();
    this.setReading(false);
    delete this.root.dataset.sineLook;
    for (const part of this.parts) part.remove();
  }

  icon(name) {
    const svg = this.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = this.doc.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[name]);
    svg.append(path);
    return svg;
  }

  addSymbol(chip, value) {
    const name = symbols.get(value);
    if (!name) return;
    const symbol = this.icon(name);
    symbol.classList.add("sine-ws-symbol");
    chip.append(symbol);
  }

  setReading(enabled) {
    this.root.toggleAttribute("sine-reading", enabled);
    this.read?.setAttribute("aria-pressed", String(enabled));
  }

  build() {
    const tools = this.c.tools;
    const part = name => {
      const row = tools.element("div");
      row.className = "sine-frame sw-" + name;
      for (const type of ["click", "dblclick", "mousedown", "keydown"]) {
        row.addEventListener(type, e => {
          if (e.key === "Escape" && this.view !== "all") this.show("all");
          e.stopPropagation();
        });
      }
      this.parts.push(row);
      return row;
    };
    const action = (name, label, command) => {
      const button = tools.button("", command);
      button.title = label;
      button.setAttribute("aria-label", label);
      button.className = "sw-" + name;
      button.append(this.icon(name));
      return button;
    };
    const heading = this.heading = part("heading");
    const title = tools.element("div");
    this.name = tools.element("strong");
    this.detail = tools.element("span");
    title.append(this.name, this.detail);
    const menu = action("menu", "Workspace tools and appearance",
      event => this.menu.toggle(menu, event));
    menu.setAttribute("aria-haspopup", "dialog");
    menu.setAttribute("aria-expanded", "false");
    this.read = action("sidebar", "Reading mode", () => {
      this.show("all");
      this.setReading(!this.root.hasAttribute("sine-reading"));
    });
    heading.append(title, this.read, menu);

    const search = part("searchbar");
    const find = action("search", "Find a tab in all workspaces", () => tools.search());
    find.append(tools.element("span", "Find a tab"), tools.element("kbd", "Ctrl ⇧ F"));
    const add = action("plus", "New tab", () => this.win.BrowserCommands.openTab());
    search.append(find, add);

    const filters = part("filters");
    this.buttons = {};
    for (const [key, label] of [["all", "All"], ["loaded", "Loaded"], ["sleeping", "Sleeping"]]) {
      const button = tools.button("", () => this.show(this.view === key ? "all" : key));
      button.dataset.view = key;
      if (key !== "all") button.append(this.icon(key === "loaded" ? "sun" : "moon"));
      button.append(tools.element("span", label), tools.element("small"));
      this.buttons[key] = button;
      filters.append(button);
    }
    if (this.c.snapshots.available) {
      filters.append(action("snapshot", "Workspace snapshots", () => this.c.snapshots.library()));
    }

    const drawer = part("drawer");
    this.parked = action("archive", "Show folded sleeping branches", () => {
      this.show(this.view === "parked" ? "all" : "parked");
    });
    this.parked.append(tools.element("span", "Parked branches"), tools.element("small"));
    drawer.append(this.parked);
    this.results = part("view");
    this.results.setAttribute("role", "region");
  }

  resetView() {
    this.view = "all";
    this.host.removeAttribute("sine-filter");
    this.results?.replaceChildren();
  }

  show(view) {
    this.view = view;
    this.update(this.c.orderedTabs(this.c.activeId));
  }

  syncImage() {
    if (this.look?.startsWith("porcelain")) paintImage(this.heading, imageChoice(this.c.activeId), this.look);
  }

  update(tabs) {
    if (!this.enabled) return;
    const ws = Store.getWorkspace(this.c.activeId);
    if (this.lastId !== ws?.id) {
      this.resetView();
      this.menu.close(false);
      this.syncImage();
    }
    this.lastId = ws?.id;
    const sleeping = tabs.filter(t => !this.c.isLoaded(t));
    const parked = sleeping.filter(t => t.hasAttribute("sine-tree-folded") && !this.c.tree.hidden(t));
    const counts = { all: tabs.length, loaded: tabs.length - sleeping.length, sleeping: sleeping.length };
    setText(this.name, ws?.name || "Tabs");
    const total = counts.all + (counts.all === 1 ? " tab" : " tabs");
    setText(this.detail, this.look.startsWith("graphite") ? total : total + " · " + counts.loaded + " loaded");
    if (this.view === "parked" && !parked.length) this.resetView();
    if (this.parked.hidden !== !parked.length) this.parked.hidden = !parked.length;
    this.parked.setAttribute("aria-pressed", String(this.view === "parked"));
    setText(this.parked.lastChild, String(parked.length));
    for (const [key, button] of Object.entries(this.buttons)) {
      button.setAttribute("aria-pressed", String(key === this.view));
      setText(button.lastChild, String(counts[key]));
    }
    if (this.view === "all") {
      if (this.results.childElementCount) this.resetView();
      return;
    }

    // A flat index also finds folded descendants. Do not change Firefox's
    // hidden tabs, group state or selection just to preview a filter.
    const rows = this.view === "parked" ? parked :
      this.view === "sleeping" ? sleeping : tabs.filter(t => this.c.isLoaded(t));
    const tools = this.c.tools;
    const position = this.host.getAttribute("sine-filter") === this.view ? this.results.scrollTop : 0;
    this.host.setAttribute("sine-filter", this.view);
    this.results.setAttribute("aria-label", this.view + " tabs");
    this.results.replaceChildren();
    for (const tab of rows) {
      const row = tools.button("", () => {
        const reveal = this.view === "parked";
        this.show("all");
        if (!tab.isOpen || Store.getTabWorkspace(tab) !== this.c.activeId) return;
        if (!reveal) this.c.select(tab);
        else {
          if (tab.group?.collapsed) tab.group.collapsed = false;
          if (this.c.tree.folded(tab)) this.c.tree.toggle(tab);
          tab.scrollIntoView({ block: "nearest" });
        }
      });
      const label = tab.label || tools.url(tab);
      row.title = [tab.group?.label, label].filter(Boolean).join(" / ");
      row.append(this.icon(this.view === "loaded" ? "sun" : "moon"), tools.element("span", label));
      if (this.view === "parked") row.append(tools.element("small", "Expand"));
      this.results.append(row);
    }
    if (!rows.length) this.results.append(tools.element("p", "No " + this.view + " tabs"));
    this.results.scrollTop = position;
  }
}
