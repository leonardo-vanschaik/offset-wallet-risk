import {connect as connectWallet, disconnect as disconnectWallet, isPhone, jupiterSwapLink, listen, phoenixMarketLink, shortAddress, solflareBrowseLink} from "/wallet.js";
import {decide, exitShort, exitText, fillableCoverage, heldOut, holdingCounts, holdingName, lotCoverage, noHedgeLeg, proposal, readSettings, routeOf, RULES, settingsSearch, strategies, TEST} from "/risk.js";
const $ = id => document.getElementById(id);
const money = n => {
  if (!Number.isFinite(n)) return "n/a";
  const a = Math.abs(n);
  return new Intl.NumberFormat("en-US", {style: "currency", currency: "USD", maximumFractionDigits: a >= 1000 ? 0 : 2, minimumFractionDigits: a >= 1000 ? 0 : 2}).format(n);
};
const signed = n => (n > 0 ? "+" : "") + money(n);
const qty = n => new Intl.NumberFormat("en-US", {maximumSignificantDigits: 6}).format(n);
// An unrounded size, cut (not rounded) to two decimals past the lot, so it never reads above the rounded target.
const cut = (n, lot) => new Intl.NumberFormat("en-US", {maximumFractionDigits: Math.min(20, Math.max(0, Math.round(-Math.log10(lot || 1))) + 2), roundingMode: "trunc"}).format(n);
const costText = n => !Number.isFinite(n) ? "n/a" : n >= 0 ? money(n) : money(-n) + " earned";
const paid = n => n >= 0 ? money(n) + " paid" : money(-n) + " received";
const pct = n => Number.isFinite(n) ? Math.round(n * 100) + "%" : "n/a";
// Lot rounding note, shown only when rounding down visibly shrinks the short.
const rounded = (share, full) => full < 0.995 ? "covers " + pct(share) + " of the holding after lot rounding" : "";
const day = t => new Date(t).toISOString().slice(0, 10);
// A short date for the fit and test bar: day and month, UTC.
const shortDay = t => new Date(t).toLocaleDateString("en-GB", {day: "numeric", month: "short", timeZone: "UTC"});
// A link to an outside page where the holder can act. This app places no order.
const outside = (href, text) => { const a = document.createElement("a"); a.href = href; a.textContent = text; a.target = "_blank"; a.rel = "noreferrer"; return a; };
const node = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
// Icons come from the sprite in index.html: one set, one stroke weight.
const SVG = "http://www.w3.org/2000/svg";
function icon(name, cls) {
  const s = document.createElementNS(SVG, "svg"), u = document.createElementNS(SVG, "use");
  s.setAttribute("class", "ic" + (cls ? " " + cls : "")); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
  u.setAttribute("href", "#i-" + name); s.append(u);
  return s;
}
const fine = x => (Math.abs(x) * 100).toFixed(Math.abs(x) < 0.01 ? 2 : 1) + "%";
// A bar that fills to a share from 0 to 1. It remembers its last value by key, so a settings change moves
// the bar from where it was. A new report clears the memory and the bars grow from zero.
const fills = new Map();
function meter(share, cls, key) {
  const m = node("span", null, "meter" + (cls ? " " + cls : "")), fill = node("i");
  m.append(fill); m.setAttribute("aria-hidden", "true");
  const to = "scaleX(" + Math.max(0, Math.min(1, Number.isFinite(share) ? share : 0)).toFixed(4) + ")";
  fill.style.transform = fills.get(key) || "scaleX(0)"; fills.set(key, to);
  requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transform = to; }));
  return m;
}
const CLASSES = {
  direct: {tag: "Direct", label: "Verified direct market", icon: "check"},
  stock: {tag: "Check", label: "Stock perp, needs verification", icon: "help"},
  proxy: {tag: "Proxy", label: "Proxy only (SOL or BTC)", icon: "route"},
  none: {tag: "No data", label: "Cannot be assessed", icon: "slash"},
  cash: {tag: "Cash", label: "Verified stablecoin", icon: "coin"},
  skip: {tag: "Skipped", label: "Not analyzed", icon: "minus"}
};
// The route class of a holding as a tile: icon and color together, with the label for screen readers and on hover.
function tile(k) {
  const t = node("span", null, "tile k-" + k);
  t.title = CLASSES[k].label; t.append(icon(CLASSES[k].icon), node("span", CLASSES[k].label + ". ", "sr"));
  return t;
}
const LINES = [["none", "No hedge"], ["direct", "Direct only"], ["proxy", "Proxy only"], ["rule", "Rule-based choice"]];
let report = null, request = 0, last = [null, null], wallet = "", routes = null, changed = false, animate = false;

function settings() {
  const c = Number($("coverage").value) / 100, lim = Number($("limit").value);
  const valid = $("limit").value !== "" && $("limit").checkValidity();
  return {c, rules: {...RULES, maxCostShare: (valid ? lim : 25) / 100}, valid, coverage: Math.round(c * 100), limit: valid ? lim : 25};
}
// Keep the wallet, coverage and cost limit in the address bar so a shared link shows the same view.
function saveUrl() {
  const s = settings();
  history.replaceState(null, "", location.pathname + settingsSearch({wallet, coverage: s.coverage, limit: s.limit}));
}
const klass = h => h.reason?.startsWith("Not analyzed") ? "skip" : h.kind;
const value = h => Number.isFinite(h.usd) ? h.usd : -1;
const isDust = h => !h.path && h.kind !== "cash" && !(value(h) >= 1);

const state = s => { $("statusRow").dataset.state = s; };
// Replay a short entrance when a new report arrives.
function enter(el) { el.classList.remove("in"); void el.offsetWidth; el.classList.add("in"); }
async function load(address, push = true) {
  const index = ++request;
  state("loading");
  document.body.classList.toggle("first", !report);
  document.querySelector("main").classList.add("busy");
  $("status").textContent = "Reading holdings, Phoenix markets, funding and dated prices...";
  // Phoenix limits requests, so a first report for a wallet with many markets takes longer.
  const slow = setTimeout(() => { if (index === request) $("status").textContent = "Still reading. A first report for a wallet with many Phoenix markets can take 15 seconds or more."; }, 6000);
  try {
    const res = await fetch("/api/report" + (address ? "?wallet=" + encodeURIComponent(address) : ""));
    const data = await res.json();
    if (index !== request) return;
    if (!res.ok) throw Error(data.error || "Report unavailable.");
    report = data; wallet = address; routes = null; changed = false; fills.clear();
    if (push) saveUrl();
    const source = data.source === "wallet" ? "Public wallet, read only" : data.source === "snapshot" ? "Saved example from " + day(data.end) : "Example portfolio";
    $("status").textContent = source + ". Data read " + new Date(data.readAt).toLocaleString([], {dateStyle: "medium", timeStyle: "short"}) + ". Daily prices through " + day(data.end) + " 00:00 UTC.";
    state("ok");
    $("banner").hidden = data.source === "wallet";
    $("banner").replaceChildren(icon("info"), node("span", "Example. The quantities are made up. Prices, Phoenix markets, order books and funding are real" + (data.source === "snapshot" ? ", as saved on " + day(data.end) + (data.note ? " (" + data.note + ")" : "") : "") + "."));
    for (const id of ["summary", "assets"]) $(id).hidden = false;
    $("desk").hidden = !data.holdings.some(h => h.path);
    $("routeChanges").hidden = true;
    $("proposal").hidden = $("desk").hidden && !Object.keys(data.phoenix?.positions || {}).length;
    animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    drawSummary(); drawRows(); render();
    for (const id of ["summary", "proposal", "desk", "assets", "alloc"]) enter($(id));
  } catch (e) {
    if (index === request) { $("status").textContent = e.message + (report ? " The previous result is still shown." : ""); state("error"); }
  } finally {
    clearTimeout(slow);
    if (index === request) { document.body.classList.remove("first"); document.querySelector("main").classList.remove("busy"); }
  }
}

function drawSummary() {
  const groups = {};
  const n = holdingCounts(report);
  $("total").replaceChildren(node("strong", money(n.total)), node("span", "total at today's prices"));
  $("scope").textContent = n.inWallet + " tokens in this wallet" + (n.notReturned ? " (" + n.notReturned + " not returned by the data provider)" : "") + ": " +
    n.checked + " checked against Phoenix markets and price history, " + n.noPrice + " with no CoinGecko price history" +
    (n.notChecked ? ", " + n.notChecked + " not checked (only the " + n.maxAnalyzed + " largest priced holdings are checked)" : "") + "." +
    (n.unpriced ? " The total leaves out " + n.unpriced + " without a reliable value." : "");
  for (const h of report.holdings) {
    const k = klass(h); groups[k] ??= {n: 0, usd: 0, unpriced: 0};
    groups[k].n++; if (Number.isFinite(h.usd)) groups[k].usd += h.usd; else groups[k].unpriced++;
  }
  const keys = Object.keys(CLASSES).filter(k => groups[k]), sum = keys.reduce((a, k) => a + groups[k].usd, 0);
  // One bar for the whole wallet: each part is the dollar value in one route class.
  $("alloc").hidden = !(sum > 0);
  $("alloc").setAttribute("aria-label", "Wallet value by route: " + keys.map(k => CLASSES[k].label + " " + money(groups[k].usd)).join(", "));
  $("alloc").replaceChildren(...keys.filter(k => groups[k].usd > 0).map(k => {
    const part = node("i", null, "k-" + k); part.style.flexGrow = String(groups[k].usd / sum); part.title = CLASSES[k].label + ": " + money(groups[k].usd);
    return part;
  }));
  $("classes").replaceChildren(...keys.map(k => {
    const g = groups[k], li = node("li", null, "k-" + k), line = node("span", null, "line1");
    line.append(node("b", CLASSES[k].label), node("strong", money(g.usd)));
    const sub = node("span", g.n + " " + (g.n === 1 ? "holding" : "holdings") + (sum > 0 && g.usd / sum >= 0.005 ? ", " + pct(g.usd / sum) + " of the value" : "") + (g.unpriced ? ", " + g.unpriced + " without a reliable value" : ""), "sub");
    // The route each holding gets at the current settings, filled in by render().
    if (k === "direct" || k === "stock" || k === "proxy") { const r = node("span", "", "routes"); r.dataset.routes = k; sub.append(r); }
    li.append(tile(k), line, sub);
    return li;
  }));
  $("count").textContent = report.holdings.length + " holdings";
}

function cell(text, cls) { return node("td", text, cls); }
function drawRows() {
  const rows = [...report.holdings].sort((a, b) => value(b) - value(a));
  const main = rows.filter(h => !isDust(h)), dust = rows.filter(isDust);
  $("list").replaceChildren(...(main.length ? main.map(row) : [node("p", "No priced holdings returned for this address.", "sub")]));
  $("dust").hidden = !dust.length;
  $("dustLabel").textContent = dust.length + " more " + (dust.length === 1 ? "holding" : "holdings") + ": dust, unpriced or not analyzed";
  $("dustList").replaceChildren(...dust.map(row));
}
// The sell answer in a few characters: the gap to the CoinGecko value, or why there is no number.
function sellCell(h) {
  const x = h.exit, c = node("span", null, "exit"), main = node("span", null, "main");
  c.dataset.label = "Sell now";
  if (!x) { c.classList.add("quiet"); main.textContent = h.kind === "cash" ? "Cash" : "No quote"; c.append(main); return c; }
  const live = x.status === "ok" || x.status === "partial";
  let sub = "";
  if (x.status === "none") { c.classList.add("bad"); main.append(icon("xcircle"), document.createTextNode("No sell route")); sub = "Jupiter"; }
  else if (!live) { c.classList.add("quiet"); main.textContent = "Quote unavailable"; }
  else {
    const gap = x.cost == null ? "" : (parseFloat(fine(x.share)) === 0 ? "" : x.cost >= 0 ? "-" : "+") + fine(x.share);
    if (x.status === "partial") {
      c.classList.add("warn");
      main.append(icon("alert"), document.createTextNode("Only " + pct(x.part) + " sells"));
      sub = (gap ? gap + " on that part, " : "") + money(x.out) + " USDC";
    } else {
      main.append(node("span", gap || money(x.out), "num"));
      sub = gap ? money(x.out) + " USDC" : "no value to compare";
    }
    const a = outside(jupiterSwapLink(h.mint), "Jupiter"); a.className = "act"; a.append(icon("ext"));
    a.setAttribute("aria-label", "Open this swap on Jupiter"); a.title = "Open this swap on Jupiter. Offset places no order.";
    main.append(a);
  }
  c.append(main); if (sub) c.append(node("span", sub, "sub"));
  return c;
}
function row(h) {
  const k = klass(h), i = report.holdings.indexOf(h), wrap = node("details", null, "holding"), top = node("summary");
  const name = node("span", null, "name"), label = holdingName(h), unknown = label.startsWith("Unknown token"), title = node("strong", label);
  if (h.stock) { const b = node("span", null, "badge"); b.append(icon("candles"), document.createTextNode("Stock perp")); title.append(b); }
  name.append(title, node("span", qty(h.units) + " " + (unknown ? "units" : h.symbol) + (h.illustrative ? " (illustrative)" : ""), "sub"));
  // The hedge answer: filled in by render() for a holding with a route, fixed for the rest.
  const hedge = node("span", null, "hedge"); hedge.dataset.label = "Hedge today";
  if (h.path) hedge.dataset.hedge = i;
  else {
    const r = node("span", null, "route"); r.append(icon(k === "cash" ? "coin" : "slash"), document.createTextNode(k === "cash" ? "No hedge needed" : "No hedge"));
    hedge.append(r, node("span", CLASSES[k].label, "sub"));
  }
  const val = node("span", Number.isFinite(h.usd) ? money(h.usd) : "No value", "value" + (Number.isFinite(h.usd) ? "" : " none"));
  top.append(tile(k), name, hedge, sellCell(h), val, icon("chevron", "chev"));
  if (h.flags?.length) {
    const flags = node("span", null, "flags");
    for (const f of h.flags) { const p = node("span", null, "flag " + f.level); p.append(icon("alert"), node("span", (f.level === "block" ? "Blocked: " : "Warning: ") + f.text)); flags.append(p); }
    top.append(flags);
  }
  const more = node("div", null, "holding-more");
  more.append(node("p", h.reason, "reason"));
  if (h.path) { const v = node("p", "", "verdict"); v.dataset.verdict = i; more.append(v); }
  // Exit check in full: what selling the holding returns now, and facts about a token that cannot be hedged.
  if (h.exit) {
    const x = h.exit, p = node("p", null, "sell" + (x.status === "none" || x.status === "partial" ? " warn" : "")), text = node("span");
    if (noHedgeLeg(h)) text.append(node("b", "No hedge available. "));
    text.append(document.createTextNode(exitText(x) + " Offset places no order."));
    p.append(icon("swap"), text); more.append(p);
  }
  if (h.facts?.length) {
    const ul = node("ul", null, "facts");
    ul.append(node("li", "Token facts from CoinGecko onchain data:", "lead"));
    for (const f of h.facts) ul.append(node("li", f.text, f.level === "warn" ? "warn" : ""));
    more.append(ul);
  }
  if (h.path) { const t = node("div", null, "compare"); t.dataset.compare = i; more.append(t); }
  if (h.checks?.length) {
    const ul = node("ul", null, "checks");
    for (const c of h.checks) { const li = node("li", null, c.ok ? "pass" : "fail"); li.append(icon(c.ok ? "tick" : "x"), node("span", (c.ok ? "Pass. " : "Fail. ") + c.label + ": " + c.detail)); ul.append(li); }
    more.append(ul);
  }
  if (h.proxy && h.walk?.length) more.append(walkTable(h));
  if (h.path) more.append(attribution("Spot and proxy prices in these tables: ", "Data provided by CoinGecko", ". Hedge marks, funding and order books: Phoenix public API."));
  more.append(node("p", (h.tokenType === "native" ? "Native SOL (no token mint)" : "Mint " + h.mint) + ", CoinGecko ID " + (h.coin || "none") + (Number.isFinite(h.decimals) ? ", " + h.decimals + " decimals" : ""), "mono sub"));
  wrap.append(top, more);
  return wrap;
}
function walkTable(h) {
  // The note sits outside the scrolling box so it wraps to the screen width on phones.
  const box = node("div", null, "walk");
  box.append(node("p", "Proxy walk-forward: each window fits 60 days, then tests the next 14 days with CoinGecko prices for both legs. Squared moves removed is 1 minus the ratio of hedged to unhedged squared daily dollar changes (no mean subtracted, so not a variance ratio).", "sub table-note"));
  const scroll = node("div", null, "table-wrap");
  const t = node("table"); t.append(node("caption", "Proxy walk-forward windows", "sr"));
  const head = node("tr"); for (const c of ["Test window", "Proxy", "Beta", "Fit R²", "Squared moves removed", "Unhedged", "Hedged", ""]) head.append(node("th", c));
  { const th = node("thead"); th.append(head); t.append(th); }
  const body = node("tbody");
  for (const w of h.walk) {
    const tr = node("tr", null, w.sqRemoved < RULES.minSqRemoved ? "poor" : "");
    tr.append(cell(day(w.fitEnd) + " to " + day(w.end)), cell(w.ref), cell(w.beta.toFixed(2)), cell(w.r2.toFixed(2)), cell(pct(w.sqRemoved)), cell(signed(w.unhedged)), cell(signed(w.hedged)),
      cell((w.window === 0 ? "Latest window. " : "") + (w.sqRemoved < 0 ? "Proxy added risk" : w.sqRemoved < RULES.minSqRemoved ? "Proxy did poorly" : "")));
    body.append(tr);
  }
  t.append(body); scroll.append(t); box.append(scroll);
  return box;
}

function attribution(before, label, after) {
  const p = node("p", before, "attr"), a = node("a", label);
  a.href = "https://www.coingecko.com"; a.target = "_blank"; a.rel = "noreferrer";
  p.append(a, document.createTextNode(after));
  return p;
}

// Proposed change: one order per Phoenix market, netted across holdings and existing Phoenix positions.
const position = (q, sym) => q == null ? "Not read" : q === 0 ? "None" : (q < 0 ? "Short " : "Long ") + qty(Math.abs(q)) + " " + sym;
const labelCells = (cells, table) => {
  const labels = [...table.tHead.rows[0].cells].slice(1).map(c => c.textContent);
  cells.forEach((td, i) => { td.dataset.label = labels[i]; });
};
function listNames(list, max = 6) {
  const items = [...list].sort((a, b) => b.usd - a.usd);
  const shown = items.slice(0, max).map(u => u.symbol + " " + money(u.usd) + " (" + u.why + ")");
  const rest = items.slice(max);
  return shown.join(", ") + (rest.length ? ", and " + rest.length + " more worth " + money(rest.reduce((a, u) => a + u.usd, 0)) : "");
}
function drawProposal(p, c) {
  const ph = report.phoenix;
  const status = !p.known
    ? (p.error || "Phoenix positions were not read.") + " Existing positions are unknown, so the additional trade size is unknown and no order is priced. Only the gross target short per market is shown. Check your Phoenix account before you act."
    : ph.status === "example" ? "Illustrative example: there is no wallet, so no Phoenix account was read. Current positions are zero."
    : ph.status === "uninitialized" ? "This wallet has no Phoenix trader account. Current positions are zero."
    : "Existing Phoenix positions read from the public trader state (trader account 0, cross and isolated subaccounts). Resting orders are listed but not netted.";
  $("phoenixStatus").textContent = status;
  $("phoenixStatus").className = p.known ? "" : "block";
  // Unknown positions change what every number means, so that case shows above the numbers.
  $("phoenixAlert").hidden = p.known;
  if (!p.known) $("phoenixAlert").replaceChildren(icon("alert"), node("span", status));
  $("proposalScope").textContent = Math.round(c * 100) + "% coverage";

  // The answer in full sentences: orders, total cost, risk left, and what no order covers.
  const t = p.totals, bluf = [];
  const li = (text, cls) => bluf.push(node("li", text, cls));
  if (!t.orders) li(p.known ? "No order proposed at this coverage and cost limit." : "No order is priced: the Phoenix position was not read.", "lead");
  else if (t.fillable) li(t.orders + (t.orders === 1 ? " order" : " orders") + ". Total cost over " + TEST + " days: " + costText(t.total) + ". All fill on today's book.", "lead");
  else li(t.orders + " orders. No total: today's book cannot fill the " + t.unfillable.join(" and ") + " order" + (t.unfillable.length > 1 ? "s" : "") + "." +
    (t.fillableTotal || t.orders > t.unfillable.length ? " The orders that fill cost " + costText(t.fillableTotal) + "." : ""), "lead");
  if (t.orders) li("Trading " + money(t.trade) + " (open " + money(t.open) + " now, close " + money(t.close) + " later, estimated on today's book). Funding " + paid(t.funding) + " at today's rate.");
  if (t.riskLeft != null && t.riskBefore > 0) li("Risk remaining in the hedged holdings: " + money(t.riskLeft) + " of " + money(t.riskBefore) + " (one-sigma, " + TEST + " days).");
  const small = p.rows.filter(r => r.tooSmall);
  if (small.length) li("Too small to trade (under " + money(RULES.minOrderUsd) + "), not proposed: " + small.map(r => { const names = r.legs.map(l => l.symbol).filter(n => n !== r.symbol); return r.symbol + (names.length ? " (" + names.join(", ") + ")" : ""); }).join("; ") + ".");
  // Same definition as the held-out Left unhedged figure: holding value the resulting shorts do not cover.
  if (p.uncovered > 0.005) {
    const parts = [p.shortfall.length && "uncovered share of hedged holdings " + money(p.uncoveredHedged), p.unhedged.length && "holdings with no order " + money(p.uncoveredNoOrder)].filter(Boolean);
    li("Left unhedged today: " + money(p.uncovered) + (parts.length > 1 ? " = " + parts.join(" + ") : "") + "." +
      (p.shortfall.length ? " Uncovered share: " + listNames(p.shortfall.map(u => ({...u, why: pct(u.share) + " uncovered"}))) + "." : "") +
      (p.unhedged.length ? " No order: " + listNames(p.unhedged.map(u => { const s = exitShort(report.holdings[u.index]?.exit); return s ? {...u, why: u.why + "; " + s} : u; })) + "." : ""), "warn");
  } else li("Left unhedged today: none. The orders above cover every holding in full.");
  $("bluf").replaceChildren(...bluf);

  // The same answer as four numbers.
  const stat = (ic, label, value, sub, cls, extra) => {
    const d = node("div", null, "stat" + (cls ? " " + cls : "")), l = node("span", null, "stat-label");
    l.append(icon(ic), document.createTextNode(label)); d.append(l, node("strong", value));
    if (extra) d.append(extra);
    d.append(node("span", sub, "sub"));
    return d;
  };
  const removed = t.riskLeft != null && t.riskBefore > 0 ? 1 - t.riskLeft / t.riskBefore : null;
  const gaps = [p.shortfall.length && p.shortfall.length + " partly covered", p.unhedged.length && p.unhedged.length + " with no order"].filter(Boolean);
  $("stats").replaceChildren(
    stat("list", t.orders === 1 ? "Order" : "Orders", String(t.orders),
      !p.known ? "Phoenix position not read" : !t.orders ? "none at these settings" : t.fillable ? "all fill on today's book" : "today's book cannot fill " + t.unfillable.join(", "),
      !p.known || (t.orders && !t.fillable) ? "warn" : ""),
    !t.orders ? stat("coin", "Cost, " + TEST + " days", money(0), "no order")
      : t.fillable ? stat("coin", (t.total < 0 ? "Earned, " : "Cost, ") + TEST + " days", money(Math.abs(t.total)), "trading " + money(t.trade) + ", funding " + paid(t.funding), t.total < 0 ? "good" : "")
      : stat("coin", "Cost, " + TEST + " days", "No total", t.fillableTotal || t.orders > t.unfillable.length ? "orders that fill: " + costText(t.fillableTotal) : "no order fills", "warn"),
    stat("pulse", "Risk left", removed == null ? "Unknown" : money(t.riskLeft), removed == null ? "one-sigma, " + TEST + " days" : "of " + money(t.riskBefore) + ", one-sigma, " + TEST + " days", "", removed == null ? null : meter(removed, "split", "total")),
    p.uncovered > 0.005 ? stat("alert", "Left unhedged", money(p.uncovered), gaps.join(", ") || "not covered by an order", "warn") : stat("check", "Left unhedged", "None", "every holding covered", "good"));

  // One row per Phoenix market. The detail behind each row keeps every figure of the earlier table.
  const open = new Set([...document.querySelectorAll("#orderNotes details[open]")].map(d => d.dataset.sym));
  // A too-small market is listed in the breakdown instead, unless the wallet already holds a position there.
  const shown = p.rows.filter(r => !r.tooSmall || r.current);
  const rows = shown.map(r => {
    const o = r.order, item = node("li", null, "order"), det = node("details"), row = node("summary", null, "order-row");
    det.dataset.sym = r.symbol; det.open = open.has(r.symbol);
    const sym = node("span", null, "sym"); sym.append(node("b", r.symbol));
    const change = node("span", r.unrelated ? "None. Not part of this hedge" : r.change == null ? "Unknown. Gross target: short " + qty(r.target) + " " + r.symbol
      : r.change === 0 ? "No change" : (r.change < 0 ? "Sell " : "Buy ") + qty(Math.abs(r.change)) + " " + r.symbol, "change");
    const bad = o && (o.noBook || !o.fillable || o.total == null);
    const cost = node("span", r.change == null ? "Not priced" : !o ? "None" : o.noBook ? "No book" : !o.fillable ? "Not fillable" : o.total == null ? "Close not fillable" : costText(o.total),
      "cost" + (bad ? " warn" : o && o.total < 0 ? " good" : ""));
    cost.dataset.label = "Cost, " + TEST + " days";
    const risk = node("span", null, "risk"), figure = node("span"), mark = r.basisUnmeasured ? " *" : "";
    risk.dataset.label = "Risk left";
    if (r.unrelated) figure.textContent = "Not part of this hedge";
    else if (r.riskLeft == null) figure.append(document.createTextNode("Unknown "), node("span", "at the gross target " + money(r.targetRiskLeft) + " of " + money(r.riskBefore) + mark, "of"));
    else figure.append(document.createTextNode(money(r.riskLeft) + mark + " "), node("span", "of " + money(r.riskBefore), "of"));
    risk.append(figure);
    if (!r.unrelated && r.riskLeft != null && r.riskBefore > 0) risk.append(meter(1 - r.riskLeft / r.riskBefore, "split", "o" + r.symbol));
    const link = outside(phoenixMarketLink(r.symbol), "Phoenix"); link.className = "act"; link.append(icon("ext"));
    link.setAttribute("aria-label", "Open the " + r.symbol + " market on Phoenix"); link.title = "Open the " + r.symbol + " market on Phoenix. Offset places no order.";
    row.append(sym, change, cost, risk, link, icon("chevron"));

    const more = node("div", null, "order-more"), dl = node("dl", null, "facts-grid");
    const fact = (label, main, of) => { const d = node("div"), dd = node("dd", main); if (of) dd.append(node("span", of, "of")); d.append(node("dt", label), dd); dl.append(d); };
    fact("Current position", position(r.current, r.symbol));
    fact("Resulting position", r.result == null ? "Not read" : position(r.result, r.symbol));
    if (r.unrelated) fact("Exposure matched", "Not part of this hedge");
    else if (r.matched == null) fact("Exposure matched", "Unknown", "position not read; gross target " + money(r.targetMatched) + " of " + money(r.exposure));
    else fact("Exposure matched", money(r.matched), "of " + money(r.exposure) + " beta-matched");
    fact("Risk remaining, " + TEST + "-day one-sigma", figure.textContent);
    const parts = [];
    if (r.legs.length) parts.push("Sum of " + r.legs.map(l => l.symbol + " (" + (l.kind === "direct" ? "direct" : "proxy, beta " + l.beta.toFixed(2)) + ")").join(", ") + ": " + cut(r.want, r.lot) + " " + r.symbol + ", rounded down to whole lots of " + r.lot + " gives a target short of " + qty(r.target) +
      (r.cover > 0 && r.target < r.want * 0.995 ? ", which covers " + pct(r.cover) + " of the " + (r.legs.length === 1 ? "holding" : "holdings") + " after lot rounding" : "") + ".");
    if (r.note) parts.push(r.note);
    // A stock perp and its token trade on different venues and hours: the measured gap counts as risk remaining.
    const gap = r.legs.filter(l => l.basis != null);
    if (gap.length) parts.push("Stock perp: on the held-out days the hedged position still moved " + gap.map(l => (l.basis * 100).toFixed(1) + "%").join(", ") + " as much per day as the unhedged holding. This tracking gap counts as risk remaining.");
    if (o && o.fillable) parts.push("Open: " + (o.side === "sell" ? "sell " : "buy ") + qty(o.qty) + " at " + o.bps.toFixed(1) + " bps impact plus " + (o.fee * 100).toFixed(3) + "% taker fee: " + money(o.trade) + "." +
      (o.closeFillable ? " Close later (estimate on today's book): " + money(o.close) + "." : " Today's book cannot fill closing it later, so there is no total.") +
      " Funding over " + TEST + " days at today's rate: " + paid(o.funding ?? 0) + ".");
    else if (o && !o.noBook) parts.push("Today's book cannot fill " + qty(o.qty) + " " + r.symbol + ". The largest size it fills is " + qty(o.maxQty) + (o.maxTrade != null ? ", for " + money(o.maxTrade) + " in fee and impact to open." : "."));
    if (r.open && (r.open.sell || r.open.buy)) parts.push("Resting orders not netted: sell " + qty(r.open.sell) + ", buy " + qty(r.open.buy) + ". They can change the position.");
    more.append(dl, node("p", parts.join(" ") + " Offset places no order."));
    det.append(row, more); item.append(det);
    return item;
  });
  if (!rows.length) rows.push(node("li", small.length ? "Every order is too small to trade. See the full breakdown below." : "No hedge is proposed at this coverage and cost limit.", "order empty"));
  $("orderNotes").replaceChildren(...rows);
  $("basisNote").hidden = !shown.some(r => r.basisUnmeasured && !r.unrelated);
  $("proposalText").textContent = "Each order is priced once against today's Phoenix book, so holdings that share a market share its depth. " +
    "Cost is the taker fee plus price impact to open the order now and to close it later (both on today's book), plus " + TEST + "-day funding at today's rate. Each holding row below prices its own hedge alone and shows its share of this cost. " +
    "Exposure matched is the dollar size of the resulting short at the book mid, against the beta-matched holding value. Matching that value does not remove all risk. " +
    "Risk remaining is the one-sigma " + TEST + "-day price risk left after the resulting short, summed per holding (an upper bound). A proxy keeps residual risk from its fit R², so it stays above zero at full coverage. " +
    "Left unhedged today is the holding value at today's prices that the resulting shorts do not cover: the uncovered share of each hedged holding (100% minus coverage, plus any shortfall from lot rounding) and holdings with no order. " +
    "The held-out table below uses the same definition. Cash is excluded. No order is placed.";
}

function compare(h, c, rules) {
  const today = decide(h, c, rules, "today");
  const t = node("table"), head = node("tr");
  for (const x of ["", "No hedge", "Direct", "Proxy"]) head.append(node("th", x));
  t.append(node("caption", "Routes compared for " + h.symbol, "sr"));
  const note = node("p", "Held-out rows use " + day(report.test.start) + " to " + day(report.test.end) + ". Today rows use the latest 60 days. " +
    "Fill and trading cost use today's Phoenix order book in every row, because historical books are not available. A size the book cannot fill shows no result. " +
    "These rows price this holding's hedge alone. The wallet table and Hedge today combine every leg on the same market into one order.", "sub table-note");
  { const th = node("thead"); th.append(head); t.append(th); }
  const body = node("tbody");
  const legs = {direct: h.direct, proxy: h.proxy};
  const none = heldOut(h, "none", c);
  const H = {direct: heldOut(h, "direct", c), proxy: heldOut(h, "proxy", c)};
  const NO_FILL = "Not fillable";
  const held = (k, fn) => H[k].fillable ? fn(H[k]) : NO_FILL;
  const now = (k, fn) => !today.options[k] ? "n/a" : today.options[k].cost.fillable ? fn(today.options[k]) : NO_FILL;
  const na = kind => kind === "direct" ? (h.kind === "proxy" ? "No verified market" : "n/a") : h.proxyRejected ? "None, see note" : "n/a";
  const line = (label, fnNone, fn) => {
    const tr = node("tr"); tr.append(node("th", label));
    tr.append(cell(fnNone));
    for (const kind of ["direct", "proxy"]) tr.append(cell(legs[kind] ? fn(kind) : na(kind)));
    body.append(tr);
  };
  line("Hedge today", "None", k => {
    const l = legs[k].today; const extra = k === "proxy" ? " (beta " + l.beta.toFixed(2) + ", R² " + l.r2.toFixed(2) + ")" : l.unverified ? " (not verified)" : "";
    const cut = rounded(c * lotCoverage(l), lotCoverage(l));
    return "Short " + qty(l.qty * c) + " " + l.instrument + extra + (cut ? ", " + cut : "");
  });
  line("Largest size today's book fills", "n/a", k => {
    // Coverage of the holding: the fillable share of the leg times the share lot rounding keeps.
    const most = fillableCoverage(legs[k].today, 1) * lotCoverage(legs[k].today);
    return most > 0 ? pct(most) + " coverage" : "None";
  });
  line("Held-out 14-day change", signed(none.end), k => held(k, r => signed(r.end)));
  line("Held-out typical daily swing", money(none.swing), k => held(k, r => money(r.swing)));
  line("Held-out trading cost", money(0), k => held(k, r => money(r.trade)));
  line("Held-out funding (Phoenix actual)", money(0), k => held(k, r => paid(r.funding)));
  line("Funding rate now, per year", "n/a", k => legs[k].today.annual == null ? "Unavailable" : (legs[k].today.annual * 100).toFixed(1) + "% " + (legs[k].today.annual >= 0 ? "paid to shorts" : "paid by shorts"));
  line("One-sigma 14-day risk left today", money(today.options.direct?.risk ?? today.options.proxy?.risk ?? h.stats.today.usd * h.stats.today.sigma * Math.sqrt(TEST)), k => now(k, o => money(o.left)));
  line("Expected 14-day cost today", money(0), k => now(k, o => money(o.cost.total)));
  line("Data for hedge leg", "CoinGecko", k => legs[k].replay.source);
  t.append(body);
  const scroll = node("div", null, "table-wrap"); scroll.append(t);
  const wrap = node("div"); wrap.append(note, scroll);
  if (h.proxyRejected) wrap.append(node("p", "Proxy: " + h.proxyRejected.replace(/^No proxy hedge: /, ""), "sub table-note"));
  if (h.exit) wrap.append(node("p", exitText(h.exit).replace(/^Sell all now: (\w)/, (_, a) => "Sell instead of hedging: " + a) + " A sale ends the position. A hedge keeps it.", "sub table-note"));
  return wrap;
}

function render() {
  if (!report) return;
  const {c, rules, valid} = settings();
  $("fraction").textContent = Math.round(c * 100) + "%";
  $("settingsError").hidden = valid;
  if (!valid) { $("settingsError").textContent = "Enter a cost limit from 1 to 100."; return; }
  const p = proposal(report.holdings, c, rules, report.books || {}, report.phoenix);
  // Where each holding's hedge sits in the combined order.
  const inOrder = new Map();
  for (const r of p.rows) for (const l of r.legs) inOrder.set(l.index, {r, l});
  const now = new Map(), counts = {};
  for (const el of document.querySelectorAll("[data-verdict]")) {
    const i = Number(el.dataset.verdict), h = report.holdings[i];
    const d = decide(h, c, rules, "today"), route = routeOf(h, d, rules);
    const leg = route.route !== "none" ? h[route.route].today : null;
    const share = leg ? rounded(c * lotCoverage(leg), lotCoverage(leg)) : "";
    const hit = inOrder.get(i);
    let text = "Today: " + d.text + (share ? " The short " + share + "." : "");
    // A holding that gets no hedge still gets a number: what selling it returns now.
    const sell = route.route === "none" ? exitShort(h.exit) : "";
    if (sell) text += " " + sell[0].toUpperCase() + sell.slice(1) + ".";
    let lead = d.choice === null && c > 0 ? "No hedge route." : route.route === "none" ? "Not attractive." : route.partial ? "Partial hedge: removes " + pct(route.share) + " of its risk." : "Worth considering.";
    let cls = route.route === "none" ? "stop" : route.partial ? "partial" : "go";
    if (hit) {
      const {r, l} = hit, others = r.legs.length - 1;
      if (r.tooSmall) { lead = "Too small to trade."; cls = "small"; text += " The " + r.symbol + " order would be worth under " + money(rules.minOrderUsd) + ", so it is not proposed."; }
      else {
        text += " This prices the hedge alone: open, close and " + TEST + "-day funding.";
        if (r.order?.total != null) text += " In the " + r.symbol + " order under Hedge today" + (others ? ", which " + (others === 1 ? "shares one book with 1 other holding" : "shares one book with " + others + " other holdings") + " and rounds to whole lots, its share is about " : ", rounded to whole lots, the cost is ") + costText(l.cost) + ".";
        else if (r.order) text += " The combined " + r.symbol + " order cannot be filled on today's book.";
        else if (r.change == null) text += " The " + r.symbol + " order size is unknown because the Phoenix position was not read.";
        else if (r.smallChange) text += " An existing " + r.symbol + " short covers " + pct(Math.min(1, -r.current / r.target)) + " of the target. The remaining change would be worth under " + money(rules.minOrderUsd) + ", so no order is proposed.";
        else if (r.change === 0 && r.target > 0) text += " An existing " + r.symbol + " short already covers it, so no order is proposed.";
        else if (r.target === 0) text += " The combined " + r.symbol + " size is below one Phoenix lot, so no order is proposed.";
      }
    }
    const words = node("span"); words.append(node("b", lead + " "), document.createTextNode(text));
    el.replaceChildren(icon(cls === "go" ? "check" : cls === "partial" ? "alert" : cls === "small" ? "minus" : "xcircle"), words);
    el.className = "verdict " + cls;
    const box = document.querySelector('[data-hedge="' + i + '"]');
    if (box) {
      // A too-small order is not proposed, so the cell says no hedge, like the verdict.
      const tiny = hit?.r.tooSmall, on = route.route !== "none" && !tiny, o = on ? d.options[route.route] : null;
      const r = node("span", null, "route r-" + (on ? route.route : "none") + (on && route.partial ? " partial" : "") + (route.differs ? " differs" : ""));
      r.append(icon(!on ? "xcircle" : route.partial ? "alert" : route.route === "direct" ? "check" : "route"),
        document.createTextNode(route.route === "none" ? "No hedge" : tiny ? "No hedge: too small to trade" : route.label.replace("Hedged", "Hedge") + (route.partial ? ", partial" : "")));
      box.replaceChildren(r, node("span", o ? "Removes " + pct(route.share) + " of its risk, " + (o.cost.total >= 0 ? "costs " + money(o.cost.total) : "earns " + money(-o.cost.total))
        : tiny ? "Order under " + money(rules.minOrderUsd) : lead.replace(/\.$/, ""), "sub"));
      if (o) box.append(meter(route.share, (route.partial ? "partial " : "") + "r-" + route.route, "h" + i));
    }
    // A too-small order is not placed, so the holding counts as not hedged.
    const placed = hit?.r.tooSmall ? "none" : route.route;
    now.set(i, placed === "none" ? (hit?.r.tooSmall ? "no hedge (too small)" : "no hedge") : placed === "direct" ? "direct" : "via " + leg.instrument + " proxy");
    const k = klass(h); counts[k] ??= {direct: 0, proxy: 0, none: 0};
    counts[k][placed]++;
  }
  // Route counts per class card, so a direct market hedged by proxy does not read as hedged directly.
  for (const el of document.querySelectorAll("[data-routes]")) {
    const n = counts[el.dataset.routes] || {direct: 0, proxy: 0, none: 0};
    const parts = [n.direct && n.direct + " hedged directly", n.proxy && n.proxy + " via a proxy", n.none && n.none + " not hedged"].filter(Boolean);
    el.textContent = parts.length ? "At " + Math.round(c * 100) + "% coverage: " + parts.join(", ") : "";
  }
  // After a settings change, name every holding whose route changed.
  if (routes && changed) {
    const diff = [...now].filter(([i, v]) => routes.has(i) && routes.get(i) !== v).map(([i, v]) => holdingName(report.holdings[i]) + " now " + v + " (was " + routes.get(i) + ")");
    $("routeChanges").hidden = !diff.length;
    $("routeChanges").textContent = diff.length ? "Route changed: " + diff.join("; ") + "." : "";
  }
  routes = now; changed = false;
  for (const el of document.querySelectorAll("[data-compare]")) {
    const h = report.holdings[Number(el.dataset.compare)];
    el.replaceChildren(compare(h, c, rules));
  }
  if (!$("proposal").hidden) drawProposal(p, c);
  if ($("desk").hidden) { animate = false; return markScroll(); }
  const fitEnd = day(report.fit.end);
  $("fitDates").textContent = shortDay(report.fit.start) + " to " + shortDay(report.fit.end);
  $("testDates").textContent = shortDay(report.test.start) + " to " + shortDay(report.test.end);
  $("windowText").textContent = "Hedge sizes are fixed on " + fitEnd + " from the fit window. The chart shows only the held-out days, which no fit used. " +
    "Each choice here uses only data known on " + fitEnd + ", so it can differ from today's proposed change above.";
  const plans = strategies(report.holdings, c, rules, report.books || {});
  const ev = report.event;
  $("eventHead").textContent = ev ? "SOL " + (ev.change * 100).toFixed(1) + "% day" : "Event day";
  $("leftHead").textContent = "Left unhedged, at " + fitEnd + " prices";
  const table = $("strategies"), body = table.tBodies[0]; body.replaceChildren();
  for (const s of plans) {
    const tr = node("tr"); tr.append(node("th", s.label));
    const cells = [cell(signed(s.end)), cell(money(s.rms)), cell(money(s.worst)), cell(ev ? signed(s.daily[ev.index - 1]) : "n/a"),
      cell(money(s.trade)), cell(paid(s.funding)), cell(money(s.open + s.unassessed))];
    labelCells(cells, table);
    tr.append(...cells);
    body.append(tr);
  }
  $("eventText").textContent = (ev ? "Largest SOL move in the test window: " + day(ev.from) + " to " + day(ev.to) + " UTC closes, " + (ev.change * 100).toFixed(1) + "% (CoinGecko daily prices). " : "") +
    "Left unhedged here is the holding value at " + fitEnd + " prices not covered by a placed hedge: the uncovered share of each hedged holding (100% minus coverage, plus any shortfall from lot rounding), holdings with no hedge or a hedge the book cannot fill, and holdings that cannot be assessed. " +
    "It is a test of the rule on past days. Left unhedged today under Hedge today uses the same definition with today's prices, hedge sizes and choices, so the two differ only where those differ, for example a holding the rule hedges today but not with fit-window data. For what to trade now, use Left unhedged today. " +
    "A proxy hedge covers its beta-matched value but removes only part of the risk. Typical daily swing is the root mean square of daily dollar changes. " +
    "Legs on the same Phoenix market are summed into one order, rounded down to whole lots and priced once. " +
    "Fill and trading cost use today's Phoenix order book, not the book on those dates, because historical books are not available.";
  last = [plans, ev];
  if (animate) {
    // The held-out lines draw in once for a new report. Later changes redraw at once.
    animate = false;
    const t0 = performance.now();
    const step = now => {
      const t = Math.min(1, (now - t0) / 800);
      if (last[0] !== plans) return;
      draw(plans, ev, 1 - Math.pow(1 - t, 3));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  } else draw(plans, ev);
  markScroll();
}

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function draw(plans, ev, shown = 1) {
  const cv = $("plot");
  if (!cv.clientWidth || !plans) return;
  const w = cv.clientWidth, h = cv.clientHeight, r = window.devicePixelRatio || 1;
  cv.width = w * r; cv.height = h * r;
  const ctx = cv.getContext("2d"); ctx.scale(r, r);
  const vals = plans.flatMap(p => p.path), min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  const left = 8, right = w - 84, top = 26, bottom = h - 22, n = plans[0].path.length;
  const x = i => left + i / (n - 1) * (right - left), y = v => bottom - (v - min) / (max - min || 1) * (bottom - top);
  ctx.font = "11px ui-monospace, monospace"; ctx.fillStyle = css("--soft"); ctx.strokeStyle = css("--line"); ctx.lineWidth = 1;
  const ticks = [];
  for (const v of [0, max, min]) if (!ticks.some(t => Math.abs(y(t) - y(v)) < 14)) ticks.push(v);
  for (const v of ticks) {
    ctx.beginPath(); ctx.moveTo(left, y(v)); ctx.lineTo(right, y(v)); ctx.stroke();
    ctx.fillText(signed(v), right + 6, y(v) + 4);
  }
  ctx.fillText(day(report.test.start), left, h - 6);
  const endLabel = day(report.test.end); ctx.fillText(endLabel, right - ctx.measureText(endLabel).width, h - 6);
  if (ev) {
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = css("--warn");
    ctx.beginPath(); ctx.moveTo(x(ev.index), top); ctx.lineTo(x(ev.index), bottom); ctx.stroke(); ctx.restore();
    ctx.fillStyle = css("--warn"); const t = "SOL " + (ev.change * 100).toFixed(1) + "%"; ctx.fillText(t, Math.max(left, Math.min(right - ctx.measureText(t).width, x(ev.index) - ctx.measureText(t).width / 2)), 14);
  }
  const styles = {none: [css("--soft"), [], 1.6], direct: [css("--text"), [6, 4], 1.6], proxy: [css("--info"), [2, 3], 2], rule: [css("--mint"), [], 2.8]};
  // The strategy lines are clipped to the share drawn so far.
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, left + (right - left) * shown + 2, h); ctx.clip();
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  for (const p of plans) {
    const [color, dash, width] = styles[p.id];
    ctx.save(); ctx.strokeStyle = color; ctx.setLineDash(dash); ctx.lineWidth = width; ctx.beginPath();
    p.path.forEach((v, i) => i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))); ctx.stroke(); ctx.restore();
  }
  ctx.restore();
  $("key").replaceChildren(...LINES.map(([id, label]) => {
    const s = node("span", label, "line l-" + id), p = plans.find(q => q.id === id);
    if (p) s.append(node("b", signed(p.end)));
    return s;
  }));
  cv.setAttribute("aria-label", "Held-out test " + day(report.test.start) + " to " + day(report.test.end) + ". " + plans.map(p => p.label + " " + signed(p.end)).join("; "));
}

function setTheme(light) {
  document.documentElement.dataset.theme = light ? "light" : "dark";
  $("theme").replaceChildren(icon(light ? "moon" : "sun"));
  $("theme").setAttribute("aria-label", light ? "Use dark theme" : "Use light theme");
  $("theme").title = light ? "Use dark theme" : "Use light theme";
  try { localStorage.setItem("offset-theme", light ? "light" : "dark"); } catch {}
  render();
}
let stored = null; try { stored = localStorage.getItem("offset-theme"); } catch {}
setTheme(stored ? stored === "light" : matchMedia("(prefers-color-scheme: light)").matches);
$("theme").addEventListener("click", () => setTheme(document.documentElement.dataset.theme !== "light"));

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
$("scan").addEventListener("submit", e => {
  e.preventDefault();
  const v = $("wallet").value.trim();
  if (!B58.test(v)) { $("formError").textContent = "Enter a valid Solana wallet address."; $("formError").hidden = false; return; }
  $("formError").hidden = true; load(v);
});
$("example").addEventListener("click", () => { $("wallet").value = ""; $("formError").hidden = true; load(""); });
// A real public wallet for a first look: the sample wallet of the CoinGecko Builder Kit (tokenized stocks, SOL, imitation tokens).
// The server serves this wallet outside its request budget (SAMPLE_WALLET in server.js).
const SAMPLE_WALLET = "4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs";
$("sample").addEventListener("click", () => { $("wallet").value = SAMPLE_WALLET; $("formError").hidden = true; load(SAMPLE_WALLET); });

// Wallet connection, read only (see wallet.js): the page learns the public address and signs nothing.
const IDLE = $("connected").textContent;
let wallets = [], connected = null;
const formError = text => { $("formError").textContent = text; $("formError").hidden = false; };
listen(window, list => { wallets = list; if (list.length) $("solflareLink").hidden = true; });
async function useWallet(w) {
  $("walletList").hidden = true; $("formError").hidden = true;
  try {
    const address = await connectWallet(w);
    if (!B58.test(address)) throw Error("the wallet returned no Solana address");
    connected = w; $("wallet").value = address; $("connectLabel").textContent = "Disconnect";
    $("connected").textContent = "Connected with " + w.name + ": " + shortAddress(address) + ". Read only. Nothing is signed.";
    load(address);
  } catch (e) { formError("The wallet did not connect" + (e?.message ? ": " + e.message : ".")); }
}
$("connect").addEventListener("click", () => {
  if (connected) { disconnectWallet(connected); connected = null; $("connectLabel").textContent = "Connect wallet"; $("connected").textContent = IDLE; return; }
  if (!wallets.length) return formError("No Solana wallet found in this browser. Install Solflare or Phantom, or paste a public address.");
  if (wallets.length === 1) return useWallet(wallets[0]);
  $("walletList").replaceChildren(...wallets.map(w => {
    const b = node("button", null, "chip"); b.type = "button";
    if (typeof w.icon === "string" && w.icon.startsWith("data:image/")) { const i = new Image(18, 18); i.alt = ""; i.src = w.icon; b.append(i); }
    b.append(document.createTextNode(w.name)); b.addEventListener("click", () => useWallet(w));
    return b;
  }));
  $("walletList").hidden = false;
});
// A phone browser has no wallet extension. Solflare can open this page in its own browser.
if (isPhone(navigator.userAgent, navigator.maxTouchPoints) && !wallets.length) {
  const a = $("solflareLink"); a.target = "_blank"; a.rel = "noreferrer"; a.hidden = false;
  const set = () => { try { a.href = solflareBrowseLink(location.href); } catch {} };
  set(); a.addEventListener("click", set);
}
for (const id of ["coverage", "limit"]) $(id).addEventListener("input", () => { changed = true; render(); if (report && settings().valid) saveUrl(); });
new ResizeObserver(() => draw(...last)).observe($("plot"));
addEventListener("resize", () => { draw(...last); markScroll(); });
// Mark tables wider than their box, so the scroll cue in style.css shows only where columns are hidden.
function markScroll() { for (const w of document.querySelectorAll(".table-wrap")) w.classList.toggle("scrolls", w.scrollWidth > w.clientWidth + 1); }
document.addEventListener("toggle", markScroll, true);
const initial = new URLSearchParams(location.search).get("wallet") || "";
const saved = readSettings(location.search);
if (saved.coverage != null) $("coverage").value = String(saved.coverage);
if (saved.limit != null) $("limit").value = String(saved.limit);
$("wallet").value = initial;
load(initial, false);
