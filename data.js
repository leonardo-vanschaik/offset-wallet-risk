import {readFile} from "node:fs/promises";
import {closes, DAY, JUP_MINT, replay, route, SOL_MINT, TEST} from "./risk.js";
const samples = [
  {symbol:"SOL", mint:SOL_MINT, coin:"solana", units:8},
  {symbol:"JUP", mint:JUP_MINT, coin:"jupiter-exchange-solana", units:2300},
  {symbol:"WIF", mint:"EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", coin:"dogwifcoin", units:900}
];
const cache = new Map();
function cached(key, ms, load) {
  const item = cache.get(key);
  if (item?.until > Date.now()) return item.promise;
  const promise = Promise.resolve().then(load);
  cache.set(key, {promise, until:Date.now()+ms});
  promise.catch(() => { if (cache.get(key)?.promise === promise) cache.delete(key); });
  if (cache.size > 250) cache.delete(cache.keys().next().value);
  return promise;
}

async function json(url, headers) {
  const res = await fetch(url, {headers, signal:AbortSignal.timeout(9000), redirect:"error"});
  if (!res.ok) throw Error(res.status === 429 ? "Data provider rate limit. Try again later." : "Data provider unavailable (HTTP "+res.status+").");
  return res.json();
}
const cg = path => json("https://pro-api.coingecko.com/api/v3"+path, {"x-cg-pro-api-key":process.env.COINGECKO_API_KEY});
async function readRows(owner) {
  if (!owner) return {rows:samples, count:samples.length};
  const info = (await cg("/onchain/wallets/"+owner+"/balances?networks=solana&per_page=10&page=1")).data?.attributes;
  if (!Array.isArray(info?.balances) || !Number.isInteger(info.total_holdings)) throw Error("Incomplete wallet response.");
  return {count:info.total_holdings, rows: info.balances.slice(0,10).map(b => {
    if (b.network !== "solana" || !b.address || !b.balance || !Number.isFinite(Number(b.balance)) || Number(b.balance)<0) throw Error("Incomplete token balance.");
    return {symbol:String(b.symbol).slice(0,30), mint:b.address, coin:b.coingecko_coin_id, units:Number(b.balance)};
  })};
}
function getPrices(id, end) {
  return cached("prices:"+id+end, 600_000, async () => {
    const response = await cg("/coins/"+encodeURIComponent(id)+"/market_chart?vs_currency=usd&days=91&interval=daily");
    return closes(response.prices, end);
  });
}
async function loadReport(owner) {
  const end = Math.floor(Date.now()/DAY)*DAY;
  const [{rows,count}, markets] = await Promise.all([
    readRows(owner),
    cached("markets", 60_000, () => json("https://perp-api.phoenix.trade/v1/view/exchange/markets"))
  ]);
  if (!Array.isArray(markets) || !markets.length) throw Error("Phoenix directory unavailable.");
  const holdings=[];
  for (const row of rows) {
    const selected = route(row, markets);
    const item = {...row, ...selected};
    holdings.push(item);
    if (!selected.market) continue;
    try {
      const asset = await getPrices(row.coin,end);
      const sol = selected.kind === "Direct" ? asset : await getPrices("solana",end);
      item.model = replay(asset,sol,row.units,selected.kind);
      item.usd = row.units*asset.at(-1);
      if (!item.model.tradable) {
        item.kind="Uncovered";
        item.reason="SOL proxy failed the training threshold. Position remains fully exposed in the replay.";
      }
    } catch(e) {
      item.kind="Unavailable";
      item.reason=e.message;
    }
  }
  return {source:owner ? "wallet" : "example", readAt:new Date().toISOString(), start:end-TEST*DAY, end, count, holdings};
}
export async function report(owner) {
  try {
    if (!process.env.COINGECKO_API_KEY) throw Error("Live data requires a server-side CoinGecko Analyst key.");
    return await cached("report:"+(owner||"example"), 45_000, () => loadReport(owner));
  } catch(e) {
    if (owner) throw e;
    const saved=JSON.parse(await readFile(new URL("./sample.json",import.meta.url),"utf8"));
    return {...saved, source:"snapshot", note:e.message};
  }
}
