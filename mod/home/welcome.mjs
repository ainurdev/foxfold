// Welcome to Foxfold, in three styles that ask the same few things. Every
// choice stays in `draft` until the last button. Skip and Escape send nothing
// but "close", and settings nobody touched are never sent.
import { $, el, icon, radioKeys, spaceIcon } from "./dom.mjs";
import { app, containerColor, dress, send, toast } from "./app.mjs";
import { lakeScene } from "./lake-scene.mjs";
import { miniWindow } from "./mini.mjs";

const LOOKS = [["porcelain", "Porcelain"], ["graphite", "Graphite"], ["copper", "Copper"], ["native", "Follow Firefox"]];
const PARTNER = { porcelain: "porcelain-dark", graphite: "graphite-light", copper: "copper-light" };
const family = look => look.split("-")[0];
const isDark = look => ["porcelain-dark", "graphite", "copper"].includes(look);
const lookName = look => LOOKS.find(([id]) => id === family(look))[1] + (family(look) === "native" ? "" : isDark(look) ? " Dark" : " Light");

let draft = {}, style = "", view = null, page = "site";
let step = 0; // Lakeside's
const link = { address: "", title: "", kind: "all", ct: null }; // Journal's

// ---- choices ------------------------------------------------------------------

const value = key => key in draft ? draft[key] : app.state[key];
function set(key, next) {
  if (next === app.state[key]) delete draft[key];
  else draft[key] = next;
}
const spaces = () => draft.addWorkspace ? [...app.state.spaces, { id: "new", name: draft.addWorkspace, icon: "✨", ct: 0, tabs: [] }] : app.state.spaces;
const space = () => spaces().find(item => item.id === value("ws")) || spaces()[0];
const styleName = id => app.state.layouts.find(([key]) => key === id)[1];

// "home" only means this style. Home that is already on with another layout
// counts as what new tabs show now, so looking around never changes it.
const homeNow = () => app.state.newTab && app.state.layout === style;
const newTab = () => draft.newTab === true ? "home" : draft.newTab === false ? "off" : homeNow() ? "home" : "current";
function setNewTab(id) {
  delete draft.newTab;
  if (id === "off") draft.newTab = false;
  // Choosing the layout that is only suggested so far picks it. Otherwise a new
  // look would suggest another one the moment Welcome closes.
  else if (id === "home" && !(homeNow() && app.state.picked === style)) draft.newTab = true;
  page = id === "home" ? "home" : "current";
}
const newTabChoices = home => [homeNow() ? ["off", "What Firefox had before", "Your shortcuts are kept"]
  : ["current", "What I have now", "Nothing changes"], ["home", home, "Shortcuts, clocks and, if you add it, weather"]];
const ownerNote = () => app.state.owner && newTab() === "home" && `${app.state.owner} controls new tabs now. Home waits until you turn that off.`;

const mini = box => miniWindow(box, () => ({ vertical: value("vertical"), look: value("look"), ws: space().id, spaces: spaces(),
  page, layout: style }), id => { set("ws", id); view.draw(); });

let sending = false;
async function finish() {
  if (sending) return;
  sending = true;
  const open = draft.newTab === true && !homeNow();
  const changes = {};
  if ("vertical" in draft) changes.vertical = draft.vertical;
  if ("look" in draft) changes.look = draft.look;
  if ("newTab" in draft) Object.assign(changes, { newTab: draft.newTab, layout: style });
  if (draft.addWorkspace) changes.addWorkspace = draft.addWorkspace;
  if ("ws" in draft) changes.workspace = draft.ws;
  if (style === "journal" && link.address.trim()) {
    const both = link.kind === "both";
    changes.link = { address: link.address, title: link.title, ws: both || link.kind === "ws" ? space().id : null,
      ct: both || link.kind === "ct" ? container() : null };
  }
  try {
    if (Object.keys(changes).length) await send("apply", changes);
    // Applied. If only closing fails, a second try must not apply it again.
    draft = {};
    link.address = "";
    await send("close", { open });
  } catch (error) {
    toast(error.message);
    $("[name=address]")?.focus();
  } finally {
    sending = false;
  }
}
const skip = () => { if (!sending) send("close", {}); };
const skipButton = () => el("button", { class: "lnk", onclick: skip }, "Skip");

const switcher = () => el("div", { class: "styles", role: "group", "aria-label": "Style of this welcome" }, "Style",
  app.state.layouts.map(([id, label]) => el("button", { "aria-pressed": String(id === style), data: { key: "style-" + id },
    onclick: () => { if (id !== style) { wear(id); $(`[data-key="style-${id}"]`).focus(); } } }, label)));

// A row or grid of choices that work like native radio buttons.
function radios(label, items, current, choose, make, className) {
  const chosen = items.some(([id]) => id === current) ? current : items[0][0];
  const group = el("div", { class: className, role: "radiogroup", "aria-label": label }, items.map(item => {
    const node = make(item);
    node.setAttribute("role", "radio");
    node.setAttribute("aria-checked", String(item[0] === current));
    node.tabIndex = item[0] === chosen ? 0 : -1;
    node.dataset.key = label + item[0];
    node.addEventListener("click", () => {
      choose(item[0]);
      view.draw();
      $(`[data-key="${CSS.escape(label + item[0])}"]`)?.focus({ preventScroll: true });
    });
    return node;
  }));
  return radioKeys(group, node => node.click());
}

function addSpace() {
  const field = el("input", { value: draft.addWorkspace || "", maxlength: "40", placeholder: "Add another, if you like", "aria-label": "Name of a new workspace",
    onchange: () => {
      const name = field.value.trim();
      if (name) Object.assign(draft, { addWorkspace: name, ws: "new" });
      else if (draft.addWorkspace) { delete draft.addWorkspace; delete draft.ws; }
      view.draw();
    } });
  return el("label", { class: "addws" }, icon("plus"), field);
}
const chooseLook = id => { page = "site"; if (family(value("look")) !== id) set("look", id); };
const chooseSpace = id => { page = "site"; set("ws", id); };
const chooseTabs = id => { page = "site"; set("vertical", id === "side"); };

// ---- Lakeside: the sun comes up while you choose --------------------------------

function lakeside(root) {
  const card = el("div", { class: "card" }), box = el("div");
  const stage = el("div", { class: "stage ease" }, el("div", { class: "scene" }),
    el("section", { class: "first", "aria-label": "Welcome to Foxfold" }, card, el("div", { class: "pv" }, box)));
  root.append(stage);
  const paint = lakeScene(stage), preview = mini(box);
  const sunrise = () => paint({ height: [-1.2, 4, 11, 20, 26][step], x: innerWidth <= 860 ? .5 : [.07, .1, .13, .17, .21][step],
    y: [400, 300, 220, 150, 110][step], night: false });
  const option = ([, label, help], picture) => el("button", { class: "opt" }, picture, el("span", {}, label, help && el("small", {}, help)));
  const go = by => { step += by; page = step >= 3 ? newTab() === "home" ? "home" : "current" : "site"; draw(); $("h1", card).focus({ preventScroll: true }); };

  function question() {
    const look = value("look"), partner = PARTNER[family(look)], other = look === partner ? family(look) : partner;
    return [
      () => ["Tabs down the side?", "Foxfold gives Firefox’s vertical tabs their own workspaces.",
        radios("Tabs", [["side", "Down the side", "Needed for workspaces"], ["top", "Along the top", "As Firefox had them first"]],
          value("vertical") ? "side" : "top", chooseTabs, item => option(item), "opts")],
      () => ["Choose a view", "Change it whenever you like.",
        [radios("Look", LOOKS, family(look), chooseLook, item => option(item,
          el("i", { class: "sw sw-palette", data: { sineLook: item[0] } })), "opts two2"),
        partner && el("button", { class: "opt dark", data: { key: "dark" }, onclick: () => { set("look", other); draw(); $("[data-key=dark]").focus(); } },
          icon(isDark(other) ? "moon" : "sun"), (isDark(other) ? "Dark" : "Light") + " version")]],
      () => ["Try a workspace", value("vertical") ? "Each one keeps its own tabs. Switch here or in the little window."
        : "Each one keeps its own tabs. You’ll see them once tabs are down the side.",
      [radios("Workspace", spaces().map(item => [item.id, item.name]), space().id, chooseSpace,
        item => option(item, spaceIcon(spaces().find(({ id }) => id === item[0]))), "opts" + (spaces().length > 3 ? " two2" : "")), addSpace()]],
      () => ["What should a new tab show?", "Foxfold leaves yours alone unless you say otherwise.",
        [radios("New tab", newTabChoices("Foxfold’s Lakeside"), newTab(), setNewTab, item => option(item), "opts"),
          ownerNote() && el("p", { class: "own" }, ownerNote())]],
    ][step]();
  }

  function draw() {
    sunrise();
    dress("porcelain");
    const done = step === 4, row = text => el("li", {}, icon("check"), text);
    const button = (text, press, data) => el("button", { class: "btn", onclick: press, data }, text);
    if (done) {
      card.replaceChildren(el("div", { class: "hd" }), el("h1", { tabindex: "-1" }, "That’s everything"),
        el("ul", { class: "sum" }, row(value("vertical") ? "Tabs down the side" : "Tabs along the top"), row(lookName(value("look"))),
          draft.addWorkspace && row("A new workspace, " + draft.addWorkspace),
          row(newTab() === "home" ? "Foxfold’s New Tab, Lakeside" : newTab() === "off" ? "The New Tab Firefox had before" : "Your own New Tab, unchanged"),
          el("li", { class: "last" }, "Nothing has changed yet. Finish applies it, and Settings under Foxfold can change it later.")),
        el("div", { class: "ft" }, el("button", { class: "lnk", onclick: () => go(-1) }, "Back"),
          button("Finish", finish, { done: "" })));
    } else {
      const [title, text, body] = question();
      card.replaceChildren(el("div", { class: "hd" }, el("span", {}, step ? `${step + 1} of 4` : "Welcome to Foxfold"), skipButton()),
        el("div", {}, el("h1", { tabindex: "-1" }, title), el("p", {}, text)), el("div", {}, ...[body].flat().filter(Boolean)),
        el("div", { class: "ft" }, step ? el("button", { class: "lnk", onclick: () => go(-1) }, "Back") : switcher(), button("Next", () => go(1))));
    }
    preview.draw();
  }
  addEventListener("resize", sunrise);
  return { draw, stop() { preview.stop(); removeEventListener("resize", sunrise); } };
}

// ---- Switchboard: a few keys and one live window ---------------------------------

function switchboard(root) {
  const deck = el("div", { class: "deck" }), box = el("div"), foot = el("p");
  root.append(el("section", { class: "first", "aria-label": "Welcome to Foxfold" },
    el("div", { class: "words" }, el("div", { class: "hdr" }, el("div", {}, el("h1", {}, "Set up Foxfold in a few keys"),
      el("p", { class: "sub" }, "Press a key, or tap it, and watch the window.")), skipButton()), deck,
    el("div", { class: "end" }, foot, el("button", { class: "btn", onclick: finish, data: { done: "" } }, "Done", el("kbd", {}, "Enter")), switcher())),
    el("div", { class: "pv" }, box)));
  const preview = mini(box);

  const press = {
    v() { page = "site"; set("vertical", !value("vertical")); },
    t() {
      const at = LOOKS.findIndex(([id]) => id === family(value("look")));
      page = "site";
      set("look", LOOKS[(at + 1) % LOOKS.length][0]);
    },
    d() {
      const look = value("look"), partner = PARTNER[family(look)];
      if (partner) set("look", look === partner ? family(look) : partner);
    },
    n() { setNewTab(newTab() === "home" ? homeNow() ? "off" : "current" : "home"); },
  };
  function act(key) {
    if (/^[1-9]$/.test(key)) {
      const chosen = spaces()[key - 1];
      if (!chosen) return;
      if (!value("vertical")) set("vertical", true); // workspaces need the side
      chooseSpace(chosen.id);
    } else press[key]();
    // Enter means Done again after the keys, also when a style was clicked.
    if (document.activeElement?.closest(".styles")) document.activeElement.blur();
    draw();
    const cap = $(`[data-cap="${key}"]`, deck);
    cap?.classList.add("dn");
    setTimeout(() => cap?.classList.remove("dn"), 110);
  }

  function draw() {
    dress("graphite");
    const focused = document.activeElement?.dataset.cap, look = value("look"), home = newTab() === "home";
    const cap = (key, face, on, label) => el("button", { class: "cap" + (on ? " on" : ""), "aria-pressed": String(!!on), "aria-label": label,
      data: { cap: key }, onclick: () => act(key) }, face);
    const row = (caps, title, text, one) => el("div", { class: "act" + (one ? " one" : "") }, el("div", { class: "caps" }, caps), el("p", {}, el("b", {}, title), text));
    const shownSpaces = spaces().slice(0, 4), more = spaces().length > 4;
    deck.replaceChildren(
      row(cap("v", "V", value("vertical"), "V: tabs down the side"), value("vertical") ? "Tabs are down the side" : "Tabs down the side",
        value("vertical") ? "Press again to put them back on top." : "They’re along the top now. Workspaces need the side.", true),
      row([cap("t", "T", "look" in draft, "T: next look"), cap("d", el("span", {}, "D", icon(isDark(look) ? "moon" : "sun")), false, "D: light or dark")],
        lookName(look), "T for the next look, D for light or dark."),
      row(shownSpaces.map((item, i) => cap(String(i + 1), String(i + 1), value("vertical") && space().id === item.id, `${i + 1}: ${item.name}`)),
        space().name, value("vertical") ? `Each number is a workspace${more ? `, up to ${Math.min(9, spaces().length)}` : ""}. Later it’s Ctrl+Shift+1 to 9.`
          : "A number shows its workspace and moves tabs to the side.", shownSpaces.length === 1),
      row(cap("n", "N", home, "N: use Foxfold’s New Tab"), home ? "New tabs open the Switchboard" : newTab() === "off" ? "New tabs go back to what Firefox had" : "New tabs stay as you have them",
        ownerNote() || (home ? "Press again to keep yours." : "Press to use Foxfold’s instead."), true));
    if (focused) $(`[data-cap="${focused}"]`, deck)?.focus({ preventScroll: true });
    foot.textContent = "Nothing changes until Done. Undo any of it later in Settings, under Foxfold.";
    preview.draw();
  }
  function pressed(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const key = event.key.toLowerCase();
    if (/^([vtdn]|[1-9])$/.test(key)) { event.preventDefault(); act(key); }
    else if (key === "enter" && !event.target.closest?.("button")) finish();
  }
  addEventListener("keydown", pressed);
  return { draw, stop() { preview.stop(); removeEventListener("keydown", pressed); } };
}

// ---- Journal: every choice on one page ---------------------------------------------

const container = () => link.ct ?? (app.state.containers.find(({ id }) => id === space().ct) || app.state.containers[0])?.id ?? null;

function journal(root) {
  const box = el("div"), caption = el("p"), form = el("section", { class: "pg r" });
  root.append(el("section", { class: "first", "aria-label": "Welcome to Foxfold" }, el("div", { class: "book sw-palette", data: { sineLook: "copper-light" } },
    el("section", { class: "pg l" }, el("div", { class: "photo" }, box, caption)), form)));
  const preview = mini(box);
  const line = (text, ...body) => el("div", { class: "ln1" }, el("p", {}, text), ...body);
  const seg = (label, items, current, choose, face = () => null) => radios(label, items, current, choose,
    item => el("button", {}, face(item[0]), item[1]), "seg");

  function keep() {
    const address = el("input", { name: "address", value: link.address, placeholder: "a site you open every day", "aria-label": "Address to keep",
      inputmode: "url", autocomplete: "off", spellcheck: "false", oninput: () => { link.address = address.value; } });
    const boxes = app.state.containers, chosen = boxes.find(({ id }) => id === container());
    const kinds = [["all", "Everywhere"], chosen && ["ct", chosen.name + " container"], ["ws", space().name + " workspace"],
      chosen && ["both", `${space().name} + ${chosen.name}`]].filter(Boolean);
    if (chosen) form.style.setProperty("--cc", containerColor(chosen.id));
    const picker = boxes.length > 1 && el("select", { "aria-label": "Container for this shortcut",
      onchange: () => { link.ct = Number(picker.value); draw(); } }, boxes.map(({ id, name }) => el("option", { value: String(id), selected: id === container() }, id ? name + " container" : name)));
    return line("Keep", el("div", { class: "keep" }, address, el("span", {}, "for"), picker),
      radios("Where it shows", kinds, link.kind, id => { link.kind = id; }, item => el("button", { data: { kind: item[0] } }, item[1]), "pock"));
  }

  function draw() {
    dress(app.state.dark ? "copper" : "copper-light", "copper-light");
    const look = value("look"), partner = PARTNER[family(look)];
    form.replaceChildren(
      el("div", { class: "top2" }, el("div", {}, el("h1", {}, "This Firefox belongs to you"), el("p", { class: "tip" }, "Fill in what you like. Leave the rest.")), skipButton()),
      line("I keep my tabs", seg("Tabs", [["top", "along the top"], ["side", "down the side"]], value("vertical") ? "side" : "top", chooseTabs)),
      line("and I like them in", el("div", { class: "pair" }, seg("Look", LOOKS, family(look), chooseLook),
        partner && el("button", { class: "ib", "aria-pressed": String(isDark(look)), "aria-label": "Dark version", title: isDark(look) ? "Use the light version" : "Use the dark version",
          data: { key: "dark" }, onclick: () => { set("look", look === partner ? family(look) : partner); draw(); $("[data-key=dark]").focus(); } }, icon(isDark(look) ? "moon" : "sun")))),
      line("Right now I’m in", seg("Workspace", spaces().map(item => [item.id, item.name]), space().id, chooseSpace,
        id => spaceIcon(spaces().find(item => item.id === id))), addSpace()),
      keep(),
      line("A new tab opens", seg("New tab", newTabChoices("this journal").map(([id, label]) => [id, label[0].toLowerCase() + label.slice(1)]), newTab(), setNewTab),
        ownerNote() && el("p", { class: "tip" }, ownerNote())),
      el("div", { class: "fin" }, el("p", {}, "Nothing changes until you press the button. Settings, under Foxfold, has it all."),
        el("button", { class: "btn", onclick: finish, data: { done: "" } }, "That’s me")), switcher());
    caption.textContent = page === "home" ? "A new tab, as you asked" : value("vertical") ? `${space().name}, down the side`
      : "ws" in draft ? "Workspaces need tabs down the side" : "Your Firefox, so far";
    preview.draw();
  }
  return { draw, stop: preview.stop };
}

// ---- start --------------------------------------------------------------------------

const styles = { lakeside, switchboard, journal };
function wear(id) {
  if (draft.newTab === false) delete draft.newTab; // "before" only made sense for the other style
  style = id;
  view?.stop();
  $(".layout")?.remove();
  const root = el("div", { class: "layout " + id });
  document.body.append(root);
  page = draft.newTab ? "home" : "site";
  view = styles[id](root);
  view.draw();
}

addEventListener("keydown", event => {
  if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) skip();
});

send("state").then(state => {
  if (state.private) {
    document.body.className = "sw-palette";
    document.body.dataset.sineLook = "porcelain";
    document.body.append(el("main", { class: "note" }, el("h1", {}, "Not in private windows"), el("p", {}, "Open Welcome from a normal window.")));
    return;
  }
  app.state = state;
  wear(state.layout);
  document.body.dataset.ready = "true";
}, error => console.error("[Foxfold]", error));
