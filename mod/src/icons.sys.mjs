// Curated, searchable icon set. `k` = search keywords.
export const EMOJIS = [
  { e: "🌐", k: "web globe world internet" }, { e: "🏠", k: "home house" },
  { e: "💼", k: "work briefcase business" }, { e: "📚", k: "books study library learn" },
  { e: "🎮", k: "games gaming play" }, { e: "🎵", k: "music audio song" },
  { e: "🛒", k: "shopping cart buy store" }, { e: "💬", k: "chat talk message" },
  { e: "📧", k: "email mail" }, { e: "🔧", k: "tools settings config" },
  { e: "🎨", k: "art design paint" }, { e: "🐛", k: "bug debug issue" },
  { e: "⭐", k: "star favorite" }, { e: "🔒", k: "lock secure private" },
  { e: "📁", k: "folder files" }, { e: "💡", k: "idea light" },
  { e: "🚀", k: "rocket launch startup" }, { e: "🧪", k: "lab test science experiment" },
  { e: "🖥️", k: "desktop monitor computer" }, { e: "📝", k: "notes write edit" },
  { e: "📊", k: "chart stats analytics graph" }, { e: "💰", k: "money finance cash" },
  { e: "🎯", k: "target goal focus" }, { e: "🔍", k: "search find" },
  { e: "🧠", k: "brain think ai" }, { e: "☁️", k: "cloud" },
  { e: "⚙️", k: "gear settings config" }, { e: "📷", k: "camera photo" },
  { e: "🎬", k: "film movie video" }, { e: "🍿", k: "popcorn cinema movie" },
  { e: "✈️", k: "travel plane flight" }, { e: "🏦", k: "bank finance" },
  { e: "🐙", k: "github octopus git" }, { e: "🦊", k: "firefox fox" },
  { e: "🌙", k: "moon night dark" }, { e: "☀️", k: "sun day light" },
  { e: "🔥", k: "fire hot trending" }, { e: "💎", k: "gem diamond premium" },
  { e: "🌸", k: "flower blossom" }, { e: "🍀", k: "clover luck" },
  { e: "🐧", k: "penguin linux" }, { e: "🤖", k: "robot bot ai" },
  { e: "👾", k: "game alien invader" }, { e: "🎓", k: "school graduate education" },
  { e: "🏋️", k: "gym fitness workout" }, { e: "🧭", k: "compass explore navigate" },
  { e: "📌", k: "pin" }, { e: "❤️", k: "heart love" },
  { e: "💻", k: "laptop code dev" }, { e: "📱", k: "phone mobile" },
  { e: "🗓️", k: "calendar schedule" }, { e: "⏰", k: "clock time alarm" },
  { e: "📦", k: "package box shipping" }, { e: "🔔", k: "bell notification" },
  { e: "🏷️", k: "tag label" }, { e: "🗂️", k: "files folders organize" },
  { e: "🧰", k: "toolbox tools" }, { e: "🛠️", k: "tools build" },
  { e: "🔑", k: "key password" }, { e: "🛡️", k: "shield security" },
  { e: "📈", k: "growth chart up stats" }, { e: "📉", k: "chart down loss" },
  { e: "🧾", k: "receipt invoice bill" }, { e: "💳", k: "card payment credit" },
  { e: "🎧", k: "headphones audio music" }, { e: "🎙️", k: "mic podcast record" },
  { e: "📺", k: "tv stream video" }, { e: "🕹️", k: "joystick game arcade" },
  { e: "🌍", k: "earth world global" }, { e: "🗺️", k: "map travel" },
  { e: "🏢", k: "office building company" }, { e: "🏥", k: "hospital health medical" },
  { e: "🍔", k: "food burger eat" }, { e: "☕", k: "coffee cafe java" },
  { e: "🍺", k: "beer drink" }, { e: "⚽", k: "soccer sports football" },
  { e: "🏀", k: "basketball sports" }, { e: "🎸", k: "guitar music" },
  { e: "🎹", k: "piano music keys" }, { e: "🖌️", k: "brush paint design" },
  { e: "✏️", k: "pencil write edit" }, { e: "📖", k: "book read" },
  { e: "🗃️", k: "archive files box" }, { e: "🔗", k: "link url chain" },
  { e: "⚡", k: "lightning fast power" }, { e: "🎉", k: "party celebrate" },
  { e: "🐳", k: "whale docker" }, { e: "🐍", k: "snake python" },
  { e: "🧩", k: "puzzle extension mod" }, { e: "🎲", k: "dice random game" },
];

// A workspace icon is text (an emoji or glyph) or an embedded image. Images are
// base64 data: URIs, so they travel with workspaces.json and with snapshots. A
// "mask:" prefix paints the image's shape in the text color, like the built-in
// symbols, for single-color logos. Nothing else is ever used as a CSS url().
const IMAGE = /^(mask:)?(data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2})$/;
export const IMAGE_TYPES = ["image/svg+xml", "image/png", "image/jpeg", "image/webp", "image/gif"];
export const IMAGE_LIMIT = 48 * 1024;

export function imageIcon(value) {
  const hit = IMAGE.exec(typeof value === "string" ? value : "");
  return hit ? { src: hit[2], mono: !!hit[1] } : null;
}

// For menus and other plain text, where an image has no text form.
export function iconLabel(ws) {
  return imageIcon(ws.icon) ? ws.name : `${ws.icon}  ${ws.name}`;
}

// The icon as an element for any of the mod's documents. Sizes are inline
// because Settings and Manage load different stylesheets.
export function iconNode(doc, value, size = 18) {
  const node = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
  const image = imageIcon(value);
  if (!image) {
    node.textContent = value;
    return node;
  }
  node.className = "sine-ws-image";
  node.setAttribute("role", "img");
  const paint = `url("${image.src}") center / contain no-repeat`;
  node.style.display = "inline-block";
  node.style.flex = "none";
  node.style.width = node.style.height = size + "px";
  node.style.verticalAlign = "middle";
  if (image.mono) {
    node.style.backgroundColor = "currentColor";
    node.style.mask = paint;
  } else {
    node.style.background = paint;
  }
  return node;
}

// Read a chosen file into an icon value. Rejects anything but a small image.
export async function iconFromFile(file, mono = false) {
  // Some pickers leave the type empty. The extension is enough for this list.
  const ext = /\.([a-z]+)$/i.exec(file.name || "")?.[1].toLowerCase();
  const type = file.type || { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
    webp: "image/webp", gif: "image/gif" }[ext] || "";
  if (!IMAGE_TYPES.includes(type)) throw new Error("Choose an SVG, PNG, JPEG, WebP or GIF image.");
  if (file.size > IMAGE_LIMIT) throw new Error("Choose an image under 48 KB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return (mono ? "mask:" : "") + "data:" + type + ";base64," + btoa(binary);
}
