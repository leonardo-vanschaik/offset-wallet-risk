# Offset Wallet Risk

[Open the app](https://offset-risk-production.up.railway.app) · [Watch the narrated demo with captions](https://offset-risk-production.up.railway.app/demo) · [Download MP4](https://offset-risk-production.up.railway.app/demo.mp4)

A Solana holder pastes a public address. The app identifies each holding by mint and sorts it into one of five routes: a verified direct Phoenix market, a same-ticker stock perp that still needs verification, a SOL or BTC proxy only, cash, or cannot be assessed. For every holding it compares no hedge, a direct hedge and a proxy hedge, with residual risk, trading cost from the live order book, actual Phoenix funding and data quality flags. It then tests the same choices on a held-out window that no fit used, including the SOL drop between the 4 and 5 December 2026 daily closes. The app never asks for a signature and places no orders.

## Run locally

Use Node 24 or later. This app has no npm dependencies.

```sh
cp .env.example .env
npm test
npm start
```

Open [the local app](http://localhost:3373). Without credentials the app serves a dated offline snapshot of the illustrative example. To look up any address or refresh the example, set a CoinGecko Analyst or compatible Pro key in `.env` as `COINGECKO_API_KEY` and restart. Use a plan that includes the Solana onchain wallet balances endpoint. No RPC key is required. `npm run snapshot` rewrites `sample.json` from live data.

For a fresh Docker deployment, build from this directory and supply the key at runtime.

```sh
docker build -t offset-wallet-risk .
docker run --rm --env-file .env -e PORT=8080 -p 3373:8080 offset-wallet-risk
```

Railway can deploy this folder directly. Set the key as a service variable. The process listens on the injected PORT. The health endpoint is `GET /health`. `GET /api/report` returns the example. Add `?wallet=<address>` for a public wallet; the page also accepts `/?wallet=<address>` so a result can be refreshed or shared. Do not add the wallet or credentials to public service logs.

## How CoinGecko API is used

CoinGecko data decides which route a holding gets and how large any hedge is.

- [Wallet balances](https://docs.coingecko.com/reference/wallet-token-balances) (`/onchain/wallets/{address}/balances?networks=solana`, up to four pages of 50) give each holding's mint, CoinGecko coin ID, decimals, raw and display balance, pool reserve and value. Every reported holding is listed. A mint without a coin ID cannot be assessed. If it also uses a well-known symbol such as USDC, it is flagged as a possible imitation, and a pool-quoted value backed by a thin reserve is not counted.
- [Token info by mint](https://docs.coingecko.com/reference/tokens-data-contract-addresses) (`/onchain/networks/solana/tokens/multi/{mints}`) resolves the illustrative example from mints the same way.
- [Coin data](https://docs.coingecko.com/reference/coins-id) (`/coins/{id}`, Solana platform only) confirms that the wallet mint is the contract CoinGecko lists for that coin and that decimals agree. A stablecoin counts as cash only when its mint matches.
- [Historical prices and volumes](https://docs.coingecko.com/reference/coins-id-market-chart) (`/coins/{id}/market_chart`, 180 daily points) set the holding's volatility, fit the SOL or BTC proxy beta and R squared, drive the held-out and walk-forward tests, and flag short, stale or thin histories. The latest CoinGecko price is checked against the Phoenix mark to confirm a contract's multiplier.

[Data provided by CoinGecko](https://www.coingecko.com/en/api).

## How Solana is used

The wallet query is read-only and scoped to Solana mints. Hedge routes come from Phoenix, the Solana perpetuals exchange, through its public API:

- The [live market list](https://perp-api.phoenix.trade/v1/view/exchange/markets) is matched by CoinGecko ID, so any new Phoenix market qualifies without code changes. A direct route requires exactly one active crypto market, a known contract multiplier (kBONK is 1000 BONK), a Phoenix mark within 5% of the CoinGecko price times that multiplier, and a position of at least one base lot. Tokenized stocks whose symbol is a Phoenix stock perp plus "x" are shown as needing verification, because the token to share ratio is not read onchain.
- Latest marks (`/v1/markets/stats/latest`), order books (`/v1/view/orderbook/{symbol}`), hourly funding history (`/v1/funding/{symbol}/rates`, times in milliseconds) and daily candles (`/v1/candles/{symbol}`) price each hedge leg, its entry and exit impact, its funding and its basis.

No order goes to Phoenix and no transaction is built.

## How to read the result

The example contains illustrative quantities of SOL, JitoSOL, JUP, BONK, WIF, PYTH, ORCA, USDC and one unrecognized token that uses the USDC symbol. The page labels them as illustrative. Prices, markets, books and funding are real. A live wallet uses its own balances.

- **Fit and test.** A proxy beta is fitted on 60 daily returns. The next 14 days are held out: hedge sizes are fixed at the end of the fit window, and no fit sees those days. The chart and the strategy table show only the held-out window. Five earlier walk-forward windows repeat the test per holding, and windows where the proxy removed less than 30% of variance are marked.
- **Routes compared.** For each holding the app shows no hedge, a direct hedge and a proxy hedge: held-out change, typical daily swing, trading cost, actual funding, today's funding rate, one-sigma 14-day risk left and expected 14-day cost. The wallet table shows four strategies: no hedge, direct only, proxy only, and the rule-based choice made with data known at the end of the fit window.
- **When a hedge is not attractive.** The rule rejects a proxy with fit R squared below 0.35 or a median held-out variance reduction below 30%, a hedge the Phoenix book cannot fill at that size, a stock perp with an unverified ratio, and any hedge whose expected 14-day cost is above the chosen share (default 25%) of the one-sigma risk it removes. In the example, the PYTH proxy is rejected for weak correlation and a full ORCA direct hedge is rejected because the Phoenix book cannot fill it.
- **Costs.** Entry and exit pay the Phoenix taker fee plus the measured impact on today's book. Funding uses actual hourly Phoenix rates; a positive rate pays a short. Spot uses CoinGecko daily closes and the hedge leg uses Phoenix daily mark closes, so basis shows up as residual risk. Quantities stay fixed at today's balance. Collateral, margin and liquidation are outside this model.

## Hackathon work and provenance

This standalone edition was built from December 5, 2026 for the CoinGecko Long Tail Trading and Financial Markets track. It shares the Offset name, the wallet-to-Phoenix market matching concept and market identifiers with the separate Offset Perps application. New work here includes the standalone server and responsive UI, a full wallet scan, mint, decimals, multiplier and price checks, imitation token flags, xStock matching, SOL or BTC proxy selection, a held-out test with walk-forward windows, order book and funding costs, a cost rule with a visible rejection reason, a dated offline example, and the tests. Running this edition requires no private Offset repository or service.

The screenshots and demo video below show the first release from December 5 and predate the current layout.

![Example portfolio and coverage controls](media/portfolio.png)

![Per-position coverage and replay method](media/method.png)

![Phone view](media/mobile.png)
