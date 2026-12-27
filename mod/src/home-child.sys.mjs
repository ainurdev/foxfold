// The only bridge between a Foxfold page and the browser. The page gets one
// function, foxfoldSend(name, json), and one event, "foxfold-state". Both carry
// plain JSON text, so no browser object ever reaches the page.
export class FoxfoldHomeChild extends JSWindowActorChild {
  handleEvent(event) {
    const win = this.contentWindow;
    if (event.type !== "DOMDocElementInserted" || win.top !== win) return;
    const send = (name, json) => new win.Promise(Cu.exportFunction((resolve, reject) => {
      this.sendQuery(String(name), JSON.parse(String(json || "{}"))).then(
        ({ answer, error }) => error ? reject(new win.Error(error)) : resolve(JSON.stringify(answer ?? null)),
        // The page is closing or leaving, often because of this very message.
        error => { if (error?.name !== "AbortError") reject(new win.Error(String(error?.message || error))); });
    }, win));
    Cu.exportFunction(send, win, { defineAs: "foxfoldSend" });
  }

  receiveMessage({ name, data }) {
    const win = this.contentWindow;
    if (name === "state") win?.dispatchEvent(new win.CustomEvent("foxfold-state", { detail: JSON.stringify(data) }));
  }
}
