// Adds daily records up into one row per year for the History tab.
"use strict";
// Corn growing degree units, 86/50 method (the same as gdu in public/farm.js).
const gdu = (hi, lo) => { const c = v => Math.min(86, Math.max(50, v)); return Math.max(0, (c(hi) + c(lo)) / 2 - 50); };

// days: [{ date, rain, hi, lo }], null where there's no reading. A total is left blank when over 10% of its days are missing.
function yearly(days) {
  const by = new Map();
  for (const d of days) { const y = d.date.slice(0, 4); by.has(y) ? by.get(y).push(d) : by.set(y, [d]); }
  const total = (list, f) => { const got = list.map(f).filter(v => v != null); return list.length && got.length >= list.length * .9 ? got.reduce((a, b) => a + b, 0) : null; };
  const round = (v, p) => v == null ? null : Math.round(v * p) / p;
  return [...by].map(([y, list]) => {
    const freeze = list.find(d => d.date > `${y}-08-01` && d.lo != null && d.lo <= 28)?.date || null;
    const grow = list.filter(d => d.date >= `${y}-05-01` && (!freeze || d.date < freeze)), heat = d => d.hi == null || d.lo == null ? null : gdu(d.hi, d.lo);
    let sum = 0;
    return {
      year: +y, freeze, rain: round(total(list, d => d.rain), 100),
      season: round(total(list.filter(d => d.date >= `${y}-04-01` && d.date <= `${y}-09-30`), d => d.rain), 100),
      gdu: round(total(grow, heat), 1),
      gduDays: grow.map(d => Math.round(sum += heat(d) || 0)), // the running total at the end of each day, starting May 1
      gduMonths: ["05", "06", "07", "08", "09"].map(m => Math.round(grow.filter(d => d.date.slice(5, 7) === m).reduce((a, d) => a + (heat(d) || 0), 0))),
    };
  });
}
module.exports = { yearly };
