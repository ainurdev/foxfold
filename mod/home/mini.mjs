// The small Firefox window in Welcome. It shows the choices made so far with
// this window's real workspaces and tab titles, and changes nothing itself.
import { $$, el, siteIcon, spaceIcon } from "./dom.mjs";

const picture = (id, file) => el("img", { data: { page: id }, src: `chrome://sine-workspaces/content/home/preview-${file}.svg`, alt: "" });
const place = (node, styles) => {
  for (const [name, value] of Object.entries(styles)) node.style.setProperty(name, typeof value === "number" ? value + "px" : value);
};

// `read()` gives { vertical, look, ws, spaces, page, layout }. `choose(id)` is
// called when a workspace is picked inside the preview.
export function miniWindow(box, read, choose) {
  const address = el("div", { class: "murl" }), name = el("b", { class: "mname" }), art = el("div", { class: "mart" });
  const side = el("div", { class: "mside" }, art, name);
  const home = picture("home", "lakeside");
  const page = el("div", { class: "mpage" }, picture("site", "site"), picture("current", "current"), home);
  const tabs = [0, 1, 2, 3].map(i => el("div", { class: "mt" + (i ? "" : " cur"), style: { "--i": String(i) } }));
  const dock = el("div", { class: "mdock", role: "group", "aria-label": "Workspaces in the preview" });
  const frame = el("div", { class: "mw sw-palette", role: "group", "aria-label": "Preview of your Firefox" }, address, side, page, ...tabs, dock);
  box.classList.add("mini");
  box.replaceChildren(frame);
  let lastSpace = null;

  function draw() {
    if (!box.clientWidth) return;
    const { vertical, look, ws, spaces, page: shown, layout } = read();
    const narrow = box.clientWidth < 470, width = narrow ? 380 : 640, height = narrow ? 300 : 430, scale = box.clientWidth / width;
    const family = look.split("-")[0], space = spaces.find(item => item.id === ws) || spaces[0];
    frame.dataset.sineLook = look;
    frame.classList.toggle("v", vertical);
    frame.classList.toggle("porc", family === "porcelain");
    place(frame, { width, height, transform: `scale(${scale})` });
    box.style.height = height * scale + "px";

    const sidebar = narrow ? 150 : 200, rail = family === "graphite" && vertical ? 36 : 0, landscape = family === "porcelain";
    place(address, { left: 10, top: vertical ? 8 : 42, width: width - 20 });
    address.textContent = shown === "site" ? "fieldnotes.example" : "Search or enter address";
    place(side, { left: 0, top: 42, width: sidebar, height: height - 42 });
    place(art, { left: 10, top: 2, width: sidebar - 14, height: 60, opacity: landscape ? "1" : "0" });
    place(name, { left: landscape ? 20 : rail + 14, top: landscape ? 10 : 4, width: sidebar - (landscape ? 30 : rail + 24) });
    name.textContent = space.name;

    const top = 42 + (landscape ? 72 : family === "copper" ? 64 : 30), left = rail + (rail ? 4 : 10), each = (width - 20) / 4;
    tabs.forEach((tab, i) => {
      place(tab, vertical ? { left, top: top + i * 31, width: sidebar - left - 4 } : { left: 10 + i * each, top: 8, width: each - 4 });
      const real = space.tabs[i];
      tab.replaceChildren(el("i", {}, ...(real ? [siteIcon("", real.icon, real.title), el("span", {}, real.title)]
        : [el("span", { class: "bar" })])));
      tab.classList.toggle("blank", !real);
    });

    // A sidebar this small has room for five workspaces around the chosen one.
    const at = spaces.indexOf(space), from = Math.max(0, Math.min(at - 2, spaces.length - 5));
    dock.replaceChildren(...spaces.slice(from, from + 5).map(item => {
      const button = el("button", { type: "button", "aria-label": item.name, title: item.name, "aria-pressed": String(item === space),
        onclick: () => choose(item.id) }, spaceIcon(item));
      place(button, { width: rail ? 30 : (sidebar - 20) / 5, height: rail ? 34 : 32 });
      return button;
    }));
    place(dock, rail ? { left: 3, top: 44, "flex-direction": "column" }
      : { left: 10, top: family === "copper" ? 68 : height - 40, "flex-direction": "row" });
    dock.hidden = !vertical;
    place(page, { left: vertical ? sidebar + 2 : 10, top: vertical ? 42 : 78,
      width: vertical ? width - sidebar - 12 : width - 20, height: vertical ? height - 52 : height - 88 });
    home.src = `chrome://sine-workspaces/content/home/preview-${layout}.svg`;
    for (const item of $$("[data-page]", page)) item.classList.toggle("on", item.dataset.page === shown);

    if (lastSpace !== null && lastSpace !== space.id) {
      frame.classList.remove("swap");
      frame.getBoundingClientRect(); // restart the slide
      frame.classList.add("swap");
    }
    lastSpace = space.id;
  }
  const watch = new ResizeObserver(draw);
  watch.observe(box);
  return { draw, stop: () => watch.disconnect() };
}
