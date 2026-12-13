// Pure risk math shared by the server and the browser. No network or file access.
export const DAY = 86_400_000;
export const FIT = 60;      // daily returns used to fit a proxy
export const TEST = 14;     // later daily returns held out from every fit
export const WINDOWS = 6;   // walk-forward windows, each FIT returns then TEST returns
export const HISTORY = FIT + TEST * WINDOWS; // returns needed for every window
export const STEPS = 20;    // coverage steps of 5%
export const SOL_MINT = "11111111111111111111111111111111";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const REFS = ["SOL", "BTC"];
export const REF_COINS = {SOL: "solana", BTC: "bitcoin"};

// Decision thresholds, frozen on 6 December 2026. Do not tune them on evaluation output
// (`npm run evaluate`). They are policy choices, not fitted values, and some were set after seeing
// the example, so they are provisional until an out-of-sample check supports them.
export const THRESHOLDS = Object.freeze({
  frozenOn: "2026-12-06",
  // Set 5 Dec 2026 in the first release (f50a1f4), before any walk-forward test existed:
  // a proxy must explain at least 35% of fit-window return variance, with 0 < beta <= 3.
  minR2: 0.35,
  maxBeta: 3,
  // Set 6 Dec 2026 (e6ae5e2). First 20%, raised to 30% after seeing the PYTH proxy pass at 27%.
  // This one was chosen with the example in view. Median of the share of squared daily dollar
  // moves removed across walk-forward windows (see walkForward; not a variance ratio).
  minSqRemoved: 0.3,
  // Set 6 Dec 2026 together with the walk-forward rule: a proxy is judged only with at least two
  // walk-forward windows. Fewer windows is "insufficient held-out evidence" and the proxy is rejected.
  minWalkWindows: 2,
  // Set 6 Dec 2026 (e6ae5e2) as a round default while the example was visible: expected cost over
  // TEST days at most 25% of the one-sigma risk removed. The page lets the user change it.
  maxCostShare: 0.25,
  // Set 6 Dec 2026 (e6ae5e2) as a round default: Phoenix mark within 5% of the CoinGecko price
  // times the contract multiplier. Catches a wrong multiplier (1000x) or a different asset.
  priceTolerance: 0.05
});

export const RULES = {
  ...THRESHOLDS,
  minVolume: 25_000,    // median daily USD volume below this: cannot assess
  warnVolume: 500_000,
  maxStale: 0.25,       // share of unchanged daily prices: cannot assess above this
  warnStale: 0.10,
  jump: 0.5,            // single daily move flagged as noisy
  warnReserve: 50_000,  // onchain pool reserve in USD
  // Set 6 Dec 2026 after QA cycle 2 (not fitted): a proposed order below this notional in USD is listed
  // as too small to trade instead of proposed. Phoenix states no minimum order value beyond one lot.
  minOrderUsd: 1,
  // Set 6 Dec 2026 after QA cycle 2 (a display label only): a chosen hedge that removes less than this
  // share of the holding's one-sigma risk is labeled partial.
  partialBelow: 0.5
};
delete RULES.frozenOn;

export const STABLE = new Set(["usd-coin", "tether", "usds", "paypal-usd", "ethena-usde", "first-digital-usd", "usd1-wlfi", "dai", "global-dollar", "usdtb"]);
const WELL_KNOWN = new Set(["SOL", "WSOL", "USDC", "USDT", "JUP", "BONK", "WIF", "JTO", "PYTH", "RAY", "ORCA", "BTC", "ETH", "JITOSOL", "MSOL"]);

// Oldest-first run of consecutive UTC midnight values ending exactly at `end`.
export function daily(points, end, need, positive = true) {
  const map = new Map();
  for (const [t, v] of Array.isArray(points) ? points : [])
    if (Number.isSafeInteger(t) && t % DAY === 0 && Number.isFinite(v) && (positive ? v > 0 : v >= 0)) map.set(t, v);
  const out = [];
  for (let i = 0; i <= need; i++) {
    const v = map.get(end - i * DAY);
    if (v === undefined) break;
    out.push(v);
  }
  return out.reverse();
}

// CoinGecko publishes each coin's 00:00 UTC daily price some time after midnight, and not at the same
// moment for every coin (13 Dec 2026, 00:08 UTC: the point existed for an xStock, not yet for SOL, BTC
// or WIF). A report therefore ends on the last UTC midnight that is at least PUBLISH_LAG old.
export const PUBLISH_LAG = 75 * 60_000;
export const reportEnd = (now, lag = PUBLISH_LAG) => Math.floor((now - lag) / DAY) * DAY;
const hasClose = (points, t) => Array.isArray(points) && points.some(([x, v]) => x === t && Number.isFinite(v) && v > 0);
// The report date a reference series supports: `end`, or the day before when the point at `end` is
// still missing. null when both are missing (the provider is delayed by more than a day).
export function settledEnd(points, end) {
  return hasClose(points, end) ? end : hasClose(points, end - DAY) ? end - DAY : null;
}
// Why a coin has no daily price at `end`, as a sentence. null when the price is there.
export function closeGap(points, end) {
  if (hasClose(points, end)) return null;
  let latest = -Infinity;
  for (const [t, v] of Array.isArray(points) ? points : [])
    if (Number.isSafeInteger(t) && t % DAY === 0 && t < end && Number.isFinite(v) && v > 0) latest = Math.max(latest, t);
  const date = t => new Date(t).toISOString().slice(0, 10);
  if (latest === -Infinity) return "CoinGecko has no daily prices for this coin.";
  if (latest === end - DAY) return `CoinGecko has not published this coin's daily price for ${date(end)} 00:00 UTC yet. Try again in a few minutes.`;
  return `CoinGecko daily prices for this coin stop on ${date(latest)}.`;
}

// Split oldest-first daily prices ending today into the fit window, the held-out test window that
// follows it, and today's fit window. fit and test share one boundary price; no test return is in fit.
export function split(prices) {
  const n = prices.length;
  if (n < FIT + TEST + 1) throw Error("Not enough history for one fit and test.");
  return {fit: prices.slice(n - TEST - 1 - FIT, n - TEST), test: prices.slice(n - TEST - 1), today: prices.slice(n - FIT - 1)};
}

export const returns = prices => prices.slice(1).map((p, i) => p / prices[i] - 1);
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN; };
export const rms = xs => xs.length ? Math.sqrt(mean(xs.map(x => x * x))) : 0;

// Ordinary least squares of asset returns on reference returns over one window of prices.
export function fit(asset, ref) {
  if (asset.length !== ref.length || asset.length < 3) throw Error("Fit needs two equal price windows.");
  const y = returns(asset), x = returns(ref);
  const mx = mean(x), my = mean(y);
  const cov = mean(x.map((v, i) => (v - mx) * (y[i] - my)));
  const vx = mean(x.map(v => (v - mx) ** 2)), vy = mean(y.map(v => (v - my) ** 2));
  return {beta: vx > 0 ? cov / vx : 0, r2: vx * vy > 0 ? cov ** 2 / (vx * vy) : 0, sigma: Math.sqrt(vy), n: y.length};
}
export const qualifies = (f, rules = RULES) => f.beta > 0 && f.beta <= rules.maxBeta && f.r2 >= rules.minR2;

// Pick SOL or BTC by fit-window R squared. `refs` maps name to a price window of equal length.
export function pickProxy(asset, refs) {
  let best = null;
  for (const name of REFS) {
    if (!refs[name]) continue;
    const f = {ref: name, ...fit(asset, refs[name])};
    if (!best || f.r2 > best.r2) best = f;
  }
  return best;
}

// Data quality from the latest FIT + TEST window. Returns flags; "block" means cannot be assessed.
export function quality(prices, volumes, reserve, rules = RULES) {
  const flags = [];
  const need = FIT + TEST + 1;
  if (prices.length < need) {
    flags.push({level: "block", text: `Only ${prices.length} consecutive daily prices. One fit and test needs ${need}.`});
    return flags;
  }
  const window = prices.slice(-need), r = returns(window);
  const stale = r.filter(x => x === 0).length / r.length;
  if (stale > rules.maxStale) flags.push({level: "block", text: `${Math.round(stale * 100)}% of daily prices did not change. The price series is stale.`});
  else if (stale > rules.warnStale) flags.push({level: "warn", text: `${Math.round(stale * 100)}% of daily prices did not change.`});
  const vol = volumes.slice(-need);
  if (vol.length >= FIT) {
    const m = median(vol);
    if (m < rules.minVolume) flags.push({level: "block", text: `Median daily volume ${usd(m)}. Too thin for a reliable price history.`});
    else if (m < rules.warnVolume) flags.push({level: "warn", text: `Median daily volume ${usd(m)}. Prices may be noisy.`});
  } else flags.push({level: "warn", text: "Daily volume history is incomplete."});
  const big = Math.max(...r.map(Math.abs));
  if (big > rules.jump) flags.push({level: "warn", text: `A single daily move of ${Math.round(big * 100)}%. Beta may be distorted.`});
  if (Number.isFinite(reserve) && reserve < rules.warnReserve) flags.push({level: "warn", text: `Onchain pool reserve ${usd(reserve)}. Selling the token itself may cost more than any hedge.`});
  return flags;
}
// The same quality gate as the app, applied to one walk-forward window with only the data known at its
// fit end: prices[0..fitEndIx] and the volumes up to that date. volumes ends on the same date as prices
// and may be longer or shorter; it is aligned from the end.
export function fitEndQuality(prices, volumes, fitEndIx, rules = RULES) {
  const offset = volumes.length - prices.length;
  return quality(prices.slice(0, fitEndIx + 1), volumes.slice(0, Math.max(0, fitEndIx + 1 + offset)), NaN, rules);
}
const usd = n => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US", Math.abs(n) < 100 ? {minimumFractionDigits: 2, maximumFractionDigits: 2} : {maximumFractionDigits: 0});
// Why a proxy route cannot be sized. leg: {ref, beta, full (unrounded size in ref units), qty (lot-rounded),
// lot, price (ref price)}. when: "today" or "fit-window". Returns a sentence, or null if the size is usable.
export function proxyProblem(leg, when) {
  const today = when === "today";
  if (!(leg.beta > 0))
    return `No proxy hedge: ${today ? `today's fit with ${leg.ref}` : `the fit with ${leg.ref} over the fit window`} has beta ${Number(leg.beta).toFixed(2)}, so a ${leg.ref} short would not offset this holding.`;
  if (!(leg.qty > 0)) {
    const size = Number(Number(leg.full).toPrecision(2));
    return `No proxy hedge: with beta ${leg.beta.toFixed(2)} to ${leg.ref}, ${today ? "today's proxy size" : "the proxy size at the end of the fit window"} is ${size} ${leg.ref} (about ${usd(leg.full * leg.price)}), below one Phoenix ${leg.ref} lot (${leg.lot} ${leg.ref}).`;
  }
  return null;
}
const costPhrase = n => n >= 0 ? `for about ${usd(n)}` : `while earning about ${usd(-n)} after fees`;

// Contract multiplier from the Phoenix symbol and description. kBONK tracks 1000 BONK.
export function multiplier(market) {
  const bySymbol = /^k[A-Z0-9]+$/.test(market.symbol) ? 1000 : 1;
  const m = /tracks the value of ([\d,]+) units/i.exec(market.metadata?.description || "");
  const byText = m ? Number(m[1].replace(/,/g, "")) : null;
  return {value: bySymbol, agrees: byText === null || byText === bySymbol, stated: byText};
}

// Phoenix stock perp for a tokenized stock symbol: the longest equities market symbol that prefixes the
// token symbol, followed by an issuer suffix of one to three characters (GOOGLx, TSLAon). null if none.
// The symbol only proposes a ticker. CoinGecko's RWA record must confirm it (see classify).
export function stockTicker(symbol, markets) {
  const s = String(symbol || "").toUpperCase();
  let best = null;
  for (const m of markets || []) {
    if (m.metadata?.assetClass !== "equities") continue;
    const t = String(m.symbol).toUpperCase(), extra = s.length - t.length;
    if (extra >= 1 && extra <= 3 && s.startsWith(t) && (!best || t.length > best.symbol.length)) best = m;
  }
  return best;
}

// Did the Phoenix mark stay within `tol` of the token price on every held-out day? token and marks are
// daily closes on the same dates (CoinGecko and Phoenix). Missing or misaligned marks fail.
export function stockTracks(token, marks, tol = RULES.priceTolerance) {
  if (!Array.isArray(token) || !Array.isArray(marks) || !token.length || token.length !== marks.length) return {ok: false, maxGap: null};
  let maxGap = 0;
  for (let i = 0; i < token.length; i++) {
    const gap = Math.abs(marks[i] / token[i] - 1);
    if (!Number.isFinite(gap)) return {ok: false, maxGap: null};
    maxGap = Math.max(maxGap, gap);
  }
  return {ok: maxGap <= tol, maxGap};
}

// Final state of a tokenized stock route. c is the classify result of kind "stock"; token and marks are
// the held-out daily closes. Verified means: CoinGecko's RWA record lists the token under the stock, and
// the token price tracked the Phoenix mark on every held-out day. One token is then hedged as one share.
//
// prior = {token, marks} holds the same closes for the days before the test window. The held-out test may
// use the route only when it tracked on those earlier days (replayVerified), so a drift inside the held-out
// days cannot remove a stock from its own test. Every identity check of classify must pass in both cases.
export function stockRoute(c, token, marks, rules = RULES, prior = null) {
  const tol = rules.priceTolerance, sym = c.market.symbol, pc = x => (x * 100).toFixed(2) + "%";
  const t = stockTracks(token, marks, tol), b = prior ? stockTracks(prior.token, prior.marks, tol) : {ok: false, maxGap: null};
  const check = {label: "Token price tracked the Phoenix mark on every held-out day", ok: t.ok,
    detail: t.maxGap === null ? `Phoenix ${sym} daily marks missing in the test window` : `Largest gap ${pc(t.maxGap)} over ${token.length} daily closes (limit ${pc(tol)})`};
  const priorCheck = {label: "Held-out test only: token price tracked the Phoenix mark in the days before the test window", ok: b.ok,
    detail: b.maxGap === null ? `Phoenix ${sym} daily marks missing before the test window` : `Largest gap ${pc(b.maxGap)} over ${prior.token.length} daily closes (limit ${pc(tol)})`};
  const failed = (c.checks || []).filter(k => !k.ok).map(k => k.label);
  const identity = c.listed === true && !failed.length;
  if (identity && t.ok)
    return {verified: true, replayVerified: b.ok, check, priorCheck, stock: {ticker: sym, rwa: c.rwa, maxGap: t.maxGap},
      reason: `Verified Phoenix ${sym} stock perp. CoinGecko lists this token under ${c.rwa.name}, and its price stayed within ${pc(t.maxGap)} of the Phoenix mark over the held-out days. One token is hedged as one share.`};
  const why = failed.length === 1 && c.listed !== true ? "CoinGecko's RWA record for this stock could not be read"
    : failed.length ? "these checks failed: " + failed.join("; ")
    : t.maxGap === null ? `Phoenix ${sym} daily marks are missing in the test window`
    : `the token price moved ${pc(t.maxGap)} away from the Phoenix mark on a held-out day`;
  return {verified: false, replayVerified: identity && b.ok, check, priorCheck, stock: null,
    reason: `Phoenix lists a ${sym} stock perp and its price matches today, but the route is not verified: ${why}. Not used as a direct hedge.`};
}

// The first earnings date of a Phoenix stock market inside the next `days` days, as YYYY-MM-DD, or null.
export function earningsInside(market, now, days = TEST) {
  const today = new Date(now).toISOString().slice(0, 10), last = new Date(now + days * DAY).toISOString().slice(0, 10);
  const dates = (market?.metadata?.earningsDatesV2 || []).map(e => e?.date).filter(d => typeof d === "string" && d >= today && d <= last).sort();
  return dates[0] || null;
}

// Classify one holding. ctx: markets (Phoenix list), marks (symbol to mark price),
// info (CoinGecko Solana platform {mint, decimals} or null), price (CoinGecko USD),
// stock ({market, listed, rwa}: the Phoenix stock perp for the token's ticker and whether CoinGecko's RWA
// record lists the token under that stock; listed is null when the record could not be read).
// Kinds: direct (verified one-to-one contract), stock (stock perp for a tokenized stock; verified later
// by stockRoute), proxy (SOL or BTC beta hedge only), cash (verified stablecoin), none (cannot be assessed).
export function classify(row, ctx) {
  const checks = [], flags = [];
  const check = (label, ok, detail) => { checks.push({label, ok: !!ok, detail}); return !!ok; };
  const symbol = String(row.symbol || "").toUpperCase();
  if (!row.coin) {
    if (WELL_KNOWN.has(symbol)) {
      flags.push({level: "block", text: `Possible imitation token. It uses the ${row.symbol} symbol, but CoinGecko does not recognize this mint.`});
      return {kind: "none", checks, flags, reason: `Unverified token using the ${row.symbol} symbol. CoinGecko does not recognize this mint.`};
    }
    return {kind: "none", checks, flags, reason: "CoinGecko has no coin ID for this mint. No price history to assess."};
  }
  const native = row.mint === SOL_MINT || row.mint === WSOL_MINT;
  const coin = native ? "solana" : row.coin;
  const mintOk = check("Mint matches CoinGecko's Solana contract", native || (ctx.info?.mint && ctx.info.mint === row.mint),
    native ? "Native SOL or wrapped SOL" : ctx.info?.mint ? `CoinGecko lists ${ctx.info.mint}` : "No Solana contract listed for this coin ID");
  if (STABLE.has(row.coin)) {
    if (mintOk) return {kind: "cash", checks, flags, reason: "Verified stablecoin mint. Excluded from price-risk hedging."};
    flags.push({level: "block", text: `Mint is not the ${row.symbol} contract that CoinGecko lists. Treat as unverified.`});
    return {kind: "none", checks, flags, reason: `Unverified ${row.symbol}: this mint differs from the contract CoinGecko lists for ${row.coin}.`};
  }
  const decOk = native ? row.decimals === 9 : Number.isInteger(ctx.info?.decimals) && ctx.info.decimals === row.decimals;
  const rawOk = row.raw == null || Math.abs(Number(row.raw) / 10 ** row.decimals - row.units) <= Math.max(1e-9, row.units * 1e-9);
  check("Token decimals agree", decOk && rawOk, `Wallet ${row.decimals ?? "unknown"}, CoinGecko ${native ? 9 : ctx.info?.decimals ?? "unknown"}${rawOk ? "" : ", raw balance disagrees"}`);
  const priceCheck = (sym, mult) => {
    const mark = ctx.marks?.get(sym);
    const ratio = mark && ctx.price ? mark / (ctx.price * mult) : NaN;
    return check("Phoenix mark matches CoinGecko price", Number.isFinite(ratio) && Math.abs(ratio - 1) <= RULES.priceTolerance,
      Number.isFinite(ratio) ? `Mark ${mark} vs ${(ctx.price * mult).toPrecision(6)} expected (${((ratio - 1) * 100).toFixed(2)}%)` : "Mark or price unavailable");
  };
  const marketOf = (m, mult, contracts, lot) => ({symbol: m.symbol, multiplier: mult, lot, contracts, fee: m.takerFee, isolatedOnly: !!m.isolatedOnly,
    maxContracts: (m.leverageTiers?.[0]?.maxSizeBaseLots ?? Infinity) * lot});
  const tooSmall = lot => `Too small to hedge directly: below one Phoenix lot (${lot}).`;
  const hits = (ctx.markets || []).filter(m => m.metadata?.coinGeckoId === coin);
  if (!hits.length) {
    // Tokenized stocks (xStocks and other issuers). The symbol proposes a Phoenix stock perp; CoinGecko's
    // RWA record must list the token under that stock. A token it does not list is not a stock token.
    const st = ctx.stock ?? {market: stockTicker(row.symbol, ctx.markets), listed: null};
    const stock = st.market;
    const ordinary = {kind: "proxy", coin, checks, flags, reason: "No Phoenix market for this asset. Only a SOL or BTC proxy can be modeled."};
    if (!stock || st.listed === false) return ordinary;
    // When the RWA record could not be read, only a token priced like the share keeps the stock checks.
    // Any other token whose symbol happens to start with a ticker is an ordinary token.
    const gap = ctx.marks?.get(stock.symbol) / ctx.price - 1;
    if (st.listed !== true && !(Math.abs(gap) <= RULES.priceTolerance)) return ordinary;
    let ok = check("Phoenix stock perp for this ticker", true, `${stock.symbol} tracks one share`);
    ok = check("Market status active", stock.marketStatus === "active", stock.marketStatus) && ok;
    ok = priceCheck(stock.symbol, 1) && ok;
    const listed = check("CoinGecko lists this token under the stock", st.listed === true,
      st.listed === true ? `${st.rwa.name} (CoinGecko RWA record "${st.rwa.id}")` : "The CoinGecko RWA record could not be read");
    const lot = 10 ** -(stock.baseLotsDecimals ?? 0), contracts = roundLots(row.units, lot);
    ok = check("Position is at least one Phoenix lot", contracts > 0, `1 lot = ${lot} ${stock.symbol}`) && ok;
    if (ok) return {kind: "stock", coin, checks, flags, market: marketOf(stock, 1, contracts, lot), listed, rwa: st.rwa || null,
      reason: `Phoenix ${stock.symbol} perp tracks one share and its price matches today. Needs verification before use as a direct hedge.`};
    return {kind: "proxy", coin, checks, flags, reason: contracts > 0
      ? `Phoenix lists a ${stock.symbol} stock perp, but its checks failed. Only a SOL or BTC proxy is modeled.` : tooSmall(lot)};
  }
  const m = hits[0];
  let ok = check("One Phoenix market for this coin ID", hits.length === 1, hits.map(h => h.symbol).join(", "));
  ok = check("Market status active", m.marketStatus === "active", m.marketStatus) && ok;
  ok = check("Crypto contract, not a tokenized stock or commodity", m.metadata?.assetClass === "crypto", m.metadata?.assetClass || "unknown class") && ok;
  const mult = multiplier(m);
  ok = check("Contract multiplier", mult.agrees, `1 ${m.symbol} = ${mult.value} ${row.symbol}${mult.stated === null ? " (from symbol)" : " (stated in description)"}`) && ok;
  ok = priceCheck(m.symbol, mult.value) && ok;
  const lot = 10 ** -(m.baseLotsDecimals ?? 0);
  const contracts = roundLots(row.units / mult.value, lot);
  const lotOk = check("Position is at least one Phoenix lot", contracts > 0, `1 lot = ${lot} ${m.symbol}`);
  if (ok && lotOk && checks.every(c => c.ok))
    return {kind: "direct", coin, checks, flags, market: marketOf(m, mult.value, contracts, lot), reason: `Verified one-to-one Phoenix ${m.symbol} contract.`};
  const failed = checks.filter(c => !c.ok).map(c => c.label.toLowerCase());
  if (ok && !lotOk) return {kind: "proxy", coin, checks, flags, reason: tooSmall(`${lot} ${m.symbol}`)};
  return {kind: "proxy", coin, checks, flags, reason: `Phoenix lists ${m.symbol}, but these checks failed: ${failed.join("; ")}. Only a proxy can be modeled.`};
}

// Round a size down to whole Phoenix base lots without floating point residue.
export function roundLots(qty, lot) {
  if (!(qty > 0) || !(lot > 0)) return 0;
  const digits = Math.max(0, Math.round(-Math.log10(lot)));
  return Number((Math.floor(qty / lot + 1e-9) * lot).toFixed(digits));
}

// Average fill versus mid for `qty` against one side of a book, in basis points. Null if too thin.
export function impact(levels, mid, qty) {
  if (!(qty > 0)) return 0;
  let got = 0, value = 0;
  for (const [p, q] of levels) {
    const take = Math.min(q, qty - got);
    got += take; value += take * p;
    if (got >= qty * (1 - 1e-9)) break;
  }
  if (got < qty * (1 - 1e-9)) return null;
  return Math.abs(value / got - mid) / mid * 1e4;
}
// Entry (sell into bids) and exit (buy from asks) impact at each 5% coverage step of `qty`.
export function bookSteps(book, qty) {
  if (!book?.bids?.length || !book?.asks?.length) return null;
  const mid = (book.bids[0][0] + book.asks[0][0]) / 2;
  const step = k => qty * k / STEPS;
  return {mid, entry: Array.from({length: STEPS}, (_, i) => impact(book.bids, mid, step(i + 1))),
    exit: Array.from({length: STEPS}, (_, i) => impact(book.asks, mid, step(i + 1)))};
}

// Hourly Phoenix funding (percent per hour, positive means longs pay shorts) summed per UTC day.
export function dailyFunding(rates, start, days) {
  const sums = Array(days).fill(0), counts = Array(days).fill(0);
  for (const r of Array.isArray(rates) ? rates : []) {
    const t = r.timestamp < 1e12 ? r.timestamp * 1000 : r.timestamp;
    const pct = Number(r.fundingRatePercentage);
    const d = Math.floor((t - start) / DAY);
    if (d >= 0 && d < days && Number.isFinite(pct)) { sums[d] += pct / 100; counts[d]++; }
  }
  const hours = counts.reduce((a, b) => a + b, 0);
  const avg = hours ? sums.reduce((a, b) => a + b, 0) / hours : 0;
  // Fill missing hours with the window's hourly average so a gap does not read as zero funding.
  const perDay = sums.map((s, i) => s + (24 - Math.min(24, counts[i])) * avg);
  return {perDay, hours, expected: days * 24, annual: avg * 24 * 365};
}

// Static hedge over the held-out window. Prices are TEST + 1 daily closes. qty is in hedge units.
export function replay(spot, hedge, units, qty) {
  return {
    spot: spot.map(p => units * (p - spot[0])),
    hedge: hedge.map(p => qty * (hedge[0] - p)),
    notionals: hedge.map(p => qty * p)
  };
}

// Tracking gap of a full hedge on the held-out days: the daily swing (root mean square of daily dollar
// changes) of holding plus hedge, over the daily swing of the holding alone. spot and hedge are the
// dollar paths from replay. 0 is a perfect hedge. null when it cannot be measured.
export function trackingShare(spot, hedge) {
  if (!Array.isArray(spot) || !Array.isArray(hedge) || spot.length !== hedge.length || spot.length < 2) return null;
  const swing = p => rms(p.slice(1).map((v, i) => v - p[i]));
  const base = swing(spot), both = swing(spot.map((v, i) => v + hedge[i]));
  return base > 0 && Number.isFinite(both) ? both / base : null;
}

// Trading and funding cost of one replayed hedge leg at coverage c (0 to 1). Positive numbers are costs.
// leg: {fee, book:{entry,exit}, notionals:[TEST + 1 daily values at full coverage], funding:{perDay}}.
export function legCost(leg, c) {
  const n = leg.notionals;
  if (c <= 0) return {trade: 0, funding: 0, total: 0, fillable: true, path: n.map(() => 0)};
  const k = Math.min(STEPS, Math.max(1, Math.round(c * STEPS))) - 1;
  const inBps = leg.book?.entry?.[k], outBps = leg.book?.exit?.[k];
  const entry = n[0] * c * (leg.fee + (inBps ?? 0) / 1e4);
  const exit = n.at(-1) * c * (leg.fee + (outBps ?? 0) / 1e4);
  // A short receives funding when the rate is positive, so its cost is minus rate times notional.
  const path = [entry];
  for (let i = 1; i < n.length; i++) path.push(path[i - 1] - (leg.funding?.perDay?.[i - 1] ?? 0) * n[i - 1] * c);
  const funding = path.at(-1) - entry;
  path[path.length - 1] += exit;
  return {trade: entry + exit, funding, total: path.at(-1), fillable: inBps != null && outBps != null, path};
}

// Largest 5% coverage step at or below c that the book fills on both entry and exit. 0 if none.
export function fillableCoverage(leg, c) {
  for (let k = Math.min(STEPS, Math.round(c * STEPS)); k >= 1; k--)
    if (leg.book?.entry?.[k - 1] != null && leg.book?.exit?.[k - 1] != null) return k / STEPS;
  return 0;
}

// Held-out result of one route ("none", "direct" or "proxy") at coverage c, as the page shows it.
// A trade the book cannot fill at c gets no result numbers, only the largest coverage it can fill.
// Fill and cost use today's Phoenix book: historical books are not available.
export function heldOut(h, kind, c) {
  const swing = p => rms(p.slice(1).map((v, i) => v - p[i]));
  const spot = h.path.spot;
  if (kind === "none") return {fillable: true, c: 0, end: spot.at(-1), swing: swing(spot)};
  const leg = h[kind]?.replay;
  if (!leg) return null;
  const lc = legCost(leg, c);
  if (!lc.fillable) return {fillable: false, c, notional: leg.notional * c, maxCoverage: fillableCoverage(leg, c)};
  const path = spot.map((s, i) => s + c * leg.path[i] - lc.path[i]);
  return {fillable: true, c, end: path.at(-1), swing: swing(path), trade: lc.trade, funding: lc.funding, path};
}

// Share of the holding's value that a placed hedge covers at full coverage: hedge notional over the
// beta-matched value (beta 1 for a direct contract), at most 1. Lot rounding can make it smaller.
export function effectiveCoverage(h, kind) {
  const leg = h[kind]?.replay, value = h.stats?.replay?.usd;
  const beta = kind === "direct" ? 1 : leg?.beta;
  if (!leg || !(value > 0) || !(beta > 0) || !(leg.notional > 0)) return 0;
  return Math.min(1, leg.notional / (beta * value));
}

// Share of the holding that the leg's lot-rounded size covers at full coverage: qty over the
// unrounded size (full). A leg without full (older snapshots) counts as fully sized.
export function lotCoverage(leg) {
  return leg?.full > 0 && leg.qty >= 0 ? Math.min(1, leg.qty / leg.full) : 1;
}

// Expected cost over the next TEST days from today's book and a daily funding rate.
export function forwardCost(leg, c) {
  if (c <= 0) return {trade: 0, funding: 0, total: 0, fillable: true};
  const k = Math.min(STEPS, Math.max(1, Math.round(c * STEPS))) - 1;
  const inBps = leg.book?.entry?.[k], outBps = leg.book?.exit?.[k];
  const n = leg.notional * c;
  const trade = n * (2 * leg.fee + ((inBps ?? 0) + (outBps ?? 0)) / 1e4);
  const funding = -leg.dailyRate * TEST * n;
  return {trade, funding, total: trade + funding, fillable: inBps != null && outBps != null};
}

// One-sigma price risk over TEST days left after hedging fraction c.
// A direct hedge scales risk by (1 - c). A proxy leaves sigma * sqrt(1 - R2 * (2c - c^2)).
// basis is the measured tracking gap of a direct hedge (see trackingShare), 0 when it is not measured:
// the hedged share c then keeps basis times its risk, added in quadrature to the unhedged share.
export function residual(risk, kind, r2, c, basis = 0) {
  if (kind === "direct") return risk * Math.sqrt((1 - c) ** 2 + (c * basis) ** 2);
  return risk * Math.sqrt(Math.max(0, 1 - r2 * (2 * c - c * c)));
}

// Walk-forward evaluation: fit on FIT returns, test the fixed hedge on the next TEST returns.
// asset and refs are oldest-first daily prices ending on the same date. Window 0 is the latest.
// sqRemoved is the share of squared daily dollar moves the hedge removed:
// 1 - sum(hedged daily change^2) / sum(unhedged daily change^2). No mean is subtracted, so it is
// not a variance ratio: drift counts as risk, which matches the page's typical daily swing (root mean
// square of daily dollar changes). sqRemoved = 1 - (hedged swing / unhedged swing)^2.
export function walkForward(asset, refs, units, windows = WINDOWS) {
  const out = [];
  for (let w = 0; w < windows; w++) {
    const endIx = asset.length - 1 - w * TEST, fitEnd = endIx - TEST, fitStart = fitEnd - FIT;
    if (fitStart < 0) break;
    const slice = (xs, a, b) => xs.slice(xs.length - asset.length + a, xs.length - asset.length + b + 1);
    const fitRefs = {};
    for (const name of REFS) if (refs[name] && refs[name].length >= asset.length) fitRefs[name] = slice(refs[name], fitStart, fitEnd);
    const f = pickProxy(asset.slice(fitStart, fitEnd + 1), fitRefs);
    if (!f) break;
    const spot = asset.slice(fitEnd, endIx + 1), ref = slice(refs[f.ref], fitEnd, endIx);
    const qty = units * spot[0] * f.beta / ref[0];
    const r = replay(spot, ref, units, qty);
    const dSpot = r.spot.slice(1).map((v, i) => v - r.spot[i]);
    const dHedged = r.spot.slice(1).map((v, i) => v + r.hedge[i + 1] - r.spot[i] - r.hedge[i]);
    const sqRemoved = 1 - dHedged.reduce((a, x) => a + x * x, 0) / (dSpot.reduce((a, x) => a + x * x, 0) || 1);
    out.push({window: w, fitEndIx: fitEnd, endIx, ref: f.ref, beta: f.beta, r2: f.r2, qualifies: qualifies(f), sqRemoved,
      unhedged: r.spot.at(-1), hedged: r.spot.at(-1) + r.hedge.at(-1)});
  }
  return out;
}
export const medianSqRemoved = walk => median(walk.map(w => w.sqRemoved));

// Decide whether a hedge is worth it. `at` is "today" or "replay" (data known at the fit end only).
export function decide(h, c, rules = RULES, at = "today") {
  const options = {};
  const base = h.stats?.[at];
  if (!base || !(c > 0)) return {choice: null, options, text: c > 0 ? "Not assessed." : "Coverage is 0%. No hedge modeled."};
  const risk = base.usd * base.sigma * Math.sqrt(TEST);
  const walk = (h.walk || []).filter(w => at === "today" ? true : w.window > 0);
  for (const kind of ["direct", "proxy"]) {
    const leg = h[kind]?.[at];
    if (!leg) continue;
    const why = [];
    if (leg.unverified) why.push("the stock route is not verified");
    if (kind === "proxy") {
      if (!qualifies(leg, rules)) why.push(`weak fit with ${leg.ref} (beta ${leg.beta.toFixed(2)}, R² ${leg.r2.toFixed(2)})`);
      // Too few walk-forward windows is not evidence that the proxy works.
      if (walk.length < rules.minWalkWindows)
        why.push(`insufficient held-out evidence: ${walk.length} walk-forward window${walk.length === 1 ? "" : "s"}, need ${rules.minWalkWindows}`);
      else {
        const sq = medianSqRemoved(walk);
        if (!(sq >= rules.minSqRemoved)) why.push(`held-out tests removed a median ${Math.round(sq * 100)}% of squared daily moves`);
      }
    }
    const cost = forwardCost(leg, c);
    if (!cost.fillable) {
      const most = fillableCoverage(leg, c);
      why.push(`the Phoenix ${leg.instrument} book cannot fill ${usd(leg.notional * c)}; ${most > 0 ? `it fills up to ${Math.round(most * 100)}% coverage` : "it cannot fill the smallest 5% step"}`);
    }
    // Lot rounding can make the placed short smaller than coverage c of the holding.
    const coverage = lotCoverage(leg);
    const left = residual(risk, kind, leg.r2 ?? 1, c * coverage, leg.basis ?? 0), removed = risk - left;
    if (cost.fillable && cost.total > rules.maxCostShare * removed)
      why.push(`expected ${TEST}-day cost ${usd(cost.total)} is ${removed > 0 ? Math.round(cost.total / removed * 100) : "over 100"}% of the ${usd(removed)} risk it removes (limit ${Math.round(rules.maxCostShare * 100)}%)`);
    options[kind] = {ok: why.length === 0, why, cost, risk, left, removed, coverage, score: removed - cost.total / rules.maxCostShare};
  }
  const good = Object.entries(options).filter(([, o]) => o.ok).sort((a, b) => b[1].score - a[1].score);
  const name = kind => kind === "direct" ? "Direct" : (h.proxy?.[at]?.ref || "") + " proxy";
  const others = chosen => Object.entries(options).filter(([k]) => k !== chosen).map(([k, o]) => o.ok
    ? ` ${name(k)} would remove ${usd(o.removed)} ${costPhrase(o.cost.total)}, a lower score under the cost rule.`
    : ` ${name(k)} rejected: ${o.why.join("; ")}.`).join("");
  if (good.length) {
    const [kind, o] = good[0];
    return {choice: kind, options, text: `${name(kind)} hedge removes about ${usd(o.removed)} of ${usd(risk)} one-sigma ${TEST}-day risk ${costPhrase(o.cost.total)}.${others(kind)}`};
  }
  if (!Object.keys(options).length) return {choice: null, options, text: h.proxyRejected || h.reason || "No hedge route."};
  return {choice: "none", options, text: `No hedge is attractive.${others(null)}`};
}

// Price one market order of `qty` contract units against a raw Phoenix book {bids, asks, fee, lot}:
// "sell" hits bids, "buy" lifts asks. trade is the taker fee plus impact versus mid, in USD. If the side
// cannot fill qty, trade is null and maxQty (whole lots) is the most it can fill.
export function priceOrder(book, side, qty) {
  if (!book?.bids?.length || !book?.asks?.length) return {side, qty, fillable: false, noBook: true, maxQty: 0, bps: null, trade: null};
  const levels = side === "sell" ? book.bids : book.asks;
  const mid = (book.bids[0][0] + book.asks[0][0]) / 2, fee = book.fee ?? 0;
  const bps = impact(levels, mid, qty);
  const maxQty = roundLots(levels.reduce((a, [, q]) => a + q, 0), book.lot);
  return {side, qty, mid, fee, bps, fillable: bps != null, maxQty, notional: qty * mid, trade: bps == null ? null : qty * mid * (fee + bps / 1e4)};
}

// Phoenix trader state (GET /v1/trader/state/{authority}, trader account index 0) to signed positions in
// contract units per market, summed over the cross account and every isolated subaccount. Negative is
// short. Resting orders are listed apart (sell and buy units) and never netted: they may not fill.
// Throws when the response cannot be trusted, so the caller shows the failure and does not net.
export function phoenixPositions(state, markets, owner) {
  const snap = state?.snapshot;
  if (!snap || !Array.isArray(snap.subaccounts)) throw Error("Phoenix trader state has no subaccount list.");
  if (owner && state.authority !== owner) throw Error("Phoenix returned the state of another wallet.");
  const decimals = new Map((markets || []).map(m => [m.symbol, m.baseLotsDecimals ?? 0]));
  const lots = (symbol, v) => {
    if (!decimals.has(symbol)) throw Error(`Phoenix position on unknown market ${symbol}.`);
    const n = typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : typeof v === "number" ? v : NaN;
    if (!Number.isSafeInteger(n)) throw Error(`Phoenix ${symbol} size is not a whole number of lots.`);
    return n;
  };
  const pos = new Map(), ord = new Map();
  for (const a of snap.subaccounts) {
    if ((a.positions != null && !Array.isArray(a.positions)) || (a.orders != null && !Array.isArray(a.orders)))
      throw Error("Phoenix trader state is malformed.");
    for (const p of a.positions || []) pos.set(p.symbol, (pos.get(p.symbol) || 0) + lots(p.symbol, p.basePositionLots));
    for (const g of a.orders || []) for (const o of Array.isArray(g.orders) ? g.orders : []) {
      const n = lots(g.symbol, o.sizeRemainingLots);
      if (!n) continue;
      const x = ord.get(g.symbol) || {sell: 0, buy: 0};
      x[o.side === "ask" ? "sell" : "buy"] += n; ord.set(g.symbol, x);
    }
  }
  // Sum whole lots first, then convert once, so no floating point residue enters the netting.
  const units = (symbol, n) => { const d = decimals.get(symbol); return Number((n / 10 ** d).toFixed(Math.max(0, d))); };
  const positions = {}, orders = {};
  for (const [k, n] of pos) if (n) positions[k] = units(k, n);
  for (const [k, x] of ord) orders[k] = {sell: units(k, x.sell), buy: units(k, x.buy)};
  return {ok: true, status: snap.capabilities?.state ?? "unknown", positions, orders};
}

const toLots = (x, lot) => Math.sign(x) * roundLots(Math.abs(x), lot);

// Proposed change for today. Each holding's chosen hedge (decide at "today", coverage c) is summed into
// one short per Phoenix market from unrounded sizes, then rounded down to whole lots once. The wallet's existing Phoenix position is
// subtracted, and the remaining change is priced once against that market's book.
// - An existing short at or above the target gets no order (no buy-back is proposed).
// - A target of 0 (no leg, or legs below one lot) gets no order: an existing position is never reduced.
// - A position on a market with no selected hedge is shown as not part of this hedge and left alone.
// - If the Phoenix read failed (phoenix.ok is not true), current positions are unknown: only the gross
//   target is shown, the additional trade size is null and no order is priced.
// - A whole target worth less than rules.minOrderUsd is too small to trade (tooSmall): no order, and its
//   holdings have no order. If only the change is that small (an existing short is near the target), the
//   row stays hedged by the existing short (smallChange) and no order is proposed.
// Left unhedged today (uncovered) has the same definition as the held-out "Left unhedged" figure in
// strategies: the holding value not covered by the resulting short. A hedged holding leaves the share its
// market's short does not cover ((1 - c) plus any lot-rounding shortfall, in shortfall); holdings with no
// order (no route, no attractive hedge, below one lot, too small, an order the book cannot fill, or not
// assessed) count in full (in unhedged). Cash is excluded.
// Two separate measures per market:
// - matched: dollar size of the resulting short at the book mid, against the beta-matched value (exposure).
// - riskLeft: one-sigma TEST-day price risk left, summed per holding (an upper bound, as if the holdings
//   moved together). A proxy leg keeps residual risk from R squared; a direct leg keeps the uncovered
//   share. A stock leg also keeps its measured tracking gap (leg.basis); for other direct legs basis risk
//   is not measured (basisUnmeasured).
export function proposal(holdings, c, rules = RULES, books = {}, phoenix = null) {
  const known = phoenix?.ok === true;
  const groups = new Map();
  // Holdings no order covers today, each with a short reason, and the uncovered share of hedged holdings.
  const unhedged = [], shortfall = [];
  const skip = (h, usd, why) => { if (Number.isFinite(usd) && usd > 0) unhedged.push({symbol: holdingName(h), index: holdings.indexOf(h), usd, why}); };
  for (const h of holdings) {
    if (!h.path) { if (h.kind !== "cash") skip(h, h.usd, h.reason?.startsWith("Not analyzed") ? "not analyzed" : "cannot be assessed"); continue; }
    const choice = decide(h, c, rules, "today").choice;
    const usd = h.stats?.today?.usd || 0;
    if (choice !== "direct" && choice !== "proxy") {
      skip(h, usd, !(c > 0) ? "coverage is 0%" : choice === "none" ? "no attractive hedge" : h.proxyRejected ? "no usable proxy" : "no hedge route");
      continue;
    }
    const leg = h[choice].today, beta = choice === "direct" ? 1 : leg.beta;
    const risk = usd * (h.stats?.today?.sigma ?? NaN) * Math.sqrt(TEST);
    if (!groups.has(leg.instrument)) groups.set(leg.instrument, {legs: [], rate: leg.dailyRate ?? 0});
    // full is the unrounded size of the holding, so the share lost to lot rounding counts as risk left.
    const full = leg.full > 0 ? leg.full : leg.qty;
    groups.get(leg.instrument).legs.push({symbol: holdingName(h), index: holdings.indexOf(h), kind: choice, qty: c * full, full, beta, r2: choice === "direct" ? 1 : leg.r2, basis: choice === "direct" ? leg.basis ?? null : null, usd, exposure: beta * usd, risk});
  }
  if (known) for (const sym of Object.keys(phoenix.positions || {})) if (!groups.has(sym)) groups.set(sym, {legs: [], rate: 0});
  const rows = [...groups].map(([symbol, g]) => {
    const book = books?.[symbol], lot = book?.lot;
    const unrelated = g.legs.length === 0;
    const want = g.legs.reduce((a, l) => a + l.qty, 0);
    const target = lot > 0 ? roundLots(want, lot) : 0;
    const current = known ? phoenix.positions?.[symbol] || 0 : null;
    let change, result, note = "";
    if (unrelated) { change = 0; result = current; note = "No holding routes a hedge to this market. This position is not part of this hedge and is left alone."; }
    else if (!known) { change = null; result = null; note = "Existing Phoenix position not read, so the additional trade size is unknown. Only the gross target is shown. No order is priced."; }
    else if (target === 0) { change = 0; result = current; }
    else if (current <= -target) { change = 0; result = current; note = "Existing short already covers this target. No order proposed."; }
    else { change = toLots(-target - current, lot); result = -target; }
    if (!unrelated && want > 0 && !(lot > 0)) note = `No Phoenix ${symbol} book. No order can be priced.`;
    else if (!unrelated && want > 0 && target === 0) note = `Combined size is below one Phoenix lot (${lot} ${symbol}).`;
    const mid = book?.bids?.length && book?.asks?.length ? (book.bids[0][0] + book.asks[0][0]) / 2 : NaN;
    const under = q => q > 0 && Number.isFinite(mid) && q * mid < rules.minOrderUsd;
    // A whole target worth less than rules.minOrderUsd is not proposed, and its holdings have no order.
    const tooSmall = !unrelated && under(target);
    // Only the change is that small: an existing short already covers nearly all of the target and stays.
    const smallChange = !unrelated && !tooSmall && known && change != null && under(Math.abs(change));
    if (tooSmall) {
      note = `Too small to trade: ${target} ${symbol} is about ${usd(target * mid)}, below the ${usd(rules.minOrderUsd)} minimum order value used here. No order proposed.`;
      if (known) { change = 0; result = current; }
    } else if (smallChange) {
      const size = Math.abs(change);
      note = `Remaining change too small to trade: ${size} ${symbol} is about ${usd(size * mid)}, below the ${usd(rules.minOrderUsd)} minimum order value used here. The existing short covers the rest and stays. No order proposed.`;
      change = 0; result = current;
    }
    let order = null;
    if (change != null && change !== 0) {
      const o = priceOrder(book, change < 0 ? "sell" : "buy", Math.abs(change));
      // Closing the same size later, estimated on today's book, so the cost is open and close like the per-holding rows.
      const back = priceOrder(book, change < 0 ? "buy" : "sell", Math.abs(change));
      // Funding over TEST days on the change: a short earns a positive rate, a long pays it.
      const funding = o.mid ? g.rate * TEST * change * o.mid : null;
      const max = !o.fillable && o.maxQty > 0 ? priceOrder(book, o.side, o.maxQty) : null;
      const both = o.fillable && back.fillable;
      order = {...o, close: back.trade, closeFillable: back.fillable, funding, total: both ? o.trade + back.trade + funding : null, maxTrade: max?.trade ?? null};
    }
    // Each holding's share of this market's order, pro rata to its unrounded size.
    for (const l of g.legs) { l.share = want > 0 ? l.qty / want : 0; l.cost = order?.total != null ? l.share * order.total : null; }
    const exposure = g.legs.reduce((a, l) => a + l.exposure, 0);
    const full = g.legs.reduce((a, l) => a + l.full, 0);
    // Short that covers these holdings today: the resulting position after an order that fills, the existing
    // short when no order is placed or the book cannot fill it, or the gross target when the position is unknown.
    const held = known ? Math.max(0, -(current || 0)) : 0;
    const covering = unrelated ? 0 : tooSmall || (order && !order.fillable) ? held : result == null ? target : Math.max(0, -result);
    const covered = full > 0 ? Math.min(1, covering / full) : 0;
    const why = tooSmall ? "order too small to trade" : !(lot > 0) ? "no Phoenix book" : target === 0 ? "below one Phoenix lot" : order && !order.fillable ? "book cannot fill the order" : "";
    for (const l of g.legs) {
      const left = l.usd * (1 - covered);
      if (!(left > 0.005)) continue;
      if (covered > 0) shortfall.push({symbol: l.symbol, index: l.index, usd: left, share: 1 - covered});
      else unhedged.push({symbol: l.symbol, index: l.index, usd: left, why: why || "not covered"});
    }
    // Risk left if the market holds a short of `short` contract units, shared pro rata over the legs.
    const riskAt = short => {
      const k = full > 0 ? short / full : 0;
      return g.legs.reduce((a, l) => a + residual(l.risk, l.kind, l.r2, k, l.basis ?? 0), 0);
    };
    const short = result == null ? null : Math.max(0, -result);
    const matched = unrelated || short == null ? null : short * mid;
    const riskLeft = unrelated || short == null ? null : riskAt(short);
    // Share of the holdings that the lot-rounded target short covers.
    const cover = unrelated || !(full > 0) ? null : target / full;
    return {symbol, legs: g.legs, lot, want, target, current, change, result, order, note, unrelated, tooSmall, smallChange, covered, exposure, mid,
      matched, left: matched == null ? null : exposure - matched, cover,
      riskBefore: unrelated ? null : g.legs.reduce((a, l) => a + l.risk, 0), riskLeft,
      targetMatched: unrelated ? null : target * mid, targetRiskLeft: unrelated ? null : riskAt(target),
      basisUnmeasured: g.legs.some(l => l.kind === "direct" && l.basis == null),
      open: known ? phoenix.orders?.[symbol] || null : null};
  });
  // Total for the combined order across markets. With any order the book cannot fill there is no grand total.
  const live = rows.filter(r => r.order), sum = f => live.reduce((a, r) => a + (f(r) ?? 0), 0);
  const fillableRows = live.filter(r => r.order.total != null);
  const hedgedRows = rows.filter(r => !r.unrelated && !r.tooSmall);
  const fillable = fillableRows.length === live.length;
  const totals = {orders: live.length, fillable, unfillable: live.filter(r => r.order.total == null).map(r => r.symbol),
    open: sum(r => r.order.trade), close: sum(r => r.order.close), trade: sum(r => (r.order.trade ?? 0) + (r.order.close ?? 0)), funding: sum(r => r.order.funding),
    total: fillable ? sum(r => r.order.total) : null, fillableTotal: fillableRows.reduce((a, r) => a + r.order.total, 0),
    riskBefore: hedgedRows.reduce((a, r) => a + r.riskBefore, 0),
    riskLeft: hedgedRows.every(r => r.riskLeft != null) ? hedgedRows.reduce((a, r) => a + r.riskLeft, 0) : null,
    tooSmall: rows.filter(r => r.tooSmall).length};
  const uncoveredNoOrder = unhedged.reduce((a, u) => a + u.usd, 0), uncoveredHedged = shortfall.reduce((a, u) => a + u.usd, 0);
  return {known, status: phoenix?.status ?? null, error: known ? null : phoenix?.error || "Phoenix positions were not read.", rows, totals, unhedged, shortfall,
    uncoveredNoOrder, uncoveredHedged, uncovered: uncoveredNoOrder + uncoveredHedged};
}

// The hedge chosen for a holding today, for its badge. differs: the holding has a direct market but the
// rule chose the proxy. partial: the hedge removes less than rules.partialBelow of its one-sigma risk.
export function routeOf(h, d, rules = RULES) {
  if (d?.choice !== "direct" && d?.choice !== "proxy") return {route: "none", label: "No hedge", differs: false, share: 0, partial: false};
  const o = d.options[d.choice], share = o.risk > 0 ? o.removed / o.risk : 0;
  const label = d.choice === "direct" ? "Hedged directly" : `Hedged via ${h.proxy?.today?.ref || "SOL"} proxy`;
  return {route: d.choice, label, differs: d.choice === "proxy" && (h.kind === "direct" || h.kind === "stock"), share, partial: share < rules.partialBelow};
}

// Display name: an empty or "?" symbol becomes "Unknown token (mint)", a flagged imitation says so.
export function holdingName(h) {
  const m = String(h.mint || "");
  const symbol = String(h.symbol ?? "").trim();
  if (!symbol || symbol === "?") return "Unknown token" + (m ? ` (${m.slice(0, 4)}...${m.slice(-4)})` : "");
  if ((h.flags || []).some(f => /imitation/i.test(f.text))) return symbol + " (possible fake)";
  return symbol;
}

// Plain counts for the wallet header and the total value at today's prices (finite values only).
export function holdingCounts(r) {
  const hs = r.holdings || [];
  const notChecked = hs.filter(h => h.reason?.startsWith("Not analyzed")).length;
  const noPrice = hs.filter(h => !h.coin && !h.reason?.startsWith("Not analyzed")).length;
  return {inWallet: r.count ?? hs.length, notReturned: Math.max(0, (r.count ?? 0) - (r.returned ?? hs.length)),
    checked: hs.length - notChecked - noPrice, noPrice, notChecked, unpriced: hs.filter(h => !Number.isFinite(h.usd)).length,
    total: hs.reduce((a, h) => a + (Number.isFinite(h.usd) ? h.usd : 0), 0), maxAnalyzed: r.maxAnalyzed ?? 12};
}

// Coverage (0 to 100 in steps of 5) and cost limit (1 to 100) from a query string. Bad values give null.
export function readSettings(search) {
  const q = new URLSearchParams(search || "");
  const int = (k, ok) => { const v = q.get(k); const n = v === null || v === "" ? NaN : Number(v); return Number.isInteger(n) && ok(n) ? n : null; };
  return {coverage: int("coverage", n => n >= 0 && n <= 100 && n % 5 === 0), limit: int("limit", n => n >= 1 && n <= 100)};
}
// Query string for a shared link. The cost limit is left out at its default.
export function settingsSearch({wallet, coverage, limit}) {
  const q = new URLSearchParams();
  if (wallet) q.set("wallet", wallet);
  q.set("coverage", String(coverage));
  if (limit !== Math.round(THRESHOLDS.maxCostShare * 100)) q.set("limit", String(limit));
  return "?" + q.toString();
}

// Combine holdings into wallet strategies over the held-out window at coverage c. Legs that hedge on the
// same Phoenix market are summed into one order, rounded down to whole lots and priced once against that
// market's raw book (books[symbol]); an order the book cannot fill is not placed. Fill and impact use
// today's book, because historical books are not available.
export function strategies(holdings, c, rules = RULES, books = {}) {
  const assessed = holdings.filter(h => h.path);
  const len = assessed[0]?.path.spot.length || TEST + 1;
  const plans = [
    {id: "none", label: "No hedge", pick: () => null},
    {id: "direct", label: "Direct only", pick: h => h.direct?.replay && !h.direct.replay.unverified ? "direct" : null},
    {id: "proxy", label: "Proxy only", pick: h => h.proxy?.replay && qualifies(h.proxy.replay, rules) ? "proxy" : null},
    {id: "rule", label: "Rule-based choice", pick: h => { const d = decide(h, c, rules, "replay").choice; return d === "direct" || d === "proxy" ? d : null; }}
  ];
  return plans.map(plan => {
    const path = Array(len).fill(0);
    let cost = 0, trade = 0, funding = 0, hedged = 0, open = 0;
    const groups = new Map();
    for (const h of assessed) {
      const kind = c > 0 ? plan.pick(h) : null, value = h.stats?.replay?.usd || 0;
      for (let i = 0; i < len; i++) path[i] += h.path.spot[i];
      if (!kind) { open += value; continue; }
      const leg = h[kind].replay;
      if (!groups.has(leg.instrument)) groups.set(leg.instrument, []);
      groups.get(leg.instrument).push({h, kind, leg, value, q: c * (leg.qty ?? 0)});
    }
    const orders = [];
    for (const [symbol, legs] of groups) {
      const o = replayOrder(symbol, legs, books?.[symbol], len);
      orders.push({symbol, qty: o.qty, placed: o.placed, reason: o.reason, trade: o.trade, funding: o.funding, legs: legs.length});
      if (!o.placed) { for (const l of legs) open += l.value; continue; }
      for (const l of legs) {
        // Only the covered share counts as hedged: the placed fraction of the leg times its effective coverage.
        const covered = Math.min(1, l.scale * effectiveCoverage(l.h, l.kind)) * l.value;
        hedged += covered; open += l.value - covered;
        for (let i = 0; i < len; i++) path[i] += l.scale * l.leg.path[i];
      }
      for (let i = 0; i < len; i++) path[i] -= o.path[i];
      cost += o.total; trade += o.trade; funding += o.funding;
    }
    const daily = path.slice(1).map((v, i) => v - path[i]);
    const unassessed = holdings.filter(h => !h.path && h.kind !== "cash").reduce((a, h) => a + (h.usd || 0), 0);
    return {id: plan.id, label: plan.label, path, end: path.at(-1), rms: rms(daily), worst: Math.min(0, ...daily), daily,
      cost, trade, funding, hedged, open, unassessed, orders};
  });
}

// One combined short on one market over the held-out window. Sets l.scale on each leg: the fraction of
// that leg's full-coverage size that the rounded order carries. Cost path as in legCost.
function replayOrder(symbol, legs, book, len) {
  const want = legs.reduce((a, l) => a + l.q, 0);
  if (!book?.bids?.length || !(book.lot > 0)) return {placed: false, qty: 0, reason: "no book"};
  const qty = roundLots(want, book.lot);
  if (!(qty > 0)) return {placed: false, qty, reason: "below one lot"};
  const entry = priceOrder(book, "sell", qty), exit = priceOrder(book, "buy", qty);
  if (!entry.fillable || !exit.fillable) return {placed: false, qty, reason: "book cannot fill"};
  for (const l of legs) l.scale = l.leg.qty > 0 ? qty * (l.q / want) / l.leg.qty : 0;
  const notionals = Array.from({length: len}, (_, i) => legs.reduce((a, l) => a + l.scale * l.leg.notionals[i], 0));
  const fee = legs[0].leg.fee ?? book.fee ?? 0;
  const first = notionals[0] * (fee + entry.bps / 1e4), last = notionals.at(-1) * (fee + exit.bps / 1e4);
  const path = [first];
  for (let i = 1; i < len; i++)
    path.push(path[i - 1] - legs.reduce((a, l) => a + (l.leg.funding?.perDay?.[i - 1] ?? 0) * l.scale * l.leg.notionals[i - 1], 0));
  const funding = path.at(-1) - first;
  path[len - 1] += last;
  return {placed: true, qty, trade: first + last, funding, total: path.at(-1), path};
}

// Exit check. What selling a holding returns today (a Jupiter quote, fetched by the server), and facts
// about a token that cannot be hedged. These are information only: no decision rule uses them.

// Raw token amount of a balance, as a decimal string, for a swap quote. A wallet row carries its raw
// balance, which is used as it is. An example row is converted from units and decimals with string
// arithmetic (no float product). A float carries 15 significant digits, so that amount can differ from
// the balance by about one part in 10^15.
export function rawAmount(units, decimals, raw) {
  if (typeof raw === "string" && /^\d+$/.test(raw) || typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0)
    return BigInt(raw) > 0n ? String(BigInt(raw)) : null;
  if (!(units > 0) || !(units < 1e21) || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  // Shift the decimal point in the 15 printed digits and cut the digits past the token's decimals.
  const [mantissa, exp = "0"] = units.toPrecision(15).split("e");
  const digits = mantissa.replace(".", ""), point = mantissa.includes(".") ? mantissa.indexOf(".") : mantissa.length;
  const keep = point + Number(exp) + decimals;
  if (keep <= 0) return null;
  const n = BigInt(keep >= digits.length ? digits + "0".repeat(keep - digits.length) : digits.slice(0, keep));
  return n > 0n ? String(n) : null;
}

// The best known dollar value of a holding, used only to decide whether it is worth a sell quote: units
// times the CoinGecko price, else the value the wallet endpoint reports, else units times the pool
// price. null when none is known. (The quote itself is compared with the counted value only, see exitRecord.)
export function exitValue(h) {
  for (const v of [h.usd, h.value, h.units * h.price]) if (Number.isFinite(v) && v > 0) return v;
  return null;
}

// Cost of selling: reference value minus proceeds (fees, price impact and any price difference between
// CoinGecko and the route). Negative means the route pays more than the reference price.
export function exitCost(value, out) {
  if (!Number.isFinite(out) || out < 0) return null;
  const known = Number.isFinite(value) && value > 0;
  return {out, value: known ? value : null, cost: known ? value - out : null, share: known ? (value - out) / value : null};
}

// Facts about a token from CoinGecko's onchain token info and pools, as plain lines. A live mint or freeze
// authority and a confirmed honeypot are warnings. Everything else is stated without a judgment, and a
// figure CoinGecko does not report is left out or shown as not reported.
export function factLines(info, pools) {
  if (!info && !pools) return [];
  const lines = [], add = (text, level = "info") => lines.push({level, text});
  const top = Number(info?.holders?.distribution_percentage?.top_10), count = Number(info?.holders?.count);
  if (Number.isFinite(top) && info?.holders?.distribution_percentage?.top_10 != null)
    add(`Top 10 holders own ${top.toFixed(1)}% of the supply${Number.isFinite(count) && count > 0 ? ` (${count.toLocaleString("en-US")} holders)` : ""}.`);
  if (Array.isArray(pools)) {
    const best = pools.map(p => ({usd: Number(p?.reserve_in_usd), created: String(p?.pool_created_at || "").slice(0, 10)})).filter(p => Number.isFinite(p.usd)).sort((a, b) => b.usd - a.usd)[0];
    add(best ? `Largest pool: ${usd(best.usd)} reserve reported${best.created ? ", created " + best.created : ""}.` : "No liquidity pool found.");
  }
  const authority = (name, v, risk) => v === "yes" ? add(`${name} authority is live: ${risk}.`, "warn") : add(`${name} authority: ${v === "no" ? "revoked" : "not reported"}.`);
  if (info) {
    authority("Mint", info.mint_authority, "the supply can grow");
    authority("Freeze", info.freeze_authority, "the issuer can freeze this token");
    if (info.is_honeypot === "yes") add("Honeypot check: CoinGecko reports this token as a honeypot.", "warn");
    else add(`Honeypot check: ${info.is_honeypot === "no" ? "passed" : "unknown"}.`);
    if (Number.isFinite(info.gt_score)) add(`GeckoTerminal score ${Math.round(info.gt_score)} of 100 (GeckoTerminal's own quality score, not a rating by this app).`);
  }
  return lines;
}

// A holding gets a sell quote when it has a balance, is not cash, and is worth $1 or more by any
// measure (or has no known value at all).
export function sellable(h) {
  if (!(h.units > 0) || h.kind === "cash") return false;
  const v = exitValue(h);
  return v === null || v >= 1;
}
// No hedge leg that the rule could choose: no proxy, and no direct leg or only an unverified one.
// A row that was not analyzed (skipped) is not in this group: its routes are unknown.
export const noHedgeLeg = h => h.kind !== "cash" && !h.skipped && !h.proxy && !(h.direct && !h.direct.today?.unverified);

// Which holdings get a sell quote and which get token facts. Quotes go to the largest counted values
// first, then to holdings without a counted value in wallet order, so tokens with an inflated reported
// value cannot take the quotes of real holdings. Facts go to quoted holdings with no hedge leg.
export function exitTargets(holdings, maxQuotes, maxFacts) {
  const counted = h => Number.isFinite(h.usd) ? h.usd : -1;
  const quotes = holdings.filter(sellable).sort((a, b) => counted(b) - counted(a)).slice(0, maxQuotes);
  return {quotes, facts: quotes.filter(h => noHedgeLeg(h) && h.mint !== SOL_MINT).slice(0, maxFacts)};
}

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
// Turn a Jupiter quote answer (HTTP status and JSON body) for selling `amount` raw units to USDC into a
// record. USDC has 6 decimals. priceImpactPct is a fraction. A body for another amount or output is refused.
export function readQuote(status, body, amount, at) {
  if (status === 400) {
    // A balance too large for any route: Jupiter names the largest part it can sell.
    if (body?.errorCode === "ROUTE_PLAN_DOES_NOT_CONSUME_ALL_THE_AMOUNT") {
      const part = Number(body.meta?.partialInAmount) / Number(amount), out = Number(body.meta?.partialOutAmount) / 1e6;
      return part > 0 && part < 1 && out > 0 ? {status: "partial", part, out, impact: NaN, route: [], at} : {status: "none"};
    }
    return {status: ["TOKEN_NOT_TRADABLE", "COULD_NOT_FIND_ANY_ROUTE", "NO_ROUTES_FOUND"].includes(body?.errorCode) ? "none" : "unavailable"};
  }
  const out = Number(body?.outAmount) / 1e6;
  if (status !== 200 || !(out >= 0) || body.outputMint !== USDC_MINT || String(body.inAmount) !== String(amount)) return {status: "unavailable"};
  const impact = body.priceImpactPct == null || body.priceImpactPct === "" ? NaN : Number(body.priceImpactPct);
  const route = [...new Set((Array.isArray(body.routePlan) ? body.routePlan : []).map(r => String(r?.swapInfo?.label ?? "").slice(0, 30)).filter(Boolean))].slice(0, 5);
  return {status: "ok", out, impact, route, at};
}
// A holding's exit record: the quote plus the gap to the counted value (h.usd). A value that is not
// counted (see data.js: thin pools, no coin ID) is no reference. A partial route compares with that part.
export function exitRecord(h, q) {
  const value = Number.isFinite(h.usd) && h.usd > 0 ? h.usd : null;
  if (q.status === "ok") return {...q, ...exitCost(value, q.out)};
  if (q.status === "partial") return {...q, ...exitCost(value === null ? null : value * q.part, q.out)};
  return q;
}

const finePct = x => (Math.abs(x) * 100).toFixed(Math.abs(x) < 0.01 ? 2 : 1) + "%";
const partPct = p => p >= 0.995 ? "more than 99%" : p < 0.005 ? "less than 1%" : Math.round(p * 100) + "%";
// The sell line for a holding. x is its exit record: {status: "ok", out, value, cost, share, impact, route, at},
// {status: "partial", part, ...} when Jupiter can route only the share `part` of the balance (value and cost
// then refer to that part), {status: "none"} when Jupiter finds no route, or {status: "unavailable"}.
export function exitText(x) {
  if (!x) return "";
  if (x.status === "none") return "Sell all now: Jupiter finds no sell route for this token. A reported value or pool reserve cannot be realized there.";
  if (x.status !== "ok" && x.status !== "partial") return "Sell all now: quote unavailable.";
  const partial = x.status === "partial";
  // One precision for the three dollar figures of the line, so they add up as printed.
  const digits = Math.abs(x.cost) < 100 ? 2 : 0;
  const $ = x.cost == null ? usd : n => "$" + Math.abs(n).toLocaleString("en-US", {minimumFractionDigits: digits, maximumFractionDigits: digits});
  const versus = x.cost == null ? "No reliable value to compare it with."
    : `That is ${$(x.cost)} (${finePct(x.share)}) ${x.cost >= 0 ? "less" : "more"} than ${partial ? "the" : "its"} ${$(x.value)} value${partial ? " of that part" : ""} at the CoinGecko price.`;
  const when = String(x.at || "").slice(0, 16).replace("T", " ");
  const lead = partial ? `Jupiter cannot route the full amount. Its largest route sells ${partPct(x.part)} of the holding for ${$(x.out)} USDC.` : `receive ${$(x.out)} USDC.`;
  return `Sell all now: ${lead} ${versus} Jupiter quote${when ? " at " + when + " UTC" : ""}${Number.isFinite(x.impact) ? ", price impact " + finePct(x.impact) : ""}${x.route?.length ? ", route " + x.route.join(", ") : ""}.`;
}
// The same in a few words, for lists and verdicts. Empty when there is no quote.
export function exitShort(x) {
  if (x?.status === "none") return "Jupiter finds no sell route";
  if (x?.status === "partial") return `Jupiter can sell only ${partPct(x.part)} of it now`;
  if (x?.status !== "ok") return "";
  if (x.cost == null) return `selling it all now returns ${usd(x.out)}`;
  return x.cost >= 0 ? `selling it all now costs ${usd(x.cost)} (${finePct(x.share)} of its value)` : `selling it all now returns ${usd(-x.cost)} (${finePct(x.share)}) more than its value`;
}
