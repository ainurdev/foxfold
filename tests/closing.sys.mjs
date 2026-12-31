// Native Firefox checks for which tab comes to front when the current one closes.
export async function runClosing(win, c, store) {
  const b = win.gBrowser, tree = c.tree;
  const check = (value, label) => {
    if (!value) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const asleep = t => t.hasAttribute("pending") && !t.linkedPanel;
  const close = t => b.removeTab(t, { animate: false, skipSessionStore: true });
  const own = new Set(b.tabs);
  const home = b.selectedTab;
  // Loaded tabs in strip order. Opening them focuses none.
  const pages = (count, wsId = "ws5") => c.openTabs(Array.from({ length: count }, (_, i) => (
    { url: "https://close.invalid/" + i })), { wsId, lazy: false });
  const focus = (...tabs) => tabs.forEach(t => c.select(t));
  const front = (tab, wsId = "ws5") => tab.selected && c.activeId === wsId && !c.viewing;
  const reset = () => {
    c.select(home);
    for (const t of [...b.tabs]) if (!own.has(t)) close(t);
  };

  try {
    let [one, two, three, four, five] = pages(5);
    focus(one, five, two, four);
    close(four);
    check(front(two), "close returns to the previous tab above, not to the next one below");
    close(two);
    check(front(five), "close returns to the previous tab below, past a nearer one");
    close(five);
    check(front(one) && three.isOpen, "closing several tabs walks back through the focus order");
    close(three);
    check(front(one), "closing a background tab keeps the selection");
    reset();

    [one, two, three, four] = pages(4);
    focus(one, two, three);
    close(two);
    close(three);
    check(front(one), "a closed previous tab gives way to the one before it");
    reset();

    [one, two, three, four] = pages(4);
    focus(one, two, three);
    b.discardBrowser(two, { forceDiscard: true });
    close(three);
    check(front(one) && asleep(two), "an unloaded previous tab stays asleep");
    reset();

    [one, two, three] = pages(3);
    const [away] = pages(1, "ws6");
    focus(one, away, two);
    close(two);
    check(front(one) && away.hidden, "a previous tab in another workspace does not switch there");
    focus(three);
    c.moveTabsToWorkspace([one], "ws6");
    const last = pages(1)[0];
    close(three);
    check(front(last) && one.hidden, "a previous tab moved to another workspace is skipped");
    reset();

    [one, two, three, four] = pages(4);
    const folder = b.addTabGroup([two], { label: "Closing" });
    focus(one, two, three);
    folder.collapsed = true;
    close(three);
    check(front(one) && folder.collapsed, "a previous tab in a collapsed folder is skipped");
    reset();

    [one, two, three, four] = pages(4);
    focus(two);
    const child = b.addTrustedTab("https://close.invalid/child", {
      relatedToCurrent: true, inBackground: true, skipAnimation: true,
    });
    focus(one, child, three);
    tree.toggle(two);
    if (!tree.hidden(child)) throw new Error("fixture folded branch");
    close(three);
    check(front(one) && tree.folded(two), "a previous tab in a folded branch is skipped");
    reset();

    [one, two] = pages(2);
    focus(one, two);
    const link = b.addTrustedTab("https://close.invalid/link", {
      relatedToCurrent: true, inBackground: true, skipAnimation: true,
    });
    close(two);
    check(front(one) && link.isOpen, "a link opened in the background does not come to front");
    reset();

    [one, two, three] = pages(3);
    b.pinTab(one);
    focus(one, two);
    close(two);
    check(front(one) && one.pinned, "a pinned tab counts as the previous tab");
    reset();

    [one, two, three, four] = pages(4);
    focus(one, two, three);
    b.removeTabs([two, three], { animate: false, skipSessionStore: true });
    check(front(one) && !two.isOpen && !three.isOpen, "closing several tabs at once returns to the one before them");
    reset();

    [one, two, three] = pages(3);
    focus(one, two);
    c.reopenInContainer(one, 2);
    const again = c.orderedTabs("ws5").find(t => t.userContextId === 2);
    close(two);
    check(again && !one.isOpen && front(again), "a tab reopened in a container keeps its place in the focus order");
    reset();

    [one, two, three] = pages(3);
    focus(two);
    close(two);
    check(front(three), "with no previous tab, close takes the next one below");
    close(three);
    check(front(one), "and then the nearest above");
    b.discardBrowser(pages(1)[0], { forceDiscard: true });
    close(one);
    const [idle, fresh] = c.orderedTabs("ws5");
    check(asleep(idle) && front(fresh) && c.count("ws5") === 2, "and then a new tab, without waking the last one");
  } finally {
    reset();
    c.lastActiveByWs.clear();
    c.emit();
  }
}
