// Add a native category to the privileged about:preferences document only.
// Firefox still owns navigation, history, search and the surrounding page.
import { Appearance } from "./store.sys.mjs";
import { workspaceEditor } from "./workspace-editor.sys.mjs";
import { imagePicker } from "./image-picker.sys.mjs";
import { imageChoice, paintImage } from "./porcelain.sys.mjs";

const PANE = "paneWorkspaces";
const descriptions = {
  native: "Keep Firefox’s colors and tab layout.",
  copper: "Top dock and tab counts in the footer.",
  graphite: "Compact rows, side rail and tab filters.",
  porcelain: "Bottom dock and reading mode.",
};

// Shared by the Settings pane and the Manage editor. The editor rebuilds
// controls during edits, so only the owning document observes changes.
export function fontControls(doc) {
  const create = tag => doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const group = create("div");
  group.className = "sw-font-controls";
  const toggle = create("input");
  toggle.type = "checkbox";
  toggle.id = "sw-follow-theme";
  toggle.setAttribute("role", "switch");
  toggle.addEventListener("change", () => { Appearance.followTheme = toggle.checked; });
  const label = create("label");
  label.append(toggle, "Follow theme");
  group.append(label);
  const addChoice = (id, name, choices, choose) => {
    const select = create("select");
    select.id = id;
    for (const [value, text] of choices) {
      const option = create("option");
      option.value = value;
      option.textContent = text;
      select.append(option);
    }
    select.addEventListener("change", () => choose(select.value));
    const row = create("label");
    row.append(name, select);
    group.append(row);
  };
  addChoice("sw-font-family", "Font family", Appearance.families, id => { Appearance.family = id; });
  addChoice("sw-font-size", "Size", Appearance.sizes, px => { Appearance.size = Number(px); });
  syncFonts(group);
  return group;
}

export function syncFonts(group) {
  const follow = Appearance.followTheme;
  group.querySelector("#sw-follow-theme").checked = follow;
  const family = group.querySelector("#sw-font-family");
  const size = group.querySelector("#sw-font-size");
  family.disabled = size.disabled = follow;
  family.value = Appearance.family;
  size.value = Appearance.size;
}

function pinControls(el) {
  const section = el("fieldset", { class: "sw-pins" }, el("legend", {}, "Pinned tabs"));
  for (const [id, label] of Appearance.pinStyles) {
    const radio = el("input", { type: "radio", name: "sw-pins", value: id });
    radio.addEventListener("change", () => { if (radio.checked) Appearance.pinStyle = id; });
    const sample = el("span", { class: "sw-pin-sample sw-palette", "data-sine-pins": id, "aria-hidden": "true" });
    for (const state of [{}, { selected: "" }, { pending: "" }]) {
      sample.append(el("span", { class: "sw-pin", ...state }));
    }
    section.append(el("label", {}, radio, label, sample));
  }
  const options = el("div", { class: "sw-pin-options" });
  const add = (key, label, choices) => {
    const select = el("select", { id: "sw-" + key });
    for (const [value, name] of choices) select.append(el("option", { value }, name));
    select.addEventListener("change", () => { Appearance[key] = Number(select.value); });
    options.append(el("label", {}, label, select));
  };
  add("columns", "Pins per row", Appearance.pinColumns);
  add("pinSize", "Minimum tile size", Appearance.pinSizes);
  section.append(options, el("small", {}, "Squares fill the tab area. When they reach the minimum size, fewer pins fit per row."));
  return section;
}

// Foxfold Home and Welcome. `Home` is null when the pages could not start.
function homeControls(doc, el) {
  let Home = null;
  try {
    ({ Home } = ChromeUtils.importESModule("chrome://sine/content/sine-workspaces/src/home.sys.mjs"));
  } catch { /* The section says so below. */ }
  const win = doc.defaultView.browsingContext.topChromeWindow;
  const toggle = el("input", { type: "checkbox", id: "sw-home", role: "switch" });
  toggle.addEventListener("change", () => { Home.enabled = toggle.checked; });
  const layouts = el("fieldset", { class: "sw-home-layouts" }, el("legend", {}, "Layout"));
  const about = {
    lakeside: "The sky of your city, clocks and shortcuts in groups.",
    switchboard: "A keyboard launcher for links, tabs and parked branches.",
    journal: "Your last tab, clocks and shortcuts you can drag.",
  };
  for (const [id, label] of Home?.layouts || []) {
    const radio = el("input", { type: "radio", name: "sw-home-layout", value: id });
    radio.addEventListener("change", () => { if (radio.checked) Home.layout = id; });
    layouts.append(el("label", {}, radio,
      el("img", { src: "chrome://sine-workspaces/content/home/preview-" + id + ".svg", alt: "" }),
      el("span", {}, el("strong", {}, label), el("small", {}, about[id]))));
  }
  const button = (id, text, press) => {
    const node = el("button", { type: "button", id }, text);
    node.addEventListener("click", press);
    return node;
  };
  const status = el("small", { id: "sw-home-status", role: "status" });
  const section = el("section", { class: "sw-home" }, el("h2", {}, "New Tab"),
    el("label", {}, toggle, el("span", {}, el("strong", {}, "Open Foxfold Home in new tabs"),
      el("small", {}, "Shortcuts can differ by workspace and container. Clocks and weather are the same in every new tab. Off keeps the New Tab you have."))),
    status, layouts,
    el("div", { class: "sw-home-actions" },
      button("sw-home-open", "Open Home", () => Home.open(win)),
      button("sw-home-places", "Clocks and weather…", () => Home.open(win, Home.URL + "#places")),
      button("sw-home-choices", "More options…", () => Home.open(win, Home.URL + "#settings")),
      button("sw-welcome", "Show Welcome again", () => Home.open(win, Home.WELCOME))),
    el("small", {}, "Private windows, your homepage and startup stay as they are."));
  const sync = () => {
    const ready = !!Home?.available;
    for (const node of section.querySelectorAll("input, button")) node.disabled = !ready;
    toggle.checked = ready && Home.enabled;
    for (const radio of layouts.querySelectorAll("input")) radio.checked = ready && radio.value === Home.layout;
    status.textContent = !ready ? "Foxfold Home can’t run in this Firefox. Your New Tab is unchanged."
      : Home.enabled && Home.otherOwner ? Home.otherOwner + " controls new tabs. Home waits until you turn that off."
        : ready && !Home.chosenLayout ? "Until you pick a layout, Foxfold suggests one that suits the sidebar." : "";
  };
  Home?.watchers.add(sync);
  sync();
  return { section, sync, stop: () => Home?.watchers.delete(sync) };
}

export function attachPreferences(win, openManage, controller) {
  const cleanups = new Set();
  const attach = doc => {
    if (!/^about:preferences(?:[?#]|$)/.test(doc?.documentURI) ||
        !doc.nodePrincipal.isSystemPrincipal || doc.defaultView?.top !== doc.defaultView) return;
    const categories = doc.getElementById("categories");
    const main = doc.getElementById("mainPrefPane");
    const page = doc.defaultView;
    if (!categories || !main || typeof page.register_module !== "function" ||
        categories.querySelector('[view="' + PANE + '"]')) return;

    const el = (tag, attrs = {}, ...children) => {
      const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      node.append(...children);
      return node;
    };
    const nav = el("moz-page-nav-button", {
      id: "category-workspaces", view: PANE, iconsrc: "chrome://browser/skin/tabs.svg",
    }, "Foxfold");
    const sheet = el("link", {
      rel: "stylesheet", href: "chrome://sine-workspaces/content/styles/preferences.css",
    });
    const pane = el("section", { id: "sine-ws-settings", "data-category": PANE, hidden: "" });
    page.register_module(PANE, { init() {} });
    doc.documentElement.append(sheet);
    main.append(pane);
    const anchor = doc.getElementById("category-appearance");
    if (anchor) anchor.after(nav);
    else categories.append(nav);

    const manage = el("button", { type: "button" }, "Open bulk editor…");
    manage.addEventListener("click", openManage);
    const looks = el("fieldset", {}, el("legend", {}, "Appearance"));
    const preview = id => el("span", { class: "sw-preview sw-palette", "data-sine-look": id, "aria-hidden": "true" },
      el("span", { class: "landscape" }), el("span", { class: "dock" }),
      el("span", { class: "find" }), el("span", { class: "row" }),
      el("span", { class: "row nested" }), el("span", { class: "row" }));
    for (const [id, label] of Appearance.choices) {
      const radio = el("input", { type: "radio", name: "sw-look", value: id });
      radio.addEventListener("change", () => { if (radio.checked) Appearance.value = id; });
      looks.append(el("label", {}, radio, preview(id),
        el("span", {}, el("strong", {}, label), el("small", {}, descriptions[id.split("-")[0]]))));
    }
    const palettes = el("fieldset", { class: "schemes" }, el("legend", {}, "Color scheme"));
    for (const [id, label] of Appearance.palettes) {
      const radio = el("input", { type: "radio", name: "sw-palette", value: id });
      radio.addEventListener("change", () => { if (radio.checked) Appearance.palette = id; });
      const swatch = el("span", { class: "sw-palette sw-swatch", "aria-hidden": "true" });
      if (id !== "original") swatch.dataset.sinePalette = id;
      palettes.append(el("label", {}, radio, swatch, label));
    }
    const paletteHint = el("small");
    const fonts = fontControls(doc);
    const pins = pinControls(el);
    const liveTabs = el("fieldset", { class: "sw-live-tabs" }, el("legend", {}, "Live Tabs"));
    for (const [id, label] of Appearance.liveTabModes) {
      const radio = el("input", { type: "radio", name: "sw-live-tabs", value: id });
      radio.addEventListener("change", () => { if (radio.checked) Appearance.liveTabs = id; });
      liveTabs.append(el("label", {}, radio, label));
    }
    liveTabs.append(el("small", {},
      "Show shortcuts above pins across this window’s workspaces. The speaker mutes playback only. " +
      "With All media, a tab that has played audio keeps its shortcut while paused. Click × to dismiss it. " +
      "Pause and play sit beside the speaker. Rest the pointer on the speaker, or focus it and press ↓, for that tab’s volume. " +
      "Right-click a tab and choose Super-pin tab to keep it above these shortcuts, even with Live Tabs off. " +
      "Super-bookmark tab also keeps the shortcut after its tab closes. Right-click a bookmark for its options."));
    const specimen = el("div", { class: "sw-palette sw-specimen" }, "The quick brown fox jumps over the lazy dog. 0123456789");
    const typography = el("fieldset", { class: "typography" }, el("legend", {}, "Workspace font"), fonts, specimen);
    const indicators = el("fieldset", { class: "sw-indicators" }, el("legend", {}, "Container indicator"));
    for (const [id, label] of Appearance.indicators) {
      const radio = el("input", { type: "radio", name: "sw-indicator", value: id });
      radio.addEventListener("change", () => { if (radio.checked) Appearance.indicator = id; });
      indicators.append(el("label", {}, radio,
        el("span", { class: "sample " + id, "aria-hidden": "true" }), label));
    }
    const rounded = el("input", { type: "checkbox", id: "sw-round-websites" });
    rounded.addEventListener("change", () => { Appearance.rounded = rounded.checked; });
    pane.append(el("header", {}, el("h1", {}, "Foxfold"), manage));
    const images = imagePicker(doc, controller);
    const stopEditor = workspaceEditor(pane, el, images.sync);
    const home = homeControls(doc, el);
    pane.append(
      home.section,
      el("p", {}, "Appearance changes apply immediately to all windows in this profile."),
      looks, palettes, paletteHint, images.element, pins, liveTabs, typography, indicators,
      el("label", { class: "corners" }, rounded,
        el("span", { class: "panes", "aria-hidden": "true" }),
        el("span", {}, el("strong", {}, "Round website corners"),
          el("small", {}, "Each split pane gets its own corners. Fullscreen stays edge to edge.")))
    );
    const refresh = () => {
      const look = Appearance.value;
      const selected = { "sw-look": look, "sw-indicator": Appearance.indicator,
        "sw-palette": Appearance.palette, "sw-pins": Appearance.pinStyle, "sw-live-tabs": Appearance.liveTabs };
      for (const radio of pane.querySelectorAll('input[type="radio"]:not([name="sw-home-layout"])')) {
        radio.checked = radio.value === selected[radio.name];
      }
      for (const thumbnail of looks.querySelectorAll(".sw-preview")) {
        const palette = Appearance.paletteFor(thumbnail.dataset.sineLook);
        if (palette === "original") delete thumbnail.dataset.sinePalette;
        else thumbnail.dataset.sinePalette = palette;
        if (thumbnail.dataset.sineLook.startsWith("porcelain")) {
          paintImage(thumbnail.querySelector(".landscape"), imageChoice(controller.activeId), thumbnail.dataset.sineLook);
        }
      }
      images.sync();
      palettes.disabled = look === "native";
      paletteHint.textContent = palettes.disabled
        ? "Choose a built-in appearance to change its colors."
        : "Each light and dark appearance remembers its own colors.";
      for (const swatch of palettes.querySelectorAll(".sw-swatch")) swatch.dataset.sineLook = look;
      for (const tile of pins.querySelectorAll(".sw-pin-sample")) {
        tile.dataset.sineLook = look;
        Appearance.applyStyle(tile);
      }
      pins.querySelector("#sw-columns").value = Appearance.columns;
      pins.querySelector("#sw-pinSize").value = Appearance.pinSize;
      pins.querySelector("#sw-pinSize").disabled = !Appearance.columns;
      syncFonts(fonts);
      specimen.dataset.sineLook = look;
      Appearance.applyStyle(specimen);
      rounded.checked = Appearance.rounded;
      home.sync(); // the suggested layout follows the sidebar
    };
    refresh();
    const stop = Appearance.observe(refresh);
    const cleanup = () => {
      stop();
      stopEditor();
      home.stop();
      cleanups.delete(cleanup);
      page.removeEventListener("unload", cleanup);
      nav.remove();
      pane.remove();
      sheet.remove();
      page.gCategoryInits?.delete(PANE);
      page.gCategoryModules?.delete(PANE);
    };
    cleanups.add(cleanup);
    page.addEventListener("unload", cleanup, { once: true });
  };
  // Capture before Firefox resolves the initial #workspaces fragment.
  const loaded = event => attach(event.target);
  win.addEventListener("DOMContentLoaded", loaded, true);
  for (const browser of win.document.querySelectorAll('#tabbrowser-tabpanels browser[type="content"]')) {
    if (browser.currentURI?.spec.startsWith("about:preferences")) attach(browser.contentDocument);
  }
  return () => {
    win.removeEventListener("DOMContentLoaded", loaded, true);
    for (const cleanup of cleanups) cleanup();
  };
}
