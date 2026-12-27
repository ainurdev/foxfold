// Native checks for super-bookmarks.
// Pages come from the runner's local server. Nothing stays in the profile.
export async function runSuperBookmarks(win, c, strip, store) {
  const b = win.gBrowser;
  const media = strip.media;
  const base = Services.env.get("SW_DUPLICATE_URL") + "/super-bookmarks/";
  const file = PathUtils.join(PathUtils.profileDir, "sine-workspaces-super-bookmarks.json");
  const check = (condition, label) => {
    if (!condition) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const wait = (ms = 0) => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (test, label) => {
    for (let i = 0; i < 400 && !test(); i++) await wait(25);
    if (!test()) throw new Error("Timed out waiting for " + label);
  };
  const at = tab => tab.linkedBrowser?.currentURI?.spec;
  const settled = (tab, url) => until(() => at(tab) === url && !tab.hasAttribute("busy"), url);
  const page = async name => {
    const [tab] = c.openTabs([{ url: base + name }], { wsId: "ws0", lazy: false });
    await settled(tab, base + name);
    return tab;
  };
  const close = tab => b.removeTab(tab, { animate: false });
  const row = key => media.rows.get(key);
  // The shortcuts on screen from top to bottom: bookmarks, and tabs for pins.
  const shown = () => [...media.section.children].map(node => [...media.rows].find(([, item]) => item.node === node)[0]);
  const names = new Map();
  const order = () => shown().map(key => names.get(key)).join(" ");
  const sidebar = win.SidebarController._state;
  const expanded = sidebar.launcherExpanded;
  const selected = b.selectedTab;
  const home = c.activeId;
  sidebar.launcherExpanded = true;
  c.switchTo("ws0");
  const anchor = c.newTabInWorkspace("ws0");
  const alpha = await page("alpha");
  const beta = await page("beta");

  check(c.superBookmarksAvailable && store.canBookmark(at(alpha)) && !store.canBookmark("about:robots") &&
    !c.addSuperBookmarks([anchor]).length && !store.superBookmarks.length,
    "only web and file addresses can be super-bookmarked");

  const [mark] = c.addSuperBookmarks([alpha]);
  names.set(mark, "alpha");
  check(mark.url === base + "alpha" && mark.scope === "all" && mark.workspaceId === "ws0" && !mark.userContextId &&
    c.bookmarkOf(alpha) === mark && c.bookmarkTab(mark.id) === alpha && store.superBookmarkId(alpha) === mark.id,
    "a super-bookmark remembers its page, workspace and container");
  check(row(mark)?.node.hasAttribute("data-super-bookmark") && !row(mark).node.hasAttribute("data-dormant") &&
    !row(alpha) && row(mark).status.textContent === "Super-bookmark" && shown().length === 1,
    "its tab gets one shortcut, marked as a bookmark");

  c.setSuperPinned([beta], true);
  const [second] = c.addSuperBookmarks([beta], "workspace");
  names.set(second, "beta");
  check(!c.superPins.has(beta) && !store.isSuperPinned(beta) && second.scope === "workspace" &&
    row(second).status.textContent === "Workspace bookmark" && order() === "alpha beta",
    "bookmarking a super-pinned tab replaces the pin");

  c.switchTo("ws2");
  check(order() === "alpha", "a workspace bookmark is hidden in other workspaces");
  c.switchTo("ws0");
  check(order() === "alpha beta", "and returns in its own");

  c.moveTabsToWorkspace([alpha], "ws3");
  check(mark.workspaceId === "ws3" && row(mark).workspace.textContent === store.getWorkspace("ws3").name,
    "a bookmark follows its tab to another workspace");
  c.moveTabsToWorkspace([alpha], "ws0");

  c.renameSuperBookmark(mark.id, "Docs");
  check(mark.named && mark.title === "Docs" && row(mark).title.textContent === "Docs", "a typed name replaces the page title");
  c.renameSuperBookmark(mark.id, "");
  check(!mark.named && row(mark).title.textContent === alpha.label, "clearing the name follows the page again");

  close(alpha);
  await wait();
  check(store.getSuperBookmark(mark.id) === mark && !c.bookmarkTab(mark.id) && row(mark).node.hasAttribute("data-dormant") &&
    row(mark).status.textContent === "Not open" && row(mark).icon.getAttribute("src") === "page-icon:" + mark.url,
    "closing the tab leaves a dormant shortcut with the icon Firefox keeps for the page");

  store.updateSuperBookmark(mark.id, { workspaceId: "ws1", userContextId: 1 });
  row(mark).jump.click();
  const back = c.bookmarkTab(mark.id);
  check(back?.selected && back.userContextId === 1 && store.getTabWorkspace(back) === "ws1" && c.activeId === "ws1" &&
    !row(mark).node.hasAttribute("data-dormant"), "clicking it reopens the page in the bookmark's workspace and container");
  await settled(back, mark.url);

  // Firefox copies the bookmark's mark with the rest of the tab, then restores it.
  const copy = b.duplicateTab(back);
  await until(() => !store.superBookmarkId(copy), "the copy to lose the bookmark's mark");
  check(c.bookmarkTab(mark.id) === back && !c.bookmarkOf(copy) && !store.superBookmarkId(copy),
    "a duplicated tab does not take the bookmark");
  close(copy);

  c.switchTo("ws0");
  c.closeSuperBookmarkTab(mark.id);
  await wait();
  const quiet = c.openSuperBookmark(mark.id, { select: false });
  check(quiet && !quiet.selected && quiet.hidden && c.bookmarkTab(mark.id) === quiet && c.activeId === "ws0",
    "a closed bookmark can reopen in the background");
  await settled(quiet, mark.url);

  await store._bookmarkWrite;
  const saved = await IOUtils.readJSON(file);
  check(saved.version === 1 && saved.bookmarks.length === 2 && saved.bookmarks.every(item => item.url.startsWith(base)),
    "the list is saved in the profile, outside the mod folder");

  c.removeSuperBookmark(second.id);
  check(!row(second) && !store.superBookmarkId(beta) && !c.bookmarkOf(beta) && beta.isOpen && order() === "alpha",
    "removing a bookmark leaves its tab open and unmarked");

  for (const item of [...store.superBookmarks]) c.removeSuperBookmark(item.id);
  c.switchTo(home);
  if (selected.isOpen) c.select(selected);
  for (const tab of [anchor, beta, quiet]) close(tab);
  sidebar.launcherExpanded = expanded;
  // A profile that was never used has no bookmark file and no preference.
  await store._bookmarkWrite;
  await IOUtils.remove(file, { ignoreAbsent: true });
  Services.prefs.clearUserPref("sine-workspaces.super-bookmarks-nonce");
  c.emit();
  check(!media.section.querySelector("[data-super-pinned]") && !store.superBookmarks.length && !c.superPins.size,
    "the checks leave no shortcut behind");
}
