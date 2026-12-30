"use strict";
const test = require("node:test"), assert = require("node:assert");
const { binLevel } = require("../public/sync.js");

test("a bin's level follows its log and never goes below empty", () => {
  assert.equal(binLevel([{ at: 1, bu: 5000 }, { at: 2, bu: -900 }]), 4100);
  assert.equal(binLevel([{ at: 1, bu: 500 }, { at: 2, bu: -900 }, { at: 3, bu: 1000 }]), 1000);
});
test("a measurement stands when an earlier load is taken back out or added late", () => {
  const log = [{ at: 1, bu: 5000 }, { at: 2, bu: -900 }, { at: 3, bu: -100, set: 4000 }, { at: 4, bu: -1000 }];
  assert.equal(binLevel(log), 3000);
  assert.equal(binLevel(log.filter(m => m.at !== 2)), 3000);
  assert.equal(binLevel([...log, { at: 2.5, bu: -700 }]), 3000);
});
