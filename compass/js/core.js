/* Compass v4 (formerly Galiena Core) — core: utils, storage, data model, shared UI.
   Everything created here stays in this browser (localStorage). Nothing is written back to Cin7. */
"use strict";
const DB = window.DB;
const ASOF = DB.asOf, FROM = DB.from, WEEK0 = DB.week0, NW = 6;
const CO = DB.CO;

/* ---------- utils ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n, d = 0) => (n < 0 ? "-$" : "$") + Math.abs(Number(n) || 0).toLocaleString("en-SG", { minimumFractionDigits: d, maximumFractionDigits: d });
const sgd = n => "SGD " + (Number(n) || 0).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n, d = 0) => (Number(n) || 0).toLocaleString("en-SG", { maximumFractionDigits: d });
const fmtD = d => d ? new Date(String(d).slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "";
const fmtDs = d => d ? new Date(String(d).slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "";
const dmy = d => d ? String(d).slice(0, 10).split("-").reverse().join("/") : "";
const dayDiff = (a, b) => Math.round((new Date(String(b).slice(0, 10)) - new Date(String(a).slice(0, 10))) / 864e5);
const addDays = (d, n) => { const x = new Date(String(d).slice(0, 10) + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const today = () => ASOF; /* the demo lives on the snapshot date */
const uid = p => p + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 5);
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const sum = (a, f = x => x) => a.reduce((t, x) => t + (Number(f(x)) || 0), 0);
const by = (f, dir = 1) => (a, b) => { const x = f(a), y = f(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; };
const groupBy = (a, f) => a.reduce((m, x) => ((m[f(x)] ||= []).push(x), m), {});
const initials = s => String(s || "").replace(/\b(pte|ltd|the|llp|private|limited)\b/gi, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "·";
const plural = (n, w) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;

const LS = window.COMPASS_LS || (() => { try { localStorage.setItem("g3__t", "1"); localStorage.removeItem("g3__t"); return localStorage; }
  catch { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, get length() { return Object.keys(m).length; }, key: i => Object.keys(m)[i] }; } })();
const STOCK = { apply: null };
const store = {
  get(k, d) { try { const v = LS.getItem("g3_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { LS.setItem("g3_" + k, JSON.stringify(v)); if ((k === "docs" || k === "pos") && STOCK.apply) STOCK.apply(); },
};
const coll = name => ({ all: () => store.get(name, []), save: a => store.set(name, a),
  upsert(x) { const a = this.all(); const i = a.findIndex(y => y.id === x.id); if (i >= 0) a[i] = x; else a.unshift(x); this.save(a); return x; },
  get(id) { return this.all().find(x => x.id === id); }, remove(id) { this.save(this.all().filter(x => x.id !== id)); } });
const kv = name => ({ all: () => store.get(name, {}), get(k) { return this.all()[k] || {}; },
  set(k, v) { const o = this.all(); o[k] = Object.assign(o[k] || {}, v); store.set(name, o); return o[k]; } });
const seq = k => { const n = store.get("seq_" + k, 0) + 1; store.set("seq_" + k, n); return n; };

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2800); }
function copyText(txt) {
  const done = () => toast("Copied to clipboard");
  const fallback = () => { const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch { toast("Copy failed — select the text manually"); } ta.remove(); };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(done, fallback); else fallback();
}
function saveFile(name, text, type = "text/csv") {
  const blob = new Blob(["﻿" + text], { type: type + ";charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const csv = rows => rows.map(r => r.map(v => { v = v == null ? "" : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(",")).join("\n");
function mailto(to, subject, body) { window.location.href = "mailto:" + encodeURIComponent(to || "").replace(/%2C/g, ",") + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body.slice(0, 1800)); }
function printHTML(html) { $("#printArea").innerHTML = html; document.body.classList.add("printing"); setTimeout(() => { window.print(); setTimeout(() => document.body.classList.remove("printing"), 300); }, 60); }
const printText = (txt, title) => printHTML(`<div class="doc" style="min-height:0"><div class="dh"><img src="${DB.LOGO.green}"><div class="tt"><h2>${esc(title)}</h2></div></div><pre style="font:12px/1.5 Menlo,monospace;white-space:pre-wrap;margin-top:24px">${esc(txt)}</pre></div>`);

/* ---------- settings ---------- */
const DEF_SETTINGS = { me: "Me", role: "sales", aiKey: "", aiModel: "claude-opus-5-5", targetWeeks: 8, leadWeeks: 10,
  whEmail: "", purchEmail: "", fwdEmail: "", acctEmail: "", defaultWh: "", quoteDays: 14 };
const settings = new Proxy(Object.assign({}, DEF_SETTINGS, store.get("settings", {})), { set(t, k, v) {
  if (k !== "sbSession") { const s = store.get("settings", {}).sbSession; if (s && t.sbSession && s.exp > t.sbSession.exp) t.sbSession = s; } /* another tab renewed the portal session: keep the newer one */
  t[k] = v; store.set("settings", t); return true; } });
const ROLES = { sales: "Sales", admin: "Sales admin", purchasing: "Purchasing", warehouse: "Warehouse" };

/* ---------- products ---------- */
const PMETA = kv("pmeta");             /* per-SKU fields: wine page (cuvee, appellation, grape, alcohol, case_size, colour, food_pairing, tasting_note, scores, image, rating), b2b, msp, alloc, nextAlloc, barcode, notes… */
const ALLOCK = kv("alloc");             /* per-domain overrides: { on: bool, note, next } */
const NEWP = coll("newproducts");       /* products created here (new vintages, new wines) */
const ALLOC0 = new Set(DB.ALLOC || []);
const domainAlloc = b => { const o = ALLOCK.get(b); return o.on != null ? !!o.on : ALLOC0.has(b); };
const isAlloc = p => { const m = PMETA.get(p.sku); return m.alloc != null ? !!m.alloc : domainAlloc(p.brand); };
const NONWINE = /POSM|Gear|Glassware|GLASSES|Accessor|Food|Caviar|Service|WSET|Mixed/i;
function stockStatus(p) {
  if (p.isNew && !p.onHand) return "New";
  if (isAlloc(p)) return "Allocation";
  const tw = settings.targetWeeks;
  if (p.rate > 0 && p.avail <= 0) return "Out";
  if (p.rate > 0 && p.cover < tw / 2) return "Critical";
  if (p.rate > 0 && p.cover < tw) return "Low";
  if (p.rate === 0 && p.onHand > 0) return "No movement";
  if (p.rate > 0 && p.cover > 52) return "Overstock";
  return "Healthy";
}
const STATUS_BADGE = { Out: "r", Critical: "r", Low: "a", Healthy: "g", Overstock: "v", "No movement": "", Allocation: "au", New: "b" };
const caseSizeOf = p => +(PMETA.get(p?.sku).case_size ?? PMETA.get(p?.sku).caseSize) || (Number(p?.size) >= 150 ? 6 : Number(p?.size) && Number(p.size) <= 37.5 ? 24 : (/Spirits/i.test(p?.cat || "") ? 6 : 12));
function enrich(p) {
  p.w = (p.w || []).slice(-NW); while (p.w.length < NW) p.w.unshift(0);
  p.sold = sum(p.w); p.rate = p.sold / NW; p.incoming = (p.onOrder || 0) + (p.inTransit || 0);
  p.cover = p.rate > 0 ? p.avail / p.rate : (p.avail > 0 ? Infinity : 0);
  p.isWine = !NONWINE.test(p.cat) && !NONWINE.test(p.name);
  p.key = " " + norm([p.sku, p.name, p.brand, p.region, p.vint].join(" "));
  p.status = stockStatus(p);
  return p;
}
const products = DB.P.map(p => enrich(Object.assign({ isNew: false }, p)));
NEWP.all().forEach(n => products.push(enrich(Object.assign({ avail: 0, onHand: 0, alloc: 0, onOrder: 0, inTransit: 0, locs: [], w: [], isNew: true }, n))));
const PM = Object.fromEntries(products.map(p => [p.sku, p]));
function addProduct(n) { NEWP.upsert(Object.assign({ id: n.sku }, n)); const p = enrich(Object.assign({ avail: 0, onHand: 0, alloc: 0, onOrder: 0, inTransit: 0, locs: [], w: [], isNew: true }, n)); products.push(p); PM[p.sku] = p; return p; }
const refreshStatus = () => products.forEach(p => p.status = stockStatus(p));
const pname = sku => PM[sku] ? PM[sku].name : sku;
const LOCS = [...new Set(products.flatMap(p => p.locs.map(l => l[0])))].sort();
const DOMAINS = () => Object.values(groupBy(products.filter(p => p.brand), p => p.brand)).concat(Object.entries(PRODS.all()).filter(([n, o]) => o.created && !products.some(p => p.brand === n)).map(([n]) => Object.assign([], { brand: n }))).map(ps => { const name = ps.brand || ps[0].brand; return { name, ps, region: Object.entries(groupBy(ps, p => p.region || "")).sort((a, b) => b[1].length - a[1].length)[0]?.[0] || PRODS.get(name).region || "",
  code: Object.entries(groupBy(ps, p => p.sku.split("-").pop())).sort((a, b) => b[1].length - a[1].length)[0]?.[0] || "", alloc: domainAlloc(name) }; });

/* ---------- wine pages & producer pages (Compass v4) ---------- */
/* v3 used grapes / caseSize / img / score: copy them once into the v4 names (only where the v4 field was never set) */
const PM_ALIAS = { grape: "grapes", case_size: "caseSize", image: "img" };
{ const o = PMETA.all(); let ch = 0;
  Object.values(o).forEach(m => { Object.entries(PM_ALIAS).forEach(([k, old]) => { if (m[k] == null && m[old] != null && m[old] !== "") { m[k] = m[old]; ch++; } });
    if (m.scores == null && m.score) { m.scores = [{ critic: "", score: String(m.score) }]; ch++; } });
  if (ch) store.set("pmeta", o); }
const REGIONS = [[/champagne/i, "Champagne"], [/beaujolais/i, "Beaujolais"], [/burgundy|bourgogne|chablis/i, "Burgundy"], [/loire/i, "Loire"], [/rh[oô]ne/i, "Rhône"], [/alsace/i, "Alsace"],
  [/jura|savoie/i, "Jura & Savoie"], [/bordeaux/i, "Bordeaux"], [/languedoc|roussillon|provence|south|sud|corsica|cahors|madiran|jurancon/i, "South of France"], [/ital|piedmont|piemonte|tuscan|toscana|sicil|veneto/i, "Italy"],
  [/australia|new zealand|california|oregon|chile|argentina|south africa|usa/i, "New World"]];
/* portal region bucket + area, from the Cin7 region ("Burgundy - Cote de Beaune" → Burgundy / Cote de Beaune) */
function regionOf(p) {
  if (/spirit|liqueur/i.test((p.cat || "") + " " + (p.colour || ""))) return ["Spirits", ""];
  const r = String(p.region || ""), [a, ...b] = r.split(" - "), hit = REGIONS.find(x => x[0].test(r));
  return [hit ? hit[1] : a, b.join(" - ")];
}
const COUNTRIES = ["Argentina", "Australia", "Austria", "Chile", "China", "Germany", "Greece", "Hungary", "Italy", "Japan", "Lebanon", "New Zealand", "Portugal", "South Africa", "Spain", "Switzerland", "USA"];
const countryOf = p => { const r = String(p.region || "").trim(); if (!r) return ""; const a = r.split(" - ")[0].trim(); return COUNTRIES.find(c => c.toLowerCase() === a.toLowerCase()) || "France"; };
const colourOf = p => { const c = String(p.colour || p.cat || "").toUpperCase(); return /SP|CHAMP/.test(c) ? "Sparkling" : /ROS/.test(c) ? "Rosé" : /WH/.test(c) ? "White" : /RED|^RD/.test(c) ? "Red" : /SPIRIT/.test(c) ? "Spirits" : /SWEET/.test(c) ? "Sweet" : ""; };
const COLOURS_LIST = ["Red", "White", "Rosé", "Sparkling", "Sweet", "Fortified", "Spirits"];
const WINE_FIELDS = ["cuvee", "appellation", "grape", "alcohol", "case_size", "colour", "food_pairing", "tasting_note", "scores", "image", "rating"];

const PRODS = kv("producers");          /* producer pages, keyed by domain name (= Cin7 brand) */
/* producer id: name → lowercase, accents stripped, every run of other characters → "-", trimmed ("Domaine Example" → domaine-example) */
const slugId = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const PROD_FIELDS = [["country", "Country"], ["region", "Region"], ["area", "Area / village"], ["tagline", "Tagline"], ["description", "Description"], ["farming", "Farming"],
  ["hectares", "Hectares"], ["founded", "Founded"], ["winemaker", "Winemaker"], ["website_url", "Producer website"], ["galiena_url", "Page on galiena.sg"], ["image", "Photo"], ["logo", "Logo"]];
const dominant = a => Object.entries(a.filter(Boolean).reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {})).sort((x, y) => y[1] - x[1])[0]?.[0] || "";
function producerDefaults(name) {
  const all = products.filter(p => p.brand === name), ps = all.filter(p => p.isWine).length ? all.filter(p => p.isWine) : all;
  const areas = [...new Set(ps.map(p => regionOf(p)[1]).filter(Boolean))];
  return { country: dominant(ps.map(countryOf)), region: dominant(ps.map(p => regionOf(p)[0])), area: areas.length === 1 ? areas[0] : "" };
}
/* the producer page as published: own fields, with country / region / area defaulting to the domain's wines */
function producerOf(name) {
  const o = PRODS.get(name), d = producerDefaults(name), r = { name, id: slugId(name), own: o, def: d };
  PROD_FIELDS.forEach(([k]) => r[k] = o[k] != null && o[k] !== "" ? o[k] : (d[k] || ""));
  r.b2b_visible = o.b2b_visible !== false; r.sort = o.sort ?? null;
  return r;
}
const prodScore = name => { const r = producerOf(name); return PROD_FIELDS.filter(([k]) => String(r[k] ?? "").trim()).length; };

/* ---------- Cin7 sales (Nov–Dec) ---------- */
const realSale = s => !/QUOTE|DRAFT|VOID|CREDIT/.test(s.status) && s.type !== "Q";
const OPEN_FUL = new Set(["NOT FULFILLED", "NOT AVAILABLE", "PARTIALLY FULFILLED"]);
const sales = DB.S.map(s => Object.assign({}, s, { src: "cin7", id: s.so, total: +s.total || 0,
  lines: s.lines.map(([sku, qty, price, disc]) => ({ sku, qty: +qty, price: +price, disc: +disc || 0 })) }));
sales.forEach(s => { if (!s.total) s.total = sum(s.lines, l => l.qty * l.price * (1 - l.disc / 100)); });
const SM = Object.fromEntries(sales.map(s => [s.so, s]));

/* ---------- local documents: quotes → orders → invoices ---------- */
const DOCS = coll("docs");
const lineTotal = l => l.qty * l.price * (1 - (l.disc || 0) / 100);
const docSub = d => sum(d.lines, lineTotal);
const docGst = d => Math.round(docSub(d) * CO.gst * 100) / 100;
/* unified view: one row per sale, whatever its origin */
function cin7Row(s) {
  const quote = /QUOTE/.test(s.status) || s.type === "Q";
  return { id: s.so, no: s.so, src: "cin7", kind: quote ? "quote" : "order", date: s.date, customer: s.customer, rep: s.rep, ref: s.ref, loc: s.loc, reqBy: s.reqBy,
    total: s.total, lines: s.lines, status: s.status, ful: s.ful, inv: s.inv, pay: s.pay, open: !quote && OPEN_FUL.has(s.ful) && !/VOID|DRAFT|CREDIT/.test(s.status),
    invoiced: /INVOICED/.test(s.inv) && !/NOT/.test(s.inv), paid: s.pay === "PAID" || s.pay === "OVERPAID", void: /VOID/.test(s.status) };
}
const docTotal = d => Math.round((docSub(d) + docGst(d)) * 100) / 100; /* GST included, like the Cin7 totals */
function localRow(d) {
  if (d.kind === "credit") return { id: d.id, no: d.crNo, invNo: d.invRef, src: "here", kind: "credit", date: d.date, customer: d.customer, rep: d.rep, ref: d.ref, loc: d.loc, reqBy: "", total: -docTotal(d), due: 0, lines: d.lines, status: "Credit note", ful: "", inv: "", pay: "", open: false, invoiced: false, paid: false, void: false, doc: d };
  const quote = d.kind === "quote";
  return { id: d.id, no: quote ? d.quoteNo || d.orderNo : d.orderNo || d.quoteNo, invNo: d.invNo, src: "here", kind: d.kind, date: d.date, customer: d.customer, rep: d.rep, ref: d.ref, loc: d.loc,
    reqBy: d.delivery, total: docTotal(d), lines: d.lines, status: d.paid ? "Paid" : d.invNo && !quote ? "Invoiced" : d.status,
    ful: quote ? "" : d.status === "Delivered" ? "FULFILLED" : d.status === "With warehouse" ? "WITH WAREHOUSE" : d.status === "Cancelled" ? "" : "NOT FULFILLED", inv: d.invNo ? "INVOICED" : quote ? "" : "NOT INVOICED",
    pay: d.invNo ? (d.paid ? "PAID" : "UNPAID") : "", open: !quote && d.status === "Authorised", invoiced: !!d.invNo, paid: !!d.paid, void: d.status === "Cancelled" || d.status === "Lost", doc: d };
}
/* one list of orders: a quote is an order the client has not confirmed yet (kind "quote" internally) */
const orderStage = r => r.kind === "credit" ? "Credit note" : r.void ? (r.status === "Lost" ? "Lost" : "Cancelled") : r.kind === "quote" || r.status === "DRAFT" ? "Unconfirmed"
  : r.ful === "FULFILLED" || (r.src === "cin7" && DISP.get(r.id)?.state === "Delivered") ? "Delivered" : r.ful === "WITH WAREHOUSE" || (r.src === "cin7" && DISP.get(r.id)?.batch) ? "With warehouse" : /PARTIAL/.test(r.ful) ? "Partly delivered" : "Confirmed";
const STAGES = ["Unconfirmed", "Confirmed", "With warehouse", "Partly delivered", "Delivered", "Credit note", "Lost", "Cancelled"];
const payState = r => ["Unconfirmed", "Credit note", "Lost", "Cancelled"].includes(orderStage(r)) ? "—" : r.paid ? (r.pay === "CREDITED" ? "Credited" : "Paid") : /PARTIAL/.test(r.pay) ? "Part paid" : "Unpaid";
/* amount still owed on a sale once its credit notes are taken off */
const creditMap = docs => docs.reduce((m, d) => { if (d.kind === "credit") m[d.srcId] = (m[d.srcId] || 0) + docTotal(d); return m; }, {});
function withCredit(r, c) {
  if (r.kind === "credit") return r;
  r.credited = Math.round((c || 0) * 100) / 100; r.due = Math.max(0, Math.round((r.total - r.credited) * 100) / 100);
  if (r.credited && r.invoiced && !r.paid && r.due < 0.05) { r.paid = true; r.due = 0; r.pay = "CREDITED"; }
  return r;
}
/* payments imported from a bank / QuickBooks export (js/pay.js) */
const PAYS = coll("payments");
const payMap = () => PAYS.all().reduce((m, x) => { m[x.docId] = (m[x.docId] || 0) + x.amount; return m; }, {});
function withPay(r, paid) {
  r.payOrig = r.pay; if (!paid || r.kind !== "order" || !r.invoiced || r.paid) return r;
  r.paidHere = Math.round(paid * 100) / 100; r.due = Math.max(0, Math.round((r.due - r.paidHere) * 100) / 100);
  if (r.due < 0.05) { r.paid = true; r.due = 0; r.pay = "PAID"; } else r.pay = "PARTIALLY PAID";
  return r;
}
const allRows = () => { const docs = DOCS.all(), cr = creditMap(docs), pm = payMap(); return docs.map(localRow).concat(sales.map(cin7Row)).map(r => withPay(withCredit(r, cr[r.id]), pm[r.id])); };
const rowById = id => { const docs = DOCS.all(), d = docs.find(x => x.id === id), r = d ? localRow(d) : SM[id] ? cin7Row(SM[id]) : null; return r && withPay(withCredit(r, creditMap(docs)[r.id]), payMap()[r.id]); };

/* ---------- customers ---------- */
const CPROF = kv("cprof");        /* per-customer profile: type, tier, terms, rep, tags, credit, contacts, addresses, delivery… */
const NEWC = coll("newcustomers");
const ACTS = coll("activities");   /* CRM: calls, visits, tastings, emails, tasks, notes */
const guessType = n => /hotel|resort|hilton|marriott|raffles|shangri|ritz|fullerton|capella|mandarin/i.test(n) ? "Hotel" : /restaurant|bistro|cafe|bar\b|kitchen|dining|grill|brasserie|sushi|izakaya|trattoria|osteria|holdings|f&b|food/i.test(n) ? "Restaurant / bar"
  : /wine|cellar|vino|liquor|spirits|shop|store|market/i.test(n) ? "Retail / wine shop" : /pte|ltd|llp|inc|group|club|company|co\.|corp|asia|singapore/i.test(n) ? "Corporate / trade" : "Private client";
function buildCustomer(c) {
  const p = CPROF.get(c.name);
  const type = p.type || guessType(c.name);
  return Object.assign({ name: c.name, addr: c.addr || "", due: +c.due || 0, hold: !!c.hold, cin7Last: c.last || "", isNew: !!c.isNew, key: norm(c.name), type,
    terms: p.terms || (type === "Private client" ? "Due on receipt" : "30 days"), tier: p.tier || (type === "Private client" ? "Retail" : "Wholesale") }, { prof: p });
}
const customers = DB.C.map(buildCustomer).concat(NEWC.all().map(c => buildCustomer(Object.assign({ isNew: true }, c))));
const CM = Object.fromEntries(customers.map(c => [c.name, c]));
function custStats(name) {
  const rows = allRows().filter(r => r.customer === name);
  const orders = rows.filter(r => r.kind === "order" && !r.void), quotes = rows.filter(r => r.kind === "quote");
  const credits = rows.filter(r => r.kind === "credit");
  const skus = {}; orders.slice().sort(by(r => r.date, 1)).forEach(r => r.lines.forEach(l => { const x = skus[l.sku] ||= { sku: l.sku, qty: 0, n: 0, last: "", price: 0 }; x.qty += l.qty; x.n++; x.last = r.date; x.price = l.price; }));
  const rep = Object.entries(groupBy(orders, r => r.rep || "")).sort((a, b) => b[1].length - a[1].length)[0]?.[0] || "";
  const last = orders.map(r => r.date).sort().pop() || "";
  return { rows, orders, quotes, credits, rev: sum(orders, r => r.total) + sum(credits, r => r.total), n: orders.length, last, first: orders.map(r => r.date).sort()[0] || "", rep,
    openQuotes: quotes.filter(q => !/COMPLETED|Accepted|Converted|Lost|Expired/i.test(q.status)), unpaid: orders.filter(r => r.invoiced && !r.paid),
    top: Object.values(skus).sort((a, b) => b.qty - a.qty) };
}
const CSTATS = {}; const cstats = n => CSTATS[n] ||= custStats(n);
const resetStats = () => Object.keys(CSTATS).forEach(k => delete CSTATS[k]);
const custRep = n => CPROF.get(n).rep || cstats(n).rep;
/* balance = the Cin7 balance, plus invoices raised here, less credit notes raised here against unpaid Cin7 invoices */
const custDue = n => { const s = cstats(n); const v = ((CM[n] && CM[n].due) || 0) + sum(s.unpaid.filter(r => r.src === "here"), r => r.due) - sum(s.rows.filter(r => r.src === "cin7" && r.credited && /INVOICED/.test(r.inv) && !/NOT/.test(r.inv) && r.payOrig !== "PAID" && r.payOrig !== "OVERPAID"), r => Math.min(r.credited, r.total)) - sum(s.rows.filter(r => r.src === "cin7"), r => r.paidHere || 0); return Math.max(0, Math.round(v * 100) / 100); };
const lastPrice = (cust, sku) => { const t = cust && cstats(cust).top.find(x => x.sku === sku); if (t && t.price) return t.price; const c = CM[cust]; return c && c.tier === "Retail" ? (PM[sku]?.rt || PM[sku]?.ws || 0) : c && c.tier === "MSP" ? (+PMETA.get(sku).msp || PM[sku]?.ws || 0) : (PM[sku]?.ws || 0); };
const REPS = [...new Set(sales.map(s => s.rep).filter(Boolean))].sort();
const isMine = r => r.rep === settings.me;

/* product × customer history */
const PHIST = {}; sales.filter(realSale).forEach(s => s.lines.forEach(l => (PHIST[l.sku] ||= []).push({ so: s.so, date: s.date, customer: s.customer, qty: l.qty, price: l.price, disc: l.disc })));

/* ---------- purchasing & shipments ---------- */
const PO = coll("pos"), SHIP = coll("shipments"), BATCH = coll("batches");
const DISP = { all: () => store.get("dispatch", {}), set(id, v) { const d = this.all(); d[id] = Object.assign(d[id] || {}, v); store.set("dispatch", d); }, get(id) { return this.all()[id]; } };
/* ---------- stock = Cin7 snapshot + what happened here since: open orders reserve, deliveries ship, returns and PO receipts come in ---------- */
const BASE_STOCK = new Map();
function applyStock() {
  const m = {}, x = sku => m[sku] ||= { res: 0, out: 0, in: 0, onOrder: 0, inTransit: 0, locs: {} };
  const at = (sku, loc, a, h) => { const v = x(sku).locs[loc || settings.defaultWh] ||= [0, 0]; v[0] += a; v[1] += h; };
  DOCS.all().forEach(d => {
    if (d.kind === "order" && d.status !== "Cancelled" && d.status !== "Lost") d.lines.forEach(l => { const q = +l.qty || 0;
      const wk = Math.max(0, Math.min(NW - 1, Math.floor(dayDiff(WEEK0, d.date) / 7))); (x(l.sku).w ||= Array(NW).fill(0))[wk] += q;
      if (d.status === "Delivered") { x(l.sku).out += q; at(l.sku, d.loc, -q, -q); } else { x(l.sku).res += q; at(l.sku, d.loc, -q, 0); } });
    if (d.kind === "credit" && d.restock) d.lines.forEach(l => { const q = +l.qty || 0; x(l.sku).in += q; at(l.sku, d.loc, q, q); });
  });
  PO.all().forEach(po => po.lines.forEach(l => { const q = +l.qty || 0;
    if (po.status === "Received") { x(l.sku).in += q; at(l.sku, po.loc, q, q); } else if (po.status === "Confirmed") x(l.sku).onOrder += q; else if (po.status === "Shipped") x(l.sku).inTransit += q; }));
  products.forEach(p => {
    let b = BASE_STOCK.get(p); if (!b) BASE_STOCK.set(p, b = { w: (p.w || []).slice(), avail: p.avail || 0, onHand: p.onHand || 0, alloc: p.alloc || 0, onOrder: p.onOrder || 0, inTransit: p.inTransit || 0, locs: p.locs || [] });
    const c = m[p.sku] || { res: 0, out: 0, in: 0, onOrder: 0, inTransit: 0, locs: {} };
    p.avail = b.avail + c.in - c.res - c.out; p.onHand = b.onHand + c.in - c.out; p.alloc = b.alloc + c.res; p.onOrder = b.onOrder + c.onOrder; p.inTransit = b.inTransit + c.inTransit;
    const locs = b.locs.map(l => l.slice());
    Object.entries(c.locs).forEach(([name, [a, h]]) => { let l = locs.find(y => y[0] === name); if (!l) locs.push(l = [name, 0, 0]); l[1] += a; l[2] += h; });
    p.locs = locs; p.incoming = p.onOrder + p.inTransit;
    p.w = b.w.map((v, i) => v + (c.w?.[i] || 0)); p.sold = sum(p.w); p.rate = p.sold / NW; /* orders confirmed here count in depletion too */ p.cover = p.rate > 0 ? Math.max(0, p.avail) / p.rate : (p.avail > 0 ? Infinity : 0); p.status = stockStatus(p);
  });
}
applyStock(); STOCK.apply = applyStock;
const WSET = { get: () => store.get("wset", { courses: [], cands: [], wines: [] }), save: w => store.set("wset", w) };
if (!store.get("seeded_v3")) { store.set("wset", DB.WSET || { courses: [], cands: [], wines: [] }); store.set("seeded_v3", 1); }

/* ---------- render helpers ---------- */
const badge = (t, c = "") => `<span class="badge ${c}">${esc(t)}</span>`;
const statusBadge = s => badge(s === "Allocation" ? "Allocation" : s, STATUS_BADGE[s] ?? "");
const plink = sku => `<a href="#/product/${encodeURIComponent(sku)}">${esc(pname(sku))}</a>`;
const clink = c => `<a href="#/customer/${encodeURIComponent(c)}">${esc(c)}</a>`;
const dlink = r => `<a href="#/doc/${encodeURIComponent(r.id)}">${esc(r.no || r.id)}</a>`;
const spark = (w, big) => { const m = Math.max(1, ...w); return `<span class="spark${big ? " big" : ""}" title="${w.join(" · ")}">${w.map(v => `<i style="height:${Math.max(4, Math.round(v / m * 100))}%;${v ? "" : "opacity:.3"}"></i>`).join("")}</span>`; };
const coverCell = p => { if (p.status === "Allocation") return `<span class="small muted">allocation</span>`; if (p.rate <= 0) return `<span class="muted">—</span>`; const c = p.cover; const cls = c < settings.targetWeeks / 2 ? "r" : c < settings.targetWeeks ? "a" : "";
  return `<div style="display:flex;gap:8px;align-items:center"><div class="bar ${cls}" style="width:64px"><i style="width:${Math.min(100, c / 26 * 100)}%"></i></div><span class="nw">${c === Infinity ? "∞" : num(c, 1) + " w"}</span></div>`; };
function docBadge(r) {
  const s = orderStage(r), cls = { Unconfirmed: "b", Confirmed: "a", "With warehouse": "a", "Partly delivered": "a", Delivered: "g", "Credit note": "v", Lost: "r", Cancelled: "" };
  return badge(s + (s === "Unconfirmed" && r.status === "Sent" ? " · sent" : ""), cls[s]);
}
const fulBadge = f => f ? badge(f.toLowerCase(), f === "FULFILLED" ? "g" : f === "NOT AVAILABLE" ? "r" : "a") : "";
const payBadge = r => r.kind === "credit" ? badge("credit note", "v") : !r.invoiced ? (r.kind === "order" ? badge("not invoiced", "") : "") : r.pay === "CREDITED" ? badge("credited", "v") : r.paid ? badge("paid", "g") : badge(r.pay === "PARTIALLY PAID" ? "part paid" : "unpaid", "r");

const TS = {};
function table(id, cols, rows, o = {}) {
  const st = TS[id] ||= { k: o.sort || null, d: o.dir || -1, p: 0 };
  if (st.k) { const c = cols.find(c => c.k === st.k); if (c) { const f = c.s || (r => r[c.k]); rows = rows.slice().sort(by(f, st.d)); } }
  const ps = o.ps || 50, pages = Math.max(1, Math.ceil(rows.length / ps)); if (st.p >= pages) st.p = 0;
  const view = o.all ? rows : rows.slice(st.p * ps, st.p * ps + ps);
  const th = cols.map(c => `<th class="${c.n ? "n" : ""}" ${c.k && c.sort !== false ? `data-act="sort" data-t="${id}" data-k="${c.k}"` : ""}>${c.l}${st.k === c.k ? (st.d > 0 ? " ▲" : " ▼") : ""}</th>`).join("");
  const cell = (c, r) => c.f ? c.f(r) : esc(r[c.k]);
  const txt = h => String(h ?? "").replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/gi, "x").trim();
  const cls = cols.map((c, i) => { if (c.n) return "n"; const L = view.slice(0, 50).map(r => txt(cell(c, r)).length); const mx = Math.max(0, ...L);
    return mx && mx <= 14 ? "nw" : mx >= 40 ? "wide" : ""; });
  const tr = view.map(r => { const h = o.href ? o.href(r) : ""; return `<tr${h ? ` class="click" data-act="go" data-h="${esc(h)}"` : ""}>${cols.map((c, i) => `<td class="${cls[i]}">${cell(c, r)}</td>`).join("")}</tr>`; }).join("");
  const pager = !o.all && rows.length > ps ? `<div class="pager">${st.p * ps + 1}–${Math.min(rows.length, st.p * ps + ps)} of ${num(rows.length)}
     <button class="btn sm" data-act="page" data-t="${id}" data-d="-1" ${st.p ? "" : "disabled"}>‹</button><button class="btn sm" data-act="page" data-t="${id}" data-d="1" ${st.p < pages - 1 ? "" : "disabled"}>›</button></div>`
    : `<div class="pager">${plural(rows.length, "row")}</div>`;
  return `<div class="twrap"><table class="t"><thead><tr>${th}</tr></thead><tbody>${tr || `<tr><td colspan="${cols.length}" class="empty">${o.empty || "Nothing here."}</td></tr>`}</tbody>${o.foot || ""}</table>${o.nopager ? "" : pager}</div>`;
}
const UI = {};
const ui = (v, d) => (UI[v] ||= Object.assign({}, d));
const chips = (v, key, opts) => opts.map(([val, label, n]) => `<span class="chip ${ui(v)[key] === val ? "on" : ""}" data-act="chip" data-v="${v}" data-key="${key}" data-val="${esc(val)}">${label}${n != null ? ` <span class="muted">${num(n)}</span>` : ""}</span>`).join("");
const tabs = (v, opts) => `<div class="tabs">${opts.map(([k, l, n]) => `<a class="${ui(v).tab === k ? "on" : ""}" data-act="chip" data-v="${v}" data-key="tab" data-val="${k}">${l}${n != null ? `<span class="n">${num(n)}</span>` : ""}</a>`).join("")}</div>`;
const ph = (title, sub, act = "", eyebrow = "") => `<div class="ph"><div>${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ""}<h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ""}</div><div class="act">${act}</div></div>`;
const kpi = (l, v, d = "", href = "", cls = "") => `<div class="kpi ${href ? "link" : ""} ${cls}" ${href ? `data-act="go" data-h="${href}"` : ""}><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
const stages = (list, curIdx) => `<div class="stages">${list.map(([t, d], i) => `<div class="${i < curIdx ? "done" : i === curIdx ? "cur" : ""}"><b>${t}</b>${d || ""}</div>`).join("")}</div>`;
function modal(title, body, foot = "", wide) {
  $("#modalBox").innerHTML = `<div class="mh"><h2>${title}</h2><button class="x" data-act="closeModal">×</button></div><div class="mb">${body}</div>${foot ? `<div class="mf">${foot}</div>` : ""}`;
  $("#modalBox").style.width = wide === 2 ? "min(1100px,97vw)" : wide ? "min(900px,96vw)" : ""; $("#modal").classList.add("on");
}
const closeModal = () => $("#modal").classList.remove("on");
function showMail(subject, to, body) {
  modal(esc(subject), `<div class="form" style="grid-template-columns:1fr"><label>To<input id="mailTo" value="${esc(to || "")}"></label><label>Subject<input id="mailSubj" value="${esc(subject)}"></label><label>Message<textarea id="mailBody" rows="14">${esc(body)}</textarea></label></div>`,
    `<button class="btn" data-act="mailCopy">Copy text</button><button class="btn" data-act="mailPrint">Print</button><button class="btn pri" data-act="mailGo">Open in email app</button>`, true);
}
const skuFromInput = v => { v = String(v || "").trim(); const s = v.split(" — ")[0].trim(); if (PM[s]) return s; const x = resolvePick("wine", v); return x ? x.split(" — ")[0] : ""; };

/* ---------- printable documents (Galiena layout, as in Cin7 PDFs) ---------- */
function docHTML(o) {
  /* o: { title, no, date, to:{name,addr,email}, shipTo, meta:[[k,v]], lines:[{sku,name,comment,qty,price,disc}], currency, gst, terms, conditions, stamp } */
  const cur = o.currency || "SGD", gst = o.gst ?? CO.gst;
  const sub = sum(o.lines, l => l.qty * l.price * (1 - (l.disc || 0) / 100)), tax = Math.round(sub * gst * 100) / 100;
  const m = n => cur + " " + (Number(n) || 0).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `<div class="doc"><div class="dh"><div><img src="${DB.LOGO.green}" alt="Galiena"><div class="addr">${CO.addr}<br>${CO.email} | ${CO.web}</div></div>
    <div class="tt"><h2>${esc(o.title)}</h2><div>GST Registration No. ${CO.gstNo}</div>${o.stamp ? `<div class="stamp">${esc(o.stamp)}</div>` : ""}</div></div>
    <div class="parts"><div><b>${esc(o.toLabel || "Bill to")}:</b>${esc(o.to.name)}<br>${esc(o.to.addr || "").replace(/,\s*/g, ",<br>")}${o.to.email ? `<br><br><b style="display:inline">Email:</b> ${esc(o.to.email)}` : ""}</div>
      <div><b>${esc(o.shipLabel || "Ship to")}:</b>${esc((o.shipTo || o.to).name)}<br>${esc((o.shipTo || o.to).addr || "").replace(/,\s*/g, ",<br>")}</div>
      <div>${[["Number", o.no], ["Date", dmy(o.date)], ...(o.meta || [])].filter(x => x[1]).map(([k, v]) => `<b>${esc(k)}</b>${esc(v)}<br><br>`).join("")}</div></div>
    <table><thead><tr><th>SKU</th><th>Name</th><th>Comment</th><th class="n">Qty</th><th class="n">Unit Price</th><th class="n">Discount %</th>${gst ? `<th class="n">GST</th>` : ""}<th class="n">Total</th></tr></thead><tbody>
    ${o.lines.map(l => `<tr><td class="nw">${esc(l.sku)}</td><td style="width:34%">${esc(l.name || pname(l.sku))}</td><td>${esc(l.comment || "")}</td><td class="n">${num(l.qty)}</td><td class="n">${m(l.price)}</td><td class="n">${l.disc ? l.disc + "%" : ""}</td>${gst ? `<td class="n">${Math.round(gst * 100)}%</td>` : ""}<td class="n">${m(l.qty * l.price * (1 - (l.disc || 0) / 100))}</td></tr>`).join("")}</tbody></table>
    <div class="tot"><div><b>Payment Terms</b><br>${esc(o.terms || "Due on receipt")}${o.conditions ? `<br><br><b>Conditions:</b><br>${esc(o.conditions)}` : ""}</div>
      <table><tr><td>Total Units:</td><td class="n">${num(sum(o.lines, l => l.qty))}</td></tr><tr><td>Sub Total:</td><td class="n">${num(sub, 2)}</td></tr>${gst ? `<tr><td>GST (${Math.round(gst * 100)}%):</td><td class="n">${num(tax, 2)}</td></tr>` : ""}<tr><td><b>Total (${cur})</b></td><td class="n"><b>${num(sub + tax, 2)}</b></td></tr></table></div>
    <div class="foot">${CO.addrLong}<br>Email: ${CO.email} I GST Registration No. ${CO.gstNo}</div></div>`;
}

/* ---------- registries filled by the modules ---------- */
const V = {}, ACT = {}, INP = {}, LIVE = new Set(["uiSet"]);
const rerender = () => route(true);
