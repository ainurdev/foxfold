// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// The small volume slider at the speaker of a Live Tabs row. Resting the
// pointer on the speaker opens it, and so do Arrow Down and a right-click.
// Clicking the speaker still mutes.
// One instance for the whole browser, like the script API. Without it the rest
// of the row still works.
let Volume = { get: () => 1, set() {}, works: async () => false, refresh() {}, adopt() {}, leave() {} };
try {
  ({ Volume } = ChromeUtils.importESModule("chrome://sine/content/sine-workspaces/src/volume.sys.mjs"));
} catch (error) {
  console.error("[Foxfold] Tab volume is unavailable:", error);
}
const REST = 300; // ms the pointer rests on the speaker, and may stray from the slider

export { Volume };

export class VolumeControl {
  // `changed(tab)` redraws the tab's row.
  constructor(owner, changed) {
    this.win = owner.win;
    this.tools = owner.controller.tools;
    this.changed = changed;
    this.outside = event => {
      if (!this.box.contains(event.target) && !this.anchor.contains(event.target)) this.close();
    };
  }

  get open() { return !!this.box; }

  // `tab()` is the tab behind this speaker at that moment.
  attach(button, tab) {
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-keyshortcuts", "ArrowDown");
    button.addEventListener("pointerenter", event => {
      if (event.pointerType !== "mouse" || this.open && this.anchor === button) return;
      this.win.clearTimeout(this.rest);
      this.rest = this.win.setTimeout(() => {
        if (button.matches(":hover") && !event.buttons) this.show(button, tab());
      }, REST);
    });
    button.addEventListener("pointerleave", () => this.win.clearTimeout(this.rest));
    button.addEventListener("contextmenu", event => {
      event.preventDefault();
      event.stopPropagation();
      this.show(button, tab(), true);
    });
    button.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      this.show(button, tab(), true);
    });
  }

  show(anchor, tab, focus = false) {
    this.close();
    if (!tab || anchor.hidden) return;
    const { tools, win } = this;
    this.anchor = anchor;
    this.tab = tab;
    this.keys = focus;
    const box = this.box = tools.element("div");
    box.className = "sine-live-volume";
    box.setAttribute("popover", "manual");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Volume of " + tab.label);
    const slider = this.slider = tools.element("input");
    slider.type = "range";
    // Silence would end the row's live state. Mute does that job.
    slider.min = slider.step = 5;
    slider.max = 100;
    slider.setAttribute("aria-label", "Tab volume");
    slider.addEventListener("input", () => {
      Volume.set(tab, slider.value / 100);
      this.#print();
      this.changed(tab);
    });
    this.value = tools.element("span");
    slider.value = Math.round(Volume.get(tab) * 100);
    this.#print();
    box.append(slider, this.value);
    box.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.key !== "Escape" && event.key !== "Tab") return;
      event.preventDefault();
      this.close(true);
    });
    win.document.documentElement.append(box);
    box.showPopover();
    this.#place();
    anchor.setAttribute("aria-expanded", "true");
    if (focus) slider.focus({ focusVisible: true });
    win.addEventListener("mousedown", this.outside, true);
    // Opened by the pointer, it goes when the pointer does, but not mid-drag.
    this.watch = win.setInterval(() => {
      if (!anchor.isConnected || anchor.hidden) return this.close();
      if (this.keys ? box.contains(win.document.activeElement) : [box, anchor].some(node => node.matches(":hover, :active"))) return;
      if (!slider.matches(":active")) this.close();
    }, REST);
    this.ready = Volume.works(tab).then(works => {
      if (this.box !== box || works) return;
      const focused = win.document.activeElement === slider;
      const note = tools.element("span", "This page’s sound can only be muted.");
      note.tabIndex = -1;
      note.setAttribute("role", "status");
      box.replaceChildren(note);
      if (focused) note.focus();
      this.#place();
    });
  }

  #print() {
    this.value.textContent = this.slider.value + "%";
    this.slider.setAttribute("aria-valuetext", this.value.textContent);
  }

  // Under the speaker, or above it at the bottom of the window.
  #place() {
    const { box, anchor, win } = this;
    const button = anchor.getBoundingClientRect();
    const { width, height } = box.getBoundingClientRect();
    const left = anchor.matches(":dir(rtl)") ? button.left : button.right - width;
    box.style.left = Math.max(8, Math.min(left, win.innerWidth - width - 8)) + "px";
    box.style.top = (button.bottom + height + 12 > win.innerHeight ? button.top - height - 4 : button.bottom + 4) + "px";
  }

  // The row redrew. Its speaker may have made room for Dismiss.
  sync() {
    if (this.open && (!this.anchor.isConnected || this.anchor.hidden)) this.close();
  }

  close(back = false) {
    this.win.clearTimeout(this.rest);
    if (!this.open) return;
    const { box, anchor } = this;
    const held = box.contains(this.win.document.activeElement);
    this.box = null;
    this.win.clearInterval(this.watch);
    this.win.removeEventListener("mousedown", this.outside, true);
    box.remove();
    anchor.setAttribute("aria-expanded", "false");
    if (!held || !(back || this.keys)) return;
    // Dismiss has the speaker's place when the sound stopped meanwhile.
    [anchor, anchor.nextElementSibling, ...(anchor.parentNode?.querySelectorAll("button") || [])].find(node => node?.isConnected && !node.hidden)?.focus();
  }

  destroy() {
    this.close();
    Volume.leave(this.win);
  }
}
