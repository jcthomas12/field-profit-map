// Field profit > Fields and Total costs: each field's own inputs for a crop year.
// A field follows its crop on the Inputs page; only what's changed for that field is saved, in farm data as
//   plans: [{ id: fieldId_year, fieldId, year, crop, acres, adj: { [crop]: { price, prods, costs, addProds, addCosts } } }]
// prods and costs hold changes to lines that come from the Inputs page, by name: { rate | perAc } or { off: true }.
// Fertilizer and herbicides can be split into passes: prods and addProds entries carry pass, a number from 1 (1 if missing).
// addProds and addCosts are lines only this field has.
"use strict";
(root => {
// The same product or cost name can be listed twice, so later ones get a number.
const keyer = () => { const seen = {}; return n => { seen[n] = (seen[n] || 0) + 1; return seen[n] > 1 ? `${n}#${seen[n]}` : n; }; };

// Combines a crop's main inputs with one field's changes. covered: cost lines the main page fills in from products.
function buildField(main, adj = {}, covered = {}, kindOf = () => "rest") {
  const plan = [], costs = [], off = [];
  let key = keyer(); const seen = new Set();
  for (const r of main.plan) {
    if (!r.prod) continue;
    const k = key(r.prod), o = adj.prods?.[k]; seen.add(k);
    if (o?.off) { off.push({ k: "prod:" + k, name: r.prod }); continue; }
    plan.push({ k: "prod:" + k, prod: r.prod, kind: kindOf(r), rate: o?.rate ?? (+r.rate || 0), main: +r.rate || 0, pass: o?.pass || 1, changed: o?.rate != null, moved: (o?.pass || 1) > 1 });
  }
  // Numbers changed here stay even if the line is later taken off the Inputs page.
  for (const [k, o] of Object.entries(adj.prods || {})) if (!seen.has(k) && o.rate != null) plan.push({ k: "prod:" + k, prod: o.prod, kind: kindOf(o), rate: o.rate, pass: o.pass || 1, changed: true, gone: true });
  for (const a of adj.addProds || []) plan.push({ k: "addprod:" + a.id, prod: a.prod, kind: a.kind === "rest" ? kindOf(a) : a.kind, rate: +a.rate || 0, pass: a.pass || 1, own: true });
  key = keyer(); seen.clear();
  for (const c of main.costs) {
    const k = key(c.name), o = adj.costs?.[k]; seen.add(k);
    if (o?.off) { off.push({ k: "cost:" + k, name: c.name }); continue; }
    // Where products replace the typed cost, taking those products off this field leaves nothing, not the typed cost.
    const base = covered[c.name] != null ? 0 : +c.perAc || 0;
    costs.push({ k: "cost:" + k, name: c.name, perAc: o?.perAc ?? base, main: base, changed: o?.perAc != null });
  }
  for (const [k, o] of Object.entries(adj.costs || {})) if (!seen.has(k) && o.perAc != null) costs.push({ k: "cost:" + k, name: o.name, perAc: o.perAc, changed: true, gone: true });
  for (const a of adj.addCosts || []) costs.push({ k: "addcost:" + a.id, name: a.name, perAc: +a.perAc || 0, own: true });
  return { price: adj.price ?? (+main.price || 0), mainPrice: +main.price || 0, plan, costs, off,
    changes: (adj.price != null) + off.length + [...plan, ...costs].filter(x => x.changed || x.moved || x.own).length };
}

// Adds up every field: products by name, other costs by line, and one row per field. fields: [{ acres, x, calc }]
function addUp(fields) {
  const prods = new Map(), others = new Map();
  const into = (m, k, make) => m.get(k) || (m.set(k, make()), m.get(k));
  let total = 0, acres = 0;
  for (const f of fields) {
    if (!f.acres) continue;
    acres += f.acres; total += f.calc.total * f.acres;
    f.x.plan.forEach((r, i) => {
      if (!r.prod) return;
      const p = into(prods, r.prod, () => ({ name: r.prod, p: f.calc.rows[i].p, kind: r.kind, qty: 0, cost: 0 }));
      p.qty += r.rate * f.acres; p.cost += f.calc.rows[i].cost * f.acres;
    });
    for (const l of f.calc.lines) if (!l.fromPlan && l.perAc) { const o = into(others, l.name, () => ({ name: l.name, acres: 0, cost: 0 })); o.acres += f.acres; o.cost += l.perAc * f.acres; }
  }
  const big = m => [...m.values()].sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
  return { total, acres, prods: big(prods), others: big(others) };
}

// A product or cost line renamed on the Inputs page keeps each field's changes to it.
function renameIn(plans, { crop, from, to, prod }) {
  let hit = false;
  for (const p of plans) for (const c in p.adj || {}) {
    if (crop && c !== crop) continue;
    const a = p.adj[c], group = prod ? a.prods : a.costs;
    for (const k of Object.keys(group || {})) if (k === from || (k.startsWith(from + "#") && /^\d+$/.test(k.slice(from.length + 1)))) {
      const o = group[k]; delete group[k]; o[prod ? "prod" : "name"] = to; group[to + k.slice(from.length)] = o; hit = true;
    }
    if (prod) for (const r of a.addProds || []) if (r.prod === from) { r.prod = to; hit = true; }
  }
  return hit;
}

// The two pages. ctx gives them the dashboard's data and helpers (see farm.js).
function FieldCosts(ctx) {
  const { esc, num, usd, kpi, empty, uid, page } = ctx, fp = () => window.fieldProfit;
  const PASSES = ["fert", "herb"], NONE = "-"; // the choice for fields without a farmer
  // Inputs for next year's crop are usually worked out once this year's harvest is in.
  const now = new Date(), thisYear = now.getFullYear(), view = { year: thisYear + (now.getMonth() >= 9 ? 1 : 0), field: "", farmer: "", open: new Set() };
  const plans = () => ctx.data().plans, allFields = () => ctx.fieldsIn(view.year), fields = () => allFields().filter(f => !view.farmer || (view.farmer === NONE ? !f.farmer : f.farmer === view.farmer)), planOf = id => plans().find(p => p.fieldId === id && p.year === view.year);
  const recsOf = id => ctx.data().recs.filter(r => r.fieldId === id && r.year === view.year);
  const usualAcres = (f, crop) => recsOf(f.id).filter(r => fp().cropKey(r.crop) === crop).reduce((a, r) => a + (+r.acres || 0), 0) || f.acres || 0;
  const makePlan = id => { let p = planOf(id); if (!p) plans().push(p = { id: `${id}_${view.year}`, fieldId: id, year: view.year, crop: "", acres: null, adj: {} }); return p; };
  function work(f, p) {
    const main = fp().crop(p.crop), covered = fp().calc(main), x = buildField(main, p.adj?.[p.crop], covered.cat, fp().kindOf);
    return { f, p, x, main: covered, calc: fp().calc(x), acres: p.acres ?? usualAcres(f, p.crop) };
  }
  const ready = () => fields().flatMap(f => { const p = planOf(f.id); return p?.crop && fp().crop(p.crop) ? [work(f, p)] : []; });
  const years = () => [...new Set([thisYear + 1, thisYear, view.year, ...plans().filter(p => p.crop).map(p => p.year)])].sort((a, b) => b - a);
  const yearSel = () => `<select data-fc="year" aria-label="Crop year">${years().map(y => `<option value="${y}"${y === view.year ? " selected" : ""}>${y} crop</option>`).join("")}</select>`;
  // The farmer picked here applies to both pages.
  function farmerSel() {
    const all = allFields(), names = [...new Set(all.map(f => f.farmer).filter(Boolean))].sort((a, b) => a.localeCompare(b)), blank = all.some(f => !f.farmer);
    if (view.farmer && !(view.farmer === NONE ? blank && names.length : names.includes(view.farmer))) view.farmer = "";
    if (!all.length) return "";
    const pick = names.length ? `<select data-fc="farmer" aria-label="Farmer"><option value="">All farmers</option>${[...names.map(n => [n, n]), ...(blank ? [[NONE, "No farmer set"]] : [])].map(([v, n]) => `<option value="${esc(v)}"${v === view.farmer ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>` : "";
    return pick + (blank ? `<button data-act="setfarmers">Set farmers</button>` : "");
  }
  const unit = p => p ? (fp().isLb(p) ? "lb" : p.unit || "units") : "";
  const wrap = (cls, name, html) => `<div class="${cls}" data-out="${esc(name)}">${html}</div>`;

  function lineNote(l, was) {
    if (l.own) return "";
    if (l.gone) return "No longer on the Inputs page. Kept because you changed it here.";
    return l.changed ? `Changed here. Inputs page: ${was} <button class="link" data-fc="reset" data-k="${esc(l.k)}">Use that</button>` : "";
  }
  function fieldsPage() {
    const farmer = farmerSel(), list = fields();
    if (!list.some(f => f.id === view.field)) view.field = (list.find(f => planOf(f.id)?.crop) || list[0])?.id || "";
    const head = `<div class="phead fbar">${farmer}${yearSel()}${list.length ? `<select data-fc="field" aria-label="Field">${list.map(f => { const c = planOf(f.id)?.crop; return `<option value="${esc(f.id)}"${f.id === view.field ? " selected" : ""}>${esc(f.name)}${c ? ` (${esc(fp().label(c))})` : ""}</option>`; }).join("")}</select>` : ""}<div class="btns"><button data-fc="addfield">Add field</button></div></div>`;
    if (!list.length) return head + `<div class="card">${empty("No fields yet", "Add a field here, or pull them in from John Deere on Work progress. They're the same fields on both pages.")}</div>`;
    const f = list.find(f => f.id === view.field), p = planOf(f.id), crop = p?.crop || "", keys = fp().crops().map(c => c.key);
    if (crop && !keys.includes(crop)) keys.push(crop);
    const guesses = list.filter(f => !planOf(f.id)?.crop && recsOf(f.id).length).length;
    const setup = `<div class="card"><h2>${esc(f.name)}${f.legal && f.legal !== f.name ? ` <span class="note">${esc(f.legal)}</span>` : ""} <button class="link rename" data-act="names" data-id="${esc(f.id)}">Rename</button></h2><div class="fset"><div><label for="fcCrop">Crop for ${view.year}</label><select id="fcCrop" data-fc="crop"><option value="">Choose a crop</option>${keys.map(k => `<option value="${k}"${k === crop ? " selected" : ""}>${esc(fp().label(k))}</option>`).join("")}</select></div>
      ${crop ? `<div><label for="fcAcres">Acres</label><input type="number" id="fcAcres" min="0" step="any" inputmode="decimal" data-pi="acres" value="${p.acres ?? (usualAcres(f, crop) || "")}"></div>` : ""}</div>
      ${crop ? "" : `<p class="note">Choose a crop and its prices and costs from the Inputs page fill in. You can then change them for this field only.</p>`}
      ${guesses ? `<div class="btns"><button data-fc="fromwork">Use crops from Work progress for ${guesses} field${guesses === 1 ? "" : "s"}</button></div>` : ""}</div>`;
    if (!crop) return head + setup;
    const w = work(f, p), { x, calc, acres } = w, diff = calc.total - w.main.total, byRow = i => calc.rows[i], rateOf = (r, i) => fp().rateIn(byRow(i).p, r.kind);
    const kpis = wrap("kpis", "kpis", kpi("Cost per acre", usd(calc.total, 2)) + kpi("Field total", acres ? usd(calc.total * acres) : "Needs acres") + kpi("Break-even yield", x.price > 0 ? `${num(calc.total / x.price, 1)} bu` : "Needs price")
      + kpi("Compared to Inputs page", Math.abs(diff) < .005 ? "Same" : `${diff > 0 ? "+" : "−"}${usd(Math.abs(diff), 2)}/ac`));
    const prodRow = (r, i, move = "") => `<div class="prow${r.changed || r.moved || r.own ? " mine" : ""}"><div class="ptop">${r.own ? `<select data-fc="addprod" data-k="${esc(r.k)}" aria-label="Product">${fp().options(r.prod, r.kind, crop)}</select>` : `<b>${esc(r.prod)}</b>`}${move}</div><input type="number" step="any" min="0" inputmode="decimal" data-pi="${esc(r.k)}" value="${fp().shownRate(r.rate, rateOf(r, i).f)}" aria-label="${esc(r.prod || "Product")} rate per acre"><span class="note">${esc(rateOf(r, i).unit)}/ac</span><span data-out="c:${esc(r.k)}">${byRow(i).p || !r.prod ? usd(byRow(i).cost, 2) : `<span class="bad">No price</span>`}</span><button class="x" data-fc="del" data-k="${esc(r.k)}" aria-label="Remove ${esc(r.prod || "product")}">×</button>${wrap("note full", "n:" + r.k, lineNote(r, `${+fp().shownRate(r.main, rateOf(r, i).f).toFixed(2)} ${esc(rateOf(r, i).unit)}/ac`))}</div>`;
    // Actual nutrients from the fertilizer rows given: lb/ac of each, and the products that can't be counted yet.
    const nuts = at => {
      const lb = fp().nutrients.map(() => 0), missing = new Map();
      for (const i of at) { const p = byRow(i).p, r = x.plan[i]; if (!r.prod || !r.rate) continue; const n = p && fp().nutOf(p, r.rate); if (n) n.forEach((v, j) => lb[j] += v); else missing.set(r.prod, p ? fp().nutNeeds(p) : "to be in Product prices"); }
      return { list: fp().nutrients.map((name, j) => [name, lb[j]]).filter(([, v]) => v > 0), missing: [...missing] };
    };
    const nutLine = at => nuts(at).list.map(([n, v]) => `<b>${n}</b> ${num(v, 1)}`).join(" · ");
    const nutTable = at => {
      const { list, missing } = nuts(at);
      return `${list.length ? `<h3>Actual nutrients applied</h3><table><thead><tr><th>Nutrient</th><th>lb per acre</th></tr></thead><tbody>${list.map(([n, v]) => `<tr><td>${n}</td><td>${num(v, 1)}</td></tr>`).join("")}</tbody></table>` : ""}
        ${missing.map(([name, needs]) => `<p class="note"><span class="soon">Not counted:</span> ${esc(name)} needs ${needs}${needs.startsWith("to be") ? "" : `. Add it in the <a href="#inputs">Fertilizer list on Inputs</a>`}.</p>`).join("")}`;
    };
    // Passes are shown as 1, 2, 3 in order, even after one between them is emptied.
    const passes = (kind, at, add) => {
      const nums = [...new Set(at.map(i => x.plan[i].pass))].sort((a, b) => a - b), next = nums.at(-1) + 1;
      const move = r => at.length < 2 ? "" : `<select class="topass" data-fc="topass" data-k="${esc(r.k)}" aria-label="Pass for ${esc(r.prod || "this product")}">${nums.map((n, j) => `<option value="${n}"${n === r.pass ? " selected" : ""}>Pass ${j + 1}</option>`).join("")}<option value="${next}">New pass</option></select>`;
      return nums.map((n, j) => { const own = at.filter(i => x.plan[i].pass === n); return `<div class="pass"><h3><span>Pass ${j + 1}</span><span class="note" data-out="p:${kind}:${n}">${usd(own.reduce((a, i) => a + byRow(i).cost, 0), 2)}/ac</span></h3>${kind === "fert" ? wrap("note", `u:${n}`, nutLine(own)) : ""}${own.map(i => prodRow(x.plan[i], i, move(x.plan[i]))).join("")}<div class="btns"><button data-fc="newprod" data-kind="${kind}" data-pass="${n}">${add}</button></div></div>`; }).join("")
        + `<div class="btns"><button data-fc="newprod" data-kind="${kind}" data-pass="${next}">Add another pass</button></div>` + (kind === "fert" ? wrap("nuts", "nuts", nutTable(at)) : "");
    };
    const sections = Object.entries(fp().kinds).map(([kind, [name, add]]) => {
      const at = x.plan.map((r, i) => r.kind === kind ? i : -1).filter(i => i >= 0);
      return `<details class="plan" data-kind="${kind}"${view.open.has(kind) ? " open" : ""}><summary><b>${name}</b><span class="note" data-out="s:${kind}">${at.length ? `${at.length} product${at.length > 1 ? "s" : ""} · ${usd(at.reduce((a, i) => a + byRow(i).cost, 0), 2)}/ac` : "None yet"}</span></summary>${PASSES.includes(kind) && at.length ? passes(kind, at, add) : at.map(i => prodRow(x.plan[i], i)).join("") + `<div class="btns"><button data-fc="newprod" data-kind="${kind}">${add}</button></div>`}</details>`;
    }).join("");
    const costRow = c => {
      const from = calc.cat[c.name] != null;
      return `<div class="crow${c.changed || c.own ? " mine" : ""}">${c.own ? `<input type="text" data-pi="name:${esc(c.k)}" value="${esc(c.name)}" aria-label="Cost name">` : `<span>${esc(c.name)}</span>`}<div class="money"><input type="number" step="any" min="0" inputmode="decimal" data-pi="${esc(c.k)}" value="${from ? calc.cat[c.name].toFixed(2) : c.perAc}"${from ? " disabled" : ""} aria-label="${esc(c.name)} per acre"></div><button class="x" data-fc="del" data-k="${esc(c.k)}" aria-label="Remove ${esc(c.name)}">×</button>${wrap("note full", "n:" + c.k, from ? (c.main || c.changed ? `The products listed replace the ${usd(c.perAc, 2)} typed for this.` : "From the products listed.") : lineNote(c, usd(c.main, 2)))}</div>`;
    };
    const loose = calc.lines.filter(l => l.fromPlan && !x.costs.some(c => c.name === l.name));
    return head + setup + kpis + `<div class="pair"><div class="card"><h2>Products per acre</h2>${sections}</div>
      <div class="card"><h2>Costs per acre</h2><div class="crow${x.price !== x.mainPrice ? " mine" : ""}"><span>Sale price ($/bu)</span><div class="money"><input type="number" step="any" min="0" inputmode="decimal" data-pi="price" value="${x.price}" aria-label="Sale price per bushel"></div><i></i>${wrap("note full", "n:price", lineNote({ k: "price", changed: x.price !== x.mainPrice }, usd(x.mainPrice, 2)))}</div>
      ${x.costs.map(costRow).join("")}${loose.map(l => `<div class="crow"><span>${esc(l.name)}</span><div class="money"><input type="number" disabled value="${l.perAc.toFixed(2)}" aria-label="${esc(l.name)} per acre"></div><i></i><div class="note full">From the products listed.</div></div>`).join("")}
      <div class="btns"><button data-fc="newcost">Add cost line</button></div><div class="tot"><span>Total</span><span data-out="tot">${usd(calc.total, 2)}/ac</span></div></div></div>
      <div class="card" data-out="foot">${x.off.length ? `<p style="margin:0 0 8px">Taken off this field: ${x.off.map(o => `${esc(o.name)} <button class="link" data-fc="reset" data-k="${esc(o.k)}">Put back</button>`).join(", ")}</p>` : ""}
      <p class="note" style="margin:0">${x.changes ? `${x.changes} change${x.changes === 1 ? "" : "s"} for this field only. Everything else follows ${esc(fp().label(crop))} on the Inputs page.` : `Nothing changed for this field. It follows ${esc(fp().label(crop))} on the Inputs page, and changes you make here stay on this field.`}</p>
      <div class="btns">${x.changes ? `<button data-fc="clear">Undo all changes for this field</button>` : ""}<a class="btn" href="#totals">See total costs</a></div></div>`;
  }

  function totalsPage() {
    const farmer = farmerSel();
    const all = ready(), T = addUp(all), left = fields().length - all.length, none = all.filter(w => !w.acres).length;
    const head = `<div class="phead fbar">${farmer}${yearSel()}</div>`;
    if (!all.length) return head + `<div class="card">${empty(`No ${view.year} fields set up yet${view.farmer && view.farmer !== NONE ? ` for ${esc(view.farmer)}` : ""}`, "Pick a crop for each field on the Fields page and their costs add up here.", `<a class="btn" href="#fields">Go to Fields</a>`)}</div>`;
    const missing = T.prods.filter(p => !p.p).map(p => p.name), pc = v => T.total ? `${num(v / T.total * 100)}%` : "–", per = v => T.acres ? usd(v / T.acres, 2) : "–";
    const groups = Object.entries(fp().kinds).map(([k, [name]]) => [name, T.prods.filter(p => p.kind === k)]).filter(([, l]) => l.length);
    const cost = l => l.reduce((a, p) => a + p.cost, 0), pt = cost(T.prods), ot = cost(T.others);
    const total = (name, v, cols) => `<tr class="sumrow"><td>${name}</td>${"<td></td>".repeat(cols)}<td class="desk">${pc(v)}</td><td>${usd(v)}</td></tr>`;
    return head + `<div class="kpis">${kpi("Total input cost", usd(T.total))}${kpi("Acres", num(T.acres, 1))}${kpi("Average per acre", per(T.total))}${kpi("Products", usd(pt))}${kpi("Other costs", usd(ot))}</div>
      ${left || none || missing.length ? `<div class="alert"><b>Not counted yet.</b> ${[left ? `${left} field${left === 1 ? " has" : "s have"} no ${view.year} crop.` : "", none ? `${none} field${none === 1 ? " has" : "s have"} no acres.` : "", missing.length ? `No price for ${esc(missing.join(", "))}.` : ""].filter(Boolean).join(" ")}</div>` : ""}
      <div class="pair"><div class="card"><h2>By product</h2>${groups.length ? `<div class="tbl"><table><thead><tr><th>Product</th><th>Amount</th><th class="desk">Share</th><th>Cost</th></tr></thead><tbody>${groups.map(([name, l]) => `<tr class="grp"><th colspan="2">${name}</th><th class="desk"></th><th>${usd(cost(l))}</th></tr>` + l.map(p => `<tr><td class="wrapcell">${esc(p.name)}</td><td class="amt">${num(p.qty, p.qty < 100 ? 1 : 0)} ${esc(unit(p.p))}</td><td class="desk">${pc(p.cost)}</td><td>${p.p ? usd(p.cost) : "–"}</td></tr>`).join("")).join("")}${total("All products", pt, 1)}</tbody></table></div>` : `<p class="note">No products on these fields yet. Add them under Products per acre on Inputs or Fields.</p>`}</div>
      <div class="card"><h2>By other cost</h2>${T.others.length ? `<div class="tbl"><table><thead><tr><th>Cost</th><th>Acres</th><th class="desk">Share</th><th>Cost</th></tr></thead><tbody>${T.others.map(o => `<tr><td class="wrapcell">${esc(o.name)}</td><td>${num(o.acres, 1)}</td><td class="desk">${pc(o.cost)}</td><td>${usd(o.cost)}</td></tr>`).join("")}${total("All other costs", ot, 1)}</tbody></table></div>` : `<p class="note">No other costs on these fields yet.</p>`}</div></div>
      <div class="card"><h2>By field</h2><div class="tbl"><table><thead><tr><th>Field</th><th class="l desk">Crop</th><th class="desk">Acres</th><th>Per acre</th><th>Cost</th></tr></thead><tbody>${[...all].sort((a, b) => b.calc.total * b.acres - a.calc.total * a.acres).map(w => `<tr><td class="wrapcell"><button class="link" data-fc="open" data-id="${esc(w.f.id)}">${esc(w.f.name)}</button><div class="phone note">${esc(fp().label(w.p.crop))}, ${w.acres ? num(w.acres, 1) + " ac" : "no acres"}</div></td><td class="l wrapcell desk">${esc(fp().label(w.p.crop))}</td><td class="desk">${w.acres ? num(w.acres, 1) : "–"}</td><td>${usd(w.calc.total, 2)}</td><td>${usd(w.calc.total * w.acres)}</td></tr>`).join("")}<tr class="sumrow"><td>All fields</td><td class="desk"></td><td class="desk">${num(T.acres, 1)}</td><td>${per(T.total)}</td><td>${usd(T.total)}</td></tr></tbody></table></div></div>`;
  }

  // ---------- changes ----------
  const draw = () => { ctx.save(); ctx.render(); };
  const adjOf = () => { const p = makePlan(view.field); p.adj ||= {}; return p.adj[p.crop] ||= {}; };
  const lineOf = k => { const p = planOf(view.field), x = buildField(fp().crop(p.crop), p.adj?.[p.crop], fp().calc(fp().crop(p.crop)).cat, fp().kindOf); return [...x.plan, ...x.costs].find(l => l.k === k); };
  const scaleOf = l => fp().rateIn(fp().calc({ plan: [{ prod: l.prod, rate: 0 }], costs: [] }).rows[0].p, l.kind).f;
  const cut = k => { const i = k.indexOf(":"); return i < 0 ? [k, ""] : [k.slice(0, i), k.slice(i + 1)]; };
  // Drops emptied groups, so a field with everything undone matches one that was never changed.
  const clean = () => { const p = planOf(view.field), a = p?.adj?.[p.crop]; if (!a) return; for (const g in a) if (a[g] == null || (typeof a[g] === "object" && !Object.keys(a[g]).length)) delete a[g]; if (!Object.keys(a).length) delete p.adj[p.crop]; };
  function reset(k) {
    const a = adjOf(), [g, id] = cut(k);
    if (g === "price") delete a.price; else if (g === "prod" && a.prods) delete a.prods[id]; else if (g === "cost" && a.costs) delete a.costs[id];
    clean();
  }
  function setValue(k, text) {
    let v = text.trim() === "" ? null : Math.max(0, +text || 0);
    if (k === "acres") { makePlan(view.field).acres = v; return; }
    if (k.startsWith("name:")) { const r = adjOf().addCosts?.find(c => "addcost:" + c.id === k.slice(5)); if (r) r.name = text; return; }
    const l = lineOf(k), a = adjOf(), [g, id] = cut(k), f = l?.rate != null ? scaleOf(l) : 1;
    // What's typed can be in ounces; what's saved is in the product's own unit.
    if (v != null && l?.main != null && fp().shownRate(l.main, f) === v) v = l.main; else if (v != null) v /= f;
    if (g === "addprod") { const r = a.addProds?.find(r => r.id === id); if (r) r.rate = v ?? 0; return; }
    if (g === "addcost") { const r = a.addCosts?.find(r => r.id === id); if (r) r.perAc = v ?? 0; return; }
    // Blank, or the same number as the Inputs page, goes back to following it.
    const main = g === "price" ? +fp().crop(planOf(view.field).crop).price || 0 : l?.main;
    if (v == null ? !l?.gone : v === main) {
      const o = g === "prod" && a.prods?.[id];
      if (!o?.pass) return reset(k);
      delete o.rate; return;
    }
    if (g === "price") a.price = v;
    else if (g === "prod") (a.prods ||= {})[id] = { ...a.prods?.[id], prod: l.prod, kind: l.kind, rate: v ?? 0 };
    else (a.costs ||= {})[id] = { name: l.name, perAc: v ?? 0 };
  }
  function toPass(k, n) {
    const l = lineOf(k), a = adjOf(), [g, id] = cut(k);
    const o = g === "addprod" ? a.addProds.find(r => r.id === id) : (a.prods ||= {})[id] ||= { prod: l.prod, kind: l.kind };
    if (n > 1) o.pass = n; else delete o.pass;
    if (g === "prod" && o.pass == null && o.rate == null) delete a.prods[id];
    clean();
  }
  // Typing only refreshes the numbers around the box, so it isn't replaced mid-entry.
  function refresh() {
    const t = document.createElement("template"); t.innerHTML = fieldsPage();
    const fresh = new Map([...t.content.querySelectorAll("[data-out],[data-pi]")].map(e => [e.dataset.out ? "o" + e.dataset.out : "i" + e.dataset.pi, e]));
    for (const e of page.querySelectorAll("[data-out],[data-pi]")) {
      const n = fresh.get(e.dataset.out ? "o" + e.dataset.out : "i" + e.dataset.pi); if (!n) continue;
      if (e.dataset.out) { if (e.innerHTML !== n.innerHTML) e.innerHTML = n.innerHTML; } else { if (e !== document.activeElement) e.value = n.value; e.disabled = n.disabled; }
      const row = e.closest(".prow,.crow"); if (row) row.classList.toggle("mine", !!n.closest(".mine"));
    }
  }
  page.addEventListener("input", e => { const k = e.target.dataset.pi; if (!k) return; setValue(k, e.target.value); ctx.save(); refresh(); });
  page.addEventListener("change", e => {
    const el = e.target, d = el.dataset;
    if (d.pi) return setTimeout(refresh); // shows the Inputs page number again in a box left blank
    if (d.fc === "year") view.year = +el.value; else if (d.fc === "farmer") view.farmer = el.value; else if (d.fc === "field") view.field = el.value;
    else if (d.fc === "crop") { makePlan(view.field).crop = el.value; return draw(); }
    else if (d.fc === "addprod") { const r = adjOf().addProds?.find(r => "addprod:" + r.id === d.k); if (r) { const shown = (+r.rate || 0) * scaleOf(r); r.prod = el.value; r.rate = shown / scaleOf(r); } draw(); return focusOn(d.k); }
    else if (d.fc === "topass") { toPass(d.k, +el.value); draw(); return [...page.querySelectorAll(".topass")].find(s => s.dataset.k === d.k)?.focus(); }
    else return;
    ctx.render();
  });
  const focusOn = k => [...page.querySelectorAll("[data-pi]")].find(e => e.dataset.pi === k)?.focus();
  page.addEventListener("toggle", e => { const k = e.target.dataset?.kind; if (k) e.target.open ? view.open.add(k) : view.open.delete(k); }, true);
  const acts = {
    newprod(el) { const id = uid(); (adjOf().addProds ||= []).push({ id, prod: "", kind: el.dataset.kind, rate: 0, ...(+el.dataset.pass > 1 && { pass: +el.dataset.pass }) }); draw(); [...page.querySelectorAll("select[data-k]")].find(s => s.dataset.k === "addprod:" + id)?.focus(); },
    newcost() { const id = uid(); (adjOf().addCosts ||= []).push({ id, name: "New cost", perAc: 0 }); draw(); const i = [...page.querySelectorAll("[data-pi]")].find(e => e.dataset.pi === "name:addcost:" + id); i?.focus(); i?.select(); },
    del(el) {
      const k = el.dataset.k, l = lineOf(k), a = adjOf(), [g, id] = cut(k);
      if (g === "addprod") a.addProds = a.addProds.filter(r => r.id !== id); else if (g === "addcost") a.addCosts = a.addCosts.filter(r => r.id !== id);
      else if (l.gone) return reset(k), draw();
      else if (g === "prod") (a.prods ||= {})[id] = { off: true }; else (a.costs ||= {})[id] = { off: true };
      clean(); draw();
    },
    reset(el) { reset(el.dataset.k); draw(); },
    clear() { ctx.form({ title: "Undo all changes for this field?", intro: "Its prices, products and costs go back to matching the Inputs page. Its crop and acres stay.", fields: [], submit: "Undo changes", onSave: () => { const p = planOf(view.field); delete p.adj[p.crop]; } }); },
    fromwork() { for (const f of fields()) { const r = recsOf(f.id).sort((a, b) => (b.acres || 0) - (a.acres || 0))[0]; if (r && !planOf(f.id)?.crop) makePlan(f.id).crop = fp().cropKey(r.crop); } draw(); },
    addfield() { ctx.form({ title: "Add a field", fields: [{ k: "name", label: "Field name", required: true }, { k: "acres", label: "Acres", type: "number" }], onSave: v => { if (!v.name) return "Enter a field name."; const f = ctx.fieldNamed(v.name, v.acres, view.year); if (view.farmer && view.farmer !== NONE && !f.farmer) ctx.setFarmer(f, view.farmer); if (view.farmer && f.farmer !== view.farmer) view.farmer = ""; view.field = f.id; } }); },
    open(el) { view.field = el.dataset.id; location.hash = "#fields"; },
  };
  page.addEventListener("click", e => { const el = e.target.closest("button[data-fc]"); if (el) acts[el.dataset.fc]?.(el); });
  window.addEventListener("inputs-renamed", e => { if (renameIn(plans(), e.detail)) ctx.save(); });
  return { fields: fieldsPage, totals: totalsPage };
}
Object.assign(root, { FieldCosts, buildField, addUp, renameIn });
if (typeof module !== "undefined") module.exports = { buildField, addUp, renameIn };
})(typeof window === "undefined" ? globalThis : window);
