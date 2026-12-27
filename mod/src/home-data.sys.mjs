// Shortcuts, places and drawing choices for Foxfold Home. One copy per profile,
// shared by every window, layout, workspace and container.
//
// Load it once per process, through home.sys.mjs. It lives outside the mod's
// own folder because deploy.sh deletes unknown files there.
import { MAX_LINKS, MAX_PLACES, VERSION, normalizeData, normalizeLink, parseAddress, resolvePlace, samePlace,
  undoConflict, LAYOUTS, TONES } from "./home-model.sys.mjs";

const FILE = PathUtils.join(PathUtils.profileDir, "sine-workspaces-home", "home.json");
const copy = value => JSON.parse(JSON.stringify(value));

export const HomeData = {
  file: FILE,
  listeners: new Set(),
  current: null,
  readOnly: false,

  async load() {
    await (this.loading ??= this.read());
    return this.current;
  },

  async read() {
    let raw = null;
    try {
      raw = await IOUtils.readJSON(FILE);
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("not an object");
    } catch (error) {
      if (await IOUtils.exists(FILE)) {
        // Keep a damaged file for its owner. The next save must not erase it.
        console.warn("[Foxfold] could not read shortcuts and places, starting empty:", error);
        try {
          await IOUtils.move(FILE, FILE.replace(/\.json$/, "-unreadable-" + Date.now() + ".json"));
        } catch {
          this.readOnly = true;
        }
      }
    }
    // A newer Foxfold wrote this. Show what is understood and change nothing.
    if (raw?.version > VERSION) this.readOnly = true;
    this.current = normalizeData(raw);
  },

  // Changes run one after another, so two windows can't overwrite each other.
  // Nothing is published until it is on disk.
  change(edit) {
    const run = async () => {
      await this.load();
      if (this.readOnly) throw new Error("Foxfold can’t change this file. It was saved by a newer version or can’t be read.");
      const next = copy(this.current);
      const result = edit(next);
      const clean = normalizeData(next);
      await IOUtils.makeDirectory(PathUtils.parent(FILE), { permissions: 0o700 });
      await IOUtils.writeJSON(FILE, clean, { tmpPath: FILE + ".tmp" });
      this.current = clean;
      for (const listener of this.listeners) listener();
      return result;
    };
    const done = (this.queue || Promise.resolve()).then(run);
    this.queue = done.catch(() => {});
    return done;
  },

  // Adds or edits one shortcut and returns { link, before } for Undo.
  saveLink({ id, title, address, ws = null, ct = null }) {
    return this.change(data => {
      const url = parseAddress(address);
      if (!url) throw new Error("Add a web address, for example trails.example.");
      const index = id ? data.links.findIndex(link => link.id === id) : -1;
      if (id && index < 0) throw new Error("This shortcut was removed.");
      const before = index < 0 ? null : data.links[index];
      const link = normalizeLink({ id: before?.id || Services.uuid.generateUUID().toString().slice(1, -1), title, url, ws, ct });
      if (!link) throw new Error("That place is no longer available.");
      if (data.links.some(other => other.id !== link.id && other.url === url && samePlace(other, link))) {
        throw new Error("This address is already saved there.");
      }
      if (index < 0 && data.links.length >= MAX_LINKS) throw new Error("There is no room for more shortcuts.");
      if (index < 0) data.links.push(link);
      else data.links[index] = link;
      return { link, before };
    });
  },

  // With `expect`, only while the shortcut is still exactly that.
  removeLink(id, expect = null) {
    return this.change(data => {
      const conflict = expect && undoConflict(data.links, { id, expect });
      if (conflict) throw new Error(conflict);
      const index = data.links.findIndex(link => link.id === id);
      if (index < 0) throw new Error("This shortcut was already removed.");
      return { link: data.links.splice(index, 1)[0], index };
    });
  },

  // Undo for the two above: put this exact shortcut back where it was. `expect`
  // is the edited version it replaces, null after a removal. Refuses instead of
  // losing a newer change or another shortcut.
  restoreLink(raw, { index, expect = null } = {}) {
    return this.change(data => {
      const link = normalizeLink(raw);
      if (!link) throw new Error("This shortcut can’t be restored.");
      const conflict = undoConflict(data.links, { id: link.id, expect, put: link });
      if (conflict) throw new Error(conflict);
      const at = data.links.findIndex(other => other.id === link.id);
      if (at >= 0) data.links[at] = link;
      else data.links.splice(Number.isInteger(index) ? Math.max(0, index) : data.links.length, 0, link);
      return { link };
    });
  },

  addPlace(id) {
    return this.change(data => {
      if (!resolvePlace(id)) throw new Error("Unknown city or time zone.");
      if (data.places.some(place => place.id === id)) return;
      if (data.places.length >= MAX_PLACES) throw new Error("Six places is the most that fit. Remove one first.");
      data.places.push({ id, weather: false });
    });
  },

  editPlace(id, { weather, remove, main }) {
    return this.change(data => {
      const place = data.places.find(item => item.id === id);
      if (!place) throw new Error("This place was removed.");
      if (typeof weather === "boolean") place.weather = weather;
      if (main) data.main = id;
      if (remove && data.places.length > 1) data.places = data.places.filter(item => item !== place);
    });
  },

  setChoices({ unit, layout, tone }) {
    return this.change(data => {
      if (["c", "f"].includes(unit)) data.unit = unit;
      if (LAYOUTS.some(([id]) => id === layout) && TONES.includes(tone)) data.tone[layout] = tone;
    });
  },
};
