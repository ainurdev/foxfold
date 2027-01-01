// Porcelain artwork shared by the sidebar, Settings and the ••• picker.
// A workspace can inherit the profile choice or pin its own scene, tint and light.
import { Appearance } from "./store.sys.mjs";

export const scenes = [
  ["Nature", [["lake", "Mountain lake"], ["light", "West light"]]],
  ["Alan Wake", [["causeway", "The causeway"], ["gate", "The old gate"], ["mirror", "Still water"]]],
  ["Dota 2", [["river", "Mid lane"], ["ancient", "Radiant Ancient"], ["pit", "Roshan’s pit"]]],
  ["General", [["fox", "Fox hollow"]]],
];

const builtins = new Map(scenes.flatMap(([, items]) => items));
const ROOT = "sine-workspaces.porcelain.";
const UPLOAD = ROOT + "upload.";
const DIR = PathUtils.join(PathUtils.profileDir, "sine-workspaces-porcelain");
const pref = ws => ROOT + (ws ? "workspace." + encodeURIComponent(ws) : "shared");
const isUpload = id => /^user-[a-f0-9-]{36}$/.test(id) && Services.prefs.prefHasUserValue(UPLOAD + id);
const filePath = id => PathUtils.join(DIR, id + ".webp");

export function uploads() {
  return Services.prefs.getChildList(UPLOAD).map(key => key.slice(UPLOAD.length))
    .filter(isUpload).map(id => [id, Services.prefs.getStringPref(UPLOAD + id, "My image")]);
}

function read(key) {
  const raw = Services.prefs.getStringPref(key, "");
  if (!raw) return null;
  try {
    const { scene, color, lighting } = JSON.parse(raw);
    if (!builtins.has(scene) && !(typeof scene === "string" && isUpload(scene))) return null;
    return {
      scene,
      color: Appearance.palettes.some(([id]) => id === color) ? color : "",
      lighting: lighting === "light" || lighting === "dark" ? lighting : "",
    };
  } catch {
    return null;
  }
}

export function imageChoice(ws = "") {
  const local = ws && read(pref(ws));
  const choice = local || read(pref("")) || { scene: "lake", color: "", lighting: "" };
  return { ...choice, inherited: !!ws && !local };
}

export function chooseImage(ws, patch) {
  if (patch === null) return Services.prefs.clearUserPref(pref(ws));
  const { scene, color, lighting } = { ...imageChoice(ws), ...patch };
  if (!ws && scene === "lake" && !color && !lighting) return Services.prefs.clearUserPref(pref(ws));
  Services.prefs.setStringPref(pref(ws), JSON.stringify({ scene, color, lighting }));
}

// Store only pixels from Firefox's image decoder, at a useful sidebar resolution.
// Never interpolate an uploaded name, path or source markup into CSS.
export async function uploadImage(doc, file) {
  const win = doc.defaultView;
  const image = new win.Image();
  const url = win.URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h) throw new Error("Missing image dimensions");
    const scale = Math.min(1, 1600 / w, 960 / h);
    const canvas = doc.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", .94));
    const id = "user-" + crypto.randomUUID();
    await IOUtils.makeDirectory(DIR, { ignoreExisting: true });
    await IOUtils.write(filePath(id), new Uint8Array(await blob.arrayBuffer()), { noOverwrite: true });
    Services.prefs.setStringPref(UPLOAD + id, file.name.slice(0, 120) || "My image");
    return id;
  } finally {
    win.URL.revokeObjectURL(url);
  }
}

export async function removeUpload(id) {
  if (!isUpload(id)) return;
  await IOUtils.remove(filePath(id), { ignoreAbsent: true });
  for (const key of [pref(""), ...Services.prefs.getChildList(ROOT + "workspace.")]) {
    if (read(key)?.scene === id) Services.prefs.clearUserPref(key);
  }
  Services.prefs.clearUserPref(UPLOAD + id);
}

// Resolve both "follow" settings against the sidebar. A manually chosen
// night drawing can still follow the color of a light sidebar and vice versa.
export function paintImage(node, choice, look = Appearance.value) {
  const { scene, color, lighting } = choice;
  const dark = lighting ? lighting === "dark" : look === "porcelain-dark";
  const tint = color || Appearance.paletteFor(look);
  node.classList.add("sw-palette", "sw-artwork");
  node.dataset.sineLook = dark ? "porcelain-dark" : "porcelain";
  if (tint === "original") delete node.dataset.sinePalette;
  else node.dataset.sinePalette = tint;
  const photo = isUpload(scene);
  node.classList.toggle("sw-photo", photo);
  const base = "chrome://sine-workspaces/content/styles/porcelain";
  const path = scene === "lake" || !builtins.has(scene) ? base : base + "/" + scene;
  const url = photo ? PathUtils.toFileURI(filePath(scene)) : path + (dark ? "-dark.svg" : ".svg");
  node.style.setProperty("--sw-art", 'url("' + url + '")');
}

export function clearImage(node) {
  node.classList.remove("sw-palette", "sw-artwork", "sw-photo");
  delete node.dataset.sineLook;
  delete node.dataset.sinePalette;
  node.style.removeProperty("--sw-art");
}
