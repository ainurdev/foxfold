// Lakeside: the sky of the chosen city, its time, the other cities and the
// shortcuts grouped by where they show.
import { el, icon, redraw, spaceIcon } from "./dom.mjs";
import { app, clock, containerDot, containerName, credit, dress, kindHint, kindName, kinds, linkDialog, linkIcon,
  longDate, mainPlace, model, moreButton, opens, placeNote, placesButton, placesDialog, scopeMarks, scopeOf, attempt,
  settingsButton, shown, weatherOf, whyShown } from "./app.mjs";
import { lakeScene, sceneHeight } from "./lake-scene.mjs";

const HALF_DAY = 720;

export function lakeside(root) {
  const scene = el("div", { class: "scene" });
  const orb = el("div", { class: "grab", "aria-hidden": "true" });
  const top = el("div", { class: "top" }), now = el("div", { class: "now" });
  const cities = el("div", { class: "cs", role: "group", "aria-label": "Cities. The lake follows the chosen one." });
  const docks = el("div", { class: "docks" }), foot = el("div", { class: "foot" });
  const slider = el("input", { type: "range", id: "ahead", min: String(-HALF_DAY), max: String(HALF_DAY), step: "15", value: "0",
    oninput: () => travel(Number(slider.value)) });
  const label = el("label", { for: "ahead" });
  const back = el("button", { class: "lnk", onclick: () => { stage.classList.add("ease"); travel(0); slider.focus(); } }, "Now");
  const shore = el("div", { class: "shore" },
    el("div", { class: "cities pan" }, cities, el("span", { class: "edit" }, placesButton()),
      el("div", { class: "ahead" }, label, back, slider),
      el("button", { class: "lnk edc", onclick: placesDialog }, "Edit cities and weather")), docks, foot);
  const main = el("main", {}, top, now, shore);
  const stage = el("div", { class: "stage" }, scene, orb, main);
  root.append(stage);
  const paint = lakeScene(stage);

  // Four groups in one row, else two by two. The drawing ends where the
  // controls begin, so they never cover the boat and the fox.
  function fit() {
    docks.classList.remove("pairs");
    const rows = new Set([...docks.children].map(node => node.offsetTop));
    docks.classList.toggle("pairs", rows.size > 1);
    scene.style.height = sceneHeight(stage.clientWidth, shore.offsetTop) + "px";
    follow();
  }

  // Place the sun or moon where the chosen city sees it.
  function follow() {
    const place = mainPlace(), tone = app.state.tone.lakeside;
    const sun = model.solar(place, app.now());
    const height = tone === "light" ? Math.max(sun.alt, 24) : tone === "dark" ? Math.min(sun.alt, -16) : sun.alt;
    const night = height < -2.5;
    const share = (from, half) => half > 1 && half < 179 ? (from + half) / (2 * half) : .5;
    const across = night ? Math.max(0, Math.min(1, share(((sun.hour + 360) % 360) - 180, 180 - sun.half)))
      : Math.max(-.04, Math.min(1.04, share(sun.hour, sun.half)));
    const y = night ? 250 - 110 * Math.sin(Math.PI * across)
      : height > 0 ? 390 - Math.sqrt(height / 60) * 340 : 390 - height * 26;
    const narrow = innerWidth <= 860;
    const at = paint({ height, night, y, x: narrow ? .66 + across * .3 : .46 + across * .46, weather: weatherOf(place)?.scene });
    orb.style.transform = `translate(${at.x}px, ${at.y}px)`;
    dress(at.dark ? "porcelain-dark" : "porcelain");
  }

  function times() {
    const place = mainPlace(), at = app.now(), reading = weatherOf(place), sun = model.solar(place, at);
    const [sunName, sunAt] = sun.alt > -.833 ? ["Sunset", sun.set] : ["Sunrise", sun.hour < 0 ? sun.rise : sun.rise + 864e5];
    const parts = clock(place).match(/^(.*\d)(\s*\D+)?$/) || [null, clock(place)];
    now.replaceChildren(
      el("time", {}, parts[1], parts[2] && el("small", {}, parts[2].trim())),
      el("p", {}, el("b", {}, place.name), ", " + longDate(place)),
      el("p", { title: reading?.title }, [reading && reading.text[0].toUpperCase() + reading.text.slice(1) + (reading.stale ? ", earlier" : ""),
        (place.exact || place.lat) && sun.half > 1 && sun.half < 179 && `${sunName} ${clock(place, sunAt)}`].filter(Boolean).join(". ")));
    redraw(cities, () => app.state.places.map(item => {
      const note = placeNote(item);
      return el("button", { class: "city", title: note.title, "aria-pressed": String(item.id === place.id), data: { key: "city-" + item.id },
        onclick: () => { stage.classList.add("ease"); attempt("editPlace", { id: item.id, main: true }); } },
      el("i", { class: model.isDay(item, at) ? "" : "n" }), el("b", {}, el("span", {}, item.name), el("span", { class: "num" }, clock(item))),
      el("small", {}, note.text));
    }));
    const far = Math.abs(app.shift), hours = Math.floor(far / 60);
    const span = [hours && hours + " h", far % 60 && (far % 60) + " min"].filter(Boolean).join(" ");
    const text = app.shift ? app.shift > 0 ? "In " + span : span + " ago" : "Right now";
    label.textContent = app.shift ? text : "Drag to compare times";
    slider.setAttribute("aria-valuetext", text);
    slider.setAttribute("aria-label", "Compare times, from 12 hours ago to 12 hours ahead");
    back.hidden = !app.shift;
    foot.replaceChildren(...[credit()].filter(Boolean));
    follow();
  }

  function travel(minutes) {
    app.shift = Math.max(-HALF_DAY, Math.min(HALF_DAY, minutes));
    slider.value = app.shift;
    times();
  }

  // Pulling the sun or moon along the sky is the same as the slider.
  let pull = null;
  orb.addEventListener("pointerdown", event => {
    pull = { x: event.clientX, shift: app.shift };
    orb.setPointerCapture(event.pointerId);
    stage.classList.remove("ease");
  });
  orb.addEventListener("pointermove", event => {
    if (!pull) return;
    const { half } = model.solar(mainPlace(), app.now());
    const minutes = Math.max(60, (stage.classList.contains("night") ? 180 - half : half) * 8);
    const width = innerWidth * (innerWidth <= 860 ? .3 : .46);
    travel(Math.round((pull.shift + (event.clientX - pull.x) / width * minutes) / 5) * 5);
  });
  for (const type of ["pointerup", "pointercancel"]) orb.addEventListener(type, () => { pull = null; });
  slider.addEventListener("pointerdown", () => stage.classList.remove("ease"));

  const addButton = (kind, className) => el("button", { class: className, "aria-label": "Save a shortcut for " + kindName(kind),
    title: "Save a shortcut here", data: { key: "add-" + kind }, onclick: () => linkDialog({ kind }) }, icon("plus"));
  const dock = (kind, entries) => el("section", { class: "dock pan", "aria-label": kindName(kind), data: { kind },
    style: { "--n": String(Math.max(2, entries.length)) } },
    el("div", { class: "dh" }, el("h2", { title: kindHint(kind) }, scopeMarks(scopeOf(kind)), el("span", {}, kindName(kind))),
      !!entries.length && addButton(kind, "addh")),
    el("ul", {}, entries.map(entry => el("li", { class: "tile" + (app.fresh === entry.link.id ? " fresh" : "") },
      el("button", { class: "go", title: whyShown(entry), data: { key: "go-" + entry.link.id }, ...opens(entry.link) },
        linkIcon(entry.link), el("span", {}, entry.link.title)), moreButton(entry, "more"))),
      !entries.length && el("li", {}, addButton(kind, "addt")),
      !entries.length && el("li", { class: "none" }, app.state.links.length ? "Nothing here yet" : kind === "all"
        ? "Save a site you open every day" : kindHint(kind))));

  function draw() {
    const { ws, ct } = app.state;
    redraw(top, () => [el("h1", {}, spaceIcon(ws), ws.name),
      ct !== null && el("span", { class: "ct" }, containerDot(ct), containerName(ct)), settingsButton()]);
    times();
    const entries = shown();
    redraw(docks, () => kinds().map(kind => dock(kind, entries.filter(entry => model.kindOf(entry.link) === kind))));
    app.fresh = null;
    fit();
  }

  // Also after a font loads or a row wraps.
  const watch = new ResizeObserver(() => { stage.classList.remove("ease"); fit(); });
  watch.observe(stage);
  watch.observe(shore);
  return { draw, tick: times, leave() { app.shift = 0; watch.disconnect(); } };
}
