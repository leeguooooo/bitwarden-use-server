// node site/build.mjs  ->  dist/site/
// KEYTOMO_APK=path/to.apk puts the Android package on the site; it must match android.json. Without it the page says that the file is not there.
// SITE_ORIGIN=https://… (no slash at the end) switches on canonical addresses, the sitemap and indexing. Without it every page is noindex.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as DOCS from "./docs.mjs";
import { C, CHARMS, GARLAND, WOODS, charm, iconImage, lettersSvg, shareImage, svg } from "./draw.mjs";
import * as WORDS from "./words.mjs";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, ".."), dist = join(root, "dist", "site");
const origin = process.env.SITE_ORIGIN ?? "";
if (origin && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) throw new Error("SITE_ORIGIN must look like https://example.org, without a path or a slash at the end");
const abs = (path) => origin + path;

const LANGS = { zh: WORDS.zh, en: WORDS.en, ja: WORDS.ja };
const HREFLANG = { zh: "zh-Hans", en: "en", ja: "ja" };
const PAGES = ["install", "android", "self-host", "migrate", "privacy"];
const PET = { install: "key", android: "card", "self-host": "term", migrate: "card", privacy: "face" };

/* ---------- the three languages must have the same parts ---------- */

const shape = (v) => (Array.isArray(v) ? `[${v.map(shape)}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${k}:${shape(v[k])}`)}}` : "s");
for (const l of ["en", "ja"]) {
  for (const k of new Set([...Object.keys(WORDS.zh), ...Object.keys(LANGS[l])])) if (shape(WORDS.zh[k]) !== shape(LANGS[l][k])) throw new Error(`words.mjs: ${l}.${k} differs from zh`);
  for (const p of PAGES) {
    const a = DOCS.zh[p].blocks, b = DOCS[l][p].blocks;
    a.forEach((x, i) => { if (x[0] !== b[i]?.[0] || shape(x) !== shape(b[i])) throw new Error(`docs.mjs: ${l}.${p} block ${i} differs from zh`); });
    if (a.length !== b.length) throw new Error(`docs.mjs: ${l}.${p} has another number of blocks`);
  }
}

/* ---------- files ---------- */

rmSync(dist, { recursive: true, force: true });
const written = new Map();
function put(path, data) {
  const file = join(dist, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  written.set("/" + path, data);
}
/** Under a name with its hash, so that it can be cached for good. */
function asset(name, data) {
  const [, stem, ext] = name.match(/^(.*)\.(\w+)$/), path = `a/${stem}.${createHash("sha256").update(data).digest("hex").slice(0, 10)}.${ext}`;
  put(path, data);
  return "/" + path;
}
const pngSize = (b) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });
const shot = (name) => { const data = readFileSync(join(root, "docs", `${name}.png`)); return { src: asset(`${name}.png`, data), ...pngSize(data) }; };

const mark = readFileSync(join(root, "ui", "mark.svg"), "utf8");
const A = {
  css: asset("style.css", readFileSync(join(here, "style.css"))),
  js: asset("main.js", readFileSync(join(here, "main.js"))),
  icon: asset("mark.svg", mark),
  touch: asset("icon.png", iconImage(180)),
  vault: shot("vault"), phone: shot("mobile"),
};
const ANDROID = JSON.parse(readFileSync(join(here, "android.json"), "utf8"));
const apk = (() => {
  if (!process.env.KEYTOMO_APK) return "";
  const data = readFileSync(process.env.KEYTOMO_APK);
  if (data.length !== ANDROID.bytes || createHash("sha256").update(data).digest("hex") !== ANDROID.sha256) throw new Error("KEYTOMO_APK is not the file described in android.json");
  return asset(ANDROID.file, data);
})();
const OG = Object.fromEntries(Object.entries(LANGS).map(([l, t]) => [l, asset(`share-${l}.png`, shareImage(t.word))]));

/* ---------- pieces ---------- */

const plain = (s) => s.replace(/<br>/g, " ").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<");
const attr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
const cmd = (t, code) => `<div class="cmd"><code tabindex="0">${code}</code><button type="button" data-copy="${attr(t.copied)}" hidden>${t.copy}</button></div>`;

const spark = (x, y, r) => `<path d="M${x} ${y - r}Q${x} ${y} ${x + r * 0.7} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r * 0.7} ${y}Q${x} ${y} ${x} ${y - r}Z"/>`;
const STARS = [[120, 210, 4], [262, 330, 0], [390, 180, 3], [548, 420, 4], [610, 250, 0], [700, 160, 3], [660, 470, 0], [880, 96, 4], [1250, 500, 3], [1256, 130, 0], [1330, 240, 4], [1390, 430, 0], [60, 460, 3], [470, 530, 3], [760, 500, 4]]
  .map(([x, y, r]) => (r ? `<circle cx="${x}" cy="${y}" r="${r}"/>` : spark(x, y, 20))).join("");
const woods = (color) => WOODS.map((p) => svg(p, color)).join("");

const strap = (from, to) => `<path d="M0 ${from}V${to}" stroke="${C.ink}" stroke-width="7" stroke-linecap="round" fill="none"/>`;
/** One charm that hangs into a section from above. */
const pet = (name) => `<svg class="pet" viewBox="-90 -150 180 ${CHARMS[name].h + 162}" aria-hidden="true"><g class="sway">${strap(-1600, -26)}${charm(name)}</g></svg>`;

/** How far a charm reaches to each side, with its outline. */
const half = (name) => 6 + Math.max(...CHARMS[name].body.map((p) => (p.t === "c" ? Math.abs(p.x) + p.r : Math.max(Math.abs(p.x), Math.abs(p.x + p.w)))));

function garland() {
  // Where things hang on a 1440 wide screen; main.js moves them from here.
  const y = (t) => 84 + 4 * t * (1 - t) * 118;
  const beads = [[0.045, C.coral, 11], [0.2, C.mint, 12], [0.4, C.butter, 10], [0.6, C.coral, 12], [0.8, C.cream, 11], [0.955, C.mint, 10]];
  return `<svg class="garland" viewBox="0 0 1440 540" preserveAspectRatio="xMidYMin meet" aria-hidden="true">
<path class="cord" d="M-30 78Q720 326 1470 78"/><path class="twist" d="M-30 78Q720 326 1470 78"/>
${beads.map(([t, k, r]) => `<circle class="bead" cx="${1440 * t}" cy="${y(t).toFixed(1)}" r="${r}" fill="${k}"/>`).join("")}
${GARLAND.map(([name, t, len]) => `<g class="charm" data-t="${t}" data-strap="${len}" data-h="${CHARMS[name].h}" data-half="${half(name)}" transform="translate(${1440 * t} ${y(t).toFixed(1)})"><g class="strap">${strap(0, len - 26)}</g><g class="hang" transform="translate(0 ${len})">${charm(name)}</g></g>`).join("\n")}
</svg>`;
}

const bunch = () => {
  const keys = [["1", "#ffd66e", "#efa43c"], ["2", "#ff8262", "#d9502f"], ["3", "#bcb7ff", "#8c82f2"]];
  return `<svg class="bunch" id="bunch" data-on="1" viewBox="0 0 600 480" aria-hidden="true"><g transform="translate(230 150)">
<path d="M0 -132V-1600" stroke="${C.ink}" stroke-width="9" fill="none"/>
${keys.map(([n, light, dark]) => `<g class="k k${n}"><g transform="scale(1.05)">${strap(0, 42)}<g transform="translate(0 70)">${charm("key", { label: n, light, dark })}</g></g></g>`).join("")}
<circle cy="-66" r="66" fill="none" stroke="${C.ink}" stroke-width="24"/><circle cy="-66" r="66" fill="none" stroke="${C.cream}" stroke-width="12"/></g></svg>`;
};

const langLinks = (l, page) => Object.entries(LANGS).map(([k, t]) => `<a href="/${k}/${page ? page + "/" : ""}" lang="${t.lang}" hreflang="${HREFLANG[k]}"${k === l ? ' aria-current="true"' : ""}>${t.name}</a>`).join("");
const navLinks = (l, page) => PAGES.map((p) => `<a href="/${l}/${p}/"${p === page ? ' aria-current="page"' : ""}>${LANGS[l].nav[p]}</a>`).join("");

const header = (l, page) => {
  const t = LANGS[l];
  return `<a class="skip" href="#main">${t.skip}</a>
<header>
<a class="brand" href="/${l}/"><img src="${A.icon}" width="40" height="40" alt="">${t.brand}${l === "en" ? "" : "<span>KeyTomo</span>"}</a>
<nav class="wide" aria-label="${t.menu}">${navLinks(l, page)}</nav>
<nav class="langs" aria-label="${t.langs}">${langLinks(l, page)}</nav>
<details class="menu"><summary>${t.menu}</summary><nav aria-label="${t.menu}">${navLinks(l, page)}<p>${langLinks(l, page)}</p></nav></details>
</header>`;
};

const footer = (l, page) => {
  const t = LANGS[l];
  return `<footer>
<svg class="edge" viewBox="0 -186 1440 186" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${woods(C.ink)}</svg>
<div class="foot">
<svg class="glyphs" viewBox="-8 -10 230 120" role="img" aria-label="一串">${lettersSvg("一串", 13, [C.cream, C.lilac, C.mint, C.butter], 14)}</svg>
<div>
<p class="names"><b>KeyTomo</b> <span lang="zh-CN">一串</span> <span lang="ja">キートモ</span></p>
<p>${t.nameP}</p>
<nav aria-label="${t.menu}"><a href="/${l}/">${t.brand}</a>${navLinks(l, page)}</nav>
<nav aria-label="${t.langs}">${langLinks(l, page)}</nav>
<p class="bye">${t.bye}</p>
</div>
</div>
</footer>`;
};

function html({ l, page, title, description, ld, body, kind, og = true, index = true }) {
  const t = LANGS[l], path = `/${l}/${page ? page + "/" : ""}`;
  const alternates = origin && index
    ? `<link rel="canonical" href="${abs(path)}">\n${Object.keys(LANGS).map((k) => `<link rel="alternate" hreflang="${HREFLANG[k]}" href="${abs(`/${k}/${page ? page + "/" : ""}`)}">`).join("\n")}\n<link rel="alternate" hreflang="x-default" href="${abs(`/en/${page ? page + "/" : ""}`)}">\n<meta property="og:url" content="${abs(path)}">`
    : `<meta name="robots" content="noindex">`;
  const share = og ? `<meta property="og:type" content="website">
<meta property="og:site_name" content="KeyTomo">
<meta property="og:locale" content="${t.locale}">
${Object.entries(LANGS).filter(([k]) => k !== l).map(([, x]) => `<meta property="og:locale:alternate" content="${x.locale}">`).join("\n")}
<meta property="og:title" content="${attr(title)}">
<meta property="og:description" content="${attr(description)}">
<meta property="og:image" content="${abs(OG[l])}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${attr(t.brand)} KeyTomo">
<meta name="twitter:card" content="summary_large_image">` : "";
  return `<!doctype html>
<html lang="${t.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${attr(title)}</title>
<meta name="description" content="${attr(description)}">
${alternates}
${share}
<meta name="theme-color" content="${C.lilac}">
<link rel="icon" type="image/svg+xml" href="${A.icon}">
<link rel="apple-touch-icon" href="${A.touch}">
<link rel="stylesheet" href="${A.css}">
<script type="module" src="${A.js}"></script>
${ld ? `<script type="application/ld+json">${json(ld)}</script>` : ""}
</head>
<body class="${kind}">
${body}
</body>
</html>
`;
}

/* ---------- home ---------- */

function home(l) {
  const t = LANGS[l], url = abs(`/${l}/`);
  const receipt = t.sources.map(([name, format, file, limit, skipped], i) => {
    const rows = [["Cloud Notes", "alex@example.org", "add"], ["North Coffee", "alex@example.org", "add"], ["Forest Mail", "design@example.org", "same"], [skipped, "", "skip"]];
    return `<div class="receipt" data-panel="${i}"${i ? " hidden" : ""}>
<p class="from"><b>${name}</b><span>${format}</span></p>
<p class="file">${file} · ${limit}</p>
<ul>${rows.map(([a, b, m]) => `<li><span>${a}${b ? `<small>${b}</small>` : ""}</span><em class="mark-${m}">${t.marks[m]}</em></li>`).join("")}</ul>
<p class="sum"><b>${t.total}</b><span>${t.marks.add} 2</span><span>${t.marks.same} 1</span><span>${t.marks.skip} 1</span></p>
<p class="stub" data-wet="${attr(t.wet)}">${t.dry}</p>
<p class="made">${t.sample}</p>
</div>`;
  }).join("\n");

  const body = `${header(l, "")}
<main id="main">
<section class="hero" id="hero">
<svg class="disc" viewBox="0 0 400 400" aria-hidden="true"><circle cx="200" cy="200" r="198" fill="${C.cream}"/><circle class="bite" cx="200" cy="200" r="190"/></svg>
<svg class="land" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g class="stars" fill="#ffe9c9">${STARS}</g>
<path class="far" d="M0 660L180 575L330 625L520 535L760 645L980 550L1180 625L1440 500V900H0Z"/><path class="near" d="M0 770L260 690L470 765L700 700L940 780L1200 700L1440 765V900H0Z"/><g transform="translate(0 901)">${woods(C.ink)}</g></svg>
<div class="say">
<h1>${t.h1}</h1>
<div class="aside">
<p class="lead">${t.lead}</p>
${cmd(t, "keytomo setup")}
<p class="small">${t.gate} <a href="/${l}/install/">${t.more}</a></p>
<button type="button" class="lock" id="lock" aria-pressed="false" data-on="${attr(t.unlock)}" data-off="${attr(t.lock)}" hidden><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path class="shackle" d="M7 11V7a5 5 0 0 1 10 0v4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><rect x="4" y="11" width="16" height="11" rx="3.5" fill="currentColor"/></svg><span>${t.lock}</span></button>
</div>
</div>
${garland()}
</section>

<section class="any" id="any">
<div class="spread">
<div class="words"><h2>${t.anyH}</h2><p class="lead">${t.anyP}</p></div>
<figure>
<div class="board" data-swing><img src="${A.vault.src}" width="${A.vault.w}" height="${A.vault.h}" alt="${attr(t.vaultAlt)}" loading="lazy" decoding="async"></div>
<div class="phone"><img src="${A.phone.src}" width="${A.phone.w}" height="${A.phone.h}" alt="${attr(t.phoneAlt)}" loading="lazy" decoding="async"></div>
<figcaption>${t.shot}</figcaption>
</figure>
</div>
<div class="ledger">
<h3>${t.testedH}</h3>
<ul>${t.tested.map(([s, a, b]) => `<li class="${s}"><b>${a}</b><span>${b}</span><em>${t.states[s]}</em></li>`).join("")}</ul>
</div>
<svg class="edge facets" viewBox="0 0 1440 150" preserveAspectRatio="none" aria-hidden="true"><path d="M0 110L210 40L400 96L640 14L880 92L1090 34L1440 120V151H0Z" fill="#6fdcbe"/><path d="M0 150L300 84L560 132L820 74L1120 136L1440 66V151H0Z" fill="${C.mint}"/></svg>
</section>

<section class="ways" id="start">
${bunch()}
<div class="words">
<h2>${t.waysH}</h2><p class="lead">${t.waysP}</p>
${cmd(t, "keytomo setup")}
<div class="choices">${t.ways.map(([a, b], i) => `<details name="way" data-way="${i + 1}"${i ? "" : " open"}><summary><i>${i + 1}</i>${a}</summary><p>${b}</p></details>`).join("")}</div>
<p class="small">${t.waysNote}</p>
</div>
</section>

<section class="move" id="move">
<div class="words">
<h2>${t.moveH}</h2><p class="lead">${t.moveP}</p>
<p class="label" id="pick">${t.pick}</p>
<div class="slips" role="group" aria-labelledby="pick">${t.sources.map(([a, b, file], i) => `<button type="button" data-source="${i}" data-file="${file}" aria-pressed="${!i}"><b>${a}</b> ${b}</button>`).join("")}</div>
<div class="cmd"><code tabindex="0" id="import">keytomo import <span data-file>${t.sources[0][2]}</span><span data-flag> --preview</span></code><button type="button" data-copy="${attr(t.copied)}" hidden>${t.copy}</button></div>
<p class="after"><button type="button" class="text" id="flag" data-drop="${attr(t.drop)}" data-keep="${attr(t.keep)}" hidden>${t.drop}</button><a href="/${l}/migrate/">${t.moveMore}</a></p>
</div>
<div class="printer" id="printer" aria-live="polite"><div class="slot" aria-hidden="true"></div>
${receipt}
</div>
</section>

<section class="day" id="day">
<div class="title"><h2>${t.dayH}</h2>${pet("note")}</div>
<ol class="string">${t.day.map(([a, b]) => `<li><h3>${a}</h3><p>${b}</p></li>`).join("")}</ol>
</section>

<section class="warn" id="preview">
<div class="tag" data-swing><div class="face">
<i class="hole" aria-hidden="true"></i>
<div><h2>${t.tagH}</h2><p class="lead">${t.tagP}</p></div>
<ul>${t.tag.map((x) => `<li>${x}</li>`).join("")}</ul>
</div></div>
</section>

<section class="faq" id="faq">
<h2>${t.faqH}</h2>
<div>${t.faq.map(([q, a], i) => `<details${i < 2 ? " open" : ""}><summary>${q}</summary><p>${a}</p></details>`).join("\n")}</div>
</section>
</main>
${footer(l, "")}`;

  const ld = { "@context": "https://schema.org", "@graph": [
    { "@type": "WebSite", "@id": `${abs("/")}#site`, name: "KeyTomo", alternateName: ["一串", "キートモ"], url: abs("/"), inLanguage: Object.values(LANGS).map((x) => x.lang) },
    { "@type": "SoftwareApplication", "@id": `${abs("/")}#app`, name: "KeyTomo", alternateName: ["一串", "キートモ"], description: t.description, url, image: abs(OG[l]), applicationCategory: "SecurityApplication", operatingSystem: "Web, macOS, Linux, Android, iOS", creativeWorkStatus: "Developer preview", inLanguage: t.lang },
    { "@type": "FAQPage", "@id": `${url}#faq`, url: `${url}#faq`, inLanguage: t.lang, isPartOf: { "@id": `${abs("/")}#site` }, about: { "@id": `${abs("/")}#app` }, mainEntity: t.faq.map(([q, a]) => ({ "@type": "Question", name: plain(q), acceptedAnswer: { "@type": "Answer", text: plain(a) } })) },
  ] };
  return html({ l, page: "", title: t.title, description: t.description, ld, body, kind: "page-home" });
}

/* ---------- the other pages ---------- */

function block(t, [kind, a, b]) {
  if (kind === "p") return `<p>${a}</p>`;
  if (kind === "note") return `<p class="note">${a}</p>`;
  if (kind === "cmd") return cmd(t, a);
  if (kind === "get") return apk ? `<p class="get"><a href="${apk}" download="${ANDROID.file}">${a}</a><span>${b}</span></p>` : `<p class="get"><span>${t.noFile}</span></p>`;
  if (kind === "ol" || kind === "ul") return `<${kind}>${a.map((x) => `<li>${x}</li>`).join("")}</${kind}>`;
  if (kind === "table") return `<div class="table"><table><thead><tr>${a.map((x) => `<th scope="col">${x}</th>`).join("")}</tr></thead><tbody>${b.map(([x, ...rest]) => `<tr><th scope="row">${x}</th>${rest.map((y) => `<td>${y}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  throw new Error(`Unknown block ${kind}`);
}

function doc(l, page) {
  const t = LANGS[l], d = DOCS[l][page], url = abs(`/${l}/${page}/`), heads = d.blocks.filter(([k]) => k === "h");
  let n = 0;
  const text = d.blocks.map((b) => (b[0] === "h" ? `<h2 id="s${++n}">${b[1]}</h2>` : block(t, b))).join("\n");
  const body = `${header(l, page)}
<main id="main">
<div class="head"><div><h1>${d.h1}</h1><p class="lead">${d.lead}</p></div>${pet(PET[page])}</div>
<div class="sheet">
<nav class="toc" aria-label="${d.h1}"><ol>${heads.map(([, x], i) => `<li><a href="#s${i + 1}">${x}</a></li>`).join("")}</ol></nav>
<article>
${text}
</article>
</div>
</main>
${footer(l, page)}`;
  const ld = { "@context": "https://schema.org", "@graph": [
    { "@type": page === "privacy" ? "WebPage" : "TechArticle", "@id": url, url, headline: d.title, name: d.title, description: d.description, inLanguage: t.lang, image: abs(OG[l]), isPartOf: { "@type": "WebSite", "@id": `${abs("/")}#site`, name: "KeyTomo", url: abs("/") } },
    { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: t.brand, item: abs(`/${l}/`) }, { "@type": "ListItem", position: 2, name: d.h1, item: url }] },
  ] };
  return html({ l, page, title: d.title, description: d.description, ld, body, kind: "page-doc" });
}

/* ---------- write ---------- */

for (const l of Object.keys(LANGS)) {
  put(`${l}/index.html`, home(l));
  for (const p of PAGES) put(`${l}/${p}/index.html`, doc(l, p));
}
put("index.html", home("en")); // the bare address is the English page; its canonical is /en/
put("404.html", html({
  l: "en", page: "", title: "404 · KeyTomo", description: "This page does not exist.", kind: "page-lost", og: false, index: false,
  body: `${header("en", "")}
<main id="main"><div class="head"><div><h1>404</h1><p class="lead">Nothing hangs here.<br><span lang="zh-CN">这里什么都没挂。</span><br><span lang="ja">ここには何も掛かっていません。</span></p><p class="ways-back">${Object.entries(LANGS).map(([k, t]) => `<a href="/${k}/" lang="${t.lang}">${t.brand}</a>`).join("")}</p></div>${pet("term")}</div></main>
${footer("en", "")}`,
}));

const paths = ["", ...PAGES];
put("robots.txt", origin ? `User-agent: *\nAllow: /\n\nSitemap: ${abs("/sitemap.xml")}\n` : "# SITE_ORIGIN was not set: every page says noindex, and crawlers have to be let in to read that.\nUser-agent: *\nAllow: /\n");
put("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${origin ? paths.flatMap((p) => Object.keys(LANGS).map((l) => {
    const at = (k) => abs(`/${k}/${p ? p + "/" : ""}`);
    return `<url><loc>${at(l)}</loc>${Object.keys(LANGS).map((k) => `<xhtml:link rel="alternate" hreflang="${HREFLANG[k]}" href="${at(k)}"/>`).join("")}<xhtml:link rel="alternate" hreflang="x-default" href="${at("en")}"/></url>`;
  })).join("\n") : "<!-- SITE_ORIGIN was not set -->"}
</urlset>
`);

const e = WORDS.en;
put("llms.txt", `# KeyTomo (一串, キートモ)

> ${e.description}

KeyTomo is a developer preview. It has not had an independent security audit, and it is meant for synthetic data only. The CLI and the Android preview APK are public downloads, free for personal and noncommercial use; commercial use needs permission. One server has one owner. It is an independent project and is not affiliated with or endorsed by Bitwarden.

## Facts

- Hosting: your own Cloudflare account, with Workers, D1 and a SQLite Durable Object. No R2 or custom domain needed.
- Install: \`brew install leeguooooo/tap/keytomo\` on macOS or Linux, or the install script from https://github.com/leeguooooo/keytomo/releases. Then run \`keytomo setup\`. An existing \`bwu\` command is not overwritten.
- Setup choices: ${e.ways.map(([a], i) => `(${i + 1}) ${a}`).join("; ")}.
- Migration center (preview feature): recognizes files locally. \`keytomo import ./sample.csv --preview\` shows counts without saving any items. Without \`--preview\` it writes after manual confirmation.
- Import formats: ${e.sources.map(([a, b, , limit]) => `${a} ${b} (${limit})`).join("; ")}. Unsupported content is skipped.
${e.tested.map(([s, a, b]) => `- ${a}: ${e.states[s]}. ${b}.`).join("\n")}

## Pages

${Object.entries(LANGS).map(([l, t]) => `### ${t.name}\n\n- [${t.title}](${abs(`/${l}/`)}): ${t.description}\n${PAGES.map((p) => `- [${DOCS[l][p].title}](${abs(`/${l}/${p}/`)}): ${DOCS[l][p].description}`).join("\n")}`).join("\n\n")}

## Questions

${e.faq.map(([q, a]) => `### ${q}\n\n${plain(a)}`).join("\n\n")}
`);

put("_headers", `/*
  Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
${origin ? "" : "  X-Robots-Tag: noindex\n"}
/a/*
  Cache-Control: public, max-age=31536000, immutable
`);

/* ---------- check what was written ---------- */

const wrong = [];
for (const [path, data] of written) {
  if (!path.endsWith(".html")) continue;
  if (/<(input|form|iframe)\b/i.test(data)) wrong.push(`${path}: has a form field or a frame`);
  const kind = data.match(/<body class="([^"]*)"/)[1];
  if (!/^page-\w+$/.test(kind) || readFileSync(join(here, "style.css"), "utf8").includes(`.${kind} {`)) wrong.push(`${path}: the class of <body> must not be one that lays out a part of the page`);
  if (/\sstyle="/.test(data)) wrong.push(`${path}: has a style attribute, which the CSP blocks`);
  const ids = [...data.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) wrong.push(`${path}: id ${id} is there twice`);
  for (const [, href] of data.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    if (/^https:/.test(href)) continue;
    if (href.startsWith("#")) { if (!ids.includes(href.slice(1))) wrong.push(`${path}: nothing at ${href}`); continue; }
    const to = new URL(href, `https://x${path.replace(/index\.html$/, "")}`).pathname;
    if (!written.has(to.endsWith("/") ? `${to}index.html` : to)) wrong.push(`${path}: broken link ${href}`);
  }
}
if (wrong.length) throw new Error(wrong.join("\n"));
console.log(`dist/site: ${written.size} files, ${origin ? `for ${origin}` : "noindex (SITE_ORIGIN is not set)"}`);
