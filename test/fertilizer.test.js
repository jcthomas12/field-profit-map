"use strict";
const test = require("node:test"), assert = require("node:assert");
const { calcFert, splitYields, soilFor, closest, renameProduct } = require("../public/fertilizer.js"), N = require("../public/names.js");
const P = (name, an, price, dens) => ({ name, liq: !!dens, dens: dens || 1, nut: an.map(v => v / 100 * (dens || 1)), each: price, noAn: false });
const prods = [P("Urea", [46, 0, 0, 0, 0], .2925), P("MAP", [11, 52, 0, 0, 0], .495), P("UAN", [28, 0, 0, 0, 0], 2.4541, 10.67), P("ATS", [12, 0, 0, 26, 0], 0, 11.1)];
const mixes = { u: { name: "Urea", lb: { Urea: 100 } }, p: { name: "P", lb: { MAP: 100 } }, l: { name: "Liquid", liq: true, lb: { UAN: 85, ATS: 15 } } };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const field = o => ({ acres: 90, how: "yield", per: 1, avg: 150, spread: 0, blends: [{ id: "1", mix: "u", by: "n" }, { id: "2", mix: "p", by: "flat" }], zones: [{ soilN: 30 }, { soilN: 30 }, { soilN: 30 }], ...o });

test("one blend fills the nitrogen that soil, credits and the other blends leave", () => {
  const c = calcFert(field({ credit: 40 }), mixes, prods);
  for (const o of c.Z) { near(o.rate[2], 100); near(o.rate[1], (150 - 30 - 40 - 11) / .46); near(o.nut[0], 80); near(o.short, 0); }
  near(c.lb, 90 * (100 + 69 / .46));
});
test("a typed rate wins, zero skips a zone, and the N blend makes up the difference", () => {
  const c = calcFert(field({ zones: [{ soilN: 0, r: { 2: 0 } }, { soilN: 0, r: { 1: 50 } }, {}] }), mixes, prods, [5, 5, 20]);
  near(c.Z[0].rate[1], 150 / .46); near(c.Z[1].short, 150 - 23 - 11); near(c.Z[2].soilN, 20);
  assert.ok(c.warn.some(w => /^Short on nitrogen: Middle by 116/.test(w)));
});
test("liquid blends are in gallons, by weight per gallon", () => {
  const c = calcFert(field({ blends: [{ id: "1", mix: "l", by: "n" }] }), mixes, prods), n = .85 * 10.67 * .28 + .15 * 11.1 * .12;
  near(c.Z[0].rate[1], 120 / n); near(c.gal, 90 * 120 / n); assert.equal(c.lb, 0);
  assert.ok(c.warn.some(w => w.startsWith("No price yet for ATS")));
});
test("yield goals average out to the field's, and a moved zone keeps its own", () => {
  const f = field({ spread: 15, zones: [{ acres: 10 }, { acres: 30 }, { acres: 50 }] }), a = calcFert(f, mixes, prods);
  near(a.mean, 150); assert.deepEqual(a.Z.map(o => o.name), ["Low", "Middle", "High"]);
  const b = calcFert({ ...f, zones: [{ acres: 50, k: 2 }, { acres: 10, k: 0 }, { acres: 30, k: 1 }] }, mixes, prods);
  near(b.Z[0].yg, a.Z[2].yg); assert.equal(b.Z[0].name, "High"); near(b.cost, a.cost);
});
test("zones from a yield map run low to high and cover the field", () => {
  const s = splitYields([...Array(50).fill(150), ...Array(100).fill(50), ...Array(50).fill(100)], 3);
  assert.deepEqual(s.map(x => x.mean), [50, 100, 150]); near(s.reduce((t, x) => t + x.share, 0), 1);
});
test("soil nitrate is only taken from this crop's tests, by zone where the names match", () => {
  const t = [{ date: "2026-10-05", zone: "High", n: 20, p: 9 }, { date: "2026-10-05", zone: "Low", n1: 10, n2: 30, p: 5 }, { date: "2025-10-01", n: 99 }];
  assert.deepEqual(soilFor(t, ["Low", "Middle", "High"], 2027).map(x => [x.n, x.p]), [[40, 5], [30, 7], [20, 9]]);
  assert.deepEqual(soilFor([t[2]], ["Low"], 2027)[0].n, null);
});
test("a misspelled field is matched, but never to a different number", () => {
  const f = ["Creek Pivot", "Degenstein 40", "Degenstein 60"].map((name, id) => ({ id, name }));
  assert.equal(closest(f, "Ceek Pivot", N.byName).id, 0); assert.equal(closest(f, "degenstien 60", N.byName).id, 2); assert.equal(closest(f, "degenstien 80", N.byName), undefined);
});
test("plans follow a combined field, and blends follow a renamed product", () => {
  const farm = { fields: [{ id: "k", name: "Home" }, { id: "x", name: "B" }], recs: [], ferts: [{ id: "x_2027", fieldId: "x", year: 2027 }, { id: "x_2026", fieldId: "x", year: 2026 }, { id: "k_2026", fieldId: "k", year: 2026, avg: 1 }] };
  N.combine(farm, "x", "k"); assert.deepEqual(farm.ferts, [{ id: "k_2027", fieldId: "k", year: 2027 }, { id: "k_2026", fieldId: "k", year: 2026, avg: 1 }]);
  const b = [{ lb: { A: 1, B: 2 } }]; assert.ok(renameProduct(b, { from: "A", to: "C", prod: true })); assert.deepEqual(b[0].lb, { C: 1, B: 2 }); assert.ok(!renameProduct(b, { from: "C", to: "D", crop: "corn" }));
});
