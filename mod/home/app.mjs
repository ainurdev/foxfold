// What the three New Tab layouts share: the state sent by Firefox, names for
// places a link can show in, times, and the dialogs. A layout only draws.
import { $, $$, el, icon, siteIcon, spaceIcon } from "./dom.mjs";
import * as model from "chrome://sine-workspaces/content/src/home-model.sys.mjs";

export { model };

export async function send(name, data = {}) {
  return JSON.parse(await window.foxfoldSend(name, JSON.stringify(data)));
}

export const app = {
  state: null,
  shift: 0, // minutes away from now, set by Lakeside's slider
  icons: new Map(),
  fresh: null, // the shortcut that was just saved or moved
  draw: () => {},
  now: () => Date.now() + app.shift * 6e4,
};

// Dress the page in one of the sidebar's looks. Dialogs open above the page, so
// they carry their own. Journal keeps paper on a desk, hence two.
export function dress(desk, paper = desk) {
  app.look = paper;
  document.body.className = "sw-palette" + (app.state.h12 ? " h12" : "");
  document.body.dataset.sineLook = desk;
  for (const box of $$("dialog, .pop")) box.dataset.sineLook = paper;
}

// ---- places a link can show in ---------------------------------------------------

export const spaceOf = id => app.state.spaces.find(space => space.id === id);
export const containerOf = id => app.state.containers.find(container => container.id === id);
// Without container tabs in Firefox there are only two places left to choose.
export const kinds = () => app.state.ct === null ? ["all", "ws"] : model.KINDS;
export const scopeOf = kind => ({
  ws: kind === "ws" || kind === "both" ? app.state.ws.id : null,
  ct: kind === "ct" || kind === "both" ? app.state.ct : null,
});

export function containerName(id) {
  if (id === 0) return "No container";
  const container = containerOf(id);
  return container ? container.name + " container" : "Removed container";
}

export function scopeName({ ws, ct }) {
  const space = ws != null && (spaceOf(ws)?.name || "Removed workspace");
  if (space && ct != null) return space + " + " + (ct === 0 ? "no container" : containerOf(ct)?.name || "removed container");
  return space ? space + " workspace" : ct != null ? containerName(ct) : "Everywhere";
}
const inScope = scope => model.kindOf(scope) === "all" ? "everywhere" : scopeName(scope);

export const kindName = kind => scopeName(scopeOf(kind));
export function kindHint(kind) {
  const tabs = app.state.ct === 0 ? "tabs without a container" : (containerOf(app.state.ct)?.name || "these") + " tabs";
  return {
    all: "In every new tab",
    ws: `In ${app.state.ws.name}` + (app.state.ct === null ? "" : ", whatever the container"),
    ct: `In ${tabs}, whatever the workspace`,
    both: `Only for ${tabs} in ${app.state.ws.name}`,
  }[kind];
}

const COLORS = {
  blue: "light-dark(#0b7fc7, #37adff)", turquoise: "light-dark(#008a6b, #00c79a)", green: "light-dark(#3a8f00, #51cd00)",
  yellow: "light-dark(#a67c00, #ffcb00)", orange: "light-dark(#d9500b, #ff9f00)", red: "light-dark(#d13415, #ff613d)",
  pink: "light-dark(#c2307a, #ff4bda)", purple: "light-dark(#8b35c9, #c77dff)",
};
export const containerColor = id => COLORS[containerOf(id)?.color] || "var(--muted)";
export const containerDot = id => el("i", { class: "cdot", style: { "--c": containerColor(id) } });

// Workspace icon and container color for a place, in that order.
export const scopeMarks = ({ ws, ct }) => [
  ws != null && spaceOf(ws) ? spaceIcon(spaceOf(ws)) : null, ct != null ? containerDot(ct) : null];

export const shown = () => model.visibleLinks(app.state.links, app.state.ws.id, app.state.ct);
export const linkIcon = link => siteIcon(link.url, app.icons.get(link.url));
export function whyShown({ link, also }) {
  return `${link.url}\nShown because it’s saved for ${inScope(link)}.` +
    (also.length ? ` Also saved for ${also.map(inScope).join(", ")}, so it shows once.` : "");
}

// ---- times -------------------------------------------------------------------------

const formats = new Map();
export function format(tz, options, at = app.now()) {
  const key = tz + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(app.state.locale, { timeZone: tz, ...options }));
  return formats.get(key).format(at);
}
const TIMES = { true: { hour: "numeric", minute: "2-digit", hour12: true }, false: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } };
export const clock = (place, at) => format(place.tz, TIMES[app.state.h12], at);
export const longDate = (place, at) => format(place.tz, { weekday: "long", day: "numeric", month: "long" }, at);
export const mainPlace = () => app.state.places.find(place => place.id === app.state.main) || app.state.places[0];

// A reading, its state in words, or null while Weather is off for the place.
export function weatherOf(place) {
  const reading = app.state.weather[place.id];
  // Lakeside can look hours ahead. A reading says nothing about then.
  if (!place.weather || !reading || Math.abs(app.shift) >= 60) return null;
  if (reading.error) {
    return { text: { offline: "Offline", loading: "Checking weather" }[reading.error] || "Weather unavailable", icon: null };
  }
  const icon = reading.icon === "sun" && !model.isDay(place, Date.now()) ? "moon" : reading.icon;
  const time = clock({ tz: model.systemZone() }, reading.at);
  return { icon, scene: reading.icon, stale: reading.stale, text: model.temperature(reading.temp, app.state.unit) + " " + reading.text,
    title: reading.stale ? "Last reading, from " + time : "Updated " + time };
}

// The line under a clock: weather if asked for, otherwise the time difference.
export function placeNote(place) {
  const reading = weatherOf(place);
  const day = model.dayText(place.tz, app.now());
  const offset = place.id === "local" ? "On this computer" : model.offsetText(place.tz, app.now());
  if (!reading) return { text: offset + (day ? ", " + day : ""), icon: null, title: offset };
  return { ...reading, text: reading.text + (reading.stale ? ", earlier" : ""), title: [reading.title, offset, day].filter(Boolean).join(" · ") };
}

export function credit(className = "") {
  const visible = app.state.places.some(place => app.state.weather[place.id]?.temp !== undefined);
  return visible && el("a", { class: "credit " + className, href: "https://open-meteo.com/",
    onclick: event => { event.preventDefault(); send("credit"); } }, "Weather data by Open-Meteo.com");
}

// ---- messages ------------------------------------------------------------------------

let toastTimer;
export function toast(message, undo) {
  $("#toast")?.remove();
  const box = el("div", { id: "toast", role: "status" }, el("span", {}, message));
  if (undo) {
    box.append(el("button", { onclick: () => {
      box.remove();
      undo().catch(error => toast(error.message));
    } }, "Undo"));
  }
  document.body.append(box);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.remove(), undo ? 8000 : 4000);
}

// Run something in Firefox and say so when it fails.
export const attempt = (name, data) => send(name, data).catch(error => toast(error.message));

export async function saveLink(fields) {
  const { link, before } = await send("saveLink", fields);
  app.fresh = link.id;
  // Show it now. Firefox's own update follows, and a second key may come first.
  const at = app.state.links.findIndex(item => item.id === link.id);
  app.state.links = at < 0 ? [...app.state.links, link] : app.state.links.with(at, link);
  app.draw();
  const undo = () => before ? send("restoreLink", { link: before, expect: link }) : send("removeLink", { id: link.id, expect: link });
  if (JSON.stringify(link) !== JSON.stringify(before)) toast(`${link.title} now shows: ${inScope(link)}`, undo);
  return link;
}

export function moveLink(link, kind) {
  const place = scopeOf(kind);
  if (model.samePlace(link, place)) return Promise.resolve();
  return saveLink({ id: link.id, title: link.title, address: link.url, ...place }).catch(error => toast(error.message));
}

async function removeLink(id) {
  try {
    const { link, index } = await send("removeLink", { id });
    toast(`Removed the ${link.title} shortcut`, () => send("restoreLink", { link, index }));
  } catch (error) {
    toast(error.message);
  }
}

// Ctrl, Shift and the middle button work like on any link.
export function openLink(link, event) {
  const where = event?.shiftKey ? "window" : event?.button === 1 || event?.ctrlKey || event?.metaKey ? "background" : "current";
  return attempt("openLink", { id: link.id, where });
}
export const opens = link => ({
  onclick: event => openLink(link, event),
  onauxclick: event => { if (event.button === 1) openLink(link, event); },
});

// ---- dialogs ------------------------------------------------------------------------------

export const busy = () => !!$("dialog[open], .pop");

function dialog(title, body) {
  $("dialog")?.remove();
  const box = el("dialog", { "aria-labelledby": "dialog-title", class: "sw-palette", data: { sineLook: app.look } });
  const close = () => box.close();
  box.append(el("div", { class: "dl" }, el("header", {}, el("h2", { id: "dialog-title" }, title),
    el("button", { type: "button", class: "ib", "aria-label": "Close", onclick: close }, icon("close"))), ...body(close)));
  box.addEventListener("close", () => box.remove());
  box.addEventListener("click", event => { if (event.target === box) close(); });
  document.body.append(box);
  box.showModal();
  return box;
}

export function linkDialog({ link = null, kind = "all" } = {}) {
  const here = !link || model.shows(link, app.state.ws.id, app.state.ct);
  const current = link ? model.kindOf(link) : kind;
  const name = el("input", { name: "title", autocomplete: "off", value: link?.title || "", maxlength: "200" });
  const address = el("input", { name: "address", autocomplete: "off", inputmode: "url", spellcheck: "false",
    value: link?.url || "", placeholder: "trails.example" });
  const note = el("p", { class: "hint", role: "status" });
  const hint = "It opens in the container of the tab you use it in. This only decides where the shortcut appears.";
  const check = () => {
    const url = model.parseAddress(address.value);
    const twin = url && app.state.links.find(other => other.id !== link?.id && other.url === url &&
      model.shows(other, app.state.ws.id, app.state.ct));
    note.className = "hint";
    note.textContent = twin ? `Already saved for ${inScope(twin)}. A tab still shows it only once.` : hint;
  };
  const choice = (value, label, help, checked) => el("label", {}, el("input", { type: "radio", name: "place", value, checked }),
    el("span", {}, el("b", {}, label), el("small", {}, help)));

  const picks = el("div", { class: "picks", role: "group", "aria-label": "Firefox bookmarks" });
  const search = async query => {
    const found = await send("bookmarks", { query }).catch(() => []);
    picks.replaceChildren(...found.map(item => el("button", { type: "button", title: item.url, onclick: () => {
      name.value = item.title;
      address.value = item.url;
      check();
      address.focus();
    } }, siteIcon(item.url), el("span", {}, item.title || model.shortAddress(item.url)))));
    if (!found.length) picks.append(el("p", { class: "hint" }, query ? "No bookmark matches." : "No web bookmarks in Firefox yet."));
  };
  let wait;
  const find = el("input", { type: "search", placeholder: "Search your bookmarks", "aria-label": "Search your Firefox bookmarks",
    oninput: () => { clearTimeout(wait); wait = setTimeout(() => search(find.value), 160); } });

  const form = close => el("form", { class: "stack", novalidate: true, onsubmit: async event => {
    event.preventDefault();
    const value = $("[name=place]:checked", event.target).value;
    try {
      await saveLink({ id: link?.id, title: name.value, address: address.value,
        ...(value === "keep" ? { ws: link.ws, ct: link.ct } : scopeOf(value)) });
      close();
    } catch (error) {
      note.className = "err";
      note.textContent = error.message;
      address.focus();
    }
  } },
    !link && el("div", { class: "f" }, el("span", {}, "Copy one of your Firefox bookmarks"), find, picks,
      el("small", { class: "hint" }, "Your bookmarks stay as they are.")),
    el("div", { class: "two" }, el("label", { class: "f" }, "Address", address), el("label", { class: "f" }, "Name", name)),
    el("fieldset", { class: "scopes" }, el("legend", {}, "Show it in"),
      kinds().map(item => choice(item, kindName(item), kindHint(item), here && item === current)),
      !here && choice("keep", scopeName(link), "Where it is now, not in this tab", true)),
    note,
    el("div", { class: "acts" },
      link && el("button", { type: "button", class: "lnk l", onclick: () => { close(); removeLink(link.id); } }, "Remove"),
      el("button", { type: "button", class: "btn alt", onclick: close }, "Cancel"),
      el("button", { class: "btn" }, link ? "Done" : "Save shortcut")));
  const box = dialog(link ? "Edit shortcut" : "Save a shortcut", close => [form(close)]);
  address.addEventListener("input", check);
  check();
  address.focus();
  if (!link) search("");
  return box;
}

// The dialogs below stay open while their data changes, so they redraw too.
let refreshDialog = () => {};
// Only the clocks in it. The rest, and what is being typed, stays.
export const tickDialog = () => {
  for (const node of $$("dialog [data-tz]")) node.textContent = clock({ tz: node.dataset.tz }, Date.now());
};
export const redrawDialog = () => { if ($("dialog[open]")) refreshDialog(); };

export function placesDialog() {
  const list = el("ul", { class: "cl" });
  const results = el("div", { class: "picks" });
  const add = el("input", { type: "search", placeholder: "Tehran, Oslo or a time zone", "aria-label": "Add a city or time zone" });
  const more = el("label", { class: "f" }, "Add a city or time zone", add);
  const full = el("p", { class: "hint" }, "Six is the most that fit. Remove one to add another.");
  const search = async () => {
    const found = add.value.trim() ? await send("places", { query: add.value, taken: app.state.places.map(place => place.id) }) : [];
    results.replaceChildren(...found.map(place => el("button", { type: "button", onclick: async () => {
      add.value = "";
      results.replaceChildren();
      await attempt("addPlace", { id: place.id });
      add.focus();
    } }, place.name, el("small", { data: { tz: place.tz } }, clock(place, Date.now())))));
    if (add.value.trim() && !found.length) results.append(el("p", { class: "hint" }, "No city or time zone matches."));
  };
  add.addEventListener("input", search);
  add.addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    $("button", results)?.click();
  });
  const unit = el("select", { "aria-label": "Temperature unit", onchange: () => attempt("setChoices", { unit: unit.value }) },
    el("option", { value: "c" }, "Celsius"), el("option", { value: "f" }, "Fahrenheit"));
  const units = el("div", { class: "row" }, el("b", {}, "Temperatures in"), unit);
  const box = dialog("Clocks and weather", close => [
    el("p", { class: "hint" }, "One list for this Firefox profile. It’s the same in every workspace, container and layout."),
    list, more, results, full, units,
    el("p", { class: "hint" }, "Clocks need no connection. Weather is off for a city until you tick it. Then Foxfold asks " +
      "Open-Meteo for that city, at most every half hour while a new tab is on screen. It sends the city’s coordinates, never where you are."),
    el("div", { class: "acts" }, el("button", { type: "button", class: "btn", onclick: close }, "Done"))]);
  refreshDialog = () => {
    const key = document.activeElement?.dataset.key;
    list.replaceChildren(...app.state.places.map(place => el("li", {},
      el("span", {}, el("b", {}, place.name), " ", el("span", { class: "num quiet", data: { tz: place.tz } }, clock(place, Date.now()))),
      place.exact ? el("label", { class: "w" }, el("input", { type: "checkbox", checked: place.weather, data: { key: "w" + place.id },
        "aria-label": "Weather for " + place.name, onchange: event => attempt("editPlace", { id: place.id, weather: event.target.checked }) }), "Weather")
        : el("small", { class: "quiet" }, "Clock only"),
      el("button", { type: "button", class: "ib", "aria-label": "Remove " + place.name, disabled: app.state.places.length < 2,
        onclick: () => attempt("editPlace", { id: place.id, remove: true }) }, icon("close")))));
    if (key) $(`[data-key="${CSS.escape(key)}"]`, list)?.focus();
    more.hidden = results.hidden = app.state.places.length >= model.MAX_PLACES;
    full.hidden = !more.hidden;
    unit.value = app.state.unit;
    units.hidden = !app.state.places.some(place => place.weather);
  };
  refreshDialog();
  return box;
}

const TONES = {
  lakeside: ["The lake follows", ["auto", "The sun in the chosen city"], ["light", "Daylight, always"], ["dark", "Night, always"]],
  switchboard: ["Light or dark", ["auto", "Like the Foxfold sidebar"], ["light", "Light"], ["dark", "Dark"]],
  journal: ["Paper", ["auto", "Light, on a desk like the sidebar"], ["light", "Light"], ["dark", "Dark"]],
};

export function settingsDialog() {
  const body = el("div", { class: "set" });
  const radio = (name, value, label, help, checked, change) => el("label", {},
    el("input", { type: "radio", name, value, checked, data: { key: name + value }, onchange: change }),
    el("span", {}, el("b", {}, label), help && el("small", {}, help)));
  const box = dialog("New Tab settings", () => [body]);
  refreshDialog = () => {
    const { state } = app;
    const key = document.activeElement?.dataset.key;
    const orphans = model.orphanLinks(state.links, new Set(state.spaces.map(space => space.id)),
      state.ct === null ? { has: () => true } : new Set(state.containers.map(container => container.id)));
    const [title, ...tones] = TONES[state.layout];
    const row = (label, help, action, press) => el("div", { class: "row" },
      el("span", {}, el("b", {}, label), help && el("small", { class: "hint" }, help)),
      el("button", { type: "button", class: "btn alt", onclick: press }, action));
    body.replaceChildren(...[
      el("fieldset", { class: "scopes" }, el("legend", {}, "New tabs open"),
        radio("home", "on", "Foxfold Home", state.enabled && state.owner ? `Waiting: ${state.owner} controls new tabs` : "", state.enabled,
          () => attempt("setHome", { enabled: true })),
        radio("home", "off", "What Firefox had before", "Your shortcuts and cities are kept", !state.enabled,
          () => attempt("setHome", { enabled: false }))),
      el("fieldset", { class: "scopes three" }, el("legend", {}, "Layout"), state.layouts.map(([id, label]) =>
        radio("layout", id, label, "", state.layout === id, () => attempt("setHome", { layout: id })))),
      el("fieldset", { class: "scopes" }, el("legend", {}, title), tones.map(([id, label]) =>
        radio("tone", id, label, "", state.tone[state.layout] === id, () => attempt("setChoices", { layout: state.layout, tone: id })))),
      row("Clocks and weather", "", "Edit cities", placesDialog),
      orphans.length && el("div", {}, el("b", {}, "Shortcuts without a place"),
        el("p", { class: "hint" }, "Their workspace or container was removed, so no tab shows them."),
        el("ul", { class: "cl" }, orphans.map(link => el("li", { class: "two" }, el("span", { title: link.url }, link.title),
          el("button", { type: "button", class: "lnk", onclick: () => linkDialog({ link }) }, "Edit"))))),
      row("Welcome", "Shown once after installing, never after an update", "Show again", () => attempt("replay")),
      row("Sidebar, workspaces and rules", "", "Open settings", () => attempt("settings")),
      el("p", { class: "hint" }, "Private windows keep Firefox’s own page. None of this appears there."),
    ].filter(Boolean));
    if (key) $(`[data-key="${CSS.escape(key)}"]`, body)?.focus();
  };
  refreshDialog();
  return box;
}

// ---- the menu on every shortcut --------------------------------------------------------------

let closeMenu = () => {};
export function placeMenu(button, { link, also }) {
  const again = $(".pop")?.dataset.link === link.id;
  closeMenu();
  if (again) return;
  const current = model.kindOf(link);
  const item = (label, press, checked) => el("button", { role: checked === undefined ? "menuitem" : "menuitemradio",
    "aria-checked": checked === undefined ? null : String(checked), onclick: () => { closeMenu(); press(); } },
    el("span", { class: "ck" }, checked ? icon("check") : null), label);
  const pop = el("div", { class: "pop sw-palette", role: "menu", "aria-label": `Where ${link.title} shows`, data: { link: link.id, sineLook: app.look } },
    el("p", {}, `Show ${link.title} in`, also.length ? el("br") : null,
      also.length ? `Also saved for ${also.map(inScope).join(", ")}. Shown once.` : null),
    kinds().map(kind => item(kindName(kind), async () => {
      await moveLink(link, kind);
      $(`[data-key="more-${CSS.escape(link.id)}"]`)?.focus({ preventScroll: true });
    }, kind === current)),
    el("hr"), item("Edit or remove…", () => linkDialog({ link })));
  const outside = event => { if (!pop.contains(event.target) && !button.contains(event.target)) closeMenu(); };
  closeMenu = (refocus = false) => {
    pop.remove();
    removeEventListener("pointerdown", outside, true);
    removeEventListener("resize", closeMenu);
    removeEventListener("scroll", closeMenu, true);
    if (refocus === true) button.focus({ preventScroll: true });
    closeMenu = () => {};
  };
  document.body.append(pop);
  const at = button.getBoundingClientRect(), size = pop.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(at.right - size.width, innerWidth - size.width - 8)) + "px";
  pop.style.top = (at.bottom + size.height + 8 < innerHeight ? at.bottom + 4 : Math.max(8, at.top - size.height - 4)) + "px";
  const items = $$("button", pop);
  (items.find(node => node.getAttribute("aria-checked") === "true") || items[0]).focus({ preventScroll: true });
  pop.addEventListener("keydown", event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeMenu(true);
    }
    event.stopPropagation();
  });
  addEventListener("pointerdown", outside, true);
  addEventListener("resize", closeMenu);
  addEventListener("scroll", closeMenu, true);
}

export const moreButton = (entry, className) => el("button", { class: className, "aria-haspopup": "menu",
  "aria-label": `Where ${entry.link.title} shows`, title: "Where it shows", data: { key: "more-" + entry.link.id },
  onclick: event => placeMenu(event.currentTarget, entry) }, icon("more"));

export const settingsButton = () => el("button", { class: "ib", "aria-label": "New Tab settings", title: "New Tab settings",
  data: { key: "settings" }, onclick: settingsDialog }, icon("sliders"));
export const placesButton = () => el("button", { class: "ib", "aria-label": "Edit cities and weather", title: "Edit cities and weather",
  data: { key: "places" }, onclick: placesDialog }, icon("plus"));
