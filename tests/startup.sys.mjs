// Native Firefox checks for the look a profile starts with. run-firefox.py
// starts Firefox once per saved value, so each check reads the preference the
// previous process wrote to disk, the way an update or a restart does.
const PREF = "sine-workspaces.appearance";

export async function runStartup(win, strip, saved, next) {
  const { Appearance } = ChromeUtils.importESModule("chrome://sine-workspaces/content/src/store.sys.mjs");
  const { gBrowser: b, document: doc } = win;
  const check = (condition, label) => {
    if (!condition) throw new Error(label);
    dump("SW PASS " + label + "\n");
  };
  const until = async test => {
    for (let i = 0; i < 250 && !test(); i++) await new Promise(resolve => win.setTimeout(resolve, 20));
    return test();
  };
  const menuItem = id => doc.querySelector('#sine-ws-appearance [name="sine-ws-look"][value="' + id + '"]');
  const look = saved || "porcelain";
  const shown = doc.documentElement.dataset.sineLook || "native";
  const name = saved ? "saved " + saved : "a profile without a saved look";

  check(Services.prefs.prefHasUserValue(PREF) === !!saved &&
    Services.prefs.getStringPref(PREF, "") === saved, name + " starts with its preference untouched");
  check(Appearance.value === look && shown === look && menuItem(look).getAttribute("checked") === "true" &&
    !!doc.querySelector(".sine-frame") === (look !== "native"), name + " starts in " + look);

  const tab = b.addTrustedTab("about:preferences#workspaces", { skipAnimation: true });
  b.selectedTab = tab;
  const page = () => tab.linkedBrowser.contentDocument;
  await until(() => page()?.querySelector("#sine-ws-settings:not([hidden])"));
  const radio = id => page().querySelector('#sine-ws-settings [name="sw-look"][value="' + id + '"]');
  check(page().getElementById("category-workspaces")?.textContent.trim() === "Foxfold" &&
    page().querySelector("#sine-ws-settings h1").textContent === "Foxfold" && radio(look).checked,
    "the Foxfold section in Settings selects " + look);
  if (next) {
    radio(next).click();
    check(Services.prefs.getStringPref(PREF, "") === next, "Settings saves " + next + " for the next start");
  } else {
    Services.prefs.clearUserPref(PREF);
    check(Appearance.value === "porcelain" && doc.documentElement.dataset.sineLook === "porcelain",
      "clearing the saved look returns to Porcelain Light");
  }
  b.removeTab(tab, { animate: false, skipSessionStore: true });
}
