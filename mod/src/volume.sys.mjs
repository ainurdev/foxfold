// The volume of one tab. Firefox can only mute a tab, so this turns down the
// page's own audio and video elements, relative to the volume the page chose.
// Nothing runs in a page until someone uses the volume control on its tab.
// Load it as a system module, because an actor is registered once per process.
const CODE = "chrome://sine/content/sine-workspaces/src/";
const ACTOR = "FoxfoldVolume";

// No parent module: the page's side only answers, and nobody listens to it.
ChromeUtils.registerWindowActor(ACTOR, {
  child: { esModuleURI: CODE + "volume-child.sys.mjs" },
  allFrames: true,
  safeForUntrustedWebProcess: true,
});

const levels = new WeakMap(); // tab -> 0.05 to 1, in memory only
const windows = new Map(); // window -> its page load listener

// Every frame, also from other sites. Firefox's own pages have no actor.
async function ask(contexts, name, data) {
  const answers = await Promise.allSettled(contexts.map(async context =>
    context.currentWindowGlobal.getActor(ACTOR).sendQuery(name, data)));
  return answers.some(({ value }) => value === true);
}
const frames = tab => (tab.linkedPanel && tab.linkedBrowser.browsingContext?.getAllBrowsingContextsInSubtree()) || [];

// Reach a new page of a turned-down tab before it makes a sound.
function follow(win) {
  if (windows.has(win)) return;
  const listener = {
    onLocationChange(browser, progress) {
      const tab = win.gBrowser.getTabForBrowser(browser);
      if (levels.has(tab)) ask([progress.browsingContext], "level", levels.get(tab));
    },
  };
  win.gBrowser.addTabsProgressListener(listener);
  windows.set(win, listener);
}

export const Volume = {
  get(tab) {
    return levels.get(tab) ?? 1;
  },

  set(tab, level) {
    if (level < 1) levels.set(tab, level);
    else levels.delete(tab);
    follow(tab.ownerDocument.defaultView);
    return ask(frames(tab), "level", level);
  },

  // Whether the sound this tab makes now comes from something we can turn down.
  works: tab => ask(frames(tab), "check"),

  // Media may have joined the page in a place that sends no events.
  refresh(tab) {
    if (levels.has(tab)) ask(frames(tab), "level", levels.get(tab));
  },

  // A tab dragged to another window becomes a new tab with the same page.
  adopt(from, to) {
    if (!levels.has(from)) return;
    levels.set(to, levels.get(from));
    follow(to.ownerDocument.defaultView);
  },

  leave(win) {
    if (!windows.has(win)) return;
    win.gBrowser.removeTabsProgressListener(windows.get(win));
    windows.delete(win);
  },
};
