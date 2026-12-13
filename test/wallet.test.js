import test from "node:test";
import assert from "node:assert/strict";
import {CHAIN, connect, disconnect, isPhone, jupiterSwapLink, listen, phoenixMarketLink, pickAccount, shortAddress, solflareBrowseLink, usable} from "../public/wallet.js";

const ADDRESS = "4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs";
const wallet = (name, {chains = [CHAIN], accounts = [{address: ADDRESS, chains: [CHAIN]}], features = {}} = {}) => ({
  name, chains, icon: "data:image/svg+xml;base64,AAAA", calls: [],
  features: {"standard:connect": {async connect() { return {accounts}; }}, ...features}
});

test("wallet: only Solana mainnet wallets that can connect are usable", () => {
  assert.equal(CHAIN, "solana:mainnet");
  assert.equal(usable(wallet("Solflare")), true);
  assert.equal(usable(wallet("EthOnly", {chains: ["eip155:1"]})), false);
  assert.equal(usable({name: "NoConnect", chains: [CHAIN], features: {}}), false);
  assert.equal(usable(null), false);
});

test("wallet: the account is the first one on Solana mainnet", () => {
  assert.equal(pickAccount([{address: "0xabc", chains: ["eip155:1"]}, {address: ADDRESS, chains: [CHAIN]}]).address, ADDRESS);
  assert.equal(pickAccount([{address: "0xabc", chains: ["eip155:1"]}]), null);
  assert.equal(pickAccount([]), null);
  assert.equal(pickAccount(undefined), null);
});

test("wallet: discovery follows the Wallet Standard events and lists Solflare first", () => {
  const target = new EventTarget(), seen = [];
  const early = wallet("Phantom");
  // A wallet that loaded before the page waits for the app-ready event.
  target.addEventListener("wallet-standard:app-ready", e => e.detail.register(early));
  listen(target, list => seen.push(list.map(w => w.name)));
  assert.deepEqual(seen.at(-1), ["Phantom"]);
  // A wallet that loads later announces itself with a callback.
  const announce = w => { const e = new Event("wallet-standard:register-wallet"); e.detail = api => api.register(w); target.dispatchEvent(e); };
  announce(wallet("Solflare"));
  assert.deepEqual(seen.at(-1), ["Solflare", "Phantom"]);
  announce(wallet("Solflare"));
  announce(wallet("EthOnly", {chains: ["eip155:1"]}));
  assert.deepEqual(seen.at(-1), ["Solflare", "Phantom"], "duplicates and other chains are ignored");
});

test("wallet: connect returns the address and never calls a signing feature", async () => {
  const signing = name => ({[name]: () => { throw Error("signing must not be called"); }});
  const w = wallet("Solflare", {features: {"solana:signTransaction": signing("signTransaction"), "solana:signMessage": signing("signMessage"), "solana:signAndSendTransaction": signing("signAndSendTransaction")}});
  assert.equal(await connect(w), ADDRESS);
  await assert.rejects(connect(wallet("Empty", {accounts: []})), /No Solana mainnet account/);
  let left = 0;
  disconnect(wallet("Solflare", {features: {"standard:disconnect": {async disconnect() { left++; }}}}));
  assert.equal(left, 1);
  disconnect(wallet("NoDisconnect"));
  disconnect(null);
});

test("wallet: this file contains no signing call", async () => {
  const {readFile} = await import("node:fs/promises");
  const source = await readFile(new URL("../public/wallet.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /signTransaction|signMessage|signAndSend|signIn/);
});

test("wallet: short address, phone detection and outside links", () => {
  assert.equal(shortAddress(ADDRESS), "4gtn...uAJs");
  assert.equal(shortAddress("short"), "short");
  assert.equal(isPhone("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), true);
  assert.equal(isPhone("Mozilla/5.0 (Linux; Android 15)"), true);
  assert.equal(isPhone("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0), false);
  assert.equal(isPhone("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), true, "iPadOS reports a Mac");
  assert.equal(solflareBrowseLink("https://example.org/?wallet=abc&coverage=80"),
    "https://solflare.com/ul/v1/browse/" + encodeURIComponent("https://example.org/?wallet=abc&coverage=80") + "?ref=" + encodeURIComponent("https://example.org"));
  assert.throws(() => solflareBrowseLink("javascript:alert(1)"), /web pages/);
  assert.equal(phoenixMarketLink("GOOGL"), "https://www.phoenix.trade/GOOGL");
  assert.equal(phoenixMarketLink("kBONK"), "https://www.phoenix.trade/kBONK");
  assert.equal(phoenixMarketLink("../x?y"), "https://www.phoenix.trade/", "an unexpected symbol links to the home page");
  assert.equal(jupiterSwapLink("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"),
    "https://jup.ag/swap?sell=EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm&buy=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  assert.equal(jupiterSwapLink("11111111111111111111111111111111"),
    "https://jup.ag/swap?sell=So11111111111111111111111111111111111111112&buy=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "native SOL sells as wrapped SOL");
  assert.equal(jupiterSwapLink("not a mint"), "https://jup.ag/swap");
});

test("wallet: no page script names a signing feature", async () => {
  const {readFile} = await import("node:fs/promises");
  for (const file of ["wallet.js", "app.js"]) {
    const source = await readFile(new URL("../public/" + file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /signTransaction|signMessage|signAndSend|signIn|solana:sign/, file);
  }
});
