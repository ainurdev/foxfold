// Journal: an open book. The left page picks up real work and shows the clocks.
// On the right page a shortcut's place is where it shows: the right half is
// this container, the lower half this workspace.
import { $, $$, calm, drawing, el, icon, redraw, spaceIcon } from "./dom.mjs";
import { app, attempt, clock, containerColor, containerDot, containerName, credit, dress, kindHint, kindName, kinds,
  linkDialog, linkIcon, model, moreButton, moveLink, opens, placeNote, placesButton, scopeMarks, scopeName, scopeOf,
  settingsButton, shown, whyShown, format } from "./app.mjs";
import { symbols } from "chrome://sine-workspaces/content/src/symbols.sys.mjs";

// Reading order is the page's own: everywhere, container, workspace, both.
// Bit 1 is the right half, bit 2 the lower half.
const PAGE = ["all", "ct", "ws", "both"];
const PLATES = ["lake", "branch", "film", "map"];

// The same picture for a workspace every time: by its icon, else by its ID.
function plateOf({ id, icon: emoji }) {
  const name = symbols.get(emoji);
  if (name === "camera" || /[🎞🎬🎨🖼]/u.test(emoji)) return "film";
  if (/[🏔⛰🗺✈🧭🏕🚲🥾]/u.test(emoji)) return "map";
  if (name) return name === "globe" ? "lake" : "branch";
  return PLATES[[...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7) % PLATES.length];
}

function face(place) {
  const minutes = ((model.wallMinutes(place.tz, app.now()) % 1440) + 1440) % 1440, hours = minutes / 60;
  const day = model.isDay(place, app.now()), ink = day ? "#36271f" : "#f3e9dc";
  const point = (angle, radius) => `${(36 + radius * Math.sin(angle)).toFixed(2)} ${(36 - radius * Math.cos(angle)).toFixed(2)}`;
  const mark = i => `<path d="M${point(i * Math.PI / 6, i % 3 ? 28 : 26)}L${point(i * Math.PI / 6, 30)}" stroke="${ink}" stroke-width="${i % 3 ? 1.2 : 2.4}"/>`;
  return drawing(`<circle cx="36" cy="36" r="34" fill="${day ? "#fff6e6" : "#33404a"}" stroke="#a5592f" stroke-width="3.5"/>` +
    [...Array(12).keys()].map(mark).join("") +
    `<path d="M36 36L${point(hours % 12 * Math.PI / 6, 15)}" stroke="${ink}" stroke-width="4" stroke-linecap="round"/>` +
    `<path d="M36 36L${point(minutes % 60 * Math.PI / 30, 23)}" stroke="${ink}" stroke-width="2.5" stroke-linecap="round"/>` +
    '<circle cx="36" cy="36" r="3.4" fill="#d9764a"/>', { class: "face", attrs: 'viewBox="0 0 72 72"' });
}

export function journal(root) {
  const left = el("section", { class: "pg l" });
  const context = el("div"), plate = el("div", { class: "pl" }), dials = el("div", { class: "dials" });
  const thanks = el("p", { class: "tip" });
  left.append(context, plate, el("div", { class: "alm" }, el("div", { class: "ph" }, el("h2", {}, "Elsewhere"), placesButton()), dials, thanks));
  const spread = el("div", { class: "spread" });
  const right = el("section", { class: "pg r" }, el("div", { class: "ph" }, el("h2", {}, "Shortcuts"),
    el("button", { class: "btn", onclick: () => linkDialog({ kind: "ws" }) }, icon("plus"), "Save one"), settingsButton()),
    el("p", { class: "tip d", id: "tip" }, "Drag a ribbon to choose where it shows, or select it and use the arrow keys."), spread);
  const book = el("div", { class: "book sw-palette" }, left, right);
  root.append(el("main", {}, book));

  function drawContext() {
    const { ws, ct } = app.state;
    context.replaceChildren(
      el("h1", {}, format(model.systemZone(), { weekday: "long", day: "numeric", month: "long" }, Date.now())),
      el("p", { class: "ctx" }, spaceIcon(ws), ws.name, ct !== null && [containerDot(ct), containerName(ct)]));
  }

  // The tab used last in this workspace. Drawing it never wakes it.
  function drawPlate() {
    const { ws, resume } = app.state;
    const picture = el("img", { class: "art", src: `chrome://sine-workspaces/content/home/plate-${plateOf(ws)}.svg`, alt: "", draggable: "false" });
    redraw(plate, () => {
      if (!resume) {
        return el("div", { class: "plate" }, picture, el("span", {}, el("i", {}, el("b", {}, "Nothing to pick up yet"),
          el("small", {}, `The tab you used last in ${ws.name} waits here.`))));
      }
      const { nested, under, parked, loaded, title } = resume;
      const branch = nested ? `, with ${nested} nested ${nested === 1 ? "tab" : "tabs"}` : under ? `, under ${under}` : "";
      const note = parked ? `Parked branch, ${nested + 1} tabs` : (loaded ? "Open" : "Asleep") + branch;
      return el("button", { class: "plate", title: resume.url, data: { key: "resume" }, onclick: () => attempt("goTo", { id: resume.id }) },
        picture, el("span", {}, el("i", {}, el("b", {}, title), el("small", {}, note)), el("em", {}, parked ? "Unfold it" : "Pick it up")));
    });
  }

  function tick() {
    drawContext();
    dials.dataset.count = app.state.places.length;
    dials.replaceChildren(...app.state.places.map(place => {
      const note = placeNote(place);
      return el("div", { class: "dial", title: note.title }, face(place), el("div", {}, el("b", {}, place.name), el("span", { class: "t num" }, clock(place)),
        el("small", {}, note.icon && icon(note.icon), el("span", {}, note.text))));
    }));
    thanks.replaceChildren("These clocks are the same in every new tab. ", credit() || "");
  }

  function ribbon(entry) {
    const { link } = entry;
    return el("li", { class: "rib" + (app.fresh === link.id ? " land" : ""), data: { link: link.id } }, el("div", { class: "bd" },
      el("button", { class: "go", title: whyShown(entry), "aria-describedby": "tip", data: { key: "go-" + link.id }, ...opens(link),
        "aria-label": `${link.title}, shown ${model.kindOf(link) === "all" ? "everywhere" : "for " + scopeName(link)}` },
      linkIcon(link), el("span", {}, link.title)), moreButton(entry, "more2")));
  }

  function drawSpread() {
    const entries = shown(), sides = PAGE.filter(kind => kinds().includes(kind));
    spread.classList.toggle("flat", sides.length === 2);
    book.style.setProperty("--cc", app.state.ct === null ? "transparent" : containerColor(app.state.ct));
    redraw(spread, () => [sides.length > 2 && el("div", { class: "vel c" }), el("div", { class: "vel w" }), ...sides.map(kind => {
      const here = entries.filter(({ link }) => model.kindOf(link) === kind);
      return el("section", { class: "q", "aria-label": kindName(kind), data: { kind } },
        el("h3", {}, scopeMarks(scopeOf(kind)), kindName(kind)), el("p", {}, kindHint(kind)), el("ul", {}, here.map(ribbon)),
        el("button", { class: "put", data: { key: "put-" + kind }, onclick: () => linkDialog({ kind }) },
          icon("plus"), here.length ? "Add" : "Nothing here yet. Add one"));
    })]);
    app.fresh = null;
  }

  async function place(id, kind) {
    const link = app.state.links.find(item => item.id === id);
    if (!link || model.kindOf(link) === kind) return;
    await moveLink(link, kind);
    $(`[data-key="go-${CSS.escape(id)}"]`, spread)?.focus({ preventScroll: true });
  }

  // Arrows move a ribbon across the fold, like dragging it there.
  spread.addEventListener("keydown", event => {
    const id = event.target.closest(".go") && event.target.closest(".rib").dataset.link;
    const link = id && app.state.links.find(item => item.id === id);
    if (!link || !event.key.startsWith("Arrow") || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const at = PAGE.indexOf(model.kindOf(link));
    const next = PAGE[{ ArrowLeft: at & 2, ArrowRight: at | 1, ArrowUp: at & 1, ArrowDown: at | 2 }[event.key]];
    if (kinds().includes(next)) place(id, next);
  });

  // Dragging with a mouse or pen. On touch the menu moves a ribbon, so a swipe
  // still scrolls the page.
  let drag = null, dropped = false;
  spread.addEventListener("click", event => {
    if (!dropped) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  spread.addEventListener("pointerdown", event => {
    const rib = event.target.closest(".rib");
    if (!rib || event.button || event.pointerType === "touch" || event.target.closest(".more2")) return;
    const { left: x, top: y, width } = rib.getBoundingClientRect();
    drag = { rib, width, x: event.clientX, y: event.clientY, dx: event.clientX - x, dy: event.clientY - y, last: event.clientX };
  });
  function dragged(event) {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      app.hold = true; // no redraw under the pointer
      drag.ghost = drag.rib.cloneNode(true);
      drag.ghost.classList.add("ghost");
      drag.ghost.style.width = drag.width + "px";
      book.append(drag.ghost);
      drag.rib.classList.add("gone");
      document.body.style.userSelect = "none";
    }
    const lean = calm() ? 0 : Math.max(-5, Math.min(5, (event.clientX - drag.last) * .6)) - 1;
    drag.last = event.clientX;
    drag.ghost.style.transform = `translate(${event.clientX - drag.dx}px, ${event.clientY - drag.dy}px) rotate(${lean}deg)`;
    drag.over = document.elementsFromPoint(event.clientX, event.clientY).map(node => node.closest(".q")).find(Boolean);
    for (const side of $$(".q", spread)) side.classList.toggle("over", side === drag.over);
  }
  function finish(commit) {
    if (!drag) return;
    const { ghost, rib, over } = drag;
    drag = null;
    if (!ghost) return;
    ghost.remove();
    rib.classList.remove("gone");
    over?.classList.remove("over");
    document.body.style.userSelect = "";
    dropped = true; // the click that ends a drag is not a click on the link
    setTimeout(() => { dropped = false; });
    app.release();
    if (commit && over) place(rib.dataset.link, over.dataset.kind);
  }
  const drop = () => finish(true), cancel = () => finish(false);
  const escape = event => { if (event.key === "Escape") finish(false); };
  const listeners = [["pointermove", dragged], ["pointerup", drop], ["pointercancel", cancel], ["blur", cancel], ["keydown", escape]];
  for (const [type, listener] of listeners) addEventListener(type, listener);
  book.addEventListener("dragstart", event => event.preventDefault());

  function draw() {
    const { dark, tone } = app.state;
    const paper = tone.journal === "dark" ? "copper" : "copper-light";
    dress(dark ? "copper" : "copper-light", paper);
    book.dataset.sineLook = paper;
    tick();
    drawPlate();
    drawSpread();
  }
  return { draw, tick, leave() {
    cancel();
    for (const [type, listener] of listeners) removeEventListener(type, listener);
  } };
}
