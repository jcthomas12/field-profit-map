// The History tab: past yields (drawn by farm.js), soil tests, and yearly rainfall and GDUs.
// Soil tests are farm data:
//   soil: [{ id, fieldId, date, zone, lab, file, page, as, ...the numbers in NUMBERS below }]
//   Numbers are as printed on the report; file is the id of the lab report kept with the farm's documents, and page is where in it.
//   as is the field's name on the report when it differs, so the next report is matched to the same field.
"use strict";
function HistoryTabs(ctx) {
  const { esc, num, kpi, empty, columns, uid, page } = ctx, D = () => ctx.data(), byId = (l, id) => l.find(x => x.id === id);
  const { MEASURES, NUMBERS, LEVELS } = HistoryTabs;
  const TABS = [["yields", "Past yields"], ["soil", "Soil tests"], ["rain", "Rainfall"], ["gdu", "GDUs"]];
  const view = { tab: "yields", field: "" }, thisYear = new Date().getFullYear();
  const longDate = s => new Date(s + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const monthDay = s => new Date(s + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const mean = l => l.length ? l.reduce((a, b) => a + b, 0) / l.length : null;
  const nameOf = t => byId(D().fields, t.fieldId)?.name || "Unknown field";
  const nav = () => `<nav class="nav histnav" aria-label="History">${TABS.map(([k, n]) => `<button data-hist="${k}"${k === view.tab ? ` aria-current="page"` : ""}>${n}</button>`).join("")}</nav>`;
  const head = (btns = "") => `<div class="phead"><h1>History</h1><div class="btns">${btns}</div></div>${nav()}`;

  // ---------- soil tests ----------
  function soil() {
    const all = D().soil, fields = [...new Set(all.map(t => t.fieldId))].map(id => ({ id, name: nameOf({ fieldId: id }), legal: byId(D().fields, id)?.legal })).sort((a, b) => a.name.localeCompare(b.name));
    if (!fields.some(f => f.id === view.field)) view.field = "";
    const load = `<button data-soil="load">Load results</button>`, reports = ctx.docsCard("soil", "Lab reports", "Keep the PDFs from the lab here. PDFs and photos, up to 25 MB each.");
    const msg = view.msg ? `<p class="${view.bad ? "bad" : "sub"}" role="status">${esc(view.msg)}</p>` : "";
    const add = `<button class="${all.length ? "" : "pri"}" data-soil="add">Add a soil test</button>`;
    if (!all.length) return head() + `<div class="card">${empty("No soil tests yet", "Add the numbers from each lab report and they're kept here by field and date.", add + " " + load)}${msg}</div>` + reports;
    const pick = fields.length > 1 ? `<select data-soil="field" aria-label="Field"><option value="">All fields</option>${fields.map(f => `<option value="${esc(f.id)}"${f.id === view.field ? " selected" : ""}>${esc(f.name)}</option>`).join("")}</select>` : "";
    const shown = all.filter(t => !view.field || t.fieldId === view.field);
    return head(pick + `<button data-act="names">Rename fields</button>` + load + add) + (msg ? `<div class="card msgcard">${msg}</div>` : "") + trends(shown) + legend() + fields.filter(f => !view.field || f.id === view.field).map(f => {
      const tests = all.filter(t => t.fieldId === f.id).sort((a, b) => b.date.localeCompare(a.date) || (a.zone || "").localeCompare(b.zone || "")), cols = MEASURES.filter(([k, , , , more = []]) => more.some(([x]) => tests.some(t => t[x] != null)) || tests.some(t => t[k] != null)), extra = more => more.filter(([k]) => tests.some(t => t[k] != null)), val = v => v != null ? +v.toFixed(3) : "–";
      return `<div class="card"><h2>${esc(f.name)}${f.legal && f.legal !== f.name ? ` <span class="note">${esc(f.legal)}</span>` : ""} <button class="link rename" data-act="names" data-id="${esc(f.id)}">Rename</button></h2><div class="tbl"><table><thead><tr><th>Sampled</th>${cols.map(([, n, u, d]) => `<th>${n}${u || d ? `<br><span class="note">${[u, d].filter(Boolean).join(", ")}</span>` : ""}</th>`).join("")}</tr></thead><tbody>${tests.map(t => {
        const more = [t.zone, t.lab, t.note].filter(Boolean).join(". "), report = (ctx.docs.list || []).find(d => d.id === t.file);
        return `<tr><td><button class="link" data-soil="edit" data-id="${esc(t.id)}">${longDate(t.date)}</button>${more ? `<div class="note soilnote">${esc(more)}</div>` : ""}${report ? `<div class="note"><a href="api/farm/files/${esc(report.id)}${t.page ? "#page=" + t.page : ""}" target="_blank" rel="noopener" aria-label="Open the lab report for ${longDate(t.date)}">Lab report</a></div>` : ""}</td>${cols.map(([k, , , , more = []]) => `<td>${level(t, k, val(t[k]))}${extra(more).filter(([x]) => t[x] != null).map(([x, d]) => `<div class="note">${d}: ${val(t[x])}</div>`).join("")}</td>`).join("")}</tr>`;
      }).join("")}</tbody></table></div></div>`;
    }).join("") + `<p class="note">Tap a date to correct or delete a test.</p>` + reports;
  }
  // A result in the color of its NDSU category, or just the number where the chart has none.
  const level = (t, k, text) => { const i = soilLevel(k, t[k], D().soilK); return i < 0 ? text : `<span class="lvl l${i}">${text}<small>${LEVELS[i]}</small></span>`; };
  function legend() {
    const high = D().soilK === "high";
    return `<div class="card"><h2>What the colors mean</h2><div class="lvls">${LEVELS.map((n, i) => `<span class="lvl l${i}">${n}</span>`).join("")}</div>
      <label for="soilK">Potassium scale</label><select id="soilK" data-soil="kscale"><option value="low">Low clay ratio, most of ND</option><option value="high"${high ? " selected" : ""}>High clay ratio</option></select>
      <p class="note" style="margin:10px 0 0">Levels are from NDSU's soil test calibration table (SF882). Potassium is very high above ${high ? 200 : 150} ppm on this scale, which depends on the ground's smectite-to-illite clay ratio: low is under 3.5. NDSU maps the ratio in <a href="https://www.ndsu.edu/agriculture/sites/default/files/2023-10/sf1881.pdf#page=6" target="_blank" rel="noopener">SF1881</a>. NDSU's zinc levels are only for corn, potato, flax and edible beans. Copper is only for wheat and barley on sandy loam or coarser soils with organic matter under 2.5%. Chloride is only for small grains. Results without a color have no levels in that table.</p></div>`;
  }
  // One small line per nutrient, by the year sampled. Several tests in a year are averaged, field by field first.
  function trends(tests) {
    const lines = MEASURES.map(([k, n, unit, d]) => ({ name: d ? `${n} ${d}` : n, unit, pts: soilTrend(tests, k) })).filter(l => l.pts.length > 1);
    if (!lines.length) return `<div class="card"><h2>Year to year</h2><p class="note" style="margin:0">Trends show here once ${view.field ? "this field has" : "there are"} tests from two different years.</p></div>`;
    const many = new Set(tests.map(t => t.fieldId)).size > 1;
    return `<div class="card"><h2>Year to year${view.field ? "" : many ? ", average of all fields tested" : ""}</h2><div class="trends">${lines.map(trend).join("")}</div>${many ? `<p class="note" style="margin:10px 0 0">Different fields may be tested each year, which can move the average. Pick one field above to see its own trend.</p>` : ""}</div>`;
  }
  // The scale covers at least a quarter of the highest value, so a small change looks small.
  function trend({ name, unit, pts }) {
    const W = 300, H = 130, L = 22, R = 22, T = 26, B = 24, vs = pts.map(p => p.value), top = Math.max(...vs), mid = (top + Math.min(...vs)) / 2, room = Math.max(top - Math.min(...vs), top * .25) || 1, y0 = pts[0].year, span = pts.at(-1).year - y0;
    const x = p => L + (p.year - y0) / span * (W - L - R), y = p => H - B - 8 - ((p.value - mid) / room + .5) * (H - T - B - 8), text = v => num(v, top < 2 ? 2 : top < 20 ? 1 : 0);
    const close = pts.some((p, i) => i && x(p) - x(pts[i - 1]) < 34), end = i => i === 0 || i === pts.length - 1;
    const diff = pts.at(-1).value - pts[0].value, change = text(Math.abs(diff)) === text(0) ? "about the same as" : (diff > 0 ? "up " : "down ") + text(Math.abs(diff)) + " since";
    return `<figure><figcaption><b>${name}</b> <span class="note">${unit ? unit + ", " : ""}${change} ${y0}</span></figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${name}: ${pts.map(p => `${p.year} ${text(p.value)}`).join(", ")}">
      <line x1="0" x2="${W}" y1="${H - B + 2}" y2="${H - B + 2}" class="base"/><polyline points="${pts.map(p => `${x(p)},${y(p)}`).join(" ")}"/>
      ${pts.map((p, i) => `<g data-tip="${esc(`${p.year}: ${text(p.value)}${unit ? " " + unit : ""}${p.fields > 1 ? `, average of ${p.fields} fields` : ""}`)}"><circle cx="${x(p)}" cy="${y(p)}" r="14" fill="transparent"/><circle cx="${x(p)}" cy="${y(p)}" r="4.5" class="dot"/>${!close || end(i) ? `<text x="${x(p)}" y="${y(p) - 10}">${text(p.value)}</text><text x="${x(p)}" y="${H - 5}" class="yr">${p.year}</text>` : ""}</g>`).join("")}</svg></figure>`;
  }
  // Loads a results file: { app: "farm-soil-tests", tests: [{ field, date, zone, lab, note, report, page, ...results }], reports: [{ name, data (base64) }] }.
  // report names the PDF in reports that the test came from, and page is where in it.
  function loadResults(text) {
    const say = (msg, bad = true) => { view.msg = msg; view.bad = bad; ctx.render(); };
    let b; try { b = JSON.parse(text); } catch (e) { /* handled below */ }
    const reports = Array.isArray(b?.reports) ? b.reports : [], tests = b?.app === "farm-soil-tests" && Array.isArray(b.tests) ? b.tests.map(cleanSoil).filter(Boolean) : [];
    if (!tests.length) return say("That file has no soil test results in it. To keep a PDF, use Add document under Lab reports.");
    if (reports.length && !ctx.signedIn()) return say("Sign in to sync on the Home page first, so the lab reports can be saved with the results.");
    const names = [...new Map(tests.map(t => [t.field.toLowerCase(), t.field])).values()], mine = D().fields.filter(f => !f.gone).sort((a, b) => a.name.localeCompare(b.name)), skipped = b.tests.length - tests.length;
    ctx.form({
      title: "Load these soil tests?", submit: "Load",
      intro: `${tests.length} soil test${tests.length === 1 ? "" : "s"}${reports.length ? ` and ${reports.length} lab report${reports.length === 1 ? "" : "s"}` : ""}. Check that each name on the report goes to the right field. A test already here for the same field, date and zone is replaced.${skipped ? ` ${skipped} without a field, date or result will be skipped.` : ""}`,
      fields: names.map((n, i) => ({ k: "f" + i, label: esc(n), type: "select", value: (FieldNames.byName(mine, n) || mine.find(f => D().soil.some(t => t.fieldId === f.id && t.as?.toLowerCase() === n.toLowerCase())))?.id || "", options: [["", `Add as a new field`], ...mine.map(f => [f.id, f.name])], hint: esc(tests.find(t => t.field === n)?.note) })),
      onSave: v => { setTimeout(() => put(tests, reports, Object.fromEntries(names.map((n, i) => [n.toLowerCase(), v["f" + i]])))); },
    });
  }
  async function put(tests, reports, to) {
    const ids = {}; let failed = "";
    for (const r of reports) {
      view.msg = `Saving ${r.name}…`; view.bad = false; if (ctx.showing()) ctx.render();
      try {
        const bytes = Uint8Array.from(atob(r.data), c => c.charCodeAt(0)), had = (ctx.docs.list || []).find(d => d.name === r.name && d.size === bytes.length);
        ids[r.name] = had ? had.id : (await ctx.sendDoc("soil", r.name, bytes)).id;
      } catch (e) { failed = `${r.name} wasn't saved: ${e.message}`; }
    }
    for (const { field, report, ...t } of tests) {
      const f = byId(D().fields, to[field.toLowerCase()]) || ctx.fieldNamed(field, null, +t.date.slice(0, 4)), list = D().soil, i = list.findIndex(x => x.fieldId === f.id && x.date === t.date && (x.zone || "") === (t.zone || ""));
      const file = ids[report] || list[i]?.file, entry = { id: list[i]?.id || uid(), fieldId: f.id, ...t, ...(field !== f.name ? { as: field } : {}), ...(file ? { file } : {}) };
      if (i < 0) list.push(entry); else list[i] = entry;
    }
    ctx.save();
    view.msg = `${tests.length} soil test${tests.length === 1 ? "" : "s"} loaded.${failed ? " " + failed + " Load the file again to retry." : ""}`; view.bad = !!failed;
    await ctx.loadDocs("soil"); if (ctx.showing()) ctx.render();
  }
  function soilForm(t) {
    const fields = D().fields.filter(f => !f.gone).map(f => f.name).sort((a, b) => a.localeCompare(b));
    ctx.form({
      title: t ? "Soil test" : "Add a soil test", intro: "Fill in what's on the report and leave the rest blank.",
      fields: [
        { k: "name", label: "Field", required: true, list: fields, value: t ? nameOf(t) : byId(D().fields, view.field)?.name || "" },
        { k: "date", label: "Date sampled", type: "date", required: true, value: t?.date || "" },
        { k: "zone", label: "Zone (optional)", value: t?.zone }, { k: "lab", label: "Lab (optional)", value: t?.lab },
        ...NUMBERS.map(([k, n, u]) => ({ k, label: n + (u ? ` (${u})` : ""), type: "number", value: t?.[k] })),
        { k: "note", label: "Note (optional)", full: true, value: t?.note },
      ],
      onSave: v => {
        if (!v.name || !v.date) return "Enter the field and the date sampled.";
        if (!NUMBERS.some(([k]) => v[k] != null)) return "Enter at least one result.";
        if (v.ph > 14 || v.ph2 > 14) return "Check the pH. It can't be over 14.";
        const f = FieldNames.byName(D().fields.filter(f => !f.gone), v.name) || ctx.fieldNamed(v.name, null, +v.date.slice(0, 4));
        const { name, ...rest } = v, entry = Object.fromEntries(Object.entries(rest).filter(([, x]) => x != null && x !== ""));
        const saved = t && byId(D().soil, t.id);
        if (saved) D().soil[D().soil.indexOf(saved)] = { id: t.id, fieldId: f.id, ...entry, ...(saved.file ? { file: saved.file } : {}), ...(saved.page ? { page: saved.page } : {}), ...(saved.as ? { as: saved.as } : {}) }; else D().soil.push({ id: uid(), fieldId: f.id, ...entry });
        if (view.field) view.field = f.id;
      },
      onDelete: t && (() => { ctx.data().soil = D().soil.filter(x => x.id !== t.id); }),
    });
  }

  // ---------- yearly rain and heat, added up by the server from daily records ----------
  let wx = { key: "", years: null, error: "", busy: false };
  async function load(force) {
    const l = D().loc; if (!l || wx.busy) return;
    const key = l.lat + "," + l.lon;
    if (!force && wx.key === key && (wx.years || wx.error)) return;
    wx = { key, years: null, error: "", busy: true };
    try { wx.years = await ctx.getJSON(`api/climate?lat=${l.lat}&lon=${l.lon}`); } catch (e) { wx.error = e.message; }
    wx.busy = false;
    if (ctx.showing() && ["rain", "gdu"].includes(view.tab)) ctx.render();
  }
  function climate(show) {
    if (!D().loc) return head() + `<div class="card">${empty("Where's the farm?", "Set a location to look up its past rainfall and growing degree units.", `<button class="pri" data-act="loc">Set location</button>`)}</div>`;
    setTimeout(load);
    const same = wx.key === D().loc.lat + "," + D().loc.lon;
    if (!same || !wx.years) return head() + `<div class="card"><p class="sub">${esc(same && wx.error || "Adding up 30 years of daily records. This can take up to half a minute…")}</p>${same && wx.error ? `<div class="btns"><button data-hist="retry">Try again</button></div>` : ""}</div>`;
    return head() + show([...wx.years].sort((a, b) => b.year - a.year));
  }
  // Averages leave out this year, since it isn't over.
  function stats(years, value) {
    const past = years.filter(y => y.year < thisYear && value(y) != null);
    return { ten: mean(past.slice(0, 10).map(value)), all: mean(past.map(value)), n: past.length };
  }
  const against = (v, avg, d) => v == null || !avg ? "–" : `<span class="${v >= avg ? "good" : "soon"}">${v >= avg ? "+" : "−"}${num(Math.abs(v - avg), d)}</span>`;
  const chart = (years, value, d, unit, name) => columns(years.slice(0, 10).reverse().map(y => ({ value: value(y), label: y.year, top: value(y) == null ? "" : num(value(y), d), tip: `${y.year}${y.year === thisYear ? " so far" : ""}: ${value(y) == null ? "no data" : num(value(y), d) + unit}` })), name);
  const source = "Estimated for your location from nearby stations (PRISM), so your own gauge may differ.";
  const place = () => `<p class="note" style="margin:10px 0 0">${esc(D().loc.name)}. `;
  const rain = () => climate(years => {
    const full = y => y.rain, S = stats(years, full), now = years.find(y => y.year === thisYear), G = stats(years, y => y.season);
    return `<div class="kpis">${now ? kpi(`${thisYear} so far`, now.rain == null ? "–" : num(now.rain, 1) + " in") : ""}${kpi("10-year average", num(S.ten, 1) + " in")}${kpi(`${S.n}-year average`, num(S.all, 1) + " in")}${kpi("Average April to September", num(G.all, 1) + " in")}</div>
      <div class="card"><h2>Total precipitation by year (inches)</h2>${chart(years, full, 1, " in", "Total precipitation by year")}</div>
      <div class="card"><div class="tbl"><table><thead><tr><th>Year</th><th>Apr to Sep</th><th>Full year</th><th>vs. average</th></tr></thead><tbody>${years.map(y => `<tr><td>${y.year}${y.year === thisYear ? ` <span class="note">so far</span>` : ""}</td><td>${y.season == null ? "–" : num(y.season, 1)}</td><td><b>${y.rain == null ? "–" : num(y.rain, 1)}</b></td><td>${y.year === thisYear ? "" : against(y.rain, S.all, 1)}</td></tr>`).join("")}</tbody></table></div>
      ${place()}Inches of rain plus melted snow. ${source}</p></div>`;
  });
  // The day the GDU tab compares: today during the season, and mid July the rest of the year, until another is picked.
  const seasonDay = () => { const t = ctx.today().slice(5); return view.day || (t >= "05-01" && t <= "10-31" ? t : "07-15"); };
  // GDUs built up by the end of a day (MM-DD). After the freeze it stays at the total; null when this year hasn't got there yet.
  function gduBy(y, md) {
    if (y.gdu == null) return null;
    const i = Math.round((Date.parse(`${y.year}-${md}`) - Date.parse(`${y.year}-05-01`)) / 864e5), over = i >= y.gduDays.length;
    if (over && y.year === thisYear && !y.freeze) return `${y.year}-${md}` === ctx.today() ? y.gdu : null; // records run through yesterday
    return over ? y.gdu : y.gduDays[i];
  }
  const gdu = () => climate(years => {
    const total = y => y.gdu, md = seasonDay(), by = y => gduBy(y, md), day = monthDay(`${thisYear}-${md}`), S = stats(years, total), B = stats(years, by), now = years.find(y => y.year === thisYear), months = ["May", "Jun", "Jul", "Aug", "Sep"];
    const show = v => v == null ? "–" : num(v), gap = now && by(now) != null && B.all ? by(now) - B.all : null;
    const bars = columns(years.slice(0, 10).reverse().map(y => ({ value: total(y), label: y.year, top: total(y) == null ? "" : num(total(y)), mark: by(y), tip: `${y.year}: ${by(y) == null ? "" : `${num(by(y))} by ${day}, `}${show(total(y))}${y.year === thisYear && !y.freeze ? " so far" : " for the season"}` })), `Growing degree units by ${day} and for the season, by year`);
    return `<div class="kpis">${now ? kpi(`${thisYear} by ${day}`, show(by(now)) + (gap == null ? "" : ` <span class="note">${num(Math.abs(gap))} ${gap >= 0 ? "ahead" : "behind"}</span>`)) : ""}${kpi(`${B.n}-year average by ${day}`, show(B.all))}${now ? kpi(now.freeze ? `${thisYear} season` : `${thisYear} so far`, show(now.gdu)) : ""}${kpi(`${S.n}-year average season`, show(S.all))}</div>
      <div class="card"><div class="phead" style="margin:0"><h2 style="margin:0">Corn growing degree units by year</h2><div class="btns"><label for="gduDay">Compare on</label><input type="date" id="gduDay" value="${thisYear}-${md}" min="${thisYear}-05-01" max="${thisYear}-10-31"></div></div>
      ${bars}<p class="note" style="margin:10px 0 0">The line on each bar is where that year was on ${day}. The full bar is the season.</p></div>
      <div class="card"><div class="tbl"><table><thead><tr><th>Year</th><th>By ${day}</th><th>vs. avg</th>${months.map(m => `<th class="desk">${m}</th>`).join("")}<th>Season</th><th class="desk">vs. average</th><th>28° freeze</th></tr></thead><tbody>${years.map(y => `<tr><td>${y.year}</td><td><b>${show(by(y))}</b></td><td>${against(by(y), B.all, 0)}</td>${months.map((m, i) => `<td class="desk">${y.gdu == null ? "–" : num(y.gduMonths[i])}</td>`).join("")}<td><b>${show(y.gdu)}</b></td><td class="desk">${y.year === thisYear && !y.freeze ? "" : against(y.gdu, S.all, 0)}</td><td>${y.freeze ? monthDay(y.freeze) : "–"}</td></tr>`).join("")}</tbody></table></div>
      ${place()}Counted from May 1 to the first 28° freeze in fall, with the 86/50 corn method. Any October heat is in the season total. ${source}</p></div>`;
  });

  page.addEventListener("click", e => {
    const el = e.target.closest("button[data-hist],button[data-soil]"); if (!el) return;
    if (el.dataset.hist === "retry") { load(true); ctx.render(); }
    else if (el.dataset.hist) { view.tab = el.dataset.hist; ctx.render(); page.querySelector(".histnav [aria-current]")?.focus({ preventScroll: true }); }
    else if (el.dataset.soil === "load") { view.msg = ""; ctx.pick(".json,application/json", loadResults); }
    else soilForm(el.dataset.soil === "edit" ? byId(D().soil, el.dataset.id) : null);
  });
  page.addEventListener("change", e => {
    if (e.target.id === "gduDay") {
      const md = e.target.value.slice(5); if (md && (md < "05-01" || md > "10-31")) return;
      view.day = md; ctx.render(); page.querySelector("#gduDay")?.focus({ preventScroll: true });
    } if (e.target.dataset.soil === "field") { view.field = e.target.value; ctx.render(); }
    if (e.target.id === "soilK") { D().soilK = e.target.value; ctx.save(); ctx.render(); page.querySelector("#soilK")?.focus({ preventScroll: true }); } });
  return () => view.tab === "yields" ? ctx.yields(nav()) : { soil, rain, gdu }[view.tab]();
}
// Key, name and unit, then the depth of the number shown and any other depths kept under it, as on an AGVISE report.
HistoryTabs.MEASURES = [
  ["n", "Nitrate-N", "lb/ac", "0-24 in", [["n1", "0-6 in"], ["n2", "6-24 in"]]], ["p", "Phosphorus", "ppm"], ["k", "Potassium", "ppm"],
  ["s", "Sulfur", "lb/ac", "0-6 in", [["s2", "6-24 in"]]], ["cl", "Chloride", "lb/ac"], ["ph", "pH", "", "0-6 in", [["ph2", "6-24 in"]]], ["om", "Organic matter", "%"],
  ["salts", "Soluble salts", "mmho/cm", "0-6 in", [["salts2", "6-24 in"]]], ["zn", "Zinc", "ppm"], ["cu", "Copper", "ppm"], ["b", "Boron", "ppm"], ["fe", "Iron", "ppm"], ["mn", "Manganese", "ppm"],
  ["mg", "Magnesium", "ppm"], ["ca", "Calcium", "ppm"], ["na", "Sodium", "ppm"], ["cce", "Carbonate", "%"], ["cec", "CEC", "meq"],
];
// Every number a test can hold: key, label with depth, unit.
HistoryTabs.NUMBERS = HistoryTabs.MEASURES.flatMap(([k, n, u, d, more = []]) => [[k, d ? `${n} ${d}` : n, u], ...more.map(([k2, d2]) => [k2, `${n} ${d2}`, u])]);

// Soil test calibration levels used in North Dakota (NDSU SF882, table 1): the top of each category but the last.
// NDSU prints medium potassium at a low ratio as 81-129, but high starts at 121, so medium is taken to end at 120.
HistoryTabs.LEVELS = ["Very low", "Low", "Medium", "High", "Very high"];
HistoryTabs.LIMITS = { p: [3, 7, 11, 15], k: { low: [40, 80, 120, 150], high: [80, 120, 150, 200] }, zn: [.25, .5, .75, 1], cu: [.1, .2, .3], cl: [20, 30, 40] };
// Which level a result is in, or -1 when it has none. kScale is the ground's smectite-to-illite ratio, "low" (under 3.5, as NDSU maps most of the state) or "high".
function soilLevel(k, v, kScale) {
  const l = HistoryTabs.LIMITS[k], tops = k === "k" ? l[kScale === "high" ? "high" : "low"] : l;
  return !tops || v == null ? -1 : tops.filter(x => v > x).length;
}

// One point per year sampled: the average of the fields tested, each counted once however many zones it has.
function soilTrend(tests, k) {
  const mean = l => l.reduce((a, b) => a + b, 0) / l.length, years = new Map();
  for (const t of tests) if (t[k] != null) { const y = +t.date.slice(0, 4), f = years.get(y) || years.set(y, new Map()).get(y); f.set(t.fieldId, [...(f.get(t.fieldId) || []), t[k]]); }
  return [...years].sort((a, b) => a[0] - b[0]).map(([year, f]) => ({ year, value: mean([...f.values()].map(mean)), fields: f.size }));
}
// A test from a results file with only the parts the app knows, or null without a field, a real date and a result.
function cleanSoil(t) {
  const text = v => String(v ?? "").trim().slice(0, 400), out = { field: text(t?.field), date: text(t?.date) };
  for (const [k] of HistoryTabs.NUMBERS) if (typeof t?.[k] === "number" && isFinite(t[k]) && t[k] >= 0) out[k] = t[k];
  if (!out.field || !/^\d{4}-\d\d-\d\d$/.test(out.date) || isNaN(Date.parse(out.date)) || Object.keys(out).length < 3) return null;
  for (const k of ["zone", "lab", "note", "report"]) if (text(t[k])) out[k] = text(t[k]);
  if (Number.isInteger(t.page) && t.page > 0) out.page = t.page;
  return out;
}
if (typeof module !== "undefined") module.exports = { soilTrend, cleanSoil, soilLevel };
