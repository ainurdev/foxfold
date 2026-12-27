// Switchboard: one list of links, open tabs and parked branches to run from the
// keyboard, beside a board of every place a link can be saved for.
import { $, $$, drawing, el, icon, redraw, siteIcon, spaceIcon } from "./dom.mjs";
import { app, attempt, busy, clock, containerDot, containerName, containerOf, credit, dress, kindHint, kindName, kinds,
  linkDialog, linkIcon, model, moveLink, openLink, placeNote, placesButton, scopeMarks, scopeName, scopeOf, send,
  settingsButton, shown, spaceOf, whyShown } from "./app.mjs";

const RANK = { both: 3, ct: 2, ws: 1, all: 0 };
const jackId = ({ ws, ct }) => (ws ?? "*") + " " + (ct ?? "*");
const HOUR = 36e5;

export function switchboard(root) {
  let selected = 0, open = null, query = "", hover = null, place = null, rows = [], drawingList = false;
  let found = { query: "", tabs: [], parked: [] }, searching = Promise.resolve();

  const who = el("div", { class: "who" });
  const box = el("input", { type: "search", autocomplete: "off", spellcheck: "false", data: { key: "find" },
    placeholder: "Find a link, tab or parked branch", "aria-label": "Find a saved link, open tab or parked branch", oninput: search });
  const list = el("div", { class: "res", role: "group", "aria-label": "Links and tabs" });
  const why = el("p", { "aria-live": "polite" });
  const table = el("table", { class: "board" });
  const cord = drawing("<path/>", { class: "cord" });
  const days = el("div", { class: "day" });
  const keys = el("div", { class: "keys" }, [["↑↓", "Move"], ["Enter", "Open"], ["→", "Choose where it shows"],
    ["1–9", "Open directly"], ["/", "Find"]].map(([key, text]) => el("span", {}, el("kbd", {}, key), text)));
  root.append(el("main", {},
    el("div", { class: "main" }, who, el("label", { class: "find" }, icon("search"), box, el("kbd", {}, "/")), list),
    el("aside", { class: "side" },
      el("section", {}, el("h2", {}, "Where links show"), why, el("div", { class: "bw" }, el("div", { class: "bi" }, cord, table))),
      el("section", {}, el("div", { class: "sh" }, el("h2", {}, "Clocks and weather"), placesButton()), days)), keys));

  // ---- the list ----------------------------------------------------------------

  const hit = (...texts) => {
    const text = texts.join(" ").toLowerCase();
    return query.toLowerCase().split(/\s+/).every(word => text.includes(word));
  };
  const isLink = row => row.type === "link" || row.type === "else";

  function groups() {
    const { state } = app;
    if (place && !query) {
      return [["Saved for " + (model.kindOf(place) === "all" ? "everywhere" : scopeName(place)),
        state.links.filter(link => model.samePlace(link, place)).map(link => ({
          type: model.shows(link, state.ws.id, state.ct) ? "link" : "else", item: link, also: [] }))]];
    }
    const here = shown().sort((a, b) => RANK[model.kindOf(b.link)] - RANK[model.kindOf(a.link)]);
    const lost = new Set(model.orphanLinks(state.links, new Set(state.spaces.map(space => space.id)),
      state.ct === null ? { has: () => true } : new Set(state.containers.map(container => container.id))));
    const seen = new Set(here.map(({ link }) => link.url));
    const work = query ? found : state;
    return [
      [query ? "Saved here" : "Saved", here.filter(({ link }) => !query || hit(link.title, link.url))
        .map(({ link, also }) => ({ type: "link", item: link, also }))],
      ["Saved for other places", query ? state.links.filter(link => !seen.has(link.url) && !lost.has(link) &&
        !model.shows(link, state.ws.id, state.ct) && hit(link.title, link.url)).map(link => ({ type: "else", item: link, also: [] })) : []],
      [query ? "Open tabs" : "Open in " + state.ws.name, work.tabs.map(item => ({ type: "tab", item }))],
      ["Parked branches", work.parked.map(item => ({ type: "park", item }))],
    ].filter(([, items]) => items.length);
  }

  function search() {
    query = box.value.trim();
    selected = 0;
    open = null;
    drawList();
    if (!query) return;
    const asked = query;
    searching = send("find", { query: asked }).then(result => {
      if (asked !== query) return;
      found = { query: asked, ...result };
      drawList();
    }, () => {});
  }

  function highlight(text) {
    const word = query.split(/\s+/)[0], at = word ? text.toLowerCase().indexOf(word.toLowerCase()) : -1;
    return at < 0 ? [text] : [text.slice(0, at), el("mark", {}, text.slice(at, at + word.length)), text.slice(at + word.length)];
  }

  function details({ type, item, also }) {
    if (type === "park") return `${item.nested + 1} tabs, ${item.asleep} asleep`;
    const more = type === "tab" && (item.loaded ? "" : ", asleep");
    return model.shortAddress(item.url) + (more || "") +
      (also?.length ? ", also saved for " + also.map(link => model.kindOf(link) === "all" ? "everywhere" : scopeName(link)).join(", ") : "");
  }

  function drawRow(row, i) {
    const { type, item } = row, link = isLink(row);
    const scope = link ? item : { ws: item.ws, ct: type === "tab" ? item.ct || null : null };
    const title = !link ? item.url : type === "else" ? `Saved for ${scopeName(item)}, not for this tab. It opens here.` : whyShown({ link: item, also: row.also });
    const name = model.kindOf(scope) === "ws" ? spaceOf(scope.ws)?.name || "Removed workspace" : scopeName(scope);
    const node = el("div", { class: `row${i === selected ? " on" : ""}${type === "else" ? " other" : ""}${link && app.fresh === item.id ? " fresh" : ""}`,
      title, data: { i: String(i) }, onauxclick: event => { if (link && event.button === 1) openLink(item, event); } },
      el("span", { class: "k num" }, i < 9 && !query ? String(i + 1) : ""),
      type === "park" ? icon("branch") : link ? linkIcon(item) : siteIcon(item.url, item.icon, item.title),
      el("button", { class: "ti", tabindex: i === selected ? "0" : "-1", data: { key: `row-${type}-${item.id}` } },
        el("b", {}, highlight(item.title)), el("small", {}, details(row))),
      el("span", { class: "tag" }, scopeMarks(scope), el("span", {}, name)),
      link ? el("button", { class: "ex", tabindex: "-1", "aria-expanded": String(open === item.id), title: "Where it shows",
        "aria-label": `Where ${item.title} shows` }, icon("more")) : el("span"));
    return link && open === item.id ? [node, plugs(item)] : node;
  }

  const plugs = link => el("div", { class: "plugs", role: "radiogroup", "aria-label": `Where ${link.title} shows` },
    kinds().map((kind, i) => el("button", { role: "radio", title: kindHint(kind), onclick: () => plug(link, kind),
      "aria-checked": String(model.samePlace(link, scopeOf(kind))) }, el("kbd", {}, String(i + 1)), kindName(kind))),
    el("button", { class: "ed", onclick: () => linkDialog({ link }) }, "Edit or remove"));

  function drawList() {
    const parts = groups();
    rows = parts.flatMap(([, items]) => items);
    selected = Math.max(0, Math.min(selected, rows.length - 1));
    let i = 0;
    drawingList = true; // focus put back on a row must not select that row
    redraw(list, () => {
      const nodes = parts.flatMap(([title, items]) => [el("h2", {}, title), ...items.flatMap(row => drawRow(row, i++))]);
      if (place && !query) {
        if (!rows.length) nodes.push(el("p", { class: "empty" }, `Nothing is saved just for ${scopeName(place).toLowerCase() === "everywhere" ? "everywhere" : scopeName(place)}.`));
        nodes.push(el("button", { class: "lnk", data: { key: "back" }, onclick: () => choosePlace(place) }, "Back to this tab’s list"));
      } else if (query && !rows.length) {
        nodes.push(el("p", { class: "empty" }, `Nothing matches “${query}”.`),
          el("button", { class: "lnk", onclick: () => attempt("addressBar") }, "Search the web in the address bar"));
      } else if (!query && !shown().length) {
        nodes.unshift(el("p", { class: "empty" }, "No links yet. Save one here, for every tab or just for this workspace."),
          el("button", { class: "lnk", data: { key: "first" }, onclick: () => linkDialog() }, "Save your first link"));
      }
      return nodes;
    });
    drawingList = false;
    app.fresh = null;
    light();
  }

  function mark() {
    $$(".row", list).forEach((row, i) => {
      row.classList.toggle("on", i === selected);
      $(".ti", row).tabIndex = i === selected ? 0 : -1;
    });
    light();
  }

  function focusRow() {
    const button = $(`[data-i="${selected}"] .ti`, list);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }

  function expand(id) {
    open = open === id ? null : id;
    drawList();
    if (open) ($(".plugs [aria-checked=true]", list) || $(".plugs button", list))?.focus({ preventScroll: true });
  }

  async function plug(link, kind) {
    open = null;
    drawList();
    focusRow();
    await moveLink(link, kind);
  }

  const run = (row, event) => row && (isLink(row) ? openLink(row.item, event) : attempt("goTo", { id: row.item.id }));

  list.addEventListener("click", event => {
    const row = event.target.closest(".row");
    if (!row) return;
    selected = Number(row.dataset.i);
    if (event.target.closest(".ex")) return expand(rows[selected].item.id);
    mark();
    run(rows[selected], event);
  });
  list.addEventListener("focusin", event => {
    const row = event.target.closest(".ti")?.parentNode;
    if (row && !drawingList && Number(row.dataset.i) !== selected) {
      selected = Number(row.dataset.i);
      mark();
    }
  });
  list.addEventListener("pointerover", event => {
    const row = rows[event.target.closest(".row")?.dataset.i];
    hover = row && isLink(row) ? row.item : null;
    light();
  });
  list.addEventListener("pointerleave", () => { hover = null; light(); });

  // ---- the board -----------------------------------------------------------------

  // Choosing a place lists what is saved there. It never opens a tab.
  function choosePlace(scope) {
    place = place && model.samePlace(place, scope) ? null : scope;
    selected = 0;
    open = null;
    query = box.value = "";
    drawList();
    drawBoard();
  }

  function jack(scope, content, className = "") {
    const { state } = app;
    const count = state.links.filter(link => model.samePlace(link, scope)).length;
    const total = content.length ? el("b", {}, String(count)) : count ? el("b", {}, String(count)) : el("i", { class: "hole" });
    return el("button", { class: `jack ${className}${model.shows(scope, state.ws.id, state.ct) ? " lit" : ""}`,
      data: { jack: jackId(scope), key: "jack-" + jackId(scope) }, "aria-pressed": String(!!place && model.samePlace(place, scope)),
      "aria-label": `${scopeName(scope)}: ${count} saved. Show them.`, title: scopeName(scope), onclick: () => choosePlace(scope) }, content, total);
  }

  function drawBoard() {
    const { state } = app, columns = state.containers;
    table.classList.toggle("narrow", !columns.length);
    table.style.setProperty("--columns", columns.length);
    redraw(table, () => [
      el("colgroup", {}, el("col", { class: "a" }), columns.map(() => el("col"))),
      el("thead", {}, el("tr", {}, el("td", {}, jack({ ws: null, ct: null }, [el("span", {}, "Everywhere")], "all")),
        columns.map(({ id, name }) => el("th", { scope: "col" }, jack({ ws: null, ct: id }, [containerDot(id), el("span", {}, id ? name : "None")]))))),
      el("tbody", {}, state.spaces.map(space => el("tr", {}, el("th", { scope: "row" }, jack({ ws: space.id, ct: null }, [el("span", {}, space.name)])),
        columns.map(({ id }) => el("td", {}, jack({ ws: space.id, ct: id }, [])))))),
    ]);
    light();
    drawCord();
  }

  // The accent line that ties the lit places together, around the gaps.
  function drawCord() {
    const { ws, ct } = app.state, area = cord.getBoundingClientRect();
    const spot = scope => {
      const r = $(`[data-jack="${CSS.escape(jackId(scope))}"]`, table)?.getBoundingClientRect();
      return r && { l: r.left - area.left, r: r.right - area.left, t: r.top - area.top, b: r.bottom - area.top,
        x: (r.left + r.right) / 2 - area.left, y: (r.top + r.bottom) / 2 - area.top };
    };
    const all = spot({ ws: null, ct: null }), row = spot({ ws: ws.id, ct: null });
    const column = ct !== null && spot({ ws: null, ct }), both = ct !== null && spot({ ws: ws.id, ct });
    let line = all && row ? `M${all.l} ${all.y}h-3V${row.y}h3` : "";
    if (line && column && both) {
      line += `M${all.x} ${all.t}v-3H${column.x}v3M${row.x} ${row.b}v2.5H${both.x}v-2.5M${column.r} ${column.y}h2.5V${both.y}h-2.5`;
    }
    $("path", cord).setAttribute("d", line);
  }

  function light() {
    const row = rows[selected], link = hover || (row && isLink(row) ? row.item : null);
    $$(".jack.hot", table).forEach(node => node.classList.remove("hot"));
    const lit = kinds().length === 4 ? "four" : "two";
    if (!link) {
      why.textContent = `This tab shows links from the ${lit} lit places.`;
      return;
    }
    $(`[data-jack="${CSS.escape(jackId(link))}"]`, table)?.classList.add("hot");
    why.textContent = model.shows(link, app.state.ws.id, app.state.ct)
      ? `${link.title} is saved for ${model.kindOf(link) === "all" ? "everywhere" : scopeName(link)}. This tab shows all ${lit} lit places.`
      : `${link.title} is saved for ${scopeName(link)}, so it isn’t in this tab’s list.`;
  }

  // ---- the daylight bars -----------------------------------------------------------

  // A day from six hours ago to eighteen hours ahead, "now" in the same spot.
  function drawDays() {
    days.classList.toggle("h12", app.state.h12);
    const now = Date.now(), from = now - 6 * HOUR, at = time => (time - from) / (24 * HOUR) * 100;
    redraw(days, () => [...app.state.places.map(item => {
      const light = [];
      for (const day of [-1, 0, 1]) {
        const { half, rise, set } = model.solar(item, now + day * 24 * HOUR);
        if (half >= 180) light.push([0, 100]);
        else if (half > 0) light.push([Math.max(0, at(rise)), Math.min(100, at(set))]);
      }
      const left = 1440 - (((model.wallMinutes(item.tz, now) % 1440) + 1440) % 1440);
      const midnight = at(now + left * 6e4), note = placeNote(item);
      const known = item.exact || item.lat !== 0;
      return el("div", { class: "dr" }, el("b", { title: item.name }, item.name), el("span", { class: "t num" }, clock(item)),
        el("span", { class: "bar24", role: "img", "aria-label": known ? model.isDay(item, now) ? "Daylight now" : "Dark now" : "" },
          known && light.filter(([a, b]) => b > a).map(([a, b]) => el("i", { style: { left: a + "%", width: b - a + "%" } })),
          el("u", { style: { left: (midnight > 100 ? midnight - 100 : midnight) + "%" } })),
        el("small", { title: note.title }, note.icon && icon(note.icon), el("span", {}, note.text)));
    }),
    el("div", { class: "axis", "aria-hidden": "true" }, el("span", {}, [["Now", 25], ["+9 h", 62.5], ["+16 h", 92]].map(([text, left]) =>
      el("em", { style: { left: left + "%" } }, text)))),
    el("p", { class: "legend" }, "Yellow is daylight, the gap is midnight. ", credit())]);
  }

  // ---- keys -------------------------------------------------------------------------

  // Only while the page itself has focus. The address bar keeps its own keys.
  async function pressed(event) {
    if (busy() || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, target } = event, typing = target === box, options = target.closest?.(".plugs");
    const stop = () => event.preventDefault();
    if (options) {
      const buttons = $$("button", options), at = buttons.indexOf(target);
      const link = app.state.links.find(item => item.id === open), kind = /^[1-4]$/.test(key) && kinds()[key - 1];
      if (kind) { stop(); plug(link, kind); }
      else if (key === "Escape" || (key === "ArrowLeft" && at === 0)) { stop(); open = null; drawList(); focusRow(); }
      else if (key.startsWith("Arrow")) {
        stop();
        buttons[(at + (/Right|Down/.test(key) ? 1 : -1) + buttons.length) % buttons.length].focus();
      }
      return;
    }
    if (key === "/" && !typing) { stop(); box.focus(); return; }
    if (target.closest?.(".side, .who, .lnk, .strip")) return;
    if (key === "ArrowDown" || key === "ArrowUp") {
      stop();
      if (!rows.length) return;
      if (target !== document.body) selected = (selected + (key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      mark();
      if (typing) $(`[data-i="${selected}"]`, list).scrollIntoView({ block: "nearest" });
      else focusRow();
    } else if (key === "Enter" && typing) {
      stop();
      const asked = query;
      if (asked && !rows.length) await searching;
      if (asked === query) run(rows[selected]);
    } else if (key === "ArrowRight" && (!typing || (query && box.selectionStart === box.value.length))) {
      const row = rows[selected];
      if (row && isLink(row)) { stop(); open = null; expand(row.item.id); }
    } else if (key === "Escape" && (query || typing || place)) {
      place = null;
      query = box.value = "";
      selected = 0;
      drawList();
      drawBoard();
      focusRow();
    } else if (!typing && /^[1-9]$/.test(key) && !query && rows[key - 1]) {
      stop();
      selected = key - 1;
      mark();
      focusRow();
      run(rows[selected]);
    } else if (!typing && key.length === 1 && /[\p{L}]/u.test(key)) box.focus();
  }
  addEventListener("keydown", pressed);
  // Follows the table through resizes and late fonts.
  const watch = new ResizeObserver(drawCord);
  watch.observe(table);

  function draw() {
    const { ws, ct, tone, dark } = app.state;
    dress((tone.switchboard === "auto" ? dark : tone.switchboard === "dark") ? "graphite" : "graphite-light");
    if (place && ((place.ws && !spaceOf(place.ws)) || (place.ct && !containerOf(place.ct)))) place = null;
    redraw(who, () => [el("h1", {}, spaceIcon(ws), ws.name), ct !== null && el("span", { class: "ct" }, containerDot(ct), containerName(ct)),
      el("button", { class: "btn", data: { key: "new" }, onclick: () => linkDialog({ kind: "ws" }) }, icon("plus"), "Save a link"), settingsButton()]);
    drawList();
    drawBoard();
    drawDays();
  }
  return { draw, tick: drawDays, leave() { removeEventListener("keydown", pressed); watch.disconnect(); } };
}
