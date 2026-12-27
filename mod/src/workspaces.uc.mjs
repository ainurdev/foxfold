// ==UserScript==
// @include   chrome://browser/content/browser.xhtml
// @loadOrder 20
// @ignorecache
// ==/UserScript==
//
// Foxfold — per-window entry point.
//
// Wires the store, the per-window controller, the sidebar strip and the keyboard
// shortcuts together, and keeps them in sync when the Manage page edits config.

import Store from "./store.sys.mjs";
import { WorkspacesController } from "./engine.sys.mjs";
import { WorkspacesStrip } from "./strip.sys.mjs";
import { WorkspacesShortcuts } from "./shortcuts.sys.mjs";
import { WorkspaceTabMenu } from "./tabmenu.sys.mjs";

// The script API must be ONE instance per browser process, but Sine imports
// this file's graph per window — so load it as a system module instead.
const { default: Api } = ChromeUtils.importESModule(
  "chrome://sine/content/sine-workspaces/src/api.sys.mjs"
);

// Foxfold Home and Welcome are optional extras. Whatever goes wrong in them,
// workspaces must start and Firefox must keep its own New Tab. Starting here,
// not when the window is ready, lets a restored Home tab find its page.
let Home = null;
try {
  ({ Home } = ChromeUtils.importESModule("chrome://sine/content/sine-workspaces/src/home.sys.mjs"));
  Home.start();
} catch (e) {
  console.error("[Foxfold] Home is unavailable:", e);
}
const withHome = async (step) => {
  try {
    if (Home) await step(Home);
  } catch (e) {
    console.error("[Foxfold] Home:", e);
  }
};

(() => {
  const win = window;
  if (win.__sineWorkspaces) return;
  win.__sineWorkspaces = true;

  const whenReady = (fn) => {
    if (win.gBrowserInit?.delayedStartupFinished) {
      fn();
      return;
    }
    const obs = (subject, topic) => {
      if (subject === win) {
        Services.obs.removeObserver(obs, topic);
        fn();
      }
    };
    Services.obs.addObserver(obs, "browser-delayed-startup-finished");
  };

  whenReady(async () => {
    try {
      // Before the store writes its first file, which would look like an old user.
      await withHome((home) => home.checkInstall());
      await Store.ensureLoaded();

      const controller = new WorkspacesController(win);
      controller.init();

      const strip = new WorkspacesStrip(win, controller);
      try {
        strip.build();
      } catch (e) {
        console.error("[Foxfold] strip build failed (engine still active):", e);
      }

      const shortcuts = new WorkspacesShortcuts(win, controller);
      shortcuts.attach();

      const tabMenu = new WorkspaceTabMenu(win, controller);
      try {
        tabMenu.build();
      } catch (e) {
        console.error("[Foxfold] tab menu build failed:", e);
      }

      const unobserve = Store.observeConfigChange(async () => {
        await Store.reload();
        controller.onConfigReloaded();
      });

      try {
        Api.register(controller);
      } catch (e) {
        console.error("[Foxfold] script API register failed:", e);
      }

      withHome((home) => home.register(controller, Store));
      withHome((home) => home.welcome(win));

      win.__sineWorkspacesAPI = { controller, strip, shortcuts, tabMenu };
      console.log(
        `[Foxfold] ready — ${Store.workspaces.length} workspaces, active=${controller.activeId}`
      );

      // Optional dev self-test (pref-gated) — logs behavior for terminal verification.
      if (Services.prefs.getBoolPref("sine-workspaces.selftest", false)) {
        const { runSelfTest } = await import("./selftest.sys.mjs");
        win.setTimeout(() => runSelfTest(win, controller, strip), 1500);
      }
      // Dev: open a fresh Manage tab on startup (pref-gated) for screenshotting.
      if (Services.prefs.getBoolPref("sine-workspaces.debug-open-manage", false)) {
        win.setTimeout(() => strip.openManage(), 1800);
      }

      const cleanup = () => {
        try {
          unobserve();
          Api.unregister(controller);
          withHome((home) => home.unregister(controller));
          shortcuts.detach();
          tabMenu.destroy();
          strip.destroy();
          controller.destroy();
        } catch (e) {
          console.warn("[Foxfold] cleanup error:", e);
        }
      };
      if (typeof win.addUnloadListener === "function") win.addUnloadListener(cleanup);
      else win.addEventListener("unload", cleanup, { once: true });
    } catch (e) {
      console.error("[Foxfold] init failed:", e);
    }
  });
})();
