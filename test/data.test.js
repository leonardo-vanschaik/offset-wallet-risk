import test from "node:test";
import assert from "node:assert/strict";
import {EXAMPLE, MAX_ANALYZED, MAX_FACTS, MAX_QUOTES, minuteBudget, pacer, reportCached} from "../data.js";

test("budget: a fixed number of cold wallet reports per minute", () => {
  let now = 1_000_000;
  const take = minuteBudget(3, () => now);
  assert.deepEqual([take(), take(), take(), take()], [true, true, true, false]);
  now += 59_999; assert.equal(take(), false, "the same minute");
  now += 1; assert.equal(take(), true, "a new minute refills the budget");
  assert.deepEqual([take(), take(), take()], [true, true, false]);
});

test("budget: a report that is not in the cache counts as cold", () => {
  assert.equal(reportCached("4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs"), false);
  assert.equal(reportCached(null), false);
});

test("limits: analysis size, quotes and fact lookups per report", () => {
  assert.equal(MAX_ANALYZED, 20); assert.equal(MAX_QUOTES, 20); assert.equal(MAX_FACTS, 8);
});

test("example: illustrative rows, each with a mint and a positive quantity, one tokenized stock", () => {
  assert.ok(EXAMPLE.every(e => typeof e.mint === "string" && e.mint.length >= 32 && e.units > 0));
  assert.equal(new Set(EXAMPLE.map(e => e.mint)).size, EXAMPLE.length, "no mint twice");
  assert.ok(EXAMPLE.some(e => e.mint === "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB"), "TSLAx");
});

test("pacing: a burst starts at once, later requests start at the steady rate, in order", async () => {
  let now = 0; const starts = [];
  const slot = pacer(8, 10, () => now, async ms => { now += ms; });
  await Promise.all(Array.from({length: 14}, (_, i) => slot().then(() => starts.push([i, Math.round(now)]))));
  assert.deepEqual(starts.slice(0, 10).map(s => s[1]), Array(10).fill(0), "the burst of 10 does not wait");
  assert.deepEqual(starts.slice(10).map(s => s[1]), [125, 250, 375, 500], "then one request every 125 ms");
  assert.deepEqual(starts.map(s => s[0]), [...Array(14).keys()], "first come, first served");
  // After an idle period the burst is available again, and never more than the burst.
  now += 60_000; const again = [];
  await Promise.all(Array.from({length: 11}, () => slot().then(() => again.push(Math.round(now)))));
  assert.equal(again.filter(t => t === 60_500).length, 10); assert.equal(again[10], 60_625);
});

test("pacing: after a refusal every request waits, then they go one a second", async () => {
  let now = 0; const starts = [];
  const slot = pacer(8, 10, () => now, async ms => { now += ms; });
  for (let i = 0; i < 3; i++) await slot();
  slot.limited(2000, 10_000);   // the server said: retry after 2 seconds
  await Promise.all(Array.from({length: 4}, () => slot().then(() => starts.push(Math.round(now)))));
  assert.deepEqual(starts, [2000, 3000, 4000, 5000], "no request before Retry-After, then one a second");
  // When the slow period is over, the normal rate returns.
  now = 20_000; const later = [];
  await Promise.all(Array.from({length: 3}, () => slot().then(() => later.push(Math.round(now)))));
  assert.ok(later[2] - later[0] <= 250, "normal rate again: " + later.join(","));
});
