export const DAY = 86_400_000;
export const TRAIN = 60;
export const TEST = 14;
export const SOL_MINT = "11111111111111111111111111111111";
export const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const JUP_MARKET = "9vhQ2yo3b23vQ75iK7qQTRcVkqtpLjaWuphkZ2TQiYEE";
const SOL_MARKET = "71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2";

export function route(row, markets) {
  if (["usd-coin", "tether"].includes(row.coin)) return {kind: "Cash", reason: "Stablecoin excluded from SOL risk replay."};
  if (!row.coin) return {kind: "Unavailable", reason: "CoinGecko has no verified coin ID for this mint."};
  const live = markets.filter(m => m.marketStatus === "active");
  const hits = live.filter(m => m.metadata?.coinGeckoId === row.coin);
  const direct = hits.length === 1 && (
    (row.coin === "solana" && row.mint === SOL_MINT && hits[0].marketPubkey === SOL_MARKET) ||
    (row.coin === "jupiter-exchange-solana" && row.mint === JUP_MINT && hits[0].marketPubkey === JUP_MARKET)
  );
  if (direct) return {kind: "Direct", reason: "Active Phoenix market with verified mint and contract units.", market: hits[0].symbol};
  if (hits.length) return {kind: "Unavailable", reason: "Market exists, but contract units or mint mapping are unverified."};
  if (!live.some(m => m.marketPubkey === SOL_MARKET && m.metadata?.coinGeckoId === "solana"))
    return {kind: "Unavailable", reason: "Active Phoenix SOL market unavailable."};
  return {kind: "SOL proxy", reason: "No direct Phoenix market. Model a SOL short from historical returns.", market: "SOL"};
}

export function closes(points, end) {
  const dates = new Map(points.filter(([t,p]) => Number.isSafeInteger(t) && t % DAY === 0 && Number.isFinite(p) && p > 0));
  return Array.from({length: TRAIN + TEST + 1}, (_, i) => {
    const p = dates.get(end - (TRAIN + TEST - i) * DAY);
    if (!p) throw Error("Missing a UTC daily price. Replay unavailable.");
    return p;
  });
}

function returns(prices) { return prices.slice(1).map((p,i) => p / prices[i] - 1); }
const mean = xs => xs.reduce((a,b) => a+b, 0) / xs.length;
function regression(asset, sol) {
  const x = returns(sol.slice(0, TRAIN+1)), y = returns(asset.slice(0, TRAIN+1));
  const mx = mean(x), my = mean(y);
  const cov = mean(x.map((n,i) => (n-mx)*(y[i]-my)));
  const vx = mean(x.map(n => (n-mx)**2)), vy = mean(y.map(n => (n-my)**2));
  return {beta: vx > 0 ? cov/vx : 0, r2: vx*vy > 0 ? cov**2/(vx*vy) : 0};
}

// Point-in-time experiment. Hold today's selected token quantity fixed over historical dates.
export function replay(asset, sol, units, kind) {
  const {beta, r2} = kind === "Direct" ? {beta: 1, r2: 1} : regression(asset, sol);
  const tradable = kind === "Direct" || (beta > 0 && beta <= 3 && r2 >= 0.35);
  const hedge = kind === "Direct" ? asset : sol;
  const hedgeUnits = tradable ? units * asset[TRAIN] * beta / hedge[TRAIN] : 0;
  return {
    beta, r2, tradable, hedgeUnits, startNotional: hedgeUnits * hedge[TRAIN],
    path: asset.slice(TRAIN).map((price,i) => {
      const hedgePrice = hedge[TRAIN+i];
      return {
        spot: units*(price-asset[TRAIN]), hedge: hedgeUnits*(hedge[TRAIN]-hedgePrice),
        exitNotional: hedgeUnits*hedgePrice
      };
    })
  };
}
