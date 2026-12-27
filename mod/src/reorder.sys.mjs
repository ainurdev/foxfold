// ==UserScript==
// @ignorecache
// ==/UserScript==
//
// Drag a row to a new place among its peers. This uses pointer events
// instead of native drag and drop: Firefox starts no drag from inside a
// button, and the tab strip treats every drag over it as a tab or a link.
const SLOP = 5; // pixels a press may wander before it becomes a drag
const EDGE = 26; // distance from the list's edge where it starts to scroll
const tracked = ["pointermove", "pointerup", "pointercancel", "keydown", "blur"];

export class RowReorder {
  // `peers()` lists the rows that can trade places, top to bottom. They are
  // siblings of one height. `ignore` matches the controls on a row that keep
  // their own press. `move(row, target, after)` commits a drop.
  constructor(win, list, { peers, ignore, move }) {
    this.win = win;
    this.list = list;
    this.peers = peers;
    this.ignore = ignore;
    this.move = move;
    this.drag = null;
    this.dropped = false;
    list.addEventListener("pointerdown", this);
    list.addEventListener("dragstart", this);
    // The click that ends a drag must not open the row.
    list.addEventListener("click", this, true);
  }

  destroy() {
    this.#end(false);
    this.list.removeEventListener("pointerdown", this);
    this.list.removeEventListener("dragstart", this);
    this.list.removeEventListener("click", this, true);
  }

  get active() {
    return !!this.drag?.active;
  }

  handleEvent(event) {
    const { drag } = this;
    switch (event.type) {
      case "pointerdown":
        return this.#press(event);
      case "dragstart":
        return event.preventDefault();
      case "click":
        if (!this.dropped) return;
        event.preventDefault();
        return event.stopPropagation();
      case "pointermove":
        if (event.pointerId !== drag?.pointer) return;
        if (!drag.active) {
          if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < SLOP) return;
          this.#lift();
        }
        drag.at = event.clientY;
        return this.#place();
      case "pointerup":
        if (event.pointerId === drag?.pointer) this.#end(true);
        return;
      case "pointercancel":
        if (event.pointerId === drag?.pointer) this.#end(false);
        return;
      case "keydown":
        if (event.key !== "Escape" || !drag?.active) return;
        event.preventDefault();
        event.stopPropagation();
        return this.#end(false);
      case "blur":
        if (event.target === this.win) this.#end(false);
    }
  }

  #press(event) {
    if (this.drag || event.button !== 0 || !event.isPrimary) return;
    const peers = this.peers();
    const node = peers.find(peer => peer.contains(event.target));
    if (!node || peers.length < 2 || (this.ignore && event.target.closest?.(this.ignore))) return;
    this.drag = {
      node, peers, pointer: event.pointerId, x: event.clientX, y: event.clientY, at: event.clientY,
      from: peers.indexOf(node), to: peers.indexOf(node), scroll: this.list.scrollTop, active: false,
    };
    for (const type of tracked) this.win.addEventListener(type, this, true);
  }

  // The press became a drag. Lift the row and keep the list scrolling while
  // the pointer rests near an edge.
  #lift() {
    const { drag, list, win } = this;
    drag.active = true;
    drag.step = drag.peers[1].getBoundingClientRect().top - drag.peers[0].getBoundingClientRect().top;
    drag.node.setAttribute("data-dragging", "");
    list.setAttribute("data-reordering", "");
    try {
      drag.node.setPointerCapture(drag.pointer);
    } catch {
      /* the pointer is already gone */
    }
    const scroll = () => {
      if (this.drag !== drag) return;
      const box = list.getBoundingClientRect();
      const pull = drag.at < box.top + EDGE ? drag.at - box.top - EDGE
        : drag.at > box.bottom - EDGE ? drag.at - box.bottom + EDGE : 0;
      const before = list.scrollTop;
      if (pull) list.scrollTop += Math.max(-10, Math.min(10, pull / 2));
      if (list.scrollTop !== before) this.#place();
      drag.frame = win.requestAnimationFrame(scroll);
    };
    drag.frame = win.requestAnimationFrame(scroll);
  }

  // The lifted row follows the pointer between the first and the last place.
  // The rows it passes step aside by one place.
  #place() {
    const { drag, list } = this;
    const { node, peers, from, step } = drag;
    const now = this.peers();
    if (now.length !== peers.length || now.some((peer, index) => peer !== peers[index])) return this.#end(false);
    const wanted = drag.at - drag.y + list.scrollTop - drag.scroll;
    const shift = Math.max(-from * step, Math.min((peers.length - 1 - from) * step, wanted));
    drag.to = from + Math.round(shift / step);
    node.style.transform = `translateY(${shift}px)`;
    peers.forEach((peer, index) => {
      if (peer === node) return;
      const aside = index > from && index <= drag.to ? -step : index < from && index >= drag.to ? step : 0;
      peer.style.transform = aside ? `translateY(${aside}px)` : "";
    });
  }

  #end(commit) {
    const { drag, win } = this;
    if (!drag) return;
    this.drag = null;
    for (const type of tracked) win.removeEventListener(type, this, true);
    if (!drag.active) return;
    win.cancelAnimationFrame(drag.frame);
    try {
      drag.node.releasePointerCapture(drag.pointer);
    } catch {
      /* already released */
    }
    this.list.removeAttribute("data-reordering");
    drag.node.removeAttribute("data-dragging");
    for (const peer of drag.peers) peer.style.transform = "";
    // The click that follows this release belongs to the drag.
    this.dropped = true;
    win.setTimeout(() => (this.dropped = false), 0);
    if (commit && drag.to !== drag.from) this.move(drag.node, drag.peers[drag.to], drag.to > drag.from);
  }
}
