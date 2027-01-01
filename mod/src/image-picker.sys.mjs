// The full Settings gallery and the compact ••• view edit the same saved choices.
import Store, { Appearance } from "./store.sys.mjs";
import { scenes, uploads, imageChoice, chooseImage, paintImage, uploadImage, removeUpload } from "./porcelain.sys.mjs";

export function imagePicker(doc, controller, compact = false) {
  const el = (tag, cls, ...children) => {
    const node = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
    if (cls) node.className = cls;
    node.append(...children);
    return node;
  };
  const button = (label, action) => {
    const node = el("button", "", label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };
  const select = (name, label, options, action) => {
    const node = el("select");
    node.name = "sw-image-" + name;
    node.setAttribute("aria-label", label);
    for (const [id, text] of options) {
      const option = el("option", "", text);
      option.value = id;
      node.append(option);
    }
    node.addEventListener("change", () => action(node.value));
    fields.append(el("label", "", label, node));
    return node;
  };

  const fields = el("div", "sw-image-options");
  const target = select("target", "Apply to", [["", "All workspaces"]], () => sync());
  const tint = select("color", "Image color", [["", "Follow color scheme"], ...Appearance.palettes],
    color => chooseImage(target.value, { color }));
  const light = select("lighting", "Image lighting",
    [["", "Follow appearance"], ["light", "Light"], ["dark", "Dark"]],
    lighting => chooseImage(target.value, { lighting }));
  const reset = button("Use shared image", () => chooseImage(target.value, null));
  const status = el("span");
  const scope = el("div", "sw-image-scope", status, reset);
  const gallery = el("div", "sw-gallery");
  const error = el("div");
  error.setAttribute("role", "alert");
  const file = el("input");
  file.type = "file";
  file.accept = "image/*";
  file.hidden = true;
  const upload = button("Choose image…", () => file.click());
  const heading = el("div", "sw-image-heading", el("strong", "", "Sidebar image"), upload, file);
  const element = el("div", "sw-image-picker", heading, fields, scope, error, gallery);

  file.addEventListener("change", async () => {
    const picked = file.files[0];
    if (!picked) return;
    file.value = "";
    const ws = target.value;
    error.textContent = "";
    upload.disabled = true;
    try {
      const scene = await uploadImage(doc, picked);
      // Start photos in their own colors. A tint can be added just like for a drawing.
      chooseImage(ws, { scene, color: "original" });
    } catch {
      error.textContent = "Could not save this image. Choose a picture Firefox can open and check available space.";
    } finally {
      upload.disabled = false;
    }
  });

  let cards = [], lastFiles, lastSpaces;
  function build(files) {
    cards = [];
    gallery.replaceChildren();
    const groups = files.length ? [["My images", files], ...scenes] : scenes;
    for (const [group, items] of groups) {
      const section = el("div", "sw-image-category", el("strong", "", group));
      for (const [id, label] of items) {
        const sample = el("span", "sw-image-sample");
        sample.setAttribute("aria-hidden", "true");
        const title = el("strong"), count = el("span");
        if (!compact) {
          sample.append(el("span", "", title, count), el("span", "sw-image-actions",
            el("span", "sw-image-rail"), el("span", "", "•••")));
        }
        const card = button("", () => {
          error.textContent = "";
          chooseImage(target.value, { scene: id });
        });
        card.value = id;
        card.className = "sw-image-card";
        card.title = label;
        card.append(sample, el("span", "sw-image-label", label));
        const cell = el("div", "sw-image-cell", card);
        if (!compact && group === "My images") {
          const remove = button("Remove", async () => {
            if (!doc.defaultView.confirm("Remove this copy of “" + label + "” from Foxfold? Workspaces using it will return to the shared image.")) return;
            try {
              await removeUpload(id);
              upload.focus();
            } catch {
              error.textContent = "Could not remove the saved copy.";
            }
          });
          remove.className = "sw-remove-image";
          remove.setAttribute("aria-label", "Remove " + label);
          cell.append(remove);
        }
        cards.push({ card, sample, title, count });
        section.append(cell);
      }
      gallery.append(section);
    }
  }

  function sync() {
    const look = Appearance.value;
    element.hidden = !look.startsWith("porcelain");
    if (element.hidden) return;
    const spaces = Store.workspaces.map(ws => [ws.id, ws.name]);
    const key = JSON.stringify(spaces);
    if (key !== lastSpaces) {
      const previous = compact && !lastSpaces ? controller.activeId : target.value;
      while (target.length > 1) target.remove(1);
      for (const [id, name] of spaces) {
        const option = el("option", "", name);
        option.value = id;
        target.append(option);
      }
      target.value = Store.hasWorkspace(previous) ? previous : "";
      lastSpaces = key;
    }
    const files = uploads();
    const fileKey = JSON.stringify(files);
    if (fileKey !== lastFiles) {
      build(files);
      lastFiles = fileKey;
    }
    const choice = imageChoice(target.value);
    tint.value = choice.color;
    light.value = choice.lighting;
    scope.hidden = !target.value;
    reset.hidden = choice.inherited;
    status.textContent = choice.inherited ? "Using the shared image" : "Workspace image";
    const ws = Store.getWorkspace(target.value || controller.activeId);
    const tabs = compact ? [] : controller.orderedTabs(ws?.id);
    const loaded = tabs.filter(t => controller.isLoaded(t)).length;
    for (const { card, sample, title, count } of cards) {
      paintImage(sample, { ...choice, scene: card.value }, look);
      card.setAttribute("aria-pressed", String(card.value === choice.scene));
      if (!compact) {
        title.textContent = ws?.name || "Tabs";
        count.textContent = tabs.length + (tabs.length === 1 ? " tab" : " tabs") + " · " + loaded + " loaded";
      }
    }
  }
  sync();
  return { element, sync };
}
