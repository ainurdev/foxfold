// Native checks for tabs a web page opens itself: real clicks on real links,
// sent through Firefox's own input and window-opening code. Nothing here calls
// gBrowser.addTab for a link. Pages come from the runner's local server.
export async function runLinks(win, c, store) {
  const b = win.gBrowser, tree = c.tree;
  const base = Services.env.get("SW_DUPLICATE_URL") + "/links/";
  const target = base + "target";
  // The rows of /links/page in run-firefox.py, 40 px each, top to bottom.
  const rows = ["plain", "blank", "opener", "noopener", "noreferrer", "script", "script-noopener", "script-late-url",
    "post", "script-blank", "script-delayed", "popup", "frame", "ruled", "ruled-opener"];
  const failures = [];
  const check = (value, label) => {
    if (!value) {
      failures.push(label);
      dump("SW MISS " + label + "\n");
    } else dump("SW PASS " + label + "\n");
  };
  const wait = (ms = 0) => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (test, label) => {
    for (let i = 0; i < 400 && !test(); i++) await wait(25);
    if (!test()) throw new Error("Timed out waiting for " + label);
  };
  const close = tab => tab.isOpen && b.removeTab(tab, { animate: false, skipSessionStore: true });
  const at = tab => tab.linkedBrowser.currentURI.spec;
  // Pages put "ready" in their title once painted, so a click can reach them.
  const ready = tab => until(() => tab.label.startsWith("ready"), "a painted page");
  const click = (view, row, init = {}) => {
    const box = view.gBrowser.selectedBrowser.getBoundingClientRect();
    const x = box.left + 60, y = box.top + rows.indexOf(row) * 40 + 20;
    const mouse = { button: 0, clickCount: 1, ...init };
    view.synthesizeMouseEvent("mousemove", x, y, { button: 0, clickCount: 0 }, {});
    if (init.button === 2) return view.synthesizeMouseEvent("contextmenu", x, y, mouse, {});
    // Another site's frame runs in its own process. Only the compositor's
    // hit test, which real input goes through, finds it.
    const route = { isAsyncEnabled: row === "frame" };
    view.synthesizeMouseEvent("mousedown", x, y, mouse, route);
    view.synthesizeMouseEvent("mouseup", x, y, mouse, route);
  };
  const openPage = async (options = {}) => {
    const [tab] = c.openTabs([{ url: base + "page", userContextId: 0 }], { wsId: "ws0", lazy: false, ...options });
    c.select(tab);
    await ready(tab);
    await wait(100);
    return tab;
  };
  // Do something that opens one tab, and return that tab once it is there.
  const opened = async (action, label) => {
    const before = new Set(b.tabs);
    await action();
    await until(() => b.tabs.some(tab => !before.has(tab)), label + " to open a tab");
    const tab = b.tabs.find(item => !before.has(item));
    await wait(50);
    return tab;
  };
  const loaded = tab => until(() => tab.label.startsWith("got "), "the opened page");
  // What the opened page itself saw: "got <opener> <method> <referrer>".
  const saw = tab => tab.label.slice(4);
  const child = (tab, parent) => tree.parent(tab) === parent && tab.index === parent.index + 1 &&
    tab.group === parent.group && store.getTabWorkspace(tab) === store.getTabWorkspace(parent);

  const start = b.selectedTab;
  const own = new Set(b.tabs);
  const home = c.activeId;
  const settings = ["browser.link.open_newwindow", "browser.tabs.loadDivertedInBackground"];
  const { rules } = store.getWorkspace("ws3");
  c.switchTo("ws0");
  const anchor = c.newTabInWorkspace("ws0");
  try {
    await everyKind();
    await placement();
    await routed();
    await unrelated();
    await elsewhere();
  } finally {
    store.getWorkspace("ws3").rules = rules;
    store.getWorkspace("ws3").containerId = null;
    store.getWorkspace("ws0").containerId = null;
    for (const name of settings) Services.prefs.clearUserPref(name);
    c.select(start);
    for (const tab of [...b.tabs]) if (!own.has(tab)) close(tab);
    c.switchTo(home);
  }
  if (failures.length) throw new Error(failures.length + " link checks failed:\n" + failures.join("\n"));

  // A nested page in a folder and a container, which already has a branch.
  async function nested() {
    const root = await openPage();
    const [source, old, deep, below] = c.openTabs(["page", "old", "deep", "below"].map(name => ({ url: base + name })),
      { wsId: "ws0", userContextId: 1, lazy: false });
    const folder = b.addTabGroup([root, source, old, deep, below], { label: "Links", insertBefore: root });
    tree.attach(source, root);
    tree.attach(old, source);
    tree.attach(deep, old);
    c.select(source);
    await ready(source);
    await wait(100);
    const all = [root, source, old, deep, below];
    const intact = () => tree.parent(source) === root && tree.parent(old) === source && tree.parent(deep) === old &&
      !tree.parent(below) && all.every(tab => tab.isOpen && tab.group === folder && store.getTabWorkspace(tab) === "ws0");
    return { root, source, old, folder, intact, done: () => all.forEach(close) };
  }

  async function everyKind() {
    const { source, old, folder, intact, done } = await nested();
    const count = b.tabs.length;
    const kinds = {
      "a target=_blank link": ["blank", "0 GET page"],
      "a link with rel=opener": ["opener", "1 GET page"],
      "a link with rel=noopener": ["noopener", "0 GET page"],
      "a link with rel=noreferrer": ["noreferrer", "0 GET none"],
      "window.open": ["script", "1 GET page"],
      "window.open with noopener": ["script-noopener", "0 GET page"],
      "window.open that gets its address later": ["script-late-url", "1 GET page"],
      "a form that posts to a new tab": ["post", "0 POST page"],
      "window.open after a delay": ["script-delayed", "1 GET page"],
      "a link inside another site's frame": ["frame", "0 GET frame"],
    };
    for (const [name, [row, expected]] of Object.entries(kinds)) {
      c.select(source);
      await wait(50);
      const tab = await opened(() => click(win, row), name);
      const early = child(tab, source);
      await loaded(tab);
      check(early && child(tab, source) && tab.group === folder && old.index > tab.index && intact(),
        name + " opens as the first child of its page");
      check(tab.selected && !tab.hidden && tab.userContextId === 1 && at(tab).startsWith(target) && saw(tab) === expected,
        name + " keeps its focus, container, opener, method and referrer (" + saw(tab) + ")");
      close(tab);
    }
    c.select(source);
    await wait(50);
    const blank = await opened(() => click(win, "script-blank"), "an empty window.open");
    check(child(blank, source) && at(blank) === "about:blank" && intact(), "a page's empty tab nests too");
    close(blank);

    for (const [name, open] of [
      ["middle-click", () => click(win, "plain", { button: 1 })],
      ["Open Link in New Tab", async () => {
        const menu = win.document.getElementById("contentAreaContextMenu");
        click(win, "plain", { button: 2 });
        await until(() => menu.state === "open", "the page's context menu");
        // Firefox shows the second one for a page in a container.
        menu.activateItem(["context-openlinkintab", "context-openlinkincontainertab"]
          .map(id => win.document.getElementById(id)).find(item => !item.hidden));
      }],
    ]) {
      c.select(source);
      await wait(50);
      const tab = await opened(open, name);
      check(child(tab, source) && !tab.selected && source.selected && tab.userContextId === 1 && intact(),
        name + " still nests in the background");
      close(tab);
    }

    c.select(source);
    await wait(50);
    click(win, "plain");
    await until(() => at(source).startsWith(target) && saw(source), "the same tab to navigate");
    check(b.tabs.length === count && source.selected && intact(), "an ordinary link stays in its own tab");
    done();
  }

  async function placement() {
    // The page that opened the tab counts, not the one in front.
    const [source, other] = [await openPage(), await openPage()];
    c.select(source);
    await wait(50);
    let tab = await opened(async () => {
      click(win, "script-delayed");
      await wait(50);
      c.select(other);
    }, "a page in the background");
    check(child(tab, source) && !tree.parent(other), "a tab opened by a background page nests under that page");
    close(tab);

    // Folded branches open up for a tab that comes to the front.
    const [first] = c.openTabs([{ url: base + "old" }], { wsId: "ws0" });
    b.moveTabAfter(first, source);
    await wait();
    tree.attach(first, source);
    c.select(source);
    tree.toggle(source);
    await wait(50);
    tab = await opened(() => click(win, "script"), "a folded page");
    check(child(tab, source) && tab.selected && !tab.hidden && !tree.folded(source) && tree.parent(first) === source,
      "a link on a folded page unfolds its branch");
    close(tab);

    Services.prefs.setBoolPref("browser.tabs.loadDivertedInBackground", true);
    c.select(source);
    await wait(50);
    tab = await opened(() => click(win, "script"), "a background preference");
    check(child(tab, source) && source.selected && !tab.selected, "Firefox's preference for background tabs is kept");
    Services.prefs.clearUserPref("browser.tabs.loadDivertedInBackground");
    close(tab);

    // The workspace's default container is only for unrelated tabs.
    store.getWorkspace("ws0").containerId = 2;
    for (const row of ["blank", "script"]) {
      c.select(source);
      await wait(50);
      tab = await opened(() => click(win, row), row);
      await loaded(tab);
      check(child(tab, source) && !tab.userContextId, row + " keeps a page without a container out of the workspace's default");
      close(tab);
    }
    store.getWorkspace("ws0").containerId = null;

    c.select(source);
    const split = b.addTabSplitView([source, other]);
    await wait(150);
    tab = await opened(() => click(win, "script"), "a split page");
    check(!tree.parent(tab) && tab.index === split.tabs.at(-1).index + 1 && split.tabs.length === 2 && !tab.splitview,
      "a tab from a split page follows the whole split");
    close(tab);
    split.unsplitTabs();
    close(first);
    close(other);

    b.pinTab(source);
    c.select(source);
    await wait(100);
    tab = await opened(() => click(win, "script"), "a pinned page");
    check(!tree.parent(tab) && !tab.pinned && !tab.group && tab.index === b.pinnedTabCount,
      "a tab from a pinned page goes first below the pins");
    close(tab);
    close(source);
  }

  async function routed() {
    // No workspace takes more than the new tab.
    const { source, intact, done } = await nested();
    for (const [name, containerId, container] of [["a workspace rule", null, 1], ["a rule with a container", 2, 0]]) {
      store.getWorkspace("ws3").rules = [{ type: "glob", pattern: target + "?ruled*", containerId }];
      for (const row of ["ruled", "ruled-opener"]) {
        c.select(source);
        await wait(50);
        let tab = await opened(() => click(win, row), name);
        await until(() => store.getTabWorkspace(b.selectedTab) === "ws3" && b.selectedTab.label.startsWith("got "),
          name + " to apply to " + row);
        tab = b.selectedTab;
        check(!tree.parent(tab) && !tab.group && c.activeId === "ws3" && !c.viewing && c.count("ws3") === 1 &&
          tab.userContextId === 1 && intact(), name + " takes only the new tab from " + row + ", in the page's container");
        c.select(source);
        close(tab);
      }
    }
    done();

    // Without a container of its own, the new tab takes the rule's.
    const plain = await openPage();
    for (const wsId of ["ws3", "ws0"]) {
      store.getWorkspace("ws3").rules = rules;
      const ws = store.getWorkspace(wsId), before = ws.rules;
      ws.rules = [{ type: "glob", pattern: target + "?ruled*", containerId: 2 }];
      c.select(plain);
      await wait(50);
      await opened(() => click(win, "ruled"), "a rule's container");
      await until(() => b.selectedTab.userContextId === 2 && b.selectedTab.label.startsWith("got "), "the rule's container");
      const tab = b.selectedTab;
      check(store.getTabWorkspace(tab) === wsId && store.getTabWorkspace(plain) === "ws0" &&
        (wsId === "ws0" ? child(tab, plain) : !tree.parent(tab) && c.count("ws3") === 1),
        "a rule's container " + (wsId === "ws0" ? "keeps the tab under its page" : "comes with its workspace"));
      ws.rules = before;
      c.select(plain);
      close(tab);
    }
    close(plain);
  }

  async function unrelated() {
    const { source, folder, intact, done } = await nested();
    c.select(source);
    let tab = await opened(() => win.BrowserCommands.openTab(), "Ctrl+T");
    check(tree.parent(tab) !== source && tab.group === folder && intact(), "Ctrl+T still opens beside the page's branch");
    close(tab);
    c.select(source);
    tab = await opened(() => win.document.getElementById("tabs-newtab-button").click(), "the plus button");
    check(tree.parent(tab) !== source && intact(), "the plus button does too");
    close(tab);
    c.select(source);
    tab = await opened(() => win.browserDOMWindow.openURI(Services.io.newURI(target), null,
      Ci.nsIBrowserDOMWindow.OPEN_DEFAULTWINDOW, Ci.nsIBrowserDOMWindow.OPEN_EXTERNAL,
      Services.scriptSecurityManager.getSystemPrincipal()), "another app");
    check(!tree.parent(tab) && intact(), "a link from another app never nests");
    close(tab);
    done();
  }

  async function elsewhere() {
    // The page stays in front while a workspace without a loaded tab is on view.
    const source = await openPage();
    c.switchTo("ws5");
    const viewing = c.viewing;
    await wait(50);
    let tab = await opened(() => click(win, "script"), "the page behind a view");
    check(viewing && child(tab, source) && tab.selected && c.activeId === "ws0" && !c.count("ws5"),
      "a link on the page behind a view returns to that page's workspace");
    close(tab);
    c.select(source);
    c.switchTo("ws5");
    tab = await opened(() => win.BrowserCommands.openTab(), "Ctrl+T in a view");
    check(!tree.parent(tab) && store.getTabWorkspace(tab) === "ws5", "Ctrl+T in a view belongs to the workspace on view");
    close(tab);
    c.select(source);
    await wait(50);

    // A popup window has no tab strip, so its links open here. Its page is no
    // tab of this window, and the selected tab did not open them.
    const popupOpened = new Promise(resolve => Services.obs.addObserver(function found(view) {
      Services.obs.removeObserver(found, "browser-delayed-startup-finished");
      resolve(view);
    }, "browser-delayed-startup-finished"));
    click(win, "popup");
    const popup = await popupOpened;
    try {
      await until(() => popup.gBrowser.selectedTab.label.startsWith("ready"), "the popup's page");
      await wait(200);
      const [below] = c.openTabs([{ url: base + "below" }], { wsId: "ws0" });
      b.moveTabAfter(below, source);
      await wait();
      tree.attach(below, source);
      for (const row of ["blank", "script"]) {
        tab = await opened(() => click(popup, row), "a popup's " + row);
        check(!tree.parent(tab) && store.getTabWorkspace(tab) === "ws0" && tab.index === below.index + 1 && !tab.userContextId, "a popup's " + row + " link opens after the selected branch, not in it");
        close(tab);
        c.select(source);
      }
    } finally {
      popup.close();
    }
    close(source);
    close(anchor);
  }
}
