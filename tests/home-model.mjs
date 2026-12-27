// The rules behind Foxfold Home, checked in Node: addresses, who sees which
// shortcut, Undo, damaged data, time zones, the sun, weather codes and the guard
// for leaving Home quickly.
import assert from "node:assert/strict";
import * as m from "../mod/src/home-model.sys.mjs";
import { smoothLeaving } from "../mod/src/home-leave.sys.mjs";

// Addresses: only web pages, and nothing about them is rewritten.
assert.equal(m.parseAddress("https://docs.example/Tabs?v=2#Open"), "https://docs.example/Tabs?v=2#Open");
assert.equal(m.parseAddress(" http://trails.example/Lake "), "http://trails.example/Lake");
assert.equal(m.parseAddress("trails.example"), "https://trails.example/");
assert.equal(m.parseAddress("localhost:3000/a"), "http://localhost:3000/a");
for (const bad of ["", "two words.example", "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "file:///etc/hosts",
  "about:config", "chrome://browser/content/", "resource://gre/", "view-source:https://x.example", "blob:https://x.example/1",
  "moz-extension://x/", "mailto:a@b.example", "word", null, undefined, "https://", "x".repeat(5000) + ".example"]) {
  assert.equal(m.parseAddress(bad), null, "refused: " + String(bad).slice(0, 40));
}
assert.equal(m.shortAddress("https://www.docs.example/a%20b?q=1"), "docs.example/a b?q=1");
assert.equal(m.shortAddress("http://docs.example/"), "http://docs.example");

// Who sees what. Container 0 is "no container", null is "any".
const link = (id, url, ws = null, ct = null) => ({ id, title: id, url, ws, ct });
const mail = "https://mail.example/";
const links = [link("all", mail), link("ws", mail, "dev"), link("both", mail, "dev", 2), link("ct", mail, null, 2),
  link("plain", "https://plain.example/", null, 0), link("other", "https://other.example/", "trip")];
const seen = (ws, ct) => m.visibleLinks(links, ws, ct).map(entry => entry.link.id);
assert.deepEqual(seen("dev", 2), ["both"]);
assert.deepEqual(m.visibleLinks(links, "dev", 2)[0].also.map(({ id }) => id).sort(), ["all", "ct", "ws"]);
assert.deepEqual(seen("dev", 0), ["ws", "plain"]);
assert.deepEqual(seen("home", 2), ["ct"]);
assert.deepEqual(seen("home", null), ["all"], "a link for tabs without a container needs a known container");
assert.deepEqual(seen("trip", 1), ["all", "other"]);
assert.equal(m.visibleLinks([link("a", "https://x.example/A"), link("b", "https://x.example/a"), link("c", "https://x.example/a#top"),
  link("d", "http://x.example/a")], "dev", 0).length, 4, "case, fragment and scheme make a different address");
assert.deepEqual(m.orphanLinks([...links, link("gone", mail, "deleted"), link("nobox", mail, null, 9)], new Set(["dev", "trip"]),
  new Set([0, 2])).map(({ id }) => id), ["gone", "nobox"]);
assert.ok(!m.shows(link("gone", mail, "deleted"), "dev", 0), "a deleted workspace's link never becomes global");

// Undo gives way to newer changes and never pushes another shortcut out.
const old = link("x", "https://x.example/"), edited = { ...old, ws: "dev" }, newer = { ...edited, title: "Newer" };
assert.equal(m.undoConflict([edited], { id: "x", expect: edited, put: old }), null);
assert.match(m.undoConflict([newer], { id: "x", expect: edited, put: old }), /changed/);
assert.match(m.undoConflict([newer], { id: "x", expect: edited }), /changed/, "undoing an addition keeps a newer edit");
assert.match(m.undoConflict([], { id: "x", expect: edited, put: old }), /removed/);
assert.match(m.undoConflict([edited], { id: "x", put: old }), /changed/, "it was already restored elsewhere");
assert.match(m.undoConflict([edited, { ...old, id: "y" }], { id: "x", expect: edited, put: old }), /already saved/);
const full = [...Array(m.MAX_LINKS)].map((_, i) => link("n" + i, "https://n.example/" + i));
assert.match(m.undoConflict(full, { id: "x", put: old }), /no room/);
assert.equal(m.undoConflict(full.slice(1), { id: "x", put: old }), null);
assert.equal(m.undoConflict([edited, ...full.slice(1)], { id: "x", expect: edited, put: old }), null, "an edit in a full list can be undone");

// Saved data from a damaged or edited file.
const clean = m.normalizeData({
  links: [link("ok", "https://x.example/A?b#c", "dev", 0), link("ok2", "javascript:alert(1)"), { ...link("bad", mail), ct: "x" },
    { ...link("bad2", mail), ws: 4 }, { ...link("bad3", mail), ct: -1 }, null, { url: mail }, link("noTitle", mail)].map(item =>
    item?.id === "noTitle" ? { ...item, title: "" } : item),
  places: [{ id: "tehran", weather: true }, { id: "zone:America/Boise", weather: true }, { id: "zone:Nope/Nope" }, { id: "local", weather: 1 }],
  main: "atlantis", unit: "k", tone: { journal: "dark", lakeside: "pink" },
});
assert.deepEqual(clean.links.map(({ id }) => id), ["ok", "noTitle"]);
assert.equal(clean.links[0].ct, 0);
assert.equal(clean.links[1].title, "mail.example");
assert.deepEqual(clean.places, [{ id: "tehran", weather: true }, { id: "zone:America/Boise", weather: false }, { id: "local", weather: false }],
  "only a listed city can ask for weather");
assert.equal(clean.main, "tehran");
assert.equal(clean.unit, null);
assert.deepEqual(clean.tone, { lakeside: "auto", switchboard: "auto", journal: "dark" });
for (const nothing of [null, undefined, 4, "x", [], {}]) {
  const data = m.normalizeData(nothing);
  assert.deepEqual([data.links, data.places], [[], [{ id: "local", weather: false }]], "weather starts off");
}
assert.deepEqual(m.normalizeData(clean), clean);

// Time zones, half hours and both ends of daylight saving time.
const winter = Date.UTC(2026, 0, 15, 12), summer = Date.UTC(2026, 6, 15, 12);
assert.equal(m.offsetMinutes("Asia/Tehran", winter), 210);
assert.equal(m.offsetMinutes("Asia/Tehran", summer), 210, "Iran has had no summer time since 2022");
assert.equal(m.offsetMinutes("Europe/Oslo", winter), 60);
assert.equal(m.offsetMinutes("Europe/Oslo", summer), 120);
const change = Date.UTC(2026, 2, 29, 1);
assert.deepEqual([change - 6e4, change].map(at => m.offsetMinutes("Europe/Oslo", at)), [60, 120]);
assert.equal(m.offsetText("Asia/Tehran", winter, "Europe/Oslo"), "2:30 ahead");
assert.equal(m.offsetText("Asia/Tehran", summer, "Europe/Oslo"), "1:30 ahead");
assert.equal(m.offsetText("America/New_York", winter, "Europe/Oslo"), "6 h behind");
assert.equal(m.dayText("Asia/Tokyo", Date.UTC(2026, 0, 15, 20), "Europe/Oslo"), "tomorrow");
assert.equal(m.dayText("America/New_York", Date.UTC(2026, 0, 16, 2), "Europe/Oslo"), "yesterday");

// Cities. Every listed one has a real zone and coordinates.
assert.equal(m.findPlaces("Tehran")[0].id, "tehran");
assert.equal(m.findPlaces("tehran", ["tehran"]).some(({ id }) => id === "tehran"), false);
assert.equal(m.findPlaces("boise")[0].id, "zone:America/Boise");
assert.deepEqual(m.findPlaces("zzzz"), []);
assert.equal(m.resolvePlace("zone:Nope/Nope"), null);
for (const place of m.findPlaces("", [], 1000)) {
  assert.ok(m.validZone(place.tz) && Math.abs(place.lat) <= 90 && Math.abs(place.lon) <= 180, place.name);
}

// The sun, against published times, to within a few minutes.
const near = (at, hour, minute, label) => {
  const day = new Date(at), want = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute);
  assert.ok(Math.abs(at - want) < 5 * 6e4, `${label}: ${day.toISOString()}`);
};
const london = { lat: 51.5, lon: -0.12 }, noon = Date.UTC(2026, 5, 21, 12), december = Date.UTC(2026, 11, 21, 12);
near(m.solar(london, noon).rise, 3, 43, "London midsummer sunrise");
near(m.solar(london, noon).set, 20, 21, "London midsummer sunset");
near(m.solar(london, december).rise, 8, 4, "London midwinter sunrise");
near(m.solar(london, december).set, 15, 53, "London midwinter sunset");
assert.equal(m.solar({ lat: 78.2, lon: 15.6 }, noon).half, 180, "midnight sun");
assert.ok(m.solar({ lat: 78.2, lon: 15.6 }, december).half < 1e-6, "polar night");
assert.ok(m.isDay(london, noon) && !m.isDay(london, noon + 12 * 36e5));

// Weather words and temperatures.
assert.deepEqual(m.sky(0), { icon: "sun", text: "clear" });
assert.deepEqual(m.sky(75), { icon: "snow", text: "snow" });
assert.equal(m.sky(42), null, "an unknown code claims nothing");
assert.equal(m.temperature(-0.4, "c"), "0°C");
assert.equal(m.temperature(-10, "c"), "−10°C");
assert.equal(m.temperature(-10, "f"), "14°F");

// The suggestion follows the sidebar's look.
assert.deepEqual(["porcelain", "native", "graphite-light", "graphite", "copper"].map(m.suggestedLayout),
  ["lakeside", "lakeside", "switchboard", "switchboard", "journal"]);

// Leaving Home while Firefox swaps the tab's process. Only Foxfold's own getter
// ever goes on a browser or comes off it.
{
  const uri = spec => ({ spec }), blank = uri("about:blank");
  class Browser {
    constructor(spec, remote = false) { this.real = uri(spec); this.isRemoteBrowser = remote; }
    get currentURI() { return this.real; }
  }
  const setup = () => {
    const listeners = new Map(), late = [];
    const stop = smoothLeaving({ addEventListener: (type, run) => listeners.set(type, run), removeEventListener: type => listeners.delete(type) },
      { isHome: url => url === "about:foxfold", blank, later: run => late.push(run) });
    const fire = (type, target, detail) => listeners.get(type)?.({ target, detail });
    return { stop, listeners, late: () => late.splice(0).forEach(run => run()),
      open: (browser, url) => fire("TabOpen", { linkedBrowser: browser }, url && { sineWorkspace: { url } }),
      will: browser => fire("WillChangeBrowserRemoteness", browser), did: browser => fire("DidChangeBrowserRemoteness", browser) };
  };
  const own = browser => Object.getOwnPropertyDescriptor(browser, "currentURI");

  let t = setup(), home = new Browser("about:foxfold");
  t.will(home);
  home.real = null;
  assert.equal(home.currentURI, blank, "no address becomes about:blank during the swap");
  home.real = uri("https://x.example/");
  assert.equal(home.currentURI.spec, "https://x.example/", "a real address wins");
  t.did(home);
  assert.equal(own(home), undefined);
  t.late();
  assert.equal(own(home), undefined);

  // Unrelated swaps, also of blank tabs and web pages.
  for (const browser of [new Browser("about:blank"), new Browser("about:preferences"), new Browser("https://x.example/", true), new Browser("about:foxfold", true)]) {
    t.open(browser);
    t.will(browser);
    assert.equal(own(browser), undefined, browser.real.spec + " is left alone");
    t.did(browser);
  }
  const elsewhere = new Browser("about:blank");
  t.open(elsewhere, "https://x.example/");
  t.will(elsewhere);
  assert.equal(own(elsewhere), undefined, "a tab opened for another address is left alone");
  const incoming = new Browser("about:blank");
  t.open(incoming, "about:foxfold");
  t.will(incoming);
  assert.ok(own(incoming), "a tab opened for Home counts before Home is there");
  t.did(incoming);
  t.will(incoming);
  assert.equal(own(incoming), undefined, "but only for its first swap");

  // Somebody else's property, before, during and after.
  const theirs = { configurable: true, get: () => uri("about:theirs") };
  for (const end of [browser => t.did(browser), () => t.late(), () => t.stop()]) {
    t = setup();
    const taken = new Browser("about:foxfold");
    Object.defineProperty(taken, "currentURI", { ...theirs, get: () => uri("about:foxfold") });
    const before = own(taken).get;
    t.will(taken);
    end(taken);
    assert.equal(own(taken).get, before, "an existing property stays");
    const replaced = new Browser("about:foxfold");
    t.will(replaced);
    Object.defineProperty(replaced, "currentURI", theirs);
    end(replaced);
    t.did(replaced);
    t.late();
    assert.equal(own(replaced).get, theirs.get, "a replaced property stays");
  }
  t = setup();
  const never = new Browser("about:blank");
  Object.defineProperty(never, "currentURI", theirs);
  t.did(never);
  assert.equal(own(never).get, theirs.get, "a swap that was never ours cleans nothing up");

  // A failed swap, a new one before its cleanup, and a closing window.
  home = new Browser("about:foxfold");
  t.will(home);
  const first = own(home).get;
  t.will(home);
  const second = own(home).get;
  assert.notEqual(first, second);
  t.did(home);
  t.will(home);
  assert.ok(own(home));
  t.late();
  assert.equal(own(home), undefined, "the fallback clears a swap that never finished");
  t = setup();
  t.will(home);
  t.stop();
  assert.ok(own(home) === undefined && t.listeners.size === 0, "closing the window leaves nothing behind");
  t.late();

  // Another Firefox: nothing to stand in for, or nothing that can be changed.
  t = setup();
  const plain = { currentURI: uri("about:foxfold"), isRemoteBrowser: false }, frozen = Object.freeze(new Browser("about:foxfold"));
  for (const browser of [plain, frozen]) {
    const before = own(browser);
    t.will(browser);
    t.did(browser);
    assert.deepEqual(own(browser), before);
  }
}

console.log("home-model: ok");
