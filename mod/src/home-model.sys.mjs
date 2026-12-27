// The rules behind Foxfold Home, without a browser: addresses, who sees which
// shortcut, places, clocks and the sun. The page, the browser side and
// tests/home-model.mjs all import this file, so it must not touch Firefox APIs.
import { CITIES } from "./home-places.sys.mjs";

export const LAYOUTS = [["lakeside", "Lakeside"], ["switchboard", "Switchboard"], ["journal", "Journal"]];
export const TONES = ["auto", "light", "dark"];
export const MAX_PLACES = 6;
export const MAX_LINKS = 1000;
export const VERSION = 1;

// Only a suggestion until the user picks a layout. Never save it for them.
export function suggestedLayout(look) {
  if (look.startsWith("graphite")) return "switchboard";
  return look.startsWith("copper") ? "journal" : "lakeside";
}

// ---- shortcuts ---------------------------------------------------------------

// The address to save, or null. Only web pages qualify: a shortcut must never
// become a script, a browser page or a local file. Keeps the scheme, the case
// of the path, the query and the fragment.
export function parseAddress(text) {
  text = String(text ?? "").trim();
  if (!text || text.length > 4096 || /\s/.test(text)) return null;
  const typed = /^https?:\/\//i.test(text);
  // "localhost:3000" is a host and a port, not a scheme.
  if (!typed && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return null;
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(?=[:/?#]|$)/i.test(text);
  try {
    const url = new URL(typed ? text : (local ? "http://" : "https://") + text);
    if (!url.hostname || (!typed && !local && !/[.:]/.test(url.hostname))) return null;
    return url.href;
  } catch {
    return null;
  }
}

// What a person reads on a row. The full address stays in the data.
export function shortAddress(url) {
  try {
    const { host, pathname, search, hash, protocol } = new URL(url);
    const tail = (pathname + search + hash).replace(/^\/$/, "");
    let path = tail;
    try {
      path = decodeURI(tail);
    } catch {}
    return (protocol === "http:" ? "http://" : "") + host.replace(/^www\./, "") + path;
  } catch {
    return "";
  }
}

// A link lives everywhere, in one workspace, in one container or in the exact
// pair. `ct: 0` means tabs without a container. `null` means any.
export const KINDS = ["all", "ws", "ct", "both"];
const RANK = { all: 0, ws: 1, ct: 2, both: 3 };
export const kindOf = ({ ws, ct }) => ws != null ? (ct != null ? "both" : "ws") : ct != null ? "ct" : "all";
export const shows = (link, ws, ct) => (link.ws == null || link.ws === ws) && (link.ct == null || link.ct === ct);
export const samePlace = (a, b) => a.ws === b.ws && a.ct === b.ct;

// Links for one tab. An address saved for several places that apply shows once,
// for the most specific place. `also` lists the others.
export function visibleLinks(links, ws, ct) {
  const byAddress = new Map();
  for (const link of links) {
    if (!shows(link, ws, ct)) continue;
    const found = byAddress.get(link.url);
    if (!found) byAddress.set(link.url, { link, also: [] });
    else if (RANK[kindOf(link)] > RANK[kindOf(found.link)]) {
      byAddress.delete(link.url); // keep the order in which the shown links were saved
      byAddress.set(link.url, { link, also: [...found.also, found.link] });
    } else found.also.push(link);
  }
  return [...byAddress.values()];
}

// Saved for a workspace or container that no longer exists. These show in no
// tab. Settings lists them, so they are neither lost nor shared by accident.
export const orphanLinks = (links, workspaces, containers) => links.filter(({ ws, ct }) =>
  (ws != null && !workspaces.has(ws)) || (ct != null && !containers.has(ct)));

// Whether Undo would still take back the change it was offered for, or a newer
// one. `expect` is the link as that change left it, null if it was removed.
export function undoConflict(links, { id, expect = null, put = null }) {
  const now = links.find(link => link.id === id);
  if (expect && !now) return "This shortcut was removed in the meantime. Nothing was undone.";
  if (now && !(expect && ["title", "url", "ws", "ct"].every(key => now[key] === expect[key]))) {
    return "This shortcut was changed in the meantime. Nothing was undone.";
  }
  if (!put) return null;
  if (links.some(other => other.id !== id && other.url === put.url && samePlace(other, put))) return "This address is already saved there.";
  return !now && links.length >= MAX_LINKS ? "There is no room for more shortcuts. Remove one first." : null;
}

// ---- places ------------------------------------------------------------------

const slug = name => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, "-");
const cities = new Map(CITIES.map(row => {
  const [name, tz, lat, lon] = row.split("|");
  return [slug(name), { id: slug(name), name, tz, lat: Number(lat), lon: Number(lon) }];
}));

export const systemZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function validZone(tz) {
  try {
    return !!new Intl.DateTimeFormat("en", { timeZone: tz });
  } catch {
    return false;
  }
}

// "local" follows the computer, "zone:America/Boise" is any other IANA zone and
// everything else is a city from the list. Only cities have coordinates that a
// weather request may use. The others borrow a nearby sun for the drawing.
export function resolvePlace(id) {
  if (cities.has(id)) return { ...cities.get(id), exact: true };
  const local = id === "local";
  const tz = local ? systemZone() : String(id).startsWith("zone:") ? id.slice(5) : "";
  if (!tz || (!local && !validZone(tz))) return null;
  const same = [...cities.values()].filter(city => city.tz === tz);
  const near = same.find(city => city.id === slug(tz.split("/").at(-1))) || same[0];
  const name = local ? "Local time" : tz.split("/").at(-1).replaceAll("_", " ");
  return { id, name, tz, exact: false, lat: near?.lat ?? 0, lon: near?.lon ?? offsetMinutes(tz) / 4 };
}

export function findPlaces(query, taken = [], limit = 8) {
  const words = slug(query).split("-").filter(Boolean);
  const found = [];
  const match = (id, text) => {
    if (!taken.includes(id) && words.every(word => text.includes(word))) found.push(id);
  };
  for (const { id, tz } of cities.values()) match(id, id + " " + slug(tz));
  if (words.length && Intl.supportedValuesOf) {
    const known = new Set([...cities.values()].map(city => city.tz));
    for (const tz of Intl.supportedValuesOf("timeZone")) if (!known.has(tz)) match("zone:" + tz, slug(tz));
  }
  // A city's own name comes before one that merely shares its time zone.
  const rank = id => words.length && !words.every(word => id.toLowerCase().includes(word)) ? 2 : id.startsWith(words[0] || "") ? 0 : 1;
  return found.sort((a, b) => rank(a) - rank(b)).slice(0, limit).map(resolvePlace);
}

// ---- saved data --------------------------------------------------------------

const text = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

export function normalizeLink(raw) {
  const url = /^https?:/i.test(raw?.url) ? parseAddress(raw.url) : null;
  if (!url || typeof raw.id !== "string" || !raw.id) return null;
  const ct = raw.ct == null ? null : Number(raw.ct);
  // Reject a damaged scope instead of widening it to every tab.
  if (ct !== null && !(Number.isInteger(ct) && ct >= 0)) return null;
  if (raw.ws != null && (typeof raw.ws !== "string" || !raw.ws)) return null;
  return { id: raw.id.slice(0, 64), title: text(raw.title, 200) || shortAddress(url), url, ws: raw.ws ?? null, ct };
}

export function normalizeData(raw) {
  raw = raw && typeof raw === "object" ? raw : {};
  const links = new Map();
  for (const item of Array.isArray(raw.links) ? raw.links : []) {
    const link = normalizeLink(item);
    if (link && links.size < MAX_LINKS) links.set(link.id, link);
  }
  const places = new Map();
  for (const place of Array.isArray(raw.places) ? raw.places : []) {
    const known = resolvePlace(place?.id);
    if (known && places.size < MAX_PLACES) places.set(known.id, { id: known.id, weather: known.exact && place.weather === true });
  }
  if (!places.size) places.set("local", { id: "local", weather: false });
  const tone = {};
  for (const [id] of LAYOUTS) tone[id] = TONES.includes(raw.tone?.[id]) ? raw.tone[id] : "auto";
  return {
    version: VERSION, links: [...links.values()], places: [...places.values()],
    main: places.has(raw.main) ? raw.main : [...places.keys()][0],
    unit: ["c", "f"].includes(raw.unit) ? raw.unit : null, tone,
  };
}

// ---- clocks ------------------------------------------------------------------

// Minutes of wall-clock time in a zone. Intl knows daylight saving time.
const zoneParts = new Map();
export function wallMinutes(tz, at) {
  if (!zoneParts.has(tz)) {
    zoneParts.set(tz, new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric",
      month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }));
  }
  const p = Object.fromEntries(zoneParts.get(tz).formatToParts(at).map(part => [part.type, Number(part.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 6e4;
}

export const offsetMinutes = (tz, at = Date.now()) => wallMinutes(tz, at) - Math.floor(at / 6e4);

export function offsetText(tz, at, home = systemZone()) {
  const minutes = offsetMinutes(tz, at) - offsetMinutes(home, at);
  if (!minutes) return "Same time";
  const hours = Math.floor(Math.abs(minutes) / 60), rest = Math.abs(minutes) % 60;
  return (rest ? hours + ":" + String(rest).padStart(2, "0") : hours + " h") + (minutes > 0 ? " ahead" : " behind");
}

export function dayText(tz, at, home = systemZone()) {
  const day = Math.floor(wallMinutes(tz, at) / 1440) - Math.floor(wallMinutes(home, at) / 1440);
  return day > 0 ? "tomorrow" : day < 0 ? "yesterday" : "";
}

// Sun position from the usual low-precision almanac formula, good to about a
// minute. `half` is half the day length in degrees: 0 is polar night, 180 is
// midnight sun. `rise` and `set` belong to the solar day around `at`.
export function solar({ lat, lon }, at) {
  const r = Math.PI / 180, n = at / 864e5 - 10957.5;
  const g = (357.529 + 0.98560028 * n) * r, q = 280.459 + 0.98564736 * n;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * r, e = 23.44 * r;
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) / r;
  const wrap = x => ((x + 180) % 360 + 360) % 360 - 180;
  const hour = wrap((((at / 36e5) % 24) - 12) * 15 + lon + wrap(q - ra));
  const alt = Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(hour * r)) / r;
  const c = (Math.sin(-0.833 * r) - Math.sin(lat * r) * Math.sin(dec)) / (Math.cos(lat * r) * Math.cos(dec));
  const half = Math.acos(Math.max(-1, Math.min(1, c))) / r;
  return { alt, hour, half, rise: at - (hour + half) * 24e4, set: at + (half - hour) * 24e4 };
}

export const isDay = (place, at) => solar(place, at).alt > -0.833;

// ---- weather -----------------------------------------------------------------

// WMO codes, as listed in Open-Meteo's documentation. [icon, words]
const SKIES = [
  [[0], "sun", "clear"], [[1], "sun", "mostly clear"], [[2], "cloud", "partly cloudy"], [[3], "cloud", "overcast"],
  [[45, 48], "fog", "fog"], [[51, 53, 55], "rain", "drizzle"], [[56, 57, 66, 67], "rain", "freezing rain"],
  [[61, 63, 65], "rain", "rain"], [[71, 73, 75, 77], "snow", "snow"], [[80, 81, 82], "rain", "showers"],
  [[85, 86], "snow", "snow showers"], [[95, 96, 99], "storm", "thunderstorm"],
];
export function sky(code) {
  const row = SKIES.find(([codes]) => codes.includes(code));
  return row ? { icon: row[1], text: row[2] } : null;
}

export function temperature(celsius, unit) {
  const value = Math.round(unit === "f" ? celsius * 1.8 + 32 : celsius);
  return String(value === 0 ? 0 : value).replace("-", "−") + (unit === "f" ? "°F" : "°C");
}
