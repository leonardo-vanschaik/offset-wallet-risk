import test from "node:test";
import assert from "node:assert/strict";
import {cacheStore, EXAMPLE, MAX_ANALYZED, MAX_FACTS, MAX_QUOTES, minuteBudget, pacer, reportCached} from "../data.js";

test("budget: a fixed number of cold wallet reports per minute", () => {
  let now = 1_000_000;
  const take = minuteBudget(3, () => now);
  assert.deepEqual([take(), take(), take(), take()], [true, true, true, false]);
  now += 59_999; assert.equal(take(), false, "the same minute");
  now += 1; assert.equal(take(), true, "a new minute refills the budget");
  assert.deepEqual([take(), take(), take()], [true, true, false]);
});

test("limits per report match the README", async () => {
  const {readFile} = await import("node:fs/promises");
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.equal(reportCached("4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs"), false, "nothing is cached before the first report");
  assert.ok(readme.includes(`the ${MAX_ANALYZED} largest holdings that have a CoinGecko coin ID`));
  assert.ok(readme.includes(`At most ${MAX_QUOTES} holdings per report get a quote and at most ${MAX_FACTS} get token facts`));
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
  // The refusal arrives while other requests already wait in the queue: they also hold.
  let t = 0; const queued = [];
  const busy = pacer(8, 10, () => t, async ms => { t += ms; if (t >= 200 && !busy.done) { busy.done = true; busy.limited(2000, 10_000); } });
  await Promise.all(Array.from({length: 16}, () => busy().then(() => queued.push(Math.round(t)))));
  assert.deepEqual(queued.slice(0, 10), Array(10).fill(0));
  assert.ok(queued.slice(10).every((x, i) => x <= 250 || x >= 2200), "nothing starts between the refusal and the end of Retry-After: " + queued.slice(10).join(","));
  const after = queued.filter(x => x >= 2200);
  assert.ok(after.length >= 4 && after.every((x, i) => i === 0 || x - after[i - 1] >= 1000), "then one a second: " + after.join(","));
  // When the slow period is over, the normal rate returns.
  now = 20_000; const later = [];
  await Promise.all(Array.from({length: 3}, () => slot().then(() => later.push(Math.round(now)))));
  assert.ok(later[2] - later[0] <= 250, "normal rate again: " + later.join(","));
});

test("pacing: a failed wait does not block later requests", async () => {
  let fail = true, now = 0;
  const slot = pacer(1, 1, () => now, async ms => { if (fail) { fail = false; throw Error("timer"); } now += ms; });
  await slot();
  await assert.rejects(slot(), /timer/);
  await slot();   // the queue still works
});

test("cache: an entry lives for its period after the load ends, and a load in progress is shared", async () => {
  let now = 0, calls = 0, finish;
  const c = cacheStore(() => now);
  const load = () => { calls++; return new Promise(r => { finish = r; }); };
  const a = c.cached("k", 45_000, load), b = c.cached("k", 45_000, load);
  await Promise.resolve();
  assert.equal(calls, 1, "one load for two callers"); assert.equal(c.has("k"), true, "a load in progress counts as cached");
  now = 60_000; finish("slow result");                       // the load took 60 seconds
  assert.equal(await a, "slow result"); assert.equal(await b, "slow result");
  now = 100_000; assert.equal(c.has("k"), true, "40 seconds after the load ended");
  assert.equal(await c.cached("k", 45_000, load), "slow result"); assert.equal(calls, 1);
  now = 105_001; assert.equal(c.has("k"), false);
  // A failed load is not kept.
  const bad = c.cached("x", 1000, async () => { throw Error("down"); });
  await assert.rejects(bad, /down/); assert.equal(c.has("x"), false);
});
