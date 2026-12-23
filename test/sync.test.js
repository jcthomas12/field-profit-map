"use strict";
const test = require("node:test"), assert = require("node:assert");
const { merge, tidy } = require("../public/sync.js");

test("changes made on two devices are both kept", () => {
  const base = { bins: [{ id: "b", name: "Bin 1", moves: [{ id: "1", bu: 100 }] }], loc: null };
  const mine = { bins: [{ id: "b", name: "Bin 1", moves: [{ id: "1", bu: 100 }, { id: "2", bu: -40 }] }], loc: null };
  const theirs = { bins: [{ id: "b", name: "North bin", moves: [{ id: "1", bu: 100 }, { id: "3", bu: 7 }] }, { id: "c", moves: [] }], loc: { lat: 1 } };
  const out = merge(base, mine, theirs);
  assert.equal(out.bins[0].name, "North bin");
  assert.deepEqual(out.bins[0].moves.map(m => m.id).sort(), ["1", "2", "3"]);
  assert.equal(out.bins.length, 2);
  assert.deepEqual(out.loc, { lat: 1 });
});
test("a deletion carries over, unless the other device edited the item", () => {
  const base = [{ id: 1, v: 1 }, { id: 2, v: 1 }];
  assert.deepEqual(merge(base, [{ id: 2, v: 1 }], [{ id: 1, v: 1 }, { id: 2, v: 5 }]), [{ id: 2, v: 5 }]);
  assert.deepEqual(merge(base, [{ id: 2, v: 1 }], [{ id: 1, v: 9 }, { id: 2, v: 1 }]), [{ id: 1, v: 9 }, { id: 2, v: 1 }]);
});
test("a joining device takes synced values but fills in blanks", () => {
  assert.deepEqual(merge(undefined, { price: 1, loc: "ND", list: [{ id: 1 }] }, { price: 2, loc: null, list: [{ id: 2 }] }), { price: 2, loc: "ND", list: [{ id: 2 }, { id: 1 }] });
});
test("the same John Deere field pulled on two devices becomes one", () => {
  const out = tidy({ farm: {
    fields: [{ id: "z", jd: "7", name: "Home" }, { id: "a", jd: "7", name: "Home" }],
    recs: [{ id: "r2", fieldId: "z", year: 2026, crop: "Corn", bu: 50, edits: ["bu"] }, { id: "r1", fieldId: "a", year: 2026, crop: "Corn", bu: 40, harvDate: "" }],
  } });
  assert.deepEqual(out.farm.fields.map(f => f.id), ["a"]);
  assert.deepEqual(out.farm.recs, [{ id: "r1", fieldId: "a", year: 2026, crop: "Corn", bu: 50, harvDate: "", edits: ["bu"] }]);
});
