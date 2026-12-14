/* B2B portal — allocations, pre-orders and Alex's Pick (tables offers, offer_responses, picks: sync/003_offers_picks.sql).
   Compass is the source: offers and picks are kept here, pushed automatically, and accepted answers become GSO orders.
   Loaded after b2b.js, which calls the B2BX hooks. Nothing here talks to the real Cin7. */
"use strict";
const OFFERS = coll("offers"), PICKS = coll("picks");
const OFF_COLS = ["id", "kind", "account_email", "sku", "producer", "name", "vintage", "size_cl", "qty", "price", "closes_at", "eta", "note", "status"];
const PICK_COLS = ["id", "account_email", "sku", "note", "sort"];
const OX = { busy: false, again: false, gen: 0, answering: false };
const oxId = p => p + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
const lc = s => String(s || "").trim().toLowerCase();
const realToday = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }; /* the portal compares deadlines with the real date */

/* ---------- local storage, with what still has to be sent ---------- */
const rowsGet = k => store.get(k, []);
const delGet = () => store.get("b2b_del", { offers: [], picks: [] });
/* quiet save: bookkeeping after a sync must not schedule another one */
function quietSave(k, v) { LS.setItem("g3_" + k, JSON.stringify(v)); }
const touch = x => Object.assign(x, { dirty: oxId("r") });
function saveRows(k, list) { /* local change: new or edited rows go to the front, marked to be sent */
  const a = rowsGet(k), t = delGet(), ids = new Set(list.map(x => x.id));
  if (t[k].some(id => ids.has(id))) { t[k] = t[k].filter(id => !ids.has(id)); quietSave("b2b_del", t); }
  list.forEach(x => { touch(x); const i = a.findIndex(y => y.id === x.id); if (i >= 0) a[i] = x; else a.unshift(x); });
  store.set(k, a);
}
function removeRows(k, ids) {
  const t = delGet(); t[k] = [...new Set([...t[k], ...ids])]; quietSave("b2b_del", t);
  store.set(k, rowsGet(k).filter(x => !ids.includes(x.id)));
}
const dirtyCount = () => ["offers", "picks"].reduce((n, k) => n + rowsGet(k).filter(x => x.dirty).length + delGet()[k].length, 0);

/* ---------- portal accounts and Compass customers ---------- */
const clientAccounts = () => (B2BS.accounts || []).filter(a => a.role === "client");
const accOf = email => (B2BS.accounts || []).find(a => lc(a.email) === lc(email));
const custOfAcc = a => a ? b2bCust(a.email, a.company) : "";
const accountsOfCustomer = name => clientAccounts().filter(a => custOfAcc(a) === name).sort((x, y) => (x.active === false) - (y.active === false) || (y.core_customer === name) - (x.core_customer === name));
const accLabel = email => { if (!email) return "Everyone"; const a = accOf(email); return a ? a.company || email : email; };
function custByName(v) {
  if (CM[v]) return v; const k = norm(v); if (!k) return "";
  const exact = customers.filter(c => c.key === k); if (exact.length === 1) return exact[0].name;
  const part = customers.filter(c => c.key.startsWith(k + " ") || k.startsWith(c.key + " ")); return part.length === 1 ? part[0].name : "";
}
/* "client" cell: portal email, Compass customer name or portal company name → account, or an error */
function matchClient(v) {
  v = String(v || "").trim(); if (!v) return { err: "No client" };
  if (!B2BS.accounts) return { err: "Portal accounts not loaded: sign in first" };
  let a, cust = "";
  if (v.includes("@")) { a = accOf(v); if (!a) return { err: "No portal account with this email" }; }
  else {
    cust = custByName(v);
    a = (cust && accountsOfCustomer(cust)[0]) || clientAccounts().find(x => norm(x.company) === norm(v));
    if (!a) return { err: cust ? `${cust} has no portal account` : "Unknown client" };
  }
  if (a.role !== "client") return { err: "Not a client account" };
  if (a.active === false) return { err: "Portal account is inactive" };
  return { account: a, email: a.email, label: a.company || cust || a.email };
}
/* price the portal would show to this account: tier price of the catalogue wine */
function tierPrice(p, a) {
  if (!p) return null; const tier = a ? a.tier : "Wholesale";
  return (tier === "Retail" ? +p.rt : tier === "MSP" ? +PMETA.get(p.sku).msp || +p.ws : +p.ws) || null;
}

/* ---------- reading files: xlsx (zip + XML), csv, pasted cells ---------- */
async function unzip(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf); let e = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65558); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Not an .xlsx file");
  const files = {}; let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl));
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), data = u.subarray(start, start + csize);
    files[name] = async () => {
      if (method === 0) return new TextDecoder().decode(data);
      if (method !== 8) throw new Error("Unsupported compression in the .xlsx file");
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    };
    p += 46 + nl + xl + cl;
  }
  return files;
}
const xmlDoc = s => new DOMParser().parseFromString(s, "application/xml");
const tags = (node, t) => Array.from(node.getElementsByTagNameNS("*", t));
async function readXlsx(buf) { /* first visible sheet → array of rows of strings / numbers */
  const Z = await unzip(buf), read = async n => Z[n] ? xmlDoc(await Z[n]()) : null;
  const wb = await read("xl/workbook.xml"), rels = await read("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) throw new Error("Not an Excel workbook");
  const sheet = tags(wb, "sheet").find(s => !s.getAttribute("state")) || tags(wb, "sheet")[0];
  const rid = sheet.getAttribute("r:id") || sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  const target = tags(rels, "Relationship").find(r => r.getAttribute("Id") === rid).getAttribute("Target");
  const ss = await read("xl/sharedStrings.xml");
  const text = n => tags(n, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("");
  const strings = ss ? tags(ss, "si").map(text) : [];
  const doc = await read(target.startsWith("/") ? target.slice(1) : "xl/" + target), out = [];
  tags(doc, "row").forEach(row => {
    const r = +row.getAttribute("r") - 1 || out.length, cells = [];
    tags(row, "c").forEach(c => {
      const ref = c.getAttribute("r"); let col = cells.length;
      if (ref) col = ref.replace(/\d+/g, "").split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const t = c.getAttribute("t"), vn = tags(c, "v")[0], val = vn ? vn.textContent : "";
      cells[col] = t === "s" ? strings[+val] || "" : t === "inlineStr" ? text(c) : t === "str" || t === "e" ? val : val === "" ? "" : +val;
    });
    out[r] = Array.from(cells, x => x ?? "");
  });
  return Array.from(out, x => x || []);
}
function readDelimited(s) { /* csv (, or ;) and cells pasted from Excel (tabs) */
  s = String(s).replace(/^﻿/, "");
  const head = s.split(/\r?\n/).find(l => l.trim()) || "", sep = head.includes("\t") ? "\t" : (head.split(";").length > head.split(",").length ? ";" : ",");
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === "") q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
async function readFile(f) {
  if (/\.xls[xm]$/i.test(f.name)) return readXlsx(await f.arrayBuffer());
  if (/\.xls$/i.test(f.name)) throw new Error("Old .xls format: save it as .xlsx or .csv");
  return readDelimited(await f.text());
}

/* ---------- columns and values ---------- */
const HEAD = {
  client: /^(client|customer|account|email|portal email|client email|customer name)/, sku: /^(sku|product code|code|item code|reference)/, qty: /^(qty|quantity|bottles|btl|allocation$|allocated)/,
  price: /^(price|unit price|sgd)/, closes_at: /^(deadline|closes|close date|reply by|valid until)/, note: /^(note|comment|remark)/, max: /^(max|limit)/,
  producer: /^(producer|domain|domaine|winery|brand)/, name: /^(name|wine|cuvee|description|product)/, vintage: /^(vintage|year|millesime)/, size_cl: /^(size|format|cl$)/, eta: /^(eta|arrival|expected)/,
};
function headerMap(row) {
  const m = {}; row.forEach((h, i) => { const k = norm(h); const f = Object.keys(HEAD).find(f => m[f] == null && HEAD[f].test(k)); if (f) m[f] = i; }); return m;
}
function findHeader(rows, need) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) { const m = headerMap(rows[i] || []); if (need(m)) return { i, m, row: rows[i] }; }
  return null;
}
const blankRow = r => !r || r.every(c => String(c ?? "").trim() === "");
function pNum(v) { /* "SGD 1,250.00", "210,5" or a number; null = empty, NaN = unreadable */
  if (typeof v === "number") return v; let s = String(v ?? "").replace(/sgd|s\$|\$|\s| /gi, ""); if (!s) return null;
  s = /^-?\d+,\d{1,2}$/.test(s) ? s.replace(",", ".") : s.replace(/,(?=\d{3}(\D|$))/g, ""); return /^-?\d+(\.\d+)?$/.test(s) ? +s : NaN;
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function pDate(v) { /* Excel serial, yyyy-mm-dd, dd/mm/yyyy, 31 Jan 2027, 31-Jan-27; null = empty, NaN = unreadable */
  if (v === "" || v == null) return null;
  const iso = (y, m, d) => { y = +y < 100 ? 2000 + +y : +y; const x = new Date(Date.UTC(y, m - 1, +d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === +d ? x.toISOString().slice(0, 10) : NaN; };
  if (typeof v === "number") return v > 20000 && v < 80000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10) : NaN;
  const s = String(v).trim(); let m;
  if (!s) return null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return iso(m[1], +m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2}|\d{4})$/))) return iso(m[3], +m[2], m[1]);
  if ((m = s.match(/^(\d{1,2})[ \-]([A-Za-zé]{3,})[ \-,]*(\d{2}|\d{4})$/))) { const i = MONTHS.indexOf(norm(m[2]).slice(0, 3)); return i < 0 ? NaN : iso(m[3], i + 1, m[1]); }
  return NaN;
}
const sizeCl = v => { const n = pNum(String(v ?? "").replace(/cl/i, "")); return n == null || isNaN(n) ? 75 : n < 10 ? Math.round(n * 100) : n >= 200 && /ml/i.test(String(v)) ? Math.round(n / 10) : Math.round(n); };
const skuCell = v => { const s = String(v ?? "").trim(); return PM[s] ? s : PM[s.toUpperCase()] ? s.toUpperCase() : s; };

/* ---------- allocation file ---------- */
function parseAllocations(rows, defaults = {}) { /* → { lines, matrix, err } ; long layout (one line per client × wine) or matrix (one column per client) */
  const h = findHeader(rows, m => m.sku != null);
  if (!h) return { err: "No header row with a SKU column. Download the template to see the expected columns.", lines: [] };
  const { m } = h, matrix = m.qty == null, raw = [];
  const meta = new Set(Object.values(m));
  const clientCols = matrix ? h.row.map((c, i) => [String(c ?? "").trim(), i]).filter(([c, i]) => c && !meta.has(i) && !/^(total|stock|available|region|colour|color)/.test(norm(c))) : [];
  if (matrix && !clientCols.length) return { err: "No quantity column, and no client column either.", lines: [] };
  if (!matrix && m.client == null) return { err: "No client column (Compass customer name or portal email).", lines: [] };
  for (let i = h.i + 1; i < rows.length; i++) {
    const r = rows[i]; if (blankRow(r)) continue;
    const common = { line: i + 1, sku: skuCell(r[m.sku]), price: m.price != null ? r[m.price] : "", closes_at: m.closes_at != null ? r[m.closes_at] : "", note: m.note != null ? r[m.note] : "" };
    if (!common.sku) continue;
    if (!matrix) raw.push(Object.assign({ client: r[m.client], qty: r[m.qty] }, common));
    else clientCols.forEach(([c, j]) => { if (String(r[j] ?? "").trim() !== "" && pNum(r[j]) !== 0) raw.push(Object.assign({ client: c, qty: r[j] }, common)); });
  }
  if (!raw.length) return { err: "No allocation line found under the header.", lines: [] };
  return { matrix, lines: checkAllocations(raw, defaults) };
}
function checkAllocations(raw, defaults = {}) {
  const open = rowsGet("offers").filter(o => o.kind === "allocation" && o.status === "open" && !o.gone), seen = new Set(), totals = {};
  const lines = raw.map(x => {
    const errs = [], warns = [], c = matchClient(x.client), p = PM[x.sku], qty = pNum(x.qty);
    if (c.err) errs.push(c.err);
    if (!p) errs.push("Unknown SKU");
    if (!(Number.isInteger(qty) && qty > 0)) errs.push("Quantity must be a whole number above 0");
    let price = pNum(x.price); if (Number.isNaN(price) || price < 0) { errs.push("Unreadable price"); price = null; }
    let closes = pDate(x.closes_at); if (Number.isNaN(closes)) { errs.push("Unreadable deadline"); closes = null; }
    closes = closes || defaults.closes_at || null;
    if (closes && closes < realToday()) errs.push("Deadline is in the past");
    if (p && !errs.length) {
      if (price == null && !b2bVis(p)) { price = tierPrice(p, c.account); if (price == null) errs.push("Wine not on the portal and no price: give a price"); else warns.push("Not in the portal catalogue: tier price used"); }
      const key = lc(c.email) + "|" + p.sku;
      if (seen.has(key)) errs.push("Same client and wine twice"); seen.add(key);
      if (!errs.length) totals[p.sku] = (totals[p.sku] || 0) + qty;
    }
    let replace = "";
    if (!errs.length) {
      const prev = open.find(o => o.sku === p.sku && lc(o.account_email) === lc(c.email));
      if (prev && !(B2BS.responses || []).some(r => r.offer_id === prev.id)) { replace = prev.id; warns.push(`Replaces the open offer of ${prev.qty} btl`); }
      else if (prev) warns.push("Already answered once: a second offer is added");
    }
    return { line: x.line, client: String(x.client ?? "").trim(), email: c.email || "", label: c.label || "", sku: x.sku, qty, price, closes_at: closes, note: String(x.note || "").trim() || defaults.note || "", errs, warns, replace };
  });
  lines.forEach(l => { const p = PM[l.sku]; if (p && !l.errs.length) { const left = Math.max(0, Math.floor(p.avail || 0));
    if (totals[p.sku] > left) l.warns.push(`Offers total ${totals[p.sku]} btl, ${left} available`); } });
  return lines;
}
function offerFromWine(sku) { const p = PM[sku], [producer, name] = b2bNames(p); return { sku, producer, name, vintage: String(p.vint || "NV"), size_cl: Math.round(+p.size) || 75 }; }
function createAllocations(lines) {
  const all = rowsGet("offers"), out = lines.filter(l => !l.errs.length).map(l => {
    const prev = l.replace && all.find(o => o.id === l.replace);
    return Object.assign({ id: prev ? prev.id : oxId("alloc"), kind: "allocation", account_email: l.email, qty: l.qty, price: l.price, closes_at: l.closes_at, eta: null, note: l.note || null, status: "open", created_at: new Date().toISOString() }, offerFromWine(l.sku));
  });
  saveRows("offers", out); return out;
}

/* ---------- second way: split a quantity between the clients who buy the wine or the domain ---------- */
function splitCandidates(sku) {
  const p = PM[sku], brand = p.brand, stat = {};
  allRows().filter(r => r.kind === "order" && !r.void).forEach(r => r.lines.forEach(l => {
    const q = PM[l.sku]; const same = l.sku === sku, dom = q && brand && q.brand === brand; if (!same && !dom) return;
    const s = stat[r.customer] ||= { customer: r.customer, wine: 0, domain: 0, last: "" }; if (same) s.wine += l.qty; s.domain += l.qty; if (r.date > s.last) s.last = r.date;
  }));
  return Object.values(stat).map(s => { const a = accountsOfCustomer(s.customer)[0]; return Object.assign(s, { email: a && a.active !== false ? a.email : "", weight: s.domain + 2 * s.wine, qty: 0 }); })
    .sort((a, b) => !!b.email - !!a.email || b.weight - a.weight);
}
function suggestSplit(list, total) { /* proportional to the history, whole bottles, adds up to the total */
  const el = list.filter(x => x.email && x.weight > 0), W = sum(el, x => x.weight); list.forEach(x => x.qty = 0); if (!W) return list;
  const exact = el.map(x => ({ x, v: total * x.weight / W })); exact.forEach(e => e.x.qty = Math.floor(e.v));
  let left = total - sum(el, x => x.qty); exact.sort((a, b) => (b.v % 1) - (a.v % 1) || b.x.weight - a.x.weight).forEach(e => { if (left > 0) { e.x.qty++; left--; } });
  return list;
}

/* ---------- pre-order campaigns ---------- */
const newDraft = () => ({ title: "", lines: [], audience: "all", emails: [], eta: "", closes_at: "", max: "", note: "", errs: [] });
let PRE = newDraft();
const blankLine = () => ({ sku: "", producer: "", name: "", vintage: "", size_cl: 75, price: "", max: "" });
function preLine(sku, extra) { const p = PM[sku]; return Object.assign(blankLine(), offerFromWine(sku), { price: +p.ws || "" }, extra || {}); }
/* wines the Cin7 snapshot shows on order or in transit (purchase orders made here have their own module) */
function snapshotLines() { return products.filter(p => p.incoming > 0 && p.isWine).map(p => preLine(p.sku, { incoming: p.incoming })); }
function parsePreorders(rows) {
  const h = findHeader(rows, m => m.sku != null || (m.name != null && m.producer != null));
  if (!h) return { err: "No header row: a SKU column, or Producer and Wine columns, are needed.", lines: [] };
  const { m } = h, get = (r, k) => m[k] != null ? r[m[k]] : "", lines = [], clients = [], bad = []; let eta = "", closes = "", note = "";
  for (let i = h.i + 1; i < rows.length; i++) {
    const r = rows[i]; if (blankRow(r)) continue;
    const sku = skuCell(get(r, "sku")), p = PM[sku];
    const own = { sku, producer: String(get(r, "producer") || "").trim(), name: String(get(r, "name") || "").trim(), vintage: String(get(r, "vintage") ?? "").trim() };
    if (!sku && !own.name && !own.producer) continue;
    const base = p ? preLine(sku) : Object.assign(blankLine(), own, { vintage: own.vintage || "NV", size_cl: sizeCl(get(r, "size_cl")) });
    const price = pNum(get(r, "price")), max = pNum(get(r, "max"));
    if (Number.isNaN(price)) bad.push(`Line ${i + 1}: unreadable price`); else if (price != null) base.price = price;
    if (Number.isNaN(max)) bad.push(`Line ${i + 1}: unreadable maximum`); else if (max != null) base.max = max;
    const e = pDate(get(r, "eta")), c = pDate(get(r, "closes_at"));
    if (Number.isNaN(e) || Number.isNaN(c)) bad.push(`Line ${i + 1}: unreadable date`); eta = eta || e || ""; closes = closes || c || ""; note = note || String(get(r, "note") || "").trim();
    const cl = String(get(r, "client") || "").trim();
    if (cl) { const x = matchClient(cl); if (x.err) bad.push(`Line ${i + 1}: ${cl}: ${x.err}`); else clients.push(x.email); }
    if (!lines.some(l => l.sku === base.sku && l.name === base.name && l.producer === base.producer && l.vintage === base.vintage && l.size_cl === base.size_cl)) lines.push(base);
  }
  return { lines, eta, closes_at: closes, note, emails: [...new Set(clients)], err: lines.length ? "" : "No wine found under the header.", bad };
}
function checkCampaign(d) {
  const E = [];
  if (!d.lines.length) E.push("Add at least one wine");
  d.lines.forEach((l, i) => {
    const w = `Wine ${i + 1}${l.name ? " (" + l.name + ")" : ""}`, p = PM[l.sku], price = pNum(l.price), max = pNum(l.max === "" ? d.max : l.max);
    if (!p && !(l.producer && l.name && l.vintage && +l.size_cl > 0)) E.push(`${w}: producer, name, vintage and size are required`);
    if (Number.isNaN(price) || price < 0) E.push(`${w}: unreadable price`);
    else if (!price && !(p && b2bVis(p))) E.push(`${w}: price required (not in the portal catalogue)`);
    if (max != null && !(Number.isInteger(max) && max > 0)) E.push(`${w}: max per client must be a whole number, or empty`);
  });
  if (d.audience === "some" && !d.emails.length) E.push("Choose at least one client");
  if (d.closes_at && d.closes_at < realToday()) E.push("The deadline is in the past");
  return E;
}
function createCampaign(d) {
  const camp = oxId("camp"), title = d.title.trim() || `Pre-order ${fmtD(realToday())}`, to = d.audience === "all" ? [null] : d.emails, out = [];
  d.lines.forEach(l => to.forEach(email => { const max = pNum(l.max === "" ? d.max : l.max);
    out.push({ id: oxId("pre"), kind: "preorder", account_email: email, sku: l.sku || null, producer: l.producer || null, name: l.name, vintage: String(l.vintage || "NV"), size_cl: Math.round(+l.size_cl) || 75,
      qty: max || null, price: pNum(l.price) || null, closes_at: d.closes_at || null, eta: d.eta || null, note: d.note.trim() || null, status: "open", camp, campName: title, created_at: new Date().toISOString() }); }));
  saveRows("offers", out); return out;
}

/* ---------- pre-order from a purchase order ---------- */
/* ids shared with the portal admin: 'pre-' + po + '-' + sku [+ '-' + email], so both edit the same rows */
const poOfferId = (po, sku, email) => `pre-${po}-${sku}${email ? "-" + email : ""}`;
const campOf = o => { if (o.camp) return o.camp; const m = o.kind === "preorder" && /^pre-(PO-[A-Z]*\d+)-/.exec(o.id); return m ? "po-" + m[1] : o.id; };
const poOffers = id => rowsGet("offers").filter(o => o.kind === "preorder" && campOf(o) === "po-" + id);
let POD = { po: "" };
const poSig = po => JSON.stringify(po.lines.map(l => [l.sku, l.qty]));
function loadPOD(id) {
  const po = id && PO.get(id); if (!po || po.status === "Received") { POD = { po: "" }; return; }
  const ex = poOffers(id), first = ex.find(o => o.status === "open") || ex[0], qty = {};
  po.lines.forEach(l => { if (PM[l.sku]) qty[l.sku] = (qty[l.sku] || 0) + (+l.qty || 0); });
  const lines = Object.keys(qty).map(sku => { const e = ex.find(o => o.sku === sku && o.status === "open") || ex.find(o => o.sku === sku);
    return { sku, incoming: qty[sku], on: !ex.length || !!(e && e.status === "open"), price: e ? e.price ?? "" : +PM[sku].ws || "", max: e && e.qty ? e.qty : "" }; });
  POD = { po: id, sig: poSig(po), lines, skipped: po.lines.filter(l => !PM[l.sku]).length, max: "", errs: [],
    eta: (first && first.eta) || poEta(po) || "", closes_at: (first && first.closes_at) || "", note: (first && first.note) || "",
    audience: first && first.account_email ? "some" : "all", emails: [...new Set(ex.map(o => o.account_email).filter(Boolean))] };
}
/* the rows this pre-order should be, and the older rows of the same PO that are no longer part of it */
function poPlan(d) {
  const po = PO.get(d.po), title = `${po.supplier} · ${po.id}`, to = d.audience === "all" ? [null] : d.emails, ex = poOffers(d.po);
  const rows = d.lines.filter(l => l.on).flatMap(l => to.map(email => { const id = poOfferId(po.id, l.sku, email), old = ex.find(o => o.id === id), max = pNum(l.max === "" ? d.max : l.max);
    return Object.assign({ id, kind: "preorder", account_email: email, qty: max || null, price: pNum(l.price) || null, closes_at: d.closes_at || null, eta: d.eta || null, note: d.note.trim() || null,
      status: "open", camp: "po-" + po.id, campName: title, created_at: (old && old.created_at) || new Date().toISOString() }, offerFromWine(l.sku)); }));
  const ids = new Set(rows.map(r => r.id));
  return { rows, dropped: ex.filter(o => !ids.has(o.id)) };
}
function savePO(d) {
  const { rows, dropped } = poPlan(d), answered = new Set((B2BS.responses || []).map(r => r.offer_id));
  const close = dropped.filter(o => answered.has(o.id)), del = dropped.filter(o => !answered.has(o.id));
  if (del.length) removeRows("offers", del.map(o => o.id));
  saveRows("offers", rows.concat(close.map(o => Object.assign(o, { status: "closed" }))));
  return rows;
}
function vPO() {
  const list = openPOs();
  if (POD.po) { const po = PO.get(POD.po); if (!po || po.status === "Received") POD = { po: "" }; else if (POD.sig !== poSig(po)) loadPOD(POD.po); }
  const d = POD, has = d.po && poOffers(d.po).length;
  return `<div class="card"><h3>Pre-order from a purchase order <span class="r"><a href="#/purchasing">Purchase orders →</a></span></h3>
    <div class="form" style="${FIT}">${fld("Incoming purchase order", `<select data-in="ofPO"><option value="">${list.length ? "Choose a purchase order…" : "No open purchase order"}</option>${list.map(po => `<option value="${esc(po.id)}" ${d.po === po.id ? "selected" : ""}>${esc(po.id)} · ${esc(po.supplier)} · ${esc(po.status)}${poEta(po) ? " · ETA " + fmtD(poEta(po)) : ""}${poOffers(po.id).length ? " · pre-order created" : ""}</option>`).join("")}</select>`)}</div>
    ${!d.po ? `<p class="small muted" style="margin-bottom:0">Pick an incoming order, then the wines, price, maximum per client, deadline and clients. The portal admin can do the same: both edit the same pre-order.</p>` : `
    <div class="twrap" style="margin-top:12px"><table class="t"><thead><tr><th></th><th>Wine</th><th class="n">Incoming</th><th class="n">Price SGD</th><th class="n">Max / client</th></tr></thead><tbody>
      ${d.lines.map((l, i) => `<tr><td><span class="chk ${l.on ? "on" : ""}" data-act="poTick" data-i="${i}">${l.on ? "✓" : ""}</span></td><td>${wineCell({ sku: l.sku })}</td><td class="n">${num(l.incoming)}</td>
        <td class="n"><input class="inp" style="width:90px" data-in="ofPOLine" data-i="${i}" data-f="price" value="${esc(l.price)}" placeholder="${b2bVis(PM[l.sku]) ? "tier" : "required"}"></td>
        <td class="n"><input class="inp" style="width:70px" data-in="ofPOLine" data-i="${i}" data-f="max" value="${esc(l.max)}" placeholder="${esc(d.max || "free")}"></td></tr>`).join("") || `<tr><td colspan="5" class="empty">No wine of this order is in Compass.</td></tr>`}</tbody></table></div>
    ${d.skipped ? `<p class="small muted">${plural(d.skipped, "line")} without a Compass product left out.</p>` : ""}
    <div class="form g3f" style="margin-top:14px">${fld("Answer before", inp("ofPOF", "closes_at", d.closes_at, `type="date" min="${realToday()}"`))}${fld("Expected arrival (ETA)", inp("ofPOF", "eta", d.eta, `type="date"`))}
      ${fld("Max per client, all wines (empty = free)", inp("ofPOF", "max", d.max, `type="number" min="1"`))}${fld("Note to clients", inp("ofPOF", "note", d.note))}
      ${fld("For", `<select data-in="ofPOF" data-f="audience"><option value="all" ${d.audience === "all" ? "selected" : ""}>Every portal client</option><option value="some" ${d.audience === "some" ? "selected" : ""}>Chosen clients</option></select>`)}</div>
    ${d.audience === "some" ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${clientAccounts().filter(a => a.active !== false || d.emails.includes(a.email)).map(a => `<span class="chip ${d.emails.includes(a.email) ? "on" : ""}" data-act="poWho" data-email="${esc(a.email)}">${esc(a.company || a.email)}</span>`).join("") || `<span class="muted small">No client account loaded.</span>`}</div>` : ""}
    ${d.errs.length ? `<div class="notice err" style="margin-top:12px">${d.errs.slice(0, 8).map(esc).join("<br>")}</div>` : ""}
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn pri" data-act="poPreSave">${has ? "Update the pre-order" : "Create pre-order"}</button></div>`}</div>`;
}

/* ---------- push / pull ---------- */
const OX_MISSING = "offers tables not found on the portal database (003_offers_picks.sql)";
async function oxPush() {
  if (!b2bOn()) return; if (OX.busy) { OX.again = true; return; }
  if (!dirtyCount()) { if (SYNC.offErr) { SYNC.offErr = ""; syncShow(); } return; }
  OX.busy = true; OX.gen++;
  const upsert = async (table, cols, k) => {
    const sent = rowsGet(k).filter(x => x.dirty); if (!sent.length) return;
    await sb(`/rest/v1/${table}?on_conflict=id`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(sent.map(x => Object.fromEntries(cols.map(c => [c, x[c] ?? null])))) });
    const marks = new Set(sent.map(x => x.dirty)); /* a row edited meanwhile keeps its new mark */
    quietSave(k, rowsGet(k).map(x => marks.has(x.dirty) ? Object.assign(x, { dirty: "", synced: true }) : x));
  };
  const forget = (k, id) => { const t = delGet(); t[k] = t[k].filter(x => x !== id); quietSave("b2b_del", t); };
  try {
    await upsert("offers", OFF_COLS, "offers");
    await upsert("picks", PICK_COLS, "picks");
    for (const id of delGet().offers) {
      const q = "id=eq." + encodeURIComponent(id), answered = await sb(`/rest/v1/offer_responses?select=id&offer_id=eq.${encodeURIComponent(id)}`);
      /* an answer may have arrived since it was deleted here: close instead, so it is not lost */
      if (answered && answered.length) await sb("/rest/v1/offers?" + q, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "closed" }) });
      else await sb("/rest/v1/offers?" + q, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      forget("offers", id);
    }
    for (const id of delGet().picks) { await sb("/rest/v1/picks?id=eq." + encodeURIComponent(id), { method: "DELETE", headers: { Prefer: "return=minimal" } }); forget("picks", id); }
    SYNC.offErr = "";
  } catch (e) { SYNC.offErr = e.status === 404 ? OX_MISSING : "Offers and picks not sent: " + e.message; }
  OX.busy = false; OX.gen++; syncShow();
  if (OX.again) { OX.again = false; await oxPush(); }
}
/* what the portal holds (its admin may have added or edited offers and picks); local edits not yet sent win */
function merge(k, remote, cols) {
  const del = new Set(delGet()[k]), mine = rowsGet(k), before = JSON.stringify(mine), R = new Map(remote.map(r => [r.id, r]));
  let out = mine.map(l => { const r = R.get(l.id); R.delete(l.id);
    if (r) return l.dirty ? l : Object.assign({}, l, Object.fromEntries(cols.map(c => [c, r[c] ?? null])), { synced: true, gone: false });
    if (l.dirty || !l.synced) return l;
    return k === "picks" ? null : Object.assign({}, l, { gone: true }); }).filter(Boolean);
  R.forEach(r => { if (!del.has(r.id)) out.push(Object.assign(Object.fromEntries(cols.map(c => [c, r[c] ?? null])), { created_at: r.created_at, synced: true })); });
  if (JSON.stringify(out) === before) return false;
  quietSave(k, out); return true;
}
const respSig = a => JSON.stringify((a || []).map(r => [r.id, r.qty, r.status, r.core_ref || "", r.note || ""]));
async function oxPull() {
  if (!b2bOn() || OX.busy) return false;
  const gen = OX.gen;
  try {
    const [o, p, r] = await Promise.all([sb("/rest/v1/offers?select=*&order=created_at.desc"), sb("/rest/v1/picks?select=*&order=sort"), sb("/rest/v1/offer_responses?select=*&order=created_at.desc")]);
    if (gen !== OX.gen) return false; /* something was sent meanwhile: this read is stale */
    const ch = [merge("offers", o || [], OFF_COLS), merge("picks", p || [], PICK_COLS), respSig(r) !== respSig(B2BS.responses)].some(Boolean);
    B2BS.responses = r || []; OX.err = ""; return ch;
  } catch (e) { OX.err = e.status === 404 ? OX_MISSING : "Offers, answers and picks not read: " + e.message; return false; }
}

/* ---------- answers → GSO orders ---------- */
const docOfAnswer = r => DOCS.all().find(d => d.b2b && d.b2b.kind === "offer" && d.b2b.offer === r.offer_id && d.b2b.email === lc(r.account_email));
/* a pre-ordered wine that Compass does not know yet becomes a product, so that the order has a line */
function offerSku(o) {
  if (o.sku && PM[o.sku]) return o.sku;
  const full = [String(o.producer || "").toUpperCase(), o.name, o.vintage].filter(Boolean).join(" ");
  const sku = o.sku || "PRE-" + slugId(`${o.producer || ""} ${o.name} ${o.vintage || ""} ${o.size_cl || 75}`).toUpperCase();
  if (!PM[sku]) {
    addProduct({ sku, name: full, brand: o.producer || "", cat: "", region: "", vint: o.vintage || "NV", size: o.size_cl || 75, colour: "", ws: +o.price || 0, rt: +o.price || 0, cost: 0, created: today(), by: settings.me });
   
  }
  const same = rowsGet("offers").filter(x => x.id === o.id || (x.kind === "preorder" && x.name === o.name && x.producer === o.producer && x.vintage === o.vintage && x.size_cl === o.size_cl && !x.sku));
  saveRows("offers", same.map(x => Object.assign(x, { sku }))); o.sku = sku;
  return sku;
}
function orderFromAnswer(o, r, a) {
  let cust = custOfAcc(a);
  if (!cust) { cust = String((a && a.company) || r.account_email).trim(); if (!CM[cust]) b2bNewCustomer(cust, a); }
  const sku = offerSku(o), p = PM[sku], label = o.kind === "preorder" ? "B2B pre-order" : "B2B allocation";
  const price = o.price != null ? +o.price : tierPrice(p, a) || lastPrice(cust, sku);
  let msg = `${label} #${r.id} · ${(a && a.company) || ""} (${r.account_email})${o.campName ? " · " + o.campName : ""}${o.eta ? " · ETA " + fmtD(o.eta) : ""}${r.note ? "\nNote: " + r.note : ""}`;
  const left = p.avail || 0;
  if (o.kind === "allocation" && r.qty > left) msg += `\nCheck stock ${sku}: ${r.qty} accepted, ${Math.max(0, left)} available`;
  const d = newDoc({ kind: "order", customer: cust, lines: [{ sku, qty: +r.qty, price, comment: label }], ref: (o.kind === "preorder" ? "B2B-P" : "B2B-A") + r.id, source: label, note: r.note || "", message: msg });
  d.b2b = { kind: "offer", id: r.id, offer: o.id, email: lc(r.account_email), at: new Date().toISOString() }; d.delivery = d.delivery || "";
  DOCS.upsert(d);
  if (linkable(a) && sameName(a, cust)) b2bLink(a.email, cust, true);
  return d;
}
const patchAnswer = (r, body, extra = "") => sb(`/rest/v1/offer_responses?id=eq.${encodeURIComponent(r.id)}${extra}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) })
  .then(x => { if (x && x.length) Object.assign(r, body); return x; });
async function oxAnswers() {
  if (OX.answering || !b2bOn() || !B2BS.accounts || !B2BS.responses) return 0;
  OX.answering = true; let n = 0;
  try {
    for (const r of B2BS.responses.filter(r => r.status === "received").reverse()) {
      const o = OFFERS.get(r.offer_id); if (!o) continue;
      let d = docOfAnswer(r);
      if (!(r.qty > 0)) { /* declined; if the order was made but not yet confirmed to the portal, cancel it */
        if (d && d.status === "Authorised") { d.status = "Cancelled"; logDoc(d, "Declined on the portal"); DOCS.upsert(d); resetStats(); }
        continue; }
      if (!d) { d = orderFromAnswer(o, r, accOf(r.account_email)); n++; }
      else if (d.status === "Authorised" && d.lines.length === 1 && d.lines[0].qty !== +r.qty) { d.lines[0].qty = +r.qty; logDoc(d, `Quantity changed on the portal to ${r.qty}`); DOCS.upsert(d); resetStats(); }
      /* only if the answer is still the one the order was made from */
      try { await patchAnswer(r, d.status === "Cancelled" ? { status: "cancelled", core_ref: d.orderNo } : { status: "confirmed", core_ref: d.orderNo }, `&status=eq.received&qty=eq.${+r.qty}`); }
      catch (e) { SYNC.offErr = "Answer not confirmed: " + e.message; }
    }
  } finally { OX.answering = false; }
  if (n) { toast(`${plural(n, "order")} created from portal answers`); renderNav(cur.view); if (cur.view === "b2b" && !pageBusy()) rerender(); }
  return n;
}
async function oxStatuses() { /* a cancelled GSO order shows as cancelled on the portal */
  if (!b2bOn() || !B2BS.responses) return;
  for (const d of DOCS.all().filter(d => d.b2b && d.b2b.kind === "offer")) {
    const r = B2BS.responses.find(r => r.offer_id === d.b2b.offer && lc(r.account_email) === d.b2b.email); if (!r || r.status === "received") continue;
    const st = d.status === "Cancelled" || d.status === "Lost" ? "cancelled" : "confirmed";
    if (r.status === st && r.core_ref === d.orderNo) continue;
    try { await patchAnswer(r, { status: st, core_ref: d.orderNo }); } catch { return; }
  }
}

Object.assign(B2BX, {
  push: () => oxPush(),
  statuses: () => oxStatuses(),
  async refresh() { if (!b2bOn()) return; await oxPush(); await oxPull(); if (OX.err) B2BS.err = (B2BS.err ? B2BS.err + " · " : "") + OX.err; await oxAnswers(); },
  async poll() { if (!b2bOn()) return; await oxPush(); const ch = await oxPull(); await oxAnswers(); await oxStatuses(); if (ch && cur.view === "b2b" && !pageBusy()) rerender(); },
  reset() { B2BS.responses = null; SYNC.offErr = ""; },
  tabs: () => [["alloc", "Allocations", rowsGet("offers").filter(o => o.kind === "allocation" && o.status === "open").length || null],
    ["preorders", "Pre-orders", new Set(rowsGet("offers").filter(o => o.kind === "preorder" && o.status === "open").map(campOf)).size || null],
    ["picks", "Alex's Pick", rowsGet("picks").length || null]],
  body: tab => tab === "alloc" ? vAlloc() : tab === "preorders" ? vPre() : tab === "picks" ? vPicks() : "",
});

/* ---------- pages ---------- */
const AL = { rows: null, err: "", text: "", matrix: false, defaults: { closes_at: "", note: "" }, src: "" };
const SPLIT = { sku: "", total: "", price: "", closes_at: "", note: "", list: null };
const PK = { sku: "", email: "", note: "", sort: "" };
const needAccounts = () => !b2bOn() ? `<div class="notice">Sign in on the Connection tab: client names are matched against the portal accounts, and nothing reaches clients until you do.</div>`
  : !B2BS.accounts ? `<div class="notice">Portal accounts are loading…</div>` : !clientAccounts().length ? `<div class="notice">The portal has no client account yet: allocations need one per client.</div>` : "";
const FIT = "grid-template-columns:repeat(auto-fit,minmax(150px,1fr))";
const fld = (label, input) => `<label>${label}${input}</label>`;
const inp = (h, f, val, extra = "") => `<input data-in="${h}" data-f="${f}" value="${esc(val)}" ${extra}>`;
const wineCell = o => o.sku && PM[o.sku] ? `${plink(o.sku)}<div class="small muted">${esc(o.sku)}</div>` : `${esc([o.producer, o.name, o.vintage].filter(Boolean).join(" "))}<div class="small muted">${o.size_cl || 75} cl · not in Compass stock yet</div>`;
const respBadge = (o, r) => !r ? badge("no answer", "") : !(r.qty > 0) ? badge("declined", "r") : r.status === "confirmed" ? badge(`accepted ${r.qty}`, "g") : r.status === "cancelled" ? badge(`cancelled ${r.qty}`, "") : badge(`accepted ${r.qty} · order pending`, "a");
const refLink = r => { if (!r || !r.core_ref) return ""; const d = DOCS.all().find(d => d.orderNo === r.core_ref); return d ? dlink(localRow(d)) : esc(r.core_ref); };
const syncBadge = o => o.gone ? badge("removed on portal", "r") : o.dirty || !o.synced ? badge(b2bOn() ? "sending…" : "not sent", "a") : "";
const stateBadge = o => o.status === "closed" ? badge("closed", "") : o.closes_at && o.closes_at < realToday() ? badge("deadline passed", "a") : badge("open", "b");
const offerActions = (o, answered) => `${o.status === "open" ? `<button class="btn sm" data-act="ofClose" data-id="${esc(o.id)}">Close</button>` : `<button class="btn sm" data-act="ofOpen" data-id="${esc(o.id)}">Reopen</button>`} ${answered ? "" : `<button class="btn sm danger" data-act="ofDel" data-id="${esc(o.id)}">Delete</button>`}`;

function vPreviewAlloc() {
  if (AL.err) return `<div class="notice err">${esc(AL.err)}</div>`;
  if (!AL.rows) return "";
  const ok = AL.rows.filter(l => !l.errs.length), bad = AL.rows.length - ok.length;
  return `<div class="card"><h3>Preview${AL.src ? " · " + esc(AL.src) : ""} <span class="r">${AL.matrix ? "matrix layout · " : ""}${plural(ok.length, "line")} ready${bad ? " · " + bad + " with errors" : ""}</span></h3>
    ${table("ofprev", [{ k: "line", l: "Row", n: 1 }, { k: "client", l: "Client", f: l => `${esc(l.label || l.client)}${l.email ? `<div class="small muted">${esc(l.email)}</div>` : ""}` }, { k: "sku", l: "Wine", f: l => PM[l.sku] ? wineCell({ sku: l.sku }) : esc(l.sku) },
      { k: "qty", l: "Bottles", n: 1, f: l => esc(Number.isNaN(l.qty) ? "?" : l.qty ?? "") }, { k: "price", l: "Price", n: 1, f: l => l.price != null ? money(l.price, 2) : `<span class="muted small">tier price</span>` }, { k: "closes_at", l: "Deadline", f: l => fmtD(l.closes_at) }, { k: "note", l: "Note" },
      { k: "errs", l: "Check", s: l => l.errs.length ? 2 : l.warns.length ? 1 : 0, f: l => l.errs.map(e => badge(e, "r")).join(" ") + l.warns.map(e => badge(e, "a")).join(" ") || badge("ok", "g") }], AL.rows, { sort: "errs", dir: -1, all: 1 })}
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri" data-act="ofCreate" ${ok.length ? "" : "disabled"}>Create ${plural(ok.length, "offer")}${bad ? " (skip the errors)" : ""}</button><button class="btn" data-act="ofDiscard">Discard</button></div></div>`;
}
function vSplit() {
  const L = SPLIT.list, p = PM[SPLIT.sku];
  const given = L ? sum(L, x => x.qty) : 0;
  return `<div class="card"><h3>Without Excel: split a wine between its buyers</h3>
    <div class="form" style="${FIT}">${fld("Wine", `<input id="spWine" data-pick="wine" autocomplete="off" value="${esc(p ? p.sku + " — " + p.name : "")}" placeholder="Search a wine">`)}${fld("Bottles to share", `<input id="spTotal" type="number" min="1" value="${esc(SPLIT.total)}">`)}
      <div style="align-self:end"><button class="btn" data-act="ofSplit">Suggest a split</button></div></div>
    ${L ? `<p class="small muted">${esc(p.name)} · ${num(Math.max(0, p.avail || 0))} btl available. Buyers of this wine or of ${esc(p.brand || "the domain")}, suggested in proportion to what they bought (this wine counts triple). Edit freely.</p>
      <div class="twrap"><table class="t"><thead><tr><th>Client</th><th class="n">This wine</th><th class="n">Domain</th><th>Last order</th><th>Portal account</th><th class="n">Offer</th></tr></thead><tbody>
      ${L.map((x, i) => `<tr><td>${x.customer && CM[x.customer] ? clink(x.customer) : esc(x.customer)}</td><td class="n">${x.wine ? num(x.wine) : ""}</td><td class="n">${x.domain ? num(x.domain) : ""}</td><td class="nw">${fmtD(x.last)}</td><td>${x.email ? esc(x.email) : badge("none", "r")}</td>
        <td class="n">${x.email ? `<input class="inp" style="width:80px" type="number" min="0" data-in="ofSplitQty" data-i="${i}" value="${x.qty || ""}">` : ""}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">Nobody has bought this wine or this domain yet. Add a client below.</td></tr>`}</tbody></table></div>
      <div class="form" style="margin-top:10px;${FIT}">${fld("Add another portal client", `<select data-in="ofSplitAdd"><option value="">—</option>${clientAccounts().filter(a => a.active !== false && !L.some(x => lc(x.email) === lc(a.email))).map(a => `<option value="${esc(a.email)}">${esc(a.company || a.email)}</option>`).join("")}</select>`)}
        ${fld("Price per bottle (empty = tier price)", inp("ofSplitF", "price", SPLIT.price))}${fld("Deadline", inp("ofSplitF", "closes_at", SPLIT.closes_at, `type="date" min="${realToday()}"`))}
        ${fld("Note to the client", inp("ofSplitF", "note", SPLIT.note))}</div>
      <p class="small"><b id="spSum">${num(given)}</b> of ${num(+SPLIT.total || 0)} bottles allotted</p>
      <button class="btn pri" data-act="ofSplitCreate">Create the offers</button>` : ""}</div>`;
}
function vAlloc() {
  const offers = rowsGet("offers").filter(o => o.kind === "allocation"), R = B2BS.responses || [];
  const rows = offers.map(o => { const r = R.find(r => r.offer_id === o.id); return Object.assign({}, o, { r, client: accLabel(o.account_email), wine: o.sku && PM[o.sku] ? PM[o.sku].name : o.name, ans: !r ? 0 : r.qty > 0 ? 2 : 1 }); });
  return `${needAccounts()}<div class="grid mb" style="grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr))"><div class="card"><h3>Import from Excel <span class="r"><a data-act="ofTemplate">Download template</a></span></h3>
      <label class="drop" style="display:block"><input type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt" data-in="ofFile" data-f="alloc" style="display:none">Drop an .xlsx or .csv file here, or click to choose</label>
      <textarea class="big" id="ofPaste" style="min-height:96px;margin-top:10px" data-in="ofText" placeholder="…or paste cells straight from Excel, header row included">${esc(AL.text)}</textarea>
      <div class="form" style="margin-top:8px">${fld("Deadline when the file has none", inp("ofDef", "closes_at", AL.defaults.closes_at, `type="date" min="${realToday()}"`))}${fld("Note when the file has none", inp("ofDef", "note", AL.defaults.note))}</div>
      <button class="btn pri" style="margin-top:10px" data-act="ofPreview">Preview pasted cells</button>
      <p class="small muted" style="margin-bottom:0">Columns: Client (Compass name or portal email), SKU, Quantity, then optionally Price, Deadline, Note. Or one row per wine and one column per client.</p></div>
    ${vSplit()}</div>${vPreviewAlloc()}
  <div class="card"><h3>Offers and answers <span class="r">${plural(rows.filter(o => o.status === "open").length, "open offer")}</span></h3>
    ${table("ofal", [{ k: "client", l: "Client", f: o => `${esc(o.client)}<div class="small muted">${esc(o.account_email || "")}</div>` }, { k: "wine", l: "Wine", f: wineCell },
      { k: "qty", l: "Offered", n: 1 }, { k: "price", l: "Price", n: 1, f: o => o.price != null ? money(o.price, 2) : `<span class="muted small">tier</span>` }, { k: "closes_at", l: "Deadline", f: o => fmtD(o.closes_at) },
      { k: "status", l: "Offer", f: o => `${stateBadge(o)} ${syncBadge(o)}` }, { k: "ans", l: "Answer", f: o => `${respBadge(o, o.r)}${o.r && o.r.note ? `<div class="small muted">${esc(o.r.note)}</div>` : ""}` },
      { k: "ref", l: "Order", sort: false, f: o => refLink(o.r) }, { k: "x", l: "", sort: false, f: o => offerActions(o, !!o.r) }], rows, { sort: null, empty: "No allocation offered yet." })}</div>`;
}
function vPre() {
  const d = PRE, errs = d.errs, R = B2BS.responses || [], mode = ui("b2b").pre || "po";
  const camps = Object.values(groupBy(rowsGet("offers").filter(o => o.kind === "preorder"), campOf));
  const li = (l, i) => { const p = PM[l.sku];
    const txt = (f, w) => p ? esc(l[f]) : `<input class="inp" style="width:${w}px" data-in="ofLine" data-i="${i}" data-f="${f}" value="${esc(l[f])}">`;
    return `<tr><td>${txt("producer", 150)}</td><td>${p ? plink(l.sku) : txt("name", 190)}${l.incoming ? `<div class="small muted">${num(l.incoming)} btl incoming</div>` : ""}${!p && l.sku ? `<div class="small muted">${esc(l.sku)} (new)</div>` : ""}</td>
      <td>${txt("vintage", 60)}</td><td class="n">${txt("size_cl", 60)}</td><td class="n"><input class="inp" style="width:90px" data-in="ofLine" data-i="${i}" data-f="price" value="${esc(l.price)}" placeholder="${p && b2bVis(p) ? "tier" : "required"}"></td>
      <td class="n"><input class="inp" style="width:70px" data-in="ofLine" data-i="${i}" data-f="max" value="${esc(l.max)}" placeholder="${esc(d.max || "free")}"></td><td><button class="btn sm danger" data-act="ofLineDel" data-i="${i}">×</button></td></tr>`; };
  const tools = `<div style="display:flex;gap:6px;margin-bottom:12px">${chips("b2b", "pre", [["po", "From a purchase order"], ["hand", "By hand or Excel"]])}</div>`;
  ui("b2b").pre = mode;
  const hand = `<div class="card"><h3>New pre-order campaign <span class="r"><a data-act="ofPreTemplate">Download template</a></span></h3>
    <div class="form g3f">${products.some(p => p.incoming > 0 && p.isWine) ? fld("From the Cin7 snapshot", `<select data-in="ofSource"><option value="">—</option><option value="snap">Wines on order or in transit</option></select>`) : ""}
      ${fld("Add a catalogue wine", `<input data-pick="wine" autocomplete="off" data-in="ofAddWine" placeholder="Search a wine">`)}
      ${fld("Import Excel / CSV", `<input type="file" accept=".xlsx,.xlsm,.csv,.tsv,.txt" data-in="ofFile" data-f="pre">`)}</div>
    <details style="margin-top:8px"><summary class="small muted" style="cursor:pointer">Paste cells from Excel instead</summary><textarea class="big" id="ofPrePaste" style="min-height:90px;margin-top:8px" data-in="ofPreText" placeholder="Producer, Wine, Vintage, Size, Price, SKU (optional), Max per client, ETA, Deadline, Client (optional), Note">${esc(d.paste || "")}</textarea><button class="btn sm" data-act="ofPrePaste">Read the cells</button></details>
    <div class="twrap" style="margin-top:12px"><table class="t"><thead><tr><th>Producer</th><th>Wine</th><th>Vintage</th><th class="n">cl</th><th class="n">Price SGD</th><th class="n">Max / client</th><th></th></tr></thead><tbody>${d.lines.map(li).join("") || `<tr><td colspan="7" class="empty">No wine yet: pick incoming stock, a catalogue wine, a file, or a blank line.</td></tr>`}</tbody></table></div>
    <button class="btn sm" style="margin-top:8px" data-act="ofBlank">+ Wine not in the catalogue</button>
    <div class="form g3f" style="margin-top:14px">${fld("Campaign name (internal)", inp("ofPre", "title", d.title, `placeholder="e.g. Burgundy 2024, spring container"`))}${fld("Expected arrival (ETA)", inp("ofPre", "eta", d.eta, `type="date"`))}${fld("Answer before", inp("ofPre", "closes_at", d.closes_at, `type="date" min="${realToday()}"`))}
      ${fld("Max per client, all wines (empty = free)", inp("ofPre", "max", d.max, `type="number" min="1"`))}${fld("Note to clients", inp("ofPre", "note", d.note))}
      ${fld("For", `<select data-in="ofPre" data-f="audience"><option value="all" ${d.audience === "all" ? "selected" : ""}>Every portal client</option><option value="some" ${d.audience === "some" ? "selected" : ""}>Chosen clients</option></select>`)}</div>
    ${d.audience === "some" ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${clientAccounts().filter(a => a.active !== false).map(a => `<span class="chip ${d.emails.includes(a.email) ? "on" : ""}" data-act="ofWho" data-email="${esc(a.email)}">${esc(a.company || a.email)}</span>`).join("") || `<span class="muted small">No client account loaded.</span>`}</div>` : ""}
    ${errs.length ? `<div class="notice err" style="margin-top:12px">${errs.slice(0, 8).map(esc).join("<br>")}${errs.length > 8 ? `<br>… ${errs.length - 8} more` : ""}</div>` : ""}
    <div style="display:flex;gap:8px;margin-top:12px"><button class="btn pri" data-act="ofPreCreate" ${d.lines.length ? "" : "disabled"}>Create campaign</button><button class="btn" data-act="ofPreReset">Clear</button></div></div>`;
  return `${needAccounts()}${tools}${mode === "po" ? vPO() : hand}
  ${camps.map(list => { const f = list[0], ids = new Set(list.map(o => o.id)), ans = R.filter(r => ids.has(r.offer_id)), isOpen = list.some(o => o.status === "open");
    const wines = Object.values(groupBy(list, o => [o.producer, o.name, o.vintage, o.size_cl].join("|")));
    return `<div class="card"><h3>${esc(f.campName || (/^po-/.test(campOf(f)) ? "Pre-order · " + campOf(f).slice(3) : f.name))} ${isOpen ? stateBadge(Object.assign({}, f, { status: "open" })) : badge("closed", "")} ${syncBadge(list.find(o => o.dirty || o.gone) || f)}
      <span class="r">${f.account_email ? plural(new Set(list.map(o => o.account_email)).size, "client") : "everyone"}${f.eta ? " · ETA " + fmtD(f.eta) : ""}${f.closes_at ? " · before " + fmtD(f.closes_at) : ""} <button class="btn sm" data-act="ofCamp" data-c="${esc(campOf(f))}" data-s="${isOpen ? "closed" : "open"}">${isOpen ? "Close" : "Reopen"}</button>${ans.length ? "" : ` <button class="btn sm danger" data-act="ofCampDel" data-c="${esc(campOf(f))}">Delete</button>`}${/^po-/.test(campOf(f)) && openPOs().some(p => "po-" + p.id === campOf(f)) ? ` <button class="btn sm" data-act="poPreorder" data-id="${esc(campOf(f).slice(3))}">Edit</button>` : ""}</span></h3>
      <div class="twrap"><table class="t"><thead><tr><th>Wine</th><th class="n">Price</th><th class="n">Max</th><th class="n">Ordered</th><th>Answers</th></tr></thead><tbody>${wines.map(w => { const o = w[0], mine = ans.filter(r => w.some(x => x.id === r.offer_id));
        return `<tr><td>${wineCell(o)}</td><td class="n">${o.price != null ? money(o.price, 2) : "tier"}</td><td class="n">${o.qty || "free"}</td><td class="n">${num(sum(mine.filter(r => r.status !== "cancelled"), r => r.qty))}</td>
          <td>${mine.map(r => `<div>${esc(accLabel(r.account_email))} ${respBadge(o, r)} ${refLink(r)}${r.note ? ` <span class="small muted">${esc(r.note)}</span>` : ""}</div>`).join("") || `<span class="muted small">none yet</span>`}</td></tr>`; }).join("")}</tbody></table></div></div>`;
  }).join("") || `<div class="card empty">No pre-order campaign yet.</div>`}`;
}
function vPicks() {
  const list = rowsGet("picks").slice().sort((a, b) => (a.account_email ? 1 : 0) - (b.account_email ? 1 : 0) || String(a.account_email || "").localeCompare(String(b.account_email || "")) || (a.sort ?? 999) - (b.sort ?? 999));
  const p = PM[PK.sku];
  return `<div class="card"><h3>Add a pick</h3><div class="form g3f">${fld("Wine", `<input id="pkWine" data-pick="wine" autocomplete="off" data-in="ofPkF" data-f="sku" value="${esc(p ? p.sku + " — " + p.name : "")}" placeholder="Search a wine">`)}
      ${fld("For", `<select data-in="ofPkF" data-f="email"><option value="">Every client</option>${clientAccounts().map(a => `<option value="${esc(a.email)}" ${PK.email === a.email ? "selected" : ""}>${esc(a.company || a.email)}</option>`).join("")}</select>`)}
      ${fld("Order (1 = first)", inp("ofPkF", "sort", PK.sort, `type="number" min="1" placeholder="last"`))}<label class="full">Your comment<textarea rows="2" data-in="ofPkF" data-f="note" placeholder="Why this wine, when to drink it…">${esc(PK.note)}</textarea></label></div>
    <button class="btn pri" style="margin-top:10px" data-act="pkAdd">Add to Alex's Pick</button></div>
  <div class="card"><h3>Alex's Pick <span class="r">${plural(list.length, "pick")} · a client sees their own first</span></h3>
    <div class="twrap"><table class="t"><thead><tr><th>For</th><th>Order</th><th>Wine</th><th>Comment</th><th></th></tr></thead><tbody>${list.map(x => `<tr><td>${esc(accLabel(x.account_email))}</td>
      <td><input class="inp" style="width:64px" type="number" data-in="pkEdit" data-id="${esc(x.id)}" data-f="sort" value="${esc(x.sort ?? "")}"></td>
      <td>${PM[x.sku] ? plink(x.sku) : esc(x.sku)}${PM[x.sku] && !b2bVis(PM[x.sku]) ? " " + badge("not on the portal", "r") : ""} ${x.dirty || !x.synced ? badge(b2bOn() ? "sending…" : "not sent", "a") : ""}</td>
      <td style="width:45%"><textarea class="inp" rows="2" style="width:100%" data-in="pkEdit" data-id="${esc(x.id)}" data-f="note">${esc(x.note || "")}</textarea></td>
      <td><button class="btn sm danger" data-act="pkDel" data-id="${esc(x.id)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5" class="empty">No pick yet.</td></tr>`}</tbody></table></div></div>`;
}

/* ---------- actions ---------- */
function previewRows(rows, src) {
  const r = parseAllocations(rows, AL.defaults);
  Object.assign(AL, { rows: r.err ? null : r.lines, err: r.err || "", matrix: !!r.matrix, src, raw: rows });
  rerender();
}
function loadPre(rows) {
  const r = parsePreorders(rows);
  if (r.err) { PRE.errs = [r.err]; rerender(); return; }
  PRE.lines = PRE.lines.concat(r.lines); PRE.eta = PRE.eta || r.eta; PRE.closes_at = PRE.closes_at || r.closes_at; PRE.note = PRE.note || r.note;
  if (r.emails.length) { PRE.audience = "some"; PRE.emails = [...new Set([...PRE.emails, ...r.emails])]; }
  PRE.errs = r.bad; toast(plural(r.lines.length, "wine") + " read"); rerender();
}
const signedToast = what => toast(b2bOn() ? `${what} · sending to the portal` : `${what} · saved here, sent once you sign in`);
const setStatus = (list, status) => { saveRows("offers", list.map(o => Object.assign(o, { status }))); oxPush().then(rerender); rerender(); };
async function deleteOffers(ids) {
  if (b2bOn()) {
    try { const r = await sb(`/rest/v1/offer_responses?select=id&offer_id=in.(${ids.map(encodeURIComponent).join(",")})`); if (r && r.length) { toast("A client has answered meanwhile: close it instead"); await oxPull(); rerender(); return; } }
    catch (e) { toast("Not deleted: " + e.message); return; }
  }
  removeRows("offers", ids); await oxPush(); rerender();
}
Object.assign(ACT, {
  ofTemplate() { const d = addDays(realToday(), 14), w = products.filter(p => p.isWine && b2bVis(p) && p.avail > 0).slice(0, 2), c = clientAccounts()[0];
    saveFile("Compass-allocations-template.csv", csv([["Client", "SKU", "Quantity", "Price", "Deadline", "Note"], [c ? c.core_customer || c.company : "Customer name", w[0]?.sku || "SKU", 6, "", d, "Example line: replace"], [c ? c.email : "buyer@example.com", w[1]?.sku || "SKU", 12, "", d, ""]])); },
  ofPreTemplate() { saveFile("Compass-preorders-template.csv", csv([["Producer", "Wine", "Vintage", "Size", "Price", "SKU", "Max per client", "ETA", "Deadline", "Client", "Note"], ["Domaine Example", "Bourgogne Blanc", "2025", "75", 48, "", 12, addDays(realToday(), 120), addDays(realToday(), 21), "", "Example line: replace"]])); },
  ofPreview() { const t = $("#ofPaste").value; if (!t.trim()) { toast("Paste the cells first"); return; } AL.text = t; previewRows(readDelimited(t), "pasted cells"); },
  ofDiscard() { Object.assign(AL, { rows: null, err: "", text: "", src: "", raw: null }); rerender(); },
  ofCreate() {
    const lines = parseAllocations(AL.raw, AL.defaults).lines; /* check again: stock and offers may have changed */
    const out = createAllocations(lines); if (!out.length) { toast("Nothing valid to create"); rerender(); return; }
    Object.assign(AL, { rows: null, err: "", text: "", src: "", raw: null }); signedToast(plural(out.length, "offer") + " created"); oxPush().then(rerender); rerender();
  },
  ofSplit() {
    const sku = skuFromInput($("#spWine").value), total = +$("#spTotal").value;
    if (!sku) { toast("Choose a wine"); return; } if (!(Number.isInteger(total) && total > 0)) { toast("How many bottles?"); return; }
    Object.assign(SPLIT, { sku, total, list: suggestSplit(splitCandidates(sku), total) }); rerender();
  },
  ofSplitCreate() {
    const chosen = SPLIT.list.filter(x => x.qty > 0 && x.email); if (!chosen.length) { toast("Give at least one client a quantity"); return; }
    const given = sum(chosen, x => x.qty); if (given > SPLIT.total && !confirm(`${given} bottles allotted for ${SPLIT.total} to share. Create anyway?`)) return;
    const lines = checkAllocations(chosen.map((x, i) => ({ line: i + 1, client: x.email, sku: SPLIT.sku, qty: x.qty, price: SPLIT.price, closes_at: SPLIT.closes_at, note: SPLIT.note })));
    const bad = lines.find(l => l.errs.length); if (bad) { toast(`${bad.client}: ${bad.errs[0]}`); return; }
    const rep = lines.filter(l => l.replace).length; if (rep && !confirm(`${rep} of these clients already have an open offer of this wine: replace it?`)) return;
    createAllocations(lines); Object.assign(SPLIT, { sku: "", total: "", price: "", note: "", list: null }); signedToast(plural(lines.length, "offer") + " created"); oxPush().then(rerender); rerender();
  },
  ofClose(el) { const o = OFFERS.get(el.dataset.id); if (o) setStatus([o], "closed"); },
  ofOpen(el) { const o = OFFERS.get(el.dataset.id); if (o) setStatus([o], "open"); },
  ofDel(el) { if (confirm("Delete this offer? The client will no longer see it.")) deleteOffers([el.dataset.id]); },
  ofCamp(el) { setStatus(rowsGet("offers").filter(o => campOf(o) === el.dataset.c), el.dataset.s); },
  ofCampDel(el) { if (confirm("Delete this campaign?")) deleteOffers(rowsGet("offers").filter(o => campOf(o) === el.dataset.c).map(o => o.id)); },
  ofPrePaste() { const t = $("#ofPrePaste").value; if (!t.trim()) { toast("Paste the cells first"); return; } loadPre(readDelimited(t)); },
  ofBlank() { PRE.lines.push(blankLine()); rerender(); },
  ofLineDel(el) { PRE.lines.splice(+el.dataset.i, 1); PRE.errs = []; rerender(); },
  ofWho(el) { const e = el.dataset.email; PRE.emails = PRE.emails.includes(e) ? PRE.emails.filter(x => x !== e) : [...PRE.emails, e]; rerender(); },
  ofPreReset() { PRE = newDraft(); rerender(); },
  ofPreCreate() {
    PRE.errs = checkCampaign(PRE); if (PRE.errs.length) { rerender(); return; }
    const out = createCampaign(PRE); PRE = newDraft(); signedToast(plural(out.length, "pre-order offer") + " created"); oxPush().then(rerender); rerender();
  },
  poPreorder(el) {
    loadPOD(el.dataset.id); if (!POD.po) return; const u = ui("b2b", { tab: "preorders", show: "visible", q: "" }); u.tab = "preorders"; u.pre = "po";
    if (cur.view === "b2b") { rerender(); window.scrollTo(0, 0); } else location.hash = "#/b2b";
  },
  poTick(el) { const l = POD.lines[+el.dataset.i]; l.on = !l.on; rerender(); },
  poWho(el) { const e = el.dataset.email; POD.emails = POD.emails.includes(e) ? POD.emails.filter(x => x !== e) : [...POD.emails, e]; rerender(); },
  poPreSave() {
    const lines = POD.lines.filter(l => l.on).map(l => Object.assign(offerFromWine(l.sku), { price: l.price, max: l.max }));
    POD.errs = checkCampaign(Object.assign({}, POD, { lines })); if (POD.errs.length) { rerender(); return; }
    const { dropped } = poPlan(POD);
    if (dropped.length && !confirm(`${dropped.length} offer(s) of this pre-order are no longer selected: withdraw them? (answered ones are closed, not deleted)`)) return;
    const out = savePO(POD); loadPOD(POD.po); signedToast(`Pre-order saved · ${plural(out.length, "offer")}`); oxPush().then(rerender); rerender();
  },
  pkAdd() {
    const p = PM[PK.sku]; if (!p) { toast("Choose a wine"); return; }
    if (rowsGet("picks").some(x => x.sku === p.sku && (x.account_email || "") === PK.email)) { toast("Already picked for them"); return; }
    if (!b2bVis(p)) { if (!confirm(`${p.name} is not on the portal. Tick it visible so the pick can be shown?`)) return; PMETA.set(p.sku, { b2b: true }); }
    const peers = rowsGet("picks").filter(x => (x.account_email || "") === PK.email);
    saveRows("picks", [{ id: oxId("pick"), account_email: PK.email || null, sku: p.sku, note: PK.note.trim() || null, sort: +PK.sort || Math.max(0, ...peers.map(x => x.sort || 0)) + 1, created_at: new Date().toISOString() }]);
    Object.assign(PK, { sku: "", note: "", sort: "" }); signedToast("Pick added"); oxPush().then(rerender); rerender();
  },
  pkDel(el) { removeRows("picks", [el.dataset.id]); oxPush().then(rerender); rerender(); },
});
Object.assign(INP, {
  ofFile(el) { const f = el.files && el.files[0]; if (!f) return; const kind = el.dataset.f; el.value = "";
    readFile(f).then(rows => kind === "pre" ? loadPre(rows) : previewRows(rows, f.name))
      .catch(e => { if (kind === "pre") PRE.errs = [e.message]; else Object.assign(AL, { rows: null, err: e.message }); rerender(); }); },
  ofText(el) { AL.text = el.value; },
  ofPreText(el) { PRE.paste = el.value; },
  ofDef(el) { AL.defaults[el.dataset.f] = el.value; if (AL.rows && AL.raw) previewRows(AL.raw, AL.src); },
  ofSplitQty(el) { SPLIT.list[+el.dataset.i].qty = Math.max(0, Math.floor(+el.value || 0)); $("#spSum").textContent = num(sum(SPLIT.list, x => x.qty)); },
  ofSplitF(el) { SPLIT[el.dataset.f] = el.value; },
  ofSplitAdd(el) { const a = accOf(el.value); if (!a) return; SPLIT.list.push({ customer: custOfAcc(a) || a.company || a.email, wine: 0, domain: 0, last: "", email: a.email, weight: 0, qty: 0 }); rerender(); },
  ofSource(el) { if (!el.value) return; const lines = snapshotLines(); if (lines.length > 40 && !confirm(`Add ${lines.length} wines to the campaign?`)) { el.value = ""; return; } PRE.lines = PRE.lines.concat(lines.filter(l => !PRE.lines.some(x => x.sku === l.sku))); PRE.title = PRE.title || "Incoming wines"; PRE.errs = []; rerender(); },
  ofPO(el) { loadPOD(el.value); rerender(); },
  ofPOLine(el) { const l = POD.lines && POD.lines[+el.dataset.i]; if (l) l[el.dataset.f] = el.value.trim(); },
  ofPOF(el) { POD[el.dataset.f] = el.value; if (el.dataset.f === "audience" || el.dataset.f === "max") rerender(); },
  ofAddWine(el) { const sku = skuFromInput(el.value); if (!sku) { if (el.value) toast("Wine not found"); return; } el.value = ""; if (!PRE.lines.some(l => l.sku === sku)) PRE.lines.push(preLine(sku)); rerender(); },
  ofLine(el) { const l = PRE.lines[+el.dataset.i]; if (l) l[el.dataset.f] = el.value.trim(); },
  ofPre(el) { PRE[el.dataset.f] = el.value; if (el.dataset.f === "audience" || el.dataset.f === "max") rerender(); },
  ofPkF(el) { PK[el.dataset.f] = el.dataset.f === "sku" ? skuFromInput(el.value) : el.value; },
  pkEdit(el) { const x = PICKS.get(el.dataset.id); if (!x) return; x[el.dataset.f] = el.dataset.f === "sort" ? (el.value === "" ? null : Math.round(+el.value)) : el.value.trim() || null; saveRows("picks", [x]); oxPush(); },
});
if (cur.view === "b2b") rerender();
