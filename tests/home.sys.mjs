// Native Firefox checks for Foxfold Home and Welcome. They run the real entry
// script in an emptied test profile, then restart Firefox on the same data.
// Weather is always answered here: any request that isn't stubbed fails a check.
const CODE = "chrome://sine/content/sine-workspaces/src/";
const HOME = "about:foxfold", WELCOME = "about:foxfold-welcome";
const load = name => ChromeUtils.importESModule(CODE + name + ".sys.mjs");
const PREFIX = "sine-workspaces.";

const SPACES = [
  { id: "ws-personal", name: "Personal", icon: "🌐" }, { id: "ws-dev", name: "Development", icon: "🐙" },
  { id: "ws-photo", name: "Photography", icon: "📷" }, { id: "ws-trip", name: "Norway trip", icon: "🏔" },
];
const LINKS = [
  ["Calendar", "https://calendar.example/", null, null], ["Mail", "https://mail.example/", null, null],
  ["Notes", "https://notes.example/", null, null], ["Late night jazz", "https://radio.example/jazz", null, null],
  ["Recipes", "https://recipes.example/", "ws-personal", null], ["Tabs API reference", "https://docs.example/Tabs?v=2#open", "ws-dev", null],
  ["Open issues", "https://code.example/issues", "ws-dev", null], ["Startup time", "https://bench.example/startup", "ws-dev", null],
  ["Contact sheet 14", "https://darkroom.example/14", "ws-photo", null], ["Team chat", "https://chat.example/", null, 2],
  ["Mail", "https://mail.example/", null, 2], ["Accounts", "https://bank.example/", null, 3],
  ["Staging", "https://staging.example/", "ws-dev", 2], ["Build 1042", "https://build.example/1042", "ws-dev", 2],
];

export async function runHome(win, phase) {
  const { Home } = load("home"), { HomeData } = load("home-data"), { Weather } = load("home-weather");
  const { AboutNewTab } = ChromeUtils.importESModule("resource:///modules/AboutNewTab.sys.mjs");
  const b = win.gBrowser, prefs = Services.prefs;
  const check = (value, label) => {
    if (!value) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const wait = (ms = 0) => new Promise(resolve => win.setTimeout(resolve, ms));
  const until = async (test, label) => {
    for (let i = 0; i < 250; i++) {
      let value = false;
      try { value = await test(); } catch { /* not there yet */ }
      if (value) return value;
      await wait(20);
    }
    throw new Error("Timed out: " + label);
  };
  // For something the page shows a moment later.
  const sees = async (test, label) => {
    await until(test, label);
    dump("SW PASS " + label + "\n");
  };
  const close = tab => tab.isOpen && b.removeTab(tab, { animate: false, skipSessionStore: true });
  const doc = (tab = b.selectedTab) => tab.linkedBrowser.contentDocument;
  const find = (selector, tab) => doc(tab)?.querySelector(selector);
  const all = (selector, tab) => [...doc(tab).querySelectorAll(selector)];
  const text = (selector = "body", tab) => find(selector, tab)?.textContent || "";
  const button = (label, tab) => all("button", tab).find(node => node.textContent.trim().startsWith(label) ||
    node.getAttribute("aria-label") === label);
  const press = (label, tab) => {
    const node = button(label, tab);
    if (!node) throw new Error("No button: " + label);
    node.click();
  };
  const ready = (url = HOME, tab = b.selectedTab) => until(() => tab.linkedBrowser.currentURI.spec.startsWith(url) &&
    doc(tab)?.body?.dataset.ready, url + " is ready");
  const key = (name, init = {}, tab) => {
    const page = doc(tab), target = page.activeElement || page.body;
    target.dispatchEvent(new page.defaultView.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
  };
  const type = (selector, value) => {
    const input = find(selector);
    input.value = value;
    input.dispatchEvent(new (doc().defaultView.Event)("input", { bubbles: true }));
    return input;
  };
  const send = (tab, name, data = {}) => tab.linkedBrowser.contentWindow.wrappedJSObject
    .foxfoldSend(name, JSON.stringify(data)).then(answer => JSON.parse(answer));
  const refused = (tab, name, data) => send(tab, name, data).then(() => false, () => true);
  const snapshot = () => JSON.stringify(prefs.getChildList(PREFIX).concat("sidebar.verticalTabs").sort()
    .filter(pref => prefs.prefHasUserValue(pref)).map(pref => [pref, String(prefs.getPrefType(pref) === prefs.PREF_BOOL
      ? prefs.getBoolPref(pref) : prefs.getPrefType(pref) === prefs.PREF_INT ? prefs.getIntPref(pref) : prefs.getStringPref(pref))])
    .filter(([pref]) => !/last-active|config-nonce/.test(pref)));

  // Pictures for a person to look at, only when a folder is given.
  const shots = Services.env.get("SW_SHOTS");
  const size = async (width, height) => {
    if (win.outerWidth === width && win.outerHeight === height) return;
    win.resizeTo(width, height);
    await wait(900);
  };
  const shot = async (name, width = 1440, height = 940) => {
    if (!shots) return;
    await size(width, height);
    await wait(700);
    const bitmap = await win.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, "white");
    const canvas = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    Object.assign(canvas, { width: bitmap.width, height: bitmap.height }).getContext("2d").drawImage(bitmap, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    await IOUtils.write(PathUtils.join(shots, name + ".png"), new Uint8Array(await blob.arrayBuffer()));
  };

  const requests = [];
  Weather.request = async url => { requests.push(url); throw new Error("not stubbed"); };
  const enter = async target => {
    const script = target.document.createElementNS("http://www.w3.org/1999/xhtml", "script");
    script.type = "module";
    script.src = CODE + "workspaces.uc.mjs";
    target.document.documentElement.append(script);
    return until(() => target.__sineWorkspacesAPI, "Foxfold started");
  };
  const sheets = Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService);
  sheets.loadAndRegisterSheet(Services.io.newURI("chrome://sine-workspaces/content/styles/workspaces.css"), sheets.USER_SHEET);
  win.resizeTo(1440, 940);

  const tools = { Home, HomeData, Weather, AboutNewTab, b, win, prefs, check, sees, wait, until, close, doc, find, all, text, button, press,
    ready, key, type, send, refused, snapshot, shot, shots, size, requests, enter };
  try {
    if (phase === "restart") await restarted(tools);
    else await installed(tools);
  } finally {
    if (phase === "restart") {
      for (const pref of prefs.getChildList(PREFIX)) prefs.clearUserPref(pref);
      prefs.clearUserPref("browser.newtab.extensionControlled");
    }
  }
}

async function installed(t) {
  const { Home, HomeData, prefs, win, b, check } = t;
  for (const pref of prefs.getChildList(PREFIX)) prefs.clearUserPref(pref);
  await firstRun(t);
  t.api = win.__sineWorkspacesAPI;
  t.store = Home.windows.get(win).store;
  await welcomeEmpty(t);
  await stillOff(t);

  // Synthetic workspaces, links and tabs for everything below.
  await t.store.save(t.store._normalize({ version: 1, workspaces: SPACES }));
  t.api.controller.onConfigReloaded();
  t.api.controller.switchTo("ws-dev");
  await welcomeChoices(t);
  await turnOn(t);
  await shortcuts(t);
  await layouts(t);
  await context(t);
  await sleeping(t);
  await weather(t);
  await privateWindow(t);
  await conflict(t);
  await settings(t);
  await failures(t);
  await pictures(t);
  await leaveForRestart(t);
  check(HomeData.current.links.length > 0, "shortcuts are on disk before the restart");
  for (const tab of [...b.tabs]) if (tab !== b.selectedTab) t.close(tab);
}

// ---- a new install --------------------------------------------------------------

async function firstRun({ Home, prefs, win, b, check, sees, until, ready, enter, close, wait, text }) {
  const pref = "sine-workspaces.welcome", state = () => prefs.getStringPref(pref, "");
  const probe = async prepare => {
    const profile = PathUtils.join(PathUtils.tempDir, "foxfold-install-" + Services.uuid.generateUUID().toString().slice(1, 9));
    await IOUtils.makeDirectory(profile);
    try {
      await prepare(profile);
      Home.installCheck = null;
      await Home.checkInstall(profile);
      return state();
    } finally {
      Home.installCheck = null;
      prefs.clearUserPref(pref);
      await IOUtils.remove(profile, { recursive: true });
    }
  };
  check(await probe(() => {}) === "pending", "an empty profile counts as a new install");
  check(await probe(async profile => {
    const config = PathUtils.join(profile, "chrome", "sine-mods", "sine-workspaces", "config");
    await IOUtils.makeDirectory(config, { createAncestors: true });
    await IOUtils.writeJSON(PathUtils.join(config, "workspaces.json"), {});
  }) === "done", "a profile with a workspace file is an update, not an install");
  check(await probe(profile => IOUtils.makeDirectory(PathUtils.join(profile, "sine-workspaces-snapshots"))) === "done",
    "a profile with snapshots is an update, not an install");
  prefs.setStringPref("sine-workspaces.appearance", "native");
  check(await probe(() => {}) === "done", "a profile with one saved Foxfold preference is an update, not an install");
  prefs.clearUserPref("sine-workspaces.appearance");

  const before = b.tabs.length;
  await enter(win);
  await ready(WELCOME);
  check(state() === "done" && b.tabs.length === before + 1 && text("h1") === "Tabs down the side?",
    "the first normal window of a new install shows Welcome once, in Lakeside");
  const again = win.OpenBrowserWindow();
  await until(() => again.gBrowserInit?.delayedStartupFinished, "a second window");
  await enter(again);
  await wait(400);
  check(![...again.gBrowser.tabs].some(tab => tab.linkedBrowser.currentURI.spec.startsWith(HOME)), "a second window shows no Welcome");
  again.close();
  win.focus();
  check(!Home.enabled && !Home.active && win.BROWSER_NEW_TAB_URL === "about:newtab" && !prefs.prefHasUserValue("sine-workspaces.home.enabled"),
    "Foxfold Home is off and saves nothing on a new install");
  b.selectedTab = b.tabs[b.tabs.length - 1];
}

async function welcomeEmpty({ b, check, sees, press, key, snapshot, until, shot, text, all, ready, Home, win, prefs }) {
  await shot("lakeside-welcome-fresh");
  const saved = snapshot();
  press("Along the top");
  press("Next");
  press("Graphite");
  press("Next");
  check(text(".mname") === "Default" && all(".mt.blank").length === 4 && all(".opts .opt").length === 1,
    "a new user's Welcome shows the one real workspace and invents no tabs");
  press("Next");
  press("Foxfold’s Lakeside");
  press("Next");
  check(text(".sum").includes("Tabs along the top") && text(".sum").includes("Graphite Dark") && snapshot() === saved && !Home.enabled,
    "Welcome lists every choice before it changes anything");
  const tab = b.selectedTab;
  key("Escape");
  await until(() => !tab.isOpen, "Welcome closed");
  check(snapshot() === saved && !Home.enabled && prefs.getBoolPref("sidebar.verticalTabs"), "skipping Welcome changes nothing");
  Home.open(win, WELCOME);
  await ready(WELCOME);
  press("Skip");
  await until(() => !b.tabs.some(item => item.linkedBrowser.currentURI.spec === WELCOME), "Skip closes Welcome");
  check(snapshot() === saved, "the Skip button leaves every preference as it was");
}

async function stillOff({ b, win, check, sees, until, close, Home, ready, text, press, prefs, doc }) {
  win.BrowserCommands.openTab();
  await until(() => b.selectedBrowser.currentURI.spec === "about:newtab" || b.selectedBrowser.currentURI.spec === "about:home", "Firefox's New Tab");
  await sees(() => !Home.pages.size, "with Home off a new tab is Firefox’s own and no Foxfold page runs");
  close(b.selectedTab);
  const tab = Home.open(win);
  await ready();
  check(text(".strip").includes("preview") && !Home.enabled, "Home can be previewed while it is off");
  press("Use for new tabs");
  await until(() => Home.active && !doc(tab).querySelector(".strip"), "preview turned on");
  check(prefs.getStringPref("sine-workspaces.home.layout") === "lakeside", "using the preview turns Home on with the layout it showed");
  Home.enabled = false;
  check(win.BROWSER_NEW_TAB_URL === "about:newtab" && !prefs.getDefaultBranch("").getBoolPref("browser.newtab.extensionControlled", false),
    "turning Home off gives new tabs back to Firefox");
  prefs.clearUserPref("sine-workspaces.home.layout");
  close(tab);
}

// ---- Welcome in its three styles ----------------------------------------------------

async function welcomeChoices(t) {
  const { b, win, Home, HomeData, prefs, check, sees, press, key, ready, until, text, all, find, type, wait, close, button, store, api, shot, snapshot } = t;
  const c = api.controller;
  for (const [wsId, title] of [["ws-personal", "Along the northern shore"], ["ws-personal", "Reading list"], ["ws-dev", "Release 2.4 checklist"],
    ["ws-dev", "Session restore, explained"], ["ws-photo", "Developing times"], ["ws-trip", "Lake trails"]]) {
    c.openTabs([{ url: "https://tabs.example/" + encodeURIComponent(title), title }], { wsId });
  }
  const open = async look => {
    if (look) prefs.setStringPref("sine-workspaces.appearance", look);
    Home.open(win, WELCOME);
    await ready(WELCOME);
    return b.selectedTab;
  };
  const gone = tab => until(() => !tab.isOpen, "Welcome closed");

  // Lakeside: everything through its pages.
  let tab = await open("porcelain");
  check(find(".layout").classList.contains("lakeside"), "Porcelain suggests the Lakeside welcome");
  const radio = button("Down the side");
  radio.focus();
  key("ArrowDown");
  check(find(".mw:not(.v)") && b.tabContainer.verticalMode, "arrow keys choose in Welcome and only move the preview's tabs");
  key("ArrowUp");
  press("Next");
  press("Copper");
  check(find(".mw").dataset.sineLook === "copper" && prefs.getStringPref("sine-workspaces.appearance") === "porcelain", "a look is previewed in the small window only");
  press("Light version");
  await shot("lakeside-welcome");
  press("Next");
  check(all(".opts .opt").length === SPACES.length && text(".mw").includes("Release 2.4 checklist"), "Welcome previews real workspaces with their real tabs");
  press("Photography");
  check(text(".mname") === "Photography" && c.activeId === "ws-dev", "trying a workspace switches the preview, not Firefox");
  press("Next");
  press("Foxfold’s Lakeside");
  press("Next");
  press("Finish");
  await gone(tab);
  await until(() => c.activeId === "ws-photo", "the chosen workspace");
  check(Home.active && Home.layout === "lakeside" && prefs.getStringPref("sine-workspaces.appearance") === "copper-light",
    "finishing Lakeside applies the look, the workspace and Home");
  await ready();
  check(b.selectedBrowser.currentURI.spec === HOME, "finishing with Home opens it");
  close(b.selectedTab);

  // Replay without touching anything.
  const saved = snapshot(), count = b.tabs.length;
  tab = await open();
  check(find(".layout").classList.contains("lakeside"), "a layout that was picked wins over the suggestion");
  for (let i = 0; i < 4; i++) press("Next");
  press("Finish");
  await gone(tab);
  check(snapshot() === saved && Home.layout === "lakeside" && b.tabs.length === count, "finishing a replay untouched keeps every setting and opens nothing");

  // Replay with Home already on. Only a layout somebody picks here is saved.
  const layoutPref = "sine-workspaces.home.layout";
  const finish = async () => {
    for (let i = 0; !button("Finish") && i < 5; i++) press("Next");
    press("Finish");
    await gone(tab);
  };
  prefs.clearUserPref(layoutPref);
  prefs.setStringPref("sine-workspaces.appearance", "porcelain");
  tab = await open();
  press("Next");
  press("Graphite");
  await finish();
  check(Home.enabled && !Home.chosenLayout && Home.layout === "switchboard", "a new look on replay leaves an unpicked layout to the suggestion");
  prefs.setStringPref("sine-workspaces.appearance", "porcelain");
  const opened = b.tabs.length;
  tab = await open();
  press("Next");
  press("Graphite");
  press("Next");
  press("Next");
  press("Foxfold’s Lakeside");
  await finish();
  check(Home.chosenLayout === "lakeside" && b.tabs.length === opened, "picking the suggested layout keeps it whatever the look, without another tab");
  tab = await open();
  press("Journal");
  await wait(50);
  press("That’s me");
  await gone(tab);
  check(Home.chosenLayout === "lakeside", "only looking at another style keeps the layout that was picked");
  tab = await open();
  press("Journal");
  await wait(50);
  press("this journal");
  press("That’s me");
  await gone(tab);
  check(Home.enabled && Home.chosenLayout === "journal", "a layout picked on replay replaces the one in use");
  await ready();
  close(b.selectedTab);

  // Switchboard: the keys.
  Home.enabled = false;
  prefs.clearUserPref("sine-workspaces.home.layout");
  prefs.setStringPref("sine-workspaces.appearance", "graphite");
  c.switchTo("ws-dev");
  tab = await open();
  check(find(".layout").classList.contains("switchboard"), "Graphite suggests the Switchboard welcome");
  await shot("switchboard-welcome");
  key("v");
  check(find(".mw:not(.v)"), "V moves the preview's tabs to the top");
  key("4");
  check(text(".mname") === "Norway trip" && find(".mw.v"), "a number shows its workspace, back at the side");
  key("d");
  check(find(".mw").dataset.sineLook === "graphite-light", "D switches between light and dark");
  key("t");
  key("n");
  check(find(".mw").dataset.sineLook === "copper" && find('.mpage [data-page="home"]').classList.contains("on"), "T shows the next look and N the new tab");
  press("Journal");
  await wait(50);
  check(find(".layout").classList.contains("journal") && find(".mw").dataset.sineLook === "copper" && text(".mname") === "Norway trip",
    "changing the style of Welcome keeps the choices");
  press("Switchboard");
  key("t");
  key("t");
  key("t");
  key("t");
  key("Enter");
  await gone(tab);
  await until(() => c.activeId === "ws-trip" && Home.active, "Switchboard choices");
  check(Home.layout === "switchboard" && prefs.getStringPref("sine-workspaces.appearance") === "copper", "Enter applies the keys that were pressed");
  await ready();
  close(b.selectedTab);

  // Journal: one page, a real shortcut and a new workspace.
  Home.enabled = false;
  prefs.clearUserPref("sine-workspaces.home.layout");
  tab = await open("copper");
  check(find(".layout").classList.contains("journal"), "Copper suggests the Journal welcome");
  await shot("journal-welcome");
  const field = find(".addws input");
  field.value = "Reading";
  field.dispatchEvent(new (tab.linkedBrowser.contentWindow.Event)("change", { bubbles: true }));
  check(text(".mname") === "Reading" && !store.workspaces.some(({ name }) => name === "Reading"), "a new workspace is only previewed until the end");
  type("[name=address]", "javascript:alert(1)");
  press("Reading workspace");
  press("That’s me");
  await until(() => text("#toast"), "a refused address");
  check(tab.isOpen && !store.workspaces.some(({ name }) => name === "Reading") && !HomeData.current?.links.length,
    "Welcome refuses a script address and applies nothing");
  // A refused shortcut must leave everything as it was, also on a second try.
  const looks = snapshot(), at = c.activeId, spaceCount = store.workspaces.length;
  const mine = await HomeData.saveLink({ address: "https://library.example/loans", title: "Loans" });
  const untouched = () => snapshot() === looks && c.activeId === at && store.workspaces.length === spaceCount && HomeData.current.links.length === 1;
  const refusal = async label => {
    find("#toast")?.remove();
    press("That’s me");
    await until(() => text("#toast"), label);
    check(tab.isOpen && untouched(), label + " applies nothing");
  };
  press("Porcelain");
  press("this journal");
  type("[name=address]", "library.example/loans");
  press("Everywhere");
  await refusal("a duplicate shortcut in Welcome");
  await refusal("the same duplicate a second time");
  const add = store.addWorkspace;
  store.addWorkspace = async () => { throw new Error("synthetic disk failure"); };
  press("Reading workspace");
  await refusal("a workspace that can't be saved");
  store.addWorkspace = add;
  HomeData.readOnly = true;
  await refusal("a read-only shortcut file");
  HomeData.readOnly = false;
  // Skipping after a failure leaves no trace either.
  press("Skip");
  await gone(tab);
  check(untouched(), "Skip after a failed finish changes nothing");
  await HomeData.removeLink(mine.link.id);

  tab = await open();
  const again = find(".addws input");
  again.value = "Reading";
  again.dispatchEvent(new (tab.linkedBrowser.contentWindow.Event)("change", { bubbles: true }));
  press("Reading workspace");
  type("[name=address]", "library.example:x");
  press("That’s me");
  await until(() => text("#toast"), "a refused address");
  type("[name=address]", "library.example/loans");
  press("That’s me");
  press("That’s me");
  await gone(tab);
  const reading = await until(() => store.workspaces.find(({ name }) => name === "Reading"), "the new workspace");
  await until(() => HomeData.current?.links.length === 1, "the first shortcut");
  const [link] = HomeData.current.links;
  check(store.workspaces.filter(({ name }) => name === "Reading").length === 1, "a corrected finish adds the workspace once");
  check(link.ws === reading.id && link.ct === null && link.url === "https://library.example/loans" && !Home.enabled && c.activeId === reading.id,
    "Journal adds the workspace and its shortcut, and leaves new tabs alone");
  await HomeData.removeLink(link.id);
  await store.save(store._normalize({ version: 1, workspaces: SPACES }));
  c.onConfigReloaded();
  prefs.setStringPref("sine-workspaces.appearance", "porcelain");
  prefs.clearUserPref("sine-workspaces.home.layout");
  c.switchTo("ws-dev");
}

// ---- the New Tab page itself -----------------------------------------------------------

async function turnOn(t) {
  const { b, win, Home, check, sees, until, close, ready, api, doc, prefs, store } = t;
  const c = api.controller;
  Home.enabled = true;
  check(win.BROWSER_NEW_TAB_URL === HOME && Home.layout === "lakeside" && !prefs.prefHasUserValue("sine-workspaces.home.layout"),
    "Home follows the sidebar's suggestion without saving one");
  const fresh = async (label, open) => {
    const count = b.tabs.length;
    open();
    await until(() => b.tabs.length === count + 1 && b.selectedBrowser.currentURI.spec === HOME, label);
    await ready();
    const tab = b.selectedTab;
    check(b.tabs.length === count + 1 && win.gURLBar.focused && win.gURLBar.value === "" && store.getTabWorkspace(tab) === c.activeId,
      label + " opens one Home, in this workspace, with an empty focused address bar");
    return tab;
  };
  let tab = await fresh("Ctrl+T", () => win.document.getElementById("cmd_newNavigatorTab").doCommand());
  const principal = tab.linkedBrowser.contentPrincipal;
  check(principal.isContentPrincipal && !principal.isSystemPrincipal && doc(tab).defaultView.wrappedJSObject.Services === undefined &&
    doc(tab).defaultView.wrappedJSObject.ChromeUtils === undefined, "Home runs without the browser's privileges");
  tab.linkedBrowser.focus();
  check(find404(tab) === null, "Home has no missing pictures");
  close(tab);
  const plus = win.document.getElementById("tabs-newtab-button");
  close(await fresh("the New Tab button", () => plus.click()));
  close(await fresh("File, New Tab", () => win.document.getElementById("menu_newNavigatorTab").doCommand()));

  // A container tab keeps its container, and typing an address leaves normally.
  tab = b.addTrustedTab(HOME, { userContextId: 2 });
  c.select(tab);
  await ready();
  check(tab.userContextId === 2 && doc(tab).querySelector(".ct").textContent.includes("Work"), "Home in a container tab knows its container");
  const url = Services.env.get("SW_DUPLICATE_URL") + "/article";
  const count = b.tabs.length;
  win.gURLBar.focus();
  win.gURLBar.value = url;
  win.gURLBar.handleCommand();
  await until(() => tab.linkedBrowser.currentURI.spec === url && tab.linkedBrowser.isRemoteBrowser, "typed address");
  check(tab.isOpen && b.tabs.length === count && tab.userContextId === 2 && tab.linkedBrowser.canGoBack,
    "an address typed into Home opens in the same tab and container, with Home one step back");
  close(tab);

  // Rules still move a page to its workspace.
  await store.save(store._normalize({ version: 1, workspaces: SPACES.map(space => space.id === "ws-photo"
    ? { ...space, rules: [{ type: "glob", pattern: "http://127.0.0.1*/article*", containerId: 1 }] } : space) }));
  c.onConfigReloaded();
  const homes = () => b.tabs.filter(item => item.linkedBrowser.currentURI.spec === HOME).length;
  const before = homes();
  win.BrowserCommands.openTab();
  await ready();
  win.gURLBar.value = url;
  win.gURLBar.handleCommand();
  const routed = await until(() => b.tabs.find(item => store.getTabWorkspace(item) === "ws-photo" && item.linkedBrowser.currentURI.spec === url), "routed page");
  check(routed.userContextId === 1 && homes() === before,
    "a rule routes an address typed into Home and leaves no empty tab behind");
  close(routed);
  await quickAddresses(t, url);
  await store.save(store._normalize({ version: 1, workspaces: SPACES }));
  c.onConfigReloaded();
  c.switchTo("ws-dev");
}

// Ctrl+T and an address right away, while Firefox is still switching to the new
// tab. The same with Home off, and with the rule above, which only fits /article.
async function quickAddresses({ b, win, Home, check, until, wait, close, store, api }, ruled) {
  // A swap that has nothing to do with Home, with Home on and off.
  const other = b.addTrustedTab("about:blank", { inBackground: true }), theirs = { configurable: true, get: () => null };
  for (const on of [false, true]) {
    Home.enabled = on;
    const browser = other.linkedBrowser, swap = type => browser.dispatchEvent(new win.Event(type, { bubbles: true }));
    swap("WillChangeBrowserRemoteness");
    const touched = Object.hasOwn(browser, "currentURI");
    Object.defineProperty(browser, "currentURI", theirs);
    swap("DidChangeBrowserRemoteness");
    const kept = Object.getOwnPropertyDescriptor(browser, "currentURI")?.get === theirs.get;
    delete browser.currentURI;
    check(!touched && kept, `another tab's process change is left alone with Home ${on ? "on" : "off"}`);
  }
  close(other);
  const c = api.controller, plain = ruled.replace("/article", "/plain"), errors = [];
  const listener = { observe: message => {
    if (message instanceof Ci.nsIScriptError && !(message.flags & Ci.nsIScriptError.warningFlag) && /TabSwitcher|currentURI/.test(message.message)) errors.push(message.message);
  } };
  Services.console.registerListener(listener);
  try {
    for (const on of [true, false]) {
      Home.enabled = on;
      for (const [address, wsId, container] of [[plain, "ws-dev", 0], [ruled, "ws-photo", 1]]) {
        for (const delay of [0, 0, 1, 5, 20, 60]) {
          c.switchTo("ws-dev");
          await wait(30);
          const old = new Set(b.tabs), url = address + "?" + delay;
          win.document.getElementById("cmd_newNavigatorTab").doCommand();
          const typedIn = b.selectedTab;
          if (delay) await wait(delay);
          win.gURLBar.value = url;
          win.gURLBar.handleCommand();
          const label = `an address typed ${delay} ms after Ctrl+T, Home ${on ? "on" : "off"}, ${wsId}`;
          const tab = await until(() => b.tabs.find(item => !old.has(item) && item.linkedBrowser.currentURI?.spec === url && !item.hasAttribute("busy")), label);
          await until(() => b.selectedTab === tab && !b._switcher, label + " is in front");
          if (store.getTabWorkspace(tab) !== wsId || tab.userContextId !== container || b.tabs.length !== old.size + 1 || !tab.linkedBrowser.isRemoteBrowser ||
              (wsId === "ws-dev" && tab !== typedIn) || Object.hasOwn(tab.linkedBrowser, "currentURI")) throw new Error("Wrong result for " + label);
          close(tab);
        }
      }
      check(!errors.length, `quick addresses after Ctrl+T with Home ${on ? "on" : "off"} all load in front, follow the rules and cause no error ${errors[0] || ""}`);
    }
  } finally {
    Services.console.unregisterListener(listener);
    Home.enabled = true;
  }
}

const find404 = tab => [...tab.linkedBrowser.contentDocument.images].find(image => image.complete && !image.naturalWidth) || null;

async function shortcuts(t) {
  const { b, win, HomeData, check, sees, until, press, ready, text, all, find, type, button, doc, send, refused, wait, api, requests } = t;
  const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
  const mark = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.unfiledGuid, url: "https://trails.example/Lake?day=2#huts", title: "Trail reports" });
  const script = await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.unfiledGuid, url: "javascript:void(0)", title: "Trail bookmarklet" });
  win.BrowserCommands.openTab({});
  await ready();
  const tab = b.selectedTab;
  check(text(".docks").includes("Save a site you open every day") && !requests.length, "an empty Home says what to do and asks for no weather");
  await emptyPictures(t);
  press("Save a shortcut for Everywhere");
  await until(() => all("dialog .picks button").length, "bookmarks");
  type("dialog input[type=search]", "Trail");
  await sees(() => all("dialog .picks button > span:last-child").map(node => node.textContent).join() === "Trail reports", "bookmarks can be searched and only web pages are offered");
  find("dialog .picks button").click();
  const before = JSON.stringify(await PlacesUtils.bookmarks.fetch(mark.guid));
  press("Save shortcut");
  await until(() => text(".docks").includes("Trail reports"), "the saved bookmark");
  const link = () => HomeData.current.links[0];
  check(link().url === "https://trails.example/Lake?day=2#huts" && JSON.stringify(await PlacesUtils.bookmarks.fetch(mark.guid)) === before,
    "copying a bookmark keeps its exact address and leaves Firefox's bookmark alone");

  // Move with the menu, then undo.
  press("Where Trail reports shows");
  await until(() => find(".pop"), "the place menu");
  press("Development workspace");
  await until(() => link().ws === "ws-dev", "moved");
  await sees(() => find('[data-kind="ws"] .tile'), "the menu moves a shortcut to this workspace");
  press("Undo");
  await until(() => link().ws === null, "undone");
  await sees(() => find('[data-kind="all"] .tile'), "Undo puts it back");

  // Edit, refuse a bad address, remove, undo.
  press("Where Trail reports shows");
  press("Edit or remove…");
  type("dialog [name=title]", '<img src=x onerror="document.title=1">Trails');
  type("dialog [name=address]", "file:///etc/hosts");
  press("Done");
  await until(() => find("dialog .err"), "an error");
  check(link().title === "Trail reports", "a local file is refused as a shortcut");
  type("dialog [name=address]", "http://trails.example/Lake");
  press("Done");
  await until(() => link().url === "http://trails.example/Lake", "edited");
  await until(() => text(".docks").includes("onerror"), "the new name");
  check(!find(".docks img[src=x]") && doc().title === "New Tab", "a name with markup is shown as text");
  press("Where " + link().title + " shows");
  press("Edit or remove…");
  press("Remove");
  await until(() => !HomeData.current.links.length, "removed");
  press("Undo");
  await sees(() => HomeData.current.links.length === 1, "a removed shortcut comes back with Undo");
  await HomeData.removeLink(link().id);

  // The page can only ask for what it may have.
  check(await refused(tab, "saveLink", { address: "about:config", title: "x" }) && await refused(tab, "saveLink", { address: "https://x.example", ws: "nope" }) &&
    await refused(tab, "apply", { look: "native" }) && await refused(tab, "close", {}) && await refused(tab, "constructor", {}),
    "Home refuses browser addresses, unknown workspaces and Welcome's messages");
  const icons = await send(tab, "icons", { urls: ["https://never-shown.example/"] });
  check(!Object.keys(icons).length, "Home gives icons only for addresses it showed");
  check(await refused(tab, "openLink", { id: "https://mail.example/" }) && await refused(tab, "goTo", { id: "t9999" }), "Home opens only saved shortcuts and real tabs");

  await PlacesUtils.bookmarks.remove(mark.guid);
  await PlacesUtils.bookmarks.remove(script.guid);
  for (const [title, address, ws, ct] of LINKS) await HomeData.saveLink({ title, address, ws, ct });
  for (const id of ["oslo", "tehran", "new-york", "tokyo"]) await HomeData.addPlace(id);
  await HomeData.editPlace("local", { remove: true });
  await until(() => text(".cs").includes("Tehran"), "the cities");
  check(all(".city").length === 4 && !text(".cs").includes("Local time"), "cities are added and removed, Tehran included");
  t.close(tab);
}

async function layouts(t) {
  const { b, Home, HomeData, check, sees, until, press, ready, text, all, find, key, type, button, doc, wait, win, api, store } = t;
  const c = api.controller;
  c.switchTo("ws-dev");
  const tab = b.addTrustedTab(HOME, { userContextId: 2 });
  c.select(tab);
  await ready();
  const names = kind => all(`[data-kind="${kind}"] .go`).map(node => node.lastElementChild.textContent);
  check(names("all").join() === "Calendar,Notes,Late night jazz" && names("ct").join() === "Team chat,Mail" &&
    names("ws").join() === "Tabs API reference,Open issues,Startup time" && names("both").join() === "Staging,Build 1042",
    "Lakeside groups shortcuts by where they show, and Mail appears once in its narrowest place");
  check(!text().includes("Accounts") && !text().includes("Recipes"), "shortcuts of other workspaces and containers stay out");
  const city = all(".city").find(node => node.textContent.includes("Tehran"));
  city.click();
  await until(() => HomeData.current.main === "tehran" && text(".now b") === "Tehran", "main city");
  const slider = find("#ahead");
  const shown = text(".now time");
  slider.value = 180;
  slider.dispatchEvent(new (doc().defaultView.Event)("input", { bubbles: true }));
  check(text(".now time") !== shown && text(".ahead label") === "In 3 h", "the slider moves every clock without saving anything");
  press("Now");
  check(text(".now time") !== "" && text(".ahead label") === "Drag to compare times", "Now returns to the present");
  await HomeData.setChoices({ layout: "lakeside", tone: "light" });
  await until(() => !find(".stage.night") && doc().body.dataset.sineLook === "porcelain", "daylight");
  await HomeData.setChoices({ layout: "lakeside", tone: "dark" });
  await sees(() => find(".stage.night") && doc().body.dataset.sineLook === "porcelain-dark", "the lake can stay in daylight or at night");
  await HomeData.setChoices({ layout: "lakeside", tone: "auto" });

  Home.layout = "switchboard";
  await until(() => find(".switchboard .board"), "Switchboard");
  check(!find(".lakeside") && t.prefs.getStringPref("sine-workspaces.appearance") === "porcelain", "an open Home changes layout in place, whatever the sidebar's look");
  check(text(".res").startsWith("Saved") && all(".row").slice(0, 2).map(row => row.querySelector(".ti b").textContent).join() === "Staging,Build 1042",
    "Switchboard lists the most specific links first");
  check(all(".jack").length === 5 * 6 && all(".jack.lit").length === 4 && find(".cord path").getAttribute("d").length > 20, "the board has every place and ties the four that apply");
  tab.linkedBrowser.focus();
  key("/");
  check(doc().activeElement === find(".find input"), "slash goes to the search field");
  type(".find input", "restore");
  await until(() => text(".res").includes("Session restore, explained"), "an open tab");
  check(!text(".res").includes("Staging"), "typing narrows the list and finds open tabs");
  type(".find input", "accounts");
  await until(() => text(".res").includes("Saved for other places"), "other places");
  type(".find input", "zzz");
  await until(() => text(".res").includes("Nothing matches"), "nothing");
  check(button("Search the web in the address bar"), "a search without results points to the address bar");
  key("Escape");
  await until(() => text(".res").startsWith("Saved"), "cleared");
  const notes = all(".row").find(row => row.textContent.includes("Notes"));
  notes.querySelector(".ex").click();
  check(all(".plugs [role=radio]").length === 4, "a row offers the four places");
  key("2");
  const saved = title => HomeData.current.links.find(link => link.title === title);
  await until(() => saved("Notes").ws === "ws-dev", "moved by key");
  check(saved("Notes").ct === null, "a number key plugs a link into this workspace");
  press("Undo");
  await until(() => saved("Notes").ws === null, "undone");
  all(".jack").find(node => node.getAttribute("aria-label").startsWith("Banking container:")).click();
  await until(() => text(".res").includes("Accounts"), "another place");
  check(b.selectedTab === tab, "a jack lists what is saved there and opens nothing");
  press("Back to this tab’s list");

  await timeAway(t, tab);

  Home.layout = "journal";
  await until(() => find(".journal .spread .q"), "Journal");
  check(all(".q").map(node => node.dataset.kind).join() === "all,ct,ws,both" && all(".dial .face").length === 4, "Journal lays out four places and a face for each city");
  const ribbon = title => all(".rib .go").find(node => node.lastElementChild.textContent === title);
  ribbon("Calendar").focus();
  key("ArrowRight");
  await until(() => saved("Calendar").ct === 2, "arrow right");
  await until(() => doc().activeElement === ribbon("Calendar"), "focus follows");
  key("ArrowDown");
  await until(() => saved("Calendar").ws === "ws-dev", "arrow down");
  await sees(() => saved("Calendar").ct === 2 && find('.q[data-kind="both"]').contains(ribbon("Calendar")), "arrow keys carry a ribbon across the fold and keep focus");
  key("ArrowUp");
  await until(() => saved("Calendar").ws === null, "arrow up");
  await until(() => doc().activeElement === ribbon("Calendar"), "focus follows again");
  key("ArrowLeft");
  await until(() => saved("Calendar").ct === null, "arrow left");
  // Drag Notes into the workspace half.
  await wait(50);
  const from = ribbon("Notes").getBoundingClientRect(), to = find('.q[data-kind="ws"]').getBoundingClientRect();
  const page = doc().defaultView;
  const point = (type, x, y, target = page) => target.dispatchEvent(new page.PointerEvent(type,
    { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, pointerType: "mouse" }));
  point("pointerdown", from.x + 30, from.y + 10, ribbon("Notes"));
  point("pointermove", from.x + 60, from.y + 40);
  point("pointermove", to.x + 60, to.y + 60);
  check(find(".ghost") && find(".q.over")?.dataset.kind === "ws", "a dragged ribbon marks the place under it");
  point("pointerup", to.x + 60, to.y + 60);
  await until(() => saved("Notes").ws === "ws-dev", "dropped");
  check(!find(".ghost"), "dropping a ribbon moves the shortcut");
  press("Undo");
  await until(() => saved("Notes").ws === null, "undone");
  check(text(".plate b") && !b.tabs.some(item => item !== tab && item.selected), "Journal offers the last tab of the workspace");
  t.close(tab);
}

// Nothing about Home changes while its tab is in the background, except the time.
async function timeAway({ b, HomeData, Home, api, check, sees, until, text, all, find, type, press, doc, wait }, tab) {
  const c = api.controller, page = doc().defaultView, clock = page.wrappedJSObject.Date, now = Date.now;
  const other = c.openTabs([{ url: "about:license" }], { wsId: "ws-dev" })[0];
  const away = async hours => {
    c.select(other);
    await until(() => page.document.hidden && page.document.documentElement.hasAttribute("data-away"), "the page is hidden");
    const later = now() + hours * 36e5;
    clock.now = Cu.exportFunction(() => later, page);
    // Hold back Firefox's answer, so only the page's own repaint can pass.
    const ask = page.wrappedJSObject.foxfoldSend;
    page.wrappedJSObject.foxfoldSend = Cu.exportFunction(() => new page.Promise(() => {}), page);
    c.select(tab);
    await until(() => !page.document.hidden, "the page is back");
    page.wrappedJSObject.foxfoldSend = ask;
  };
  // Switchboard, with a search in progress and a dialog open.
  const bars = () => all(".bar24").map(node => node.innerHTML).join();
  const typed = "calendar";
  type(".find input", typed);
  find(".find input").focus();
  await until(() => all(".row").length === 1, "a search");
  let before = [text(".day"), bars()];
  await away(7);
  await sees(() => text(".day") !== before[0] && bars() !== before[1], "Switchboard shows the right times and daylight as soon as you come back");
  check(find(".find input").value === typed && all(".row").length === 1, "coming back keeps the search");
  press("Edit cities and weather");
  type("dialog input[type=search]", "Lis");
  await until(() => all("dialog .picks button").length, "matching cities");
  before = text("dialog .cl");
  await away(9);
  await sees(() => text("dialog .cl") !== before, "an open dialog follows the time too");
  check(find("dialog[open] input[type=search]").value === "Lis" && all("dialog .picks button").length, "coming back leaves an open dialog and its text alone");
  find("dialog").close();
  type(".find input", "");
  for (const [layout, parts] of [["lakeside", [".now time", ".now p", ".cs"]], ["journal", ["h1", ".dials"]]]) {
    Home.layout = layout;
    await until(() => find("." + layout), layout);
    clock.now = Cu.exportFunction(() => now(), page);
    await away(0);
    const seen = () => [...parts.map(part => text(part)), ...all(".face").map(node => node.innerHTML)];
    before = seen();
    const night = !!find(".stage.night");
    await away(12.2 + 24);
    await sees(() => seen().every((part, i) => part !== before[i]) && (layout !== "lakeside" || !!find(".stage.night") !== night),
      layout + " shows the right time, date and daylight as soon as you come back");
  }
  clock.now = Cu.exportFunction(() => now(), page);
  Home.layout = "switchboard";
  await until(() => find(".switchboard"), "Switchboard again");
  c.select(tab);
  b.removeTab(other, { animate: false, skipSessionStore: true });
}

// ---- which tab a page belongs to -----------------------------------------------------------

async function context(t) {
  const { b, win, Home, HomeData, check, sees, until, ready, text, all, find, press, api, store, close, doc, send } = t;
  const c = api.controller;
  Home.layout = "lakeside";
  c.switchTo("ws-dev");
  const tab = b.addTrustedTab(HOME, { userContextId: 2 });
  c.select(tab);
  await ready();
  const state = () => send(tab, "state");
  check((await state()).ws.id === "ws-dev" && (await state()).ct === 2, "a page uses its own tab's workspace and container");
  const other = c.openTabs([{ url: "about:license" }], { wsId: "ws-personal" })[0];
  c.select(other);
  await until(() => c.activeId === "ws-personal", "another workspace");
  check((await state()).ws.id === "ws-dev", "a page in the background keeps its own workspace");
  store.setTabWorkspace(tab, "ws-photo");
  check((await state()).ws.id === "ws-photo", "a page moved to another workspace follows its tab");
  store.setTabWorkspace(tab, "ws-dev");
  c.select(tab);
  await until(() => find(".go"), "shortcuts");

  // Opening a shortcut: same tab, same container, no privileges.
  const base = Services.env.get("SW_DUPLICATE_URL");
  const { link } = await HomeData.saveLink({ title: "Local article", address: base + "/article" });
  await until(() => text(".docks").includes("Local article"), "the shortcut");
  const go = () => all(".go").find(node => node.lastElementChild.textContent === "Local article");
  let count = b.tabs.length;
  go().dispatchEvent(new (doc(tab).defaultView.MouseEvent)("click", { bubbles: true, cancelable: true, ctrlKey: true }));
  const background = await until(() => b.tabs.length === count + 1 && b.tabs.find(item => item !== tab && item.linkedBrowser.currentURI.spec === base + "/article"), "a background tab");
  check(tab.selected && background.userContextId === 2 && store.getTabWorkspace(background) === "ws-dev", "Ctrl+click opens a shortcut in the background, in this container");
  close(background);
  count = b.tabs.length;
  go().click();
  await until(() => tab.linkedBrowser.currentURI.spec === base + "/article" && !tab.linkedBrowser.webProgress.isLoadingDocument, "the shortcut opened");
  check(b.tabs.length === count && tab.userContextId === 2 && tab.linkedBrowser.isRemoteBrowser, "a shortcut opens in this tab and keeps its container");

  // Deleted workspaces never turn into "everywhere".
  await store.save(store._normalize({ version: 1, workspaces: SPACES.filter(({ id }) => id !== "ws-photo") }));
  c.onConfigReloaded();
  win.BrowserCommands.openTab();
  await ready();
  check(!text(".docks").includes("Contact sheet 14"), "a shortcut of a deleted workspace is not shown everywhere");
  press("New Tab settings");
  check(text("dialog").includes("Shortcuts without a place") && text("dialog").includes("Contact sheet 14"), "it waits in New Tab settings instead");
  find("dialog").close();
  close(b.selectedTab);
  close(tab);
  close(other);
  await HomeData.removeLink(link.id);
  await store.save(store._normalize({ version: 1, workspaces: SPACES }));
  c.onConfigReloaded();

  // Two windows, one set of data.
  const second = win.OpenBrowserWindow();
  await until(() => second.gBrowserInit?.delayedStartupFinished, "a second window");
  await t.enter(second);
  const page = Home.open(second);
  await until(() => page.linkedBrowser.contentDocument?.body?.dataset.ready, "Home in the second window");
  const added = await HomeData.saveLink({ title: "Shared at once", address: "https://shared.example" });
  await sees(() => page.linkedBrowser.contentDocument.body.textContent.includes("Shared at once"), "a change in one window shows in the other");
  await HomeData.removeLink(added.link.id);
  second.close();
  await until(() => !Home.windows.has(second), "the window is forgotten");
  for (const item of [...b.tabs]) if (item.linkedBrowser.currentURI.spec === HOME && !item.selected) close(item);
  const left = b.selectedBrowser.currentURI.spec === HOME ? 1 : 0;
  await sees(() => Home.pages.size === left, "closing pages leaves nothing of them running");
}

async function sleeping(t) {
  const { b, win, Home, check, sees, until, ready, text, find, press, api, store, wait, close } = t;
  const c = api.controller, asleep = tab => tab.hasAttribute("pending");
  const kept = b.tabs.filter(tab => store.getTabWorkspace(tab) === "ws-trip" && asleep(tab));
  check(kept.length === 1, "the fixture tab is asleep");
  c.switchTo("ws-personal");
  c.switchTo("ws-trip");
  check(c.activeId === "ws-trip" && kept.every(asleep), "visiting a sleeping workspace with Home on wakes nothing");
  const count = b.tabs.length;
  win.BrowserCommands.openTab();
  await ready();
  const home = b.selectedTab;
  check(b.tabs.length === count + 1 && store.getTabWorkspace(home) === "ws-trip", "a new tab opens in the viewed workspace");
  c.switchTo("ws-personal");
  c.switchTo("ws-trip");
  check(b.selectedTab === home && b.tabs.length === count + 1, "coming back reuses the open Home");

  // A parked branch, drawn and found without waking it.
  const base = Services.env.get("SW_DUPLICATE_URL");
  const [root] = c.openTabs([{ url: base + "/session/parent" }], { wsId: "ws-trip" });
  c.select(root);
  await until(() => root.linkedBrowser.currentURI.spec.endsWith("/session/parent") && !root.linkedBrowser.webProgress.isLoadingDocument, "the branch's first tab");
  const child = b.addTrustedTab(base + "/session/child", { relatedToCurrent: true, inBackground: true, skipAnimation: true });
  await until(() => child.linkedBrowser.currentURI.spec.endsWith("/session/child") && !child.linkedBrowser.webProgress.isLoadingDocument, "the nested tab");
  const { TabStateFlusher } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/TabStateFlusher.sys.mjs");
  await TabStateFlusher.flush(root.linkedBrowser);
  await TabStateFlusher.flush(child.linkedBrowser);
  store.setNickname(root, "Pine forest loop");
  c.select(home);
  c.tree.unload(root, true);
  Home.layout = "switchboard";
  await until(() => text(".res").includes("Parked branches"), "parked branches");
  check(text(".res").includes("Pine forest loop") && text(".res").includes("2 tabs, 2 asleep") && asleep(root) && asleep(child), "Switchboard lists a parked branch without waking it");
  Home.layout = "journal";
  await until(() => find(".plate"), "Journal");
  await wait(200);
  check(asleep(root) && asleep(child) && kept.every(asleep), "Journal draws the last tab without waking it");
  Home.layout = "switchboard";
  await until(() => [...find(".res").querySelectorAll(".ti")].some(node => node.textContent.includes("Pine forest loop")), "the row");
  [...find(".res").querySelectorAll(".ti")].find(node => node.textContent.includes("Pine forest loop")).click();
  await until(() => !c.tree.folded(root), "unfolded");
  check(asleep(root) && asleep(child), "choosing a parked branch unfolds it and its tabs stay asleep");
  close(child);
  close(root);
  if (home.isOpen) close(home);
}

// ---- weather, with stubbed answers ----------------------------------------------------------

async function weather(t) {
  const { b, win, Home, HomeData, Weather, check, sees, until, ready, text, all, find, press, requests, close, wait } = t;
  const real = { now: Weather.now, offline: Weather.offline, request: Weather.request };
  let at = Date.now(), answer = null;
  Weather.now = () => at;
  Weather.request = async (url, options) => {
    requests.push(url);
    check(options.credentials === "omit" && options.referrerPolicy === "no-referrer", "a weather request carries no cookies or referrer");
    if (answer === "slow") return { ok: false, status: 429 };
    if (!answer) throw new Error("offline");
    const count = new URL(url).searchParams.get("latitude").split(",").length;
    const rows = Array.from({ length: count }, (_, i) => ({ current: { temperature_2m: -2.4 + i * 20, weather_code: [73, 0][i] } }));
    return { ok: true, status: 200, json: async () => count === 1 ? rows[0] : rows };
  };
  check(!requests.length, "nothing asked for weather so far, with four cities on screen");
  Home.layout = "lakeside";
  win.BrowserCommands.openTab();
  await ready();
  press("Edit cities and weather");
  const box = name => all("dialog input[type=checkbox]").find(node => node.getAttribute("aria-label") === "Weather for " + name);
  check(!box("Oslo").checked && text("dialog").includes("Open-Meteo"), "weather is off for each city and says who would be asked");
  answer = "ok";
  box("Oslo").click();
  await until(() => text(".cs").includes("28°F snow"), "Oslo’s weather, in Fahrenheit for this en-US Firefox");
  check(requests.length === 1 && requests[0].includes("latitude=59.91&longitude=10.75"), "ticking Weather asks once, for that city's own coordinates");
  check(find(".foot a").textContent === "Weather data by Open-Meteo.com", "the provider's credit stands beside the readings");
  find("dialog").close();
  close(b.selectedTab);
  win.BrowserCommands.openTab();
  await ready();
  check(text(".cs").includes("snow") && requests.length === 1, "another tab uses the same reading");
  // In the background it must not ask, even when it is due and asked for its state.
  const home = b.selectedTab, blank = b.addTrustedTab("about:blank"), hidden = home.linkedBrowser.contentWindow;
  b.selectedTab = blank;
  await until(() => hidden.document.hidden && !home.linkedBrowser.browsingContext.isActive, "a hidden Home");
  await wait(200);
  at += 40 * 6e4;
  await hidden.wrappedJSObject.foxfoldSend("state", "{}");
  Home.changed();
  const background = b.addTrustedTab(HOME);
  await until(() => background.linkedBrowser.contentDocument?.body?.dataset.ready, "a Home opened in the background");
  await wait(300);
  check(requests.length === 1, "a Home nobody sees never asks for weather");
  close(background);
  b.selectedTab = home;
  await sees(() => requests.length === 2, "coming back to Home asks for weather that is due");
  close(blank);
  requests.length = 1;
  answer = null;
  at += 50 * 6e4;
  await Weather.refresh(HomeData.current.places);
  Home.changed();
  await until(() => text(".cs").includes("earlier"), "a stale reading");
  check(requests.length === 2, "after a failure the last reading stays, marked as earlier");
  await Weather.refresh(HomeData.current.places);
  check(requests.length === 2, "a failure isn't retried at once");
  at += 4 * 36e5;
  await Weather.refresh(HomeData.current.places);
  Home.changed();
  await until(() => text(".cs").includes("Weather unavailable"), "no usable reading");
  Weather.offline = () => true;
  const asked = requests.length;
  await Weather.refresh(HomeData.current.places);
  Home.changed();
  await until(() => text(".cs").includes("Offline"), "offline");
  check(requests.length === asked && all(".city").length === 4, "offline asks nothing and the clocks go on");
  Weather.offline = real.offline;
  at += 3 * 36e5;
  answer = "slow";
  await Weather.refresh(HomeData.current.places);
  const limited = requests.length;
  at += 60 * 6e4;
  await Weather.refresh(HomeData.current.places);
  check(requests.length === limited, "after a rate limit Foxfold waits two hours");
  await HomeData.editPlace("oslo", { weather: false });
  at += 9 * 36e5;
  await Weather.refresh(HomeData.current.places);
  check(requests.length === limited && !Weather.readings.oslo, "unticking Weather stops requests and forgets the reading");
  close(b.selectedTab);
  Object.assign(Weather, real);
}

// ---- private windows, other owners and failures ------------------------------------------------

async function privateWindow({ win, Home, check, sees, until, wait }) {
  const secret = win.OpenBrowserWindow({ private: true });
  await until(() => secret.gBrowserInit?.delayedStartupFinished, "a private window");
  check(secret.BROWSER_NEW_TAB_URL === "about:privatebrowsing" && win.BROWSER_NEW_TAB_URL === HOME && Home.open(secret) === null,
    "private windows keep Firefox's private page while Home is on");
  check(!Services.prefs.prefHasUserValue("browser.newtab.extensionControlled"), "the private guard is never saved");
  for (const url of [HOME, WELCOME]) {
    const tab = secret.gBrowser.addTrustedTab(url);
    secret.gBrowser.selectedTab = tab;
    const page = () => tab.linkedBrowser.contentDocument;
    await until(() => page()?.querySelector("h1"), "a direct load");
    const answer = JSON.parse(await tab.linkedBrowser.contentWindow.wrappedJSObject.foxfoldSend("state", "{}"));
    const saved = JSON.parse(await tab.linkedBrowser.contentWindow.wrappedJSObject.foxfoldSend("bookmarks", "{}"));
    check(page().querySelector("h1").textContent === "Not in private windows" && JSON.stringify(answer) === '{"private":true}' &&
      JSON.stringify(saved) === '{"private":true}' && !page().body.textContent.includes("Calendar"), url + " typed into a private window gets no data");
  }
  secret.close();
  await wait(200);
}

async function conflict({ win, Home, AboutNewTab, check, sees, until, wait, prefs }) {
  // A real extension with a New Tab page, loaded for this run only.
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const folder = PathUtils.join(PathUtils.tempDir, "foxfold-newtab-" + Services.uuid.generateUUID().toString().slice(1, 9));
  await IOUtils.makeDirectory(folder);
  await IOUtils.writeJSON(PathUtils.join(folder, "manifest.json"), { manifest_version: 2, name: "Synthetic New Tab", version: "1",
    browser_specific_settings: { gecko: { id: "newtab@example.invalid" } }, chrome_url_overrides: { newtab: "tab.html" } });
  await IOUtils.writeUTF8(PathUtils.join(folder, "tab.html"), "<title>Synthetic</title>");
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(folder);
  // The private guard's default is ours only while new tabs open Home.
  const GUARD = "browser.newtab.extensionControlled", defaults = prefs.getDefaultBranch("");
  const guard = () => { try { return defaults.getBoolPref(GUARD); } catch { return null; } };
  check(guard() === true, "the private guard is on while Home is");
  Home.enabled = false;
  check(guard() === null, "turning Home off leaves no trace of the private guard");
  Home.reconcile();
  Home.layout = Home.layout;
  check(guard() === null, "a Home that is off never sets the private guard");
  defaults.setBoolPref(GUARD, false);
  Home.enabled = true;
  check(guard() === true, "Home sets the guard over an earlier default");
  Home.enabled = false;
  check(guard() === false, "and puts that default back");
  defaults.deleteBranch(GUARD);
  let addon = await AddonManager.installTemporaryAddon(file);
  try {
    await until(() => AboutNewTab.newTabURL.startsWith("moz-extension:"), "the extension's New Tab");
    const theirs = AboutNewTab.newTabURL;
    Home.enabled = true;
    await wait(100);
    check(AboutNewTab.newTabURL === theirs && !Home.active && Home.otherOwner === "Synthetic New Tab", "Home never takes New Tab from an extension and names it");
    check(guard() === null, "a waiting Home leaves the guard to the extension");
    const secret = win.OpenBrowserWindow({ private: true });
    await until(() => secret.gBrowserInit?.delayedStartupFinished, "a private window");
    check(secret.BROWSER_NEW_TAB_URL !== HOME, "private windows stay without Home while an extension has New Tab");
    secret.close();
    Home.enabled = false;
    check(AboutNewTab.newTabURL === theirs, "turning a waiting Home off leaves the extension alone");
    Home.enabled = true;
    await addon.uninstall();
    addon = null;
    await until(() => Home.active, "Home after the extension");
    check(win.BROWSER_NEW_TAB_URL === HOME, "Home takes over once the extension is gone");
    // The other order: the extension arrives while Home is on.
    addon = await AddonManager.installTemporaryAddon(file);
    await until(() => AboutNewTab.newTabURL.startsWith("moz-extension:"), "the later extension");
    await wait(100);
    check(!Home.active && Home.otherOwner === "Synthetic New Tab", "an extension installed later wins");
    check(guard() === null, "losing New Tab to an extension also ends the guard");
    Home.enabled = false;
    await addon.uninstall();
    addon = null;
    await until(() => win.BROWSER_NEW_TAB_URL === "about:newtab", "Firefox's New Tab");
    check(!AboutNewTab.newTabURLOverridden, "removing it with Home off returns to Firefox's own New Tab");
  } finally {
    await addon?.uninstall();
    await IOUtils.remove(folder, { recursive: true });
  }
  Home.enabled = true;
}

async function settings({ win, b, Home, check, sees, until, close, prefs, ready, text, shot, find }) {
  win.openPreferences("paneWorkspaces");
  const tab = b.selectedTab;
  const field = selector => tab.linkedBrowser.contentDocument?.querySelector("#sine-ws-settings " + selector);
  await until(() => field("#sw-home"), "Settings");
  check(field("#sw-home").checked && field('[name="sw-home-layout"][value="' + Home.layout + '"]').checked, "Settings shows whether Home is on and its layout");
  field("#sw-home").click();
  check(!Home.enabled && !Home.active, "Settings turns Home off");
  field("#sw-home").click();
  field('[name="sw-home-layout"][value="journal"]').click();
  check(Home.active && Home.layout === "journal" && prefs.getStringPref("sine-workspaces.appearance") === "porcelain", "Settings turns it on and picks a layout, apart from the sidebar's look");
  prefs.clearUserPref("sine-workspaces.home.layout");
  await until(() => field('[value="lakeside"]').checked, "the suggestion");
  field('[name="sw-look"][value="graphite"]').click();
  check(field('[value="switchboard"]').checked && !prefs.prefHasUserValue("sine-workspaces.home.layout"), "without a pick the suggestion follows the sidebar's look, unsaved");
  field('[name="sw-look"][value="porcelain"]').click();
  field(".sw-home").scrollIntoView({ block: "center" });
  await shot("settings");
  field("#sw-home-places").click();
  await ready();
  await sees(() => text("dialog h2") === "Clocks and weather", "Settings opens the clocks");
  close(b.selectedTab);
  b.selectedTab = tab;
  field("#sw-welcome").click();
  await ready(WELCOME);
  await sees(() => find("h1"), "Settings shows Welcome again");
  close(b.selectedTab);
  b.selectedTab = tab;
  field("#sw-home-choices").click();
  await ready();
  const settingsRow = await until(() => find("dialog"), "New Tab settings");
  [...settingsRow.querySelectorAll("button")].find(node => node.textContent === "Open settings").click();
  await sees(() => b.selectedTab === tab, "Home links back to Settings");
  for (const item of [...b.tabs]) if (item.linkedBrowser.currentURI.spec.startsWith(HOME) || item === tab) close(item);
}

async function failures({ HomeData, check }) {
  // Undo after somebody changed the same shortcut elsewhere, or filled the list.
  const count = HomeData.current.links.length, now = id => HomeData.current.links.find(link => link.id === id);
  const refuses = async (undo, reason) => {
    const before = JSON.stringify(HomeData.current.links);
    const message = await undo().then(() => "", error => error.message);
    return message.includes(reason) && JSON.stringify(HomeData.current.links) === before;
  };
  const added = (await HomeData.saveLink({ address: "https://undo.example/", title: "Undo" })).link;
  const edit = await HomeData.saveLink({ ...added, address: added.url, title: "First window" });
  await HomeData.saveLink({ ...added, address: added.url, title: "Second window" });
  check(await refuses(() => HomeData.restoreLink(edit.before, { expect: edit.link }), "changed in the meantime") &&
    await refuses(() => HomeData.removeLink(added.id, added), "changed in the meantime") && now(added.id).title === "Second window",
    "a late Undo never overwrites or removes a newer change");
  const removed = await HomeData.removeLink(added.id);
  check(await refuses(() => HomeData.restoreLink(edit.before, { expect: edit.link }), "removed in the meantime"), "Undo of an edit doesn't bring back a removed shortcut");
  const twin = (await HomeData.saveLink({ address: added.url, title: "Twin" })).link;
  check(await refuses(() => HomeData.restoreLink(removed.link, removed), "already saved"), "Undo makes no duplicate");
  await HomeData.removeLink(twin.id);
  const { MAX_LINKS } = load("home-model");
  await HomeData.change(data => {
    for (let i = data.links.length; i < MAX_LINKS; i++) data.links.push({ id: "fill-" + i, title: "Fill", url: "https://fill.example/" + i, ws: null, ct: null });
  });
  check(HomeData.current.links.length === MAX_LINKS && await refuses(() => HomeData.restoreLink(removed.link, removed), "no room"),
    "Undo into a full list is refused and loses no other shortcut");
  await HomeData.change(data => { data.links = data.links.filter(({ id }) => !id.startsWith("fill-")); });
  await HomeData.restoreLink(removed.link, removed);
  check(now(added.id).title === "Second window" && HomeData.current.links.length === count + 1, "Undo works again once there is room");
  await HomeData.removeLink(added.id);

  // A damaged file is kept, and a newer one is never rewritten.
  const { file } = HomeData, good = await IOUtils.readUTF8(file);
  const again = async content => {
    await IOUtils.writeUTF8(file, content);
    Object.assign(HomeData, { loading: null, queue: null, readOnly: false });
    return HomeData.load();
  };
  check((await again("{ broken")).links.length === 0, "a damaged file starts Home empty");
  const kept = (await IOUtils.getChildren(PathUtils.parent(file))).filter(path => path.includes("home-unreadable-"));
  check(kept.length === 1 && await IOUtils.readUTF8(kept[0]) === "{ broken", "the damaged file is kept beside it");
  await IOUtils.remove(kept[0]);
  const newer = JSON.stringify({ ...JSON.parse(good), version: 99, extra: true });
  check((await again(newer)).links.length === LINKS.length, "a file from a newer Foxfold still shows its shortcuts");
  const refused = await HomeData.saveLink({ address: "https://x.example" }).then(() => false, () => true);
  check(refused && await IOUtils.readUTF8(file) === newer, "a file from a newer Foxfold is never rewritten");
  await again(good);
}

async function emptyPictures({ Home, prefs, shot, shots, wait }) {
  if (!shots) return;
  const look = prefs.getStringPref("sine-workspaces.appearance", ""), { chosenLayout } = Home;
  for (const [layout, sidebar] of [["switchboard", "graphite"], ["journal", "copper"], ["lakeside", "porcelain"]]) {
    Home.layout = layout;
    prefs.setStringPref("sine-workspaces.appearance", sidebar);
    await shot(layout + "-empty");
  }
  if (look) prefs.setStringPref("sine-workspaces.appearance", look);
  else prefs.clearUserPref("sine-workspaces.appearance");
  if (chosenLayout) Home.layout = chosenLayout;
  else prefs.clearUserPref("sine-workspaces.home.layout");
  await wait(300);
}

// Four cities, 3/3/2/2 shortcuts and the weather credit, beside the full sidebar:
// the boat and the fox stay in sight and nothing is cut off, at any size.
async function lakeFits({ Home, HomeData, prefs, check, sees, until, find, all, doc, size, shot, shots, text }) {
  Home.layout = "lakeside";
  await until(() => find(".lakeside .foot a"), "Lakeside with its credit");
  const box = node => node.getBoundingClientRect();
  const rows = () => new Set(all(".dock").map(node => Math.round(box(node).top))).size;
  const fits = label => {
    const shore = box(find(".shore")), page = doc().documentElement, time = box(find(".now p:last-child"));
    for (const part of [".boat", ".fox"]) {
      const { left, right, top, bottom, width } = box(find(part));
      check(width > 45 && left >= 0 && right <= page.clientWidth && top > time.top && bottom <= shore.top, `${label}: ${part} is whole and above the controls`);
    }
    const cut = all(".city b > span, .dock h2 span, .tile .go > span:last-child, .foot a, .ahead label")
      .filter(node => node.scrollWidth > node.clientWidth + 1 && node.clientWidth || box(node).right > page.clientWidth);
    const bar = box(find(".cities"));
    check([...find(".cities").querySelectorAll("button, input, label")].filter(node => box(node).width).every(node => box(node).right <= bar.right && box(node).left >= bar.left),
      `${label}: every city control stays inside its bar`);
    check(!cut.length && page.scrollWidth <= page.clientWidth, `${label}: no text or control is cut off ${cut.map(node => node.textContent)}`);
    check(all(".dock").every(node => node.querySelector(".addh, .addt")) && all(".tile").length === 10, `${label}: every group keeps its links and its add button`);
  };
  for (const [width, height, name, count] of [[1440, 940, "normal", 1], [1280, 800, "1280 x 800", 1], [1280, 640, "short", 1], [830, 1000, "narrow", 4]]) {
    await size(width, height);
    await sees(() => rows() === count, `Lakeside ${name}: the four groups take ${count === 1 ? "one row" : "a row each"}`);
    fits("Lakeside " + name);
    // The sun and moon cross the page during the day. Look at every hour.
    const slider = find("#ahead"), page = doc().documentElement, wide = [];
    for (const minutes of [...Array.from({ length: 25 }, (_, i) => i * 60 - 720), 0]) {
      slider.value = minutes;
      slider.dispatchEvent(new (doc().defaultView.Event)("input", { bubbles: true }));
      await new Promise(resolve => doc().defaultView.requestAnimationFrame(resolve));
      if (page.scrollWidth > page.clientWidth) wide.push(minutes);
    }
    check(!wide.length, `Lakeside ${name}: nothing sticks out sideways at any hour ${wide}`);
    if (width === 1280) await shot("lakeside-" + (height === 800 ? "1280x800" : "short"), width, height);
  }
  // Many more shortcuts wrap below the drawing, not over it.
  const extra = [];
  for (let i = 0; i < 9; i++) extra.push((await HomeData.saveLink({ address: `https://more.example/${i}`, title: "More " + (i + 1), ws: i % 2 ? "ws-dev" : null })).link.id);
  await size(1280, 800);
  await until(() => all(".tile").length === 19, "more shortcuts");
  await until(() => box(find(".fox")).bottom <= box(find(".shore")).top && box(find(".boat")).bottom <= box(find(".shore")).top, "the drawing moved");
  check(all(".tile").every(node => box(node).right <= box(node.closest(".dock")).right + 1), "with 19 shortcuts the boat and fox still stand clear and every shortcut stays in its group");
  await shot("lakeside-many-links", 1280, 800);
  for (const id of extra) await HomeData.removeLink(id);

  // Motion: on for the eye, off for reduced motion and hidden tabs.
  const moving = () => doc().getAnimations().filter(item => item.playState === "running" && item.effect.getTiming().iterations === Infinity).length;
  const REDUCED = "ui.prefersReducedMotion", setting = prefs.getIntPref(REDUCED, -1);
  prefs.setIntPref(REDUCED, 0);
  await sees(() => moving() >= 3, "the boat, the light on the water and the clouds move");
  prefs.setIntPref(REDUCED, 1);
  await sees(() => moving() === 0, "with reduced motion nothing in the scene moves");
  prefs.setIntPref(REDUCED, 0);
  await until(() => moving() >= 3, "motion again");
  doc().documentElement.toggleAttribute("data-away", true);
  check(moving() === 0, "in a hidden tab the scene rests");
  doc().documentElement.toggleAttribute("data-away", false);
  if (setting < 0) prefs.clearUserPref(REDUCED);
  else prefs.setIntPref(REDUCED, setting);
  await size(1440, 940);
}

async function pictures(t) {
  const { b, win, Home, HomeData, Weather, prefs, api, ready, shot, until, find, close, text, wait, store } = t;
  const c = api.controller, model = load("home-model");
  Weather.request = async url => {
    const count = new URL(url).searchParams.get("latitude").split(",").length;
    const rows = Array.from({ length: count }, (_, i) => ({ current: { temperature_2m: [-2, 9, 3][i], weather_code: [73, 0, 3][i] } }));
    return { ok: true, json: async () => count === 1 ? rows[0] : rows };
  };
  Object.assign(Weather, { failures: 0, retryAt: 0 });
  for (const id of ["oslo", "tokyo", "new-york"]) await HomeData.editPlace(id, { weather: true });
  c.switchTo("ws-dev");
  const [branch] = c.openTabs([{ url: "about:license" }], { wsId: "ws-dev" });
  store.setNickname(branch, "Drag branches between folders");
  const tab = b.addTrustedTab(HOME, { userContextId: 2 });
  c.select(tab);
  await ready();
  await until(() => text(".cs").includes("snow"), "readings");
  await lakeFits(t);
  for (const [layout, look] of [["lakeside", "porcelain"], ["switchboard", "graphite"], ["journal", "copper"]]) {
    Home.layout = layout;
    prefs.setStringPref("sine-workspaces.appearance", look);
    if (layout === "lakeside") {
      // One city where the sun is up right now and one where it is dark.
      const cities = HomeData.current.places.map(({ id }) => model.resolvePlace(id));
      for (const [name, light] of [["lakeside-new-tab", true], ["lakeside-night", false]]) {
        const city = cities.find(place => model.isDay(place, Date.now()) === light);
        if (!city) continue;
        await HomeData.editPlace(city.id, { main: true });
        await wait(500);
        await shot(name);
      }
      await HomeData.editPlace("tehran", { main: true });
    } else await shot(layout + "-new-tab");
  }
  await HomeData.setChoices({ layout: "switchboard", tone: "light" });
  Home.layout = "switchboard";
  await shot("switchboard-light");
  await HomeData.setChoices({ layout: "journal", tone: "dark" });
  Home.layout = "journal";
  await shot("journal-dark-paper");
  await HomeData.setChoices({ layout: "journal", tone: "auto" });
  await HomeData.setChoices({ layout: "switchboard", tone: "auto" });
  for (const layout of ["lakeside", "switchboard", "journal"]) {
    Home.layout = layout;
    prefs.setStringPref("sine-workspaces.appearance", { lakeside: "porcelain", switchboard: "graphite", journal: "copper" }[layout]);
    await shot(layout + "-narrow", 830, 1000);
  }
  Home.open(win, WELCOME);
  await ready(WELCOME);
  await shot("journal-welcome-narrow", 830, 1000);
  close(b.selectedTab);
  Home.layout = "lakeside";
  c.select(tab);
  await wait(300);
  t.press("Save a shortcut for Everywhere");
  await shot("save-shortcut");
  find("dialog").close();
  t.press("Edit cities and weather");
  await shot("cities");
  find("dialog").close();
  for (const id of ["oslo", "tokyo", "new-york"]) await HomeData.editPlace(id, { weather: false });
  prefs.setStringPref("sine-workspaces.appearance", "porcelain");
  close(tab);
  close(branch);
}

// ---- restart ------------------------------------------------------------------------------------

async function leaveForRestart({ b, win, Home, HomeData, prefs, ready, api, wait, close }) {
  Home.enabled = true;
  Home.layout = "switchboard";
  await HomeData.setChoices({ unit: "f", layout: "journal", tone: "dark" });
  api.controller.switchTo("ws-dev");
  const base = Services.env.get("SW_DUPLICATE_URL");
  const [page] = api.controller.openTabs([{ url: base + "/article" }], { wsId: "ws-dev" });
  api.controller.select(page);
  win.BrowserCommands.openTab();
  await ready();
  for (const tab of [...b.tabs]) if (tab !== page && tab !== b.selectedTab) close(tab);
  prefs.setIntPref("browser.startup.page", 3);
  await wait(300);
}

async function restarted(t) {
  const { b, win, Home, HomeData, prefs, check, sees, until, ready, text, requests, enter, wait, close, find } = t;
  prefs.setIntPref("browser.startup.page", 0);
  const restored = b.tabs.length, home = b.selectedTab;
  check(home.linkedBrowser.currentURI.spec === HOME, "Firefox restores a Home tab like any other");
  await enter(win);
  check(Home.active && Home.layout === "switchboard" && win.BROWSER_NEW_TAB_URL === HOME, "Home and its layout survive a restart");
  await ready(HOME, home);
  await sees(() => find(".switchboard", home), "a restored Home tab works, also when it loaded before Foxfold");
  await wait(400);
  check(![...b.tabs].some(tab => tab.linkedBrowser.currentURI.spec === WELCOME) && b.tabs.length === restored,
    "a restart shows no Welcome and opens no extra tab");
  win.BrowserCommands.openTab();
  await ready();
  const data = HomeData.current;
  check(data.links.length === LINKS.length && data.places.length === 4 && data.main === "tehran" && data.unit === "f" && data.tone.journal === "dark",
    "shortcuts, cities, the main city, the unit and the paper survive a restart");
  const docs = data.links.find(link => link.title === "Tabs API reference");
  check(docs.url === "https://docs.example/Tabs?v=2#open" && docs.ws === "ws-dev", "an address keeps its case, query and fragment");
  Home.layout = "lakeside";
  await until(() => find(".lakeside") && text(".now b") === "Tehran", "Lakeside after a restart");
  check(!requests.length, "a restart asks for no weather");
  Home.enabled = false;
  check(win.BROWSER_NEW_TAB_URL === "about:newtab", "Home can be turned off after a restart");
  close(b.selectedTab);
}
