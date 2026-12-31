// Farm dashboard: Home, Work progress, Irrigation, Bins, Insurance, Weather and History tabs.
// Everything entered here is kept in this browser (localStorage "farm-dash") and, once signed in, synced
// between devices by sync.js; field, planting and harvest
// records can also be pulled from John Deere through server.js. The profit map lives in index.html.
"use strict";
(() => {
const $ = id => document.getElementById(id);
const page = $("farmPage"), dlg = $("dlg");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 0) => (+v || 0).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d });
const usd = (v, d = 0) => (v < 0 ? "−$" : "$") + num(Math.abs(v), d);
const sum = (list, f) => list.reduce((a, x) => a + (+f(x) || 0), 0);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => iso(new Date());
const localDay = s => { const d = new Date(s); return isNaN(d) ? "" : iso(d); };
const shortDate = s => s ? new Date(s + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
const THIS_YEAR = new Date().getFullYear();

// ---------- saved data ----------
const KEY = "farm-dash";
const blank = () => ({
  v: 1, org: "", loc: null, synced: "", fields: [], recs: [], bins: [], pols: [], water: [], ops: [], gear: [], svc: [], plans: [], soil: [], blends: [], ferts: [],
  pivots: [{ id: "sidehill", name: "Sidehill Pivot", acres: null, crop: "" }, { id: "creek", name: "Creek Pivot", acres: null, crop: "" }],
  // Usual dates for spring-planted corn and soybeans; editable, since they vary by county and crop.
  dates: [
    { id: "scd", name: "Sign-up or change deadline (sales closing)", md: "03-15" },
    { id: "prd", name: "Production report due", md: "04-29" },
    { id: "ard", name: "Acreage report due", md: "07-15" },
    { id: "eoi", name: "End of coverage for grain", md: "12-10" },
  ],
});
// Grain movements need ids so that two devices' entries can be told apart.
const withIds = d => { for (const b of d.bins) for (const m of b.moves) m.id ||= `m${m.at}_${m.bu}`; return d; };
let D = blank(), saveFailed = false;
function load() { try { D = withIds(Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || "{}"))); } catch (e) { /* unreadable data: keep what's in memory */ } }
load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(D)); saveFailed = false; } catch (e) { saveFailed = true; }
  sync.changed();
}
const view = { year: THIS_YEAR, crop: "", syncing: "", syncMsg: "", yard: "home", bin: "", sort: "status", gear: "", kind: "Vehicles" };
try { view.sort = localStorage.getItem("farm-sort") || "status"; } catch (e) { /* starts on the usual order */ }

// ---------- records: one per field, crop and year ----------
const cropLabel = c => {
  const t = String(c || "").trim();
  if (/corn|maize/i.test(t)) return /sweet|pop|silage/i.test(t) ? tidy(t) : "Corn";
  if (/soy/i.test(t)) return "Soybeans";
  return tidy(t);
};
const tidy = t => { const s = t.replace(/_/g, " ").toLowerCase().trim(); return s && s[0].toUpperCase() + s.slice(1); };
const fieldOf = r => D.fields.find(f => f.id === r.fieldId);
const fieldName = r => fieldOf(r)?.name || "Unknown field";
const recsFor = year => D.recs.filter(r => r.year === year);
const isPlanted = r => !!(r.plantDate || r.harvDate);
// Combines rarely log every last acre, so 90% or more of a field counts as the whole field.
const covered = (done, acres) => !done ? acres : acres && done < acres * 0.9 ? done : acres || done;
const plantedAc = r => isPlanted(r) ? (r.plantDate ? covered(r.plantAc, r.acres) : r.acres) : 0;
const harvAc = r => r.harvDate ? covered(r.harvAc, r.acres) : 0;
const yieldAc = r => r.harvAc || r.acres;
const yieldOf = r => r.bu > 0 && yieldAc(r) > 0 ? r.bu / yieldAc(r) : null;
function avgYield(recs) {
  const got = recs.filter(r => yieldOf(r) != null), ac = sum(got, yieldAc);
  return ac ? sum(got, r => r.bu) / ac : null;
}
const cropsIn = recs => [...new Set(recs.map(r => r.crop).filter(Boolean))].sort((a, b) => sum(recs.filter(r => r.crop === b), r => r.acres) - sum(recs.filter(r => r.crop === a), r => r.acres));
const yearsWith = f => [...new Set(D.recs.filter(f).map(r => r.year))].sort((a, b) => b - a);
const allCrops = () => [...new Set([...(window.fieldProfit?.crops() || []).filter(c => c.key !== "other").map(c => c.label), ...D.recs.map(r => r.crop), ...D.bins.map(b => b.crop), ...D.pols.map(p => p.crop)].filter(Boolean))];
// Finds a field by name or adds it. Naming a deleted field again brings it back for that year.
function fieldNamed(name, acres, year) {
  let f = FieldNames.byName(D.fields, name);
  if (!f) { f = { id: uid(), name: name.trim(), acres: acres || null }; D.fields.push(f); }
  if (year >= THIS_YEAR) f.hidden = false;
  if (f.gone) f.gone = false;
  if (dropped(f, year)) { f.skip = (f.skip || []).filter(y => y !== year); if (year >= f.skipFrom) f.skipFrom = null; }
  if (!f.acres && acres) f.acres = acres;
  return f;
}
const priceFor = crop => {
  const fp = window.fieldProfit; if (!fp || !crop) return null;
  const key = fp.cropKey(crop); return key === "other" ? null : fp.crops().find(c => c.key === key)?.price ?? null;
};

// Deleted fields: gone = everywhere, skipFrom = that year and later, skip = single years. John Deere fields keep this
// marker so the next update doesn't bring them back.
const dropped = (f, year) => !!f.gone || (f.skipFrom && year >= f.skipFrom) || !!f.skip?.includes(year);

// ---------- tillage and spraying: entries belong to a field and year, whether or not a crop is chosen ----------
const TOOLS = ["Salford RTS", "Salford Extreme", "Rolling", "Chisel plow", "Other"], PASSES = [1, 2, 3, 4];
const opsFor = (fieldId, year, kind) => D.ops.filter(o => o.fieldId === fieldId && o.year === year && o.kind === kind);
const opName = o => o.kind === "spray" ? "Pass " + o.what : o.what === "Other" && o.note ? o.note : o.what;
// The id is built from what the entry is, so the same entry made on two devices is one entry.
function setOps(fieldId, year, kind, list) {
  D.ops = D.ops.filter(o => !(o.fieldId === fieldId && o.year === year && o.kind === kind));
  for (const o of list) D.ops.push({ id: [fieldId, year, kind, o.what].join("_"), fieldId, year, kind, ...o });
}
const fieldAcres = (fieldId, year) => sum(recsFor(year).filter(r => r.fieldId === fieldId), r => r.acres) || byId(D.fields, fieldId)?.acres || 0;

// ---------- farmers: one per field, from John Deere until someone sets it here (farmerSet) ----------
const farmers = () => [...new Set(D.fields.filter(f => !f.gone).map(f => f.farmer).filter(Boolean))].sort((a, b) => a.localeCompare(b));
function setFarmer(f, name) {
  name = farmers().find(x => x.toLowerCase() === name.trim().toLowerCase()) || name.trim();
  if (name !== (f.farmer || "")) { f.farmer = name; f.farmerSet = true; }
}
const SORTS = [["status", "Sort: work left first"], ["farmer", "Sort: farmer"], ["name", "Sort: field name"], ["crop", "Sort: crop"]];

// ---------- small pieces ----------
const empty = (title, text, buttons = "") => `<div class="empty"><b>${title}</b>${text}${buttons ? `<div class="btns">${buttons}</div>` : ""}</div>`;
const kpi = (label, value, cls = "") => `<div class="kpi"><small>${label}</small><strong class="${cls}">${value}</strong></div>`;
const meter = (label, done, total) => {
  const p = total ? Math.min(100, done / total * 100) : 0;
  return `<div class="prog"><div><b>${esc(label)}</b><span>${num(done)} of ${num(total)} ac · ${Math.floor(p)}%</span></div><div class="meter"><i style="width:${p}%"></i></div></div>`;
};
// Columns from zero, one hue. items: [{ value, label, tip, top }]
// An item's mark draws a line across its bar at that value.
function columns(items, name) {
  const mx = Math.max(...items.map(i => i.value || 0), 0.01);
  return `<div class="cols-chart" role="img" aria-label="${esc(name)}">${items.map(i => `<div data-tip="${esc(i.tip)}">${i.top ? `<span>${esc(i.top)}</span>` : ""}<i style="height:${(i.value || 0) / mx * 86}%">${i.mark != null && i.value ? `<b class="mark${i.mark / mx < .2 ? " low" : ""}" style="bottom:${Math.min(1, i.mark / i.value) * 100}%"><em>${num(i.mark)}</em></b>` : ""}</i></div>`).join("")}</div>
    <div class="cols-lab" aria-hidden="true">${items.map(i => `<span>${esc(i.label)}</span>`).join("")}</div>`;
}
document.addEventListener("pointermove", e => {
  const t = e.target.closest?.("[data-tip]"), tip = $("ftip");
  if (!t) { tip.style.display = "none"; return; }
  tip.textContent = t.dataset.tip; tip.style.display = "block";
  tip.style.left = Math.max(6, Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 6)) + "px";
  tip.style.top = Math.max(6, e.clientY - tip.offsetHeight - 12) + "px";
});

// One dialog for every form. fields: [{ k, label, type, value, options, list, full, hint, required, min }]
// extra: { label, run } adds a second button that leads somewhere else. A field of type "html" is drawn as given, and
// onSave gets the form element to read it.
function form({ title, intro, fields, submit = "Save", onSave, onDelete, deleteLabel = "Delete", extra }) {
  const input = f => {
    const id = "f_" + f.k, common = `id="${id}" name="${f.k}"${f.required ? " required" : ""}`;
    if (f.type === "html") return f.html;
    if (f.type === "select") return `<select ${common}>${f.options.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(f.value ?? "") ? " selected" : ""}>${esc(l)}</option>`; }).join("")}</select>`;
    if (f.type === "check") return `<label><input type="checkbox" ${common}${f.value ? " checked" : ""}> ${f.label}</label>`;
    return `<input type="${f.type || "text"}" ${common} value="${esc(f.value ?? "")}"${f.type === "number" ? ` step="any" min="${f.min ?? 0}" inputmode="decimal"` : ""}${f.max ? ` max="${f.max}"` : ""}${f.list ? ` list="${id}_l"` : ""} autocomplete="off">${f.list ? `<datalist id="${id}_l">${f.list.map(v => `<option value="${esc(v)}">`).join("")}</datalist>` : ""}`;
  };
  dlg.innerHTML = `<h2 id="dlgTitle">${esc(title)}</h2>${intro ? `<p class="note" style="margin:0 0 6px">${intro}</p>` : ""}<form method="dialog">
    ${fields.map(f => `<div class="${f.full || f.type === "check" || f.type === "html" ? "full" : ""}">${f.type === "check" || f.type === "html" ? "" : `<label for="f_${f.k}">${f.label}</label>`}${input(f)}${f.hint ? `<div class="note">${f.hint}</div>` : ""}</div>`).join("")}
    <p class="err full" role="alert"></p>
    <div class="btns full">${onDelete ? `<button type="button" class="del">${deleteLabel}</button>` : ""}${extra ? `<button type="button" class="del" data-extra>${extra.label}</button>` : ""}<button type="button" data-cancel>Cancel</button><button class="pri">${submit}</button></div></form>`;
  const f = dlg.querySelector("form");
  f.onsubmit = e => {
    e.preventDefault();
    const v = {};
    for (const d of fields) {
      if (d.type === "html") continue;
      const el = f.elements[d.k];
      v[d.k] = d.type === "check" ? el.checked : d.type === "number" ? (el.value === "" ? null : +el.value) : el.value.trim();
    }
    const err = onSave(v, f);
    if (err) { f.querySelector(".err").textContent = err; return; }
    save(); dlg.close(); render();
  };
  f.querySelector("[data-cancel]").onclick = () => dlg.close();
  if (extra) f.querySelector("[data-extra]").onclick = () => { dlg.close(); extra.run(); };
  const del = f.querySelector(".del:not([data-extra])");
  if (del) del.onclick = () => {
    if (!del.dataset.sure) { del.dataset.sure = 1; del.textContent = "Tap again to delete"; return; }
    onDelete(); save(); dlg.close(); render();
  };
  dlg.showModal();
}

// ---------- syncing between devices (the merging itself is in sync.js) ----------
const sync = FarmSync({
  get: () => ({ farm: JSON.parse(JSON.stringify(D)), inputs: window.fieldProfit?.get() ?? null }),
  set: data => {
    D = withIds(Object.assign(blank(), data.farm));
    try { localStorage.setItem(KEY, JSON.stringify(D)); saveFailed = false; } catch (e) { saveFailed = true; }
    if (data.inputs && !sync.same(data.inputs, window.fieldProfit?.get())) window.fieldProfit?.set(data.inputs);
    render();
  },
  // Records being edited or filled in from John Deere mustn't be swapped out underneath.
  busy: () => dlg.open || !!view.syncing || fert.busy(),
  onStatus: () => {
    if (tab() === "home" && !dlg.open) render();
    if (!sync.state.signedIn) for (const k in docs) docs[k].list = null;
    if (docsTab()) { if (sync.state.signedIn && !docs[docsTab()].list) loadDocs(docsTab()); else showDocs(); }
  },
});
function syncCard() {
  const backup = `<div class="btns"><button data-act="backup">Save backup</button><button data-act="restore">Restore backup</button></div>`, s = sync.state;
  if (!s.ready) return `<h2>Back up or move your data</h2><p class="note" style="margin:0">What you enter is saved only in this browser. To see it on another phone or computer, save a backup file here and restore it there. Restoring replaces what's on that device.</p>${backup}`;
  if (!s.signedIn) return `<h2>Use it on every device</h2><p class="note" style="margin:0">Sign in with your farm passcode to keep your phone and computer matched. Start with the device that has your numbers on it. Until then, what you enter stays in this browser.</p><div class="btns"><button class="pri" data-act="signin">Sign in to sync</button></div>${backup}`;
  const when = s.at ? new Date(s.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
  return `<h2>Synced across your devices</h2><p class="note" style="margin:0">${s.error ? `<span class="bad">${esc(s.error)}</span> Your changes are safe on this device and will sync when it can reach the server.` : when ? `Up to date as of ${when}. Changes from other devices show up within a minute.` : "Syncing…"}</p><div class="btns"><button data-act="syncnow">Sync now</button><button data-act="signout">Sign out</button></div>${backup}`;
}
function signInForm() {
  form({
    title: "Sign in to sync", fields: [{ k: "passcode", label: "Farm passcode", type: "password", required: true, full: true }], submit: "Sign in",
    onSave: v => {
      sync.signIn(v.passcode).then(async other => {
        dlg.close();
        const mine = window.fieldProfit?.get();
        // Entries from both devices are combined, but there can be only one set of Inputs.
        if (other?.inputs && mine && !sync.same(other.inputs, mine)) return inputsChoice();
        sync.start(); render();
      }, e => { const box = dlg.querySelector(".err"); if (box) box.textContent = e.message; });
      return "Checking…";
    },
  });
}
function inputsChoice() {
  let chosen = false;
  form({
    title: "Which Inputs do you want to keep?", intro: "The prices and costs on this device are different from the ones already synced. Everything else is combined.", submit: "Continue",
    fields: [{ k: "keep", label: "Inputs page numbers", type: "select", full: true, options: [["synced", "Use the synced ones"], ["mine", "Use this device's for every device"]], value: "synced" }],
    onSave: v => { chosen = true; setTimeout(() => sync.start(v.keep === "mine")); },
  });
  // Backing out of the choice means not joining. The sign-in form's own close event can still be on its way, so skip it.
  dlg.addEventListener("close", function closed() {
    if (dlg.open) return;
    dlg.removeEventListener("close", closed);
    if (!chosen) sync.signOut().catch(() => {});
  });
}
function signOutForm() {
  form({
    title: "Sign out of syncing?", intro: "Your farm's data stays on the server and on your other devices.", submit: "Sign out",
    fields: [{ k: "erase", label: "Also erase the farm's data from this device", type: "check" }],
    onSave: v => {
      sync.signOut().then(() => {
        if (v.erase) { for (const k of [KEY, "fpm-settings"]) localStorage.removeItem(k); location.reload(); } else { dlg.close(); render(); }
      }, e => { const box = dlg.querySelector(".err"); if (box) box.textContent = "Couldn't sign out: " + e.message; });
      return "Signing out…";
    },
  });
}

// ---------- John Deere ----------
let deere = null; // { configured, connected, orgs }
const getJSON = async url => {
  const r = await fetch(url);
  if (!r.ok) throw Object.assign(new Error((await r.text()) || r.statusText), { status: r.status });
  return r.json();
};
async function deereInit() {
  try { deere = await getJSON("api/deere/status"); } catch (e) { deere = { configured: false }; }
  if (deere.connected) {
    try {
      deere.orgs = await getJSON("api/deere/orgs");
      if (!deere.orgs.some(o => o.id === D.org)) D.org = deere.orgs[0]?.id || "";
    } catch (e) { deere.error = e.message; if (e.status === 401) deere.connected = false; }
  }
  if (!dlg.open) render();
}
function deereBox(all) {
  if (!deere?.configured) return "";
  const body = !deere.connected
    ? `<span>Sign in to fill in planting and harvest from Operations Center.</span><a href="/auth/login"><button class="pri">Connect John Deere</button></a>`
    : view.syncing ? `<span data-syncing>${esc(view.syncing)}</span>`
    : `<span>${deere.error ? esc(deere.error) : D.synced ? "John Deere last updated " + esc(new Date(D.synced).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })) : "John Deere is connected."}</span>
       <span class="btns">${deere.orgs?.length > 1 ? `<select data-act="org" aria-label="Organization">${deere.orgs.map(o => `<option value="${esc(o.id)}"${o.id === D.org ? " selected" : ""}>${esc(o.name)}</option>`).join("")}</select>` : ""}
       ${deere.orgs?.length ? (all ? `<button class="pri" data-act="sync" data-all="1">Get all past seasons from John Deere</button>` : `<button class="pri" data-act="sync">Update ${view.year} from John Deere</button>`) : ""}</span>`;
  return `<div class="card phead">${body}</div>${view.syncMsg ? `<div class="msg" style="margin:0 0 14px">${esc(view.syncMsg)}</div>` : ""}`;
}
async function deereSync(all) {
  if (view.syncing) return;
  const season = all ? "" : view.year;
  let done = 0, failed = 0, kept = 0, firstError = "";
  view.syncMsg = ""; view.syncing = "Reading your fields from John Deere…"; render();
  try {
    const fields = await getJSON("api/deere/farm-fields?org=" + encodeURIComponent(D.org));
    const listed = new Map(fields.map(jf => [jf.id, jf]));
    const jobs = [...new Set(fields.map(jf => {
      let f = FieldNames.byJd(D.fields, jf.id);
      if (!f) { // adopt a field typed in by hand under the same name
        f = FieldNames.byName(D.fields.filter(x => !x.jd), jf.name);
        if (f) f.jd = jf.id; else { f = { id: uid(), jd: jf.id, name: jf.name }; D.fields.push(f); }
      }
      if (!f.nameSet && f.jd === jf.id) f.name = jf.name; else FieldNames.known(f, [jf.name]); // a name given here stays
      if (f.jds) { // several John Deere fields: only a complete set of acres replaces what's here
        const parts = [listed.get(f.jd), ...f.jds.filter(j => j.add).map(j => listed.get(j.id))];
        if (parts.every(p => p?.acres)) f.acres = +sum(parts, p => p.acres).toFixed(1);
      } else if (jf.acres) f.acres = +jf.acres.toFixed(1);
      if (jf.farmer && !f.farmerSet) f.farmer = jf.farmer; // Operations Center calls the farmer a client
      return f;
    }))].filter(f => !f.gone);
    const queue = [...jobs];
    const worker = async () => {
      for (let f; !firstError.startsWith("Not signed in") && (f = queue.shift());) {
        try {
          const lists = [];
          for (const j of [{ id: f.jd }, ...(f.jds || [])]) {
            const ops = await getJSON(`api/deere/summary?org=${encodeURIComponent(D.org)}&field=${encodeURIComponent(j.id)}${season ? "&season=" + season : ""}`);
            lists.push({ add: !!j.add, ops: ops.map(o => ({ ...o, crop: cropLabel(o.crop), from: j.add ? j.id : f.jd })) });
          }
          // With separate pieces, a past year counts only the pieces that were worked.
          const main = listed.get(f.jd)?.acres, ground = f.jds?.some(j => j.add) && main && (used => sum([...used], id => listed.get(id)?.acres));
          kept += mergeOps(f, lists.length > 1 ? FieldNames.poolOps(lists, main || (f.jds.some(j => j.add) ? 0 : f.acres)) : lists[0].ops, ground);
        } catch (e) { failed++; firstError ||= e.message; }
        done++; view.syncing = `Reading John Deere: ${done} of ${jobs.length} fields…`;
        const el = page.querySelector("[data-syncing]"); if (el) el.textContent = view.syncing; else if (done % 5 === 0 && !dlg.open) render();
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    if (firstError.startsWith("Not signed in")) { deere.connected = false; view.syncMsg = "Your John Deere sign-in ran out. Connect again, then update."; }
    else {
      if (failed < jobs.length) D.synced = new Date().toISOString();
      view.syncMsg = failed ? `${jobs.length - failed} of ${jobs.length} fields updated. ${failed} couldn't be read: ${firstError}`
        : `${jobs.length} fields updated.${kept ? ` ${kept} ${kept === 1 ? "entry" : "entries"} had numbers you entered by hand, which were kept.` : ""}`;
    }
  } catch (e) {
    if (e.status === 401) deere.connected = false;
    view.syncMsg = e.status === 401 ? "Your John Deere sign-in ran out. Connect again, then update." : "John Deere couldn't be read: " + e.message;
  }
  view.syncing = ""; save(); if (!dlg.open) render();
}
// Turns a field's Deere operations into records. Anything entered by hand (listed in r.edits) is never overwritten;
// returns how many records had such entries.
function mergeOps(f, ops, ground) {
  const groups = new Map();
  for (const o of ops) {
    const crop = cropLabel(o.crop); if (!crop || !o.season) continue;
    const k = o.season + "|" + crop, g = groups.get(k) || { year: o.season, crop, s: [], h: [] };
    g[o.type === "harvest" ? "h" : "s"].push(o); groups.set(k, g);
  }
  let kept = 0;
  for (const g of groups.values()) {
    if (dropped(f, g.year)) continue;
    const single = [...groups.values()].filter(x => x.year === g.year).length === 1;
    let r = D.recs.find(r => r.fieldId === f.id && r.year === g.year && r.crop === g.crop);
    if (!r) { r = { id: uid(), fieldId: f.id, year: g.year, crop: g.crop }; D.recs.push(r); }
    const first = l => l.map(o => localDay(o.start)).filter(Boolean).sort()[0] || "", last = l => l.map(o => localDay(o.end)).filter(Boolean).sort().pop() || "";
    const ac = l => +sum(l, o => o.acres).toFixed(1) || null;
    const n = { plantDate: first(g.s), plantAc: ac(g.s), harvDate: last(g.h), harvAc: ac(g.h), bu: Math.round(sum(g.h, o => o.bu)) || null };
    const worked = Math.max(n.plantAc || 0, n.harvAc || 0);
    // Replanting can log more acres than the field has, so the boundary wins when there is one.
    const most = (ground && (!single || g.year < THIS_YEAR) && +ground(new Set([...g.s, ...g.h].map(o => o.from))).toFixed(1)) || f.acres;
    n.acres = most ? (single ? most : Math.min(worked || most, most)) : worked || null;
    if (r.edits?.length) kept++;
    for (const k in n) if (!r.edits?.includes(k)) r[k] = n[k];
    r.src = "jd";
  }
  return kept;
}

// ---------- weather ----------
let wx = { key: "", at: 0, fc: null, rain: null, fcErr: "", rainErr: "", busy: false };
const rainStart = () => `${THIS_YEAR}-${new Date().getMonth() < 3 ? "01" : "04"}-01`;
async function loadWeather(force) {
  if (!D.loc || wx.busy) return;
  const key = D.loc.lat + "," + D.loc.lon;
  if (!force && wx.key === key && Date.now() - wx.at < 20 * 60000) return;
  if (wx.key !== key) wx = { key, fc: null, rain: null, fcErr: "", rainErr: "" };
  wx.busy = true;
  const q = `lat=${D.loc.lat}&lon=${D.loc.lon}`;
  const [fc, rain] = await Promise.allSettled([getJSON("api/weather?" + q), getJSON(`api/rain?${q}&start=${rainStart()}`)]);
  wx.fc = fc.value || wx.fc; wx.fcErr = fc.status === "rejected" ? fc.reason.message : "";
  wx.rain = rain.value || wx.rain; wx.rainErr = rain.status === "rejected" ? rain.reason.message : "";
  wx.at = Date.now(); wx.busy = false;
  if (["home", "weather", "irrigation"].includes(tab()) && !dlg.open) render();
  if (D.loc && D.loc.lat + "," + D.loc.lon !== key) loadWeather(); // location changed while loading
}
const alertsHtml = () => (wx.fc?.alerts || []).map(a => `<div class="alert"><b>${esc(a.event)}</b> ${a.expires ? "until " + esc(new Date(a.expires).toLocaleString(undefined, { weekday: "short", hour: "numeric" })) : ""}<br><span class="note">${esc(a.headline)}</span></div>`).join("");
// Right now: this hour's forecast, or today's if that didn't come through.
const wxNow = () => wx.fc?.now || wx.fc?.periods?.[0];
// Classes and settings for the sky behind the forecast. Nothing until there's a forecast to show.
function skyBox() {
  const n = wxNow(); if (!n) return { cls: "", attr: "" };
  const s = Sky.scene(n.short, n.rain), night = Sky.dark(D.loc.lat, D.loc.lon);
  return { cls: ` sky sky-${s.kind}${night ? " night" : ""}`, attr: ` data-sky="${s.kind}" data-night="${night ? 1 : ""}" data-amount="${s.amount}" data-wind="${Math.max(0, ...(String(n.wind).match(/\d+/g) || []).map(Number))}"` };
}
const nowHtml = () => {
  const n = wxNow(), p = wx.fc.periods, hi = p[0]?.day && p[0], lo = p.find(d => !d.day);
  return `<p class="wxnow"><span class="big">${n.temp}° <span class="sub">${esc(n.short)}${wx.fc.now ? [hi && `, high ${hi.temp}°`, lo && `, low ${lo.temp}°`].filter(Boolean).join("") : ""}</span></span></p>`;
};
// Short enough to sit beside the icon: Today or Tonight, then the weekday, even on holidays.
const dayName = (d, i) => !i ? (d.day ? "Today" : "Tonight") : !d.start ? d.name : new Date(d.start.slice(0, 10) + "T12:00").toLocaleDateString(undefined, { weekday: "short" });
// Pairs each day's forecast with the following night's low.
function dayCards() {
  const p = wx.fc?.periods || [], out = [];
  p.forEach((d, i) => {
    if (d.day) out.push({ d, lo: p[i + 1]?.temp });
    else if (i === 0) out.push({ d, lo: null });
  });
  return out.slice(0, 7).map(({ d, lo }, i) => `<div class="day sky-${Sky.read(d.short).kind}${d.day ? "" : " night"}" title="${esc(d.name)}: ${esc(d.detail)}"><b>${esc(dayName(d, i))}</b>${Sky.icon(d.short, !d.day)}<strong>${d.temp}°</strong>${lo != null ? ` <span class="sub">/ ${lo}°</span>` : ""}<div>${esc(d.short)}</div><div class="sub">${d.rain != null ? d.rain + "% precip<br>" : ""}${esc(d.dir)} ${esc(d.wind)}</div></div>`).join("");
}
// Corn growing degree units, 86/50 method.
const gdu = d => d.hi == null || d.lo == null ? 0 : Math.max(0, (Math.min(86, Math.max(50, d.hi)) + Math.min(86, Math.max(50, d.lo))) / 2 - 50);
// Total rain as text, or a dash when the records have no readings for the period.
const rainIn = days => { const got = wx.rain.slice(-days).filter(d => d.rain != null); return got.length ? num(sum(got, d => d.rain), 2) + " in" : "–"; };

function locationForm() {
  form({
    title: "Farm location", intro: "Used only to look up weather. Enter a ZIP code, or latitude and longitude for a spot closer to your fields.", submit: "Use this location",
    fields: [{ k: "zip", label: "ZIP code", value: "", full: true }, { k: "lat", label: "Latitude", type: "number", min: -90, value: D.loc?.lat }, { k: "lon", label: "Longitude", type: "number", min: -180, value: D.loc?.lon }],
    onSave: v => {
      if (v.zip) { lookupZip(v.zip); return "Looking up that ZIP code…"; }
      if (v.lat == null || v.lon == null || Math.abs(v.lat) > 90 || Math.abs(v.lon) > 180) return "Enter a ZIP code, or both latitude and longitude.";
      setLoc({ lat: v.lat, lon: v.lon, name: `${v.lat}, ${v.lon}` });
    },
  });
}
async function lookupZip(zip) {
  const box = dlg.querySelector(".err");
  try { const l = await getJSON("api/zip/" + encodeURIComponent(zip)); setLoc(l); save(); dlg.close(); render(); }
  catch (e) { box.textContent = e.message; }
}
function setLoc(l) { D.loc = l; loadWeather(true); }

// ---------- insurance math ----------
const PLANS = { RP: "Revenue Protection (RP)", RPHPE: "RP, harvest price excluded", YP: "Yield Protection (YP)" };
function coverage(p) {
  const gBu = p.aph * p.level / 100, ac = p.acres * p.share / 100;
  // RP uses the higher of the two prices for the guarantee; the harvest price can't count for more than twice the projected one.
  const harv = p.harv ? Math.min(p.harv, p.proj * 2) : null;
  const gPrice = p.plan === "RP" ? Math.max(p.proj, harv || 0) : p.proj;
  const gAc = gBu * gPrice;
  const settle = p.plan === "YP" ? p.proj : harv || p.proj;
  const fromRecords = avgYield(recsFor(p.year).filter(r => r.crop === p.crop));
  const yld = p.yld ?? fromRecords;
  const lossAc = yld == null ? null : Math.max(0, gAc - yld * settle);
  return { gBu, gAc, total: gAc * ac, trigger: settle ? gAc / settle : null, yld, yldSrc: p.yld != null ? "entered" : fromRecords != null ? "records" : "", loss: lossAc == null ? null : lossAc * ac, premium: (p.prem || 0) * p.acres, priced: p.plan === "YP" || !!p.harv };
}
function nextDate(md) {
  const t = today(), y = +t.slice(0, 4), d = `${y}-${md}` >= t ? `${y}-${md}` : `${y + 1}-${md}`;
  return { date: d, days: Math.round((new Date(d + "T12:00") - new Date(t + "T12:00")) / 86400000) };
}
const upcoming = () => D.dates.map(d => ({ ...d, ...nextDate(d.md) })).sort((a, b) => a.days - b.days);
const dateItem = (d, edit) => `<li><span>${edit ? `<button class="link" data-act="date" data-id="${d.id}">${esc(d.name)}</button>` : esc(d.name)}</span><span class="${d.days <= 30 ? "soon" : "sub"}" style="text-align:right;white-space:nowrap">${new Date(d.date + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}<br>${d.days === 0 ? "today" : `in ${d.days} day${d.days === 1 ? "" : "s"}`}</span></li>`;

// ---------- irrigation ----------
const yearOf = w => +w.date.slice(0, 4);
const newestFirst = (a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0);
function pivotSeason(p, year) {
  const log = D.water.filter(w => w.pivot === p.id && yearOf(w) === year).sort(newestFirst);
  return { log, inches: sum(log, w => w.inches), n: sum(log, w => w.n) };
}
// Pounds of N in a gallon of common liquid fertilizers (density x analysis).
const LIQUID_N = [["UAN 28%", /\b28\b/, 10.67 * 0.28], ["UAN 32%", /\b32\b/, 11.06 * 0.32], ["Thiosulfate 12-0-0-26", /12-0-0-26|thiosul|\bats\b/i, 11.1 * 0.12]];
const nPerGal = product => LIQUID_N.find(([, rx]) => rx.test(product))?.[2] ?? null;

// ---------- bins ----------
const inBin = b => binLevel(b.moves);
const BU_PER_FT3 = 0.8036;
const cylinder = (dia, h) => Math.PI / 4 * dia * dia * h * BU_PER_FT3;
function binTotals() {
  const by = {};
  for (const b of D.bins) { const n = inBin(b); if (n && b.crop) by[b.crop] = (by[b.crop] || 0) + n; }
  // Bins without a capacity yet count toward what's stored, but not toward room or percent full.
  const sized = D.bins.filter(b => b.cap), cap = sum(sized, b => b.cap);
  return { by, stored: sum(D.bins, inBin), cap, room: sum(sized, b => Math.max(0, b.cap - inBin(b))), pct: cap ? Math.round(sum(sized, inBin) / cap * 100) : 0 };
}
// Every bin drawn on a yard map can be used right away. Until something is saved for it, it's a blank stand-in whose id
// comes from its place on the map, so two devices that start the same bin end up with one.
const binAt = spot => D.bins.find(b => b.spot === spot.id) || { id: byId(D.bins, spot.id) ? spot.id + "_" + D.bins.length : spot.id, spot: spot.id, name: spot.name, crop: "", cap: null, moves: [] };
// Storage that isn't drawn on a yard map.
const STORAGE = ["Bin", "Grain bag", "Pile", "Shed", "Elevator", "Other"];
const looseBins = () => D.bins.filter(b => !Yards.spots.some(s => binAt(s) === b));
const findBin = id => byId(D.bins, id) || Yards.spots.map(binAt).find(b => b.id === id);
const keepBin = b => { if (!byId(D.bins, b.id)) D.bins.push(b); };
const fullPct = b => b.cap ? Math.min(100, inBin(b) / b.cap * 100) : 0;
const drawPct = b => b.cap ? fullPct(b) : inBin(b) ? 50 : 0;   // half full when the size isn't known
const grainColor = c => /corn/i.test(c) ? "#f0b429" : /soy|bean/i.test(c) ? "#7fae45" : "#c9813f";

// ---------- equipment service: a list of equipment and a log of what was done to it ----------
// gear: { id, name, kind, model, year, serial, meter: "hours" | "miles" | "", note }
// svc:  { id, gearId, date, at, jobs: [names from JOBS], work, reading, cost, by, note }
const KINDS = ["Vehicles", "Tractors", "Harvest equipment", "Planting equipment", "Tillage", "Miscellaneous"];
const JOBS = ["Oil and filter", "Fuel filters", "Air filters", "Hydraulic oil or filter", "Greased", "Coolant", "Belts or chains", "Tires", "Battery", "Brakes", "Inspection"];
const fullDate = s => s ? new Date(s + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
const newSvcFirst = (a, b) => b.date.localeCompare(a.date) || b.at - a.at;
const svcFor = g => D.svc.filter(s => s.gearId === g.id).sort(newSvcFirst);
const svcText = s => cap1([...s.jobs, s.work].filter(Boolean).join(", "));
const readingText = (g, s) => s.reading != null ? `${num(s.reading)}${g?.meter ? (g.meter === "miles" ? " mi" : " hr") : ""}` : "";
function svcTable(list, withName) {
  return `<div class="tbl"><table><thead><tr><th>Date</th>${withName ? `<th class="l desk">Equipment</th>` : ""}<th class="l">Work done</th><th class="desk">Hours or miles</th><th>Cost</th></tr></thead><tbody>${list.map(s => {
    const g = byId(D.gear, s.gearId), read = readingText(g, s), extra = [s.by, s.note].filter(Boolean).join(". ");
    return `<tr><td><button class="link" data-act="edsvc" data-id="${s.id}">${fullDate(s.date)}</button></td>${withName ? `<td class="l wrapcell desk">${esc(g?.name)}</td>` : ""}<td class="l wrapcell">${withName ? `<b class="phone">${esc(g?.name)}</b>` : ""}${esc(svcText(s))}${extra ? `<div class="note">${esc(extra)}</div>` : ""}${read ? `<div class="phone note">${read}</div>` : ""}</td><td class="desk">${read || "–"}</td><td>${s.cost ? usd(s.cost) : "–"}</td></tr>`;
  }).join("")}</tbody></table></div><p class="note" style="margin:10px 0 0">Tap a date to correct or delete an entry.</p>`;
}

// ---------- pages ----------
const pages = {
  home() {
    const card = (href, title, body, go, cls = "", attr = "") => `<section class="card ${cls}"${attr}><h2><a href="#${href}">${title}</a></h2>${body}<a class="go" href="#${href}">${go}</a></section>`;
    // Weather
    const now = wxNow(), sky = skyBox();
    const weather = !D.loc ? `<p class="sub">Set your farm's location to see the forecast, storm alerts and rainfall.</p><div><button class="pri" data-act="loc">Set location</button></div>`
      : now ? `${nowHtml()}<div class="days">${dayCards()}</div>${wx.rain ? `<p class="note" style="margin-top:10px">Rain in the last 7 days: <b>${rainIn(7)}</b> · last 30 days: <b>${rainIn(30)}</b></p>` : ""}`
      : `<p class="sub">${esc(wx.fcErr || "Loading the forecast…")}</p>`;
    // Work
    const recs = recsFor(THIS_YEAR), crops = cropsIn(recs);
    const work = crops.length ? ["Planted", "Harvested"].map((w, i) => meter(w, sum(recs, i ? harvAc : plantedAc), sum(recs, r => r.acres))).join("") + `<p class="note">${crops.map(c => `${esc(c)} ${num(sum(recs.filter(r => r.crop === c), r => r.acres))} ac`).join(" · ")}</p>`
      : `<p class="sub">No ${THIS_YEAR} crops yet. Pull them from John Deere or add fields by hand.</p>`;
    // Irrigation
    const wet = D.water.filter(w => yearOf(w) === THIS_YEAR);
    const irr = D.pivots.map(p => { const S = pivotSeason(p, THIS_YEAR); return `<p><b>${esc(p.name)}</b> ${S.log.length ? `${num(S.inches, 2)} in${S.n ? `, ${num(S.n)} lb N/ac` : ""}<br><span class="note">Last entry ${shortDate(S.log[0].date)}</span>` : `<br><span class="note">Nothing logged in ${THIS_YEAR}</span>`}</p>`; }).join("");
    // Bins
    const T = binTotals();
    const bins = D.bins.length ? `<p><span class="big">${num(T.stored)} bu</span><span class="sub">in storage, ${T.cap ? `${T.pct}% of ${num(T.cap)} bu capacity` : "no capacities entered yet"}</span></p><p class="note">${Object.entries(T.by).map(([c, n]) => `${esc(c)} ${num(n)} bu`).join(" · ")}</p>`
      : `<p class="sub">Tap a bin on a yard map to start tracking what's in it.</p>`;
    // Service
    const done = D.svc.filter(s => byId(D.gear, s.gearId)).sort(newSvcFirst).slice(0, 3);
    const service = done.length ? done.map(s => `<p><b>${esc(byId(D.gear, s.gearId)?.name)}</b> ${esc(svcText(s))}<br><span class="note">${fullDate(s.date)}</span></p>`).join("")
      : `<p class="sub">${D.gear.length ? "No service logged yet." : "Add your equipment to keep a record of the service done on it."}</p>`;
    // Insurance
    const py = Math.max(...D.pols.map(p => p.year), 0), pols = D.pols.filter(p => p.year === py), next = upcoming()[0];
    const ins = (pols.length ? `<p><span class="big">${usd(sum(pols, p => coverage(p).total))}</span><span class="sub">${py} guarantee on ${num(sum(pols, p => p.acres))} acres</span></p>` : `<p class="sub">Add your coverage to see guarantees and what yield would trigger a payment.</p>`)
      + (next ? `<p class="note"${next.days <= 30 ? ' style="color:var(--warn)"' : ""}>Next date: ${esc(next.name)}, ${shortDate(next.date)}</p>` : "");
    // History
    const hy = yearsWith(r => yieldOf(r) != null)[0];
    const hist = hy ? `<p><span class="big">${hy}</span></p>` + cropsIn(recsFor(hy)).slice(0, 4).map(c => {
      const a = avgYield(recsFor(hy).filter(r => r.crop === c)), b = avgYield(D.recs.filter(r => r.crop === c && r.year < hy && r.year >= hy - 5));
      return a == null ? "" : `<p>${esc(c)} <b>${num(a, 1)} bu/ac</b>${b != null ? ` <span class="${a >= b ? "good" : "bad"}">${a >= b ? "▲" : "▼"} ${num(Math.abs(a - b), 1)}</span> <span class="sub">vs. prior avg</span>` : ""}</p>`;
    }).join("") : `<p class="sub">Yields by field and year show up here once you pull past harvests or enter them.</p>`;
    // Profit
    const fp = (window.fieldProfit?.crops() || []).filter(c => c.key !== "other" && (c.price > 0 || c.cost > 0));
    const profit = fp.map(c => `<p>${esc(c.label)} breaks even at <b>${c.price > 0 ? num(c.cost / c.price, 1) : "–"} bu/ac</b><br><span class="note">${usd(c.cost)}/ac in costs at ${usd(c.price, 2)}/bu, from your Inputs page</span></p>`).join("");
    return `<div class="phead"><div><h1>Home</h1><span class="sub">${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</span></div></div>
      ${alertsHtml()}<div class="homegrid">
      ${card("weather", D.loc ? `Weather, ${esc(D.loc.name)}` : "Weather", weather, "Open weather", "wide" + sky.cls, sky.attr)}
      ${card("work", `${THIS_YEAR} work progress`, work, "Open work progress")}
      ${card("irrigation", "Irrigation", irr, wet.length ? "Open irrigation" : "Log water")}
      ${card("bins", "Bin storage", bins, "Open bins")}
      ${card("service", "Equipment service", service, D.gear.length ? "Open service" : "Add equipment")}
      ${card("insurance", "Crop insurance", ins, pols.length ? "Open insurance" : "Add coverage")}
      ${card("history", "Past yields", hist, "Open history")}
      ${card("map", "Field profit", profit, "Open profit map")}
      </div>
      <div class="card foot">${syncCard()}</div>`;
  },

  work() {
    const y = view.year, recs = recsFor(y);
    const used = new Set(recs.map(r => r.fieldId)), open = D.fields.filter(f => !f.hidden && !dropped(f, y) && !used.has(f.id));
    const years = [...new Set([THIS_YEAR + 1, THIS_YEAR, y, ...yearsWith(() => true)])].sort((a, b) => b - a);
    const crops = cropsIn(recs);
    const bars = f => crops.map(c => { const l = recs.filter(r => r.crop === c); return meter(c, sum(l, f), sum(l, r => r.acres)); }).join("");
    const rank = r => r.harvDate ? 2 : isPlanted(r) ? 1 : 0;
    const rows = recs;
    // Tillage and spraying acres, out of every acre on this year's list.
    const ids = [...new Set([...recs.map(r => r.fieldId), ...open.map(f => f.id)])], allAc = sum(ids, id => fieldAcres(id, y));
    const workBars = (kind, whats) => whats.map(w => { const l = D.ops.filter(o => o.year === y && o.kind === kind && o.what === w && ids.includes(o.fieldId)); return l.length ? meter(kind === "spray" ? "Pass " + w : w, sum(l, o => fieldAcres(o.fieldId, y)), allAc) : ""; }).join("");
    const till = workBars("till", TOOLS), spray = workBars("spray", PASSES);
    const opCell = (kind, label, id, name) => { const l = opsFor(id, y, kind); return `<td class="l" data-l="${label}"><button class="ops" data-act="${kind}" data-id="${id}" aria-label="${label}, ${esc(name)}">${l.length ? l.map(o => `<span>${esc(opName(o))}${o.date ? ` <small>${shortDate(o.date)}</small>` : ""}</span>`).join("") : "Add"}</button></td>`; };
    const undo = (r, what) => ` <button class="link undo" data-act="undo" data-what="${what}" data-id="${r.id}" aria-label="Undo ${what}, ${esc(fieldName(r))}">Undo</button>`;
    const sub = (crop, acres, farmer) => `<div class="phone note">${[crop && esc(crop), acres && num(acres, 1) + " ac", farmer && esc(farmer)].filter(Boolean).join(", ")}</div>`;
    const farmerCell = f => `<td class="l desk">${esc(f?.farmer) || "–"}</td>`;
    const lines = [
      ...rows.map(r => ({ r, f: fieldOf(r), name: fieldName(r), crop: r.crop, rank: rank(r), html: `<tr><td><button class="link" data-act="rec" data-id="${r.id}">${esc(fieldName(r))}</button>${sub(r.crop, r.acres, fieldOf(r)?.farmer)}</td>${farmerCell(fieldOf(r))}<td class="l desk">${esc(r.crop)}</td><td class="desk">${r.acres ? num(r.acres, 1) : "–"}</td>
          ${opCell("till", "Tillage", r.fieldId, fieldName(r))}<td class="l" data-l="Planted">${r.plantDate ? shortDate(r.plantDate) + partial(r.plantAc, r.acres) + (r.harvDate ? "" : undo(r, "planted")) : r.harvDate ? "Yes" : `<button data-act="planted" data-id="${r.id}">Planted today</button>`}</td>
          ${opCell("spray", "Spraying", r.fieldId, fieldName(r))}<td class="l" data-l="Harvested">${r.harvDate ? shortDate(r.harvDate) + partial(r.harvAc, r.acres) + undo(r, "harvested") : isPlanted(r) ? `<button data-act="harvested" data-id="${r.id}">Record harvest</button>` : "–"}</td><td data-l="Yield">${yieldOf(r) != null ? num(yieldOf(r), 1) + " bu" : "–"}</td></tr>` })),
      ...open.map(f => ({ f, name: f.name, crop: "", rank: 3, html: `<tr><td><button class="link" data-act="setcrop" data-id="${f.id}">${esc(f.name)}</button>${sub("", f.acres, f.farmer)}</td>${farmerCell(f)}<td class="l desk">–</td><td class="desk">${f.acres ? num(f.acres, 1) : "–"}</td>${opCell("till", "Tillage", f.id, f.name)}<td class="l" data-l="Planted"><button data-act="setcrop" data-id="${f.id}">Choose crop</button></td>${opCell("spray", "Spraying", f.id, f.name)}<td class="l" data-l="Harvested">–</td><td data-l="Yield">–</td></tr>` })),
    ];
    // Blank crops and farmers go last.
    const last = (a, b) => !a - !b || (a || "").localeCompare(b || ""), byStatus = (a, b) => a.rank - b.rank || a.name.localeCompare(b.name);
    lines.sort({ farmer: (a, b) => last(a.f?.farmer, b.f?.farmer) || byStatus(a, b), name: (a, b) => a.name.localeCompare(b.name), crop: (a, b) => last(a.crop, b.crop) || byStatus(a, b) }[view.sort] || byStatus);
    const grouped = view.sort === "farmer" && lines.some(l => l.f?.farmer);
    const groupRow = who => {
      const l = lines.filter(x => (x.f?.farmer || "") === who), rs = l.filter(x => x.r).map(x => x.r), fields = new Set(l.map(x => x.f?.id)), ac = sum([...fields], id => fieldAcres(id, y));
      return `<tr class="grp"><td class="l" colspan="9"><b>${esc(who) || "No farmer set"}</b> <span class="note">${fields.size} field${fields.size === 1 ? "" : "s"}, ${num(ac)} ac${rs.length ? `, ${num(sum(rs, plantedAc))} planted, ${num(sum(rs, harvAc))} harvested` : ""}</span></td></tr>`;
    };
    const body = lines.map((l, i) => (grouped && (!i || (lines[i - 1].f?.farmer || "") !== (l.f?.farmer || "")) ? groupRow(l.f?.farmer || "") : "") + l.html).join("");
    return `<div class="phead"><h1>Work progress</h1><div class="btns"><select data-act="year" aria-label="Crop year">${years.map(v => `<option${v === y ? " selected" : ""}>${v}</option>`).join("")}</select><button data-act="addrec">Add field or crop</button>${rows.length || open.length ? `<button data-act="setfarmers">Set farmers</button><button data-act="names">Rename fields</button><button data-act="delfields">Delete fields</button>` : ""}</div></div>
      ${deereBox(false)}
      ${crops.length ? `<div class="pair"><div class="card"><h2>Planting</h2>${bars(plantedAc)}</div><div class="card"><h2>Harvest</h2>${bars(harvAc)}</div></div>` : ""}
      ${till || spray ? `<div class="pair">${till ? `<div class="card"><h2>Tillage</h2>${till}</div>` : ""}${spray ? `<div class="card"><h2>Spraying</h2>${spray}</div>` : ""}</div>` : ""}
      <div class="card"><div class="phead" style="margin:0 0 10px"><h2 style="margin:0">${y} fields</h2>${lines.length > 1 ? `<select data-act="sort" aria-label="Sort fields">${SORTS.map(([k, l]) => `<option value="${k}"${k === view.sort ? " selected" : ""}>${l}</option>`).join("")}</select>` : ""}</div>${view.sort === "farmer" && lines.length && !grouped ? `<p class="sub">No farmers are set yet. Use Set farmers above to put a name on each field.</p>` : ""}${rows.length || open.length ? `<div class="tbl"><table class="work"><thead><tr><th>Field</th><th class="l desk">Farmer</th><th class="l desk">Crop</th><th class="desk">Acres</th><th class="l">Tillage</th><th class="l">Planted</th><th class="l">Spraying</th><th class="l">Harvested</th><th>Yield</th></tr></thead><tbody>
        ${body}
        </tbody></table></div><p class="note" style="margin:10px 0 0">A field counts as finished once 90% of its acres are logged. Tap a field name to correct or delete it.</p>`
        : empty("No fields yet", deere?.configured ? "Update from John Deere above, or add a field by hand." : "Add a field with its acres and crop to start tracking.", `<button class="pri" data-act="addrec">Add a field</button>`)}</div>`;
  },

  irrigation() {
    const y = view.year, years = [...new Set([THIS_YEAR + 1, THIS_YEAR, y, ...D.water.map(yearOf)])].sort((a, b) => b - a);
    const log = D.water.filter(w => yearOf(w) === y).sort(newestFirst), rain = y === THIS_YEAR && wx.rain?.length;
    return `<div class="phead"><h1>Irrigation</h1><div class="btns"><select data-act="year" aria-label="Year">${years.map(v => `<option${v === y ? " selected" : ""}>${v}</option>`).join("")}</select><button data-act="addpivot">Add pivot</button></div></div>
      <div class="pair">${D.pivots.map(p => {
        const S = pivotSeason(p, y), last = S.log[0], ferts = S.log.filter(w => w.product);
        return `<section class="card"><div class="phead" style="margin:0 0 10px"><div><button class="link" style="font-size:18px" data-act="pivot" data-id="${p.id}">${esc(p.name)}</button><div class="sub">${[p.crop && esc(p.crop), p.acres && num(p.acres, 1) + " ac"].filter(Boolean).join(", ") || "Tap the name to add acres and crop"}</div></div><button class="pri" data-act="water" data-id="${p.id}">Log water</button></div>
          <div class="kpis" style="margin-bottom:8px">${kpi("Water applied", num(S.inches, 2) + " in")}${p.acres ? kpi("Volume", num(S.inches * p.acres / 12, 1) + " ac-ft") : ""}${kpi("Fertigated N", num(S.n, 1) + " lb/ac")}</div>
          <p class="note" style="margin:0">${last ? `${S.log.length} ${S.log.length === 1 ? "entry" : "entries"}, ${ferts.length} with fertigation. Last on ${shortDate(last.end || last.date)}.` : `Nothing logged in ${y}.`}${rain ? ` Rain since ${shortDate(rainStart())}: ${rainIn(wx.rain.length)}.` : ""}</p></section>`;
      }).join("")}</div>
      <div class="card"><h2>${y} applications</h2>${log.length ? `<div class="tbl"><table><thead><tr><th>Date</th><th class="l">Pivot</th><th>Water</th><th class="l">Fertigation</th><th>N lb/ac</th><th class="l desk">Note</th></tr></thead><tbody>${log.map(w => `<tr><td><button class="link" data-act="edwater" data-id="${w.id}">${shortDate(w.date)}${w.end && w.end !== w.date ? " to " + shortDate(w.end) : ""}</button></td><td class="l">${esc(byId(D.pivots, w.pivot)?.name)}</td><td>${w.inches ? num(w.inches, 2) + " in" : "–"}</td><td class="l">${w.product ? `${esc(w.product)}${w.rate ? `, ${num(w.rate, w.rate % 1 ? 1 : 0)} ${esc(w.unit)}` : ""}` : "–"}</td><td>${w.n ? num(w.n, 1) : "–"}</td><td class="l desk">${esc(w.note)}</td></tr>`).join("")}</tbody></table></div><p class="note" style="margin:10px 0 0">Tap a date to correct or delete an entry.</p>` : empty("No water logged", `Log each pass with its dates, inches and anything you ran through the pivot.`)}</div>`;
  },

  bins() {
    const T = binTotals(), value = Object.entries(T.by).map(([c, n]) => [n, priceFor(c)]), priced = value.filter(([, p]) => p);
    const loose = looseBins(), yard = Yards.list.find(y => y.id === view.yard) || (view.yard === "other" ? null : Yards.list[0]);
    const list = yard ? yard.spots.map(s => ({ b: binAt(s), n: s.n })) : loose.map((b, i) => ({ b, n: i + 1 })), picked = list.find(x => x.b.id === view.bin);
    const amount = b => { const n = inBin(b); return `${n ? `${num(n)} bu${b.crop ? " " + esc(b.crop) : ""}` : "Empty"}${b.cap ? `, ${Math.round(fullPct(b))}% full` : ""}`; };
    const tab = (id, name, bins) => `<button data-act="yard" data-id="${id}" aria-pressed="${id === (yard?.id || "other")}"><b>${name}</b><span>${id === "other" ? (bins.length ? `${bins.length} place${bins.length === 1 ? "" : "s"}` : "None yet") : `${bins.length} bins`}${id === "other" && !bins.length ? "" : `, ${num(sum(bins, inBin))} bu`}</span></button>`;
    const panel = !picked ? `<p class="sub binhint">${yard ? "Tap a bin on the map, or pick one from the list." : loose.length ? "Pick one from the list." : "Nothing here yet. Add grain bags, piles, sheds, rented bins or grain stored at an elevator."}</p>${yard || loose.length ? "" : `<div class="btns"><button class="pri" data-act="addbin">Add other storage</button></div>`}` : (({ b }) => {
      const n = inBin(b), last = b.moves.at(-1);
      return `<div class="bin"><div class="silo" role="img" aria-label="${b.cap ? `${Math.round(fullPct(b))}% full` : "Capacity not entered"}"><i style="height:${drawPct(b)}%;background:${grainColor(b.crop)}"></i></div>
        <div><h2>${esc(b.name)}</h2>${b.type && !yard ? `<div class="note">${esc(b.type)}</div>` : ""}<div><b style="font-size:20px">${num(n)} bu</b></div><div class="sub">${n ? esc(b.crop) : "Empty"}${b.cap ? ` · ${Math.round(fullPct(b))}% of ${num(b.cap)}` : ""}</div>${b.cap ? "" : `<div class="note">No capacity entered. Use Edit to add it.</div>`}${b.moist && n ? `<div class="note">${num(b.moist, 1)}% moisture</div>` : ""}${last ? `<div class="note">${last.bu >= 0 ? "+" : "−"}${num(Math.abs(last.bu))} bu on ${shortDate(last.date)}</div>` : ""}${b.cap && n > b.cap ? `<div class="bad">Over capacity</div>` : ""}</div>
        <div class="btns"><button class="pri" data-act="fill" data-id="${b.id}">Add grain</button><button data-act="haul" data-id="${b.id}"${n ? "" : " disabled"}>Haul out</button><button data-act="measure" data-id="${b.id}">Measure</button><button data-act="bin" data-id="${b.id}">Edit</button></div></div>`;
    })(picked);
    return `<div class="phead"><h1>Bin storage</h1><div class="btns"><button data-act="addbin">Add other storage</button></div></div>
      ${D.bins.length ? `<div class="kpis">${kpi("In storage", num(T.stored) + " bu")}${T.cap ? kpi("Room left", num(T.room) + " bu") : ""}${Object.entries(T.by).map(([c, n]) => kpi(esc(c), num(n) + " bu")).join("")}${priced.length ? kpi("Value at Inputs price", usd(sum(priced, ([n, p]) => n * p))) : ""}</div>
      ${priced.length && priced.length < value.length ? `<p class="note">The value covers only the crops with a price on the Inputs page.</p>` : ""}` : ""}
      <div class="yards" role="group" aria-label="Bin yard">${Yards.list.map(y => tab(y.id, y.name, y.spots.map(binAt))).join("")}${tab("other", "Other storage", loose)}</div>
      <div class="yardpage${yard ? "" : " nomap"}">
        ${yard ? `<div class="card yardmap">${Yards.draw(yard, s => { const b = binAt(s); return { act: "pick", id: b.id, on: b === picked?.b || b.id === picked?.b.id, pct: drawPct(b), color: grainColor(b.crop), label: `${s.n}, ${esc(b.name)}: ${amount(b)}` }; })}</div>` : ""}
        <div class="yardside"><div class="card" id="binPanel">${panel}</div>
        ${list.length ? `<div class="card"><h2>${yard ? `${yard.name} bins` : "Other storage"}</h2><div class="binlist">${list.map(({ b, n }) => `<button data-act="picklist" data-id="${b.id}" aria-pressed="${b.id === picked?.b.id}"><i>${n}</i><span><b>${esc(b.name)}</b><small>${b.type && !yard ? esc(b.type) + ", " : ""}${amount(b)}</small></span></button>`).join("")}</div></div>` : ""}</div>
      </div>
      ${yard ? `<p class="note">Drawn from your aerial photo, not to scale. Bins fill gold for corn, green for soybeans and brown for anything else. A bin with grain but no capacity entered shows half full.</p>` : ""}
      ${D.bins.some(b => b.moves.length) ? `<div class="card" style="margin-top:14px"><h2>Recent activity</h2><div class="tbl"><table><thead><tr><th>Date</th><th class="l">Bin</th><th class="l">Note</th><th>Bushels</th></tr></thead><tbody>${D.bins.flatMap(b => b.moves.map(m => ({ b, m }))).sort((x, z) => z.m.date.localeCompare(x.m.date) || z.m.at - x.m.at).slice(0, 25).map(({ b, m }) => `<tr><td>${shortDate(m.date)}</td><td class="l">${esc(b.name)}</td><td class="l">${esc(m.note)}</td><td>${m.bu >= 0 ? "+" : "−"}${num(Math.abs(m.bu))}</td></tr>`).join("")}</tbody></table></div></div>` : ""}`;
  },

  service() {
    const g = byId(D.gear, view.gear), year = String(THIS_YEAR), spent = l => usd(sum(l.filter(s => s.date.startsWith(year)), s => s.cost));
    if (g) {
      const log = svcFor(g), read = log.find(s => s.reading != null);
      return `<div class="phead"><div><button class="backlink" data-act="gearall">Back to ${esc(g.kind.toLowerCase())}</button><h1>${esc(g.name)}</h1><span class="sub">${[g.kind, [g.year, g.model].filter(Boolean).join(" "), g.serial && "Serial " + g.serial].filter(Boolean).map(esc).join(" · ")}</span></div><div class="btns"><button class="pri" data-act="logsvc" data-id="${g.id}">Log service</button><button data-act="gearedit" data-id="${g.id}">Edit</button></div></div>
        ${log.length ? `<div class="kpis">${kpi("Last service", fullDate(log[0].date))}${read ? kpi("Last reading", readingText(g, read)) : ""}${kpi(`Spent in ${year}`, spent(log))}${kpi("Spent in all", usd(sum(log, s => s.cost)))}</div>` : ""}
        ${g.note ? `<div class="card"><h2>Notes</h2><p style="margin:0">${esc(g.note)}</p></div>` : ""}
        <div class="card"><h2>Service log</h2>${log.length ? svcTable(log) : `<p class="sub" style="margin:0">Nothing logged yet.</p>`}</div>`;
    }
    const kind = view.kind, here = D.gear.filter(x => x.kind === kind).sort((a, b) => a.name.localeCompare(b.name)), log = D.svc.filter(s => here.some(x => x.id === s.gearId)).sort(newSvcFirst);
    return `<div class="phead"><h1>Equipment service</h1><div class="btns">${D.gear.length ? `<button class="pri" data-act="logsvc">Log service</button>` : ""}<button data-act="addgear">Add equipment</button></div></div>
      <div class="yards kinds" role="group" aria-label="Type of equipment">${KINDS.map(k => { const n = D.gear.filter(x => x.kind === k).length; return `<button data-act="kind" data-id="${k}" aria-pressed="${k === kind}"><b>${k}</b><span>${n || "None yet"}</span></button>`; }).join("")}</div>
      ${log.length ? `<div class="kpis">${kpi(`Services in ${year}`, log.filter(s => s.date.startsWith(year)).length)}${kpi(`Spent in ${year}`, spent(log))}</div>` : ""}
      <div class="card">${here.length ? `<h2>${kind}</h2><div class="binlist gearlist">${here.map(x => {
        const last = svcFor(x)[0];
        return `<button data-act="gear" data-id="${x.id}"><span><b>${esc(x.name)}</b><small>${last ? `${fullDate(last.date)}: ${esc(svcText(last))}` : "Nothing logged yet"}</small></span></button>`;
      }).join("")}</div>` : empty(`No ${kind.toLowerCase()} yet`, "Add each piece, then log the service you do on it.", `<button class="pri" data-act="addgear">Add equipment</button>`)}</div>
      ${log.length ? `<div class="card"><h2>Recent service</h2>${svcTable(log.slice(0, 25), true)}</div>` : ""}`;
  },

  insurance() {
    const pols = [...D.pols].sort((a, b) => b.year - a.year || a.crop.localeCompare(b.crop)), yr = pols[0]?.year, cur = pols.filter(p => p.year === yr);
    const loss = cur.map(p => coverage(p).loss).filter(v => v != null);
    return `<div class="phead"><h1>Crop insurance</h1><div class="btns">${pols.length ? `<button class="pri" data-act="addpol">Add coverage</button>` : ""}</div></div>
      ${pols.length ? `<div class="kpis">${kpi(`${yr} insured acres`, num(sum(cur, p => p.acres), 1))}${kpi("Total guarantee", usd(sum(cur, p => coverage(p).total)))}${kpi("Your premium", usd(sum(cur, p => coverage(p).premium)))}${loss.length ? kpi("Estimated payment", usd(sum(loss, v => v))) : ""}</div>
      <div class="card"><h2>Coverage</h2><div class="tbl"><table><thead><tr><th>Unit</th><th class="l">Plan</th><th>Acres</th><th>APH</th><th>Guarantee</th><th>Per acre</th><th>Pays below</th><th>Your yield</th><th>Est. payment</th></tr></thead><tbody>${pols.map(p => {
        const c = coverage(p);
        return `<tr><td><button class="link" data-act="pol" data-id="${p.id}">${p.year} ${esc(p.crop)}${p.unit ? ", " + esc(p.unit) : ""}</button></td><td class="l">${p.plan === "RPHPE" ? "RP-HPE" : p.plan} ${p.level}%</td><td>${num(p.acres, 1)}</td><td>${num(p.aph, 1)}</td><td>${num(c.gBu, 1)} bu</td><td>${usd(c.gAc)}</td><td>${c.trigger != null ? num(c.trigger, 1) + " bu" : "–"}</td><td>${c.yld != null ? num(c.yld, 1) + (c.yldSrc === "records" ? "*" : "") : "–"}</td><td>${c.loss == null ? "–" : `<span class="${c.loss ? "good" : ""}">${usd(c.loss)}${c.priced ? "" : " †"}</span>`}</td></tr>`;
      }).join("")}</tbody></table></div>
      <p class="note" style="margin:10px 0 0">Estimates only; your agent's figures decide any claim. Prevented planting, replanting, quality adjustments and added coverage such as SCO or ECO aren't included.${pols.some(p => coverage(p).yldSrc === "records") ? " * Whole-farm average from your harvest records, not this unit's own yield." : ""}${pols.some(p => coverage(p).loss != null && !coverage(p).priced) ? " † Uses the projected price until you enter the harvest price." : ""}</p></div>`
      : `<div class="card">${empty("No coverage entered", "Copy the numbers from your schedule of insurance: acres, approved yield (APH), coverage level and price. You'll see your guarantee and the yield where it starts to pay.", `<button class="pri" data-act="addpol">Add coverage</button>`)}</div>`}
      ${docsCard("insurance", "Documents", "Keep your policy, production reports and schedules here. PDFs and photos, up to 25 MB each.")}
      <div class="card"><div class="phead" style="margin:0"><h2 style="margin:0">Dates to remember</h2><button data-act="adddate">Add date</button></div><ul class="dates">${upcoming().map(d => dateItem(d, true)).join("")}</ul><p class="note" style="margin:8px 0 0">These start as the usual dates for spring-planted corn and soybeans. Yours can differ by county and crop, so check them with your agent. Tap one to change it.</p></div>`;
  },

  weather() {
    if (!D.loc) return `<div class="phead"><h1>Weather</h1></div><div class="card">${empty("Where's the farm?", "Set a location to see the National Weather Service forecast, storm alerts, rainfall and growing degree units.", `<button class="pri" data-act="loc">Set location</button>${navigator.geolocation ? `<button data-act="here">Use where I am now</button>` : ""}`)}</div>`;
    const R = wx.rain, last30 = R?.slice(-30) || [];
    const corn = D.recs.filter(r => r.year === THIS_YEAR && r.crop === "Corn" && r.plantDate).map(r => r.plantDate).sort()[0];
    const from = corn || `${THIS_YEAR}-05-01`, frost = R?.find(d => d.date > `${THIS_YEAR}-08-01` && d.lo != null && d.lo <= 28)?.date;
    const units = R ? sum(R.filter(d => d.date >= from && (!frost || d.date < frost)), gdu) : 0;
    return `<div class="phead"><div><h1>Weather</h1><span class="sub">${esc(D.loc.name)}</span></div><div class="btns"><button data-act="loc">Change location</button></div></div>
      ${alertsHtml()}${wx.fc && !wx.fc.alertsOk ? `<div class="msg" style="margin:0 0 14px">Storm alerts couldn't be checked. See weather.gov for current warnings.</div>` : ""}
      <div class="card${skyBox().cls}"${skyBox().attr}><h2>Forecast${wx.fc ? `<span class="sub">Now ${wxNow().temp}°, ${esc(wxNow().short)}</span>` : ""}</h2>${wx.fc ? `<div class="days">${dayCards()}</div>` : `<p class="sub">${esc(wx.fcErr || "Loading the forecast…")}</p>`}<p class="note" style="margin:8px 0 0">National Weather Service</p></div>
      <div class="card"><h2>Rain and heat</h2>${R?.length ? `<div class="kpis">${kpi("Last 7 days", rainIn(7))}${kpi("Last 30 days", rainIn(30))}${kpi("Since " + shortDate(rainStart()), rainIn(R.length))}${R.at(-1).date >= from ? kpi(`GDUs since ${shortDate(from)}`, num(units)) : ""}</div>
        <h3>Daily precipitation, last 30 days (inches)</h3>${columns(last30.map((d, i) => ({ value: d.rain, label: i % 7 === 1 ? shortDate(d.date) : "", tip: `${shortDate(d.date)}: ${d.rain == null ? "no data" : num(d.rain, 2) + " in"}`, top: d.rain && d.rain === Math.max(...last30.map(x => x.rain || 0)) ? num(d.rain, 2) : "" })), "Daily precipitation for the last 30 days")}
        <p class="note" style="margin:10px 0 0">Estimated for your location from nearby stations and radar (PRISM), through ${shortDate(R.at(-1).date)}. Your own gauge may differ.${R.at(-1).date >= from ? ` Growing degree units use the 86/50 corn method, counted from ${corn ? "your first corn planting" : "May 1"}${frost ? ` to the first 28° freeze on ${shortDate(frost)}` : ""}.` : ""}</p>`
        : `<p class="sub">${esc(wx.rainErr || (R ? "No rainfall records yet this season." : "Loading rainfall…"))}</p>`}</div>`;
  },

  history: () => history(),
  // Past yields, the first of the History tabs (the others are in history.js).
  yields(nav) {
    const got = D.recs.filter(r => yieldOf(r) != null), crops = cropsIn(got);
    const crop = crops.includes(view.crop) ? view.crop : crops[0], recs = got.filter(r => r.crop === crop);
    const years = [...new Set(recs.map(r => r.year))].sort((a, b) => a - b).slice(-10), shown = recs.filter(r => years.includes(r.year));
    const fields = [...new Set(shown.map(r => r.fieldId))].map(id => ({ id, name: fieldName({ fieldId: id }), recs: shown.filter(r => r.fieldId === id) })).sort((a, b) => a.name.localeCompare(b.name));
    return `<div class="phead"><h1>History</h1><div class="btns">${crops.length > 1 ? `<select data-act="crop" aria-label="Crop">${crops.map(c => `<option${c === crop ? " selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}<button data-act="addhist">Add a harvest</button><button data-act="import">Import CSV</button>${got.length ? `<button data-act="export">Export CSV</button>` : ""}</div></div>${nav}
      ${deereBox(true)}${view.importMsg ? `<div class="msg" style="margin:0 0 14px">${esc(view.importMsg)}</div>` : ""}
      ${crop ? `<div class="kpis">${kpi(`${years.at(-1)} average`, num(avgYield(shown.filter(r => r.year === years.at(-1))), 1) + " bu/ac")}${years.length > 1 ? kpi(`${years.length}-year average`, num(avgYield(shown), 1) + " bu/ac") : ""}${kpi(`${years.at(-1)} production`, num(sum(shown.filter(r => r.year === years.at(-1)), r => r.bu)) + " bu")}</div>
      <div class="card"><h2>${esc(crop)} yield by year (bu/ac)</h2>${columns(years.map(y => { const l = shown.filter(r => r.year === y), a = avgYield(l); return { value: a, label: y, top: num(a, 0), tip: `${y}: ${num(a, 1)} bu/ac on ${num(sum(l, yieldAc))} acres, ${num(sum(l, r => r.bu))} bu` }; }), `${crop} yield by year`)}</div>
      <div class="card"><h2>${esc(crop)} yield by field (bu/ac)</h2><div class="tbl"><table><thead><tr><th>Field</th>${years.map(y => `<th>${y}</th>`).join("")}<th>Average</th></tr></thead><tbody>${fields.map(f => `<tr><td>${esc(f.name)}</td>${years.map(y => { const r = f.recs.find(r => r.year === y); return `<td>${r ? `<button class="link" data-act="rec" data-id="${r.id}">${num(yieldOf(r), 1)}</button>` : "–"}</td>`; }).join("")}<td><b>${num(avgYield(f.recs), 1)}</b></td></tr>`).join("")}</tbody></table></div><p class="note" style="margin:10px 0 0">Averages are weighted by acres. Tap a yield to correct it.</p></div>`
      : `<div class="card">${empty("No harvests yet", "Pull past seasons from John Deere, import a spreadsheet saved as CSV (columns: field, year, crop, acres, yield), or add harvests one at a time.", `<button class="pri" data-act="addhist">Add a harvest</button>`)}</div>`}`;
  },
};
const partial = (done, acres) => done && acres && done < acres * 0.9 ? ` <span class="note">(${num(done)} ac)</span>` : "";

// ---------- forms ----------
// Bushels and the acres they came from belong together, so a yield entered by hand holds on to both.
const markEdited = (r, keys) => { r.edits = [...new Set([...(r.edits || []), ...keys, ...(keys.includes("bu") ? ["harvAc"] : [])])]; };

function recForm(r, preset = {}) {
  const isNew = !r, f = r && fieldOf(r), v = { ...(r || {}), ...preset };
  // In Work progress, deleting means the field; elsewhere, or when the field has two crops this year, just this entry.
  const target = tab() === "work" ? f || preset.field : null, twoCrops = r && recsFor(r.year).filter(o => o.fieldId === r.fieldId).length > 1;
  form({
    title: isNew ? preset.title || "Add field or crop" : `${f?.name}, ${r.year}`,
    intro: r?.src === "jd" ? "From John Deere. Later updates will leave anything you change here alone." : "",
    fields: [
      { k: "name", label: "Field", value: f?.name || preset.name, required: true, list: isNew ? D.fields.map(f => f.name) : null },
      { k: "crop", label: "Crop", value: v.crop, required: true, list: allCrops() },
      { k: "year", label: "Crop year", type: "number", value: v.year ?? view.year, required: true, min: 1950, max: THIS_YEAR + 2 },
      { k: "acres", label: "Acres", type: "number", value: v.acres, required: true },
      { k: "farmer", label: "Farmer", value: (f || preset.field)?.farmer, full: true, list: farmers() },
      { k: "plantDate", label: "Planted (last day)", type: "date", value: v.plantDate }, { k: "plantAc", label: "Acres planted, if not all", type: "number", value: v.plantAc },
      { k: "harvDate", label: "Harvested (last day)", type: "date", value: v.harvDate }, { k: "harvAc", label: "Acres harvested, if not all", type: "number", value: v.harvAc },
      { k: "bu", label: "Total bushels", type: "number", value: v.bu }, { k: "yld", label: "or yield (bu/ac)", type: "number", value: "", hint: "Fill in either one." },
    ],
    onSave: x => {
      if (!(x.acres > 0)) return "Enter the acres.";
      const crop = cropLabel(x.crop), fld = isNew ? fieldNamed(x.name, x.acres, x.year) : f;
      const clash = D.recs.find(o => o !== r && o.fieldId === fld.id && o.year === x.year && o.crop === crop);
      if (clash) return `${fld.name} already has ${crop} in ${x.year}. Tap it in the list to change it.`;
      if (!isNew && x.name && x.name !== fld.name) {
        if (D.fields.some(o => o !== fld && !o.gone && o.name.trim().toLowerCase() === x.name.toLowerCase())) return `There's already a field named ${x.name}. Use Rename fields to combine the two.`;
        FieldNames.rename(D.fields, fld, x.name);
      }
      if (!isNew || x.farmer) setFarmer(fld, x.farmer || "");
      const t = r || { id: uid(), fieldId: fld.id };
      const n = { acres: x.acres, plantDate: x.plantDate, plantAc: x.plantAc, harvDate: x.harvDate, harvAc: x.harvAc, bu: x.yld != null ? Math.round(x.yld * (x.harvAc || x.acres)) : x.bu };
      markEdited(t, Object.keys(n).filter(k => (n[k] || null) !== (t[k] || null)));
      Object.assign(t, n, { year: x.year, crop });
      if (t.bu > 0 && !t.harvDate) t.harvDate = `${t.year}-10-31`; // a yield means it was harvested; exact day unknown
      if (isNew) D.recs.push(t);
      if (isNew && location.hash === "#work") view.year = t.year;
      if (isNew && location.hash === "#history") view.crop = crop;
    },
    onDelete: isNew || (target && !twoCrops) ? null : () => { D.recs = D.recs.filter(o => o !== r); }, deleteLabel: twoCrops ? `Delete ${esc(r.crop)}` : "Delete",
    extra: target && !twoCrops ? { label: "Delete field", run: () => deleteForm([target.id]) } : null,
  });
}
// The fields on this year's Work progress list.
const fieldsIn = y => D.fields.filter(f => !f.gone && (recsFor(y).some(r => r.fieldId === f.id) || (!f.hidden && !dropped(f, y)))).sort((a, b) => a.name.localeCompare(b.name));
function farmerForm() {
  form({
    title: "Set farmers", intro: "Enter a farmer, then check every field they farm. This applies to all years, and John Deere updates won't change it.",
    fields: [
      { k: "farmer", label: "Farmer", value: "", full: true, list: farmers(), hint: "Leave blank to clear the farmer from the checked fields." },
      { k: "list", type: "html", html: `<div class="picks">${fieldsIn(view.year).map(f => `<label><input type="checkbox" name="pick" value="${esc(f.id)}"> <span>${esc(f.name)} <span class="note">${esc(f.farmer) || "no farmer yet"}</span></span></label>`).join("")}</div>` },
    ],
    onSave: (v, el) => {
      const ids = [...el.querySelectorAll("[name=pick]:checked")].map(i => i.value);
      if (!ids.length) return "Check at least one field.";
      for (const id of ids) setFarmer(byId(D.fields, id), v.farmer || "");
    },
  });
}
// Renames every field in one list, or just one. Giving a field a name that's taken combines the two, after asking.
function namesForm(id) {
  const one = id && byId(D.fields, id), legal = f => FieldNames.looksLegal(f.name);
  const list = one ? [one] : D.fields.filter(f => !f.gone).sort((a, b) => legal(b) - legal(a) || a.name.localeCompare(b.name)), names = D.fields.filter(f => !f.gone).map(f => f.name).sort((a, b) => a.localeCompare(b));
  form({
    title: one ? "Rename field" : "Rename fields", intro: `The new name shows everywhere in the app. If the ground is already here under another name, enter that name and the two are combined.`,
    fields: [...list.map((f, i) => ({ k: "n" + i, label: one ? "Name" : esc(f.name) + (f.legal ? ` <span class="note">(${esc(f.legal)})</span>` : ""), value: f.name, full: !!one, list: names.filter(n => n !== f.name) })),
      ...(one ? [{ k: "legal", label: "Legal description (optional)", full: true, value: one.legal || (legal(one) ? one.name : "") }] : [])],
    onSave: v => {
      const wanted = {}; for (let i = 0; i < list.length; i++) { if (!v["n" + i]) return `Enter a name for ${list[i].name}.`; wanted[list[i].id] = v["n" + i]; }
      const plan = FieldNames.planNames(D.fields, wanted), modes = {};
      const apply = () => {
        if (one) { if (v.legal) one.legal = v.legal; else delete one.legal; }
        for (const [f, n] of plan.renames) FieldNames.rename(D.fields, byId(D.fields, f.id), n);
        for (const [f, to] of plan.joins) FieldNames.combine(D, f.id, to.id, modes[f.id]);
        if (one && !v.legal && !plan.joins.length) delete one.legal;
      };
      if (!plan.joins.length) return apply();
      // Two fields with acres of their own may be one piece of ground listed twice, or two pieces.
      const ask = plan.joins.filter(([f, to]) => (f.jd && to.jd && f.jd !== to.jd) || (f.acres && to.acres && f.jd !== (to.jd || ""))), label = c => window.fieldProfit?.label(c) || c;
      const lost = plan.joins.flatMap(([f, to]) => FieldNames.planClash(D, f.id, to.id).map(c => `Both have ${c.year} inputs. ${esc(to.name)}'s (${esc(label(c.keep))}) stay and ${esc(f.name)}'s (${esc(label(c.drop))}) are dropped.`));
      setTimeout(() => form({
        title: "Combine these fields?", submit: "Combine",
        fields: ask.map(([f, to], i) => { const a = num(f.acres, 1), b = num(to.acres, 1); return { k: "m" + i, type: "select", full: true, label: `${esc(f.name)} (${f.acres ? a + " ac" : "no acres"}) and ${esc(to.name)} (${to.acres ? b + " ac" : "no acres"}) are`, options: [["", "Choose one"], ["same", `The same ground, listed twice${to.acres || f.acres ? ` (stays ${num(to.acres || f.acres, 1)} ac)` : ""}`], ["add", `Two pieces, now one field${f.acres && to.acres ? ` (${num(f.acres + to.acres, 1)} ac)` : ""}`]] }; }),
        onSave: x => { for (let i = 0; i < ask.length; i++) { if (!x["m" + i]) return "Choose whether they're the same ground or two pieces."; modes[ask[i][0].id] = x["m" + i]; } apply(); },
        intro: plan.joins.map(([f, to]) => `<b>${esc(f.name)}</b> goes into <b>${esc(wanted[to.id] || to.name)}</b>.`).join("<br>") + `<br><br>Soil tests, crops, yields, field work and input costs move over.${ask.length ? " For two pieces, acres and bushels are added together. For the same ground, nothing is counted twice." : " Where both have the same crop for a year, the field being kept wins."}${lost.length ? "<br><br>" + lost.join("<br>") : ""}<br><br>This can't be undone.`,
      }));
    },
  });
}
function deleteForm(picked = []) {
  const y = view.year, here = fieldsIn(y);
  form({
    title: picked.length === 1 ? `Delete ${byId(D.fields, picked[0]).name}?` : "Delete fields", submit: "Delete",
    fields: [
      { k: "list", type: "html", html: `<div class="picks"${picked.length === 1 ? " hidden" : ""}>${here.map(f => `<label><input type="checkbox" name="pick" value="${esc(f.id)}"${picked.includes(f.id) ? " checked" : ""}> ${esc(f.name)}${f.acres ? ` <span class="note">${num(f.acres, 1)} ac</span>` : ""}</label>`).join("")}</div>` },
      { k: "how", label: "Delete from", type: "select", full: true, value: "later", options: [["later", `${y} and later, keep earlier years`], ["year", `${y} only`], ["all", "Every year, including yields and soil tests"]], hint: "This also deletes the crop, tillage, spraying and input cost entries for those years. A John Deere update won't bring them back. To get a field back, add it again under the same name." },
    ],
    onSave: (v, el) => {
      const ids = [...el.querySelectorAll("[name=pick]:checked")].map(i => i.value);
      if (!ids.length) return "Check at least one field.";
      const hit = o => ids.includes(o.fieldId) && (v.how === "all" || (v.how === "year" ? o.year === y : o.year >= y));
      D.recs = D.recs.filter(r => !hit(r)); D.ops = D.ops.filter(o => !hit(o)); D.plans = D.plans.filter(p => !hit(p)); D.ferts = D.ferts.filter(p => !hit(p));
      for (const id of ids) {
        const f = byId(D.fields, id);
        if (v.how === "year") f.skip = [...new Set([...(f.skip || []), y])];
        else if (v.how === "later") f.skipFrom = Math.min(y, f.skipFrom || y);
        else if (f.jd) f.gone = true;
        else D.fields = D.fields.filter(x => x !== f);
        if (v.how === "all") D.soil = D.soil.filter(t => t.fieldId !== id);
      }
    },
  });
}
// A value from John Deere stays cleared after an undo; one entered by hand is simply taken back, so John Deere can fill it later.
function undoForm(r, what) {
  const keys = what === "planted" ? ["plantDate", "plantAc"] : ["harvDate", "harvAc", "bu"], byHand = r.edits?.includes(keys[0]);
  form({
    title: `Undo ${what} on ${fieldName(r)}?`, submit: "Undo", fields: [],
    intro: `This clears the ${what === "planted" ? "planting" : "harvest"} date${what === "harvested" && r.bu ? ` and the ${num(r.bu)} bushels, here and in History` : ""}.`,
    onSave: () => {
      for (const k of keys) r[k] = k.endsWith("Date") ? "" : null;
      if (byHand) r.edits = r.edits.filter(k => !keys.includes(k)); else markEdited(r, keys);
    },
  });
}
// Tillage tools or spray passes for one field, all on one form: check what's done, uncheck to take it back.
function opsForm(kind, f) {
  const y = view.year, have = opsFor(f.id, y, kind), spray = kind === "spray", whats = spray ? PASSES : TOOLS;
  form({
    title: `${spray ? "Spraying" : "Tillage"}, ${f.name}`, intro: `Crop year ${y}. Check ${spray ? "each pass" : "everything"} that's done. Uncheck to undo.`,
    fields: [{ k: "ops", type: "html", html: whats.map(w => {
      const o = have.find(o => o.what === w), name = spray ? "Pass " + w : w, note = spray || w === "Other";
      return `<div class="oprow" data-what="${w}"><label><input type="checkbox"${o ? " checked" : ""}> ${name}</label><input type="date" value="${o?.date || ""}" aria-label="${name} date">${note ? `<input type="text" value="${esc(o?.note || "")}" placeholder="${spray ? "Product or note" : "What was it?"}" aria-label="${name} ${spray ? "product or note" : "name"}">` : ""}</div>`;
    }).join("") }],
    onSave: (v, el) => {
      setOps(f.id, y, kind, [...el.querySelectorAll(".oprow")].filter(row => row.querySelector("[type=checkbox]").checked).map(row => ({
        what: spray ? +row.dataset.what : row.dataset.what, date: row.querySelector("[type=date]").value, note: row.querySelector("[type=text]")?.value.trim() || "",
      })));
    },
  });
  // Checking a row fills in today; filling in a date or note checks the row.
  dlg.querySelector("form").addEventListener("input", e => {
    const row = e.target.closest(".oprow"); if (!row) return;
    const box = row.querySelector("[type=checkbox]"), date = row.querySelector("[type=date]");
    if (e.target === box) { if (box.checked && !date.value) date.value = today(); } else if (e.target.value) { box.checked = true; if (!date.value && e.target !== date) date.value = today(); }
  });
}
function waterForm(pivot, w) {
  form({
    title: w ? "Edit application" : `Log water, ${pivot.name}`,
    fields: [
      ...(w ? [{ k: "pivot", label: "Pivot", type: "select", options: D.pivots.map(p => [p.id, p.name]), value: w.pivot, full: true }] : []),
      { k: "date", label: "Started", type: "date", value: w?.date || today(), required: true }, { k: "end", label: "Finished", type: "date", value: w?.end },
      { k: "inches", label: "Water applied (inches)", type: "number", value: w?.inches, full: true },
      { k: "product", label: "Fertigation product, if any", value: w?.product, full: true, list: LIQUID_N.map(l => l[0]) },
      { k: "rate", label: "Rate per acre", type: "number", value: w?.rate }, { k: "unit", label: "Unit", type: "select", options: ["gal/ac", "lb/ac"], value: w?.unit },
      { k: "n", label: "Actual N (lb/ac)", type: "number", value: w?.nTyped ? w.n : null, full: true, hint: "Leave blank for 28% or 32% UAN or thiosulfate in gallons, and it's worked out for you." },
      { k: "note", label: "Note", value: w?.note, full: true },
    ],
    onSave: v => {
      if (!(v.inches > 0) && !v.product) return "Enter the inches of water, a fertigation product, or both.";
      if (v.end && v.end < v.date) return "The finish date is before the start date.";
      if (!v.product && (v.rate || v.n)) return "Enter the fertigation product too.";
      const per = v.unit === "gal/ac" ? nPerGal(v.product) : null;
      const e = { pivot: pivot?.id, ...v, nTyped: v.n != null, n: v.n ?? (per && v.rate ? +(per * v.rate).toFixed(1) : null) };
      if (w) Object.assign(w, e); else D.water.push({ id: uid(), at: Date.now(), ...e });
      view.year = yearOf(e);
    },
    onDelete: w && (() => { D.water = D.water.filter(x => x !== w); }),
  });
}
function pivotForm(p) {
  const logged = p && D.water.some(w => w.pivot === p.id);
  form({
    title: p ? "Edit pivot" : "Add pivot",
    fields: [{ k: "name", label: "Name", value: p?.name, required: true, full: true }, { k: "acres", label: "Acres watered", type: "number", value: p?.acres }, { k: "crop", label: "Crop", value: p?.crop, list: allCrops() }],
    onSave: v => { const n = { name: v.name, acres: v.acres, crop: cropLabel(v.crop) }; if (p) Object.assign(p, n); else D.pivots.push({ id: uid(), ...n }); },
    onDelete: p && (() => { D.pivots = D.pivots.filter(x => x !== p); D.water = D.water.filter(w => w.pivot !== p.id); }),
    deleteLabel: logged ? "Delete pivot and its log" : "Delete pivot",
  });
}
function binForm(b) {
  const free = Yards.spots.filter(s => s.id === b?.spot || !D.bins.some(o => o.spot === s.id));
  form({
    title: b ? `Edit ${b.name}` : "Add other storage", intro: "Capacity is optional. For a bin, you can give the diameter and eave height instead to have it worked out (level full, no peak).",
    fields: [
      { k: "name", label: "Name", value: b?.name, required: true, full: true }, ...(b?.spot ? [] : [{ k: "type", label: "Kind of storage", type: "select", full: true, value: b ? b.type || "Bin" : "Grain bag", options: STORAGE }]), { k: "crop", label: "Crop", value: b?.crop, list: allCrops() }, { k: "moist", label: "Moisture %", type: "number", value: b?.moist, max: 60 },
      { k: "dia", label: "Diameter (ft)", type: "number", value: b?.dia }, { k: "eave", label: "Eave height (ft)", type: "number", value: b?.eave }, { k: "cap", label: "Capacity (bu)", type: "number", value: b?.cap, full: true },
      { k: "spot", label: "Where it is on the yard maps", type: "select", full: true, value: b?.spot || "", options: [["", "Not on a map"], ...free.map(s => [s.id, `${s.yard.name}, bin ${s.n}`])] },
    ],
    onSave: v => {
      const cap = v.cap || (v.dia && v.eave ? Math.round(cylinder(v.dia, v.eave)) : 0);
      const n = { name: v.name, crop: cropLabel(v.crop), moist: v.moist, dia: v.dia, eave: v.eave, cap: cap || null, spot: v.spot, type: v.spot ? "Bin" : v.type || "Bin" };
      b = b ? Object.assign(b, n) : { id: uid(), moves: [], ...n };
      keepBin(b); view.bin = b.id; view.yard = Yards.spots.find(s => s.id === b.spot)?.yard.id || "other";
    },
    onDelete: b && byId(D.bins, b.id) ? () => { D.bins = D.bins.filter(x => x !== b); } : null, deleteLabel: b?.spot ? "Clear bin and its log" : "Delete",
  });
}
function moveForm(b, kind) {
  const have = inBin(b), log = (bu, v, note, more) => { b.moves.push({ id: uid(), date: v.date || today(), at: Date.now(), bu: Math.round(bu), note: v.note || note, ...more }); keepBin(b); };
  const base = [{ k: "date", label: "Date", type: "date", value: today() }, { k: "note", label: "Note", value: "", full: true }];
  if (kind === "fill") form({
    title: `Add grain to ${b.name}`, intro: `${num(have)} bu in it now${b.cap ? `, room for ${num(Math.max(0, b.cap - have))} more` : ""}.`, submit: "Add grain",
    fields: [{ k: "bu", label: "Bushels", type: "number", required: true }, base[0], { k: "crop", label: "Crop", value: b.crop, required: true, list: allCrops() }, { k: "moist", label: "Moisture %", type: "number", value: b.moist, max: 60 }, base[1]],
    onSave: v => {
      if (!(v.bu > 0)) return "Enter how many bushels went in.";
      const crop = cropLabel(v.crop); if (have && b.crop && crop !== b.crop) return `This bin still holds ${b.crop}. Haul it out first, or correct the crop with Edit.`;
      b.crop = crop; b.moist = v.moist; log(v.bu, v, "Added");
    },
  });
  else if (kind === "haul") form({
    title: `Haul out of ${b.name}`, intro: `${num(have)} bu in it now.`, submit: "Haul out",
    fields: [{ k: "bu", label: "Bushels", type: "number", required: true }, ...base],
    onSave: v => { if (!(v.bu > 0)) return "Enter how many bushels came out."; if (v.bu > have) return `There are only ${num(have)} bu in this bin. Use Measure if that's wrong.`; log(-v.bu, v, "Hauled out"); },
  });
  else form({
    title: `Set what's in ${b.name}`, intro: b.dia ? "Enter the bushels, or the average depth of the leveled grain." : "Enter the bushels in the bin now. Add a diameter to the bin to go by grain depth instead.", submit: "Set amount",
    fields: [{ k: "bu", label: "Bushels", type: "number" }, ...(b.dia ? [{ k: "depth", label: "or grain depth (ft)", type: "number" }] : []), ...base],
    onSave: v => { const n = v.bu ?? (v.depth != null ? cylinder(b.dia, v.depth) : null); if (n == null) return "Enter bushels" + (b.dia ? " or a depth." : "."); log(Math.round(n) - have, v, "Measured", { set: Math.round(n) }); },
  });
}
function gearForm(g) {
  form({
    title: g ? `Edit ${g.name}` : "Add equipment",
    fields: [
      { k: "name", label: "Name", value: g?.name, required: true, full: true },
      { k: "kind", label: "Type", type: "select", options: KINDS, value: g?.kind || view.kind }, { k: "meter", label: "Reading", type: "select", options: [["hours", "Hours"], ["miles", "Miles"], ["", "None"]], value: g ? g.meter : view.kind === "Vehicles" ? "miles" : "hours" },
      { k: "model", label: "Make and model", value: g?.model }, { k: "year", label: "Year", type: "number", value: g?.year, min: 1900, max: THIS_YEAR + 2 },
      { k: "serial", label: "Serial number or VIN", value: g?.serial, full: true }, { k: "note", label: "Notes, such as filter numbers or oil type", value: g?.note, full: true },
    ],
    onSave: v => {
      if (D.gear.some(x => x !== g && x.name.toLowerCase() === v.name.toLowerCase())) return `${v.name} is already on the list.`;
      if (g) Object.assign(g, v); else D.gear.push({ id: uid(), ...v });
      view.kind = v.kind;
    },
    onDelete: g && (() => { D.gear = D.gear.filter(x => x !== g); D.svc = D.svc.filter(s => s.gearId !== g.id); view.gear = ""; }), deleteLabel: g && svcFor(g).length ? "Delete it and its log" : "Delete",
  });
  // Vehicles usually go by miles and the rest by hours, so a new piece follows its type.
  if (!g) dlg.querySelector("#f_kind").onchange = e => { dlg.querySelector("#f_meter").value = e.target.value === "Vehicles" ? "miles" : "hours"; };
}
function svcForm(g, s) {
  const meter = g?.meter;
  form({
    title: s ? `Edit service, ${g.name}` : g ? `Log service, ${g.name}` : "Log service",
    fields: [
      ...(g ? [] : [{ k: "gear", label: "Equipment", type: "select", full: true, options: [["", "Choose equipment"], ...[...D.gear].sort((a, b) => (b.kind === view.kind) - (a.kind === view.kind) || a.name.localeCompare(b.name)).map(x => [x.id, x.name])] }]),
      { k: "jobs", type: "html", html: `<div class="picks jobs">${JOBS.map(j => `<label><input type="checkbox" name="pick" value="${j}"${s?.jobs.includes(j) ? " checked" : ""}> ${j}</label>`).join("")}</div>` },
      { k: "work", label: "Repairs or other work", value: s?.work, full: true },
      { k: "date", label: "Date", type: "date", value: s?.date || today(), required: true }, ...(meter === "" && s?.reading == null ? [] : [{ k: "reading", label: meter ? cap1(meter) : "Hours or miles", type: "number", value: s?.reading }]),
      { k: "cost", label: "Cost ($)", type: "number", value: s?.cost }, { k: "by", label: "Done by", value: s?.by, list: [...new Set(D.svc.map(x => x.by).filter(Boolean))] },
      { k: "note", label: "Note, such as parts used", value: s?.note, full: true },
    ],
    onSave: (v, el) => {
      const jobs = [...el.querySelectorAll("[name=pick]:checked")].map(i => i.value), gearId = g?.id || v.gear;
      if (!gearId) return "Choose the equipment.";
      if (!jobs.length && !v.work) return "Check what was done, or describe it.";
      const n = { gearId, date: v.date, jobs, work: v.work, reading: v.reading ?? null, cost: v.cost, by: v.by, note: v.note };
      if (s) Object.assign(s, n); else D.svc.push({ id: uid(), at: Date.now(), ...n });
      view.kind = byId(D.gear, gearId).kind;
    },
    onDelete: s && (() => { D.svc = D.svc.filter(x => x !== s); }), deleteLabel: "Delete entry",
  });
}
function polForm(p) {
  const aph = c => avgYield(D.recs.filter(r => r.crop === c));
  const hint = ["Corn", "Soybeans"].filter(c => aph(c) != null).map(c => `${c} ${num(aph(c), 1)}`).join(", ");
  const last = D.pols.at(-1);
  form({
    title: p ? "Edit coverage" : "Add coverage",
    fields: [
      { k: "crop", label: "Crop", value: p?.crop, required: true, list: allCrops() }, { k: "year", label: "Crop year", type: "number", value: p?.year ?? last?.year ?? THIS_YEAR, required: true, min: 1990, max: THIS_YEAR + 2 },
      { k: "unit", label: "Unit, county or section (optional)", value: p?.unit, full: true },
      { k: "plan", label: "Plan", type: "select", options: Object.entries(PLANS), value: p?.plan || last?.plan || "RP" }, { k: "level", label: "Coverage level", type: "select", options: [50, 55, 60, 65, 70, 75, 80, 85].map(v => [v, v + "%"]), value: p?.level || last?.level || 75 },
      { k: "acres", label: "Insured acres", type: "number", value: p?.acres, required: true }, { k: "aph", label: "Approved yield (APH)", type: "number", value: p?.aph, required: true, hint: hint ? `Your records average: ${hint}. Use the APH on your policy.` : "" },
      { k: "proj", label: "Projected price ($/bu)", type: "number", value: p?.proj, required: true }, { k: "harv", label: "Harvest price ($/bu), once set", type: "number", value: p?.harv },
      { k: "prem", label: "Your premium ($/ac)", type: "number", value: p?.prem }, { k: "share", label: "Your share of the crop (%)", type: "number", value: p?.share ?? 100, max: 100 },
      { k: "yld", label: "This unit's yield (bu/ac), once harvested", type: "number", value: p?.yld, full: true, hint: "Leave blank to use the average of your harvest records for that crop and year." },
    ],
    onSave: v => {
      if (!(v.acres > 0 && v.aph > 0 && v.proj > 0)) return "Acres, approved yield and projected price all need to be more than zero.";
      const n = { ...v, crop: cropLabel(v.crop), level: +v.level, share: v.share ?? 100 };
      if (p) Object.assign(p, n); else D.pols.push({ id: uid(), ...n });
    },
    onDelete: p && (() => { D.pols = D.pols.filter(x => x !== p); }),
  });
}
function dateForm(d) {
  form({
    title: d ? "Edit date" : "Add date", intro: "It comes around every year on the same day.",
    fields: [{ k: "name", label: "What's due", value: d?.name, required: true, full: true }, { k: "date", label: "Date", type: "date", value: d ? nextDate(d.md).date : "", required: true }],
    onSave: v => { const n = { name: v.name, md: v.date.slice(5) }; if (d) Object.assign(d, n); else D.dates.push({ id: uid(), ...n }); },
    onDelete: d && (() => { D.dates = D.dates.filter(x => x !== d); }),
  });
}

// ---------- files ----------
function download(text, name, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function pick(accept, use) {
  const i = document.createElement("input"); i.type = "file"; i.accept = accept;
  i.onchange = async () => { if (i.files[0]) use(await i.files[0].text()); }; i.click();
}
function importCsv(text) {
  const rows = Papa.parse(text.trim(), { header: true, skipEmptyLines: true, transformHeader: h => h.trim().toLowerCase() }).data;
  const val = (r, ...names) => { const k = Object.keys(r).find(k => names.some(n => k === n || k.startsWith(n))); return k ? String(r[k]).trim() : ""; };
  const n = v => { const x = parseFloat(String(v).replace(/,/g, "")); return isFinite(x) ? x : null; };
  let added = 0, updated = 0, bad = 0;
  for (const row of rows) {
    const name = val(row, "field"), year = n(val(row, "year", "season", "crop year")), crop = cropLabel(val(row, "crop") === String(year) ? "" : row.crop ?? val(row, "commodity"));
    const acres = n(val(row, "acres", "area")), y = n(val(row, "yield")), bu = n(val(row, "bushels", "production", "bu")) ?? (y != null && acres ? y * acres : null);
    if (!name || !year || !crop || !(acres > 0) || !(bu > 0)) { bad++; continue; }
    const f = fieldNamed(name, acres, year);
    let r = D.recs.find(r => r.fieldId === f.id && r.year === year && r.crop === crop);
    if (r) updated++; else { added++; r = { id: uid(), fieldId: f.id, year, crop, harvDate: `${year}-10-31` }; D.recs.push(r); }
    Object.assign(r, { acres, harvAc: null, bu: Math.round(bu) }); markEdited(r, ["acres", "bu"]); r.harvDate ||= `${year}-10-31`;
  }
  view.importMsg = `${added} harvest${added === 1 ? "" : "s"} added${updated ? `, ${updated} replaced` : ""}.${bad ? ` ${bad} row${bad === 1 ? " was" : "s were"} skipped because the field, year, crop, acres or yield was missing.` : ""}`;
  save(); render();
}
function exportCsv() {
  const recs = D.recs.filter(r => yieldOf(r) != null).sort((a, b) => a.year - b.year || fieldName(a).localeCompare(fieldName(b)));
  download(Papa.unparse(recs.map(r => ({ field: fieldName(r), year: r.year, crop: r.crop, acres: yieldAc(r), yield: +yieldOf(r).toFixed(1), bushels: r.bu }))), "production-history.csv", "text/csv");
}
function restore(text) {
  let b; try { b = JSON.parse(text); } catch (e) { /* handled below */ }
  if (b?.app !== "farm-dashboard" || !b.farm || !["fields", "recs", "bins", "pols", "dates"].every(k => Array.isArray(b.farm[k]))) return form({ title: "That isn't a dashboard backup", intro: "Choose a file made with Save backup.", fields: [], submit: "OK", onSave: () => {} });
  form({
    title: "Restore this backup?", intro: `Saved ${esc(new Date(b.saved).toLocaleString())}, with ${b.farm.fields.length} fields, ${b.farm.recs.length} crop records, ${b.farm.water?.length || 0} irrigation entries, ${b.farm.bins.length} bins and ${b.farm.pols.length} insurance entries. It replaces everything on ${sync.state.signedIn ? "all your synced devices" : "this device"}, including Inputs.`, fields: [], submit: "Replace and restore",
    onSave: () => {
      D = Object.assign(blank(), b.farm); save();
      if (saveFailed) return "This browser wouldn't save the data. It may be in private mode or out of space.";
      if (b.inputs) localStorage.setItem("fpm-settings", JSON.stringify(b.inputs));
      location.reload();
    },
  });
}

// ---------- documents, kept on the server so every signed-in device can open them ----------
// Lists by where they're shown: with Insurance, or with soil tests on the History tab.
const docs = { insurance: { list: null, busy: "", error: "" }, soil: { list: null, busy: "", error: "" } };
const docsTab = () => ({ insurance: "insurance", history: "soil" })[tab()];
async function docCall(path, opts) {
  let r;
  try { r = await fetch("api/farm/files" + path, opts); } catch (e) { throw new Error("Can't reach the server."); }
  if (!r.ok) throw new Error((await r.text()) || "Can't reach the server.");
  return r.json();
}
const showDocs = () => { if (docsTab() && !dlg.open) render(); };
const sendDoc = (t, name, body) => docCall(`?tab=${t}&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
async function loadDocs(t) {
  const box = docs[t];
  if (!sync.state.signedIn) return;
  try { box.list = await docCall("?tab=" + t); box.error = ""; } catch (e) { box.error = e.message; }
  showDocs();
}
function addDoc(t) {
  const box = docs[t];
  const i = document.createElement("input"); i.type = "file"; i.accept = ".pdf,application/pdf,image/jpeg,image/png";
  i.onchange = async () => {
    const f = i.files[0];
    if (!f) return;
    if (f.size > 25e6) { box.error = "That file is over 25 MB."; return showDocs(); }
    box.busy = f.name; box.error = ""; showDocs();
    let failed = "";
    try { await sendDoc(t, f.name, f); } catch (e) { failed = e.message; }
    box.busy = ""; await loadDocs(t);
    if (failed) { box.error = failed; showDocs(); }
  };
  i.click();
}
function removeDoc(t, d) {
  form({
    title: "Delete this document?", intro: `${esc(d.name)} will be removed from every device. This can't be undone.`, submit: "Delete", fields: [],
    onSave: () => { docCall("/" + d.id, { method: "DELETE" }).then(() => { dlg.close(); loadDocs(t); }, e => { const box = dlg.querySelector(".err"); if (box) box.textContent = e.message; }); return "Deleting…"; },
  });
}
function docsCard(t, title, about) {
  const s = sync.state, box = docs[t], list = box.list || [];
  const body = !s.signedIn ? `<p class="note" style="margin:0">${s.ready ? "Sign in to sync on the Home page to keep documents here." : "Documents need syncing turned on, so they can be kept on the server."}</p>`
    : (box.busy ? `<p class="note" style="margin:0 0 8px">Saving ${esc(box.busy)}…</p>` : "") + (list.length ? `<ul class="dates">${list.map(d => `<li><span class="doc"><a href="api/farm/files/${esc(d.id)}" target="_blank" rel="noopener">${esc(d.name)}</a><br><span class="note">Added ${new Date(d.added).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}, ${d.size >= 1e6 ? num(d.size / 1e6, 1) + " MB" : num(Math.max(1, d.size / 1e3)) + " KB"}</span></span><button data-act="deldoc" data-tab="${t}" data-id="${esc(d.id)}" aria-label="Delete ${esc(d.name)}">Delete</button></li>`).join("")}</ul>`
      : box.busy ? "" : `<p class="note" style="margin:0">${box.list ? esc(about) : box.error ? "" : "Loading…"}</p>`);
  return `<div class="card"><div class="phead" style="margin:0 0 8px"><h2 style="margin:0">${title}</h2>${s.signedIn ? `<button data-act="adddoc" data-tab="${t}"${box.busy ? " disabled" : ""}>Add document</button>` : ""}</div>${box.error ? `<p class="bad" role="alert" style="margin:0 0 8px">${esc(box.error)}</p>` : ""}${body}</div>`;
}

// ---------- actions ----------
const byId = (list, id) => list.find(x => x.id === id);
const actions = {
  loc: locationForm,
  here: el => { el.disabled = true; el.textContent = "Finding you…"; navigator.geolocation.getCurrentPosition(p => { setLoc({ lat: +p.coords.latitude.toFixed(4), lon: +p.coords.longitude.toFixed(4), name: "Your location" }); save(); render(); }, () => { render(); locationForm(); }); },
  sync: el => deereSync(!!el.dataset.all), signin: signInForm, signout: signOutForm, syncnow: () => sync.now(),
  addrec: () => recForm(null), rec: el => recForm(byId(D.recs, el.dataset.id)),
  addhist: () => recForm(null, { title: "Add a harvest", year: THIS_YEAR }),
  setcrop: el => { const f = byId(D.fields, el.dataset.id); recForm(null, { title: `${f.name}, ${view.year}`, name: f.name, acres: f.acres, field: f }); },
  setfarmers: () => farmerForm(), names: el => namesForm(el.dataset.id), delfields: () => deleteForm(), undo: el => undoForm(byId(D.recs, el.dataset.id), el.dataset.what),
  till: el => opsForm("till", byId(D.fields, el.dataset.id)), spray: el => opsForm("spray", byId(D.fields, el.dataset.id)),
  planted: el => { const r = byId(D.recs, el.dataset.id); r.plantDate = today(); markEdited(r, ["plantDate"]); save(); render(); },
  harvested: el => recForm(byId(D.recs, el.dataset.id), { harvDate: today() }),
  water: el => waterForm(byId(D.pivots, el.dataset.id)), edwater: el => { const w = byId(D.water, el.dataset.id); waterForm(byId(D.pivots, w.pivot), w); },
  addpivot: () => pivotForm(null), pivot: el => pivotForm(byId(D.pivots, el.dataset.id)),
  yard: el => { view.yard = el.dataset.id; view.bin = ""; render(); },
  pick: el => pickBin(el), picklist: el => pickBin(el, true),
  addgear: () => gearForm(null), gearedit: el => gearForm(byId(D.gear, el.dataset.id)),
  kind: el => { view.kind = el.dataset.id; render(); page.querySelector('.kinds [aria-pressed=true]').focus({ preventScroll: true }); },
  gear: el => { view.gear = el.dataset.id; render(); scrollTo(0, 0); }, gearall: () => { view.gear = ""; render(); scrollTo(0, 0); },
  logsvc: el => svcForm(byId(D.gear, el.dataset.id)), edsvc: el => { const s = byId(D.svc, el.dataset.id); svcForm(byId(D.gear, s.gearId), s); },
  addbin: () => binForm(null), bin: el => binForm(findBin(el.dataset.id)),
  fill: el => moveForm(findBin(el.dataset.id), "fill"), haul: el => moveForm(findBin(el.dataset.id), "haul"), measure: el => moveForm(findBin(el.dataset.id), "measure"),
  adddoc: el => addDoc(el.dataset.tab), deldoc: el => removeDoc(el.dataset.tab, byId(docs[el.dataset.tab].list, el.dataset.id)),
  addpol: () => polForm(null), pol: el => polForm(byId(D.pols, el.dataset.id)),
  adddate: () => dateForm(null), date: el => dateForm(byId(D.dates, el.dataset.id)),
  import: () => pick(".csv,text/csv", importCsv), export: exportCsv,
  backup: () => download(JSON.stringify({ app: "farm-dashboard", saved: new Date().toISOString(), farm: D, inputs: JSON.parse(localStorage.getItem("fpm-settings") || "null") }), `farm-backup-${today()}.json`, "application/json"),
  restore: () => pick(".json,application/json", restore),
};
// Shows a bin's details, keeping keyboard focus on what was used and bringing the details into view.
function pickBin(el, fromList) {
  const { act, id } = el.dataset;
  view.bin = id; render();
  page.querySelector(`[data-act="${act}"][data-id="${id}"]`)?.focus({ preventScroll: true });
  $("binPanel").scrollIntoView({ block: fromList ? "center" : "nearest", behavior: "smooth" });
}
page.addEventListener("click", e => { const el = e.target.closest("button[data-act], g[data-act]"); if (el) actions[el.dataset.act]?.(el); });
page.addEventListener("keydown", e => { const el = e.target.closest("g[data-act]"); if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); actions[el.dataset.act]?.(el); } });
page.addEventListener("change", e => {
  const el = e.target;
  if (el.dataset.act === "year") view.year = +el.value; else if (el.dataset.act === "crop") view.crop = el.value; else if (el.dataset.act === "sort") { view.sort = el.value; try { localStorage.setItem("farm-sort", el.value); } catch (e) { /* lasts until the page closes */ } } else if (el.dataset.act === "org") { D.org = el.value; save(); } else return;
  render();
});

const { yields } = pages; delete pages.yields;
const history = HistoryTabs({ today, esc, num, kpi, empty, columns, uid, form, page, fieldNamed, getJSON, yields, pick, save, docs: docs.soil, sendDoc, loadDocs, docsCard, signedIn: () => sync.state.signedIn, data: () => D, showing: () => tab() === "history" && !dlg.open, render: () => render() });

// ---------- Field profit: Fields and Total costs (fields.js) ----------
Object.assign(pages, FieldCosts({ esc, num, usd, uid, kpi, empty, form, page, fieldsIn, fieldNamed, setFarmer, data: () => D, save, render: () => render() }));

// ---------- Fertilizer (fertilizer.js) ----------
const fert = FertilizerTab({ esc, usd, kpi, empty, uid, form, page, pick, download, fieldsIn, fieldNamed, data: () => D, save, render: () => render() });
Object.assign(pages, fert.pages);

// ---------- routing ----------
const tab = () => { const h = location.hash.slice(1); return pages[h] ? h : h === "map" || h === "inputs" ? "" : "home"; };
function render() {
  const t = tab();
  page.hidden = !t;
  const typing = document.activeElement?.dataset?.pi, rate = document.activeElement?.dataset?.fi; // syncing can redraw the page while a number is being typed
  if (t) page.innerHTML = (saveFailed ? `<div class="msg" style="margin:0 0 14px">This browser isn't saving your changes. It may be in private mode or out of space.</div>` : "") + pages[t]();
  if (typing) [...page.querySelectorAll("[data-pi]")].find(e => e.dataset.pi === typing)?.focus({ preventScroll: true });
  if (rate) [...page.querySelectorAll("[data-fi]")].find(e => e.dataset.fi === rate)?.focus({ preventScroll: true });
  Sky.mount(page);
  $("ftip").style.display = "none";
}
function go() {
  const h = location.hash.slice(1) || "home", t = tab();
  for (const a of $("tabbar").children) {
    const on = a.hash === "#" + (t || h) || a.dataset.also?.split(" ").includes(h);
    if (on) { a.setAttribute("aria-current", "page"); a.scrollIntoView({ block: "nearest", inline: "center" }); } else a.removeAttribute("aria-current");
  }
  view.importMsg = ""; view.gear = ""; if (!view.syncing) view.syncMsg = "";
  if (dlg.open) dlg.close();
  render(); scrollTo(0, 0);
  if (["home", "weather", "irrigation"].includes(t)) loadWeather();
  if (docsTab()) loadDocs(docsTab());
}
addEventListener("hashchange", go);
document.addEventListener("visibilitychange", () => { if (!document.hidden && ["home", "weather", "irrigation"].includes(tab())) loadWeather(); });
// Another tab of this browser saved something: pick it up so this tab doesn't write over it.
addEventListener("storage", e => { if (e.key === KEY && e.newValue && !dlg.open) { load(); render(); } if (e.key === "fpm-settings" && e.newValue) { window.fieldProfit?.set(JSON.parse(e.newValue)); if (["fields", "totals"].includes(tab()) && !dlg.open) render(); } });
go(); deereInit(); sync.init();
})();
