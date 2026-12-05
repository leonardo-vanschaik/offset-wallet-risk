# Offset Wallet Risk

[Open the app](https://offset-risk-production.up.railway.app) · [Watch the narrated demo with captions](https://offset-risk-production.up.railway.app/demo) · [Download MP4](https://offset-risk-production.up.railway.app/demo.mp4)

A Solana holder pastes a public address to see which positions have a verified Phoenix hedge, which can only use a SOL proxy, and how much price exposure remained in a historical replay. Adjust the coverage, fee and funding assumptions to see their effect in dollars. The app uses paper positions throughout. A wallet signature or deposit is never required.

## Run locally

Use Node 24 or later. This app has no npm dependencies.

```sh
cp .env.example .env
npm test
npm start
```

Open [the local app](http://localhost:3373). The example works with a dated snapshot without credentials. To look up an address or update the example, set a CoinGecko Analyst or compatible Pro key in the server's `.env` as `COINGECKO_API_KEY` and restart. Use a plan that includes the Solana onchain wallet balances endpoint. No RPC key is required.

For a fresh Docker deployment, build from this directory and supply the key at runtime.

```sh
docker build -t offset-wallet-risk .
docker run --rm --env-file .env -e PORT=8080 -p 3373:8080 offset-wallet-risk
```

Railway can deploy this folder directly. Set the key as a service variable. The process listens on the injected PORT. The health endpoint is `GET /health`. `GET /api/report` returns the example. Add `?wallet=<address>` for the first ten reported holdings in a public wallet. Do not add the wallet or credentials to public service logs.

## How CoinGecko API is used

Solana wallet balances supply the network, native or token mint, coin ID, and holding size. Daily USD prices determine the hedge size, training fit, and held-out comparison. A missing coin ID, unsupported mapping or incomplete price series is visible on its row. References: [wallet balances](https://docs.coingecko.com/reference/wallet-token-balances), [historical prices](https://docs.coingecko.com/reference/coins-id-market-chart), [data provided by CoinGecko](https://www.coingecko.com/en/api).

## How Solana is used

The read-only wallet query is scoped to Solana. The active Phoenix Solana perp directory determines whether an outcome can be modeled on a direct market. The app checks both mint and market identity for native SOL and JUP. A known coin with a market whose contract units are unverified is marked unavailable. If no direct market exists, an active SOL market is required before modeling any SOL proxy. No order goes to Phoenix. [Phoenix live directory](https://perp-api.phoenix.trade/v1/view/exchange/markets)

## How to read a replay

The example contains illustrative quantities of SOL, JUP and WIF. The saved example uses actual dated market data. A live wallet may hold other tokens and may have no modeled positions. The model takes today's reported units and holds them fixed through the past window. It excludes existing derivatives and missing or unsupported holdings. The result is the modeled portion of the wallet, not realized P&L.

- Use 75 consecutive UTC daily observations to calculate 60 training returns and 14 subsequent daily test returns. Do not fit the proxy on test returns.
- For a direct position, model a fixed short in the same number of token units, scaled by the chosen coverage. Use spot as a perp price proxy; actual basis, slippage, collateral and liquidation are outside this model.
- For a token without a direct market, estimate beta as covariance of token and SOL returns divided by variance of SOL returns. Require positive beta at most 3 and training R squared at least 0.35. Fix the SOL short at training-end prices. A failed fit contributes its unhedged price exposure to the comparison.
- Deduct the assumed cost on both entry and hypothetical exit notional. Apply daily funding to the preceding day's hedge notional. Actual Phoenix funding and fees can differ. Results can be negative even when covered. No model places a trade.
- The chart shows cumulative spot and paper-hedged changes in USD. It can show days when hedging made the outcome worse. The positions table shows each route, input units and paper hedge size.

## Hackathon work and provenance

This standalone edition was built on December 5, 2026 for the CoinGecko Long Tail Trading and Financial Markets track. It shares the Offset name, the wallet-to-Phoenix market matching concept, and market identifiers with the separate Offset Perps application. New work here includes the standalone server and mobile UI, a bounded wallet scan, mint-checked direct matches, chronological SOL proxy fitting, an out-of-sample replay, adjustable trading costs, a dated offline example, and the tests. Running this edition requires no private Offset repository or service.

![Example portfolio and coverage controls](media/portfolio.png)

![Per-position coverage and replay method](media/method.png)

![Phone view](media/mobile.png)
