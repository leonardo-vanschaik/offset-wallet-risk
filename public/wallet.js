// Wallet connection for a read-only page, with no dependencies. It follows the Wallet Standard
// discovery events and uses two features only: standard:connect, to learn the public address, and
// standard:disconnect. This file never asks a wallet to approve a transaction or a message.
export const CHAIN = "solana:mainnet";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", NATIVE = "11111111111111111111111111111111", WSOL = "So11111111111111111111111111111111111111112";
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const usable = w => !!w && Array.isArray(w.chains) && w.chains.includes(CHAIN) && typeof w.features?.["standard:connect"]?.connect === "function";
export const pickAccount = accounts => (Array.isArray(accounts) ? accounts : []).find(a => Array.isArray(a?.chains) && a.chains.includes(CHAIN) && typeof a.address === "string") || null;

// Collect usable wallets. A wallet that loaded before the page answers the app-ready event; a wallet
// that loads later sends register-wallet with a callback. onChange gets the list, Solflare first.
export function listen(target, onChange) {
  const wallets = [];
  const api = Object.freeze({register(...found) {
    for (const w of found) if (usable(w) && !wallets.some(x => x.name === w.name)) wallets.push(w);
    wallets.sort((a, b) => Number(b.name === "Solflare") - Number(a.name === "Solflare"));
    onChange([...wallets]);
    return () => {};
  }});
  target.addEventListener("wallet-standard:register-wallet", e => { try { e.detail(api); } catch {} });
  const ready = new Event("wallet-standard:app-ready");
  Object.defineProperty(ready, "detail", {value: api});
  try { target.dispatchEvent(ready); } catch {}
  return wallets;
}

// Ask the wallet for its public address.
export async function connect(wallet) {
  const account = pickAccount((await wallet.features["standard:connect"].connect())?.accounts);
  if (!account) throw Error("No Solana mainnet account selected.");
  return account.address;
}
export function disconnect(wallet) {
  try { Promise.resolve(wallet?.features?.["standard:disconnect"]?.disconnect?.()).catch(() => {}); } catch {}
}

export const shortAddress = a => a.length > 12 ? a.slice(0, 4) + "..." + a.slice(-4) : a;
// Phone and tablet browsers have no wallet extension. iPadOS reports a Mac, so touch points decide there.
export const isPhone = (userAgent, maxTouchPoints = 0) => /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
// Opens a page in the Solflare in-app browser, where the wallet is available (Solflare deeplink: browse).
export function solflareBrowseLink(pageUrl) {
  const page = new URL(pageUrl);
  if (page.protocol !== "https:" && page.protocol !== "http:") throw Error("Only web pages can open in Solflare.");
  return "https://solflare.com/ul/v1/browse/" + encodeURIComponent(page.href) + "?ref=" + encodeURIComponent(page.origin);
}
// Outside pages where the holder can act. This app places no order.
export const phoenixMarketLink = symbol => "https://www.phoenix.trade/" + (/^[A-Za-z0-9]{1,12}$/.test(symbol) ? symbol : "");
export const jupiterSwapLink = mint => MINT.test(mint) ? "https://jup.ag/swap?sell=" + (mint === NATIVE ? WSOL : mint) + "&buy=" + USDC : "https://jup.ag/swap";
