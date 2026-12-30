"use strict";
const test = require("node:test"), assert = require("node:assert");
const { buildField, addUp, renameIn } = require("../public/fields.js");
const main = () => ({ price: 4, plan: [{ prod: "Urea", rate: 200 }, { prod: "Glyphosate", rate: 1 }, { prod: "Glyphosate", rate: 2 }], costs: [{ name: "Seed", perAc: 100 }, { name: "Fertilizer", perAc: 150 }] });

test("a field follows the main inputs except where it was changed", () => {
  const adj = { prods: { "Glyphosate#2": { prod: "Glyphosate", rate: 3 } }, costs: { Seed: { name: "Seed", perAc: 120 } } }, m = main();
  m.plan[0].rate = 250; m.costs[0].perAc = 90;
  const x = buildField(m, adj);
  assert.deepEqual(x.plan.map(r => r.rate), [250, 1, 3]);
  assert.equal(x.costs[0].perAc, 120);
  assert.equal(x.changes, 2);
});
test("taking products off a field doesn't bring back the typed cost they replaced", () => {
  const x = buildField(main(), { prods: { Urea: { off: true } } }, { Fertilizer: 80 });
  assert.equal(x.plan.length, 2);
  assert.equal(x.costs.find(c => c.name === "Fertilizer").perAc, 0);
});
test("changes survive the line being removed or renamed on the main page", () => {
  const plans = [{ adj: { corn: { costs: { Seed: { name: "Seed", perAc: 120 } } }, soy: { costs: { Seed: { name: "Seed", perAc: 60 } } } } }], m = main();
  renameIn(plans, { crop: "corn", from: "Seed", to: "Seed corn" });
  m.costs[0].name = "Seed corn";
  assert.deepEqual(buildField(m, plans[0].adj.corn).costs.map(c => c.perAc), [120, 150]);
  assert.equal(plans[0].adj.soy.costs.Seed.perAc, 60);
  m.costs.shift();
  assert.deepEqual(buildField(m, plans[0].adj.corn).costs.map(c => c.perAc), [150, 120]);
});
test("products and other costs add up to the total", () => {
  const f = (acres, rate) => ({ acres, x: { plan: [{ prod: "Urea", rate, kind: "fert" }] }, calc: { rows: [{ p: {}, cost: rate * .3 }], lines: [{ name: "Fertilizer", perAc: rate * .3, fromPlan: true }, { name: "Land rent", perAc: 50 }], total: rate * .3 + 50 } });
  const T = addUp([f(100, 200), f(50, 100)]);
  assert.equal(T.prods[0].qty, 25000);
  assert.equal(T.prods[0].cost + T.others[0].cost, T.total);
  assert.equal(T.total, 15000);
});
test("the same product in several passes counts each time", () => {
  const adj = { prods: { Urea: { prod: "Urea", pass: 2 } }, addProds: [{ id: "1", prod: "Glyphosate", kind: "herb", rate: 1, pass: 3 }] };
  const x = buildField(main(), adj);
  assert.deepEqual(x.plan.map(r => r.pass), [2, 1, 1, 3]);
  assert.equal(x.plan[0].rate, 200);
  assert.equal(x.changes, 2);
  const T = addUp([{ acres: 10, x, calc: { rows: x.plan.map(r => ({ p: {}, cost: r.rate })), lines: [], total: 204 } }]);
  assert.equal(T.prods.find(p => p.name === "Glyphosate").qty, 40);
});
