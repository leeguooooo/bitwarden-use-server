// Every drawing on the site, from one list of plain shapes. The pages get them as SVG, the share pictures as PNG.
// No library: the PNG side is a small signed-distance painter and node:zlib.
import { deflateSync } from "node:zlib";

export const C = {
  ink: "#242434", lilac: "#a29bff", pale: "#bcb7ff", hill1: "#978ef9", hill2: "#8c82f2", mint: "#a3f5dc", butter: "#ffd66e", coral: "#ff8262", cream: "#fff6e6",
};

/* ---------- shapes ---------- */

const rr = (x, y, w, h, r) => ({ t: "rr", x, y, w, h, r });
const dot = (x, y, r) => ({ t: "c", x, y, r });
const ring = (x, y, r, w) => ({ t: "o", x, y, r, w });
const line = (w, ...pts) => ({ t: "l", w, pts });
const poly = (...pts) => ({ t: "p", pts });
const arc = (cx, cy, r, from, to, n = 18) => Array.from({ length: n + 1 }, (_, i) => {
  const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});

const f = (n) => String(Math.round(n * 100) / 100);
const path = (pts) => "M" + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L");

export function svg(p, color, more = "") {
  const fill = color ? ` fill="${color}"` : "", stroke = (w) => ` fill="none" stroke="${color}" stroke-width="${f(w)}" stroke-linecap="round" stroke-linejoin="round"`;
  if (p.t === "rr") return `<rect x="${f(p.x)}" y="${f(p.y)}" width="${f(p.w)}" height="${f(p.h)}" rx="${f(p.r)}"${fill}${more}/>`;
  if (p.t === "c") return `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(p.r)}"${fill}${more}/>`;
  if (p.t === "o") return `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(p.r)}"${stroke(p.w)}${more}/>`;
  if (p.t === "l") return `<path d="${path(p.pts)}"${stroke(p.w)}${more}/>`;
  return `<path d="${path(p.pts)}Z"${fill}${more}/>`;
}

/* ---------- the five charms: one for each kind of item in the vault ---------- */
// (0, 0) is the hole that the ring goes through. h is how far the charm hangs below it.

const eyes = (y, gap) => [-gap, gap].flatMap((x) => [[dot(x, y, 7.5), C.ink], [dot(x + 2.4, y - 2.8, 2.4), "#ffffff"]]);
const lids = (y, gap) => [-gap, gap].map((x) => [line(5, ...arc(x, y - 4, 8, 160, 20, 8)), C.ink]);
const smile = (y, r = 9) => [[line(5, ...arc(0, y, r, 160, 20, 10)), C.ink]];

export const CHARMS = {
  key: {
    h: 232, light: "#ffd66e", dark: "#efa43c",
    body: [dot(0, 44, 66), rr(-17, 96, 34, 136, 14), rr(4, 160, 44, 22, 8), rr(4, 198, 36, 22, 8)],
    details: [[line(7, ...arc(0, 44, 50, 196, 236, 8)), "#fff3cf"], [line(6, [-5, 126], [-5, 206]), "#ffe9b0"]],
    eye: eyes(48, 22), lid: lids(48, 22), mouth: smile(60), cheek: [[dot(-38, 64, 8), "#ff9d6b"], [dot(38, 64, 8), "#ff9d6b"]],
  },
  note: {
    h: 146, light: "#fff6e6", dark: "#e2cdbd",
    body: [rr(-62, -22, 124, 168, 20)],
    details: [[line(7, [-36, 100], [36, 100]), "#a29bff"], [line(7, [-36, 120], [8, 120]), "#a29bff"], [rr(26, -30, 20, 44, 4), "#ff8262"]],
    eye: eyes(46, 20), lid: lids(46, 20), mouth: [[dot(0, 63, 5.5), C.ink]], cheek: [[dot(-38, 60, 8), "#ffc2ad"], [dot(38, 60, 8), "#ffc2ad"]],
  },
  card: {
    h: 168, light: "#a3f5dc", dark: "#52c9a9",
    body: [rr(-60, -22, 120, 190, 22)],
    details: [[rr(-80, 94, 160, 26, 0), C.ink], [line(7, [-38, 142], [-6, 142]), "#2f9c80"], [rr(18, 130, 28, 22, 6), "#ffd66e"]],
    eye: eyes(46, 21), lid: lids(46, 21), mouth: smile(56, 7), cheek: [[dot(-38, 62, 8), "#6fdcbe"], [dot(38, 62, 8), "#6fdcbe"]],
  },
  term: {
    h: 108, light: "#5b5588", dark: "#3c3960",
    body: [rr(-78, -24, 156, 132, 26)],
    details: [[rr(-62, 12, 124, 82, 14), "#1b1a29"], [dot(-56, -6, 5), "#ff8262"], [dot(-40, -6, 5), "#ffd66e"]],
    eye: [[line(8, [-36, 38], [-20, 51], [-36, 64]), C.mint], [line(8, [36, 38], [20, 51], [36, 64]), C.mint]],
    lid: [[line(8, [-38, 52], [-22, 52]), C.mint], [line(8, [22, 52], [38, 52]), C.mint]],
    mouth: [[line(8, [-6, 70], [6, 70]), C.mint]], cheek: [],
  },
  face: {
    h: 194, light: "#ff8262", dark: "#d9502f",
    body: [dot(0, 32, 54), rr(-66, 72, 132, 122, 48)],
    details: [[rr(-32, 112, 64, 48, 9), C.cream], [line(5, [-18, 128], [18, 128]), "#8c82f2"], [line(5, [-18, 143], [4, 143]), "#8c82f2"], [line(6, ...arc(0, 32, 41, 200, 236, 8)), "#ffc4b2"]],
    eye: eyes(36, 19), lid: lids(36, 19), mouth: smile(48, 8), cheek: [[dot(-34, 50, 7.5), "#ffb29c"], [dot(34, 50, 7.5), "#ffb29c"]],
  },
};
/** Left to right on the cord: place along it, and how long the strap is. */
export const GARLAND = [["key", 0.11, 40], ["note", 0.3, 64], ["card", 0.5, 40], ["term", 0.7, 88], ["face", 0.89, 60]];

let ids = 0;
/** One charm. With `label` it has that instead of a face. */
export function charm(name, { label, light, dark } = {}) {
  const d = CHARMS[name], id = `c${++ids}`, all = (list) => list.map(([p, k]) => svg(p, k)).join("");
  const shapes = d.body.map((p) => svg(p)).join("");
  const front = label
    ? `<text y="68" text-anchor="middle" fill="${C.ink}" class="num">${label}</text>`
    : `${all(d.cheek)}<g class="look"><g class="eye">${all(d.eye)}</g><g class="lid" opacity="0">${all(d.lid)}</g>${all(d.mouth)}</g>`;
  return `<clipPath id="${id}">${shapes}</clipPath><g fill="${C.ink}" stroke="${C.ink}" stroke-width="11" stroke-linejoin="round">${shapes}</g><g fill="${dark ?? d.dark}">${shapes}</g>`
    + `<g clip-path="url(#${id})"><g transform="translate(-9 -7)" fill="${light ?? d.light}">${shapes}</g>${label ? "" : all(d.details)}</g>`
    + svg(dot(0, 0, 9), C.ink) + front + svg(ring(0, -14, 15, 11), C.ink) + svg(ring(0, -14, 15, 5), "#ece9ff");
}

/* ---------- the woods below ---------- */

export const pine = (x, base, h) => {
  const half = [[0.12, -0.62], [0.06, -0.66], [0.21, -0.3], [0.12, -0.35], [0.3, 0.02]];
  return poly([x, base - h], ...half.map(([a, b]) => [x + a * h, base + b * h]), ...[...half].reverse().map(([a, b]) => [x - a * h, base + b * h]));
};
/** A strip of pines, 1440 wide, that stands on y = 0. */
export const WOODS = [
  poly([0, 0], [0, -52], [190, -30], [420, -14], [720, -10], [1010, -16], [1250, -34], [1440, -58], [1440, 0]),
  ...[[24, 168], [96, 70], [158, 82], [226, 58], [300, 72], [372, 54], [470, 64], [548, 40], [640, 52], [742, 38], [820, 58], [905, 42], [1004, 66], [1082, 50], [1150, 92], [1222, 76], [1288, 138], [1352, 104], [1418, 176]].map(([x, h]) => pine(x, -8, h)),
];

/* ---------- lettering: the name in three scripts, drawn with one round pen ---------- */

const box = (x, y, w, h, r) => { // a link of the chain, as a closed line
  const a = [...arc(x + w - r, y + r, r, -90, 0, 6), ...arc(x + w - r, y + h - r, r, 0, 90, 6), ...arc(x + r, y + h - r, r, 90, 180, 6), ...arc(x + r, y + r, r, 180, 270, 6)];
  return [...a, a[0]];
};
/** 100 high. Each glyph: width and lines. */
const GLYPHS = {
  一: [100, [[[8, 52], [92, 52]]]],
  串: [100, [box(24, 14, 52, 28, 11), box(14, 52, 72, 32, 13), [[50, 0], [50, 100]]]],
  キ: [100, [[[16, 30], [84, 25]], [[8, 62], [92, 54]], [[43, 2], [57, 98]]]],
  ー: [92, [[[8, 52], [84, 52]]]],
  ト: [70, [[[18, 2], [18, 98]], [[18, 40], [62, 62]]]],
  モ: [100, [[[18, 16], [82, 16]], [[8, 50], [92, 50]], [[45, 16], [45, 76], ...arc(61, 76, 16, 180, 90, 8), [88, 92]]]],
  K: [62, [[[0, 0], [0, 100]], [[58, 0], [0, 60]], [[21, 40], [62, 100]]]],
  e: [60, [[[0, 70], [60, 70], ...arc(30, 70, 30, 0, -312, 30)]]],
  y: [56, [[[0, 40], [28, 100]], [[56, 40], [20, 126]]]],
  T: [58, [[[0, 0], [70, 0]], [[35, 0], [35, 100]]]],
  o: [60, [arc(30, 70, 30, 0, 360, 36)]],
  m: [84, [[[0, 40], [0, 100]], [[0, 61], ...arc(21, 61, 21, 180, 360, 14), [42, 100]], [[42, 61], ...arc(63, 61, 21, 180, 360, 14), [84, 100]]]],
};
export function letters(word, gap = 26) {
  let x = 0;
  const out = [];
  for (const g of word) {
    const [w, lines] = GLYPHS[g];
    out.push(...lines.map((pts) => pts.map(([a, b]) => [a + x, b])));
    x += w + gap;
  }
  return { width: x - gap, lines: out };
}
export const lettersSvg = (word, w, colors, gap) => letters(word, gap).lines.map((pts, i) => svg(line(w, ...pts), colors[i % colors.length])).join("");

/* ---------- PNG ---------- */

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const seg = (x, y, [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
};
/** Distance from a point to the edge of a shape, negative inside. */
function dist(p, x, y) {
  if (p.t === "c") return Math.hypot(x - p.x, y - p.y) - p.r;
  if (p.t === "o") return Math.abs(Math.hypot(x - p.x, y - p.y) - p.r) - p.w / 2;
  if (p.t === "rr") {
    const qx = Math.abs(x - p.x - p.w / 2) - p.w / 2 + p.r, qy = Math.abs(y - p.y - p.h / 2) - p.h / 2 + p.r;
    return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - p.r;
  }
  let d = Infinity;
  if (p.t === "l") {
    for (let i = 1; i < p.pts.length; i++) d = Math.min(d, seg(x, y, p.pts[i - 1], p.pts[i]));
    return d - p.w / 2;
  }
  let inside = false;
  for (let i = 0, j = p.pts.length - 1; i < p.pts.length; j = i++) {
    const a = p.pts[i], b = p.pts[j];
    d = Math.min(d, seg(x, y, a, b));
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? -d : d;
}
const union = (list, x, y) => list.reduce((d, p) => Math.min(d, dist(p, x, y)), Infinity);

function sheet(w, h, bg) {
  const px = new Float32Array(w * h * 3), back = rgb(bg);
  for (let i = 0; i < px.length; i++) px[i] = back[i % 3];
  /** Paints where sdf(x, y) < 0, inside the given rectangle only. */
  const paint = (sdf, color, [x0, y0, x1, y1] = [0, 0, w, h]) => {
    const k = rgb(color);
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, y1); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, x1); x++) {
      const a = Math.min(1, Math.max(0, 0.5 - sdf(x + 0.5, y + 0.5)));
      if (a) for (let c = 0, i = (y * w + x) * 3; c < 3; c++) px[i + c] += (k[c] - px[i + c]) * a;
    }
  };
  /** The same, in the coordinates of something moved, scaled and turned. */
  const at = (tx, ty, s, deg = 0) => {
    const c = Math.cos((deg * Math.PI) / 180), n = Math.sin((deg * Math.PI) / 180), reach = 300 * s;
    return (sdf, color) => paint((x, y) => {
      const dx = (x - tx) / s, dy = (y - ty) / s;
      return sdf(dx * c + dy * n, -dx * n + dy * c) * s;
    }, color, [tx - reach, ty - reach, tx + reach, ty + reach]);
  };
  return { paint, at, png: () => png(w, h, px) };
}

const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(w, h, px) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, i = 0, o = 0; y < h; y++) { o++; for (let x = 0; x < w * 3; x++) raw[o++] = Math.round(px[i++]); }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

function hang(draw, name, strap) {
  const d = CHARMS[name], up = (sdf) => (x, y) => sdf(x, y - strap), body = (x, y) => union(d.body, x, y);
  draw((x, y) => dist(line(7, [0, 0], [0, strap - 26]), x, y), C.ink);
  draw(up((x, y) => body(x, y) - 5.5), C.ink);
  draw(up(body), d.dark);
  draw(up((x, y) => Math.max(body(x, y), body(x + 9, y + 7))), d.light);
  for (const [p, k] of d.details) draw(up((x, y) => Math.max(body(x, y), dist(p, x, y))), k);
  for (const [p, k] of [[dot(0, 0, 9), C.ink], ...d.cheek, ...d.eye, ...d.mouth, [ring(0, -14, 15, 11), C.ink], [ring(0, -14, 15, 5), "#ece9ff"]]) draw(up((x, y) => dist(p, x, y)), k);
}

/** The picture for shared links, 1200 × 630. */
export function shareImage(word) {
  const s = sheet(1200, 630, C.lilac), shape = (p, k) => s.paint((x, y) => dist(p, x, y), k);
  shape(dot(905, 215, 165), C.cream);
  shape(poly([0, 470], [170, 395], [330, 450], [520, 370], [740, 460], [930, 385], [1200, 330], [1200, 630], [0, 630]), C.hill1);
  shape(poly([0, 560], [240, 480], [430, 545], [640, 490], [860, 560], [1040, 480], [1200, 520], [1200, 630], [0, 630]), C.hill2);
  for (const p of WOODS) {
    const q = poly(...p.pts.map(([x, y]) => [x / 1.2, 634 + y * 0.6])), xs = q.pts.map((a) => a[0]), ys = q.pts.map((a) => a[1]);
    s.paint((x, y) => dist(q, x, y), C.ink, [Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, 630]);
  }
  const y = (t) => 26 + 4 * t * (1 - t) * 92;
  const cord = line(9, ...Array.from({ length: 41 }, (_, i) => [(i / 40) * 1260 - 30, y(i / 40)]));
  s.paint((a, b) => dist(cord, a, b), C.ink, [0, 0, 1200, 140]);
  GARLAND.forEach(([name, t, strap], i) => hang(s.at(t * 1200, y((t * 1200 + 30) / 1260), 0.98, [5, -4, 3, -5, 4][i]), name, strap));
  const { width, lines } = letters(word, word === "KeyTomo" ? 26 : 14), k = Math.min(1.6, 620 / width), x0 = 74, y0 = 368;
  s.paint((a, b) => Math.min(...lines.map((pts) => dist(line(15, ...pts), (a - x0) / k, (b - y0) / k))) * k, C.ink, [x0 - 14, y0 - 14, x0 + width * k + 14, y0 + 134 * k + 14]);
  return s.png();
}

/** The mark as a square icon without transparent corners. Same geometry as ui/mark.svg. */
export function iconImage(size) {
  const s = sheet(size, size, C.ink), k = size / 96, c = Math.cos((-43 * Math.PI) / 180), n = Math.sin((-43 * Math.PI) / 180);
  const draw = (sdf, color) => s.paint((x, y) => {
    const dx = x / k - 48, dy = y / k - 48;
    return sdf(dx * c + dy * n + 48, -dx * n + dy * c + 48) * k;
  }, color);
  const link = (x) => (a, b) => Math.abs(dist(rr(x, 31, 48, 34, 17), a, b)) - 4.5;
  draw(link(9), "#a29bff");
  draw(link(39), "#a3f5dc");
  const over = line(9, ...Array.from({ length: 9 }, (_, i) => { const t = i / 8, u = 1 - t; return [u * u * 52 + 2 * u * t * 57 + t * t * 57, u * u * 36 + 2 * u * t * 41 + t * t * 48]; }));
  draw((a, b) => dist(over, a, b), "#a29bff");
  return s.png();
}
