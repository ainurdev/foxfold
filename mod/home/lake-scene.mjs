// Lakeside's drawing: the lake, the fox and the sky for any height of the sun.
// Used by the layout and by its Welcome. What moves by itself (the boat, light
// on the water, clouds, snow and rain) sits in small layers of its own that
// only slide, so Firefox never repaints the drawing for them. They rest in a
// hidden tab and with reduced motion.
import { $, drawing, el } from "./dom.mjs";

const tree = (x, y, s) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 8 7-34 14 8Z"/>`;
const pines = (x, y, s, n) => [...Array(n)].map((_, i) =>
  tree(x + i * 11 * s, y + [8, 0, 5, -2, 7, 1, 9, 3][i % 8] * s, s * [.7, 1, .9, 1.2, 1, 1.25, .85, 1.1][i % 8])).join("");
const RIDGE = '<path class="c c-r1" d="M0 486 110 446 190 462 330 404 392 430 460 418 560 446 700 396 810 352 910 282 1010 182 1066 232 1126 224 1180 268 1250 300 1340 246 1440 290 1600 222V570H0z"/>' +
  '<path class="c c-snow" d="M1010 182l56 50 60-8 54 44-66-26-26 20-46-22-26-26-16 40-24-8-40 38 14-46zM1340 246l54 24-30-2-22 14-26-8z"/>' +
  '<path class="c c-r2" d="M0 510 170 452 300 478 470 420 620 468 780 426 930 446 1090 372 1250 420 1420 334 1600 372V570H0z"/>' +
  '<path class="c c-r3" d="M0 536Q260 460 560 524T1180 462 1600 430V570H0z"/>';
const SCENE = `<defs><clipPath id="water"><path d="M0 560h1600v200H0z"/></clipPath></defs>
<path class="c c-sky" d="M0-600h1600v1300H0z"/>
<g class="stars">${[[560,90],[720,230],[690,50],[790,170],[900,80],[1130,60],[1240,150],[1350,70],[1450,190],[1540,90],[620,280],[1500,310]].map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="${1.6+i%3}"/>`).join("")}</g>
<g class="orb"><g class="sun"><circle class="c c-halo" r="230" opacity=".35"/><circle class="c c-halo" r="140" opacity=".6"/><circle r="66" fill="#ecac70"/></g><g class="moon"><path fill="#fff1bc" d="M8-52a54 54 0 1 0 46 76 50 50 0 0 1-46-76Z"/></g></g>
${RIDGE}
<path class="c c-lake" d="M0 560h1600v440H0z"/>
<g clip-path="url(#water)" opacity=".3"><g transform="translate(0 812) scale(1 -.45)">${RIDGE}</g></g>
<g transform="translate(596 556)"><path fill="#8a5a3c" d="M-34 6v-34h68V6z"/><path fill="#5b3a2c" d="M-44-24 0-58l44 34z"/><path class="win" d="M-22-18h15v13h-15zM10-18h14V6H10z"/><path class="ref" d="M-20 16h12v34h-12zM12 16h11v46H12z" fill="#ffd98a"/></g>
<path class="c c-p1" d="M440 566Q560 540 690 552T860 566zM1140 574Q1260 536 1420 548L1600 540V580Q1300 590 1140 574z"/><g class="c c-p1">${pines(646,552,1,7)}${pines(488,554,.9,7)}${pines(1200,556,1.500,13)}</g>
<path class="c c-shore" d="M0 660Q170 640 330 706T760 806Q960 812 1080 740T1300 678Q1450 650 1600 600V1500H0z"/>
<g class="c c-p2">${pines(1350,676,2.700,9)}${pines(-24,664,2.300,6)}</g>
<g class="fox" transform="translate(1164 706) scale(.86)"><path fill="#b9582f" d="M52 0 104-8 128-62 92-40 60-34z"/><path fill="#fdfefd" d="M128-62 104-47 113-28z"/><path fill="#d9764a" d="M0 0H66L70-34 34-84 12-60z"/><path fill="#b9582f" d="M66 0 70-34 44-70 36 0z"/><path fill="#fdfefd" d="M0 0H22L30-56 12-60z"/><path class="ear" fill="#b9582f" d="M20-96 26-128 44-98z"/><path fill="#d9764a" d="M-18-72 4-98 0-126 20-104 46-98 36-66 12-54z"/><path fill="#fdfefd" d="M-18-72 12-78 36-66 12-54z"/><path fill="#17302c" d="M-20-74-10-76-12-68zM10-88l8-2-4 6z"/></g>`;

// The layers above it. Snow and rain are drawn twice, one fall apart, so the
// loop has no seam.
const FALL = 760;
const twice = draw => [0, FALL].map(down => `<g transform="translate(0 ${down})">${draw}</g>`).join("");
const layers = () => [
  drawing('<path class="c c-gl" d="M120 592h330M640 610h260M1120 588h240M240 650h230M560 682h300M930 640h330M360 716h220"/>', { class: "glints", attrs: 'viewBox="0 570 1600 160"' }),
  drawing('<path d="M660 150q14-46 66-40 24-46 78-26 54-12 62 34 46 0 46 32z"/><path d="M1180 110q14-40 58-34 24-40 70-24 48-10 56 30 40 2 40 28z"/>',
    { class: "wx wcloud", attrs: 'viewBox="600 0 860 200"' }),
  el("div", { class: "row" }, drawing('<path fill="#fdfefd" d="M4-78V-12h46z"/><path fill="#dfe8df" d="M-4-64v52h-32z"/><path fill="#d9764a" d="M-46-8H52L34 14h-62z"/><path fill="#b9582f" d="M-46-8H52L43 3h-80z"/>',
    { class: "boat", attrs: 'viewBox="-56 -84 116 104"' })),
  el("div", { class: "wx wsnow" }, drawing(twice([...Array(46)].map((_, i) =>
    `<circle cx="${(i * 137) % 1600}" cy="${(i * 379) % FALL}" r="${2.5 + i % 4}"/>`).join("")), { attrs: `viewBox="0 0 1600 ${2 * FALL}"` })),
  el("div", { class: "wx wrain" }, drawing(twice([...Array(44)].map((_, i) =>
    `<path d="M${(i * 211) % 1600 + 8} ${(i * 283) % FALL}l-8 34"/>`).join("")), { attrs: `viewBox="0 0 1600 ${2 * FALL}"` })),
];

// How tall the scene must be for `shore` pixels above the controls to end just
// below the fox, whatever the controls hold.
export const sceneHeight = (width, shore) => Math.max(shore / .76, shore + 240 * width / 1600);

// Colors of each part of the drawing at five heights of the sun, in degrees.
const PARTS = ["sky", "halo", "r1", "r2", "r3", "lake", "glint", "shore", "p1", "p2", "snow"];
const TONES = [
  [-14, "#1c343b #2a474c #3f6866 #315856 #234344 #36605d #92b9ac #1d3937 #1b3939 #0c2426 #c6dfd0"],
  [-4, "#365763 #77737a #587b80 #436869 #305153 #4f777b #e3c9a6 #274643 #234644 #133130 #e2d3c4"],
  [-1, "#f0cfae #f3b27d #c4b3a3 #8f9f94 #618279 #e2c6aa #fff0d8 #416a5f #365b53 #1f453f #fbeee0"],
  [7, "#eae5d3 #f1d9b3 #ced6c7 #a0baae #72958c #dbe0d4 #f8f6ea #4d7266 #40665c #264e49 #f6f4ea"],
  [22, "#e2ebe2 #eee5cf #ccd9cd #a0baae #72958c #d2dfd8 #f5f6ef #52766b #40665c #264e49 #f3f5ed"],
].map(([height, colors]) => [height,
  colors.split(" ").map(hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)))]);

function colorsAt(height) {
  const next = TONES.findIndex(([limit]) => height < limit);
  if (next === 0) return TONES[0][1];
  if (next < 0) return TONES.at(-1)[1];
  const [a, from] = TONES[next - 1], [b, to] = TONES[next];
  const part = (height - a) / (b - a);
  return from.map((color, i) => color.map((value, k) => Math.round(value + (to[i][k] - value) * part)));
}

const luminance = color => color.map(value => (value /= 255) <= .03928 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);

export function lakeScene(stage) {
  const box = $(".scene", stage);
  box.append(drawing(SCENE, { class: "land", attrs: 'viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice"' }), ...layers());
  // Returns whether the picture is dark and where the sun or moon stands, in
  // pixels. `x` is a share of the width and `y` a height in the drawing.
  return function paint({ height, x, y, night, weather = "" }) {
    const colors = colorsAt(height);
    PARTS.forEach((part, i) => stage.style.setProperty("--" + part, `rgb(${colors[i]})`));
    const dark = luminance(colors[0]) < .2;
    stage.classList.toggle("dusky", dark);
    stage.classList.toggle("night", night);
    stage.classList.toggle("dim", height < 0);
    stage.dataset.wx = weather;
    const { width, height: tall } = box.getBoundingClientRect();
    const scale = Math.max(width / 1600, tall / 1000);
    const left = (width - 1600 * scale) / 2, top = tall - 1000 * scale;
    for (const [name, value] of [["--u", scale], ["--x0", left], ["--y0", top]]) box.style.setProperty(name, value + "px");
    y = Math.max(y, 66 - top / scale); // a low, wide window cuts the sky, not the sun
    $(".orb", stage).style.transform = `translate(${(x * width - left) / scale}px, ${y}px)`;
    return { dark, x: x * width, y: top + y * scale };
  };
}
