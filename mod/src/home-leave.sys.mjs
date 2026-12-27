// Leaving Foxfold Home quickly, for one window. Has no Firefox imports, so
// tests/home-model.mjs can check it in Node.
//
// Home runs in Firefox's main process and web pages don't. An address entered
// while the new tab is still being switched to swaps the process under a tab
// Firefox is watching. For that instant the browser element has no address, and
// Firefox 162's tab switcher fails on null (AsyncTabSwitcher.updateDisplay). The
// page still loads and Firefox recovers, so this only prevents the error. When
// anything looks different from what it expects, it does nothing.

const PROPERTY = "currentURI";

function nativeGetter(browser) {
  for (let proto = Object.getPrototypeOf(browser); proto; proto = Object.getPrototypeOf(proto)) {
    const found = Object.getOwnPropertyDescriptor(proto, PROPERTY);
    if (found) return typeof found.get === "function" ? found.get : null;
  }
  return null;
}

// `isHome(address)` recognizes Foxfold's pages, `blank` stands in for a missing
// address and `later(run)` runs something after the current event. Returns a
// function that ends it.
export function smoothLeaving(win, { isHome, blank, later }) {
  const incoming = new WeakSet(); // browsers opened for Home that still show about:blank
  const held = new Map(); // browser -> the getter put on it

  // Take away this very getter. Whatever else is there by now isn't ours.
  const release = (browser, getter) => {
    if (held.get(browser) === getter) held.delete(browser);
    if (Object.getOwnPropertyDescriptor(browser, PROPERTY)?.get === getter) delete browser[PROPERTY];
  };

  const opened = ({ target: tab, detail }) => {
    if (isHome(detail?.sineWorkspace?.url) && tab.linkedBrowser) incoming.add(tab.linkedBrowser);
  };
  const start = ({ target: browser }) => {
    // A swap that never finished. Begin again from what Firefox has.
    if (held.has(browser)) release(browser, held.get(browser));
    const expected = incoming.delete(browser);
    if (browser.isRemoteBrowser !== false) return;
    const address = browser[PROPERTY]?.spec;
    // about:blank: the address came before Home itself did.
    if (!isHome(address) && !(expected && address === "about:blank")) return;
    const native = nativeGetter(browser);
    if (!native || !Object.isExtensible(browser) || Object.hasOwn(browser, PROPERTY)) return;
    const getter = () => native.call(browser) || blank; // a real address always wins
    Object.defineProperty(browser, PROPERTY, { configurable: true, get: getter });
    held.set(browser, getter);
    later(() => release(browser, getter)); // the swap ends in this same event, or it failed
  };
  const end = ({ target: browser }) => {
    if (held.has(browser)) release(browser, held.get(browser));
  };

  // Before Firefox's own listeners.
  const listeners = [["TabOpen", opened], ["WillChangeBrowserRemoteness", start], ["DidChangeBrowserRemoteness", end]];
  for (const [type, listener] of listeners) win.addEventListener(type, listener, true);
  return () => {
    for (const [type, listener] of listeners) win.removeEventListener(type, listener, true);
    for (const [browser, getter] of [...held]) release(browser, getter);
  };
}
