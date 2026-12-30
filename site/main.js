// The page works without this. It adds the swing, the lock, the copy buttons and the list of the move. It stores and sends nothing.
const $ = (s, at = document) => at.querySelector(s), $$ = (s, at = document) => [...at.querySelectorAll(s)];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ---------- copy ---------- */

for (const b of $$("[data-copy]")) {
  const label = b.textContent, code = $("code", b.parentElement);
  b.hidden = false;
  b.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(code.textContent.trim()); } catch { getSelection().selectAllChildren(code); return; }
    b.textContent = b.dataset.copy;
    setTimeout(() => { b.textContent = label; }, 1600);
  });
}

/* ---------- the menu on a phone ---------- */

const menu = $(".menu");
if (menu) {
  addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.open = false; });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && menu.open) { menu.open = false; $("summary", menu).focus(); } });
}

/* ---------- things that swing in once ---------- */

const seen = new IntersectionObserver((list) => {
  for (const { isIntersecting, target } of list) if (isIntersecting) { target.classList.add("swung"); seen.unobserve(target); }
}, { threshold: 0.2 });
$$("[data-swing]").forEach((x) => seen.observe(x));

/* ---------- three keys ---------- */

for (const d of $$("[data-way]")) d.addEventListener("toggle", () => {
  if (!d.open) return;
  $("#bunch").dataset.on = d.dataset.way;
  for (const other of $$("[data-way]")) if (other !== d) other.open = false; // for browsers without <details name>
});

/* ---------- the list before the move ---------- */

const printer = $("#printer");
if (printer) {
  const flag = $("#flag"), panels = $$("[data-panel]", printer);
  let source = 0, dry = true;
  const print = () => {
    panels.forEach((p, i) => { p.hidden = i !== source; });
    if (!still.matches) panels[source].animate([{ clipPath: "inset(0 0 100% 0)", transform: "translateY(-12px)" }, { clipPath: "inset(0 0 0 0)", transform: "none" }], { duration: 850, easing: "steps(14)" });
  };
  for (const b of $$("[data-source]")) b.addEventListener("click", () => {
    source = +b.dataset.source;
    for (const x of $$("[data-source]")) x.setAttribute("aria-pressed", String(x === b));
    $("#import [data-file]").textContent = b.dataset.file;
    print();
  });
  for (const s of $$(".stub", printer)) s.dataset.dry = s.textContent;
  flag.hidden = false;
  flag.addEventListener("click", () => {
    dry = !dry;
    $("#import [data-flag]").textContent = dry ? " --preview" : "";
    flag.textContent = dry ? flag.dataset.drop : flag.dataset.keep;
    printer.classList.toggle("wet", !dry);
    for (const s of $$(".stub", printer)) s.textContent = dry ? s.dataset.dry : s.dataset.wet;
  });
}

/* ---------- the cord with five charms ---------- */

const hero = $("#hero"), art = $(".garland");
if (hero && art) {
  const title = $("h1", hero), lock = $("#lock"), cord = $(".cord", art), twist = $(".twist", art), beads = $$(".bead", art);
  const G = 2600; // pull downwards, px/s²
  const items = $$(".charm", art).map((el) => ({
    el, strapEl: $(".strap path", el), hang: $(".hang", el), look: $(".look", el),
    t: +el.dataset.t, len: +el.dataset.strap, h: +el.dataset.h, half: +el.dataset.half, slack: 6, most: [-1, 1],
    x: 0, y: 0, ox: 0, oy: 0, vx: 0, vy: 0, a: 0, w: 0, strap: 0, lx: 0, ly: 0, grab: null,
  }));
  let W = 0, scale = 1, ends = [], time = 0, last = 0, raf = 0, visible = true, mouse = null, lastScroll = scrollY;

  /** Sizes everything so that no charm reaches the words below it. */
  function layout() {
    const box = hero.getBoundingClientRect(), small = innerWidth <= 820;
    W = box.width;
    art.removeAttribute("viewBox");
    const top = small ? 74 : 84, sag = Math.min(W * 0.082, 130), words = [title, $(".aside", hero)].map((x) => x.getBoundingClientRect());
    for (const c of items) {
      c.x = c.t * W; c.y = top + 4 * c.t * (1 - c.t) * sag;
      const under = words.filter((r) => r.left - box.left < c.x + 120 && r.right - box.left > c.x - 120);
      c.floor = Math.min(...(under.length ? under : words).map((r) => r.top)) - box.top - 26;
    }
    scale = clamp(Math.min(W / (small ? 820 : 626), ...items.map((c) => (c.floor - c.y) / (c.len + c.h))), small ? 0.36 : 0.4, 1.5);
    // On a phone all five have to fit side by side, with the same gap between them.
    const gap = (W - items.reduce((sum, c) => sum + 2 * c.half * scale, 0)) / (items.length + 1);
    if (small) {
      let x = 0;
      for (const c of items) {
        c.x = x + gap + c.half * scale; x = c.x + c.half * scale;
        c.y = top + 4 * (c.x / W) * (1 - c.x / W) * sag;
      }
    }
    // Where there is room left, the straps get longer, each by its own share, so that the charms never stand in a row.
    items.forEach((c, i) => {
      const most = clamp(((c.floor - c.y) / scale - c.h) / c.len, 1, 2.8);
      c.strap = c.len * (1 + (most - 1) * [0.9, 0.35, 0.7, 0.95, 0.5][i]);
      c.strapEl.setAttribute("d", `M0 0V${(c.strap - 26).toFixed(1)}`);
      c.hang.setAttribute("transform", `translate(0 ${c.strap.toFixed(1)})`);
      // How far it may bounce down and swing out by itself: not onto the words, not off the screen.
      c.slack = Math.max(4, c.floor + 14 - c.y - (c.strap + c.h) * scale);
      const low = (c.strap + c.h * 0.6) * scale, lean = (room) => Math.asin(clamp((room - c.half * scale - 3) / low, 0.02, 0.9));
      const near = c.half * scale + 3 + gap / 2;
      c.most = small ? [-lean(near), lean(near)] : [-lean(W - c.x), lean(c.x)];
    });
    ends = [[-30, top - 8], [W + 30, top - 8]];
    draw();
  }

  function step(dt) {
    const calm = document.body.classList.contains("locked") ? 0.35 : 1;
    items.forEach((c, i) => {
      const left = items[i - 1] ?? { ox: 0, oy: 0 }, right = items[i + 1] ?? { ox: 0, oy: 0 };
      const reach = (c.strap + c.h * 0.5) * scale;
      let ax = -70 * c.ox + 60 * (left.ox + right.ox - 2 * c.ox) - 7 * c.vx, ay = -70 * c.oy + 60 * (left.oy + right.oy - 2 * c.oy) - 7 * c.vy;
      if (c.grab) {
        const dx = c.grab.x - c.x - c.ox, dy = c.grab.y - c.y - c.oy, d = Math.hypot(dx, dy) || 1, pull = clamp(d - c.grab.d, -60, 240);
        ax += (dx / d) * pull * 90; ay += (dy / d) * pull * 90;
        let turn = Math.atan2(-dx, dy) - c.grab.a - c.a;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        c.w += (turn * 260 - c.w * 26) * dt;
      } else {
        const wind = Math.sin(time * 1.1 + i * 1.7) * 0.42 * calm;
        c.w += (-(G / reach) * Math.sin(c.a) + (ax / reach) * Math.cos(c.a) - 0.9 * c.w + wind) * dt;
      }
      c.w = clamp(c.w, -16, 16);
      c.a += c.w * dt;
      c.vx += ax * dt; c.vy += ay * dt;
      c.ox += c.vx * dt; c.oy += c.vy * dt;
      if (c.grab) return;
      // Springs, not walls: a charm that was let go outside its room glides back.
      if (c.oy > c.slack) c.vy -= ((c.oy - c.slack) * 600 + c.vy * 20) * dt;
      const a = clamp(c.a, ...c.most);
      if (a !== c.a) c.w += ((a - c.a) * 500 - c.w * 14) * dt;
    });
  }

  const n = (v) => v.toFixed(1);
  function draw() {
    const pts = [ends[0], ...items.map((c) => [c.x + c.ox, c.y + c.oy]), ends[1]], at = (i) => pts[clamp(i, 0, pts.length - 1)];
    let d = `M${n(pts[0][0])} ${n(pts[0][1])}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p = at(i - 1), a = at(i), b = at(i + 1), q = at(i + 2);
      const c1 = [a[0] + (b[0] - p[0]) / 6, a[1] + (b[1] - p[1]) / 6], c2 = [b[0] - (q[0] - a[0]) / 6, b[1] - (q[1] - a[1]) / 6];
      d += `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(b[0])} ${n(b[1])}`;
      const bead = beads[i], mid = (k) => (a[k] + 3 * c1[k] + 3 * c2[k] + b[k]) / 8;
      if (bead) { bead.setAttribute("cx", n(mid(0))); bead.setAttribute("cy", n(mid(1))); }
    }
    cord.setAttribute("d", d); twist.setAttribute("d", d);
    for (const c of items) {
      const x = c.x + c.ox, y = c.y + c.oy;
      c.el.setAttribute("transform", `translate(${n(x)} ${n(y)}) rotate(${((c.a * 180) / Math.PI).toFixed(2)}) scale(${scale.toFixed(3)})`);
      // They look at the pointer.
      let lx = 0, ly = 0;
      if (mouse) {
        const r = (c.strap + 50) * scale, dx = mouse.x - x + Math.sin(c.a) * r, dy = mouse.y - y - Math.cos(c.a) * r, m = Math.hypot(dx, dy) || 1, k = Math.min(m / 40, 6) / m;
        lx = (dx * Math.cos(c.a) + dy * Math.sin(c.a)) * k; ly = (-dx * Math.sin(c.a) + dy * Math.cos(c.a)) * k;
      }
      c.lx += (lx - c.lx) * 0.14; c.ly += (ly - c.ly) * 0.14;
      c.look.setAttribute("transform", `translate(${n(c.lx)} ${n(c.ly)})`);
    }
  }

  function tick(ms) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min((ms - last) / 1000, 0.05);
    last = ms; time += dt;
    const steps = Math.max(1, Math.ceil(dt / 0.006));
    for (let i = 0; i < steps; i++) step(dt / steps);
    draw();
  }
  function run() {
    cancelAnimationFrame(raf);
    if (visible && !document.hidden && !still.matches) { last = performance.now(); raf = requestAnimationFrame(tick); }
  }

  const place = (e) => { const r = hero.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  for (const c of items) {
    c.el.addEventListener("pointerdown", (e) => {
      if (still.matches || e.button) return;
      const p = place(e), dx = p.x - c.x - c.ox, dy = p.y - c.y - c.oy;
      c.grab = { ...p, d: Math.hypot(dx, dy), a: Math.atan2(-dx, dy) - c.a, from: p };
      c.el.setPointerCapture(e.pointerId);
      c.el.classList.add("held");
      if (e.pointerType === "mouse") e.preventDefault();
    });
    c.el.addEventListener("pointermove", (e) => {
      const p = place(e);
      if (c.grab) Object.assign(c.grab, p);
      else if (e.pointerType === "mouse" && !still.matches) c.w -= clamp(e.movementX, -30, 30) * 0.035; // brushing past sets it swinging
    });
    const drop = (e) => {
      if (!c.grab) return;
      const p = place(e), tap = e.type === "pointerup" && Math.hypot(p.x - c.grab.from.x, p.y - c.grab.from.y) < 6;
      c.grab = null;
      c.el.classList.remove("held");
      if (tap) c.w += p.x > c.x ? 5 : -5;
    };
    c.el.addEventListener("pointerup", drop);
    c.el.addEventListener("pointercancel", drop);
  }
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") mouse = place(e); }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => { mouse = null; });
  addEventListener("scroll", () => {
    const by = clamp(scrollY - lastScroll, -80, 80);
    lastScroll = scrollY;
    if (visible) items.forEach((c, i) => { c.vy += by * 1.6; c.w += by * 0.006 * (i % 2 ? 1 : -1); });
  }, { passive: true });

  lock.hidden = false;
  lock.addEventListener("click", () => {
    const shut = document.body.classList.toggle("locked");
    lock.setAttribute("aria-pressed", String(shut));
    $("span", lock).textContent = shut ? lock.dataset.on : lock.dataset.off;
    if (!still.matches) items.forEach((c, i) => { c.vy += 260; c.w += (i % 2 ? 1 : -1) * 1.6; });
  });

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; run(); }).observe(hero);
  new ResizeObserver(layout).observe(hero);
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", () => { items.forEach((c) => Object.assign(c, { ox: 0, oy: 0, vx: 0, vy: 0, a: 0, w: 0, grab: null })); layout(); run(); });
  document.fonts?.ready.then(layout);
  layout();
  // The first swing, from the side the cord was thrown from.
  if (!still.matches) items.forEach((c, i) => { c.a = clamp(0.3 - i * 0.04, ...c.most); });
  run();
}
