"use strict";
const test = require("node:test"), assert = require("node:assert");
const N = require("../public/names.js"), { tidy } = require("../public/sync.js");

test("legal descriptions are told apart from farm names", () => {
  for (const s of ["S23 T152 79", "S4 T153 78NW", "31 - 154 - 78 SW 80", "S24 T152 79W"]) assert.ok(N.looksLegal(s), s);
  for (const s of ["Degenstein NW", "Jon's 80", "Quaids 40", "Home 2026", "Section 12"]) assert.ok(!N.looksLegal(s), s);
});
test("a renamed field is still found by its old name, until another field takes that name", () => {
  const a = { id: "a", name: "S23 T152 79" }, b = { id: "b", name: "River" }, l = [a, b];
  N.rename(l, a, "Home");
  assert.deepEqual(a, { id: "a", name: "Home", nameSet: true, aka: ["S23 T152 79"], legal: "S23 T152 79" });
  assert.equal(N.byName(l, "s23 t152 79"), a);
  N.rename(l, b, "S23 T152 79"); assert.equal(N.byName(l, "S23 T152 79"), b);
});
test("names that match mean combining, and swapped names don't", () => {
  const f = [{ id: "a", name: "A" }, { id: "b", name: "B", jd: "1" }, { id: "c", name: "C", jd: "2" }];
  const p = N.planNames(f, { a: "b" }); assert.deepEqual(p.joins.map(j => j.map(x => x.id)), [["a", "b"]]); assert.equal(p.renames.length, 0);
  assert.equal(N.planNames(f, { a: "B", b: "A" }).joins.length, 0);
  assert.deepEqual(N.planNames(f, { b: "C" }).joins.map(j => j.map(x => x.id)), [["b", "c"]]);
  assert.deepEqual(N.planNames(f, { a: "New", b: "New" }).joins.map(j => j.map(x => x.id)), [["a", "b"]]);
});
const farm = () => ({
  fields: [{ id: "k", name: "Home", jd: "7" }, { id: "x", name: "S23 T152 79", acres: 103, farmer: "Pat" }],
  recs: [{ id: "1", fieldId: "k", year: 2026, crop: "Corn", bu: 5, plantDate: "" }, { id: "2", fieldId: "x", year: 2026, crop: "Corn", bu: 9, plantDate: "2026-05-01" }, { id: "3", fieldId: "x", year: 2025, crop: "Wheat", bu: 4 }],
  ops: [{ id: "x_2026_till_Rolling", fieldId: "x", year: 2026, kind: "till", what: "Rolling" }],
  plans: [{ id: "k_2026", fieldId: "k", year: 2026, crop: "", adj: {} }, { id: "x_2026", fieldId: "x", year: 2026, crop: "corn", adj: { corn: 1 } }],
  soil: [{ id: "s", fieldId: "x", date: "2026-04-26", n: 10 }],
});
test("combining moves everything over and keeps the kept field's numbers", () => {
  const d = farm(); N.combine(d, "x", "k");
  assert.deepEqual(d.fields, [{ id: "k", name: "Home", jd: "7", was: ["x"], acres: 103, farmer: "Pat", farmerSet: undefined, legal: "S23 T152 79", aka: ["S23 T152 79"] }]);
  assert.deepEqual(d.recs, [{ id: "1", fieldId: "k", year: 2026, crop: "Corn", bu: 5, plantDate: "2026-05-01" }, { id: "3", fieldId: "k", year: 2025, crop: "Wheat", bu: 4 }]);
  assert.equal(d.ops[0].id, "k_2026_till_Rolling");
  assert.deepEqual(d.plans, [{ id: "k_2026", fieldId: "k", year: 2026, crop: "corn", adj: { corn: 1 } }]);
  assert.equal(d.soil[0].fieldId, "k");
});
test("something another device added to a combined field follows it", () => {
  const d = farm(); N.combine(d, "x", "k");
  d.soil.push({ id: "late", fieldId: "x", date: "2025-04-11", n: 4 }); tidy({ farm: d });
  assert.ok(d.soil.every(t => t.fieldId === "k"));
  const e = farm(); e.fields[0].was = ["x"]; e.fields[1].was = ["k"]; tidy({ farm: e }); // combined both ways on two devices
  assert.deepEqual(e.fields.map(f => f.id), ["k"]); assert.ok(e.soil.every(t => t.fieldId === "k"));
});

const two = () => ({
  fields: [{ id: "k", name: "Section 4", jd: "7", acres: 300 }, { id: "x", name: "Section 4 quarter", jd: "8", acres: 120 }],
  recs: [{ id: "1", fieldId: "k", year: 2026, crop: "Corn", acres: 300, plantDate: "2026-05-01", plantAc: 298, harvDate: "2026-10-01", harvAc: 298, bu: 50000, src: "jd" },
    { id: "2", fieldId: "x", year: 2026, crop: "Corn", acres: 120, plantDate: "2026-05-03", plantAc: 119, harvDate: "", harvAc: null, bu: null, src: "jd" }],
  ops: [], soil: [], plans: [{ id: "k_2026", fieldId: "k", year: 2026, crop: "corn", acres: null }, { id: "x_2026", fieldId: "x", year: 2026, crop: "corn", acres: 118 }],
});
test("two John Deere pieces add up; the same ground listed twice doesn't", () => {
  const d = two(); N.combine(d, "x", "k", "add");
  assert.equal(d.fields[0].acres, 420); assert.deepEqual(d.fields[0].jds, [{ id: "8", add: true }]); assert.equal(N.byJd(d.fields, "8").id, "k");
  assert.deepEqual(d.recs, [{ id: "1", fieldId: "k", year: 2026, crop: "Corn", acres: 420, plantDate: "2026-05-03", plantAc: 417, harvDate: "2026-10-01", harvAc: 298, bu: 50000, src: "jd" }]);
  assert.equal(d.plans.length, 1); assert.equal(d.plans[0].acres, 418);
  const e = two(); N.combine(e, "x", "k", "same");
  assert.equal(e.fields[0].acres, 300); assert.equal(e.recs[0].bu, 50000); assert.equal(e.recs[0].acres, 300); assert.deepEqual(e.fields[0].jds, [{ id: "8", add: false }]);
});
test("a combined John Deere field pulled again on another device folds in without adding twice", () => {
  const d = two(); N.combine(d, "x", "k", "add");
  d.fields.push({ id: "a", name: "Section 4 quarter", jd: "8", acres: 120 }); d.recs.push({ id: "9", fieldId: "a", year: 2026, crop: "Corn", acres: 120, plantAc: 119 });
  tidy({ farm: d });
  assert.equal(d.fields.length, 1); assert.equal(d.fields[0].acres, 420); assert.deepEqual(d.fields[0].jds, [{ id: "8", add: true }]); assert.equal(d.recs.length, 1); assert.equal(d.recs[0].acres, 420);
});
test("John Deere entries: pieces add up, halves of a job add up, a job logged twice counts once", () => {
  const op = (type, acres) => ({ type, crop: "Corn", season: 2026, acres }), ac = l => l.reduce((a, o) => a + o.acres, 0);
  assert.equal(ac(N.poolOps([{ ops: [op("harvest", 300)] }, { add: true, ops: [op("harvest", 120)] }], 300)), 420);
  assert.equal(ac(N.poolOps([{ ops: [op("harvest", 180)] }, { ops: [op("harvest", 120)] }], 300)), 300);
  assert.equal(ac(N.poolOps([{ ops: [op("harvest", 290)] }, { ops: [op("harvest", 300)] }], 300)), 300);
  assert.equal(ac(N.poolOps([{ ops: [op("seeding", 300)] }, { ops: [op("harvest", 120)] }], 300)), 420);
});
test("hand-entered numbers added to a John Deere record survive its next update", () => {
  const d = two(); d.recs[1] = { id: "2", fieldId: "x", year: 2026, crop: "Corn", acres: 120, harvDate: "2026-10-02", bu: 20000 }; N.combine(d, "x", "k", "add");
  assert.equal(d.recs[0].bu, 70000); assert.equal(d.recs[0].harvAc, 418); assert.ok(d.recs[0].edits.includes("bu"));
});
test("inputs both fields have for a year are reported before one set goes", () => {
  const d = two(); assert.deepEqual(N.planClash(d, "x", "k"), []);
  d.plans[1].crop = "soybeans"; assert.deepEqual(N.planClash(d, "x", "k"), [{ year: 2026, drop: "soybeans", keep: "corn" }]);
});
