// Small helpers to build the Foxfold pages. Text from tabs, bookmarks and
// workspaces only ever becomes text nodes or plain attributes here.
import { icons as sidebarIcons, symbols } from "chrome://sine-workspaces/content/src/symbols.sys.mjs";

const SVG = "http://www.w3.org/2000/svg";

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// el("button", { class: "btn", onclick, data: { id }, style: { "--c": color } }, "Text", child)
export function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "data") Object.assign(node.dataset, value);
    else if (key === "style") for (const [name, part] of Object.entries(value)) node.style.setProperty(name, part);
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value !== "string") node[key] = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return node;
}

// Only for drawings written in this folder. Never pass data in here.
export function drawing(markup, options = {}) {
  const parsed = new DOMParser().parseFromString(`<svg xmlns="${SVG}" ${options.attrs || ""}>${markup}</svg>`, "image/svg+xml");
  const node = document.importNode(parsed.documentElement, true);
  if (options.class) node.setAttribute("class", options.class);
  node.setAttribute("aria-hidden", "true");
  return node;
}

const icons = {
  ...sidebarIcons,
  peaks: "M2 19 9 6l4 7 2.500-4L22 19zM6.800 10.500 9 12l2-1.800",
  cloud: "M7 18a4.500 4.500 0 0 1-.5-9A6 6 0 0 1 18 10a4 4 0 0 1 0 8z",
  rain: "M7 14a4 4 0 0 1-.5-7.900A6 6 0 0 1 18 7a3.600 3.600 0 0 1 0 7zM8 17l-1 3m6-3-1 3m6-3-1 3",
  snow: "M7 14a4 4 0 0 1-.5-7.900A6 6 0 0 1 18 7a3.600 3.600 0 0 1 0 7zM8 18h.1m4 2h.1m4-2h.1",
  storm: "M7 14a4 4 0 0 1-.5-7.900A6 6 0 0 1 18 7a3.600 3.600 0 0 1 0 7zM13 12l-3 5h4l-3 5",
  fog: "M7 13a4 4 0 0 1-.5-7.900A6 6 0 0 1 18 6a3.600 3.600 0 0 1 0 7zM5 17h14M8 21h9",
  branch: "M6 3v18M6 9h12M6 17h12",
  check: "M5 13l4 4L19 7",
  close: "M6 6l12 12M18 6 6 18",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  sliders: "M4 7h9m5 0h2M4 17h2m5 0h9M18 7a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0M11 17a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0",
};

export function icon(name, className = "") {
  const node = document.createElementNS(SVG, "svg");
  node.setAttribute("viewBox", "0 0 24 24");
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("class", "ln " + (name === "more" || name === "menu" ? "dots " : "") + className);
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", icons[name] || icons.globe);
  node.append(path);
  return node;
}

// The workspace's own emoji, or the line icon the sidebar shows for it.
export function spaceIcon(space) {
  const name = symbols.get(space.icon);
  return name ? icon(name) : el("span", { class: "emoji", "aria-hidden": "true" }, space.icon);
}

// Firefox's icon for a site, or a colored initial like on a sleeping tab. A page
// without a site, such as about:license, takes both from its title.
export function siteIcon(url, src, title = "") {
  if (src) return el("img", { class: "fav", src, alt: "", draggable: "false" });
  let host = "";
  try {
    host = new URL(url).host.replace(/^www\./, "");
  } catch {}
  const name = host || title;
  const hue = [...name].reduce((n, char) => (n * 31 + char.charCodeAt(0)) % 360, 0);
  return el("span", { class: "fav initial", "aria-hidden": "true", style: { "--hue": String(hue) } },
    el("b", {}, name.replace(/[^\p{L}\p{N}]/gu, "")[0]?.toUpperCase() || "•"));
}

// Rebuild part of the page without losing the keyboard's place in it.
export function redraw(root, build) {
  const key = root.contains(document.activeElement) && document.activeElement.dataset.key;
  root.replaceChildren(...[build()].flat().filter(Boolean));
  if (key) $(`[data-key="${CSS.escape(key)}"]`, root)?.focus({ preventScroll: true });
}

// Arrow keys inside a radio group, as in any native one.
export function radioKeys(group, choose) {
  group.addEventListener("keydown", event => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const items = $$('[role="radio"]', group);
    const at = items.indexOf(event.target);
    if (!step || at < 0) return;
    event.preventDefault();
    event.stopPropagation();
    choose(items[(at + step + items.length) % items.length]);
  });
  return group;
}

export const wide = () => window.innerWidth > 860;
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
