"use strict";
const test = require("node:test"), assert = require("node:assert");
const { soilTrend, cleanSoil, soilLevel } = require("../public/history.js");

test("soil trends count each field once a year, however many zones it has", () => {
  const t = [["a", "2023-10-01", 10], ["a", "2023-10-01", 20], ["b", "2023-10-02", 45], ["a", "2024-10-01", 0], ["b", "2024-10-01", null]].map(([fieldId, date, n]) => ({ fieldId, date, n }));
  assert.deepEqual(soilTrend(t, "n"), [{ year: 2023, value: 30, fields: 2 }, { year: 2024, value: 0, fields: 1 }]);
});
test("a results file keeps only known numbers, and needs a field, date and result", () => {
  assert.deepEqual(cleanSoil({ field: " Home ", date: "2024-10-01", n: 0, p: "9", ph: -1, odd: 3, zone: "East" }), { field: "Home", date: "2024-10-01", n: 0, zone: "East" });
  for (const bad of [null, {}, { field: "A", date: "2024-10-01" }, { field: "A", date: "10/1/24", n: 1 }, { date: "2024-10-01", n: 1 }]) assert.equal(cleanSoil(bad), null);
});
test("results fall in the categories of NDSU's table", () => {
  const at = (k, vs, scale) => vs.map(v => soilLevel(k, v, scale));
  assert.deepEqual(at("p", [0, 3, 4, 7, 8, 11, 12, 15, 16]), [0, 0, 1, 1, 2, 2, 3, 3, 4]);
  assert.deepEqual(at("k", [80, 81, 120, 121, 150, 151, 200, 201], "high"), [0, 1, 1, 2, 2, 3, 3, 4]);
  assert.deepEqual(at("k", [40, 41, 80, 81, 120, 121, 150, 151]), [0, 1, 1, 2, 2, 3, 3, 4]);
  assert.deepEqual(at("zn", [.25, .26, .5, .51, .75, .76, 1, 1.01]), [0, 1, 1, 2, 2, 3, 3, 4]);
  assert.deepEqual([...at("cu", [.1, .15, .25, 2]), ...at("cl", [5, 25, 35, 108])], [0, 1, 2, 3, 0, 1, 2, 3]);
  for (const k of ["n", "s", "fe", "mn", "b", "ph", "om"]) assert.equal(soilLevel(k, 5), -1);
  assert.equal(soilLevel("p", undefined), -1);
});
