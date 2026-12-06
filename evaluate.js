// Out-of-sample check of the frozen thresholds: npm run evaluate (needs COINGECKO_API_KEY).
// It applies THRESHOLDS from risk.js unchanged to windows that were not used to choose them and
// writes evaluation/<date>-frozen-rules-fit-end-gate.md. Do not tune the thresholds on this output.
//
// Outcome metric: the share of squared daily dollar moves removed in the window's own 14 test days,
// 1 - sum(hedged daily change^2) / sum(unhedged daily change^2). It is not a loss reduction: a hedge can
// remove most squared daily moves and still end the 14 days with a larger loss, or the reverse.
//
// Data not used to choose the thresholds:
// 1. Assets nobody inspected while setting the rules (listed in UNSEEN), every walk-forward window.
// 2. The example assets, only windows whose test ended before the first price the 6 December 2026
//    snapshot used (HISTORY days before 2026-12-06, so 2026-07-15).
// 3. Phoenix daily marks against CoinGecko prices, for the 5% price match.
// The cost rule (25%) is not tested: it needs historical order books, which Phoenix does not offer.
//
// Pass criteria, written before the first run and not changed after it:
const CRITERIA = {
  acceptedMedian: 0.30, // C1: accepted windows remove a median of at least 30% of squared daily moves
  // C2: accepted windows beat rejected windows on that median
  maxAddedRisk: 0.20,   // C3: at most 20% of accepted windows add risk (share removed below 0)
  maxPriceMiss: 0.01    // C4: at most 1% of traded market-days miss the 5% price match
};
import {mkdir, writeFile} from "node:fs/promises";
import {DAY, daily, fitEndQuality, HISTORY, medianSqRemoved, multiplier, quality, REF_COINS, REFS, THRESHOLDS, walkForward} from "./risk.js";
const OUT = "frozen-rules-fit-end-gate";
const SUPERSEDES = "2026-12-06-frozen-rules.md";

const EXAMPLE = ["jito-staked-sol", "jupiter-exchange-solana", "bonk", "dogwifcoin", "pyth-network", "orca"];
const UNSEEN = ["jito-governance-token", "raydium", "wormhole", "drift-protocol", "kamino", "tensor", "cat-in-a-dogs-world", "popcat",
  "render-token", "helium", "book-of-meme", "msol", "jupiter-staked-sol", "pudgy-penguins", "official-trump", "fartcoin", "zeus-network",
  "nosana", "io", "parcl", "marinade", "helium-mobile", "grass", "metaplex", "shadow-token", "moo-deng", "goatseus-maximus"];
const SNAPSHOT_END = Date.UTC(2026, 11, 6);
const SEEN_FROM = SNAPSHOT_END - HISTORY * DAY; // first price date inside the snapshot's walk-forward windows
const DAYS = 365, PRIOR = 5;

if (!process.env.COINGECKO_API_KEY) throw Error("Set COINGECKO_API_KEY to run the evaluation.");
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, headers = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {headers, signal: AbortSignal.timeout(20_000), redirect: "error"});
    if (res.ok) return res.json();
    if (attempt >= 4 || (res.status !== 429 && res.status < 500)) throw Error("HTTP " + res.status);
    await sleep(Math.min(5, Number(res.headers.get("retry-after")) || attempt) * 1000);
  }
}
const cg = path => get("https://pro-api.coingecko.com/api/v3" + path, {"x-cg-pro-api-key": process.env.COINGECKO_API_KEY});
const phx = path => get("https://perp-api.phoenix.trade" + path);
const end = Math.floor(Date.now() / DAY) * DAY;
const charts = new Map();
async function chart(id) {
  if (!charts.has(id)) {
    const d = await cg(`/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${DAYS}&interval=daily`);
    charts.set(id, {prices: daily(d.prices, end, DAYS), volumes: daily(d.total_volumes, end, DAYS, false)});
  }
  return charts.get(id);
}

// Rule decision for every walk-forward window of one asset, using only data known at that window's fit end.
// gateChange counts windows whose eligibility differs from the superseded gate, which read prices and
// volumes through the end of the test window (look-ahead).
const gateChange = {onlyOld: 0, onlyNew: 0};
function windowsOf(id, series, refs, group) {
  const p = series.prices, v = series.volumes;
  const walk = walkForward(p, refs, 1, Infinity);
  const rows = [];
  for (const w of walk) {
    const testEnd = end - w.window * 14 * DAY;
    if (group === "example" && testEnd > SEEN_FROM) continue;
    // Same data quality gate as the app, with only the prices and volumes known at this window's fit end.
    const blocked = fitEndQuality(p, v, w.fitEndIx).some(f => f.level === "block");
    const offset = v.length - p.length;
    const oldBlocked = quality(p.slice(0, w.endIx + 1), v.slice(0, Math.max(0, w.endIx + 1 + offset)), NaN).some(f => f.level === "block");
    if (blocked && !oldBlocked) gateChange.onlyOld++;
    if (!blocked && oldBlocked) gateChange.onlyNew++;
    if (blocked) continue;
    const prior = walk.filter(x => x.window > w.window && x.window <= w.window + PRIOR);
    const enough = prior.length >= THRESHOLDS.minWalkWindows;
    const priorMedian = enough ? medianSqRemoved(prior) : NaN;
    const fitOk = w.qualifies;
    const accept = fitOk && enough && priorMedian >= THRESHOLDS.minSqRemoved;
    const why = accept ? "accepted" : !fitOk ? "weak fit" : !enough ? "insufficient evidence" : "walk-forward median";
    rows.push({id, group, testEnd, ref: w.ref, r2: w.r2, beta: w.beta, priorMedian, accept, why, sqRemoved: w.sqRemoved,
      lossCut: Math.abs(w.hedged) < Math.abs(w.unhedged)});
  }
  return rows;
}

const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
const pct = x => Number.isFinite(x) ? (x * 100).toFixed(1) + "%" : "n/a";
function summary(rows) {
  const acc = rows.filter(r => r.accept), rej = rows.filter(r => !r.accept);
  const s = {n: rows.length, accepted: acc.length, rejected: rej.length,
    accMedian: median(acc.map(r => r.sqRemoved)), rejMedian: median(rej.map(r => r.sqRemoved)),
    accAdded: acc.length ? acc.filter(r => r.sqRemoved < 0).length / acc.length : NaN,
    rejAdded: rej.length ? rej.filter(r => r.sqRemoved < 0).length / rej.length : NaN,
    accLossCut: acc.length ? acc.filter(r => r.lossCut).length / acc.length : NaN,
    rejLossCut: rej.length ? rej.filter(r => r.lossCut).length / rej.length : NaN,
    assets: new Set(rows.map(r => r.id)).size};
  s.c1 = s.accMedian >= CRITERIA.acceptedMedian;
  s.c2 = s.accMedian > s.rejMedian;
  s.c3 = s.accAdded <= CRITERIA.maxAddedRisk;
  return s;
}

const refsRaw = {};
for (const name of REFS) refsRaw[name] = (await chart(REF_COINS[name])).prices;
const rows = [], skipped = [];
for (const [group, ids] of [["example", EXAMPLE], ["unseen", UNSEEN]]) for (const id of ids) {
  try {
    const s = await chart(id);
    const n = s.prices.length, refs = {};
    for (const name of REFS) refs[name] = refsRaw[name].slice(refsRaw[name].length - n);
    if (n < 75) { skipped.push(`${id}: ${n} daily prices`); continue; }
    const r = windowsOf(id, s, refs, group);
    if (!r.length) skipped.push(`${id}: no eligible window`);
    rows.push(...r);
  } catch (e) { skipped.push(`${id}: ${e.message}`); }
}

// Price match: Phoenix daily mark close (candle opened at T closes at T + 1 day) against the CoinGecko
// price at T + 1 day times the contract multiplier, for active crypto markets with a CoinGecko ID.
const markets = (await phx("/v1/view/exchange/markets")).filter(m => m.marketStatus === "active" && m.metadata?.assetClass === "crypto" && m.metadata?.coinGeckoId);
const priceRows = [];
for (const m of markets) {
  const mult = multiplier(m);
  if (!mult.agrees) { skipped.push(`${m.symbol}: multiplier unclear`); continue; }
  try {
    const candles = await phx(`/v1/candles/${encodeURIComponent(m.symbol)}?timeframe=1d&startTime=${end - 120 * DAY}`);
    const s = await chart(m.metadata.coinGeckoId);
    const cgAt = new Map(s.prices.map((p, i) => [end - (s.prices.length - 1 - i) * DAY, p]));
    for (const c of Array.isArray(candles) ? candles : []) {
      const ref = cgAt.get(c.time + DAY);
      if (!(c.tradeCount > 0) || !(c.markClose > 0) || !ref) continue;
      priceRows.push({symbol: m.symbol, dev: c.markClose / (ref * mult.value) - 1});
    }
  } catch (e) { skipped.push(`${m.symbol} price match: ${e.message}`); }
  await sleep(300);
}
const devs = priceRows.map(r => Math.abs(r.dev));
const miss = devs.filter(d => d > THRESHOLDS.priceTolerance).length;
const missShare = devs.length ? miss / devs.length : NaN;
const missBy = [...new Set(priceRows.filter(r => Math.abs(r.dev) > THRESHOLDS.priceTolerance).map(r => r.symbol))];
const q = p => { const s = [...devs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const c4 = missShare <= CRITERIA.maxPriceMiss;

const groups = {"Unseen assets, all windows": rows.filter(r => r.group === "unseen"), "Example assets, windows before 2026-07-15": rows.filter(r => r.group === "example"), "All": rows};
const S = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, summary(v)]));
const all = S.All;
const r2Only = summary(rows.map(r => ({...r, accept: r.r2 >= THRESHOLDS.minR2 && r.beta > 0 && r.beta <= THRESHOLDS.maxBeta})));
const yes = b => b ? "pass" : "fail";
const date = new Date(end).toISOString().slice(0, 10);
const lines = [
  `# Frozen threshold evaluation, ${date}, data quality gate at the fit end`,
  "",
  `This run supersedes [${SUPERSEDES}](${SUPERSEDES}). That run decided whether a window counted with a data quality gate that read prices and volumes through the end of the window's test period, which is look-ahead. Here the gate sees only data known at the fit end. Thresholds and pass criteria are unchanged. Windows the old gate admitted and this gate rejects: ${gateChange.onlyOld}. Windows this gate admits and the old gate rejected: ${gateChange.onlyNew}.`,
  "",
  `Generated by \`npm run evaluate\` on ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Thresholds frozen on ${THRESHOLDS.frozenOn}: R squared ${THRESHOLDS.minR2}, beta at most ${THRESHOLDS.maxBeta}, median share of squared daily dollar moves removed ${THRESHOLDS.minSqRemoved * 100}%, at least ${THRESHOLDS.minWalkWindows} prior walk-forward windows, cost ${THRESHOLDS.maxCostShare * 100}% of risk removed, price match ${THRESHOLDS.priceTolerance * 100}%. They were not changed after this run.`,
  "",
  "Each window fits a SOL or BTC proxy on 60 daily returns and tests it on the next 14 (CoinGecko daily prices, both legs). The rule accepts the proxy only with the frozen fit thresholds and a median share of squared daily dollar moves removed of at least 30% over up to 5 earlier windows (at least 2 needed). A window counts only if the app's data quality gate passes on the 75 daily prices and volumes that end at its fit end.",
  "",
  "The outcome is the share of squared daily dollar moves removed in the window's own 14 test days: 1 minus the sum of squared hedged daily dollar changes over the sum of squared unhedged daily dollar changes. No mean is subtracted, so it is not a variance ratio. It is not a loss reduction either: a hedge can remove most squared daily moves and still end the 14 days with a larger loss, or the reverse. The column on the 14-day change reports that separately: the share of accepted windows whose hedged 14-day dollar change was smaller in size than the unhedged one.",
  "",
  "| Group | Assets | Windows | Accepted | Median share of squared daily dollar moves removed, accepted | Same, rejected | Accepted with a negative share (added squared moves) | Accepted with a smaller 14-day dollar change than unhedged | C1 | C2 | C3 |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ...Object.entries(S).map(([k, s]) => `| ${k} | ${s.assets} | ${s.n} | ${s.accepted} | ${pct(s.accMedian)} | ${pct(s.rejMedian)} | ${pct(s.accAdded)} | ${pct(s.accLossCut)} | ${yes(s.c1)} | ${yes(s.c2)} | ${yes(s.c3)} |`),
  "",
  `Rejection reasons (all windows): ${["weak fit", "insufficient evidence", "walk-forward median"].map(w => `${w} ${rows.filter(r => r.why === w).length}`).join(", ")}.`,
  `For comparison only (not a tuning input): the R squared rule alone accepts ${r2Only.accepted} windows with a median share removed of ${pct(r2Only.accMedian)} and ${pct(r2Only.accAdded)} with a negative share.`,
  "",
  `Price match: ${devs.length} traded market-days on ${new Set(priceRows.map(r => r.symbol)).size} Phoenix crypto markets over the last 120 days. Absolute mark deviation from CoinGecko times multiplier: median ${pct(q(0.5))}, 95th percentile ${pct(q(0.95))}, 99th percentile ${pct(q(0.99))}, max ${pct(Math.max(...devs))}. Days above 5%: ${miss} (${pct(missShare)})${missBy.length ? ", on " + missBy.join(", ") : ""}. C4 ${yes(c4)}. This only measures false rejections of correct contracts. No known wrong contract was available to test detection.`,
  "",
  "Criteria, set before the first run and unchanged: C1 accepted windows have a median share of squared daily dollar moves removed of at least 30%; C2 that median is above the rejected windows' median; C3 at most 20% of accepted windows have a negative share (the hedge added squared daily moves); C4 at most 1% of market-days miss the 5% price match.",
  "",
  `Verdict: ${all.c1 && all.c2 && all.c3 && c4 ? "the frozen rules met every criterion on this data." : "the frozen rules did not meet every criterion on this data: " + [!all.c1 && "C1", !all.c2 && "C2", !all.c3 && "C3", !c4 && "C4"].filter(Boolean).join(", ") + " failed (all windows)."} The cost rule (25%) is not tested, because Phoenix has no historical order books.`,
  "",
  "Caveats: windows of different assets share the same market days and overlap in their fit periods, so they are not independent and the effective sample is much smaller than the window count. The asset list was chosen by name before the run; some of these tokens could have appeared in the public test wallets, but no threshold was discussed for them. Each asset needs an unbroken run of daily prices up to today, so an asset that stopped trading or has a recent gap drops out: this is a mild selection on later data that the fit-end gate does not remove.",
  "",
  "Price and volume data: [Data provided by CoinGecko](https://www.coingecko.com). Phoenix marks: Phoenix public API.",
  ...(skipped.length ? ["", "Skipped: " + skipped.join("; ") + "."] : [])
];
await mkdir(new URL("./evaluation/", import.meta.url), {recursive: true});
const file = new URL(`./evaluation/${date}-${OUT}.md`, import.meta.url);
await writeFile(file, lines.join("\n") + "\n");
console.log(lines.join("\n"));
