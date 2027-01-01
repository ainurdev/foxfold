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
  const { imageChoice, scenes, removeUpload, chooseImage } =
    ChromeUtils.importESModule("chrome://sine-workspaces/content/src/porcelain.sys.mjs");
  const gallery = page().querySelector("#sine-ws-settings .sw-image-picker");
  const change = (key, value) => {
    const field = gallery.querySelector('[name="sw-image-' + key + '"]');
    field.value = value;
    field.dispatchEvent(new field.ownerDocument.defaultView.Event("change", { bubbles: true }));
  };
  if (!saved) {
    check(!gallery.hidden && !Services.prefs.prefHasUserValue("sine-workspaces.porcelain.shared"),
      "Porcelain shows the image gallery without writing a default");
    const prefsWin = page().defaultView;
    const cards = [...gallery.querySelectorAll(".sw-image-card")];
    check(cards.length === scenes.flatMap(([, items]) => items).length &&
      [...gallery.querySelectorAll(".sw-image-category > strong")].map(el => el.textContent).join() ===
        "Nature,Alan Wake,Dota 2,General", "all scenes appear under their gallery categories");
    for (const lighting of ["light", "dark"]) {
      change("lighting", lighting);
      for (const card of cards) {
        const preview = card.querySelector(".sw-image-sample");
        const image = new prefsWin.Image();
        image.src = preview.style.getPropertyValue("--sw-art").slice(5, -2);
        await image.decode();
        check(image.naturalWidth && preview.dataset.sineLook === (lighting === "dark" ? "porcelain-dark" : "porcelain"),
          "Firefox decodes the " + lighting + " drawing for " + card.title);
      }
    }
    const file = gallery.querySelector('input[type="file"]');
    const transfer = new prefsWin.DataTransfer();
    const canvas = page().createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.getContext("2d").fillRect(0, 0, 80, 60);
    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    transfer.items.add(new prefsWin.File([png], "Synthetic.png", { type: "image/png" }));
    file.files = transfer.files;
    file.dispatchEvent(new prefsWin.Event("change"));
    await until(() => imageChoice().scene.startsWith("user-") || gallery.querySelector('[role="alert"]').textContent);
    const id = imageChoice().scene;
    check(id.startsWith("user-") && imageChoice().color === "original", "a local image starts in its own colors");
    try {
      const photo = gallery.querySelector(".sw-photo");
      const image = new prefsWin.Image();
      image.src = photo.style.getPropertyValue("--sw-art").slice(5, -2);
      await image.decode();
      check(image.naturalWidth === 300 && doc.querySelector(".sw-heading.sw-photo"),
        "Settings decodes a saved upload and the header uses it");
    } finally {
      await removeUpload(id);
    }
    check(imageChoice().scene === "lake" && !gallery.querySelector(".sw-photo"),
      "removing an uploaded copy restores the original lake");
    gallery.querySelector('[value="causeway"]').click();
    change("color", "sand");
    change("lighting", "dark");
    const heading = doc.querySelector(".sw-heading");
    check(heading.dataset.sinePalette === "sand" && heading.dataset.sineLook === "porcelain-dark" &&
      heading.style.getPropertyValue("--sw-art").includes("causeway-dark.svg") && !doc.documentElement.dataset.sinePalette &&
      !Services.prefs.prefHasUserValue(PREF), "a dark Sand header leaves the light sidebar and saved look untouched");
    const sample = gallery.querySelector('[value="causeway"] .sw-image-sample');
    await until(() => prefsWin.getComputedStyle(sample).backgroundImage.includes("causeway-dark.svg"));
    check(prefsWin.getComputedStyle(sample).backgroundImage.includes("causeway-dark.svg") &&
      sample.getBoundingClientRect().height >= 86, "the Settings gallery renders the selected night artwork at header size");
    Appearance.palette = "ocean";
    change("color", "");
    check(heading.dataset.sinePalette === "ocean" && heading.dataset.sineLook === "porcelain-dark",
      "night artwork can follow the color of a light sidebar");
    change("color", "original");
    check(!heading.dataset.sinePalette && win.getComputedStyle(heading).getPropertyValue("--sw-art-tint").trim() === "transparent",
      "Original removes an inherited sidebar tint from the header");
    change("color", "sand");
    change("lighting", "");
    check(heading.dataset.sinePalette === "sand" && heading.dataset.sineLook === "porcelain",
      "following the sidebar lighting preserves a manual image color");
    Appearance.palette = "original";
    change("lighting", "dark");
    change("target", "ws5");
    gallery.querySelector('[value="river"]').click();
  } else {
    check(gallery.hidden && imageChoice().scene === "causeway" && imageChoice().lighting === "dark" &&
      imageChoice().color === "sand" && imageChoice("ws5").scene === "river" && imageChoice("ws4").inherited,
      "both shared and workspace images survive a restart and stay out of " + look);
  }
  if (next) {
    radio(next).click();
    check(Services.prefs.getStringPref(PREF, "") === next, "Settings saves " + next + " for the next start");
  } else {
    Services.prefs.clearUserPref(PREF);
    check(Appearance.value === "porcelain" && doc.documentElement.dataset.sineLook === "porcelain",
      "clearing the saved look returns to Porcelain Light");
    const heading = doc.querySelector(".sw-heading");
    check(!gallery.hidden && heading.dataset.sinePalette === "sand" &&
      heading.style.getPropertyValue("--sw-art").includes("causeway-dark.svg"),
      "returning to Porcelain after a restart displays the saved shared artwork");
    chooseImage("ws5", null);
    chooseImage("", null);
  }
  b.removeTab(tab, { animate: false, skipSessionStore: true });
}
