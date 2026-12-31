// The Fertilizer tab: variable rates of dry and liquid blends for the zones in each field. Saved in farm data as
//   blends: [{ id, name, liq, lb: { [product name]: lb per acre, or gallons if liq } }], shared by every field
//   ferts: [{ id: fieldId_year, fieldId, year, crop, acres, avg, spread, how, per, flat, credit, otherN, blends, zones }]
// A field's blends are [{ id, mix: a blend's id, by }]. by sets the rate: "n" fills the nitrogen the other blends leave
// short, "yield" follows each zone's yield goal, "flat" is the same everywhere.
// zones: [{ name, acres, yg, soilN, target, k, r: { [field blend id]: a typed rate, which always wins } }]. k is where the
// zone sits from low to high, so its name and worked-out yield goal stay with it when it's dragged somewhere else.
// Products, analysis and prices are the fertilizers on the Inputs page; soil nitrate comes from the soil tests.
"use strict";
(root => {
const NUT = ["N", "P₂O₅", "K₂O", "S", "Zn"];
const NAMES = { 3: ["Low", "Middle", "High"], 4: ["Low", "Mid-low", "Mid-high", "High"], 5: ["Low", "Mid-low", "Middle", "Mid-high", "High"] };
// How nitrogen is figured when a crop is first picked.
const NDEF = { corn: { how: "yield", per: 1.2 }, wheat: { how: "yield", per: 2.5 }, canola: { how: "flat", per: 3 }, soy: { how: "none", per: null } };
const BY = { n: "Fill the N target", yield: "Follow yield goals", flat: "Same in every zone" };
const fmt = (n, d = 0) => (+n || 0).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
const rank = zs => { const k = zs.map((z, i) => z.k ?? i); return new Set(k).size === zs.length && k.every(x => x >= 0 && x < zs.length) ? k : zs.map((_, i) => i); };

// f: a field's plan with its acres filled in. mixes: blends by id. prods: [{ name, liq, nut, each, noAn }] per lb or gallon.
// soilN: nitrate from soil tests for each zone, used where none is typed.
function calcFert(f, mixes, prods, soilN = []) {
  const n = f.zones.length, K = rank(f.zones), set = f.zones.reduce((t, z) => t + (z.acres ?? 0), 0), open = f.zones.filter(z => z.acres == null).length, rest = Math.max(0, (f.acres || 0) - set);
  const B = f.blends.map(b => {
    const mix = mixes[b.mix], items = prods.filter(p => p.liq === !!mix?.liq && mix?.lb?.[p.name] > 0).map(p => ({ p, lb: mix.lb[p.name] })), base = items.reduce((t, i) => t + i.lb, 0), per = f => base ? items.reduce((t, i) => t + i.lb * f(i.p), 0) / base : 0;
    return { b, id: b.id, name: mix?.name || "Deleted blend", liq: !!mix?.liq, u: mix?.liq ? "gal" : "lb", items, base, dens: per(p => p.dens), nut: NUT.map((_, j) => per(p => p.nut[j])), price: per(p => p.each), tot: 0,
      lost: Object.keys(mix?.lb || {}).filter(k => mix.lb[k] > 0 && !items.some(i => i.p.name === k)) };
  });
  const Z = f.zones.map((z, i) => ({ z, name: z.name || NAMES[n][K[i]], acres: z.acres ?? (open ? rest / open : 0), sp: 1 + (f.spread ?? 15) / 100 * (n > 1 ? 2 * K[i] / (n - 1) - 1 : 0), soilN: z.soilN ?? soilN[i] ?? null, rate: {}, auto: {} }));
  const A = Z.reduce((t, o) => t + o.acres, 0), w = A ? Z.reduce((t, o) => t + o.acres * o.sp, 0) / A : 1;
  for (const o of Z) o.yg = o.z.yg ?? (f.avg ? f.avg * o.sp / w : null);
  const mean = Z.every(o => o.yg > 0) && A ? Z.reduce((t, o) => t + o.acres * o.yg, 0) / A : null;
  for (const o of Z) {
    o.target = f.how === "none" ? 0 : f.how === "flat" ? o.z.target ?? f.flat ?? null : o.yg != null && f.per ? o.yg * f.per : null;
    o.need = o.target == null ? null : o.target - (o.soilN || 0) - (f.credit || 0) - (f.otherN || 0);
    let N = 0;
    for (const x of [...B].sort((a, b) => (a.b.by === "n") - (b.b.by === "n"))) {
      o.auto[x.id] = x.b.by === "n" ? (!x.base || !x.nut[0] ? 0 : o.need == null ? null : Math.max(0, o.need - N) / x.nut[0]) : x.base * (x.b.by === "yield" && mean ? o.yg / mean : 1);
      const r = o.rate[x.id] = x.base ? o.z.r?.[x.id] ?? o.auto[x.id] : 0;
      N += (r || 0) * x.nut[0]; x.tot += (r || 0) * o.acres;
    }
    o.nut = NUT.map((_, j) => B.reduce((t, x) => t + (o.rate[x.id] || 0) * x.nut[j], 0));
    o.cost = B.reduce((t, x) => t + (o.rate[x.id] || 0) * x.price, 0); o.short = o.need == null ? null : o.need - o.nut[0];
  }
  const lb = B.reduce((t, x) => t + (x.liq ? 0 : x.tot), 0), gal = B.reduce((t, x) => t + (x.liq ? x.tot : 0), 0), any = lb + gal > 0, warn = [];
  const partial = B.some(x => x.base && Z.some(o => o.rate[x.id] == null)), names = t => [...new Set(B.flatMap(x => x.items.filter(i => t(i.p)).map(i => i.p.name)))].join(", ");
  if (!f.acres) warn.push("Enter the field acres.");
  if (!open && Math.abs(set - (f.acres || 0)) > .5) warn.push(`Zone acres add up to ${fmt(set, 1)}, but the field is ${fmt(f.acres, 1)}.`);
  if (open && set > (f.acres || 0)) warn.push("Zone acres are more than the field.");
  if (partial) warn.push(f.how === "yield" ? "Enter an average yield goal so the nitrogen can be worked out." : "Enter a total N target so the nitrogen can be worked out.");
  for (const x of B) {
    if (x.lost.length) warn.push(`${x.name} has ${x.lost.join(", ")}, which isn't under fertilizer on the Inputs page, so it isn't counted.`);
    else if (!x.base) warn.push(`${x.name} has no ${x.liq ? "gallons" : "pounds"} in it yet.`);
    else if (x.b.by === "n" && !x.nut[0] && f.how !== "none") warn.push(`${x.name} is set to fill the N target, but has no nitrogen in it.`);
  }
  if (f.how !== "none" && any && Z.some(o => o.soilN == null)) warn.push("Soil nitrate is blank in some zones and is counted as zero, so nitrogen may be too high.");
  const off = s => f.how !== "none" && any && !partial ? Z.filter(o => o.short * s > 1).map(o => `${o.name} by ${fmt(o.short * s)} lb/ac`).join(", ") : "";
  if (off(1)) warn.push(`Short on nitrogen: ${off(1)}.`);
  if (off(-1)) warn.push(`Over on nitrogen: ${off(-1)}.`);
  const noAn = names(p => p.noAn), noPrice = names(p => !p.each && (p.noAn || p.nut.some(v => v > 0))); // water has neither
  if (noAn) warn.push(`No analysis or weight for ${noAn}, so its nutrients aren't counted. Add it on the Inputs page.`);
  if (noPrice) warn.push(`No price yet for ${noPrice}, so the cost is too low. Add it on the Inputs page.`);
  if (B.length && open === n) warn.push("Zone acres are an even split until you enter them.");
  return { Z, A, B, lb, gal, any, warn, partial, mean, cost: Z.reduce((t, o) => t + o.acres * o.cost, 0) };
}

// Groups yield-map spots into k zones by yield, low to high.
function splitYields(ys, k) {
  const s = [...ys].sort((a, b) => a - b); let c = Array.from({ length: k }, (_, i) => s[Math.floor((i + .5) / k * s.length)]), g;
  for (let t = 0; t < 60; t++) {
    g = c.map(() => [0, 0]);
    for (const y of s) { let b = 0; for (let i = 1; i < k; i++) if (Math.abs(y - c[i]) < Math.abs(y - c[b])) b = i; g[b][0] += y; g[b][1]++; }
    const m = g.map((x, i) => x[1] ? x[0] / x[1] : c[i]);
    if (m.every((x, i) => Math.abs(x - c[i]) < 1e-6)) break;
    c = m;
  }
  return g.map((x, i) => ({ mean: c[i], share: x[1] / s.length })).sort((a, b) => a.mean - b.mean);
}

// Soil results for each zone: a test for a zone of the same name, or the average of that day's tests.
// Nitrate moves, so it's only used from tests taken since August before the crop. ref is the newest test of any age.
function soilFor(tests, zoneNames, year) {
  const newest = l => { const d = l.map(t => t.date).sort().pop(); return l.filter(t => t.date === d); };
  const plain = s => String(s || "").trim().toLowerCase(), nOf = t => t.n ?? (t.n1 != null || t.n2 != null ? (t.n1 || 0) + (t.n2 || 0) : null);
  const mean = l => { const v = l.filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
  const pick = (l, name) => { const hit = l.filter(t => t.zone && plain(t.zone) === plain(name)); return hit.length ? hit : l; };
  const fresh = newest(tests.filter(t => t.date >= `${year - 1}-08-01` && t.date < `${year}-08-01` && nOf(t) != null)), last = newest(tests);
  return zoneNames.map(z => ({ n: mean(pick(fresh, z).map(nOf)), date: last[0]?.date, ...Object.fromEntries(["p", "k", "zn"].map(k => [k, mean(pick(last, z).map(t => t[k]))])) }));
}

// The field a name most likely means, allowing a letter or two of difference but never a different number.
function closest(fields, name, byName) {
  const plain = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""), digits = s => plain(s).replace(/\D/g, ""), a = plain(name);
  const exact = byName(fields, name) || fields.find(f => plain(f.name) === a); if (exact) return exact;
  const dist = b => { let r = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const p = r; r = [i]; for (let j = 1; j <= b.length; j++) r[j] = Math.min(p[j] + 1, r[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); } return r[b.length]; };
  const near = fields.filter(f => digits(f.name) === digits(name)).map(f => [dist(plain(f.name)), f]).filter(x => x[0] <= (a.length > 7 ? 2 : 1)).sort((x, y) => x[0] - y[0]);
  return near.length && (near.length === 1 || near[0][0] < near[1][0]) ? near[0][1] : undefined;
}

function FertilizerTab(ctx) {
  const { esc, usd, kpi, empty, uid, page } = ctx, fp = () => root.fieldProfit, D = () => ctx.data(), byId = (l, id) => l.find(x => x.id === id);
  const now = new Date(), view = { year: now.getFullYear() + (now.getMonth() >= 9 ? 1 : 0), field: "", farmer: "", msg: "" };
  const NONE = "-", COL = [["#4a7f58", "#0f4724"], ["#a5672c", "#5b3210"], ["#4f6fa8", "#1d3566"], ["#9a4a72", "#561d3b"], ["#6d6a5c", "#34322a"]];
  const val = s => { const t = String(s ?? "").replace(/[,\s$]/g, ""); if (t === "") return null; const n = Number(t); return isFinite(n) && n >= 0 ? n : null; };
  const opts = (list, v) => list.map(([k, n]) => `<option value="${esc(k)}"${String(k) === String(v ?? "") ? " selected" : ""}>${esc(n)}</option>`).join("");
  const rt = (x, v) => fmt(v, x.liq ? 1 : 0), amt = (liq, v, d = 2) => liq ? `${fmt(v)} gal` : `${fmt(v / 2000, d)} tons`;

  // ---------- data ----------
  const products = () => fp().fertilizers().flatMap(p => {
    const liq = /^\s*gal/i.test(p.unit || ""), ton = /^\s*ton/i.test(p.unit || ""); if (!liq && !ton && !fp().isLb(p)) return [];
    const nut = fp().nutOf(p, 1), by = ton ? 2000 : 1; return [{ name: p.name, liq, dens: liq ? +p.lbgal || 0 : 1, nut: NUT.map((_, j) => (nut?.[j] || 0) / by), noAn: !nut, each: (+p.price || 0) / (p.per || 1) / by }];
  });
  const mixes = () => Object.fromEntries(D().blends.map(b => [b.id, b]));
  const inYear = () => ctx.fieldsIn(view.year), shown = () => inYear().filter(f => !view.farmer || (view.farmer === NONE ? !f.farmer : f.farmer === view.farmer));
  const stored = id => D().ferts.find(x => x.fieldId === id && x.year === view.year), planOf = id => D().plans.find(p => p.fieldId === id && p.year === view.year);
  const cropOf = id => stored(id)?.crop || planOf(id)?.crop || (r => r ? fp().cropKey(r.crop) : "")(D().recs.filter(r => r.fieldId === id && r.year === view.year).sort((a, b) => (b.acres || 0) - (a.acres || 0))[0]);
  // A field's plan with what it takes from the rest of the dashboard filled in. Nothing is saved until something is changed.
  const fresh = id => ({ how: "yield", per: null, ...NDEF[cropOf(id)], spread: 15, blends: [], zones: [{}, {}, {}] });
  const usualAcres = id => planOf(id)?.acres ?? (D().recs.filter(r => r.fieldId === id && r.year === view.year).reduce((a, r) => a + (+r.acres || 0), 0) || byId(D().fields, id)?.acres || null);
  const full = id => { const f = stored(id) || fresh(id); return { ...f, acres: f.acres ?? usualAcres(id) }; };
  const edit = id => { let f = stored(id); if (!f) D().ferts.push(f = { id: `${id}_${view.year}`, fieldId: id, year: view.year, ...fresh(id) }); return f; };
  const soilOf = (id, f) => soilFor(D().soil.filter(t => t.fieldId === id), f.zones.map((z, i) => z.name || NAMES[f.zones.length][rank(f.zones)[i]]), view.year);
  const work = id => { const f = full(id), soil = soilOf(id, f); return { f, soil, c: calcFert(f, mixes(), products(), soil.map(s => s.n)) }; };
  const save = () => ctx.save(), draw = () => ctx.render();

  // ---------- what's worked out: drawn with the page, then swapped in place while a number is typed ----------
  function order() {
    const T = new Map(), bl = new Map(), rows = [], o = { A: 0, lb: 0, gal: 0, cost: 0 };
    for (const F of shown()) {
      if (!stored(F.id)) continue;
      const { f, c } = work(F.id); if (!c.any) continue;
      o.A += c.A; o.lb += c.lb; o.gal += c.gal; o.cost += c.cost; rows.push({ F, f, c });
      for (const x of c.B) {
        if (!(x.tot > 0)) continue;
        const g = bl.get(x.b.mix) || { x, lb: 0 }; g.lb += x.tot; bl.set(x.b.mix, g);
        for (const i of x.items) { const t = T.get(i.p.name) || { p: i.p, lb: 0 }; t.lb += i.lb / x.base * x.tot; T.set(i.p.name, t); }
      }
    }
    const big = m => [...m.values()].sort((a, b) => (a.p || a.x).liq - (b.p || b.x).liq || b.lb - a.lb);
    return { ...o, rows, T: big(T), bl: big(bl) };
  }
  const table = (head, rows, foot = "") => `<div class="tbl"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(v => `<td>${v}</td>`).join("")}</tr>`).join("")}${foot}</tbody></table></div>`;
  function outputs(w) {
    const o = order(), out = {};
    out.kpis = kpi("Acres with rates", fmt(o.A)) + kpi("Dry to order", `${fmt(o.lb / 2000, 1)} tons`) + (o.gal > 0 ? kpi("Liquid to order", `${fmt(o.gal)} gal`) : "") + kpi("Fertilizer cost", usd(o.cost)) + kpi("Cost per acre", usd(o.A ? o.cost / o.A : 0, 2));
    const foot = `<tr class="sumrow"><td>Total</td><td>${[o.lb > 0 && amt(0, o.lb), o.gal > 0 && amt(1, o.gal)].filter(Boolean).join("<br>")}</td><td>${usd(o.cost)}</td></tr>`;
    out.order = o.rows.length ? `<div class="fztwo">${table(["Blend", "Amount", "Cost"], o.bl.map(g => [esc(g.x.name), amt(g.x.liq, g.lb), usd(g.lb * g.x.price)]), foot)}${table(["Product", "Amount", "Cost"], o.T.map(t => [esc(t.p.name), amt(t.p.liq, t.lb), t.p.each || !(t.p.noAn || t.p.nut.some(v => v > 0)) ? usd(t.lb * t.p.each) : "No price"]), foot)}</div>
      ${table(["Field", "Acres", "Dry, tons", ...(o.gal > 0 ? ["Liquid, gal"] : []), "Cost", "Cost/ac"], o.rows.map(({ F, c }) => [`<button class="link" data-fz="open" data-id="${esc(F.id)}">${esc(F.name)}</button>${c.partial ? ' <span class="soon">needs N rates</span>' : ""}`, fmt(c.A), fmt(c.lb / 2000, 1), ...(o.gal > 0 ? [fmt(c.gal)] : []), usd(c.cost), usd(c.cost / c.A, 2)]))}` : `<p class="note" style="margin:0">The amount of each blend and product shows here once fields have rates.</p>`;
    if (!w) return { out };
    const { f, c, soil } = w, ph = {};
    out.strips = c.B.map((x, j) => {
      const [a, b] = COL[j % COL.length], v = c.Z.map(o => o.rate[x.id] || 0), lo = Math.min(...v), hi = Math.max(...v), no = o => o.rate[x.id] == null || !x.base;
      return `<div><div class="fzrow"><h3>${esc(x.name)}, ${x.u}/ac</h3><span class="note">${c.Z.some(no) ? "" : `${amt(x.liq, x.tot, 1)}, averages ${rt(x, c.A ? x.tot / c.A : 0)} ${x.u}/ac`}</span></div><div class="strip">${c.Z.map((o, i) => `<div style="flex-grow:${Math.max(o.acres, c.A * .1) || 1};background:color-mix(in srgb,${b} ${hi > lo ? Math.round((v[i] - lo) / (hi - lo) * 100) : 50}%,${a})"><b>${no(o) ? "–" : rt(x, o.rate[x.id])}</b><span>${esc(o.name)}<br>${fmt(o.acres, o.acres % 1 ? 1 : 0)} ac</span></div>`).join("")}</div></div>`;
    }).join("");
    out.warn = c.warn.map(t => `<p class="soon">${esc(t)}</p>`).join("");
    c.Z.forEach((o, i) => {
      const s = soil[i], ref = [["P", s.p], ["K", s.k], ["Zn", s.zn]].filter(x => x[1] != null).map(([l, v]) => `${l} ${fmt(v, v % 1 ? 1 : 0)}`).join(", ");
      const rows = [...(f.how !== "none" ? [["N target", o.target]] : []), ["N applied", o.nut[0]], ...(f.how !== "none" && c.any && o.short != null && Math.abs(o.short) > 1 ? [[o.short > 0 ? "N short" : "N over", Math.abs(o.short)]] : []), ["P₂O₅", o.nut[1]], ["K₂O", o.nut[2]], ["S", o.nut[3]], ["Zn", o.nut[4], 1]];
      out["z" + i] = rows.map(([l, v, d]) => `<dt>${l}</dt><dd>${v == null ? "–" : fmt(v, d || 0)}</dd>`).join("") + `<dt><b>$/ac</b></dt><dd><b>${fmt(o.cost, 2)}</b></dd>` + (ref ? `<dt class="note all">Soil test ${s.date.slice(0, 4)}, ppm: ${esc(ref)}</dt>` : "");
      const p = (k, v, d = 0) => { ph[`z${i}.${k}`] = v == null ? "" : fmt(v, d); };
      p("acres", o.acres, o.acres % 1 ? 1 : 0); p("yg", o.yg); p("target", f.flat); ph[`z${i}.soilN`] = s.n != null ? fmt(s.n) : "0-24 in";
      for (const x of c.B) p("r." + x.id, x.base ? o.auto[x.id] : null, x.liq ? 1 : 0);
    });
    for (const x of c.B) out["b" + x.id] = !x.base ? "" : table([x.liq ? "In 100 gallons" : "In one ton", x.liq ? "Gallons" : "Pounds", "For this field"], x.items.map(i => [esc(i.p.name), x.liq ? fmt(i.lb / x.base * 100, 1) : fmt(i.lb / x.base * 2000), `${fmt(i.lb / x.base * x.tot)} ${x.u}`]))
      + `<p class="note">Analysis ${x.nut.map(v => fmt(x.dens ? v / x.dens * 100 : 0, 1).replace(/\.0$/, "")).join("-")} (N-P-K-S-Zn), ${x.liq ? `${fmt(x.dens, 2)} lb a gallon, ${NUT.map((l, j) => [l, x.nut[j]]).filter(y => y[1] > 0).map(([l, v]) => `${fmt(v, 2)} lb ${l}`).join(", ") || "no nutrients"} in each gallon, ${usd(x.price, 2)} a gallon` : `${usd(x.price * 2000)} a ton`}</p>`;
    return { out, ph };
  }
  function refresh() {
    const { out, ph = {} } = outputs(byId(shown(), view.field) && work(view.field));
    for (const e of page.querySelectorAll("[data-fo]")) { const h = out[e.dataset.fo] ?? ""; if (e.innerHTML !== h) e.innerHTML = h; }
    for (const e of page.querySelectorAll("[data-fi]")) if (e.dataset.fi in ph) e.placeholder = ph[e.dataset.fi];
  }

  // ---------- the page ----------
  function fertilizer() {
    const all = inYear(), farmers = [...new Set(all.map(f => f.farmer).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (view.farmer && view.farmer !== NONE && !farmers.includes(view.farmer)) view.farmer = "";
    const list = shown(), has = id => !!stored(id)?.blends.length;
    if (!list.some(f => f.id === view.field)) view.field = (list.find(f => has(f.id)) || list[0])?.id || "";
    const years = [...new Set([now.getFullYear() + 1, now.getFullYear(), view.year, ...D().ferts.map(f => f.year)])].sort((a, b) => b - a);
    const head = `<div class="phead"><h1>Fertilizer</h1><div class="btns"><select data-fs="year" aria-label="Crop year">${opts(years.map(y => [y, y + " crop"]), view.year)}</select>${farmers.length ? `<select data-fs="farmer" aria-label="Farmer">${opts([["", "All farmers"], ...farmers.map(n => [n, n]), ...(all.some(f => !f.farmer) ? [[NONE, "No farmer set"]] : [])], view.farmer)}</select>` : ""}<button data-fz="load">Load plans</button><a class="btn" href="#inputs">Products and prices</a></div></div>${view.msg ? `<div class="card msgcard"><p role="status">${esc(view.msg)}</p></div>` : ""}`;
    if (!list.length) return head + `<div class="card">${empty("No fields yet", "Add fields on Work progress or Field profit and they show up here.")}</div>`;
    const id = view.field, F = byId(list, id), w = work(id), { f } = w, { out, ph } = outputs(w), crop = cropOf(id), M = mixes(), P = products(), keys = fp().crops().map(c => [c.key, c.label]), O = k => `data-fo="${k}">${out[k] ?? ""}`;
    const inp = (k, label, v, hint) => `<label>${label}<input type="text" data-fi="${esc(k)}" inputmode="decimal" autocomplete="off" value="${v ?? ""}" placeholder="${esc(ph[k] ?? hint ?? "")}"></label>`;
    const map = fp().mapYields?.(), K = rank(f.zones), st = stored(id);
    return head + `<div class="fz"><div class="kpis" ${O("kpis")}</div>
    <section class="card"><div class="fzpick"><label>Field<select data-fs="field">${opts(list.map(x => [x.id, `${x.name}${cropOf(x.id) ? ` (${fp().label(cropOf(x.id))})` : ""}${has(x.id) ? " ✓" : ""}`]), id)}</select></label>
      <label>Crop<select data-fs="crop">${opts([["", "Choose a crop"], ...keys], crop)}</select></label>${st ? `<button data-fz="clear">Clear this plan</button>` : ""}</div>
      <div class="strips" ${O("strips")}</div><div ${O("warn")}</div>
      <div class="set">${inp("acres", "Field acres", st?.acres, f.acres ? fmt(f.acres, f.acres % 1 ? 1 : 0) : "")}<label>Zones<select data-fs="nz">${opts([3, 4, 5].map(n => [n, n + " zones"]), f.zones.length)}</select></label>${inp("avg", "Average yield goal", f.avg, "bu/ac")}${inp("spread", "Low to high, ± %", f.spread ?? 15)}</div>
      <div class="set"><label>Figure N from<select data-fs="how">${opts([["yield", "Yield goal"], ["flat", "A total N target"], ["none", "No N needed"]], f.how)}</select></label>${f.how === "yield" ? inp("per", "lb N per bushel", f.per) : f.how === "flat" ? inp("flat", "Total N, lb/ac", f.flat, "soil + fertilizer") : ""}${f.how === "none" ? "" : inp("credit", "Last crop credit, lb N", f.credit, "0") + inp("otherN", "Fertigation, other N", f.otherN, "0")}</div>
      ${f.how === "none" ? "" : `<p class="note">${f.how === "flat" && crop === "canola" ? "NDSU suggests 120 lb total N in warmer, drier areas and 150 in cooler, moister areas, whatever the yield goal. " : f.how === "yield" ? "The lb N per bushel is a rule of thumb. NDSU now bases corn and wheat N on grain and N prices instead of yield goal. " : ""}NDSU credits 40 lb N after soybeans. Total N includes soil nitrate to 2 feet, which comes from soil tests taken since August ${view.year - 1} unless you type it.</p>`}</section>
    <section class="card"><div class="fzrow"><h2>Blends</h2><button class="pri" data-fz="addblend">Add blend</button></div>
      <p class="note">Put any fertilizers from the Inputs page together in a dry or liquid blend. Enter pounds or gallons per acre at the field's average rate. For a blend that fills the N target, only the proportions matter.</p>
      ${f.blends.map((b, j) => { const m = M[b.mix], users = D().ferts.filter(x => x !== st && x.blends.some(y => y.mix === b.mix)).length, own = P.filter(p => p.liq === !!m?.liq);
        return `<div class="bl" data-b="${esc(b.id)}" style="--c:${COL[j % COL.length][0]}"><div class="bltop"><label>Blend<select data-fs="mix">${m ? "" : `<option value="">Choose a blend</option>`}${opts(D().blends.map(m => [m.id, m.name + (m.liq ? " (liquid)" : "")]).sort((a, b) => a[1].localeCompare(b[1])), b.mix)}</select></label><label>Set the rate to<select data-fs="by">${opts(Object.entries(BY), b.by)}</select></label><div class="btns"><button data-fz="renblend">Rename</button><button data-fz="rmblend">Remove</button></div></div>
        ${m ? `<div class="set">${own.map(p => `<label>${esc(p.name)}${p.liq ? ", gal" : ""}<input type="text" data-fi="b${esc(b.id)}.${esc(p.name)}" inputmode="decimal" autocomplete="off" value="${m.lb?.[p.name] ?? ""}" placeholder="0"></label>`).join("")}</div>${own.length ? "" : `<p class="note">No ${m.liq ? "liquid" : "dry"} fertilizers yet. Add them under Product prices on the Inputs page${m.liq ? ", with gal as the unit and the pounds per gallon" : ""}.</p>`}` : ""}
        ${users ? `<p class="note">${users} other field plan${users > 1 ? "s use" : " uses"} this blend, so changing what's in it changes ${users > 1 ? "them" : "it"} too.</p>` : ""}<div ${O("b" + b.id)}</div></div>`; }).join("") || empty("No blends on this field yet", "Add one to get rates for each zone.")}</section>
    <section class="card"><div class="fzrow"><h2>Zones</h2>${map ? `<button data-fz="frommap">Make zones from the loaded yield map</button>` : ""}</div>
      <p class="note">Gray numbers are worked out for you. Type over any of them to use your own, or clear it to go back. Enter 0 to skip a blend in a zone. Drag a zone to change the order.${map ? "" : " To make zones from yields, load this field on the Field profit map first."}</p>
      <div class="zbox"><div class="zones" style="--n:${f.zones.length};--r:${5 + (f.how !== "none") + (f.how === "flat") + f.blends.length}">${f.zones.map((z, i) => `<div class="z" data-z="${i}"><button class="grip" aria-label="Move zone ${i + 1}. Drag, or use the left and right arrow keys.">Drag</button>
        <label>Zone<input type="text" data-fi="z${i}.name" autocomplete="off" maxlength="40" value="${esc(z.name || "")}" placeholder="${NAMES[f.zones.length][K[i]]}"></label>${inp(`z${i}.acres`, "Acres", z.acres)}${inp(`z${i}.yg`, "Yield goal, bu", z.yg)}${f.how === "none" ? "" : inp(`z${i}.soilN`, "Soil nitrate, lb/ac", z.soilN)}${f.how === "flat" ? inp(`z${i}.target`, "Total N target", z.target) : ""}${f.blends.map(b => inp(`z${i}.r.${b.id}`, `${esc(M[b.mix]?.name || "Blend")}, ${M[b.mix]?.liq ? "gal" : "lb"}/ac`, z.r?.[b.id])).join("")}<dl ${O("z" + i)}</dl></div>`).join("")}</div></div></section>
    <section class="card"><div class="fzrow"><h2>Order for ${view.farmer && view.farmer !== NONE ? esc(view.farmer) : "every field"}</h2><div class="btns"><button data-fz="copy">Copy order</button><button data-fz="csv">Download zone rates</button></div></div><div ${O("order")}</div></section></div>`;
  }

  // ---------- typing and choosing ----------
  page.addEventListener("input", e => {
    const k = e.target.dataset.fi; if (!k) return;
    const f = edit(view.field), t = e.target.value, put = (o, key, v) => { if (v == null || v === "") delete o[key]; else o[key] = v; }, z = k.match(/^z(\d)\.(r\.)?(.+)$/), b = f.blends.find(b => k.startsWith(`b${b.id}.`));
    if (z) { const o = f.zones[z[1]]; if (z[2]) put(o.r ||= {}, z[3], val(t)); else put(o, z[3], z[3] === "name" ? t : val(t)); }
    else if (b) { const m = byId(D().blends, b.mix); if (m) put(m.lb ||= {}, k.slice(b.id.length + 2), val(t)); }
    else put(f, k, val(t));
    save(); refresh();
  });
  page.addEventListener("change", e => {
    const el = e.target, k = el.dataset.fs, v = el.value; if (!k) return;
    view.msg = "";
    if (k === "year") view.year = +v; else if (k === "farmer") view.farmer = v; else if (k === "field") view.field = v;
    else {
      const f = edit(view.field), b = f.blends.find(b => b.id === el.closest(".bl")?.dataset.b);
      if (k === "crop") { f.crop = v; Object.assign(f, NDEF[v] || { how: "yield", per: null }); }
      else if (k === "nz") { const had = f.zones.some(z => z.acres != null); f.zones = Array.from({ length: +v }, (_, i) => { const { k, acres, ...z } = f.zones[i] || {}; return z; }); if (had) view.msg = "The number of zones changed, so zone acres went back to an even split."; }
      else if (k === "how") { f.how = v; if (v === "yield") f.per ||= NDEF[cropOf(view.field)]?.per || null; }
      else if (k === "mix") b.mix = v;
      else if (k === "by") { const was = v === "n" && f.blends.find(x => x !== b && x.by === "n"); if (was) { was.by = "yield"; view.msg = `${byId(D().blends, was.mix)?.name || "The other blend"} now follows yield goals, since one blend at a time fills the N target.`; } b.by = v; }
      save();
    }
    draw();
  });

  const acts = {
    open(el) { view.field = el.dataset.id; view.msg = ""; draw(); scrollTo(0, 0); },
    load() { ctx.pick(".json,application/json", loadPlans); },
    clear() { const F = byId(D().fields, view.field); ctx.form({ title: `Clear the ${view.year} fertilizer plan for ${F.name}?`, intro: "Its zones, rates and yield goals are removed. The blends stay for other fields.", fields: [], submit: "Clear plan", onSave: () => { D().ferts = D().ferts.filter(x => x !== stored(view.field)); } }); },
    addblend() {
      const f = full(view.field), have = D().blends.filter(m => !f.blends.some(b => b.mix === m.id)), names = m => [m.id, m.name + (m.liq ? " (liquid)" : "")];
      ctx.form({ title: "Add blend", submit: "Add", fields: [
        { k: "mix", label: "Blend", type: "select", full: true, value: have[0]?.id || "+dry", options: [...have.map(names), ["+dry", "New dry blend"], ["+liq", "New liquid blend"]] },
        { k: "name", label: "Name, for a new blend", full: true }, { k: "copy", label: "Start a new blend from", type: "select", full: true, options: [["", "Empty"], ...D().blends.map(m => [m.id, `A copy of ${names(m)[1]}`])] }],
        onSave: v => {
          let id = v.mix;
          if (id[0] === "+") {
            const liq = id === "+liq", from = byId(D().blends, v.copy);
            if (!v.name) return "Enter a name for the new blend.";
            if (D().blends.some(m => m.name.toLowerCase() === v.name.toLowerCase())) return "There is already a blend with that name.";
            if (from && !!from.liq !== liq) return "A liquid blend can't start from a dry one, or the other way around.";
            D().blends.push({ id: id = uid(), name: v.name, liq, lb: { ...from?.lb } });
          }
          const g = edit(view.field); g.blends.push({ id: uid(), mix: id, by: g.how === "none" || g.blends.some(b => b.by === "n") ? "yield" : "n" });
        } });
    },
    renblend(el) {
      const m = byId(D().blends, stored(view.field).blends.find(b => b.id === el.closest(".bl").dataset.b).mix); if (!m) return;
      const used = D().ferts.filter(f => f.blends.some(b => b.mix === m.id)).length;
      ctx.form({ title: "Rename blend", fields: [{ k: "name", label: "Blend name", full: true, value: m.name, required: true }], onSave: v => { if (!v.name) return "Enter a name."; if (D().blends.some(o => o !== m && o.name.toLowerCase() === v.name.toLowerCase())) return "There is already a blend with that name."; m.name = v.name; },
        deleteLabel: `Delete blend${used > 1 ? ` from ${used} plans` : ""}`, onDelete: () => { D().blends = D().blends.filter(o => o !== m); for (const f of D().ferts) for (const b of f.blends.filter(b => b.mix === m.id)) drop1(f, b); } });
    },
    rmblend(el) { const f = stored(view.field), b = f.blends.find(b => b.id === el.closest(".bl").dataset.b); drop1(f, b); save(); draw(); },
    frommap() {
      const m = fp().mapYields(), F = byId(D().fields, view.field); if (!m) return;
      ctx.form({ title: `Make zones for ${F.name}?`, intro: `This uses the yield map that's loaded: <b>${esc(m.name)}</b>. It sets each zone's acres and yield goal, and replaces the ones there now.`, fields: [], submit: "Make zones", onSave: () => {
        const f = edit(view.field), k = f.zones.length, s = splitYields(m.ys, k), acres = f.acres ?? usualAcres(view.field); if (!acres) return "Enter the field acres first.";
        const mean = m.ys.reduce((a, b) => a + b, 0) / m.ys.length, r = x => Math.round(x * 10) / 10; f.avg ??= Math.round(mean);
        f.zones = f.zones.map((z, i) => { const { k, ...o } = z; return { ...o, acres: r(s[i].share * acres), yg: Math.round(f.avg * s[i].mean / mean) }; });
        f.zones[k - 1].acres = r(f.zones[k - 1].acres + acres - f.zones.reduce((t, z) => t + z.acres, 0));
      } });
    },
    async copy() {
      const o = order(), say = m => { view.msg = m; draw(); }; if (!o.rows.length) return say("No fields have rates yet.");
      const text = [`${view.year} fertilizer order`, ...o.bl.map(g => `${g.x.name}: ${amt(g.x.liq, g.lb)} (${g.x.liq ? "per 100 gal" : "per ton"}: ${g.x.items.map(i => `${g.x.liq ? fmt(i.lb / g.x.base * 100, 1) + " gal" : fmt(i.lb / g.x.base * 2000) + " lb"} ${i.p.name}`).join(", ")})`), "", "Total product", ...o.T.map(x => `${x.p.name}: ${amt(x.p.liq, x.lb)}`), "",
        ...o.rows.map(({ F, c }) => [`${F.name} (${fmt(c.A)} ac)`, ...c.Z.map(z => `  ${z.name}, ${fmt(z.acres, 1)} ac: ${c.B.filter(x => x.base).map(x => `${x.name} ${z.rate[x.id] == null ? "not set" : `${rt(x, z.rate[x.id])} ${x.u}/ac`}`).join(", ")}`)].join("\n"))].join("\n");
      try { await navigator.clipboard.writeText(text); say("Order copied."); } catch (e) { say("Your browser blocked copying here."); }
    },
    csv() {
      const o = order(); if (!o.rows.length) { view.msg = "No fields have rates yet."; return draw(); }
      const q = v => { let s = String(v ?? ""); if (typeof v === "string" && /^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }, r = (n, d = 10) => n == null ? "" : Math.round(n * d) / d;
      const rows = [["Field", "Crop", "Zone", "Acres", "Yield goal", "Soil nitrate lb/ac", "Blend", "Rate per acre", "Unit", "N lb/ac", "P2O5 lb/ac", "K2O lb/ac", "S lb/ac", "Zn lb/ac", "Cost per acre"], ...o.rows.flatMap(({ F, c }) => c.Z.flatMap(z => c.B.filter(x => x.base).map(x => { const v = z.rate[x.id]; return [F.name, fp().label(cropOf(F.id) || "other"), z.name, r(z.acres), r(z.yg), r(z.soilN), x.name, r(v), x.u, ...x.nut.map(n => r(v == null ? null : n * v)), r(v == null ? null : x.price * v, 100)]; })))];
      ctx.download("\ufeff" + rows.map(l => l.map(q).join(",")).join("\r\n"), `fertilizer-zone-rates-${view.year}.csv`, "text/csv");
    },
  };
  const drop1 = (f, b) => { f.blends = f.blends.filter(x => x !== b); for (const z of f.zones) if (z.r) delete z.r[b.id]; };
  page.addEventListener("click", e => { const el = e.target.closest("button[data-fz]"); if (el) acts[el.dataset.fz]?.(el); });

  // Loads plans made in the Fertilizer calculator: { app: "farm-fertilizer", year, products, blends, fields: [{ name, crop, ... }] }.
  // Products already on the Inputs page keep their price; only a missing analysis is filled in.
  function loadPlans(text) {
    let b; try { b = JSON.parse(text); } catch (e) { /* handled below */ }
    if (b?.app !== "farm-fertilizer" || !Array.isArray(b.fields) || !Array.isArray(b.blends)) { view.msg = "That file has no fertilizer plans in it."; return draw(); }
    const mine = D().fields.filter(f => !f.gone).sort((a, c) => a.name.localeCompare(c.name)), year = +b.year || view.year, used = new Set();
    const guess = n => { const f = closest(mine, n, root.FieldNames.byName); if (!f || used.has(f.id)) return "+"; used.add(f.id); return f.id; };
    ctx.form({ title: "Load these fertilizer plans?", submit: "Load", intro: `${b.fields.length} field${b.fields.length === 1 ? "" : "s"}, ${b.blends.length} blends and any fertilizers the Inputs page doesn't have yet, for the ${year} crop. Check that each one goes to the right field. A ${year} fertilizer plan already there is replaced.`,
      fields: b.fields.map((x, i) => ({ k: "f" + i, label: esc(x.name), type: "select", full: true, value: guess(x.name), options: [["", "Skip"], ["+", "Add as a new field"], ...mine.map(f => [f.id, f.name])] })),
      onSave: v => {
        const to = b.fields.map((_, i) => v["f" + i]), real = to.filter(x => x && x !== "+"); if (new Set(real).size < real.length) return "Two plans go to the same field.";
        fp().addFertilizers(b.products || []);
        const ids = {};
        for (const m of b.blends) { const had = D().blends.find(x => x.name.toLowerCase() === m.name.toLowerCase() && !!x.liq === !!m.liq), lb = { ...m.lb }; ids[m.id] = had?.id || m.id; if (had) had.lb = lb; else D().blends.push({ id: m.id, name: m.name, liq: !!m.liq, lb }); }
        let first = "";
        b.fields.forEach((x, i) => {
          if (!to[i]) return;
          const { name, ...plan } = structuredClone(x), f = to[i] === "+" ? ctx.fieldNamed(name, x.acres, year) : byId(D().fields, to[i]);
          D().ferts = D().ferts.filter(p => !(p.fieldId === f.id && p.year === year));
          D().ferts.push({ ...plan, id: `${f.id}_${year}`, fieldId: f.id, year, blends: plan.blends.map(o => ({ ...o, mix: ids[o.mix] || o.mix })) }); first ||= f.id;
        });
        view.year = year; view.farmer = ""; if (first) view.field = first;
        view.msg = `Loaded ${to.filter(Boolean).length} field plans and ${b.blends.length} blends.`;
      } });
  }

  // ---------- moving zones: drag the handle, or arrow keys on it ----------
  let drag = null;
  const grips = () => page.querySelectorAll(".fz .grip");
  function move(from, to) { const f = edit(view.field), k = rank(f.zones), z = f.zones.map((z, i) => ({ ...z, k: k[i] })); z.splice(to, 0, ...z.splice(from, 1)); f.zones = z; save(); draw(); grips()[to]?.focus({ preventScroll: true }); }
  page.addEventListener("pointerdown", e => {
    const g = e.target.closest(".fz .grip"); if (!g || e.button || drag) return;
    e.preventDefault(); g.focus({ preventScroll: true });
    const el = g.closest(".z"), all = [...el.parentNode.children], at = +el.dataset.z;
    drag = { id: e.pointerId, el, all, at, to: at, x: e.pageX, y: e.pageY, box: all.map(z => { const r = z.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width }; }) };
    g.setPointerCapture(e.pointerId); el.classList.add("up"); el.parentNode.classList.add("drag");
  });
  page.addEventListener("pointermove", e => {
    const d = drag; if (!d || e.pointerId !== d.id) return;
    const dx = e.pageX - d.x, dy = e.pageY - d.y, b = d.box, cx = b[d.at].x + b[d.at].w / 2 + dx, cy = b[d.at].y + dy;
    d.el.style.transform = `translate(${dx}px,${dy}px)`;
    d.to = b.reduce((m, r, i) => { const s = Math.hypot(r.x + r.w / 2 - cx, r.y - cy); return s < m[1] ? [i, s] : m; }, [d.at, 1e9])[0];
    const o = d.all.map((_, i) => i); o.splice(d.to, 0, ...o.splice(d.at, 1));
    o.forEach((i, slot) => { if (i !== d.at) d.all[i].style.transform = `translate(${b[slot].x - b[i].x}px,${b[slot].y - b[i].y}px)`; });
  });
  function drop(ok) { const d = drag; if (!d) return; drag = null; for (const z of d.all) z.style.transform = ""; d.el.classList.remove("up"); d.el.parentNode?.classList.remove("drag"); if (ok && d.to !== d.at) move(d.at, d.to); }
  page.addEventListener("pointerup", e => { if (drag?.id === e.pointerId) drop(true); });
  page.addEventListener("pointercancel", e => { if (drag?.id === e.pointerId) drop(false); });
  document.addEventListener("keydown", e => {
    if (drag && e.key === "Escape") return drop(false);
    const g = e.target.closest?.(".fz .grip"), s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!g || !s || drag) return;
    e.preventDefault(); const at = +g.closest(".z").dataset.z, to = at + s; if (to >= 0 && to < full(view.field).zones.length) move(at, to);
  });
  addEventListener("hashchange", () => { view.msg = ""; drag = null; });
  // A product renamed on the Inputs page keeps its place in every blend.
  addEventListener("inputs-renamed", e => { if (renameProduct(D().blends, e.detail)) save(); });
  return { pages: { fertilizer }, busy: () => !!drag };
}
function renameProduct(blends, { from, to, prod }) {
  let hit = false;
  if (prod) for (const m of blends) if (m.lb && from in m.lb) { m.lb = Object.fromEntries(Object.entries(m.lb).map(([k, v]) => [k === from ? to : k, v])); hit = true; }
  return hit;
}
Object.assign(root, { FertilizerTab });
if (typeof module !== "undefined") module.exports = { calcFert, splitYields, soilFor, closest, renameProduct };
})(typeof window === "undefined" ? globalThis : window);
