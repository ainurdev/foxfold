// The page's side of the tab volume, for one frame. It multiplies the volume
// of each audio and video element by the tab's level. The page keeps its own
// slider: when it picks a volume, that becomes the new starting point. This
// adds nothing to the page and reports only whether it found playing sound.
const SAME = 0.001;
const events = ["loadstart", "play", "volumechange"];
const isMedia = node => node?.localName === "audio" || node?.localName === "video";

export class FoxfoldVolumeChild extends JSWindowActorChild {
  level = 1;
  // element -> { base: the page's volume, applied: ours, echoes: our own events }
  states = new WeakMap();
  roots = new Set();

  receiveMessage({ name, data }) {
    if (name === "level") {
      this.level = Math.min(1, Math.max(0, Number(data)));
      // Listen in front of the page, so its own events can be told from ours.
      if (this.level < 1) this.#listen(this.docShell.chromeEventHandler);
      const media = this.#find();
      for (const node of media) this.#apply(node);
      return media.some(node => this.#sounds(node));
    }
    return name === "check" && this.#find().some(node => this.#sounds(node));
  }

  didDestroy() {
    for (const root of this.roots) {
      for (const type of events) {
        root.removeEventListener(type, this, true);
        root.removeEventListener(type, this.settle, { capture: true, mozSystemGroup: true });
      }
    }
    this.roots.clear();
  }

  #listen(root) {
    if (!root || this.roots.has(root)) return;
    this.roots.add(root);
    for (const type of events) {
      root.addEventListener(type, this, true);
      // Runs after every listener of the page has seen the volume it chose.
      root.addEventListener(type, this.settle, { capture: true, mozSystemGroup: true });
    }
  }

  #sounds(node) {
    return !node.paused && !node.muted && node.readyState > 0 && node.mozHasAudio !== false;
  }

  // Media events don't leave a shadow tree, so each tree gets its listeners.
  #find(root = this.document, found = []) {
    for (const node of root?.querySelectorAll("*") || []) {
      if (isMedia(node)) found.push(node);
      const shadow = node.openOrClosedShadowRoot;
      if (!shadow || isMedia(node)) continue;
      if (this.level < 1) this.#listen(shadow);
      this.#find(shadow, found);
    }
    return found;
  }

  #apply(node) {
    let state = this.states.get(node);
    if (!state) {
      if (this.level === 1) return;
      this.states.set(node, state = { base: node.volume, applied: node.volume, echoes: 0 });
    }
    if (Math.abs(node.volume - state.applied) > SAME) state.base = node.volume;
    const wanted = state.base * this.level;
    if (Math.abs(node.volume - wanted) > SAME) {
      node.volume = wanted;
      state.echoes++;
    }
    state.applied = node.volume;
  }

  #ours({ target }) {
    return isMedia(target) && target.ownerDocument.defaultView === this.contentWindow;
  }

  // The page didn't ask for our changes, so it doesn't hear about them.
  handleEvent(event) {
    if (!this.#ours(event)) return;
    if (event.type !== "volumechange") return this.#apply(event.target);
    const state = this.states.get(event.target);
    if (!state?.echoes || Math.abs(event.target.volume - state.applied) > SAME) return;
    state.echoes--;
    event.stopImmediatePropagation();
  }

  settle = event => {
    if (this.#ours(event)) this.#apply(event.target);
  };
}
