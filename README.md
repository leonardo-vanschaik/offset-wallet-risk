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

Railway can deploy this folder directly. Set the key as a service variable. The process listens on the injected PORT. The health endpoint is `GET /health`. `GET /api/report` returns the example. Add `?wallet=<address>` for a public wallet; the page also accepts `/?wallet=<address>&coverage=80&limit=30` so a result can be refreshed or shared with the same settings (coverage in steps of 5 from 0 to 100, cost limit from 1 to 100; the limit is left out at its default of 25). Do not add the wallet or credentials to public service logs.

## How CoinGecko API is used

CoinGecko data decides which route a holding gets and how large any hedge is.

- [Wallet balances](https://docs.coingecko.com/reference/wallet-token-balances) (`/onchain/wallets/{address}/balances?networks=solana`, up to four pages of 50) give each holding's mint, CoinGecko coin ID, decimals, raw and display balance, pool reserve and value. Every reported holding is listed. A mint without a coin ID cannot be assessed. If it also uses a well-known symbol such as USDC, it is flagged as a possible imitation, and a pool-quoted value backed by a thin reserve is not counted.
- [Token info by mint](https://docs.coingecko.com/reference/tokens-data-contract-addresses) (`/onchain/networks/solana/tokens/multi/{mints}`) resolves the illustrative example from mints the same way.
- [Coin data](https://docs.coingecko.com/reference/coins-id) (`/coins/{id}`, Solana platform only) confirms that the wallet mint is the contract CoinGecko lists for that coin and that decimals agree. A stablecoin counts as cash only when its mint matches.
- [Historical prices and volumes](https://docs.coingecko.com/reference/coins-id-market-chart) (`/coins/{id}/market_chart`, 180 daily points) set the holding's volatility, fit the SOL or BTC proxy beta and R squared, drive the held-out and walk-forward tests, and flag short, stale or thin histories. The latest CoinGecko price is checked against the Phoenix mark to confirm a contract's multiplier.

[Data provided by CoinGecko](https://www.coingecko.com/en/api).

Following the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide), the page puts a linked text attribution next to each chart and data table that shows CoinGecko data: the route summary, the held-out chart, the wallet strategy table, the proposed change, the holdings list and each holding's comparison and walk-forward tables. Phoenix data (marks, funding, order books, positions) is named as Phoenix, not CoinGecko.

## How Solana is used

The wallet query is read-only and scoped to Solana mints. Hedge routes come from Phoenix, the Solana perpetuals exchange, through its public API:

- The [live market list](https://perp-api.phoenix.trade/v1/view/exchange/markets) is matched by CoinGecko ID, so any new Phoenix market qualifies without code changes. A direct route requires exactly one active crypto market, a known contract multiplier (kBONK is 1000 BONK), a Phoenix mark within 5% of the CoinGecko price times that multiplier, and a position of at least one base lot. Tokenized stocks whose symbol is a Phoenix stock perp plus "x" are shown as needing verification, because the token to share ratio is not read onchain.
- Latest marks (`/v1/markets/stats/latest`), order books (`/v1/view/orderbook/{symbol}`), hourly funding history (`/v1/funding/{symbol}/rates`, times in milliseconds) and daily candles (`/v1/candles/{symbol}`) price each hedge leg, its entry and exit impact, its funding and its basis.
- For a pasted wallet, the public trader state (`/v1/trader/state/{authority}`, no key, trader account index 0) gives existing positions and resting orders. Positions are summed over the cross account and every isolated subaccount and converted from base lots with each market's `baseLotsDecimals`. Resting orders are listed but not netted, because they may not fill. If the read fails, the page says so, nets nothing and prices no order: the additional trade size is unknown.

No order goes to Phoenix and no transaction is built.

## How to read the result

The example contains illustrative quantities of SOL, JitoSOL, JUP, BONK, WIF, PYTH, ORCA, USDC and one unrecognized token that uses the USDC symbol. The page labels them as illustrative. Prices, markets, books and funding are real. A live wallet uses its own balances.

- **Fit and test.** A proxy beta is fitted on 60 daily returns. The next 14 days are held out: hedge sizes are fixed at the end of the fit window, and no fit sees those days. The chart and the strategy table show only the held-out window. Five earlier walk-forward windows repeat the test per holding. Each window reports the share of squared daily dollar moves the hedge removed: 1 minus the sum of squared hedged daily changes over the sum of squared unhedged daily changes. No mean is subtracted, so it is not a variance ratio: a steady drift counts as risk, the same way the page's typical daily swing (root mean square of daily dollar changes) counts it. This is not a loss reduction: a hedge can remove most squared daily moves and still end a window with a larger loss. Windows under 30% are marked.
- **Routes compared.** For each holding the app shows no hedge, a direct hedge and a proxy hedge: held-out change, typical daily swing, trading cost, actual funding, today's funding rate, one-sigma 14-day risk left and expected 14-day cost. The wallet table shows four strategies: no hedge, direct only, proxy only, and the rule-based choice made with data known at the end of the fit window.
- **When a hedge is not attractive.** The rule rejects a proxy with fit R squared below 0.35, a proxy whose walk-forward windows removed a median of less than 30% of squared daily dollar moves, a proxy with fewer than two walk-forward windows ("insufficient held-out evidence"), a hedge the Phoenix book cannot fill at that size, a stock perp with an unverified ratio, and any hedge whose expected 14-day cost is above the chosen share (default 25%) of the one-sigma risk it removes. In the example, the PYTH proxy is rejected for weak correlation and a full ORCA direct hedge is rejected because the Phoenix book cannot fill it. A size the book cannot fill shows "Not fillable" and the largest coverage the book does fill, never a result. The thresholds are frozen in `THRESHOLDS` in `risk.js` with the date and reason for each. They are provisional: the 30% walk-forward threshold was raised from 20% after seeing PYTH at 27%. See [Threshold evaluation](#threshold-evaluation).
- **Costs.** Entry and exit pay the Phoenix taker fee plus the measured impact on today's book. Funding uses actual hourly Phoenix rates; a positive rate pays a short. Spot uses CoinGecko daily closes and the hedge leg uses Phoenix daily mark closes, so basis shows up as residual risk. Quantities stay fixed at today's balance. Collateral, margin and liquidation are outside this model.
- **Page order.** The route summary (with the total wallet value at today's prices and plain counts of checked, unpriced and unchecked tokens) comes first, then the proposed change with the settings, then the held-out test, then every holding.
- **Proposed change.** The panel opens with the answer: the number of orders, the total cost over 14 days (trading to open and close plus funding, summed over every market), whether every order fills on today's book, the risk remaining in the hedged holdings, orders too small to trade, and the holdings left unhedged today with a reason for each. A target short worth less than $1 (`RULES.minOrderUsd`) is not proposed; it is listed as too small to trade and its holdings count as left unhedged. If an existing short already covers nearly all of the target and only the remaining change is under $1, no order is proposed, but the market stays in the table and the holdings count as hedged by the existing short. Several holdings can hedge on the same Phoenix market: SOL itself, and the SOL proxy for JitoSOL, WIF and ORCA. The app sums every chosen leg into one short per market, rounds it down to whole Phoenix lots (the market list gives the lot size; it states no other minimum), subtracts the wallet's existing Phoenix position, and prices the remaining change once against that market's book: fee and impact to open now, fee and impact to close the same size later (estimated on today's book), 14-day funding at today's rate, and the largest size the book fills when it cannot fill the whole order. An existing short at or above the target gets no order; the app never proposes to buy a short back. A position on a market that no holding hedges is shown as not part of this hedge and left alone: the app never proposes to close or reduce an unrelated position, and a target below one lot proposes no trade. If the Phoenix read fails, the panel shows only the gross target short per market, marks the additional trade size as unknown, prices no order and says why. The panel shows, per market, the current position, the change, the resulting position, the cost and two separate numbers. Exposure matched is the dollar size of the resulting short at the book mid, against the beta-matched holding value. Risk remaining is the one-sigma 14-day price risk left after that short, summed per holding as an upper bound: a proxy keeps residual risk from its fit R squared, so it stays above zero even when the exposure is fully matched; a direct contract keeps only the uncovered share, and its basis risk (Phoenix mark versus spot) is not measured, which the page says. The wallet strategy table combines legs the same way for the held-out window. The per-holding rows still price each hedge alone (open, close and funding, the same basis as the order), say so, and show the holding's pro rata share of its market's order cost. Each holding shows its route class and, beside it, the hedge chosen at the current settings: a holding with a direct market that the rule hedges with the SOL proxy says "Hedge via SOL proxy", and a hedge that removes less than half of the holding's one-sigma risk is labeled partial. A proxy that cannot be sized gives its actual cause (zero or negative beta, or the size in SOL and dollars below one lot) in the route comparison, and in the verdict only when no other route is chosen. After a settings change, the panel names every holding whose route changed.
- **Left unhedged.** There are two labeled figures with one definition: the holding value not covered by a placed hedge. At coverage c, a hedged holding leaves (1 minus c) of its value unhedged, plus any shortfall from lot rounding. Holdings with no hedge, an order below one lot or too small to trade, a hedge the book cannot fill and holdings that cannot be assessed count in full. Cash is excluded. "Left unhedged today" in the proposed change uses today's prices, sizes and choices, and the existing Phoenix short: it is the answer to which holdings still carry risk, and it shows its two parts (the uncovered share of hedged holdings and the holdings with no order). "Left unhedged, at <fit end> prices" in the held-out table tests the rule on past days with sizes and choices fixed from the fit window, so it differs only where those differ. A proxy hedge covers its beta-matched value but removes only part of the risk.

## Limitations

- **Historical order books.** The held-out replay, the walk-forward windows and the wallet strategy table decide whether a hedge fills, and what it costs, from today's Phoenix order book. Phoenix offers no historical order books. A size that fills today might not have filled on those dates, and the reverse. Funding and marks in the replay are historical.
- **Thresholds.** The decision thresholds are policy choices, partly set while looking at the example. They are frozen, and an out-of-sample check is reported below, but they are not proven.
- **Short windows.** Hedges are static for 14 days with no rebalancing. 14 days is a short sample, and windows across assets share the same market days, so results are correlated.

## Threshold evaluation

`npm run evaluate` (needs the CoinGecko key) applies the frozen thresholds, unchanged, to data that was not used to choose them, and writes a dated file in `evaluation/`. It uses 365 days of CoinGecko daily prices for 25 Solana assets nobody inspected while setting the rules, the example assets only in windows that ended before the snapshot's first price (15 July 2026), and 120 days of Phoenix daily marks for the 5% price match. A window counts only if the app's data quality gate passes on the prices and volumes known at its fit end. The pass criteria are written in `evaluate.js` and were set before the first run.

The outcome metric is the **share of squared daily dollar moves removed** in the window's own 14 test days: 1 minus the sum of squared hedged daily dollar changes over the sum of squared unhedged daily dollar changes. It is not a loss reduction. A hedge can remove most squared daily moves and still end the 14 days with a larger loss, or the reverse. The result file reports the 14-day dollar change separately.

Result on 6 December 2026 ([evaluation/2026-12-06-frozen-rules-fit-end-gate.md](evaluation/2026-12-06-frozen-rules-fit-end-gate.md)): over 553 windows on 31 assets, the rule accepted 242 proxies. Accepted proxies removed a median 52.6% of squared daily dollar moves in their own test window, against 18.0% for rejected ones, and 6.2% of accepted proxies had a negative share (they added squared moves). In 81.0% of accepted windows the hedged 14-day dollar change was smaller in size than the unhedged one. On the example assets' earlier windows alone the gap was smaller (47.9% against 32.9%, 54 windows). The R squared rule alone would have accepted 286 windows at a median 50.5%, so the walk-forward rule adds only a little. No Phoenix mark missed the 5% price match on 5,613 traded market-days (maximum 4.0%), which shows few false rejections but cannot show that a wrong contract would be caught. All four pre-set criteria pass. The 25% cost rule is not tested, because historical order books are not available. Windows share market days, so they are not independent.

This run supersedes [evaluation/2026-12-06-frozen-rules.md](evaluation/2026-12-06-frozen-rules.md). That run's data quality gate read prices and volumes through the end of each test window (look-ahead). The fix removed 32 windows and added 1 (584 to 553). All 32 were rejected windows, so the accepted count and the accepted median did not change; the rejected median fell from 20.5% to 18.0%.

## Hackathon work and provenance

This standalone edition was built from December 5, 2026 for the CoinGecko Long Tail Trading and Financial Markets track. It shares the Offset name, the wallet-to-Phoenix market matching concept and market identifiers with the separate Offset Perps application. New work here includes the standalone server and responsive UI, a full wallet scan, mint, decimals, multiplier and price checks, imitation token flags, xStock matching, SOL or BTC proxy selection, a held-out test with walk-forward windows, order book and funding costs, a cost rule with a visible rejection reason, a dated offline example, and the tests. Running this edition requires no private Offset repository or service.

The screenshots and demo video below show the first release from December 5 and predate the current layout.

![Example portfolio and coverage controls](media/portfolio.png)

![Per-position coverage and replay method](media/method.png)

![Phone view](media/mobile.png)
