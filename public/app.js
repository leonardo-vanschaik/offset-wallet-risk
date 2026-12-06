import {decide, fillableCoverage, heldOut, lotCoverage, proposal, RULES, strategies, TEST} from "/risk.js";
const $ = id => document.getElementById(id);
const money = n => {
  if (!Number.isFinite(n)) return "n/a";
  const a = Math.abs(n);
  return new Intl.NumberFormat("en-US", {style: "currency", currency: "USD", maximumFractionDigits: a >= 1000 ? 0 : 2, minimumFractionDigits: a >= 1000 ? 0 : 2}).format(n);
};
const signed = n => (n > 0 ? "+" : "") + money(n);
const qty = n => new Intl.NumberFormat("en-US", {maximumSignificantDigits: 6}).format(n);
const paid = n => n >= 0 ? money(n) + " paid" : money(-n) + " received";
const pct = n => Number.isFinite(n) ? Math.round(n * 100) + "%" : "n/a";
// Lot rounding note, shown only when rounding down visibly shrinks the short.
const rounded = (share, full) => full < 0.995 ? "covers " + pct(share) + " of the holding after lot rounding" : "";
const day = t => new Date(t).toISOString().slice(0, 10);
const node = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
const CLASSES = {
  direct: {tag: "Direct", label: "Verified direct market"},
  stock: {tag: "Check", label: "Stock perp, needs verification"},
  proxy: {tag: "Proxy", label: "Proxy only (SOL or BTC)"},
  none: {tag: "No data", label: "Cannot be assessed"},
  cash: {tag: "Cash", label: "Verified stablecoin"},
  skip: {tag: "Skipped", label: "Not analyzed"}
};
const LINES = [["none", "No hedge"], ["direct", "Direct only"], ["proxy", "Proxy only"], ["rule", "Rule-based choice"]];
let report = null, request = 0, last = [null, null];

function settings() {
  const c = Number($("coverage").value) / 100, lim = Number($("limit").value);
  const valid = $("limit").value !== "" && $("limit").checkValidity();
  return {c, rules: {...RULES, maxCostShare: (valid ? lim : 25) / 100}, valid};
}
const klass = h => h.reason?.startsWith("Not analyzed") ? "skip" : h.kind;
const value = h => Number.isFinite(h.usd) ? h.usd : -1;
const isDust = h => !h.path && h.kind !== "cash" && !(value(h) >= 1);

async function load(wallet, push = true) {
  const index = ++request;
  $("status").textContent = "Reading holdings, Phoenix markets, funding and dated prices...";
  try {
    const res = await fetch("/api/report" + (wallet ? "?wallet=" + encodeURIComponent(wallet) : ""));
    const data = await res.json();
    if (index !== request) return;
    if (!res.ok) throw Error(data.error || "Report unavailable.");
    report = data;
    if (push) history.replaceState(null, "", wallet ? "?wallet=" + encodeURIComponent(wallet) : location.pathname);
    const source = data.source === "wallet" ? "Public wallet, read-only balances" : data.source === "snapshot" ? "Saved example from " + day(data.end) : "Example portfolio";
    $("status").textContent = source + ". Data read " + new Date(data.readAt).toLocaleString() + ".";
    $("banner").hidden = data.source === "wallet";
    $("banner").textContent = "Illustrative holdings: the quantities are made up to show each case. Prices, Phoenix markets, order books and funding are real" + (data.source === "snapshot" ? " as saved on " + day(data.end) + (data.note ? " (" + data.note + ")" : "") : "") + ".";
    for (const id of ["summary", "assets"]) $(id).hidden = false;
    $("desk").hidden = !data.holdings.some(h => h.path);
    $("proposal").hidden = $("desk").hidden && !Object.keys(data.phoenix?.positions || {}).length;
    drawSummary(); drawRows(); render();
  } catch (e) {
    if (index === request) $("status").textContent = e.message + (report ? " The previous result is still shown." : "");
  }
}

function drawSummary() {
  const groups = {};
  for (const h of report.holdings) {
    const k = klass(h); groups[k] ??= {n: 0, usd: 0, unpriced: 0};
    groups[k].n++; if (Number.isFinite(h.usd)) groups[k].usd += h.usd; else groups[k].unpriced++;
  }
  $("classes").replaceChildren(...Object.keys(CLASSES).filter(k => groups[k]).map(k => {
    const box = node("div", null, "class-box k-" + k);
    box.append(node("span", CLASSES[k].tag, "badge k-" + k), node("strong", money(groups[k].usd)), node("span", groups[k].n + " " + (groups[k].n === 1 ? "holding" : "holdings") + " · " + CLASSES[k].label + (groups[k].unpriced ? " · " + groups[k].unpriced + " without a reliable value" : ""), "sub"));
    return box;
  }));
  const missing = (report.count || 0) - (report.returned ?? report.holdings.length);
  $("scope").textContent = report.count + " reported · " + report.holdings.length + " listed · " + report.analyzed + " classified" + (missing > 0 ? " · " + missing + " not returned by the API" : "");
  $("count").textContent = report.holdings.length + " holdings";
}

function cell(text, cls) { return node("td", text, cls); }
function drawRows() {
  const rows = [...report.holdings].sort((a, b) => value(b) - value(a));
  const main = rows.filter(h => !isDust(h)), dust = rows.filter(isDust);
  $("list").replaceChildren(...(main.length ? main.map(row) : [node("p", "No priced holdings returned for this address.", "sub")]));
  $("dust").hidden = !dust.length;
  $("dustLabel").textContent = "Show " + dust.length + " more " + (dust.length === 1 ? "holding" : "holdings") + " (dust, unpriced or not analyzed)";
  $("dustList").replaceChildren(...dust.map(row));
}
function row(h) {
  const k = klass(h), wrap = node("article", null, "holding");
  const top = node("div", null, "holding-top");
  const name = node("div", null, "name");
  name.append(node("strong", h.symbol), node("span", qty(h.units) + " " + h.symbol + (h.illustrative ? " · illustrative quantity" : ""), "sub"));
  const val = node("div", Number.isFinite(h.usd) ? money(h.usd) : "No reliable value", "value");
  top.append(name, node("span", CLASSES[k].tag, "badge k-" + k), val);
  wrap.append(top, node("p", h.reason, "reason"));
  if (h.path) {
    const v = node("p", "", "verdict"); v.dataset.verdict = report.holdings.indexOf(h); wrap.append(v);
  }
  for (const f of h.flags || []) wrap.append(node("p", (f.level === "block" ? "Blocked: " : "Warning: ") + f.text, "flag " + f.level));
  const more = node("details", null, "more");
  more.append(node("summary", h.path ? "Compare routes, checks and held-out windows" : "Mint and checks"));
  if (h.path) { const t = node("div", null, "compare"); t.dataset.compare = report.holdings.indexOf(h); more.append(t); }
  if (h.checks?.length) {
    const ul = node("ul", null, "checks");
    for (const c of h.checks) { const li = node("li", null, c.ok ? "pass" : "fail"); li.append(node("b", c.ok ? "Pass" : "Fail"), document.createTextNode(" " + c.label + ": " + c.detail)); ul.append(li); }
    more.append(ul);
  }
  if (h.proxy && h.walk?.length) more.append(walkTable(h));
  if (h.path) more.append(attribution("Spot and proxy prices in these tables: ", "Data provided by CoinGecko", ". Hedge marks, funding and order books: Phoenix public API."));
  more.append(node("p", (h.tokenType === "native" ? "Native SOL (no token mint)" : "Mint " + h.mint) + " · CoinGecko ID " + (h.coin || "none") + (Number.isFinite(h.decimals) ? " · " + h.decimals + " decimals" : ""), "mono sub"));
  wrap.append(more);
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
function drawProposal(c, rules) {
  const p = proposal(report.holdings, c, rules, report.books || {}, report.phoenix);
  const ph = report.phoenix;
  $("phoenixStatus").textContent = !p.known
    ? (p.error || "Phoenix positions were not read.") + " Existing positions are unknown, so the additional trade size is unknown and no order is priced. Only the gross target short per market is shown. Check your Phoenix account before you act."
    : ph.status === "example" ? "Illustrative example: there is no wallet, so no Phoenix account was read. Current positions are zero."
    : ph.status === "uninitialized" ? "This wallet has no Phoenix trader account. Current positions are zero."
    : "Existing Phoenix positions read from the public trader state (trader account 0, cross and isolated subaccounts). Resting orders are listed but not netted.";
  $("phoenixStatus").className = "sub" + (p.known ? "" : " flag block");
  $("proposalScope").textContent = Math.round(c * 100) + "% coverage";
  const body = $("orders").tBodies[0];
  const notes = [];
  body.replaceChildren(...p.rows.map(r => {
    const tr = node("tr"); tr.append(node("th", r.symbol));
    const o = r.order;
    const labels = [...$("orders").tHead.rows[0].cells].slice(1).map(c => c.textContent);
    const cells = [cell(position(r.current, r.symbol)),
      cell(r.unrelated ? "None. Not part of this hedge" : r.change == null ? "Unknown. Gross target: short " + qty(r.target) + " " + r.symbol
        : r.change === 0 ? "No change" : (r.change < 0 ? "Sell " : "Buy ") + qty(Math.abs(r.change)) + " " + r.symbol),
      cell(r.result == null ? "Not read" : position(r.result, r.symbol)),
      cell(r.change == null ? "Not priced" : !o ? "None" : o.noBook ? "No book" : !o.fillable ? "Not fillable" : o.total >= 0 ? money(o.total) : money(-o.total) + " earned"),
      cell(matchedText(r)), cell(riskText(r))];
    // Phones show each market as a labeled block (see style.css), so every value stays visible.
    cells.forEach((td, i) => { td.dataset.label = labels[i]; });
    tr.append(...cells);
    const li = node("li"); li.append(node("b", r.symbol + ". "));
    const parts = [];
    if (r.legs.length) parts.push("Sum of " + r.legs.map(l => l.symbol + " (" + (l.kind === "direct" ? "direct" : "proxy, beta " + l.beta.toFixed(2)) + ")").join(", ") + ": " + qty(r.want) + " " + r.symbol + ", rounded down to whole lots of " + r.lot + " gives a target short of " + qty(r.target) +
      (r.cover > 0 && r.target < r.want * 0.995 ? ", which covers " + pct(r.cover) + " of the " + (r.legs.length === 1 ? "holding" : "holdings") + " after lot rounding" : "") + ".");
    if (r.note) parts.push(r.note);
    if (o && o.fillable) parts.push((o.side === "sell" ? "Sell " : "Buy ") + qty(o.qty) + " at " + o.bps.toFixed(1) + " bps impact plus " + (o.fee * 100).toFixed(3) + "% taker fee: " + money(o.trade) + ". Funding over " + TEST + " days at today's rate: " + paid(o.funding ?? 0) + ".");
    else if (o && !o.noBook) parts.push("Today's book cannot fill " + qty(o.qty) + " " + r.symbol + ". The largest size it fills is " + qty(o.maxQty) + (o.maxTrade != null ? ", for " + money(o.maxTrade) + " in fee and impact." : "."));
    if (r.open && (r.open.sell || r.open.buy)) parts.push("Resting orders not netted: sell " + qty(r.open.sell) + ", buy " + qty(r.open.buy) + ". They can change the position.");
    li.append(document.createTextNode(parts.join(" ")));
    notes.push(li);
    return tr;
  }));
  if (!p.rows.length) body.append((() => { const tr = node("tr"); const td = cell("No hedge is proposed at this coverage and cost limit."); td.colSpan = 7; tr.append(td); return tr; })());
  $("orderNotes").replaceChildren(...notes);
  $("proposalText").textContent = "Each order is priced once against today's Phoenix book, so holdings that share a market share its depth. " +
    "Exposure matched is the dollar size of the resulting short at the book mid, against the beta-matched holding value. Matching that value does not remove all risk. " +
    "Risk remaining is the one-sigma " + TEST + "-day price risk left after the resulting short, summed per holding (an upper bound). A proxy keeps residual risk from its fit R², so it stays above zero at full coverage. " +
    "A direct contract keeps only the uncovered share; its basis risk (Phoenix mark versus spot) is not measured. " +
    "Not covered by any order: " + money(p.uncovered) + " (holdings with no attractive hedge, no data, or no route). Cash is excluded. " +
    "The rows per holding below explain each choice. No order is placed.";
}

function matchedText(r) {
  if (r.unrelated) return "Not part of this hedge";
  if (r.matched == null) return "Unknown, position not read. The gross target matches " + money(r.targetMatched) + " of " + money(r.exposure);
  return money(r.matched) + " of " + money(r.exposure) + " beta-matched";
}
function riskText(r) {
  if (r.unrelated) return "Not part of this hedge";
  const basis = r.basisUnmeasured ? ". Direct: basis risk not measured" : "";
  if (r.riskLeft == null) return "Unknown, position not read. At the gross target: " + money(r.targetRiskLeft) + " of " + money(r.riskBefore) + basis;
  return money(r.riskLeft) + " of " + money(r.riskBefore) + basis;
}

function compare(h, c, rules) {
  const today = decide(h, c, rules, "today");
  const t = node("table"), head = node("tr");
  for (const x of ["", "No hedge", "Direct", "Proxy"]) head.append(node("th", x));
  t.append(node("caption", "Routes compared for " + h.symbol, "sr"));
  const note = node("p", "Held-out rows use " + day(report.test.start) + " to " + day(report.test.end) + ". Today rows use the latest 60 days. " +
    "Fill and trading cost use today's Phoenix order book in every row, because historical books are not available. A size the book cannot fill shows no result. " +
    "These rows price this holding's hedge alone. The wallet table and Proposed change combine every leg on the same market into one order.", "sub table-note");
  { const th = node("thead"); th.append(head); t.append(th); }
  const body = node("tbody");
  const legs = {direct: h.direct, proxy: h.proxy};
  const none = heldOut(h, "none", c);
  const H = {direct: heldOut(h, "direct", c), proxy: heldOut(h, "proxy", c)};
  const NO_FILL = "Not fillable";
  const held = (k, fn) => H[k].fillable ? fn(H[k]) : NO_FILL;
  const now = (k, fn) => !today.options[k] ? "n/a" : today.options[k].cost.fillable ? fn(today.options[k]) : NO_FILL;
  const na = kind => kind === "direct" ? (h.kind === "proxy" ? "No verified market" : "n/a") : "n/a";
  const line = (label, fnNone, fn) => {
    const tr = node("tr"); tr.append(node("th", label));
    tr.append(cell(fnNone));
    for (const kind of ["direct", "proxy"]) tr.append(cell(legs[kind] ? fn(kind) : na(kind)));
    body.append(tr);
  };
  line("Hedge today", "None", k => {
    const l = legs[k].today; const extra = k === "proxy" ? " (beta " + l.beta.toFixed(2) + ", R² " + l.r2.toFixed(2) + ")" : l.unverified ? " (ratio unverified)" : "";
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
  return wrap;
}

function render() {
  if (!report) return;
  const {c, rules, valid} = settings();
  $("fraction").textContent = Math.round(c * 100) + "%";
  if (!valid) { $("windowText").textContent = "Enter a cost limit from 1 to 100."; return; }
  for (const el of document.querySelectorAll("[data-verdict]")) {
    const h = report.holdings[Number(el.dataset.verdict)];
    const d = decide(h, c, rules, "today");
    const leg = (d.choice === "direct" || d.choice === "proxy") ? h[d.choice].today : null;
    const cut = leg ? rounded(c * lotCoverage(leg), lotCoverage(leg)) : "";
    el.textContent = "Today: " + d.text + (cut ? " The short " + cut + "." : "") + (leg ? " Netted into the " + leg.instrument + " order under Proposed change." : "");
    el.className = "verdict " + (d.choice === "direct" || d.choice === "proxy" ? "go" : "stop");
  }
  for (const el of document.querySelectorAll("[data-compare]")) {
    const h = report.holdings[Number(el.dataset.compare)];
    el.replaceChildren(compare(h, c, rules));
  }
  if (!$("proposal").hidden) drawProposal(c, rules);
  if ($("desk").hidden) return;
  $("fitDates").textContent = day(report.fit.start) + " to " + day(report.fit.end);
  $("testDates").textContent = day(report.test.start) + " to " + day(report.test.end);
  $("windowText").textContent = "Hedge sizes are fixed on " + day(report.fit.end) + " from the fit window. The chart shows only the held-out days, which no fit used.";
  const plans = strategies(report.holdings, c, rules, report.books || {});
  const ev = report.event;
  $("eventHead").textContent = ev ? "SOL " + (ev.change * 100).toFixed(1) + "% day" : "Event day";
  const body = $("strategies").tBodies[0]; body.replaceChildren();
  for (const p of plans) {
    const tr = node("tr"); tr.append(node("th", p.label));
    tr.append(cell(signed(p.end)), cell(money(p.rms)), cell(money(p.worst)), cell(ev ? signed(p.daily[ev.index - 1]) : "n/a"),
      cell(money(p.trade)), cell(paid(p.funding)), cell(money(p.open + p.unassessed)));
    body.append(tr);
  }
  $("eventText").textContent = (ev ? "Largest SOL move in the test window: " + day(ev.from) + " to " + day(ev.to) + " UTC closes, " + (ev.change * 100).toFixed(1) + "% (CoinGecko daily prices). " : "") +
    "Left unhedged is the holding value not covered by a placed hedge: the uncovered share of each hedged holding (100% minus coverage), holdings with no hedge or a hedge the book cannot fill, and holdings that cannot be assessed. " +
    "A proxy hedge covers its beta-matched value but removes only part of the risk. Typical daily swing is the root mean square of daily dollar changes. " +
    "Legs on the same Phoenix market are summed into one order, rounded down to whole lots and priced once. " +
    "Fill and trading cost use today's Phoenix order book, not the book on those dates, because historical books are not available.";
  last = [plans, ev];
  draw(plans, ev);
}

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function draw(plans, ev) {
  const cv = $("plot");
  if (!cv.clientWidth || !plans) return;
  const w = cv.clientWidth, h = cv.clientHeight, r = window.devicePixelRatio || 1;
  cv.width = w * r; cv.height = h * r;
  const ctx = cv.getContext("2d"); ctx.scale(r, r);
  const vals = plans.flatMap(p => p.path), min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  const left = 8, right = w - 84, top = 18, bottom = h - 22, n = plans[0].path.length;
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
  ctx.fillText("Held-out test only. Not used in any fit.", left, 11);
  if (ev) {
    ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = css("--warn");
    ctx.beginPath(); ctx.moveTo(x(ev.index), top); ctx.lineTo(x(ev.index), bottom); ctx.stroke(); ctx.restore();
    ctx.fillStyle = css("--warn"); const t = "SOL " + (ev.change * 100).toFixed(1) + "%"; ctx.fillText(t, Math.max(left, x(ev.index) - ctx.measureText(t).width - 4), top + 10);
  }
  const styles = {none: [css("--soft"), [], 1.6], direct: [css("--direct"), [6, 3], 2], proxy: [css("--proxy"), [2, 3], 2], rule: [css("--mint"), [], 2.8]};
  for (const p of plans) {
    const [color, dash, width] = styles[p.id];
    ctx.save(); ctx.strokeStyle = color; ctx.setLineDash(dash); ctx.lineWidth = width; ctx.beginPath();
    p.path.forEach((v, i) => i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))); ctx.stroke(); ctx.restore();
  }
  $("key").replaceChildren(...LINES.map(([id, label]) => { const s = node("span", label, "line l-" + id); return s; }));
  cv.setAttribute("aria-label", "Held-out test " + day(report.test.start) + " to " + day(report.test.end) + ". " + plans.map(p => p.label + " " + signed(p.end)).join("; "));
}

function setTheme(light) {
  document.documentElement.dataset.theme = light ? "light" : "dark";
  $("theme").textContent = light ? "Dark theme" : "Light theme";
  $("theme").setAttribute("aria-pressed", String(light));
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
for (const id of ["coverage", "limit"]) $(id).addEventListener("input", render);
new ResizeObserver(() => draw(...last)).observe($("plot"));
addEventListener("resize", () => draw(...last));
const initial = new URLSearchParams(location.search).get("wallet") || "";
$("wallet").value = initial;
load(initial, false);
