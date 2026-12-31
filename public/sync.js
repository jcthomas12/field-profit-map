// Keeps the dashboard's data matched across devices through /api/farm.
// Each device works from its own copy. To sync, it compares that copy and the server's with the version both last
// agreed on ("base"), combines the two sets of changes, and saves the result. If another device saved first, the
// server refuses and this device merges again, so changes made on two devices (or offline) aren't lost.
"use strict";
(root => {
const names = root.FieldNames || require("./names.js");
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isList = v => Array.isArray(v) && v.every(x => isObj(x) && x.id != null);
const text = v => JSON.stringify(v, (k, x) => isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x);
const same = (a, b) => text(a) === text(b);

// base, mine, theirs -> combined. When both sides changed the very same value, this device's wins,
// except that an edit beats a deletion, and that a device joining for the first time (no base) takes the synced value.
function merge(base, mine, theirs) {
  if (same(mine, theirs) || same(base, mine)) return theirs;
  if (same(base, theirs)) return mine;
  if (mine === undefined) return theirs;
  if (theirs === undefined) return mine;
  if (isObj(mine) && isObj(theirs)) {
    const out = {}, b = isObj(base) ? base : {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const v = merge(b[k], mine[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (isList(mine) && isList(theirs)) {
    const by = l => new Map((Array.isArray(l) ? l : []).map(x => [x.id, x])), b = by(base), m = by(mine), t = by(theirs);
    return [...new Set([...t.keys(), ...m.keys()])].map(id => merge(b.get(id), m.get(id), t.get(id))).filter(x => x !== undefined);
  }
  return base === undefined && theirs !== null && theirs !== "" ? theirs : mine;
}

// Two devices that each pulled the same John Deere fields gave them different ids. Fold those together,
// always keeping the lower id so that every device ends up with the same answer.
function tidy(data) {
  // Fields combined on one device while another device still had them, or added something to them.
  for (const f of [...data.farm.fields].sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (!data.farm.fields.includes(f)) continue;
    for (let i = 0; i < (f.was?.length || 0); i++) {
      const id = f.was[i], used = l => l?.some(x => x.fieldId === id);
      if (data.farm.fields.some(x => x.id === id) || used(data.farm.recs) || used(data.farm.ops) || used(data.farm.plans) || used(data.farm.soil) || used(data.farm.ferts)) names.combine(data.farm, id, f.id);
    }
  }
  // A John Deere field that another device pulled on its own, after it was combined here.
  for (const f of data.farm.fields.filter(f => f.jds)) for (const j of f.jds) {
    const x = data.farm.fields.includes(f) && data.farm.fields.find(x => x !== f && x.jd === j.id);
    if (x) names.combine(data.farm, x.id, f.id);
  }
  const farm = data.farm, moved = new Map(), fields = new Map();
  for (const f of [...farm.fields].sort((a, b) => a.id < b.id ? -1 : 1)) {
    const key = f.jd ? "jd:" + f.jd : "name:" + f.name.trim().toLowerCase(), first = fields.get(key);
    if (!first) { fields.set(key, f); continue; }
    moved.set(f.id, first.id);
    if (f.nameSet && !first.nameSet) { const old = first.name; first.name = f.name; first.nameSet = true; names.known(first, [old]); }
    if (f.legal && !first.legal) first.legal = f.legal;
    if (f.aka) names.known(first, f.aka);
    if (f.jds && !first.jds) first.jds = f.jds;
    if (f.farmer && (!first.farmer || (f.farmerSet && !first.farmerSet))) { first.farmer = f.farmer; first.farmerSet = f.farmerSet; }
  }
  if (moved.size) farm.fields = farm.fields.filter(f => !moved.has(f.id));
  if (moved.size && farm.ops) {
    const seen = new Set();
    farm.ops = farm.ops.map(o => moved.has(o.fieldId) ? { ...o, fieldId: moved.get(o.fieldId) } : o)
      .filter(o => { const k = [o.fieldId, o.year, o.kind, o.what].join("_"); if (seen.has(k)) return false; seen.add(k); o.id = k; return true; });
  }
  if (moved.size && farm.soil) farm.soil = farm.soil.map(t => moved.has(t.fieldId) ? { ...t, fieldId: moved.get(t.fieldId) } : t);
  if (moved.size) for (const list of ["plans", "ferts"]) if (farm[list]) {
    const has = new Set();
    farm[list] = farm[list].map(p => moved.has(p.fieldId) ? { ...p, fieldId: moved.get(p.fieldId) } : p)
      .filter(p => { const k = p.fieldId + "_" + p.year; if (has.has(k)) return false; has.add(k); p.id = k; return true; });
  }
  const recs = new Map();
  for (const r of [...farm.recs].sort((a, b) => a.id < b.id ? -1 : 1)) {
    r.fieldId = moved.get(r.fieldId) || r.fieldId;
    const key = [r.fieldId, r.year, r.crop].join("|"), first = recs.get(key);
    if (!first) { recs.set(key, r); continue; }
    // Same field, crop and year twice: fill gaps, and let numbers entered by hand win.
    for (const k in r) if (k !== "id" && k !== "edits" && (first[k] == null || first[k] === "" || (r.edits?.includes(k) && !first.edits?.includes(k)))) first[k] = r[k];
    if (r.edits) first.edits = [...new Set([...(first.edits || []), ...r.edits])];
  }
  if (recs.size < farm.recs.length) { const keep = new Set(recs.values()); farm.recs = farm.recs.filter(r => keep.has(r)); }
  return data;
}

// Bushels in a bin: its log replayed in order. A bin can't go below empty, and a measurement (set) replaces whatever
// the log added up to by then, so taking an earlier entry back out doesn't disturb a later measurement.
const binLevel = moves => [...moves].sort((a, b) => (a.at || 0) - (b.at || 0)).reduce((n, m) => Math.max(0, m.set ?? n + (m.bu || 0)), 0);

const KEY = "farm-sync"; // { version, base } as last agreed with the server
function FarmSync({ get, set, busy, onStatus }) {
  const state = { ready: false, signedIn: false, at: 0, error: "" };
  let agreed = { version: 0, base: undefined }, active = false, running = false, again = false, timer = 0;
  const loadAgreed = () => { try { agreed = JSON.parse(localStorage.getItem(KEY)) || agreed; } catch (e) { /* first sync */ } };
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(agreed)); } catch (e) { /* merges from scratch next time */ } };
  const call = async (path, method = "GET", body) => {
    let r;
    try { r = await fetch("api/farm/" + path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) }); }
    catch (e) { throw new Error("Can't reach the server."); }
    if (!r.ok) throw Object.assign(new Error((await r.text()) || "Can't reach the server."), { status: r.status });
    return r.json();
  };
  const later = ms => { clearTimeout(timer); timer = setTimeout(run, ms); };

  async function run() {
    if (!active) return;
    if (running) { again = true; return; }
    if (busy()) return later(1500);
    running = true;
    const before = state.error;
    try {
      for (let tries = 0; tries < 6; tries++) {
        const got = await call("data?have=" + agreed.version);
        if (busy()) { again = true; break; }
        const theirs = got.same ? agreed.base : got.data ?? undefined, mine = get();
        const all = theirs ? tidy(JSON.parse(JSON.stringify(merge(agreed.base, mine, theirs)))) : mine;
        if (!same(all, mine)) set(JSON.parse(JSON.stringify(all))); // a copy, so later edits can't leak into the base
        if (theirs) { agreed = { version: got.version, base: theirs }; keep(); }
        if (theirs && same(all, theirs)) break;
        try { agreed = { version: (await call("data", "PUT", { version: got.version, data: all })).version, base: all }; keep(); break; }
        catch (e) { if (e.status !== 409) throw e; } // another device saved first: merge with it and try again
      }
      state.error = ""; state.at = Date.now();
    } catch (e) {
      if (e.status === 401) { active = false; state.signedIn = false; state.error = ""; } else state.error = e.message;
    }
    running = false;
    if (state.error !== before || !state.signedIn || Date.now() - state.shown > 60000 || !state.shown) { state.shown = Date.now(); onStatus(); }
    later(again ? 1000 : state.error ? 30000 : 60000); again = false;
    if (document.hidden) clearTimeout(timer);
  }

  document.addEventListener("visibilitychange", () => { if (active) run(); });
  addEventListener("online", () => { if (active) run(); });
  addEventListener("inputs-saved", () => { if (active) later(2000); });
  // Another tab synced: use what it agreed with the server.
  addEventListener("storage", e => { if (e.key === KEY && e.newValue) loadAgreed(); });

  return {
    state, same,
    async init() {
      try { Object.assign(state, await call("status")); } catch (e) { return; }
      if (state.signedIn) { loadAgreed(); active = true; run(); }
      onStatus();
    },
    changed() { if (active) later(1500); },
    // Returns what's already synced, if anything. Nothing on this device changes until start().
    async signIn(passcode) { await call("login", "POST", { passcode }); state.joining = await call("data"); return state.joining.data; },
    start(keepInputs) {
      // Joining: with no base, everything on both sides is kept.
      agreed = { version: 0, base: undefined };
      if (keepInputs && state.joining?.data) agreed.base = { inputs: state.joining.data.inputs };
      state.joining = null; state.signedIn = true; state.shown = 0; active = true; run();
    },
    now() { state.shown = 0; run(); },
    async signOut() { await call("logout", "POST"); active = false; clearTimeout(timer); state.signedIn = false; state.at = 0; localStorage.removeItem(KEY); agreed = { version: 0, base: undefined }; },
  };
}
Object.assign(root, { FarmSync, binLevel });
if (typeof module !== "undefined") module.exports = { merge, tidy, same, binLevel };
})(typeof window === "undefined" ? globalThis : window);
