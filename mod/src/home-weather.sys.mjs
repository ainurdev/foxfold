// Current weather for places whose owner ticked Weather. Nothing here runs
// until a visible Foxfold Home asks for a place that is ticked.
//
// Open-Meteo needs no key or account and is free for non-commercial use, up to
// 10,000 calls a day per address. The terms ask for a link beside the readings.
// https://open-meteo.com/en/terms · data under CC BY 4.0
//
// A request holds the city's own coordinates from home-places.sys.mjs and
// nothing about the user: no location, cookies, referrer or identifier.
import { resolvePlace, sky } from "./home-model.sys.mjs";

const FILE = PathUtils.join(PathUtils.profileDir, "sine-workspaces-home", "weather.json");
const ENDPOINT = "https://api.open-meteo.com/v1/forecast";
const FRESH = 30 * 6e4;
const USABLE = 3 * 36e5;
const TIMEOUT = 12e3;

export const Weather = {
  // Tests replace these three. Nothing else reaches the network.
  request: (url, options) => fetch(url, options),
  now: () => Date.now(),
  offline: () => Services.io.offline,
  readings: null,
  failures: 0,
  retryAt: 0,

  // Readings to show now: { [placeId]: { temp, icon, text, at, stale } }, or
  // { error } for a ticked place without a usable reading.
  view(places) {
    const result = {};
    for (const { id, weather } of places) {
      if (!weather) continue;
      const reading = this.readings?.[id];
      const age = this.now() - (reading?.at ?? 0);
      if (reading && age < USABLE) result[id] = { temp: reading.temp, ...sky(reading.code), at: reading.at, stale: age > FRESH * 1.5 };
      else result[id] = { error: this.offline() ? "offline" : this.failures ? "unavailable" : "loading" };
    }
    return result;
  },

  // Fetches what is due and resolves to whether anything changed. All windows
  // share one request, readings last half an hour and failures wait longer
  // each time.
  refresh(places) {
    return (this.pending ??= this.update(places).finally(() => { this.pending = null; }));
  },

  async update(places) {
    const wanted = places.filter(place => place.weather).map(({ id }) => resolvePlace(id)).filter(place => place?.exact);
    if (!wanted.length && !this.readings) return false;
    const first = !this.readings;
    if (first) await this.read();
    const now = this.now();
    // Forget places that were removed or unticked.
    const kept = Object.entries(this.readings).filter(([id]) => wanted.some(place => place.id === id));
    if (kept.length !== Object.keys(this.readings).length) {
      this.readings = Object.fromEntries(kept);
      await this.write();
    }
    const due = wanted.filter(({ id }) => !(now - (this.readings[id]?.at ?? 0) < FRESH));
    if (!due.length || this.offline() || now < this.retryAt) return first;
    try {
      const list = key => due.map(place => place[key].toFixed(2)).join(",");
      const abort = new AbortController();
      const timer = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
      const timeout = timer.setTimeout(() => abort.abort(), TIMEOUT);
      let answer;
      try {
        const response = await this.request(ENDPOINT + "?latitude=" + list("lat") + "&longitude=" + list("lon") +
          "&current=temperature_2m,weather_code", { credentials: "omit", referrerPolicy: "no-referrer",
          cache: "no-store", redirect: "error", signal: abort.signal });
        if (!response.ok) throw Object.assign(new Error("HTTP " + response.status), { status: response.status });
        answer = await response.json();
      } finally {
        timer.clearTimeout(timeout);
      }
      // One place comes back as an object, several as a list in the same order.
      const rows = Array.isArray(answer) ? answer : [answer];
      if (rows.length !== due.length) throw new Error("unexpected number of places");
      const next = {};
      rows.forEach(({ current } = {}, i) => {
        const temp = current?.temperature_2m, code = current?.weather_code;
        if (typeof temp !== "number" || !(Math.abs(temp) < 100) || !sky(code)) throw new Error("unexpected reading");
        next[due[i].id] = { temp, code, at: now };
      });
      Object.assign(this.readings, next);
      this.failures = this.retryAt = 0;
      await this.write();
    } catch (error) {
      this.failures++;
      const wait = Math.min(5 * 2 ** (this.failures - 1), 120);
      this.retryAt = now + (error.status === 429 ? 120 : wait) * 6e4;
      console.warn("[Foxfold] weather unavailable:", error.message);
    }
    return true;
  },

  async read() {
    this.readings = {};
    try {
      for (const [id, { temp, code, at }] of Object.entries(await IOUtils.readJSON(FILE))) {
        if (resolvePlace(id)?.exact && Number.isFinite(temp) && sky(code) && at <= this.now()) this.readings[id] = { temp, code, at };
      }
    } catch { /* A missing or damaged cache only means one more request. */ }
  },

  async write() {
    try {
      await IOUtils.makeDirectory(PathUtils.parent(FILE), { permissions: 0o700 });
      await IOUtils.writeJSON(FILE, this.readings, { tmpPath: FILE + ".tmp" });
    } catch (error) {
      console.warn("[Foxfold] could not keep the weather readings:", error);
    }
  },
};
