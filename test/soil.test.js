"use strict";
const test = require("node:test"), assert = require("node:assert");
const { soilTrend, cleanSoil } = require("../public/history.js");

test("soil trends count each field once a year, however many zones it has", () => {
  const t = [["a", "2023-10-01", 10], ["a", "2023-10-01", 20], ["b", "2023-10-02", 45], ["a", "2024-10-01", 0], ["b", "2024-10-01", null]].map(([fieldId, date, n]) => ({ fieldId, date, n }));
  assert.deepEqual(soilTrend(t, "n"), [{ year: 2023, value: 30, fields: 2 }, { year: 2024, value: 0, fields: 1 }]);
});
test("a results file keeps only known numbers, and needs a field, date and result", () => {
  assert.deepEqual(cleanSoil({ field: " Home ", date: "2024-10-01", n: 0, p: "9", ph: -1, odd: 3, zone: "East" }), { field: "Home", date: "2024-10-01", n: 0, zone: "East" });
  for (const bad of [null, {}, { field: "A", date: "2024-10-01" }, { field: "A", date: "10/1/24", n: 1 }, { date: "2024-10-01", n: 1 }]) assert.equal(cleanSoil(bad), null);
});
