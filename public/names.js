// Renaming fields, and combining two entries for the same ground. On a field:
//   nameSet = named here, so John Deere updates leave the name alone; legal = its legal description;
//   aka = other names it has had or has on reports; was = ids of the fields combined into it;
//   jd = its John Deere field, and jds = [{ id, add }] any more it covers. add means a separate piece of ground, whose
//   acres count on top; without it, the John Deere field is the same ground listed twice.
"use strict";
(root => {
const norm = s => String(s || "").trim().toLowerCase();
const looksLegal = s => /\b(s|sec\.?\s*)?\d{1,2}\s*[-\s]\s*t?\d{2,3}n?\s*[-\s]\s*(r?\d{2,3})/i.test(s || "");
const byName = (fields, name) => fields.find(f => norm(f.name) === norm(name)) || fields.find(f => f.aka?.some(a => norm(a) === norm(name)));
const known = (f, names) => { const l = [...new Set([...(f.aka || []), ...names])].filter(n => n && norm(n) !== norm(f.name)); if (l.length) f.aka = l; else delete f.aka; };

function rename(fields, f, name) {
  if (f.name === name) return;
  const old = f.name;
  f.name = name; f.nameSet = true; known(f, [old]);
  if (!f.legal && looksLegal(old)) f.legal = old;
  for (const o of fields) if (o !== f && o.aka) o.aka = o.aka.filter(a => norm(a) !== norm(name)); // the name means this field now
}

const byJd = (fields, id) => fields.find(f => f.jd === id) || fields.find(f => f.jds?.some(j => j.id === id));
const total = (a, b) => a == null && b == null ? null : Math.round(((+a || 0) + (+b || 0)) * 100) / 100;
const latest = (a, b) => (a || "") > (b || "") ? a : b;

// Adds one piece's crop record to another's. A date without acres means the whole piece was done.
function addRec(to, r) {
  const done = (x, date, ac) => x[date] ? x[ac] || x.acres : null;
  const plantAc = total(done(to, "plantDate", "plantAc"), done(r, "plantDate", "plantAc")), harvAc = total(done(to, "harvDate", "harvAc"), done(r, "harvDate", "harvAc"));
  // Numbers that John Deere doesn't have must survive its next update.
  const own = x => x.src === "jd" ? x.edits || [] : ["acres", "plantDate", "plantAc", "harvDate", "harvAc", "bu"].filter(k => x[k]), edits = to.src === "jd" || r.src === "jd" ? [...new Set([...own(to), ...own(r)])] : to.edits;
  Object.assign(to, { acres: total(to.acres, r.acres), plantDate: latest(to.plantDate, r.plantDate), plantAc, harvDate: latest(to.harvDate, r.harvDate), harvAc, bu: total(to.bu, r.bu) });
  if (r.src === "jd") to.src = "jd";
  if (edits?.length) to.edits = edits;
}

// Moves everything from one field to another. mode "add": two pieces become one field, so acres and bushels add up.
// Otherwise it's the same ground: what the kept field already has for a year wins, and gaps are filled.
function combine(farm, fromId, toId, mode) {
  const to = farm.fields.find(f => f.id === toId), from = farm.fields.find(f => f.id === fromId), add = mode === "add";
  if (!to || fromId === toId) return;
  if (add && farm.plans) { // acres typed on the Fields page add up too, when both pieces are in the same crop
    const acres = (f, y) => farm.recs.filter(r => r.fieldId === f.id && r.year === y).reduce((a, r) => a + (+r.acres || 0), 0) || f.acres || 0;
    for (const y of new Set(farm.plans.filter(p => p.fieldId === fromId || p.fieldId === toId).map(p => p.year))) {
      const [a, b] = [[toId, to], [fromId, from]].map(([id, f]) => ({ f, p: farm.plans.find(p => p.fieldId === id && p.year === y) }));
      if (!b.f || (a.p?.acres == null && b.p?.acres == null) || (a.p?.crop && b.p?.crop && a.p.crop !== b.p.crop)) continue;
      const sum = total(a.p?.acres ?? acres(a.f, y), b.p?.acres ?? acres(b.f, y)); if (a.p) a.p.acres = sum; if (b.p) b.p.acres = sum;
    }
  }
  const mine = l => (l || []).filter(x => x.fieldId === toId), move = x => ({ ...x, fieldId: toId });
  farm.recs = (farm.recs || []).flatMap(r => {
    if (r.fieldId !== fromId) return [r];
    const same = mine(farm.recs).find(o => o.year === r.year && o.crop === r.crop);
    if (!same) return [move(r)];
    if (add) { addRec(same, r); return []; }
    for (const k in r) if (same[k] == null || same[k] === "") same[k] = r[k];
    return [];
  });
  if (farm.ops) farm.ops = farm.ops.flatMap(o => o.fieldId !== fromId ? [o] : mine(farm.ops).some(x => x.year === o.year && x.kind === o.kind && x.what === o.what) ? [] : [{ ...move(o), id: [toId, o.year, o.kind, o.what].join("_") }]);
  if (farm.plans) {
    const used = p => mine(farm.plans).find(x => x.year === p.year), given = farm.plans.filter(p => p.fieldId === fromId && p.crop && used(p) && !used(p).crop).map(p => p.year);
    farm.plans = farm.plans.flatMap(p => p.fieldId === toId && given.includes(p.year) ? [] : p.fieldId !== fromId ? [p] : used(p) && !given.includes(p.year) ? [] : [{ ...move(p), id: `${toId}_${p.year}` }]);
  }
  if (farm.ferts) farm.ferts = farm.ferts.flatMap(p => p.fieldId !== fromId ? [p] : mine(farm.ferts).some(x => x.year === p.year) ? [] : [{ ...move(p), id: `${toId}_${p.year}` }]);
  if (farm.soil) farm.soil = farm.soil.map(t => t.fieldId === fromId ? move(t) : t);
  to.was = [...new Set([...(to.was || []), fromId, ...(from?.was || [])])].filter(id => id !== toId);
  if (!from) return;
  const more = [...(to.jds || []), ...(from.jds || [])];
  if (!to.jd) { if (from.jd) to.jd = from.jd; } else if (from.jd) more.push({ id: from.jd, add });
  const jds = more.filter((j, i) => j.id !== to.jd && more.findIndex(x => x.id === j.id) === i); if (jds.length) to.jds = jds;
  if (add) to.acres = total(to.acres, from.acres); else if (!to.acres && from.acres) to.acres = from.acres;
  if (from.farmer && !to.farmer) { to.farmer = from.farmer; to.farmerSet = from.farmerSet; }
  if (to.hidden && !from.hidden) to.hidden = false;
  const legal = to.legal || from.legal || (looksLegal(from.name) ? from.name : ""); if (legal) to.legal = legal;
  known(to, [from.name, ...(from.aka || [])]);
  farm.fields = farm.fields.filter(f => f !== from);
}

// John Deere's planting and harvest entries for a field that covers several John Deere fields.
// lists: [{ add, acres, ops }], its main one first. On the same ground, two halves of one job add up, but when together
// they come to more than the field holds it's one job logged twice, and only the fuller list counts.
function poolOps(lists, acres) {
  const sum = l => l.reduce((a, o) => a + (+o.acres || 0), 0), key = o => [o.type, o.crop, o.season].join("|");
  let out = [];
  for (const { add, ops } of lists) for (const k of new Set(ops.map(key))) {
    const mine = ops.filter(o => key(o) === k), have = add ? [] : out.filter(o => !o.piece && key(o) === k);
    if (have.length && !(acres && sum(have) + sum(mine) <= acres * 1.05)) { if (sum(mine) <= sum(have)) continue; out = out.filter(o => !have.includes(o)); }
    out.push(...mine.map(o => add ? { ...o, piece: true } : o));
  }
  return out;
}

// Years in which both fields have their own inputs, so that one set has to go.
function planClash(farm, fromId, toId) {
  const plans = id => (farm.plans || []).filter(p => p.fieldId === id && p.crop);
  return plans(fromId).flatMap(p => { const o = plans(toId).find(o => o.year === p.year); return o && (o.crop !== p.crop || JSON.stringify(o.adj || {}) !== JSON.stringify(p.adj || {})) ? [{ year: p.year, drop: p.crop, keep: o.crop }] : []; });
}

// wanted: { field id: new name }. Fields that end up with the same name are the same ground: joins lists [from, to].
function planNames(fields, wanted) {
  const live = fields.filter(f => !f.gone), groups = new Map(), renames = [], joins = [];
  for (const f of live) { const n = norm(wanted[f.id] ?? f.name); groups.set(n, [...(groups.get(n) || []), f]); }
  for (const f of live) if (wanted[f.id] && wanted[f.id] !== f.name) renames.push([f, wanted[f.id]]);
  const changed = new Set(renames.map(r => r[0]));
  for (const g of groups.values()) {
    if (g.length < 2 || !g.some(f => changed.has(f))) continue;
    const keep = g.find(f => !changed.has(f)) || g.find(f => f.jd) || g[0];
    for (const f of g) if (f !== keep) joins.push([f, keep]);
  }
  const joined = new Set(joins.map(j => j[0]));
  return { renames: renames.filter(r => !joined.has(r[0])), joins };
}
Object.assign(root, { FieldNames: { looksLegal, byName, byJd, known, rename, combine, poolOps, planClash, planNames } });
if (typeof module !== "undefined") module.exports = root.FieldNames;
})(typeof window === "undefined" ? globalThis : window);
