// Moving skies behind the forecast: sun, clouds, rain, storms, snow, fog, wind and starry nights.
// The colors are in farm.css (.sky-*); this reads the forecast's words and draws what moves.
window.Sky = (() => {
  // National Weather Service wording -> { kind, amount }. amount scales how hard it rains or snows.
  function read(short, chance) {
    const t = String(short || "").toLowerCase();
    const amount = /heavy|blizzard/.test(t) ? 1.7 : /light|drizzle|flurr|chance|isolated|scattered|patchy/.test(t) ? .55 : 1;
    const snow = /snow|flurr|blizzard|wintry/.test(t), ice = /sleet|freezing rain|freezing drizzle|ice pellets/.test(t), rain = /rain|shower|drizzle/.test(t);
    let kind = /thunder|t-?storm/.test(t) ? "storm" : ice || (snow && /rain|drizzle/.test(t)) ? "mix" : snow ? "snow" : rain ? "rain" : /fog|haze|smoke|mist|dust/.test(t) ? "fog"
      : /mostly cloudy|overcast|^cloudy|increasing clouds/.test(t) ? "cloudy" : /partly|mostly sunny|mostly clear|clouds|clearing/.test(t) ? "partly" : /wind|breezy|blust/.test(t) ? "wind" : /cloud/.test(t) ? "cloudy" : "clear";
    return { kind, amount, wet: ["storm", "mix", "snow", "rain"].includes(kind), chance: chance ?? null };
  }
  // What it's like right now. A slight chance of rain is a cloudy sky, not a rainy one.
  function scene(short, chance) {
    const r = read(short, chance);
    return r.wet && (/slight chance|isolated/i.test(short) || (chance != null && chance < 30)) ? { ...r, kind: "cloudy" } : r;
  }
  // True once the sun is about 4 degrees under the horizon.
  function dark(lat, lon, at = new Date()) {
    const rad = Math.PI / 180, day = at / 864e5 - 10957.5, m = (357.529 + .98560028 * day) * rad;
    const l = (280.459 + .98564736 * day + 1.915 * Math.sin(m) + .02 * Math.sin(2 * m)) * rad, e = 23.439 * rad;
    const dec = Math.asin(Math.sin(e) * Math.sin(l)), ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
    const hour = ((18.697374558 + 24.06570982441908 * day) * 15 + +lon) * rad - ra;
    return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(hour)) < -4 * rad;
  }

  // ---------- icons ----------
  const SUN = (x, y, r) => `<g fill="#ffd23f"><circle cx="${x}" cy="${y}" r="${r}"/>${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<rect x="${x - 1.1}" y="${y - r - 6}" width="2.2" height="4" rx="1.1" transform="rotate(${a} ${x} ${y})"/>`).join("")}</g>`;
  const MOON = (x, y, k) => `<path transform="translate(${x} ${y}) scale(${k})" d="M4-9A9 9 0 1 0 9 4 7.5 7.5 0 0 1 4-9Z" fill="#f5e6a8"/>`;
  const CLOUD = (y, c = "#fff") => `<path transform="translate(0 ${y})" d="M11 24a6 6 0 0 1-.6-12A8.5 8.5 0 0 1 26.500 10 7 7 0 0 1 28 24Z" fill="${c}"/>`;
  const drops = l => l.map(([x, y]) => `<path d="M${x} ${y}l-2 5" stroke="#8fd0ff" stroke-width="2" stroke-linecap="round"/>`).join("");
  const flakes = l => l.map(([x, y]) => `<path d="M${x - 2.500} ${y}h5M${x - 1.300} ${y - 2.200}l2.600 4.400M${x + 1.300} ${y - 2.200}l-2.600 4.400" stroke="#fff" stroke-width="1.300" stroke-linecap="round"/>`).join("");
  function icon(short, night) {
    const { kind } = read(short);
    const body = {
      clear: night ? MOON(18, 18, 1.2) : SUN(18, 18, 7), partly: (night ? MOON(25, 11, .8) : SUN(24, 12, 5.500)) + CLOUD(6), cloudy: CLOUD(3),
      rain: CLOUD(-2) + drops([[13, 26], [20, 26], [27, 26]]), storm: CLOUD(-2, "#dfe5ec") + `<path d="M20 20l-5 8h4l-2 7 7-9h-4l3-6Z" fill="#ffd23f"/>`,
      snow: CLOUD(-2) + flakes([[12, 28], [20, 31], [28, 28]]), mix: CLOUD(-2) + drops([[13, 26], [27, 26]]) + flakes([[20, 30]]),
      fog: CLOUD(-3) + `<path d="M8 26h20M11 31h16" stroke="#fff" stroke-width="2.200" stroke-linecap="round" opacity=".8"/>`,
      wind: `<path d="M5 14h16a4 4 0 1 0-4-4M5 20h22a4 4 0 1 1-4 4M5 26h11a3 3 0 1 1-3 3" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/>`,
    }[kind];
    return `<svg class="wxicon" viewBox="0 0 36 36" aria-hidden="true">${body}</svg>`;
  }

  // ---------- the moving part ----------
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const canvas = document.createElement("canvas"), g = canvas.getContext("2d");
  canvas.className = "skycanvas"; canvas.setAttribute("aria-hidden", "true");
  let key = "", S = null, W = 0, H = 0, frame = 0, last = 0, seen = true;
  const rnd = (a, b) => a + Math.random() * (b - a);
  // One soft cloud, drawn once and then reused at different sizes.
  function puff(tint) {
    const c = document.createElement("canvas"); c.width = 420; c.height = 200;
    const x = c.getContext("2d");
    for (let i = 0; i < 26; i++) {
      const u = rnd(-1, 1), px = 210 + u * 130, py = 115 - (1 - u * u) * rnd(0, 45), r = rnd(34, 68) * (1 - Math.abs(u) * .35), f = x.createRadialGradient(px, py, 0, px, py, r);
      f.addColorStop(0, `rgba(${tint},.34)`); f.addColorStop(1, `rgba(${tint},0)`);
      x.fillStyle = f; x.fillRect(px - r, py - r, 2 * r, 2 * r);
    }
    return c;
  }
  function build(kind, night, amount, wind) {
    const area = W * H / 100000, many = (n, make) => Array.from({ length: Math.round(n) }, make);
    const s = { kind, night, t: rnd(0, 50), flash: 0, next: rnd(3, 7), slant: Math.min(.5, .08 + wind / 70) };
    const tint = night ? "120,130,165" : { clear: "255,255,255", partly: "255,255,255", rain: "150,163,178", storm: "105,115,135" }[kind] || "178,190,204";
    const clouds = { partly: 5, cloudy: 11, rain: 9, storm: 11, snow: 8, mix: 9, fog: 5, wind: 6 }[kind] || 0;
    if (clouds) s.puffs = [puff(tint), puff(tint), puff(tint)];
    s.clouds = many(clouds, (_, i) => ({ x: (i + rnd(0, .8)) / clouds * (W + 400) - 200, y: rnd(-60, kind === "partly" || kind === "wind" ? H * .4 : H * .3), k: rnd(.8, 1.6), a: rnd(.45, .95) * (kind === "partly" ? .7 : ["cloudy", "snow", "mix", "fog"].includes(kind) ? .62 : .85), v: rnd(4, 9) * (kind === "wind" ? 9 : 1) * (1 + wind / 25), p: i % 3 }));
    if (night && ["clear", "partly", "wind"].includes(kind)) s.stars = many(Math.min(170, (kind === "clear" ? 55 : 28) * area + 25), () => ({ x: Math.random() * W, y: Math.random() * H, r: Math.random() < .08 ? rnd(1.2, 1.7) : rnd(.4, 1), p: rnd(0, 6.3), v: rnd(.4, 1.6) }));
    if (["rain", "storm", "mix"].includes(kind)) s.drops = many(Math.min(260, 48 * area * amount * (kind === "mix" ? .5 : kind === "storm" ? 1.4 : 1) + 14), () => { const z = rnd(.45, 1); return { x: Math.random() * W, y: Math.random() * H, z, l: 26 * z, v: 640 * z }; });
    if (["snow", "mix"].includes(kind)) s.flakes = many(Math.min(240, 45 * area * amount * (kind === "mix" ? .5 : 1) + 16), () => { const z = rnd(.3, 1); return { x: Math.random() * W, y: Math.random() * H, z, r: .8 + 2.4 * z * z, v: 22 + 52 * z, p: rnd(0, 6.3) }; });
    if (s.stars) { s.puffs ||= [puff(tint)]; s.wisps = many(5, (_, i) => ({ x: W * (i + rnd(0, .8)) / 5 - 150, y: rnd(-40, H * .5), w: rnd(420, 760), h: rnd(50, 110), v: rnd(2, 5) })); s.shoot = null; s.nextShoot = rnd(5, 12); }
    if (kind === "fog") s.bands = many(7, (_, i) => ({ y: H * (i + .5) / 7, h: rnd(60, 130), p: rnd(0, 6.3), a: rnd(.16, .28) }));
    if (kind === "wind") s.gusts = many(9, () => ({ x: rnd(-300, W), y: rnd(10, H - 10), l: rnd(90, 220), v: rnd(190, 380) }));
    return s;
  }
  function draw(dt) {
    const s = S; s.t += dt; g.clearRect(0, 0, W, H);
    if (!s.night && ["clear", "partly", "wind"].includes(s.kind)) {
      const x = W * .93, y = -14, // the words are on the left, so the sun goes on the right
         R = Math.max(200, Math.min(W, 900) * .6), glow = g.createRadialGradient(x, y, 0, x, y, R);
      glow.addColorStop(0, "rgba(255,250,225,.95)"); glow.addColorStop(.14, "rgba(255,244,205,.5)"); glow.addColorStop(1, "rgba(255,244,205,0)");
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 9; i++) { // rays, turning slowly
        const a = Math.PI - .12 - i * .19 + Math.sin(s.t * .09 + i) * .05, w = .022 + .014 * Math.sin(s.t * .35 + i * 2), ray = g.createRadialGradient(x, y, 20, x, y, R * 1.25);
        ray.addColorStop(0, "rgba(255,252,235,.2)"); ray.addColorStop(1, "rgba(255,252,235,0)");
        g.fillStyle = ray; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a - w) * R * 1.3, y + Math.sin(a - w) * R * 1.3); g.lineTo(x + Math.cos(a + w) * R * 1.3, y + Math.sin(a + w) * R * 1.3); g.fill();
      }
      if (s.kind === "clear") [[.3, 24], [.42, 12], [.55, 34], [.7, 17], [.86, 44]].forEach(([k, r], i) => { // lens flare
        g.fillStyle = `rgba(255,255,255,${.055 + .02 * Math.sin(s.t * .5 + i)})`; g.beginPath(); g.arc(x + (W * .22 - x) * k + Math.sin(s.t * .12) * 8, y + (H * 1.05 - y) * k, r, 0, 7); g.fill();
      });
    }
    for (const p of s.stars || []) { g.globalAlpha = .35 + .6 * Math.abs(Math.sin(s.t * p.v * .5 + p.p)); g.fillStyle = "#fff"; g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fill(); }
    for (const w of s.wisps || []) { w.x += w.v * dt; if (w.x > W + 40) w.x = -w.w; g.globalAlpha = .2; g.drawImage(s.puffs[0], w.x, w.y, w.w, w.h); }
    if (s.stars) { // a shooting star once in a while
      if ((s.nextShoot -= dt) < 0) { s.shoot = { x: rnd(W * .35, W), y: rnd(0, H * .3), age: 0 }; s.nextShoot = rnd(14, 30); }
      if (s.shoot && (s.shoot.age += dt) < .9) { const k = s.shoot.age / .9, x = s.shoot.x - 190 * k, y = s.shoot.y + 80 * k, f = g.createLinearGradient(x, y, x + 66, y - 28); f.addColorStop(0, `rgba(255,255,255,${Math.sin(k * Math.PI) * .9})`); f.addColorStop(1, "rgba(255,255,255,0)"); g.globalAlpha = 1; g.strokeStyle = f; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 66, y - 28); g.stroke(); }
    }
    for (const c of s.clouds) { c.x += c.v * dt; if (c.x > W + 40) c.x = -420 * c.k; g.globalAlpha = c.a; g.drawImage(s.puffs[c.p], c.x, c.y, 420 * c.k, 200 * c.k); }
    g.globalAlpha = 1;
    for (const b of s.bands || []) { const y = b.y + Math.sin(s.t * .12 + b.p) * 18, f = g.createLinearGradient(0, y - b.h / 2, 0, y + b.h / 2); f.addColorStop(0, "rgba(225,231,236,0)"); f.addColorStop(.5, `rgba(225,231,236,${b.a * (s.night ? .5 : 1) * (.8 + .2 * Math.sin(s.t * .3 + b.p))})`); f.addColorStop(1, "rgba(225,231,236,0)"); g.fillStyle = f; g.fillRect(0, y - b.h / 2, W, b.h); }
    g.lineCap = "round";
    for (const w of s.gusts || []) { w.x += w.v * dt; if (w.x > W + 40) { w.x = -w.l - rnd(0, 200); w.y = rnd(10, H - 10); } const f = g.createLinearGradient(w.x, 0, w.x + w.l, 0); f.addColorStop(0, "rgba(255,255,255,0)"); f.addColorStop(.7, "rgba(255,255,255,.4)"); f.addColorStop(1, "rgba(255,255,255,0)"); g.strokeStyle = f; g.lineWidth = 1.6; g.beginPath(); g.moveTo(w.x, w.y); g.quadraticCurveTo(w.x + w.l * .5, w.y - 9, w.x + w.l, w.y); g.stroke(); }
    for (const d of s.drops || []) {
      d.y += d.v * dt; d.x -= d.v * s.slant * dt; if (d.y > H + 30) { d.y = -30; d.x = Math.random() * (W + H * s.slant); }
      g.strokeStyle = `rgba(205,224,242,${.2 + .38 * d.z})`; g.lineWidth = .7 + d.z * .8; g.beginPath(); g.moveTo(d.x, d.y); g.lineTo(d.x + d.l * s.slant, d.y - d.l); g.stroke();
    }
    g.fillStyle = "#fff";
    for (const f of s.flakes || []) {
      f.y += f.v * dt; f.x += (Math.sin(s.t * .9 + f.p) * 12 - f.v * s.slant) * dt; if (f.y > H + 5) { f.y = -5; f.x = Math.random() * (W + H * s.slant); } if (f.x < -6) f.x = W + 5;
      g.globalAlpha = .4 + .55 * f.z; g.beginPath(); g.arc(f.x, f.y, f.r, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    if (s.kind === "storm" && !still.matches) { // a soft flash now and then, never a flicker
      if ((s.next -= dt) < 0) { s.flash = 1; s.next = rnd(6, 13); s.bolt = [[rnd(W * .25, W * .9), 0]]; while (s.bolt.at(-1)[1] < H * .6) s.bolt.push([s.bolt.at(-1)[0] + rnd(-26, 26), s.bolt.at(-1)[1] + rnd(16, 34)]); }
      if (s.flash > .02) { g.fillStyle = `rgba(205,215,255,${s.flash * .22})`; g.fillRect(0, 0, W, H); g.strokeStyle = `rgba(245,245,255,${s.flash * .9})`; g.lineWidth = 2; g.lineJoin = "round"; g.beginPath(); s.bolt.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); s.flash *= Math.exp(-dt * 3.2); }
    }
  }
  function tick(now) {
    frame = 0;
    if (!canvas.isConnected || document.hidden || !seen || still.matches) return;
    if (now - last > 30) { draw(Math.min(.06, (now - last) / 1000)); last = now; } // about 30 a second, to go easy on the battery
    frame = requestAnimationFrame(tick);
  }
  const start = () => { if (!frame && canvas.isConnected) { last = performance.now(); frame = requestAnimationFrame(tick); } };
  function fit() {
    const box = canvas.parentElement; if (!box) return;
    const w = box.clientWidth, h = box.clientHeight, k = Math.min(2, devicePixelRatio || 1), { sky, night, amount, wind } = box.dataset, now = [sky, night, amount, wind].join();
    if (!w || !h) return;
    if (w !== W || h !== H || now !== key) { W = w; H = h; key = now; canvas.width = w * k; canvas.height = h * k; g.setTransform(k, 0, 0, k, 0, 0); S = build(sky, !!night, +amount || 1, +wind || 0); }
    draw(0); start();
  }
  new IntersectionObserver(l => { seen = l.at(-1).isIntersecting; if (seen) start(); }).observe(canvas);
  const sizes = new ResizeObserver(fit);
  document.addEventListener("visibilitychange", start);
  still.addEventListener("change", start);
  // Call after the page is redrawn. The same canvas moves into the new page, so the sky carries on without a jump.
  function mount(root) {
    sizes.disconnect();
    const box = root.querySelector("[data-sky]");
    if (!box) { canvas.remove(); return; }
    box.prepend(canvas); fit(); sizes.observe(box);
  }
  return { read, scene, dark, icon, mount };
})();
