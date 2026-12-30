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
  assert.match(N.planNames(f, { b: "C" }).error, /John Deere/);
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
