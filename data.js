import {readFile} from "node:fs/promises";
import {split, bookSteps, classify, closeGap, earningsInside, exitRecord, exitTargets, factLines, proxyProblem, rawAmount, readQuote, roundLots, RULES, STABLE, DAY, dailyFunding, daily, FIT, fit, HISTORY, phoenixPositions, pickProxy, quality, REF_COINS, REFS,
  replay, reportEnd, settledEnd, SOL_MINT, stockRoute, stockTicker, TEST, trackingShare, USDC_MINT, walkForward, WSOL_MINT} from "./risk.js";

// Illustrative quantities only. Every row is identified by mint, like a wallet row.
export const EXAMPLE = [
  {mint: SOL_MINT, units: 60},
  {mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", units: 150},         // JitoSOL
  {mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", units: 20_000},       // JUP
  {mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", units: 2_000_000_000}, // BONK
  {mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", units: 10_000},      // WIF
  {mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", units: 50_000},      // PYTH
  {mint: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE", units: 45_000},       // ORCA
  {mint: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", units: 20},           // TSLAx (tokenized Tesla share)
  {mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", units: 2000},        // USDC
  {mint: "52PYbGBTCZrCXJXavXwe254iuZup4JZ1UWgCCFK9Bv7m", units: 1000}         // unrecognized token seen in a public wallet
];
export const MAX_ANALYZED = 20;
// Exit check limits per report: sell quotes (Jupiter) and token fact lookups (two CoinGecko calls each).
export const MAX_QUOTES = 20, MAX_FACTS = 8;
// The exit check may add at most this long to a report. Later answers show as "quote unavailable".
const EXIT_DEADLINE = 8000;

// A cache of loads by key. A load in progress is shared by every caller. An entry lives for `ms` after
// its load ends, so a slow load is still served from the cache. A failed load is not kept.
export function cacheStore(clock = Date.now, max = 500) {
  const map = new Map();
  function cached(key, ms, load) {
    const item = map.get(key);
    if (item?.until > clock()) return item.promise;
    const entry = {until: Infinity};
    entry.promise = Promise.resolve().then(load);
    map.set(key, entry);
    entry.promise.then(() => { entry.until = clock() + ms; }, () => { if (map.get(key) === entry) map.delete(key); });
    if (map.size > max) map.delete(map.keys().next().value);
    return entry.promise;
  }
  return {cached, has: key => map.get(key)?.until > clock(), forget: key => map.delete(key)};
}
const store = cacheStore(), cached = store.cached;
async function pool(items, size, work) {
  const out = Array(items.length);
  let next = 0;
  await Promise.all(Array.from({length: Math.min(size, items.length)}, async () => {
    while (next < items.length) { const i = next++; out[i] = await work(items[i], i); }
  }));
  return out;
}
// CoinGecko answers HTTP 429 with Retry-After when the per-minute limit is hit. Up to three attempts,
// each wait capped at 5 seconds.
async function cg(path) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch("https://pro-api.coingecko.com/api/v3" + path, {headers: {"x-cg-pro-api-key": process.env.COINGECKO_API_KEY}, signal: AbortSignal.timeout(12_000), redirect: "error"});
    if (res.ok) return res.json();
    if (res.status !== 429 || attempt >= 3) throw Error(res.status === 429 ? "Data provider rate limit. Try again later." : "Data provider unavailable (HTTP " + res.status + ").");
    await new Promise(r => setTimeout(r, Math.min(5, Number(res.headers.get("retry-after")) || attempt) * 1000));
  }
}
// A pacer: slot() resolves when the next request may start. `burst` requests start at once, later ones
// at `rate` per second, first come first served.
// slot.limited(hold, slow) reports a refusal by the server: no request starts for `hold` ms, and for
// `slow` ms after now requests start one a second.
export function pacer(rate, burst, clock = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms))) {
  let tokens = burst, stamp = clock(), holdUntil = 0, slowUntil = 0, queue = Promise.resolve();
  const run = async () => {
    for (;;) {
      // A hold can start or grow while this request waits, so it is checked again after every wait.
      if (clock() < holdUntil) { await sleep(holdUntil - clock()); continue; }
      const r = clock() < slowUntil ? 1 : rate, now = clock();
      if (now > stamp) { tokens = Math.min(burst, tokens + (now - stamp) / 1000 * r); stamp = now; }
      if (tokens >= 1 - 1e-9) break;
      await sleep(Math.max(1, Math.ceil(Math.max(0, stamp - now) + (1 - tokens) / r * 1000)));
    }
    tokens -= 1;
  };
  const slot = () => {
    const next = queue.then(run);
    queue = next.catch(() => {});   // one failed wait does not block the requests behind it
    return next;
  };
  // One request may start when the hold ends (the stamp is set one second before it), then the slow rate applies.
  slot.limited = (hold, slow) => { tokens = 0; holdUntil = Math.max(holdUntil, clock() + hold); stamp = holdUntil - 1000; slowUntil = Math.max(slowUntil, clock() + slow); };
  return slot;
}
// Phoenix's public API accepts a burst of about 20 requests and then about one a second, and answers
// HTTP 429 with Retry-After 2 beyond that (measured on 13 Dec 2026). A cold report needs 3 requests per
// market (book, funding, candles), so a wallet with many new markets is slow by this limit: about one
// second per request past the burst. Requests start in a burst of 10 and then 8 a second while Phoenix
// accepts them. After a 429 every request, waiting or new, holds for Retry-After (capped at 5 seconds),
// and then they go one a second for 30 seconds, so requests do not use up their attempts against each
// other. A 429 is retried up to six times and a server error up to three times.
const phxSlot = pacer(8, 10);
async function phx(path) {
  for (let attempt = 1; ; attempt++) {
    await phxSlot();
    const res = await fetch("https://perp-api.phoenix.trade" + path, {signal: AbortSignal.timeout(12_000), redirect: "error"});
    if (res.ok) return res.json();
    const wait = Math.min(5, Number(res.headers.get("retry-after")) || attempt) * 1000;
    if (res.status === 429) phxSlot.limited(wait, 30_000);
    if (res.status === 429 ? attempt >= 6 : attempt >= 3 || res.status < 500) throw Error("Phoenix data unavailable (HTTP " + res.status + ").");
    if (res.status !== 429) await new Promise(r => setTimeout(r, wait));
  }
}
const num = v => v === null || v === undefined || v === "" ? NaN : Number(v);

function walletRow(b) {
  return {symbol: String(b.symbol ?? "?").slice(0, 30), name: String(b.name ?? "").slice(0, 60), mint: String(b.address),
    coin: b.coingecko_coin_id || null, units: num(b.balance), decimals: Number.isInteger(b.decimals) ? b.decimals : num(b.decimals),
    raw: b.balance_raw ?? null, tokenType: b.token_type, reserve: num(b.total_reserve_in_usd), price: num(b.price_usd), value: num(b.value_usd)};
}
export const MAX_PAGES = 4, PER_PAGE = 50;
async function readWallet(owner) {
  const page = n => cg(`/onchain/wallets/${owner}/balances?networks=solana&per_page=${PER_PAGE}&page=${n}`).then(d => d.data?.attributes);
  const first = await page(1);
  if (!Array.isArray(first?.balances) || !Number.isInteger(first.total_holdings)) throw Error("Incomplete wallet response.");
  const pages = Math.min(MAX_PAGES, Math.ceil(first.total_holdings / PER_PAGE));
  const rest = await Promise.all(Array.from({length: Math.max(0, pages - 1)}, (_, i) => page(i + 2)));
  const balances = [first, ...rest].flatMap(a => Array.isArray(a?.balances) ? a.balances : []);
  const rows = balances.filter(b => b.network === "solana" && b.address).map(walletRow);
  rows.sort((a, b) => (Number.isFinite(b.value) ? b.value : -1) - (Number.isFinite(a.value) ? a.value : -1));
  return {rows, count: first.total_holdings, totalUsd: num(first.total_value_usd)};
}
async function readExample() {
  const mints = EXAMPLE.filter(e => e.mint !== SOL_MINT).map(e => e.mint);
  const data = (await cached("multi:" + mints.join(","), 86_400_000, () => cg("/onchain/networks/solana/tokens/multi/" + mints.join(",")))).data || [];
  const byMint = new Map(data.map(t => [t.attributes?.address, t.attributes]));
  const rows = EXAMPLE.map(e => {
    if (e.mint === SOL_MINT) return {symbol: "SOL", name: "Solana", mint: SOL_MINT, coin: "solana", units: e.units, decimals: 9, raw: null, tokenType: "native", reserve: NaN, price: NaN, illustrative: true};
    const a = byMint.get(e.mint) || {};
    return {symbol: String(a.symbol ?? "Unknown").slice(0, 30), name: String(a.name ?? "").slice(0, 60), mint: e.mint, coin: a.coingecko_coin_id || null,
      units: e.units, decimals: num(a.decimals), raw: null, tokenType: "spl", reserve: num(a.total_reserve_in_usd), price: num(a.price_usd), illustrative: true};
  });
  return {rows, count: rows.length, totalUsd: NaN};
}

const coinInfo = id => cached("info:" + id, 86_400_000, async () => {
  const d = await cg("/coins/" + encodeURIComponent(id) + "?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false");
  const s = d.detail_platforms?.solana;
  return s?.contract_address ? {mint: s.contract_address, decimals: s.decimal_place} : null;
});
// One request per coin, kept 10 minutes. The series for a report date is derived from it, so a report
// that moves its date back one day (see settledEnd) needs no second request.
const rawChart = id => cached("chart:" + id, 600_000, () => cg("/coins/" + encodeURIComponent(id) + "/market_chart?vs_currency=usd&days=180&interval=daily"));
async function chart(id, end) {
  const d = await rawChart(id);
  const last = Array.isArray(d.prices) ? d.prices.at(-1) : null;
  return {prices: daily(d.prices, end, HISTORY), volumes: daily(d.total_volumes, end, HISTORY, false), last: Number.isFinite(last?.[1]) ? last[1] : NaN,
    gap: closeGap(d.prices, end)};
}
// CoinGecko's real-world asset records. /rwas/list names each stock, ETF and commodity; the tickers of
// one record carry the coin ID of every issuer's token for it (xStocks, Ondo, bStocks and others).
const rwaList = () => cached("rwa:list", 86_400_000, () => cg("/rwas/list"));
const rwaCoins = id => cached("rwa:coins:" + id, 86_400_000, async () => {
  const ids = new Set();
  for (let page = 1; ; page++) {
    const tickers = (await cg(`/rwas/${encodeURIComponent(id)}/tickers?page=${page}`)).tickers || [];
    for (const t of tickers) if (t.coin_id) ids.add(t.coin_id);
    if (tickers.length < 100) break;
    // An incomplete list is not an answer: the caller then reports the record as unreadable.
    if (page >= 10) throw Error("CoinGecko RWA ticker list is longer than 10 pages.");
  }
  return ids;
});
// The Phoenix stock perp for a token's ticker, and whether CoinGecko lists the token's coin ID under a
// stock or ETF with that ticker. listed is null when the record cannot be read (the route stays unverified).
async function stockLink(row, list) {
  const market = stockTicker(row.symbol, list);
  if (!market) return {market: null, listed: null};
  try {
    const ticker = String(market.symbol).toUpperCase();
    const records = (await rwaList()).filter(r => String(r.symbol).toUpperCase() === ticker && (r.asset_type === "stock" || r.asset_type === "etf"));
    for (const r of records) if ((await rwaCoins(r.id)).has(row.coin)) return {market, listed: true, rwa: {id: r.id, name: r.name}};
    return {market, listed: false};
  } catch { return {market, listed: null}; }
}
// Exit check (information only, see risk.js). Jupiter's public quote API needs no key. Its rate limit
// header showed 100 requests per window on 13 Dec 2026 (the window length is not documented here). This
// server sends at most 80 a minute and keeps each quote 60 seconds. A refused or failed quote becomes a
// label and never fails the report.
let jupMinute = 0, jupSent = 0;
const jupQuote = (mint, amount) => cached("jup:" + mint + ":" + amount, 60_000, async () => {
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== jupMinute) { jupMinute = minute; jupSent = 0; }
  if (++jupSent > 80) return {status: "unavailable"};
  const res = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(mint)}&outputMint=${USDC_MINT}&amount=${amount}&slippageBps=50`,
    {signal: AbortSignal.timeout(8000), redirect: "error"});
  // A failure that may pass (rate limit, server error) is thrown, so it is not kept in the cache.
  if (!res.ok && res.status !== 400) throw Error("Jupiter quote unavailable (HTTP " + res.status + ").");
  return readQuote(res.status, await res.json().catch(() => null), amount, new Date().toISOString());
});
async function sellQuote(h) {
  const amount = rawAmount(h.units, h.decimals, h.raw);
  if (!amount) return {status: "unavailable"};
  return exitRecord(h, await jupQuote(h.mint === SOL_MINT ? WSOL_MINT : h.mint, amount).catch(() => ({status: "unavailable"})));
}
// Facts for a token with no hedge: holder concentration, authorities and pools, from CoinGecko onchain data.
// Only a complete answer is kept for an hour. A partial one says what is missing and is read again next time.
async function tokenFacts(mint) {
  const key = "facts:" + mint, missing = text => ({level: "info", text});
  const f = await cached(key, 3_600_000, async () => {
    const base = "/onchain/networks/solana/tokens/" + encodeURIComponent(mint);
    const [info, pools] = await Promise.all([
      cg(base + "/info").then(d => d.data?.attributes ?? null).catch(() => null),
      cg(base + "/pools").then(d => Array.isArray(d.data) ? d.data.map(p => p?.attributes) : null).catch(() => null)]);
    return {info: !!info, pools: !!pools, lines: factLines(info, pools)};
  });
  if (f.info && f.pools) return f.lines;
  store.forget(key);
  if (!f.info && !f.pools) return [missing("Token facts are unavailable right now.")];
  return [...f.lines, missing(f.info ? "Pool data is unavailable right now." : "Holder and authority data is unavailable right now.")];
}

const markets = () => cached("markets", 60_000, () => phx("/v1/view/exchange/markets"));
const marks = () => cached("marks", 60_000, async () => new Map(((await phx("/v1/markets/stats/latest")).markets || []).map(m => [m.symbol, m.mark_price])));
const book = sym => cached("book:" + sym, 45_000, () => phx("/v1/view/orderbook/" + encodeURIComponent(sym)));
// Funding is hourly and daily mark closes are final, so both are kept longer than a book. This keeps the
// number of Phoenix requests low when several wallets share markets.
const funding = (sym, end) => cached("funding:" + sym + ":" + end, 1_800_000, async () =>
  (await phx(`/v1/funding/${encodeURIComponent(sym)}/rates?startTime=${end - 2 * TEST * DAY}&endTime=${Date.now()}`)).rates || []);
// Existing Phoenix positions and resting orders of the wallet (public, no key; trader account index 0).
const traderState = owner => phx("/v1/trader/state/" + encodeURIComponent(owner));
const candles = (sym, end) => cached("candles:" + sym + ":" + end, 21_600_000, () =>
  phx(`/v1/candles/${encodeURIComponent(sym)}?timeframe=1d&startTime=${end - (2 * TEST + 2) * DAY}`));

// Phoenix mark closes on each held-out date. A candle opened at T closes at T + 1 day.
function markPath(rows, start) {
  const close = new Map((Array.isArray(rows) ? rows : []).map(c => [c.time, c.markClose]));
  const out = Array.from({length: TEST + 1}, (_, i) => close.get(start + (i - 1) * DAY));
  return out.every(p => Number.isFinite(p) && p > 0) ? out : null;
}
const recentRate = (rates, from, days) => { const f = dailyFunding(rates, from, days); return {rate: f.annual / 365, annual: f.annual, hours: f.hours, expected: f.expected}; };

async function hedgeInputs(sym, end, qtyReplay, qtyToday) {
  const [b, rates, c] = await Promise.all([book(sym).catch(() => null), funding(sym, end).catch(() => null), candles(sym, end).catch(() => null)]);
  const start = end - TEST * DAY;
  // Limitation: the held-out replay uses today's book too (replayBook), because Phoenix offers no
  // historical order books. Fill and cost in past windows are therefore estimates from today's depth.
  return {
    replayBook: b ? bookSteps(b, qtyReplay) : null, todayBook: b ? bookSteps(b, qtyToday) : null,
    funding: rates ? dailyFunding(rates, start, TEST) : null,
    prior: rates ? recentRate(rates, start - TEST * DAY, TEST) : null,
    recent: rates ? recentRate(rates, Math.floor(Date.now() / 3_600_000) * 3_600_000 - TEST * DAY, TEST) : null,
    marks: markPath(c, start),
    // The same closes for the TEST days before the fit end, for checks that the held-out test may use.
    priorMarks: markPath(c, start - TEST * DAY)
  };
}

async function analyze(row, ctx) {
  const h = {...row, flags: [], checks: []};
  const native = row.mint === SOL_MINT || row.mint === WSOL_MINT;
  const coin = native ? "solana" : row.coin;
  let info = null, series = null;
  if (!(row.units > 0)) return {...h, kind: "none", usd: 0, reason: "Zero or unreadable balance."};
  if (coin && !native) info = await coinInfo(coin).catch(() => null);
  if (coin && !STABLE.has(coin)) series = await chart(coin, ctx.end).catch(e => { h.flags.push({level: "block", text: "Price history unavailable: " + e.message}); return null; });
  const price = Number.isFinite(series?.last) ? series.last : row.price;
  h.price = price; h.usd = Number.isFinite(price) ? row.units * price : NaN;
  // Only a coin without its own Phoenix market can be a tokenized stock.
  const stock = coin && !native && !STABLE.has(coin) && !ctx.markets.some(m => m.metadata?.coinGeckoId === coin)
    ? await stockLink({...row, coin}, ctx.markets) : {market: null, listed: null};
  const c = classify(row, {markets: ctx.markets, marks: ctx.marks, info, price, stock});
  Object.assign(h, {kind: c.kind, reason: c.reason, checks: c.checks});
  h.flags.push(...c.flags);
  if (c.kind === "none" && !coin) {
    // Without a coin ID the only value is a pool quote. A thin pool makes that value unreliable.
    if (!(row.reserve >= RULES.warnReserve)) {
      if (Number.isFinite(row.value) && row.value >= 1) h.flags.push({level: "warn", text: `Reported value $${Math.round(row.value).toLocaleString("en-US")} rests on ${Number.isFinite(row.reserve) ? "$" + Math.round(row.reserve).toLocaleString("en-US") : "no"} pool reserve. Not counted.`});
      h.usd = NaN;
    } else h.usd = row.value;
    return h;
  }
  if (c.kind === "none" || c.kind === "cash" || !series) { if (!series && c.kind !== "cash" && c.kind !== "none") h.kind = "none"; return h; }
  // A coin whose latest daily price is missing says so, instead of "0 consecutive daily prices".
  if (series.gap) h.flags.push({level: "block", text: series.gap});
  else h.flags.push(...quality(series.prices, series.volumes, row.reserve));
  if (h.flags.some(f => f.level === "block")) { h.kind = "none"; h.reason = "Cannot be assessed: " + h.flags.find(f => f.level === "block").text; return h; }

  const p = series.prices, n = p.length;
  const {fit: fitWin, test: spot, today: todayWin} = split(p);
  const own = {replay: fit(fitWin, fitWin), today: fit(todayWin, todayWin)};
  h.stats = {replay: {usd: row.units * spot[0], sigma: own.replay.sigma}, today: {usd: h.usd, sigma: own.today.sigma}};
  h.path = {spot: replay(spot, spot, row.units, 0).spot};
  h.walk = walkForward(p, ctx.refs, row.units).map(w => ({...w, fitEnd: ctx.end - (w.window + 1) * TEST * DAY, end: ctx.end - w.window * TEST * DAY}));

  if (c.kind === "direct" || c.kind === "stock") {
    // qty is rounded down to whole lots. full keeps the unrounded size, so the share lost to rounding shows as risk left.
    const m = c.market, qty = m.contracts, full = row.units / m.multiplier;
    const todayMark = ctx.marks.get(m.symbol);
    const x = await hedgeInputs(m.symbol, ctx.end, qty, qty);
    // A tokenized stock becomes a direct route only when CoinGecko lists it under the stock and its price
    // tracked the Phoenix mark on every held-out day. Otherwise it stays unverified and is never chosen.
    // The held-out test decides at the fit end, so its leg is verified on the days before the test window.
    let unverified = false, replayUnverified = false;
    if (c.kind === "stock") {
      const route = stockRoute(c, spot, x.marks, RULES, {token: fitWin.slice(-TEST - 1), marks: x.priorMarks});
      h.checks.push(route.check, route.priorCheck); h.reason = route.reason; unverified = !route.verified; replayUnverified = !route.replayVerified;
      if (route.verified) { h.kind = "direct"; h.stock = route.stock; }
      const earnings = earningsInside(ctx.markets.find(k => k.symbol === m.symbol), ctx.now);
      if (earnings) h.flags.push({level: "warn", text: `${m.symbol} reports earnings on ${earnings}, inside the next ${TEST} days. The price can gap.`});
    }
    const hedgePx = x.marks || spot.map(v => v * m.multiplier);
    if (!x.marks) h.flags.push({level: "warn", text: `Phoenix ${m.symbol} daily marks missing in the test window. Hedge leg uses CoinGecko spot, so basis is not measured.`});
    const r = replay(spot, hedgePx, row.units, qty);
    // A stock perp and its token trade on different venues and hours. The gap measured on the held-out
    // days stays in today's risk figures (crypto contracts keep the "basis not measured" note). The
    // replay leg does not get it: a decision at the fit end must not use the held-out days.
    // It is measured at the unrounded size (full): the share lost to lot rounding is counted separately.
    const basis = h.stock && x.marks && qty > 0 ? trackingShare(r.spot, r.hedge.map(v => v * full / qty)) : null;
    if (basis != null) h.stock.basis = basis;
    h.direct = {market: m,
      replay: {instrument: m.symbol, unverified: replayUnverified, beta: 1, r2: 1, qty, full, notional: r.notionals[0], notionals: r.notionals, path: r.hedge, fee: m.fee, book: x.replayBook,
        funding: x.funding, dailyRate: x.prior?.rate ?? 0, source: x.marks ? "Phoenix marks" : "CoinGecko spot"},
      today: {instrument: m.symbol, unverified, beta: 1, r2: 1, qty, full, notional: qty * (todayMark || price * m.multiplier), fee: m.fee, book: x.todayBook, basis,
        dailyRate: x.recent?.rate ?? 0, annual: x.recent?.annual ?? null, fundingHours: x.recent?.hours ?? 0}};
    fundingFlags(h, m.symbol, x);
    if (qty > m.maxContracts) h.flags.push({level: "warn", text: `Size exceeds the first Phoenix leverage tier (${m.maxContracts} ${m.symbol}).`});
  }
  // Proxy route for every assessed asset, so a direct route can be compared with a proxy.
  const refFit = {}, refToday = {};
  for (const name of REFS) if (ctx.refs[name]?.length >= n) {
    const w = split(ctx.refs[name].slice(ctx.refs[name].length - n));
    refFit[name] = w.fit; refToday[name] = w.today;
  }
  const fr = pickProxy(fitWin, refFit), ft = pickProxy(todayWin, refToday);
  if (fr && ft && !(c.kind === "direct" && REFS.some(r => REF_COINS[r] === coin))) {
    const mr = ctx.refMarkets[fr.ref], mt = ctx.refMarkets[ft.ref];
    const refSpot = ctx.refs[fr.ref].slice(-TEST - 1);
    const fullReplay = row.units * spot[0] * fr.beta / refSpot[0];
    const qtyReplay = roundLots(fullReplay, mr.lot);
    const todayRefPx = ctx.marks.get(ft.ref) || ctx.refLast[ft.ref];
    const fullToday = row.units * price * ft.beta / todayRefPx;
    const qtyToday = roundLots(fullToday, mt.lot);
    const [xr, xt] = await Promise.all([hedgeInputs(fr.ref, ctx.end, qtyReplay, qtyToday), ft.ref === fr.ref ? null : hedgeInputs(ft.ref, ctx.end, qtyReplay, qtyToday)]);
    const xToday = xt || xr;
    const hedgePx = xr.marks || refSpot;
    const r = replay(spot, hedgePx, row.units, Math.max(0, qtyReplay));
    h.proxy = {
      replay: {instrument: fr.ref, ref: fr.ref, beta: fr.beta, r2: fr.r2, qty: qtyReplay, full: fullReplay, notional: r.notionals[0], notionals: r.notionals, path: r.hedge,
        fee: mr.fee, book: xr.replayBook, funding: xr.funding, dailyRate: xr.prior?.rate ?? 0, source: xr.marks ? "Phoenix marks" : "CoinGecko spot"},
      today: {instrument: ft.ref, ref: ft.ref, beta: ft.beta, r2: ft.r2, qty: qtyToday, full: fullToday, notional: qtyToday * todayRefPx, fee: mt.fee, book: xToday.todayBook,
        dailyRate: xToday.recent?.rate ?? 0, annual: xToday.recent?.annual ?? null, fundingHours: xToday.recent?.hours ?? 0}
    };
    // A proxy that cannot be sized is not a data warning: its own reason shows in the route comparison,
    // and in the verdict only when no other route is chosen.
    const problem = proxyProblem({ref: ft.ref, beta: ft.beta, full: fullToday, qty: qtyToday, lot: mt.lot, price: todayRefPx}, "today")
      || proxyProblem({ref: fr.ref, beta: fr.beta, full: fullReplay, qty: qtyReplay, lot: mr.lot, price: refSpot[0]}, "fit-window");
    if (problem) { h.proxyRejected = problem; h.proxy = null; }
    else if (!xr.marks) h.flags.push({level: "warn", text: `Phoenix ${fr.ref} daily marks missing in the test window. Proxy leg uses CoinGecko spot.`});
  }
  return h;
}
function fundingFlags(h, sym, x) {
  if (!x.funding) h.flags.push({level: "warn", text: `Phoenix ${sym} funding history unavailable. Funding assumed zero.`});
  else if (x.funding.hours < x.funding.expected * 0.9)
    h.flags.push({level: "warn", text: `Phoenix ${sym} funding covers ${x.funding.hours} of ${x.funding.expected} test-window hours. Gaps use the window average.`});
}

async function loadReport(owner, now) {
  // The wallet's Phoenix account is read from the start, beside the balances, so it adds no time at the end.
  const state = owner ? traderState(owner).then(s => ({s}), e => ({e})) : null;
  const [{rows, count, totalUsd}, list, markMap, solRaw] = await Promise.all([
    owner ? readWallet(owner) : readExample(), markets(), marks(), rawChart("solana")]);
  if (!Array.isArray(list) || !list.length) throw Error("Phoenix directory unavailable.");
  // The report date: the last UTC midnight old enough for CoinGecko to have published it, moved back
  // one day if the SOL reference still lacks it.
  const end = settledEnd(solRaw.prices, reportEnd(now));
  if (end === null) throw Error("CoinGecko daily prices are delayed. Try again later.");
  const [solChart, btcChart] = await Promise.all([chart("solana", end), chart("bitcoin", end)]);
  const refs = {SOL: solChart.prices, BTC: btcChart.prices}, refLast = {SOL: solChart.last, BTC: btcChart.last};
  const refMarkets = {};
  for (const name of REFS) {
    const m = list.find(x => x.symbol === name && x.marketStatus === "active" && x.metadata?.coinGeckoId === REF_COINS[name]);
    if (m) refMarkets[name] = {fee: m.takerFee, lot: 10 ** -(m.baseLotsDecimals ?? 0)};
    else delete refs[name];
  }
  // Rows without a coin ID need no extra requests, so they are always classified.
  // Priced analysis is limited to the largest MAX_ANALYZED holdings that have a coin ID.
  let priced = 0;
  const analyzed = [], skipped = [];
  for (const row of rows) (!row.coin || priced++ < MAX_ANALYZED ? analyzed : skipped).push(row);
  const ctx = {end, now, markets: list, marks: markMap, refs, refLast, refMarkets};
  const holdings = await pool(analyzed, 4, row => analyze(row, ctx).catch(e => ({...row, kind: "none", reason: "Cannot be assessed: " + e.message, flags: [], checks: []})));
  for (const row of skipped) holdings.push({...row, usd: row.value, kind: "none", skipped: true, reason: `Not analyzed. Only the ${MAX_ANALYZED} largest priced holdings are scanned.`, flags: [], checks: []});
  // Raw books for every market a hedge leg uses, so legs on the same market are priced as one order.
  const symbols = new Set(holdings.flatMap(h => ["direct", "proxy"].flatMap(k => [h[k]?.replay?.instrument, h[k]?.today?.instrument])).filter(Boolean));
  const books = {};
  // Exit check, while the books and positions load. It never fails the report.
  const targets = exitTargets(holdings, MAX_QUOTES, MAX_FACTS);
  const exits = Promise.all([
    pool(targets.quotes, 3, async h => { h.exit = await sellQuote(h); }),
    pool(targets.facts, 3, async h => { h.facts = await tokenFacts(h.mint); })]).catch(() => {});
  await Promise.all([...symbols].map(async sym => {
    const m = list.find(x => x.symbol === sym), b = await book(sym).catch(() => null);
    if (m && Array.isArray(b?.bids) && Array.isArray(b?.asks))
      books[sym] = {bids: b.bids, asks: b.asks, fee: m.takerFee, lot: 10 ** -(m.baseLotsDecimals ?? 0), lotDecimals: m.baseLotsDecimals ?? 0};
  }));
  // The wallet's existing Phoenix positions. A failed read is reported and nothing is netted.
  const failed = e => ({ok: false, error: "Phoenix positions could not be read: " + e.message});
  const phoenix = owner
    ? await state.then(r => { if (r.e) return failed(r.e); try { return phoenixPositions(r.s, list, owner); } catch (e) { return failed(e); } })
    : {ok: true, status: "example", positions: {}, orders: {}};
  // The exit check is information: it gets a deadline, and a quote that is not back by then shows as unavailable.
  let timer;
  await Promise.race([exits, new Promise(r => { timer = setTimeout(r, EXIT_DEADLINE); })]);
  clearTimeout(timer);
  for (const h of targets.quotes) h.exit ??= {status: "unavailable"};
  const sol = refs.SOL ? refs.SOL.slice(-TEST - 1) : [];
  let event = null;
  for (let i = 1; i < sol.length; i++) {
    const change = sol[i] / sol[i - 1] - 1;
    if (!event || Math.abs(change) > Math.abs(event.change)) event = {index: i, from: end - (TEST - i + 1) * DAY, to: end - (TEST - i) * DAY, change};
  }
  return {source: owner ? "wallet" : "example", readAt: new Date().toISOString(), end,
    fit: {start: end - (TEST + FIT) * DAY, end: end - TEST * DAY}, test: {start: end - TEST * DAY, end}, today: {start: end - FIT * DAY, end},
    count, returned: rows.length, totalUsd, analyzed: analyzed.length, maxAnalyzed: MAX_ANALYZED, event, holdings, books, phoenix};
}
// Whether a report for this wallet (or the example) is in the cache, so serving it costs no upstream call.
// A report that is still loading also counts: a second request for it shares the same load.
export const reportCached = owner => store.has("report:" + (owner || "example"));
// A counter that allows `limit` calls per minute. Used by the server for reports that are not cached.
export function minuteBudget(limit, clock = Date.now) {
  let left = limit, since = clock();
  return () => {
    if (clock() - since >= 60_000) { since = clock(); left = limit; }
    if (left <= 0) return false;
    left--; return true;
  };
}
export async function report(owner, now = Date.now()) {
  try {
    if (!process.env.COINGECKO_API_KEY) throw Error("Live data requires a server-side CoinGecko key.");
    return await cached("report:" + (owner || "example"), 45_000, () => loadReport(owner, now));
  } catch (e) {
    if (owner) throw e;
    const saved = JSON.parse(await readFile(new URL("./sample.json", import.meta.url), "utf8"));
    return {...saved, source: "snapshot", note: e.message};
  }
}
