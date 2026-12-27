// Foxfold Home. Asks Firefox for the state once, then follows the updates it
// sends while this tab is in front, and draws the chosen layout.
import { $, el } from "./dom.mjs";
import { app, attempt, placesDialog, redrawDialog, send, settingsDialog, tickDialog } from "./app.mjs";
import { lakeside } from "./lakeside.mjs";
import { switchboard } from "./switchboard.mjs";
import { journal } from "./journal.mjs";

const layouts = { lakeside, switchboard, journal };
let layout = null, shownLayout = "", last = "", waiting = null;
const asked = new Set();

function note(title, text) {
  document.body.className = "sw-palette";
  document.body.dataset.sineLook = matchMedia("(prefers-color-scheme: dark)").matches ? "porcelain-dark" : "porcelain";
  document.body.replaceChildren(el("main", { class: "note" }, el("h1", {}, title), el("p", {}, text)));
}

// Only when Home isn't what new tabs open, or its data can't be changed.
function drawStrip() {
  const { active, enabled, owner, readOnly } = app.state;
  $(".strip")?.remove();
  const text = readOnly ? "Your shortcuts were saved by a newer Foxfold. Update Foxfold to change them."
    : active ? "" : enabled && owner ? `${owner} controls new tabs, so Foxfold Home waits. Turn that off to use Home.`
      : "This is a preview. New tabs still open what you had.";
  if (!text) return;
  document.body.prepend(el("div", { class: "strip", role: "note" }, el("span", {}, text),
    !readOnly && !enabled && el("button", { class: "btn", data: { key: "use" },
      onclick: () => attempt("setHome", { enabled: true, layout: app.state.layout }) }, "Use for new tabs")));
}

function draw() {
  if (app.hold) return;
  const { state } = app;
  if (shownLayout !== state.layout) {
    layout?.leave();
    $(".layout")?.remove();
    const root = el("div", { class: "layout " + state.layout });
    document.body.append(root);
    layout = layouts[state.layout](root);
    shownLayout = state.layout;
  }
  drawStrip();
  layout.draw();
  redrawDialog();
}
app.draw = draw;
app.release = () => { app.hold = false; draw(); };

async function take(state) {
  if (state.private) {
    note("Not in private windows", "Foxfold Home keeps your shortcuts and clocks out of private browsing.");
    return;
  }
  const text = JSON.stringify(state);
  if (text === last) return;
  last = text;
  app.state = state;
  draw();
  document.body.dataset.ready = "true";
  const missing = state.links.map(link => link.url).filter(url => !asked.has(url));
  if (!missing.length) return;
  for (const url of missing) asked.add(url);
  const icons = Object.entries(await send("icons", { urls: missing }).catch(() => ({})));
  for (const [url, icon] of icons) app.icons.set(url, icon);
  if (icons.length) draw();
}

// Everything that depends on the time, also in an open dialog. Leaves the
// search field, the list and the keyboard's place alone.
function tick() {
  if (!layout || app.hold) return;
  layout.tick();
  tickDialog();
}

// One wake-up a minute, on the minute, and none while the tab is hidden.
function wait() {
  clearTimeout(waiting);
  if (document.hidden) return;
  waiting = setTimeout(() => {
    tick();
    // Firefox only looks for new weather when a visible page asks.
    if (app.state?.places.some(place => place.weather)) refresh().catch(() => {});
    wait();
  }, 60_050 - Date.now() % 60_000);
}

const refresh = () => send("state").then(take);
addEventListener("foxfold-state", event => take(JSON.parse(event.detail)));
// Coming back: time has passed even if nothing else changed, so paint first
// and then ask Firefox for news.
function seen() {
  document.documentElement.toggleAttribute("data-away", document.hidden);
  wait();
  if (document.hidden) return;
  tick();
  refresh().catch(() => {});
}
document.documentElement.toggleAttribute("data-away", document.hidden);
document.addEventListener("visibilitychange", seen);
refresh().then(() => {
  wait();
  // Settings links straight to a dialog.
  if (app.state) ({ "#places": placesDialog, "#settings": settingsDialog })[location.hash]?.();
}, error => {
  console.error("[Foxfold]", error);
  note("Foxfold Home could not start", "Your shortcuts are safe. Restart Firefox, or turn Home off in Settings under Foxfold.");
});
