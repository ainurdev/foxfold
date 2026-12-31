// Line icons on a 24 by 24 grid, shared by the sidebar and Foxfold Home. Data only.
export const icons = {
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c-5.5 4-5.5 14 0 18 5.5-4 5.5-14 0-18",
  octopus: "M6 13V9a6 6 0 0 1 12 0v4M3 12c0 3 3 3 3 1M9 13c0 6-5 7-6 5M12 14c0 4-1 6-3 7M15 13c0 4 2 6 4 6M18 13c0 2 3 2 3-1M10 9v1m4-1v1",
  bolt: "M13.5 2 4 14h7l-1 8 10-13h-7z",
  chart: "M4 20V4m0 16h17M9 16v-5m5 5V6m5 10V9",
  camera: "M3 7h4l2-3h6l2 3h4q1 0 1 1v10q0 2-2 2H4q-2 0-2-2V8q0-1 1-1zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2.2 5.3L21 21",
  plus: "M5 12h14M12 5v14",
  pin: "m14 3 7 7-3 1-4 4v4l-9-9h4l4-4zM10 14l-7 7",
  menu: "M4 12h.2M12 12h.2M20 12h.2",
  snapshot: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  sidebar: "M3 4h18v16H3zM9 4v16",
  moon: "M20.5 14a9 9 0 1 1-10.5-10.5A7.6 7.6 0 0 0 20.5 14Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  archive: "M3 3h18v5H3zM5 8v12h14V8m-9 4h4",
  bookmark: "M6 3h12v18l-6-4.5L6 21z",
  play: "M8 5v14l11-7z",
  pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  close: "M6 6l12 12M18 6 6 18",
};

// Match the reference set without replacing custom workspace icons in storage.
export const symbols = new Map([
  ["🌐", "globe"], ["🐙", "octopus"], ["⚡", "bolt"], ["📈", "chart"], ["📷", "camera"],
]);
