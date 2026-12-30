"use strict";
const test = require("node:test"), assert = require("node:assert");
const { yearly } = require("../climate.js");
const days = (year, f) => { const out = []; for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 864e5) { const date = new Date(t).toISOString().slice(0, 10); out.push({ date, rain: .1, hi: 90, lo: 40, ...f?.(date) }); } return out; };

test("yearly rain and GDUs, counted from May 1 to the first fall freeze", () => {
  const [a, b] = yearly([...days(2023), ...days(2024, d => d === "2024-09-11" ? { lo: 28 } : {})]);
  assert.equal(a.rain, 36.5); assert.equal(a.season, 18.3);
  assert.equal(b.freeze, "2024-09-11");
  assert.equal(b.gdu, 133 * 18); // 90 counts as 86 and 40 as 50, so 18 a day; May 1 to Sep 10 is 133 days
  assert.equal(b.gduDays.length, 133); assert.equal(b.gduDays[0], 18); assert.equal(b.gduDays[132], b.gdu);
  assert.deepEqual(b.gduMonths, [558, 540, 558, 558, 180]);
});
test("a year with too many missing days is left blank, not counted low", () => {
  const [y] = yearly(days(2023, d => d.slice(5, 7) === "02" || d.slice(5, 7) === "03" ? { rain: null } : {}));
  assert.equal(y.rain, null); assert.equal(y.season, 18.3);
});
