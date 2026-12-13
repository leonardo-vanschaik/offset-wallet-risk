import test from "node:test";
import assert from "node:assert/strict";
import {bookSteps, classify, closeGap, DAY, daily, dailyFunding, decide, earningsInside, exitCost, exitRecord, exitShort, exitTargets, exitText, exitValue, factLines, fillableCoverage, FIT, fit, fitEndQuality, forwardCost, heldOut, holdingCounts, holdingName, impact, legCost, lotCoverage, multiplier, phoenixPositions,
  noHedgeLeg, priceOrder, proposal, proxyProblem, PUBLISH_LAG, quality, rawAmount, readQuote, sellable, readSettings, replay, reportEnd, residual, roundLots, routeOf, RULES, settingsSearch, settledEnd, SOL_MINT, split, STEPS, stockRoute, stockTicker, stockTracks, strategies, TEST, THRESHOLDS, trackingShare, walkForward} from "../risk.js";

const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const market = (symbol, coin, extra = {}) => ({symbol, marketStatus: "active", baseLotsDecimals: 2, takerFee: 0.00035,
  leverageTiers: [{maxSizeBaseLots: 1e9}], metadata: {coinGeckoId: coin, assetClass: "crypto", description: ""}, ...extra});
const SOL = market("SOL", "solana");
const JUP = market("JUP", "jupiter-exchange-solana", {baseLotsDecimals: 0});
const KBONK = market("kBONK", "bonk", {baseLotsDecimals: -2, metadata: {coinGeckoId: "bonk", assetClass: "crypto", description: "kBONK tracks the value of 1000 units of BONK."}});
const TSLA = market("TSLA", null, {baseLotsDecimals: 3, metadata: {coinGeckoId: null, assetClass: "equities"}});
const markets = [SOL, JUP, KBONK, TSLA];
const marks = new Map([["SOL", 56], ["JUP", 0.19], ["kBONK", 0.0017], ["TSLA", 410], ["NEW", 2]]);
const jupRow = {symbol: "JUP", mint: JUP_MINT, coin: "jupiter-exchange-solana", units: 2300, decimals: 6, raw: "2300000000"};
const jupCtx = {markets, marks, info: {mint: JUP_MINT, decimals: 6}, price: 0.19};

test("classification: verified direct markets by mint, decimals, multiplier, status, price and lot", () => {
  const sol = classify({symbol: "SOL", mint: SOL_MINT, coin: "solana", units: 8, decimals: 9}, {markets, marks, price: 56});
  assert.equal(sol.kind, "direct"); assert.equal(sol.market.contracts, 8);
  const jup = classify(jupRow, jupCtx);
  assert.equal(jup.kind, "direct"); assert.ok(jup.checks.every(c => c.ok));
  const bonk = classify({symbol: "Bonk", mint: "Dez", coin: "bonk", units: 150_000_000, decimals: 5}, {markets, marks, info: {mint: "Dez", decimals: 5}, price: 0.0000017});
  assert.equal(bonk.kind, "direct"); assert.equal(bonk.market.multiplier, 1000); assert.equal(bonk.market.contracts, 150_000);
  assert.deepEqual(multiplier(KBONK), {value: 1000, agrees: true, stated: 1000});
});

test("classification: a new market in the live list qualifies without code changes", () => {
  const list = [...markets, market("NEW", "new-coin")];
  const row = {symbol: "NEW", mint: "NewMint", coin: "new-coin", units: 10, decimals: 6};
  assert.equal(classify(row, {markets, marks, info: {mint: "NewMint", decimals: 6}, price: 2}).kind, "proxy");
  assert.equal(classify(row, {markets: list, marks, info: {mint: "NewMint", decimals: 6}, price: 2}).kind, "direct");
});

test("classification: failed checks fall back to a proxy and say why", () => {
  assert.equal(classify({...jupRow, mint: "OtherMint"}, jupCtx).kind, "proxy");
  assert.equal(classify({...jupRow, decimals: 9, raw: null}, jupCtx).kind, "proxy");
  assert.equal(classify(jupRow, {...jupCtx, price: 0.5}).kind, "proxy");
  assert.equal(classify(jupRow, {...jupCtx, markets: [market("JUP", "jupiter-exchange-solana", {marketStatus: "paused"})]}).kind, "proxy");
  assert.equal(classify(jupRow, {...jupCtx, markets: [JUP, market("JUP2", "jupiter-exchange-solana")]}).kind, "proxy");
  assert.equal(classify(jupRow, {...jupCtx, markets: [market("JUP", "jupiter-exchange-solana", {metadata: {coinGeckoId: "jupiter-exchange-solana", assetClass: "equities"}})]}).kind, "proxy");
  const wrong = market("kJUP", "jupiter-exchange-solana", {metadata: {coinGeckoId: "jupiter-exchange-solana", assetClass: "crypto", description: "tracks the value of 100 units"}});
  assert.match(classify(jupRow, {...jupCtx, markets: [wrong]}).reason, /contract multiplier/);
  const tiny = classify({symbol: "SOL", mint: SOL_MINT, coin: "solana", units: 0.000006, decimals: 9}, {markets, marks, price: 56});
  assert.equal(tiny.kind, "proxy"); assert.match(tiny.reason, /Too small to hedge/);
  assert.equal(classify({symbol: "WIF", mint: "Wif", coin: "dogwifcoin", units: 9, decimals: 6}, {markets, marks, info: {mint: "Wif", decimals: 6}, price: 1}).kind, "proxy");
});

test("classification: unknown, imitation, stablecoin and tokenized stock rows", () => {
  const unknown = classify({symbol: "ABC", mint: "x", coin: null, units: 5}, {markets});
  assert.equal(unknown.kind, "none"); assert.equal(unknown.flags.length, 0);
  const fake = classify({symbol: "USDC", mint: "52PY", coin: null, units: 595126}, {markets});
  assert.equal(fake.kind, "none"); assert.equal(fake.flags[0].level, "block"); assert.match(fake.flags[0].text, /imitation/);
  const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  assert.equal(classify({symbol: "USDC", mint: usdc, coin: "usd-coin", units: 5, decimals: 6}, {markets, info: {mint: usdc, decimals: 6}}).kind, "cash");
  assert.equal(classify({symbol: "USDC", mint: "bad", coin: "usd-coin", units: 5, decimals: 6}, {markets, info: {mint: usdc, decimals: 6}}).kind, "none");
  const tsla = classify({symbol: "TSLAx", mint: "Xs", coin: "tesla-xstock", units: 2, decimals: 8}, {markets, marks, info: {mint: "Xs", decimals: 8}, price: 409});
  assert.equal(tsla.kind, "stock"); assert.equal(tsla.listed, false); assert.ok(tsla.checks.some(c => !c.ok && /CoinGecko lists this token/.test(c.label)));
  assert.equal(classify({symbol: "TSLAx", mint: "Xs", coin: "tesla-xstock", units: 2, decimals: 8}, {markets, marks, info: {mint: "Xs", decimals: 8}, price: 300}).kind, "proxy");
  assert.equal(roundLots(10.290000000000001, 0.01), 10.29); assert.equal(roundLots(0.004, 0.01), 0);
});

// Two deterministic return series: asset = 1.5 x reference plus a small wobble.
const N = FIT + TEST * 6 + 1;
const ref = [100], asset = [10];
for (let i = 1; i < N; i++) { const r = 0.03 * Math.sin(i * 1.7) + 0.01 * Math.cos(i * 0.3); ref.push(ref[i - 1] * (1 + r)); asset.push(asset[i - 1] * (1 + 1.5 * r + 0.004 * Math.sin(i * 5.1))); }

test("fit and evaluation windows are distinct and held-out prices never change the fit", () => {
  const w = split(asset);
  assert.equal(w.fit.length, FIT + 1); assert.equal(w.test.length, TEST + 1);
  assert.equal(w.fit.at(-1), w.test[0], "fit ends where the test starts");
  assert.equal(w.fit.at(-1), asset[asset.length - 1 - TEST]);
  const before = fit(w.fit, split(ref).fit);
  assert.ok(Math.abs(before.beta - 1.5) < 0.1 && before.r2 > 0.9);
  const shocked = asset.map((p, i) => i > asset.length - 1 - TEST ? p * 0.2 : p);
  assert.deepEqual(fit(split(shocked).fit, split(ref).fit), before);
  const a = walkForward(asset, {SOL: ref}, 100), b = walkForward(shocked, {SOL: ref}, 100);
  assert.equal(a.length, 6); assert.equal(a[0].beta, b[0].beta, "latest window fit ignores its own test days");
  assert.deepEqual(a.slice(1), b.slice(1), "earlier windows end before the shock");
  assert.ok(a[0].sqRemoved > 0.8 && b[0].sqRemoved < 0, "the shocked window shows the proxy doing poorly");
  assert.throws(() => split(asset.slice(0, FIT + TEST)), /Not enough history/);
});

test("replay: a static hedge sized at the fit end, with spot and hedge legs", () => {
  const r = replay([10, 11, 9], [100, 105, 95], 100, 15);
  assert.deepEqual(r.spot, [0, 100, -100]); assert.deepEqual(r.hedge, [0, -75, 75]); assert.deepEqual(r.notionals, [1500, 1575, 1425]);
});

test("cost math: book impact, fees, funding sign and expected cost", () => {
  const book = {bids: [[99, 10], [98, 10]], asks: [[101, 10], [102, 10]]};
  assert.equal(impact(book.bids, 100, 10), 100);         // all at 99: 1% under mid
  assert.equal(impact(book.bids, 100, 20), 150);         // average 98.5
  assert.equal(impact(book.bids, 100, 21), null);        // not enough depth
  const steps = bookSteps(book, 20);
  assert.equal(steps.entry.length, STEPS); assert.equal(steps.entry.at(-1), 150); assert.equal(steps.exit.at(-1), 150);
  assert.equal(bookSteps(book, 40).entry.at(-1), null);
  const leg = {fee: 0.001, book: {entry: Array(STEPS).fill(10), exit: Array(STEPS).fill(20)}, notionals: [1000, 1000, 2000], funding: {perDay: [0.001, -0.002]}};
  const full = legCost(leg, 1);
  // entry 1000 x (0.001 + 0.001) = 2; day 1 funding +0.1% pays the short 1; day 2 -0.2% costs 2; exit 2000 x (0.001 + 0.002) = 6.
  assert.ok(Math.abs(full.trade - 8) < 1e-9); assert.ok(Math.abs(full.funding - 1) < 1e-9); assert.ok(Math.abs(full.total - 9) < 1e-9);
  assert.deepEqual(legCost(leg, 0).total, 0);
  assert.ok(Math.abs(legCost(leg, 0.5).total - 4.5) < 1e-9);
  const f = forwardCost({fee: 0.00035, book: {entry: Array(STEPS).fill(5), exit: Array(STEPS).fill(5)}, notional: 10_000, dailyRate: -0.001}, 1);
  assert.ok(Math.abs(f.trade - 10_000 * (0.0007 + 0.001)) < 1e-9); assert.ok(Math.abs(f.funding - 10_000 * 0.001 * TEST) < 1e-9);
  assert.equal(residual(100, "direct", 1, 0.5), 50);
  assert.ok(Math.abs(residual(100, "proxy", 0.64, 1) - 60) < 1e-9);
});

test("funding: seconds or milliseconds, daily sums and gaps filled with the window average", () => {
  const start = 1_795_219_200_000;
  const hourly = Array.from({length: 48}, (_, h) => ({timestamp: (start + h * 3_600_000) / 1000, fundingRatePercentage: "0.01"}));
  const f = dailyFunding(hourly, start, 2);
  assert.ok(Math.abs(f.perDay[0] - 0.0024) < 1e-12); assert.equal(f.hours, 48); assert.ok(Math.abs(f.annual - 0.0001 * 24 * 365) < 1e-12);
  const ms = dailyFunding(hourly.map(r => ({...r, timestamp: r.timestamp * 1000})), start, 2);
  assert.deepEqual(ms.perDay, f.perDay);
  const gap = dailyFunding(hourly.slice(0, 30), start, 2);
  assert.equal(gap.hours, 30); assert.ok(Math.abs(gap.perDay[1] - 0.0024) < 1e-12);
  assert.deepEqual(dailyFunding(null, start, 2).perDay, [0, 0]);
});

test("missing data: gaps, short history, stale and thin prices block assessment", () => {
  const end = 100 * DAY, pts = Array.from({length: 80}, (_, i) => [end - i * DAY, 1 + i / 100]);
  assert.equal(daily(pts, end, 78).length, 79);
  assert.equal(daily(pts.filter((_, i) => i !== 5), end, 78).length, 5, "a gap ends the consecutive run");
  assert.equal(daily([[end + 5, 1]], end, 10).length, 0, "an intraday point is not a daily close");
  const vols = Array(75).fill(1e6);
  assert.equal(quality(asset.slice(-75), vols, NaN).length, 0);
  assert.equal(quality(asset.slice(-40), vols, NaN)[0].level, "block");
  assert.equal(quality(Array(75).fill(1), vols, NaN)[0].level, "block");
  assert.ok(quality(asset.slice(-75), Array(75).fill(1000), NaN).some(f => f.level === "block" && /volume/.test(f.text)));
  assert.ok(quality(asset.slice(-75), vols, 1000).some(f => f.level === "warn" && /reserve/.test(f.text)));
});

test("evaluation gate: the data quality check for a window uses only prices and volumes known at its fit end", () => {
  const n = asset.length, vols = Array(n).fill(1e6);
  const w = walkForward(asset, {SOL: ref}, 1)[0];
  assert.equal(fitEndQuality(asset, vols, w.fitEndIx).length, 0);
  // Make every test-window price flat and every test-window volume tiny. Data after the fit end must not matter.
  const flat = asset.map((p, i) => i > w.fitEndIx ? asset[w.fitEndIx] : p);
  const thin = vols.map((v, i) => i > w.fitEndIx ? 1 : v);
  assert.deepEqual(fitEndQuality(flat, thin, w.fitEndIx), fitEndQuality(asset, vols, w.fitEndIx));
  assert.ok(quality(flat.slice(0, w.endIx + 1), thin.slice(0, w.endIx + 1), NaN).some(f => /did not change/.test(f.text)), "a gate through the test end sees the flat test days");
  // Volumes may be a longer series ending on the same date; they are aligned from the end.
  assert.deepEqual(fitEndQuality(asset, [5, 5, ...vols], w.fitEndIx), fitEndQuality(asset, vols, w.fitEndIx));
  // Fewer than FIT + TEST + 1 prices at the fit end blocks the window, as it would in the app.
  assert.equal(fitEndQuality(asset, vols, FIT + TEST - 1)[0].level, "block");
});

// A holding shaped like the server report.
// fillSteps: how many 5% coverage steps the book can fill (STEPS means the full size).
function holding({r2 = 0.8, beta = 1.2, walkSq = 0.6, windows = 6, fillable = true, fillSteps = fillable ? STEPS : 0, rate = 0, kind = "proxy",
  unverified = false, notional = 1000} = {}) {
  const side = Array.from({length: STEPS}, (_, i) => i < fillSteps ? 10 : null);
  const book = {entry: side, exit: [...side]};
  // Hedge price 100, so qty is notional / 100 contracts.
  const leg = {instrument: kind === "proxy" ? "SOL" : "JUP", ref: "SOL", beta, r2, unverified, notional, qty: notional / 100, fee: 0.00035, book, dailyRate: rate};
  const replayLeg = {...leg, notionals: Array(TEST + 1).fill(notional), path: Array.from({length: TEST + 1}, (_, i) => -i * 10 * notional / 1000), funding: {perDay: Array(TEST).fill(rate)}};
  return {symbol: "X", kind, usd: 1000, stats: {today: {usd: 1000, sigma: 0.05}, replay: {usd: 1000, sigma: 0.05}},
    path: {spot: Array.from({length: TEST + 1}, (_, i) => i * 10)},
    walk: Array.from({length: windows}, (_, w) => ({window: w, sqRemoved: walkSq})), [kind === "proxy" ? "proxy" : "direct"]: {today: leg, replay: replayLeg}};
}
// A raw Phoenix book around mid 100. Each side is [price, size] levels. One level at 99.9 / 100.1 costs 10 bps.
const rawBook = (depth, extra = [], lot = 0.01) => ({bids: [[99.9, depth], ...extra.map(([p, q]) => [100 - p, q])],
  asks: [[100.1, depth], ...extra.map(([p, q]) => [100 + p, q])], fee: 0.00035, lot});
const BOOKS = {SOL: rawBook(1e6), JUP: rawBook(1e6)};

test("decision: weak correlation, thin books, high cost and unverified contracts are not attractive", () => {
  assert.equal(decide(holding(), 1).choice, "proxy");
  const weak = decide(holding({r2: 0.2}), 1);
  assert.equal(weak.choice, "none"); assert.match(weak.text, /weak fit/);
  assert.match(decide(holding({walkSq: 0.1}), 1).text, /held-out tests removed a median 10% of squared daily moves/);
  assert.match(decide(holding({fillable: false}), 1).text, /book cannot fill/);
  const costly = decide(holding({kind: "direct", r2: 1, rate: -0.01}), 1);
  assert.equal(costly.choice, "none"); assert.match(costly.text, /cost .* of the .* risk it removes/);
  assert.equal(decide(holding({kind: "direct", r2: 1, rate: -0.01}), 1, {...RULES, maxCostShare: 0.9}).choice, "direct");
  assert.match(decide(holding({kind: "direct", r2: 1, unverified: true}), 1).text, /not verified/);
  assert.equal(decide(holding(), 0).choice, null);
});

test("decision: fewer than two walk-forward windows is insufficient held-out evidence, not a pass", () => {
  const one = decide(holding({windows: 1}), 1);
  assert.equal(one.choice, "none"); assert.match(one.text, /insufficient held-out evidence: 1 walk-forward window, need 2/);
  assert.equal(decide(holding({windows: 0}), 1).choice, "none");
  // The replay decision may use only windows that ended before the fit end (window 1 and later).
  const replayOnly = decide(holding({windows: 2}), 1, RULES, "replay");
  assert.equal(replayOnly.choice, "none"); assert.match(replayOnly.text, /insufficient held-out evidence: 1 walk-forward window/);
  assert.equal(decide(holding({windows: 3}), 1, RULES, "replay").choice, "proxy");
  // A direct hedge does not rely on a fitted proxy, so walk-forward evidence does not apply to it.
  assert.equal(decide(holding({kind: "direct", r2: 1, windows: 0}), 1).choice, "direct");
});

test("thresholds are frozen in one exported constant that the rules use", () => {
  assert.ok(Object.isFrozen(THRESHOLDS));
  assert.deepEqual({minR2: THRESHOLDS.minR2, minSqRemoved: THRESHOLDS.minSqRemoved, maxCostShare: THRESHOLDS.maxCostShare, priceTolerance: THRESHOLDS.priceTolerance},
    {minR2: 0.35, minSqRemoved: 0.3, maxCostShare: 0.25, priceTolerance: 0.05});
  for (const k of Object.keys(THRESHOLDS)) if (k !== "frozenOn") assert.equal(RULES[k], THRESHOLDS[k], k);
});

test("held-out route results: a trade the book cannot fill shows no result numbers, only the largest fillable size", () => {
  const h = holding({kind: "direct", r2: 1, fillSteps: 15});
  assert.equal(fillableCoverage(h.direct.replay, 1), 0.75);
  assert.equal(fillableCoverage(h.direct.replay, 0.5), 0.5);
  assert.equal(fillableCoverage(holding({kind: "direct", fillSteps: 0}).direct.replay, 1), 0);
  const full = heldOut(h, "direct", 1);
  assert.equal(full.fillable, false); assert.equal(full.maxCoverage, 0.75);
  for (const k of ["end", "swing", "trade", "funding"]) assert.equal(full[k], undefined, k);
  const part = heldOut(h, "direct", 0.75);
  assert.equal(part.fillable, true);
  assert.ok(Number.isFinite(part.end) && Number.isFinite(part.swing) && part.trade > 0);
  assert.ok(Math.abs(part.end - (140 - 0.75 * 140 - legCost(h.direct.replay, 0.75).total)) < 1e-9);
  const none = heldOut(h, "none", 1);
  assert.equal(none.end, 140); assert.equal(none.swing, 10);
  assert.equal(heldOut(h, "proxy", 1), null);
  assert.match(decide(holding({kind: "direct", r2: 1, fillSteps: 15}), 1).text, /book cannot fill \$1,000; it fills up to 75%/);
});

test("wallet strategies: unfillable and unverified hedges stay unhedged", () => {
  const h = holding({kind: "direct", r2: 1});
  const [none, direct] = strategies([h], 1, RULES, BOOKS);
  assert.equal(none.end, 140); assert.equal(direct.hedged, 1000);
  assert.ok(Math.abs(direct.end - (140 - 140 - legCost(h.direct.replay, 1).total)) < 1e-9);
  assert.equal(strategies([holding({kind: "direct", r2: 1})], 1, RULES, {JUP: rawBook(1)})[1].hedged, 0, "the book holds 1 JUP, the order is 10");
  assert.equal(strategies([holding({kind: "direct", r2: 1})], 1, RULES, {})[1].hedged, 0, "no book, no order");
  assert.equal(strategies([holding({kind: "direct", r2: 1, unverified: true})], 1, RULES, BOOKS)[1].hedged, 0);
  const missing = strategies([h, {symbol: "Y", kind: "none", usd: 50}], 1, RULES, BOOKS);
  assert.equal(missing[0].unassessed, 50);
});

test("wallet strategies: a partial hedge counts only the covered share as hedged", () => {
  // 5% coverage of a $1,000 direct holding hedges $50 and leaves $950 exposed.
  const [none, direct] = strategies([holding({kind: "direct", r2: 1})], 0.05, RULES, BOOKS);
  assert.ok(Math.abs(direct.hedged - 50) < 1e-9); assert.ok(Math.abs(direct.open - 950) < 1e-9);
  assert.equal(none.hedged, 0); assert.equal(none.open, 1000);
  // A beta-sized proxy at 5% hedges the same $50 of holding value.
  const proxy = strategies([holding({beta: 1.2, notional: 1200})], 0.05, RULES, BOOKS)[2];
  assert.ok(Math.abs(proxy.hedged - 50) < 1e-9); assert.ok(Math.abs(proxy.open - 950) < 1e-9);
  // A hedge rounded down to half the beta-matched size covers half the holding, even at full coverage.
  const small = strategies([holding({beta: 1.2, notional: 600})], 1, RULES, BOOKS)[2];
  assert.ok(Math.abs(small.hedged - 500) < 1e-9); assert.ok(Math.abs(small.open - 500) < 1e-9);
  for (const p of strategies([holding({kind: "direct", r2: 1})], 0.4, RULES, BOOKS)) assert.ok(Math.abs(p.hedged + p.open - 1000) < 1e-9, p.id);
});

// Two proxy holdings that both hedge with SOL, 8 contracts each at full coverage.
// Alone, 8 contracts fill on the first level (99.9 / 100.1, 10 bps). Together, 16 contracts also take
// 6 contracts at 99 / 101: (10 x 99.9 + 6 x 99) / 16 = 99.5625, so 43.75 bps.
const twoBook = rawBook(10, [[1, 100]]);
const pair = () => [holding({notional: 800}), {...holding({notional: 800}), symbol: "Y"}];
const NO_POSITIONS = {ok: true, status: "active", positions: {}, orders: {}};

test("combined order: two holdings on the same market share one book and one order", () => {
  assert.ok(Math.abs(priceOrder(twoBook, "sell", 8).bps - 10) < 1e-9);
  assert.ok(Math.abs(priceOrder(twoBook, "sell", 16).bps - 43.75) < 1e-9);
  // Held-out wallet table: one 16-contract SOL order, priced once on entry and exit.
  const proxy = strategies(pair(), 1, RULES, {SOL: twoBook})[2];
  assert.equal(proxy.orders.length, 1); assert.equal(proxy.orders[0].symbol, "SOL"); assert.equal(proxy.orders[0].qty, 16);
  const once = 2 * 1600 * (0.00035 + 0.004375), separate = 2 * 2 * 800 * (0.00035 + 0.001);
  assert.ok(Math.abs(proxy.trade - once) < 1e-9, "priced as one order: " + proxy.trade);
  assert.ok(proxy.trade > separate * 3, "pricing each leg alone would understate the cost");
  // Today: one proposed SOL row with both holdings as its legs.
  const p = proposal(pair(), 1, RULES, {SOL: twoBook}, NO_POSITIONS);
  assert.equal(p.rows.length, 1);
  const r = p.rows[0];
  assert.equal(r.symbol, "SOL"); assert.equal(r.legs.length, 2); assert.equal(r.target, 16);
  assert.equal(r.current, 0); assert.equal(r.change, -16); assert.equal(r.result, -16);
  assert.equal(r.order.side, "sell"); assert.ok(Math.abs(r.order.bps - 43.75) < 1e-9); assert.equal(r.order.fillable, true);
  assert.ok(Math.abs(r.order.trade - 1600 * (0.00035 + 0.004375)) < 1e-9);
  // Exposure: beta 1.2 x $1,000 x 2 = $2,400. A 16-contract short at mid 100 covers $1,600.
  assert.ok(Math.abs(r.exposure - 2400) < 1e-9); assert.ok(Math.abs(r.left - 800) < 1e-9);
  // A combined order the book cannot fill reports the largest size it can fill, not a cost for the full size.
  const thin = proposal(pair(), 1, RULES, {SOL: rawBook(10)}, NO_POSITIONS).rows[0];
  assert.equal(thin.order.fillable, false); assert.equal(thin.order.maxQty, 10); assert.equal(thin.order.trade, null);
  assert.ok(thin.order.maxTrade > 0);
  assert.equal(strategies(pair(), 1, RULES, {SOL: rawBook(10)})[2].hedged, 0, "an unfillable combined order is not placed");
});

test("combined order: an existing Phoenix short reduces the change", () => {
  const at = positions => proposal(pair(), 1, RULES, {SOL: twoBook}, {...NO_POSITIONS, positions}).rows[0];
  const some = at({SOL: -5});
  assert.equal(some.current, -5); assert.equal(some.change, -11); assert.equal(some.result, -16);
  assert.equal(some.order.qty, 11); assert.ok(Math.abs(some.order.bps - (100 - (10 * 99.9 + 99) / 11) * 100) < 1e-9);
  const more = at({SOL: -20});
  assert.equal(more.change, 0); assert.equal(more.result, -20); assert.equal(more.order, null);
  assert.match(more.note, /already/); assert.ok(Math.abs(more.left - (2400 - 2000)) < 1e-9);
  const long = at({SOL: 3});
  assert.equal(long.change, -19); assert.equal(long.result, -16);
  // A position on a market no holding routes to still shows, with no change.
  const other = proposal(pair(), 1, RULES, {SOL: twoBook}, {...NO_POSITIONS, positions: {BTC: -0.5}}).rows.find(r => r.symbol === "BTC");
  assert.equal(other.current, -0.5); assert.equal(other.change, 0); assert.equal(other.legs.length, 0);
});

test("combined order: legs are summed first, then rounded down to whole Phoenix lots", () => {
  const tiny = () => [holding({notional: 33.3}), {...holding({notional: 33.3}), symbol: "Y"}];   // 0.333 contracts each
  const r = proposal(tiny(), 1, RULES, {SOL: rawBook(1e6)}, NO_POSITIONS).rows[0];
  assert.equal(r.target, 0.66); assert.equal(r.change, -0.66);
  assert.equal(strategies(tiny(), 1, RULES, {SOL: rawBook(1e6)})[2].orders[0].qty, 0.66);
  const whole = proposal(tiny(), 1, RULES, {SOL: rawBook(1e6, [], 1)}, NO_POSITIONS).rows[0];
  assert.equal(whole.target, 0); assert.equal(whole.change, 0); assert.equal(whole.order, null);
  assert.match(whole.note, /below one Phoenix lot/);
  assert.equal(strategies(tiny(), 1, RULES, {SOL: rawBook(1e6, [], 1)})[2].hedged, 0);
  // Phoenix lots can be larger than one contract: kBONK has baseLotsDecimals -2, so a lot is 100.
  assert.equal(roundLots(2_000_050, 100), 2_000_000);
});

test("combined order: when the Phoenix read fails, the page says so and does not net", () => {
  const p = proposal(pair(), 1, RULES, {SOL: twoBook}, {ok: false, error: "Phoenix data unavailable (HTTP 503)."});
  assert.equal(p.known, false); assert.match(p.error, /HTTP 503/);
  const r = p.rows[0];
  // Only the gross target is known. The additional trade size is unknown, so no order is priced.
  assert.equal(r.current, null); assert.equal(r.result, null); assert.equal(r.target, 16);
  assert.equal(r.change, null); assert.equal(r.order, null);
  assert.match(r.note, /not read/); assert.match(r.note, /unknown/);
  assert.equal(r.matched, null); assert.equal(r.riskLeft, null);
  assert.ok(Math.abs(r.targetMatched - 1600) < 1e-9, "the gross target still shows its matched size");
  assert.equal(proposal(pair(), 1, RULES, {SOL: twoBook}, null).known, false);
  assert.equal(proposal(pair(), 1, RULES, {SOL: twoBook}, null).rows[0].change, null);
});

test("combined order: a position on a market with no selected hedge is left alone", () => {
  // No holdings at all and a 3 SOL long: nothing to hedge, so no trade.
  const empty = proposal([], 1, RULES, {SOL: twoBook}, {...NO_POSITIONS, positions: {SOL: 3}});
  assert.equal(empty.rows.length, 1);
  const r = empty.rows[0];
  assert.equal(r.symbol, "SOL"); assert.equal(r.legs.length, 0); assert.equal(r.unrelated, true);
  assert.equal(r.current, 3); assert.equal(r.change, 0); assert.equal(r.result, 3); assert.equal(r.order, null);
  assert.match(r.note, /not part of this hedge/);
  assert.equal(r.matched, null); assert.equal(r.riskLeft, null);
  // A hedge on SOL does not touch an unrelated BTC long.
  const btc = proposal(pair(), 1, RULES, {SOL: twoBook}, {...NO_POSITIONS, positions: {BTC: 2}}).rows.find(x => x.symbol === "BTC");
  assert.equal(btc.change, 0); assert.equal(btc.result, 2); assert.equal(btc.order, null); assert.equal(btc.unrelated, true);
  // Legs below one lot give a target of 0: an existing long is not sold either.
  const tiny = [holding({notional: 33.3}), {...holding({notional: 33.3}), symbol: "Y"}];
  const zero = proposal(tiny, 1, RULES, {SOL: rawBook(1e6, [], 1)}, {...NO_POSITIONS, positions: {SOL: 3}}).rows[0];
  assert.equal(zero.target, 0); assert.equal(zero.change, 0); assert.equal(zero.result, 3); assert.equal(zero.order, null);
});

test("combined order: exposure matched and risk remaining are separate numbers", () => {
  const risk1 = 1000 * 0.05 * Math.sqrt(TEST);
  // Proxy, full coverage: the short matches the beta-matched value, but residual risk stays (R squared 0.8).
  const r = proposal(pair(), 1, RULES, {SOL: twoBook}, NO_POSITIONS).rows[0];
  assert.ok(Math.abs(r.matched - 1600) < 1e-9); assert.ok(Math.abs(r.exposure - 2400) < 1e-9);
  assert.ok(Math.abs(r.riskBefore - 2 * risk1) < 1e-9);
  assert.ok(r.riskLeft > 0, "a proxy leaves risk: " + r.riskLeft);
  assert.ok(Math.abs(r.riskLeft - 2 * risk1 * Math.sqrt(1 - 0.8)) < 1e-9);
  assert.equal(r.basisUnmeasured, false);
  // Half coverage of the proxy leaves more risk.
  const half = proposal(pair(), 0.5, RULES, {SOL: twoBook}, NO_POSITIONS).rows[0];
  assert.ok(Math.abs(half.riskLeft - 2 * risk1 * Math.sqrt(1 - 0.8 * 0.75)) < 1e-9);
  // Direct, full coverage: no price risk left from the hedge ratio, but basis risk is not measured.
  const d = proposal([holding({kind: "direct", r2: 1})], 1, RULES, BOOKS, NO_POSITIONS).rows[0];
  assert.equal(d.symbol, "JUP"); assert.ok(Math.abs(d.riskLeft) < 1e-9); assert.equal(d.basisUnmeasured, true);
  // An existing short larger than the target over-hedges, and risk remaining rises again.
  const over = proposal(pair(), 1, RULES, {SOL: twoBook}, {...NO_POSITIONS, positions: {SOL: -32}}).rows[0];
  assert.ok(Math.abs(over.matched - 3200) < 1e-9); assert.ok(over.riskLeft > r.riskLeft);
});

test("lot rounding: risk remaining counts the share of the holding that rounding down leaves unhedged", () => {
  const risk1 = 1000 * 0.05 * Math.sqrt(TEST);
  // The wallet holds 1.6667 JUP. JUP trades in whole lots, so the order shorts 1 JUP: 60% of the holding.
  const jup = () => {
    const h = holding({kind: "direct", r2: 1, notional: 100});
    h.direct.today.full = 1.6667; h.direct.replay.full = 1.6667;
    return h;
  };
  const one = {JUP: rawBook(1e6, [], 1)};
  assert.ok(Math.abs(lotCoverage(jup().direct.today) - 1 / 1.6667) < 1e-12);
  assert.equal(lotCoverage(holding({kind: "direct", r2: 1}).direct.today), 1, "a leg without an unrounded size counts as fully sized");
  const r = proposal([jup()], 1, RULES, one, NO_POSITIONS).rows[0];
  assert.equal(r.target, 1); assert.equal(r.change, -1);
  // The sum shows the unrounded holding size, not the already-rounded leg.
  assert.ok(Math.abs(r.want - 1.6667) < 1e-12, "want " + r.want);
  assert.ok(Math.abs(r.cover - 1 / 1.6667) < 1e-12, "cover " + r.cover);
  assert.ok(Math.abs(r.riskLeft - risk1 * (1 - 1 / 1.6667)) < 1e-9, "riskLeft " + r.riskLeft);
  assert.ok(Math.abs(r.targetRiskLeft - r.riskLeft) < 1e-12);
  // Per-holding route numbers agree: the direct route leaves 40% of the risk, not 0.
  const d = decide(jup(), 1, RULES, "today").options.direct;
  assert.ok(Math.abs(d.left - risk1 * (1 - 1 / 1.6667)) < 1e-9, "decide left " + d.left);
  assert.ok(Math.abs(d.removed - risk1 / 1.6667) < 1e-9);
  assert.ok(Math.abs(d.coverage - 1 / 1.6667) < 1e-12);
  // Without lot rounding nothing changes: a full-size direct short leaves no price risk.
  const exact = proposal([holding({kind: "direct", r2: 1})], 1, RULES, BOOKS, NO_POSITIONS).rows[0];
  assert.equal(exact.cover, 1); assert.ok(Math.abs(exact.riskLeft) < 1e-9);
});

test("combined order total: trade to open and close plus funding, summed over markets, with fillable status", () => {
  // SOL: two proxy legs, 16 contracts. JUP: one direct leg, 10 contracts. Both books fill on the first level (10 bps).
  const hs = [...pair(), {...holding({kind: "direct", r2: 1}), symbol: "J"}];
  const books = {SOL: rawBook(1e6), JUP: rawBook(1e6)};
  const p = proposal(hs, 1, RULES, books, NO_POSITIONS);
  const sol = p.rows.find(r => r.symbol === "SOL"), jup = p.rows.find(r => r.symbol === "JUP");
  const leg = n => n * 100 * (0.00035 + 0.001);
  // The order cost now includes closing the same size later on today's book, like the per-holding rows.
  assert.ok(Math.abs(sol.order.trade - leg(16)) < 1e-9, "open " + sol.order.trade);
  assert.ok(Math.abs(sol.order.close - leg(16)) < 1e-9, "close " + sol.order.close);
  assert.ok(Math.abs(sol.order.total - 2 * leg(16)) < 1e-9, "zero funding, so total is the round trip");
  assert.equal(p.totals.orders, 2); assert.equal(p.totals.fillable, true);
  assert.ok(Math.abs(p.totals.trade - 2 * leg(26)) < 1e-9, "trade " + p.totals.trade);
  assert.ok(Math.abs(p.totals.total - 2 * leg(26)) < 1e-9);
  assert.ok(Math.abs(p.totals.riskBefore - sol.riskBefore - jup.riskBefore) < 1e-9);
  assert.ok(Math.abs(p.totals.riskLeft - sol.riskLeft - jup.riskLeft) < 1e-9);
  // Each holding's share of its market's order adds up to the order total.
  assert.ok(Math.abs(sol.legs[0].cost + sol.legs[1].cost - sol.order.total) < 1e-9);
  assert.ok(Math.abs(sol.legs[0].share - 0.5) < 1e-12);
  // Funding is part of the total: a short earns a positive rate.
  const paid = proposal([holding({rate: 0.001})], 1, RULES, {SOL: rawBook(1e6)}, NO_POSITIONS);
  assert.ok(Math.abs(paid.totals.funding - (-0.001 * TEST * 10 * 100)) < 1e-9, "funding " + paid.totals.funding);
  assert.ok(Math.abs(paid.totals.total - (paid.totals.trade + paid.totals.funding)) < 1e-9);
  // One order the book cannot fill: no grand total, the fillable part is kept apart and the market is named.
  const thin = proposal(hs, 1, RULES, {SOL: rawBook(10), JUP: rawBook(1e6)}, NO_POSITIONS);
  assert.equal(thin.totals.fillable, false); assert.equal(thin.totals.total, null);
  assert.deepEqual(thin.totals.unfillable, ["SOL"]);
  assert.ok(Math.abs(thin.totals.fillableTotal - 2 * leg(10)) < 1e-9);
  // The close side counts too: an order whose close the asks cannot fill has no total.
  const oneSided = {bids: [[99.9, 1e6]], asks: [[100.1, 1]], fee: 0.00035, lot: 0.01};
  const half = proposal([holding({notional: 800})], 1, RULES, {SOL: oneSided}, NO_POSITIONS).rows[0];
  assert.equal(half.order.fillable, true); assert.equal(half.order.closeFillable, false); assert.equal(half.order.total, null);
});

test("combined order: orders below the minimum value are listed as too small to trade, not proposed", () => {
  assert.equal(RULES.minOrderUsd, 1);
  // 0.005 contracts at mid 100 is $0.50 of notional.
  const tiny = holding({notional: 0.5});
  const p = proposal([tiny], 1, RULES, {SOL: rawBook(1e6, [], 0.001)}, NO_POSITIONS);
  const r = p.rows[0];
  assert.equal(r.tooSmall, true); assert.equal(r.order, null); assert.equal(r.change, 0); assert.equal(r.result, 0);
  assert.match(r.note, /too small to trade/i); assert.match(r.note, /\$0\.50/);
  assert.equal(p.totals.orders, 0); assert.equal(p.totals.tooSmall, 1);
  assert.ok(p.unhedged.some(u => u.why === "order too small to trade"), "its holding is listed as not covered");
  // At $1 or more the order is proposed.
  assert.equal(proposal([holding({notional: 1})], 1, RULES, {SOL: rawBook(1e6, [], 0.001)}, NO_POSITIONS).rows[0].tooSmall, false);
});

test("left unhedged today uses the held-out definition: both figures agree when prices and choices agree", () => {
  // X: proxy, beta 1.2, notional 1200 = the beta-matched value, so a full-size short covers all of it.
  const x = holding({notional: 1200});
  // J: direct, 5/3 units at $600 = $1,000. JUP trades in whole lots, so a full short of 1 covers 60%.
  const jup = () => {
    const h = {...holding({kind: "direct", r2: 1, notional: 600}), symbol: "J"};
    for (const leg of [h.direct.today, h.direct.replay]) Object.assign(leg, {qty: 1, full: 5 / 3});
    return h;
  };
  const weak = {...holding({r2: 0.1}), symbol: "W"};
  const none = {symbol: "N", kind: "none", usd: 30, reason: "CoinGecko has no coin ID for this mint."};
  const cash = {symbol: "USDC", kind: "cash", usd: 500};
  const books = {SOL: rawBook(1e6), JUP: rawBook(1e6, [], 1)};
  const wallet = () => [x, jup(), weak, none, cash];
  const heldOutLeft = c => { const s = strategies(wallet(), c, RULES, books).find(s => s.id === "rule"); return s.open + s.unassessed; };
  // Half coverage: half of X is unhedged, J's half-size short rounds to 0 lots, W has no attractive hedge, N cannot be assessed.
  const half = proposal(wallet(), 0.5, RULES, books, NO_POSITIONS);
  assert.ok(Math.abs(half.uncovered - (500 + 1000 + 1000 + 30)) < 1e-6, "today " + half.uncovered);
  assert.ok(Math.abs(half.uncovered - heldOutLeft(0.5)) < 1e-6, "held-out " + heldOutLeft(0.5));
  assert.ok(Math.abs(half.uncoveredHedged - 500) < 1e-6); assert.ok(Math.abs(half.uncoveredNoOrder - 2030) < 1e-6);
  assert.deepEqual(half.shortfall.map(u => [u.symbol, Math.round(u.usd), u.share]), [["X", 500, 0.5]]);
  assert.deepEqual(half.unhedged.map(u => [u.symbol, u.why]).sort(), [["J", "below one Phoenix lot"], ["N", "cannot be assessed"], ["W", "no attractive hedge"]]);
  // Full coverage: X is fully covered, J keeps the 40% that lot rounding leaves.
  const full = proposal(wallet(), 1, RULES, books, NO_POSITIONS);
  assert.ok(Math.abs(full.uncovered - (400 + 1000 + 30)) < 1e-6, "today " + full.uncovered);
  assert.ok(Math.abs(full.uncovered - heldOutLeft(1)) < 1e-6, "held-out " + heldOutLeft(1));
  assert.deepEqual(full.shortfall.map(u => [u.symbol, Math.round(u.usd)]), [["J", 400]]);
  // An order the book cannot fill covers nothing, in both figures.
  const thin = proposal(pair(), 1, RULES, {SOL: rawBook(10)}, NO_POSITIONS);
  const thinHeld = strategies(pair(), 1, RULES, {SOL: rawBook(10)}).find(s => s.id === "rule");
  assert.equal(thin.uncovered, 2000); assert.equal(thinHeld.open, 2000);
  assert.ok(thin.unhedged.every(u => u.why === "book cannot fill the order"));
});

test("combined order: an existing short near the target keeps the holding hedged when the remaining change is too small", () => {
  // Target 10 SOL (beta 1.2 x $1,000 / 100). One lot is 0.001 SOL, worth $0.10.
  const at = pos => proposal([holding()], 1, RULES, {SOL: rawBook(1e6, [], 0.001)}, {...NO_POSITIONS, positions: {SOL: pos}});
  const exact = at(-10), near = at(-9.995), far = at(-9.9);
  const r = near.rows[0];
  assert.equal(r.tooSmall, false); assert.equal(r.smallChange, true);
  assert.equal(r.change, 0); assert.equal(r.result, -9.995); assert.equal(r.order, null);
  assert.match(r.note, /Remaining change too small to trade/); assert.match(r.note, /\$0\.50/);
  assert.ok(Math.abs(r.matched - 999.5) < 1e-9);
  assert.ok(r.riskLeft >= exact.rows[0].riskLeft && r.riskLeft < far.rows[0].riskLeft + 1, "risk left " + r.riskLeft);
  assert.ok(Math.abs(near.totals.riskBefore - exact.totals.riskBefore) < 1e-9, "the row stays in the totals");
  assert.equal(near.totals.tooSmall, 0);
  assert.equal(near.unhedged.length, 0, "the holding is not listed as having no order");
  assert.ok(Math.abs(near.uncovered - 0.5) < 1e-9, "only the 0.005 SOL gap is uncovered: " + near.uncovered);
  assert.equal(far.rows[0].change, -0.1); assert.equal(far.rows[0].smallChange, false);
  // A whole target under the minimum is still too small to trade, and its holding has no order.
  const tiny = proposal([holding({notional: 0.5})], 1, RULES, {SOL: rawBook(1e6, [], 0.001)}, NO_POSITIONS);
  assert.equal(tiny.rows[0].tooSmall, true); assert.equal(tiny.unhedged[0].why, "order too small to trade");
});

test("combined order: holdings left unhedged today are named with a reason", () => {
  const weak = {...holding({r2: 0.1}), symbol: "W"};
  const none = {symbol: "N", kind: "none", usd: 30, reason: "CoinGecko has no coin ID for this mint."};
  const skip = {symbol: "S", kind: "none", usd: 20, reason: "Not analyzed. Only the 12 largest priced holdings are scanned."};
  const cash = {symbol: "USDC", kind: "cash", usd: 500};
  const p = proposal([holding(), weak, none, skip, cash], 1, RULES, BOOKS, NO_POSITIONS);
  assert.deepEqual(p.unhedged.map(u => [u.symbol, u.why]), [["W", "no attractive hedge"], ["N", "cannot be assessed"], ["S", "not analyzed"]]);
  assert.equal(p.uncovered, 1050);
  assert.equal(proposal([holding()], 0, RULES, BOOKS, NO_POSITIONS).unhedged[0].why, "coverage is 0%");
  // A holding with no route at all (its proxy cannot be sized) is not called unattractive.
  const unsized = {...holding(), symbol: "Q", proxy: null, proxyRejected: "No proxy hedge: beta -0.31."};
  assert.equal(proposal([unsized], 1, RULES, BOOKS, NO_POSITIONS).unhedged[0].why, "no usable proxy");
  assert.equal(proposal([{...unsized, proxyRejected: undefined}], 1, RULES, BOOKS, NO_POSITIONS).unhedged[0].why, "no hedge route");
});

test("proxy rejection: each reason states the actual cause and size", () => {
  // Negative or zero beta: a short would not offset the holding, whatever the size.
  assert.match(proxyProblem({ref: "SOL", beta: -0.4, full: -0.05, qty: 0, lot: 0.01, price: 140}, "today"), /beta -0\.40/);
  assert.match(proxyProblem({ref: "SOL", beta: -0.4, full: -0.05, qty: 0, lot: 0.01, price: 140}, "today"), /today's fit with SOL/);
  assert.doesNotMatch(proxyProblem({ref: "SOL", beta: -0.4, full: -0.05, qty: 0, lot: 0.01, price: 140}, "today"), /lot/);
  // Positive beta but below one lot: the message gives the size in SOL and dollars.
  const small = proxyProblem({ref: "SOL", beta: 0.05, full: 0.0042, qty: 0, lot: 0.01, price: 140}, "today");
  assert.match(small, /0\.0042 SOL/); assert.match(small, /\$0\.59/); assert.match(small, /0\.01 SOL/); assert.match(small, /beta 0\.05/);
  const old = proxyProblem({ref: "BTC", beta: 1, full: 0.00004, qty: 0, lot: 0.0001, price: 90000}, "fit-window");
  assert.match(old, /proxy size at the end of the fit window is 0\.00004 BTC/); assert.doesNotMatch(old, /fit-window/);
  const oldBeta = proxyProblem({ref: "SOL", beta: -0.2, full: -0.01, qty: 0, lot: 0.01, price: 140}, "fit-window");
  assert.match(oldBeta, /the fit with SOL over the fit window has beta -0\.20/); assert.doesNotMatch(oldBeta, /fit-window/);
  assert.equal(proxyProblem({ref: "SOL", beta: 1.1, full: 0.1, qty: 0.1, lot: 0.01, price: 140}, "today"), null);
  // With no route at all, the verdict gives that reason instead of repeating the route class.
  const h = {...holding(), proxy: null, proxyRejected: small, reason: "No Phoenix market for this asset. Only a SOL or BTC proxy can be modeled."};
  const d = decide(h, 1);
  assert.equal(d.choice, null); assert.match(d.text, /0\.0042 SOL/);
  // A holding hedged directly does not mention the rejected proxy in its verdict.
  const direct = {...holding({kind: "direct", r2: 1}), proxyRejected: small};
  assert.doesNotMatch(decide(direct, 1).text, /lot/);
});

test("chosen route: a holding with a direct market hedged by proxy says so, and a weak hedge is partial", () => {
  const both = holding({kind: "direct", r2: 1, fillSteps: 10});   // the direct book fills only half
  const proxyLeg = holding().proxy;
  both.proxy = proxyLeg;
  const d = decide(both, 1);
  assert.equal(d.choice, "proxy");
  const r = routeOf(both, d);
  assert.equal(r.route, "proxy"); assert.equal(r.differs, true); assert.match(r.label, /SOL proxy/);
  assert.ok(Math.abs(r.share - d.options.proxy.removed / d.options.proxy.risk) < 1e-12);
  assert.equal(r.partial, r.share < RULES.partialBelow);
  // R squared 0.2 at full coverage removes 1 - sqrt(0.8) = 11% of the risk: partial.
  const weak = routeOf(holding({r2: 0.2}), {choice: "proxy", options: {proxy: {risk: 100, removed: 11}}});
  assert.equal(weak.partial, true);
  const direct = routeOf(holding({kind: "direct", r2: 1}), decide(holding({kind: "direct", r2: 1}), 1));
  assert.equal(direct.route, "direct"); assert.equal(direct.differs, false); assert.equal(direct.partial, false);
  assert.equal(routeOf(holding({r2: 0.1}), decide(holding({r2: 0.1}), 1)).route, "none");
});

test("wallet scope: plain counts and total value at today's prices", () => {
  const r = {count: 7, returned: 6, maxAnalyzed: 12, holdings: [
    {symbol: "SOL", coin: "solana", usd: 100, path: {}}, {symbol: "A", coin: "a", usd: 50.5},
    {symbol: "?", coin: null, usd: NaN}, {symbol: "B", coin: null, usd: 3},
    {symbol: "C", coin: "c", usd: 2, reason: "Not analyzed. Only the 12 largest priced holdings are scanned."},
    {symbol: "USDC", coin: "usd-coin", usd: 10, kind: "cash"}]};
  const c = holdingCounts(r);
  assert.deepEqual({...c, total: Math.round(c.total * 10) / 10}, {inWallet: 7, notReturned: 1, checked: 3, noPrice: 2, notChecked: 1, unpriced: 1, total: 165.5, maxAnalyzed: 12});
  assert.equal(holdingName({symbol: "?", mint: "AbCdEfGh12345678"}), "Unknown token (AbCd...5678)");
  assert.equal(holdingName({symbol: "", mint: "AbCdEfGh12345678"}), "Unknown token (AbCd...5678)");
  assert.equal(holdingName({symbol: "USDC", flags: [{level: "block", text: "Possible imitation token. It uses the USDC symbol"}]}), "USDC (possible fake)");
  assert.equal(holdingName({symbol: "JUP"}), "JUP");
});

test("settings in the URL: coverage and cost limit round-trip, bad values fall back", () => {
  assert.deepEqual(readSettings("?wallet=W&coverage=80&limit=30"), {coverage: 80, limit: 30});
  assert.deepEqual(readSettings("?coverage=83&limit=0"), {coverage: null, limit: null});
  assert.deepEqual(readSettings("?coverage=abc"), {coverage: null, limit: null});
  assert.deepEqual(readSettings(""), {coverage: null, limit: null});
  assert.equal(settingsSearch({wallet: "W", coverage: 80, limit: 25}), "?wallet=W&coverage=80");
  assert.equal(settingsSearch({wallet: "", coverage: 100, limit: 30}), "?coverage=100&limit=30");
});

test("Phoenix trader state: positions summed over subaccounts in contract units, open orders kept apart", () => {
  const markets = [{symbol: "SOL", baseLotsDecimals: 2}, {symbol: "kBONK", baseLotsDecimals: -2}];
  const state = {authority: "W", snapshot: {capabilities: {state: "active"}, subaccounts: [
    {subaccountIndex: 0, positions: [{symbol: "SOL", basePositionLots: "-300"}],
      orders: [{symbol: "SOL", orders: [{side: "ask", sizeRemainingLots: "50", reduceOnly: false}, {side: "bid", sizeRemainingLots: "20", reduceOnly: true}]}]},
    {subaccountIndex: 1, positions: [{symbol: "SOL", basePositionLots: "-100"}, {symbol: "kBONK", basePositionLots: "-5"}]},
    {subaccountIndex: 2}]}};
  const p = phoenixPositions(state, markets, "W");
  assert.equal(p.ok, true); assert.equal(p.status, "active");
  assert.deepEqual(p.positions, {SOL: -4, kBONK: -500});
  assert.deepEqual(p.orders, {SOL: {sell: 0.5, buy: 0.2}});
  assert.deepEqual(phoenixPositions({authority: "W", snapshot: {capabilities: {state: "uninitialized"}, subaccounts: []}}, markets, "W").positions, {});
  assert.throws(() => phoenixPositions({authority: "W"}, markets, "W"), /subaccount/);
  assert.throws(() => phoenixPositions(state, markets, "OTHER"), /another wallet/);
  const bad = sub => ({authority: "W", snapshot: {capabilities: {state: "active"}, subaccounts: [sub]}});
  assert.throws(() => phoenixPositions(bad({positions: "x"}), markets, "W"), /malformed/);
  assert.throws(() => phoenixPositions(bad({positions: [{symbol: "ZZZ", basePositionLots: "1"}]}), markets, "W"), /unknown market ZZZ/);
  assert.throws(() => phoenixPositions(bad({positions: [{symbol: "SOL", basePositionLots: "1.5"}]}), markets, "W"), /lots/);
});

test("offline example snapshot loads without a key and keeps its labels", async () => {
  const saved = process.env.COINGECKO_API_KEY;
  delete process.env.COINGECKO_API_KEY;
  try {
    const {report} = await import("../data.js");
    const r = await report(null);
    assert.equal(r.source, "snapshot");
    assert.ok(r.holdings.length >= 5 && r.holdings.every(h => h.illustrative));
    assert.ok(r.test.start - r.fit.end === 0 && r.test.end - r.test.start === TEST * DAY);
    for (const kind of ["direct", "proxy", "cash", "none"]) assert.ok(r.holdings.some(h => h.kind === kind), kind);
    assert.ok(r.holdings.filter(h => h.walk).every(h => h.walk.every(w => Number.isFinite(w.sqRemoved))), "walk-forward windows carry sqRemoved");
    assert.ok(r.holdings.some(h => h.path && decide(h, 1).choice === "none"), "at least one hedge is not attractive");
    assert.ok(r.books?.SOL?.bids?.length && r.books.SOL.lot === 0.01, "raw Phoenix books are saved for combined orders");
    assert.ok(r.phoenix?.ok && r.phoenix.status === "example", "the example has no Phoenix account to read");
    const p = proposal(r.holdings, 1, RULES, r.books, r.phoenix);
    assert.equal(new Set(p.rows.map(x => x.symbol)).size, p.rows.length, "one row per market");
    await assert.rejects(report("11111111111111111111111111111111"), /CoinGecko key/);
  } finally { if (saved !== undefined) process.env.COINGECKO_API_KEY = saved; }
});

// 13 Dec 2026, 00:08 UTC: CoinGecko had the 00:00 point for an xStock but not yet for SOL, BTC or WIF.
const at = iso => Date.parse(iso);
const D13 = at("2026-12-13T00:00:00Z"), D12 = D13 - DAY;
const series = (lastMidnight, n, live) => [...Array.from({length: n}, (_, i) => [lastMidnight - (n - 1 - i) * DAY, 100 + i]), ...(live ? [[live, 999]] : [])];

test("report date: the last UTC midnight that is at least the publish lag old", () => {
  assert.equal(PUBLISH_LAG, 75 * 60_000);
  assert.equal(reportEnd(at("2026-12-13T00:00:30Z")), D12);
  assert.equal(reportEnd(at("2026-12-13T01:14:59Z")), D12);
  assert.equal(reportEnd(at("2026-12-13T01:15:00Z")), D13);
  assert.equal(reportEnd(at("2026-12-13T23:59:59Z")), D13);
});

test("report date: just after midnight the window is full although today's point is missing", () => {
  const now = at("2026-12-13T00:01:50Z");
  const points = series(D12, 180, D13 + 10_000); // 180 midnights to 12 Dec, then a live point at 00:00:10
  assert.equal(daily(points, Math.floor(now / DAY) * DAY, 144).length, 0, "the old rule: no price exactly at today's midnight");
  const prices = daily(points, reportEnd(now), 144);
  assert.equal(prices.length, 145);
  assert.equal(prices.at(-1), 100 + 179);
  assert.deepEqual(quality(prices, prices.map(() => 1e6), NaN).filter(f => f.level === "block"), []);
});

test("report date: a late reference series moves the date back one day, or fails", () => {
  assert.equal(settledEnd(series(D13, 30), D13), D13);
  assert.equal(settledEnd(series(D12, 30, D13 + 10_000), D13), D12);
  assert.equal(settledEnd(series(D12 - DAY, 30), D13), null);
  assert.equal(settledEnd([], D13), null);
  assert.equal(settledEnd(null, D13), null);
});

test("report date: a coin without the latest daily price says why", () => {
  assert.equal(closeGap(series(D13, 30), D13), null);
  assert.match(closeGap(series(D12, 30, D13 + 10_000), D13), /not published .* 2026-12-13 .* yet/);
  assert.match(closeGap(series(D12 - 9 * DAY, 30), D13), /stop on 2026-12-03/);
  assert.match(closeGap([], D13), /no daily prices/);
  assert.equal(closeGap(series(D13, 30), D12), null, "a later point does not hide the date in use");
});

// Tokenized stocks. Phoenix lists GOOGL, TSLA and other equities; CoinGecko's RWA record names the tokens of each stock.
const equity = (symbol, extra = {}) => market(symbol, null, {baseLotsDecimals: 3, metadata: {coinGeckoId: null, assetClass: "equities", ...extra}});
const tslaRow = {symbol: "TSLAx", mint: "Xs", coin: "tesla-xstock", units: 2, decimals: 8};
const tslaCtx = {markets, marks, info: {mint: "Xs", decimals: 8}, price: 409};
const TESLA = {id: "tesla", name: "Tesla"};

test("stock ticker: the longest Phoenix equities symbol that prefixes the token symbol, with a short issuer suffix", () => {
  const list = [SOL, equity("GOOG"), equity("GOOGL"), equity("TSLA")];
  assert.equal(stockTicker("GOOGLx", list).symbol, "GOOGL");
  assert.equal(stockTicker("GOOGx", list).symbol, "GOOG");
  assert.equal(stockTicker("TSLAon", list).symbol, "TSLA");
  assert.equal(stockTicker("tslax", list).symbol, "TSLA");
  assert.equal(stockTicker("TSLA", list), null, "no issuer suffix");
  assert.equal(stockTicker("TSLAxxxx", list), null, "suffix longer than three characters");
  assert.equal(stockTicker("SOLx", list), null, "a crypto market is not a stock ticker");
  assert.equal(stockTicker("", list), null);
});

test("stock classification: the CoinGecko RWA record decides whether a token belongs to the stock", () => {
  const yes = classify(tslaRow, {...tslaCtx, stock: {market: TSLA, listed: true, rwa: TESLA}});
  assert.equal(yes.kind, "stock"); assert.equal(yes.listed, true); assert.ok(yes.checks.every(c => c.ok));
  assert.equal(yes.market.symbol, "TSLA"); assert.equal(yes.market.contracts, 2); assert.deepEqual(yes.rwa, TESLA);
  assert.ok(yes.checks.some(c => /Tesla/.test(c.detail) && /CoinGecko lists this token/.test(c.label)));
  // CoinGecko does not list the coin under that stock: not a stock token, only a proxy is modeled.
  const no = classify({...tslaRow, symbol: "TSLAI", coin: "tesla-ai-meme"}, {...tslaCtx, stock: {market: TSLA, listed: false}});
  assert.equal(no.kind, "proxy"); assert.match(no.reason, /No Phoenix market/);
  // The RWA record could not be read: the route stays unverified.
  const unread = classify(tslaRow, {...tslaCtx, stock: {market: TSLA, listed: null}});
  assert.equal(unread.kind, "stock"); assert.equal(unread.listed, false);
  assert.ok(unread.checks.some(c => !c.ok && /could not be read/.test(c.detail)));
  // A listed token whose price is far from the Phoenix mark is not hedged directly.
  assert.equal(classify(tslaRow, {...tslaCtx, price: 300, stock: {market: TSLA, listed: true, rwa: TESLA}}).kind, "proxy");
});

test("stock tracking: the Phoenix mark stays within the price tolerance of the token on every held-out day", () => {
  const token = Array.from({length: TEST + 1}, (_, i) => 400 + i);
  const good = stockTracks(token, token.map(p => p * 1.003));
  assert.equal(good.ok, true); assert.ok(Math.abs(good.maxGap - 0.003) < 1e-9);
  const off = stockTracks(token, token.map((p, i) => i === 5 ? p * 1.06 : p));
  assert.equal(off.ok, false); assert.ok(Math.abs(off.maxGap - 0.06) < 1e-9);
  assert.equal(stockTracks(token, null).ok, false, "missing marks");
  assert.equal(stockTracks(token, token.slice(1)).ok, false, "different dates");
  assert.equal(stockTracks(token, token.map((p, i) => i === 2 ? NaN : p)).ok, false);
  assert.equal(THRESHOLDS.priceTolerance, 0.05, "the stock check reuses the frozen price tolerance");
});

test("stock route: verified only when CoinGecko lists the token and the price tracked the mark", () => {
  const token = Array.from({length: TEST + 1}, () => 409), marksOk = token.map(p => p * 1.002);
  const listed = classify(tslaRow, {...tslaCtx, stock: {market: TSLA, listed: true, rwa: TESLA}});
  const ok = stockRoute(listed, token, marksOk);
  assert.equal(ok.verified, true); assert.equal(ok.check.ok, true); assert.match(ok.check.detail, /0\.20%/);
  assert.match(ok.reason, /Verified Phoenix TSLA stock perp/); assert.match(ok.reason, /Tesla/);
  assert.deepEqual(ok.stock, {ticker: "TSLA", rwa: TESLA, maxGap: ok.stock.maxGap});
  const drift = stockRoute(listed, token, token.map((p, i) => i === 3 ? p * 0.9 : p));
  assert.equal(drift.verified, false); assert.equal(drift.check.ok, false); assert.match(drift.reason, /not verified/i); assert.match(drift.reason, /10\.00%/);
  const noMarks = stockRoute(listed, token, null);
  assert.equal(noMarks.verified, false); assert.match(noMarks.check.detail, /marks missing/i);
  const unread = classify(tslaRow, {...tslaCtx, stock: {market: TSLA, listed: null}});
  const u = stockRoute(unread, token, marksOk);
  assert.equal(u.verified, false); assert.equal(u.check.ok, true); assert.match(u.reason, /RWA record/);
});

test("stock earnings: a date inside the hedge window is reported", () => {
  const now = at("2026-12-13T00:30:00Z");
  const m = equity("ORCL", {earningsDatesV2: [{date: "2026-09-10", time: "amc"}, {date: "2026-12-14", time: "amc"}, {date: "2027-03-10", time: null}]});
  assert.equal(earningsInside(m, now), "2026-12-14");
  assert.equal(earningsInside(equity("GOOGL", {earningsDatesV2: [{date: "2027-02-03", time: "amc"}]}), now), null);
  assert.equal(earningsInside(equity("SPY", {earningsDatesV2: []}), now), null);
  assert.equal(earningsInside(SOL, now), null);
  assert.equal(earningsInside(equity("X", {earningsDatesV2: [{date: "2026-12-27"}]}), now), "2026-12-27", "day 14 is inside");
  assert.equal(earningsInside(equity("X", {earningsDatesV2: [{date: "2026-12-28"}]}), now), null);
});

test("stock basis: a stock hedge keeps the tracking gap measured on the held-out days as risk", () => {
  // Without a measured gap a direct hedge behaves as before.
  assert.equal(residual(100, "direct", 1, 1), 0);
  assert.equal(residual(100, "direct", 1, 0.5), 50);
  // With a measured gap of 8% of the unhedged daily swing, a full hedge leaves 8% of the risk.
  assert.ok(Math.abs(residual(100, "direct", 1, 1, 0.08) - 8) < 1e-9);
  assert.ok(Math.abs(residual(100, "direct", 1, 0.5, 0.08) - 100 * Math.sqrt(0.25 + 0.04 ** 2)) < 1e-9);
  assert.equal(residual(100, "direct", 1, 0, 0.08), 100);
  // trackingShare: daily swing of holding plus hedge over the daily swing of the holding alone.
  const spot = [0, 100, -50, 80, 20], perfect = spot.map(v => -v), loose = [0, -90, 60, -75, -30];
  assert.equal(trackingShare(spot, perfect), 0);
  const swing = p => Math.sqrt(p.slice(1).map((v, i) => (v - p[i]) ** 2).reduce((a, b) => a + b, 0) / (p.length - 1));
  assert.ok(Math.abs(trackingShare(spot, loose) - swing(spot.map((v, i) => v + loose[i])) / swing(spot)) < 1e-12);
  assert.equal(trackingShare([0, 0, 0], [0, 1, 2]), null, "a flat holding gives no ratio");
  assert.equal(trackingShare(spot, null), null);
  // decide and proposal use the gap: risk left is no longer zero, and the basis note no longer applies.
  const h = holding({kind: "direct", r2: 1});
  h.direct.today.basis = 0.08;
  const d = decide(h, 1);
  assert.ok(Math.abs(d.options.direct.left - 0.08 * d.options.direct.risk) < 1e-9);
  const p = proposal([h], 1, RULES, BOOKS, {ok: true, status: "example", positions: {}, orders: {}});
  assert.equal(p.rows[0].basisUnmeasured, false);
  assert.ok(p.rows[0].riskLeft > 0.07 * p.rows[0].riskBefore);
  const plain = proposal([holding({kind: "direct", r2: 1})], 1, RULES, BOOKS, {ok: true, status: "example", positions: {}, orders: {}});
  assert.equal(plain.rows[0].basisUnmeasured, true);
});

test("stock route: every identity check gates it, and the held-out test uses only the days before the test window", () => {
  const token = Array.from({length: TEST + 1}, () => 409), marksOk = token.map(p => p * 1.002), prior = {token, marks: marksOk};
  const stock = {market: TSLA, listed: true, rwa: TESLA};
  // A failed mint or decimals check keeps the route unverified, even when CoinGecko lists the token and prices track.
  const wrongMint = stockRoute(classify(tslaRow, {...tslaCtx, info: {mint: "Other", decimals: 8}, stock}), token, marksOk, RULES, prior);
  assert.equal(wrongMint.verified, false); assert.equal(wrongMint.replayVerified, false); assert.match(wrongMint.reason, /Mint matches/);
  const noInfo = stockRoute(classify(tslaRow, {...tslaCtx, info: null, stock}), token, marksOk, RULES, prior);
  assert.equal(noInfo.verified, false); assert.equal(noInfo.replayVerified, false);
  const wrongDecimals = stockRoute(classify(tslaRow, {...tslaCtx, info: {mint: "Xs", decimals: 6}, stock}), token, marksOk, RULES, prior);
  assert.equal(wrongDecimals.verified, false); assert.match(wrongDecimals.reason, /decimals/i);
  // No look-ahead: a drift inside the held-out days changes today's route, not the held-out test.
  const listed = classify(tslaRow, {...tslaCtx, stock});
  const later = stockRoute(listed, token.map((p, i) => i === 9 ? p * 1.06 : p), marksOk, RULES, prior);
  assert.equal(later.verified, false, "today's route needs the latest days");
  assert.equal(later.replayVerified, true, "the held-out test keeps a stock that drifted inside the held-out days");
  const earlier = stockRoute(listed, token, marksOk, RULES, {token: token.map((p, i) => i === 2 ? p * 1.06 : p), marks: marksOk});
  assert.equal(earlier.verified, true); assert.equal(earlier.replayVerified, false); assert.equal(earlier.priorCheck.ok, false);
  assert.match(earlier.priorCheck.label, /^Held-out test only/); assert.match(earlier.priorCheck.detail, /5\.47%/);
  const none = stockRoute(listed, token, marksOk);
  assert.equal(none.verified, true); assert.equal(none.replayVerified, false, "no earlier marks: the held-out test does not use the route");
  assert.match(none.priorCheck.detail, /marks missing/i);
});

test("stock classification: an ordinary token whose symbol starts with a stock ticker keeps ordinary wording", () => {
  // The RWA record could not be read (listed null) and the token is not priced like the share.
  const meme = classify({...tslaRow, symbol: "TSLAI", coin: "tesla-ai-meme"}, {...tslaCtx, price: 0.01, stock: {market: TSLA, listed: null}});
  assert.equal(meme.kind, "proxy"); assert.match(meme.reason, /^No Phoenix market for this asset/);
  assert.ok(!meme.checks.some(c => /stock/i.test(c.label)), "no stock checks are shown");
  // Priced like the share with an unreadable record: the stock checks stay visible and the route stays unverified.
  const unread = classify(tslaRow, {...tslaCtx, stock: {market: TSLA, listed: null}});
  assert.equal(unread.kind, "stock"); assert.equal(unread.listed, false);
});

test("stock basis: the held-out decision and the held-out strategies ignore the tracking gap measured on held-out days", () => {
  const h = holding({kind: "direct", r2: 1});
  const before = JSON.stringify([decide(h, 1, RULES, "replay"), strategies([h], 1, RULES, BOOKS)]);
  h.direct.today.basis = 0.5;
  assert.equal(JSON.stringify([decide(h, 1, RULES, "replay"), strategies([h], 1, RULES, BOOKS)]), before);
  assert.notDeepEqual(decide(h, 1, RULES, "today").options.direct.left, JSON.parse(before)[0].options.direct.left);
});

// Exit check: what selling a holding returns today, and facts about tokens that cannot be hedged.
test("exit: raw token amount without float error", () => {
  assert.equal(rawAmount(2300, 6, "2300000000"), "2300000000", "a wallet row carries its raw balance");
  assert.equal(rawAmount(2_000_000_000, 5, null), "200000000000000", "an example row is converted from units");
  assert.equal(rawAmount(0.1 + 0.2, 9, null), "300000000");
  assert.equal(rawAmount(60, 9, null), "60000000000");
  assert.equal(rawAmount(1.5, 0, null), "1", "digits past the token's decimals are cut, not rounded");
  assert.equal(rawAmount(123456789.123456789, 9, null), "123456789123457000", "a float carries 15 significant digits");
  assert.equal(rawAmount(0.00000012, 9, null), "120", "a small balance prints in exponent form");
  assert.equal(rawAmount(0.0000001, 6, null), null, "less than one raw unit");
  assert.equal(rawAmount(0, 6, "0"), null);
  assert.equal(rawAmount(5, 6, "12x"), "5000000", "a malformed raw balance falls back to units");
  assert.equal(rawAmount(5, NaN, null), null);
  assert.equal(rawAmount(-1, 6, null), null);
  assert.equal(rawAmount(1e22, 6, null), null);
});

test("exit: value to compare a sell quote with", () => {
  assert.equal(exitValue({usd: 500, value: 480, units: 10, price: 49}), 500, "units times the CoinGecko price first");
  assert.equal(exitValue({usd: NaN, value: 480, units: 10, price: 49}), 480, "then the value the wallet endpoint reports");
  assert.equal(exitValue({usd: NaN, value: NaN, units: 10, price: 49}), 490, "then units times the pool price");
  assert.equal(exitValue({usd: NaN, value: null, units: 10, price: NaN}), null);
});

test("exit: cost of selling against the reference value", () => {
  assert.deepEqual(exitCost(1000, 950), {out: 950, value: 1000, cost: 50, share: 0.05});
  assert.deepEqual(exitCost(1000, 1002), {out: 1002, value: 1000, cost: -2, share: -0.002});
  assert.deepEqual(exitCost(null, 950), {out: 950, value: null, cost: null, share: null}, "no reference value: only the proceeds");
  assert.equal(exitCost(1000, NaN), null);
  assert.equal(exitCost(1000, -1), null);
});

test("exit: token facts are stated as facts, warnings only for live authorities and a known honeypot", () => {
  // Token info and pools as CoinGecko returned them for a pump.fun token in the kit sample wallet (13 Dec 2026).
  const arc = {gt_score: 52.20779220779222, holders: {count: 1076, distribution_percentage: {top_10: "92.9864", "11_20": "2.0406", "21_40": "0.978", rest: "3.995"}},
    mint_authority: "no", freeze_authority: "no", is_honeypot: "unknown"};
  const pools = [{reserve_in_usd: "8588.1557", pool_created_at: "2026-09-15T14:13:00Z"}, {reserve_in_usd: "1816.8956", pool_created_at: "2026-09-15T20:20:41Z"}];
  const lines = factLines(arc, pools);
  const text = lines.map(l => l.text).join(" | ");
  assert.match(text, /Top 10 holders own 93\.0% of the supply \(1,076 holders\)/);
  assert.match(text, /Largest pool: \$8,588 reserve reported, created 2026-09-15/);
  assert.match(text, /Mint authority: revoked/); assert.match(text, /Freeze authority: revoked/);
  assert.match(text, /Honeypot check: unknown/);
  assert.match(text, /GeckoTerminal score 52 of 100/);
  assert.ok(lines.every(l => l.level === "info"), "nothing here is a warning");
  const live = factLines({...arc, mint_authority: "yes", freeze_authority: "yes", is_honeypot: "yes"}, []);
  assert.deepEqual(live.filter(l => l.level === "warn").map(l => l.text.split(":")[0]), ["Mint authority is live", "Freeze authority is live", "Honeypot check"]);
  assert.match(live.map(l => l.text).join(" | "), /No liquidity pool found/);
  const unknown = factLines({mint_authority: null, freeze_authority: null, holders: null}, null);
  assert.match(unknown.map(l => l.text).join(" | "), /Mint authority: not reported/);
  assert.ok(!unknown.some(l => /Top 10/.test(l.text)), "a missing figure is left out, not shown as zero");
  assert.deepEqual(factLines(null, null), []);
});

test("exit: which holdings get a sell quote and token facts", () => {
  assert.equal(sellable({units: 10, kind: "proxy", usd: 500}), true);
  assert.equal(sellable({units: 10, kind: "cash", usd: 500}), false, "cash needs no sale");
  assert.equal(sellable({units: 0, kind: "none", usd: NaN}), false);
  assert.equal(sellable({units: 10, kind: "none", usd: 0.4, value: 0.4}), false, "holdings under $1 are skipped");
  assert.equal(sellable({units: 10, kind: "none", usd: NaN, value: NaN, price: NaN}), true, "a holding with no known value gets a quote");
  assert.equal(sellable({units: 10, kind: "none", usd: NaN, value: 5000, price: 500}), true, "a reported value that is not counted still gets a quote");
  assert.equal(noHedgeLeg({kind: "none"}), true);
  assert.equal(noHedgeLeg({kind: "proxy", proxy: {}}), false);
  assert.equal(noHedgeLeg({kind: "direct", direct: {today: {unverified: false}}}), false);
  assert.equal(noHedgeLeg({kind: "stock", direct: {today: {unverified: true}}}), true, "an unverified route is never chosen");
  assert.equal(noHedgeLeg({kind: "cash"}), false);
});

test("exit: the sell line states proceeds, the gap to the CoinGecko value, time and route", () => {
  const ok = {status: "ok", ...exitCost(1000, 950), impact: 0.0312, route: ["Raydium", "Whirlpool"], at: "2026-12-13T00:41:07.123Z"};
  assert.equal(exitText(ok), "Sell all now: receive $950.00 USDC. That is $50.00 (5.0%) less than its $1,000.00 value at the CoinGecko price. Jupiter quote at 2026-12-13 00:41 UTC, price impact 3.1%, route Raydium, Whirlpool.");
  // The three dollar figures of one line use one precision, so they add up as printed.
  const cents = exitText({status: "ok", ...exitCost(3443, 3441.13), impact: NaN, route: [], at: ""});
  assert.match(cents, /receive \$3,441\.13 USDC\. That is \$1\.87 \(0\.05%\) less than its \$3,443\.00 value/);
  const big = exitText({status: "ok", ...exitCost(319157, 311157), impact: NaN, route: [], at: ""});
  assert.match(big, /receive \$311,157 USDC\. That is \$8,000 \(2\.5%\) less than its \$319,157 value/);
  assert.equal(exitShort(ok), "selling it all now costs $50.00 (5.0% of its value)");
  const better = {status: "ok", ...exitCost(1000, 1002), impact: 0.0001, route: [], at: "2026-12-13T00:41:07Z"};
  assert.match(exitText(better), /That is \$2\.00 \(0\.20%\) more than its \$1,000\.00 value/);
  assert.match(exitText(better), /price impact 0\.01%\.$/);
  assert.equal(exitShort(better), "selling it all now returns $2.00 (0.20%) more than its value");
  const blind = {status: "ok", ...exitCost(null, 3.12), impact: NaN, route: ["Pump.fun"], at: "2026-12-13T00:41:07Z"};
  assert.equal(exitText(blind), "Sell all now: receive $3.12 USDC. No reliable value to compare it with. Jupiter quote at 2026-12-13 00:41 UTC, route Pump.fun.");
  assert.equal(exitShort(blind), "selling it all now returns $3.12");
  // Jupiter cannot route the whole balance: the largest part it can sell, against the value of that part.
  const part = {status: "partial", part: 0.27, ...exitCost(155232, 147063), impact: NaN, route: [], at: "2026-12-13T00:41:07Z"};
  assert.equal(exitText(part), "Sell all now: Jupiter cannot route the full amount. Its largest route sells 27% of the holding for $147,063 USDC. That is $8,169 (5.3%) less than the $155,232 value of that part at the CoinGecko price. Jupiter quote at 2026-12-13 00:41 UTC.");
  assert.equal(exitShort(part), "Jupiter can sell only 27% of it now");
  assert.equal(exitShort({...part, part: 0.996}), "Jupiter can sell only more than 99% of it now");
  assert.match(exitText({...part, part: 0.004}), /sells less than 1% of the holding/);
  assert.equal(exitText({status: "none"}), "Sell all now: Jupiter finds no sell route for this token. A reported value or pool reserve cannot be realized there.");
  assert.equal(exitShort({status: "none"}), "Jupiter finds no sell route");
  assert.equal(exitText({status: "unavailable"}), "Sell all now: quote unavailable.");
  assert.equal(exitShort({status: "unavailable"}), "");
  assert.equal(exitText(undefined), ""); assert.equal(exitShort(undefined), "");
});

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
test("exit: a Jupiter answer becomes a quote record, a partial route, no route, or unavailable", () => {
  const at = "2026-12-13T00:41:07.000Z";
  // A full route, as Jupiter returned it for 10,000 WIF on 13 Dec 2026 (USDC has 6 decimals, impact is a fraction).
  const body = {inAmount: "10000000000", outputMint: USDC, outAmount: "1120036326", priceImpactPct: "0.0046068445997119992476221279",
    routePlan: [{swapInfo: {label: "Raydium"}}, {swapInfo: {label: "Whirlpool"}}, {swapInfo: {label: "Raydium"}}, {swapInfo: {label: "x".repeat(80)}}, {}]};
  const ok = readQuote(200, body, "10000000000", at);
  assert.deepEqual(ok, {status: "ok", out: 1120.036326, impact: 0.0046068445997119992, route: ["Raydium", "Whirlpool", "x".repeat(30)], at});
  // A quote for another amount or another output token is not shown.
  assert.deepEqual(readQuote(200, body, "10000000001", at), {status: "unavailable"});
  assert.deepEqual(readQuote(200, {...body, outputMint: "Other"}, "10000000000", at), {status: "unavailable"});
  assert.deepEqual(readQuote(200, {...body, outAmount: "abc"}, "10000000000", at), {status: "unavailable"});
  assert.deepEqual(readQuote(200, null, "10000000000", at), {status: "unavailable"});
  // The balance is too large for any route: Jupiter names the part it can sell (GOOGLx on 13 Dec 2026).
  const partial = readQuote(400, {errorCode: "ROUTE_PLAN_DOES_NOT_CONSUME_ALL_THE_AMOUNT", meta: {partialInAmount: "57386711327", partialOutAmount: "147063029760"}}, "212543375288", at);
  assert.equal(partial.status, "partial"); assert.ok(Math.abs(partial.part - 0.27) < 0.0001); assert.equal(partial.out, 147063.02976);
  assert.deepEqual(readQuote(400, {errorCode: "ROUTE_PLAN_DOES_NOT_CONSUME_ALL_THE_AMOUNT"}, "5", at), {status: "none"}, "no usable part");
  assert.deepEqual(readQuote(400, {errorCode: "TOKEN_NOT_TRADABLE"}, "5", at), {status: "none"});
  assert.deepEqual(readQuote(400, {errorCode: "COULD_NOT_FIND_ANY_ROUTE"}, "5", at), {status: "none"});
  assert.deepEqual(readQuote(400, {errorCode: "SOMETHING_NEW"}, "5", at), {status: "unavailable"});
  assert.deepEqual(readQuote(429, null, "5", at), {status: "unavailable"});
  assert.deepEqual(readQuote(500, null, "5", at), {status: "unavailable"});
});

test("exit: the record compares proceeds with the counted value, and a partial route with that part of it", () => {
  const q = {status: "ok", out: 950, impact: 0.01, route: [], at: ""};
  assert.deepEqual(exitRecord({usd: 1000, value: 5000}, q), {...q, out: 950, value: 1000, cost: 50, share: 0.05});
  assert.equal(exitRecord({usd: NaN, value: 5000}, q).cost, null, "a reported value that is not counted is no reference");
  const part = exitRecord({usd: 1000}, {status: "partial", part: 0.25, out: 240, impact: NaN, route: [], at: ""});
  assert.equal(part.value, 250); assert.equal(part.cost, 10); assert.equal(part.share, 0.04);
  assert.deepEqual(exitRecord({usd: 1000}, {status: "none"}), {status: "none"});
});

test("exit: quotes go to the largest counted holdings first; facts only to analyzed holdings with no hedge leg", () => {
  const rows = [
    {symbol: "FAKE1", kind: "none", units: 1, usd: NaN, value: 9e9},                       // inflated reported value, not counted
    {symbol: "BIG", kind: "direct", units: 1, usd: 500, direct: {today: {unverified: false}}},
    {symbol: "CASH", kind: "cash", units: 1, usd: 900},
    {symbol: "SMALL", kind: "proxy", units: 1, usd: 20, proxy: {}},
    {symbol: "DUST", kind: "none", units: 1, usd: 0.2, value: 0.2},
    {symbol: "NOHEDGE", kind: "none", units: 1, usd: 50},
    {symbol: "SKIPPED", kind: "none", units: 1, usd: 40, skipped: true},
    {symbol: "SOL", kind: "none", units: 1, usd: 30, mint: SOL_MINT}
  ];
  const t = exitTargets(rows, 20, 8);
  assert.deepEqual(t.quotes.map(h => h.symbol), ["BIG", "NOHEDGE", "SKIPPED", "SOL", "SMALL", "FAKE1"]);
  assert.deepEqual(t.facts.map(h => h.symbol), ["NOHEDGE", "FAKE1"], "not a skipped row, not native SOL, not a hedged holding");
  assert.deepEqual(exitTargets(rows, 2, 1).quotes.map(h => h.symbol), ["BIG", "NOHEDGE"]);
  assert.deepEqual(exitTargets(rows, 2, 1).facts.map(h => h.symbol), ["NOHEDGE"]);
  assert.equal(noHedgeLeg({kind: "none", skipped: true}), false, "a row that was not analyzed is not labeled as having no hedge");
});

test("exit: the sell quote and the token facts change no decision and no order", () => {
  const plain = holding({kind: "proxy"}), marked = holding({kind: "proxy"});
  marked.exit = {status: "ok", ...exitCost(1000, 400), impact: 0.6, route: ["X"], at: ""};
  marked.facts = [{level: "warn", text: "Mint authority is live: the supply can grow."}];
  const ph = {ok: true, status: "example", positions: {}, orders: {}};
  for (const mode of ["today", "replay"]) assert.deepEqual(decide(marked, 1, RULES, mode), decide(plain, 1, RULES, mode));
  assert.equal(JSON.stringify(proposal([marked], 1, RULES, BOOKS, ph)), JSON.stringify(proposal([plain], 1, RULES, BOOKS, ph)));
  assert.equal(JSON.stringify(strategies([marked], 1, RULES, BOOKS)), JSON.stringify(strategies([plain], 1, RULES, BOOKS)));
});
