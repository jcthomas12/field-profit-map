// Renaming fields, and combining two entries for the same ground. On a field:
//   nameSet = named here, so John Deere updates leave the name alone; legal = its legal description;
//   aka = other names it has had or has on reports; was = ids of the fields combined into it.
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

// Moves everything from one field to another. What the kept field already has for a year wins; gaps are filled.
function combine(farm, fromId, toId) {
  const to = farm.fields.find(f => f.id === toId), from = farm.fields.find(f => f.id === fromId);
  if (!to || fromId === toId) return;
  const mine = l => (l || []).filter(x => x.fieldId === toId), move = x => ({ ...x, fieldId: toId });
  farm.recs = (farm.recs || []).flatMap(r => {
    if (r.fieldId !== fromId) return [r];
    const same = mine(farm.recs).find(o => o.year === r.year && o.crop === r.crop);
    if (!same) return [move(r)];
    for (const k in r) if (same[k] == null || same[k] === "") same[k] = r[k];
    return [];
  });
  if (farm.ops) farm.ops = farm.ops.flatMap(o => o.fieldId !== fromId ? [o] : mine(farm.ops).some(x => x.year === o.year && x.kind === o.kind && x.what === o.what) ? [] : [{ ...move(o), id: [toId, o.year, o.kind, o.what].join("_") }]);
  if (farm.plans) {
    const used = p => mine(farm.plans).find(x => x.year === p.year), given = farm.plans.filter(p => p.fieldId === fromId && p.crop && used(p) && !used(p).crop).map(p => p.year);
    farm.plans = farm.plans.flatMap(p => p.fieldId === toId && given.includes(p.year) ? [] : p.fieldId !== fromId ? [p] : used(p) && !given.includes(p.year) ? [] : [{ ...move(p), id: `${toId}_${p.year}` }]);
  }
  if (farm.soil) farm.soil = farm.soil.map(t => t.fieldId === fromId ? move(t) : t);
  to.was = [...new Set([...(to.was || []), fromId, ...(from?.was || [])])].filter(id => id !== toId);
  if (!from) return;
  if (!to.jd && from.jd) to.jd = from.jd;
  if (!to.acres && from.acres) to.acres = from.acres;
  if (from.farmer && !to.farmer) { to.farmer = from.farmer; to.farmerSet = from.farmerSet; }
  if (to.hidden && !from.hidden) to.hidden = false;
  const legal = to.legal || from.legal || (looksLegal(from.name) ? from.name : ""); if (legal) to.legal = legal;
  known(to, [from.name, ...(from.aka || [])]);
  farm.fields = farm.fields.filter(f => f !== from);
}

// wanted: { field id: new name }. Fields that end up with the same name are the same ground: joins lists [from, to].
function planNames(fields, wanted) {
  const live = fields.filter(f => !f.gone), groups = new Map(), renames = [], joins = [];
  for (const f of live) { const n = norm(wanted[f.id] ?? f.name); groups.set(n, [...(groups.get(n) || []), f]); }
  for (const f of live) if (wanted[f.id] && wanted[f.id] !== f.name) renames.push([f, wanted[f.id]]);
  const changed = new Set(renames.map(r => r[0]));
  for (const g of groups.values()) {
    if (g.length < 2 || !g.some(f => changed.has(f))) continue;
    if (g.filter(f => f.jd).length > 1) return { error: `${g.map(f => f.name).join(" and ")} are separate fields in John Deere, so they can't share a name here.` };
    const keep = g.find(f => !changed.has(f)) || g.find(f => f.jd) || g[0];
    for (const f of g) if (f !== keep) joins.push([f, keep]);
  }
  const joined = new Set(joins.map(j => j[0]));
  return { renames: renames.filter(r => !joined.has(r[0])), joins };
}
Object.assign(root, { FieldNames: { looksLegal, byName, known, rename, combine, planNames } });
if (typeof module !== "undefined") module.exports = root.FieldNames;
})(typeof window === "undefined" ? globalThis : window);
