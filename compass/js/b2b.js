/* B2B portal sync — Compass <-> Galiena Trade (Supabase project galiena-trade-demo).
   Contract: ~/Documents/B2B next gen/sync/COMPASS_SYNC_SPEC.md (rpc compass_publish, full sync, cost never sent).
   Compass publishes the catalogue (visible wines, wine pages, stock, tier prices, photos), the producer pages and the clients' purchase history,
   automatically while signed in: 5 s after a change, at startup and every 5 minutes; portal orders are polled every 60 s.
   orders and samples placed on the portal are imported here as documents (source "B2B"), and their status goes back.
   Loaded after boot.js: it adds its own page, nav entry and counter, with no change to the other modules.
   Nothing here talks to the real Cin7. */
"use strict";
const SB = { url: "https://duecmtzeiafffrzvrwgo.supabase.co", key: "sb_publishable_dBBY55xULrzdruhtNSw7Kw_wN0xAK57", bucket: "galiena-media" };
/* the 100 wines already on the portal: visible by default until ticked off here */
const B2B0 = new Set(DB.B2B0 || []);
const B2BS = { orders: null, samples: null, accounts: null, requests: null, cat: null, at: 0, busy: "", err: "", migrated: null };

/* allocations, pre-orders and Alex's Pick: js/b2b-offers.js fills these hooks */
const B2BX = { push() { }, statuses() { }, refresh() { }, poll() { }, reset() { }, tabs: () => [], body: () => "" };

/* ---------- Supabase session (admin account of the portal; the password is never stored) ---------- */
const sbH = (t, x) => Object.assign({ apikey: SB.key, Authorization: "Bearer " + (t || SB.key), "Content-Type": "application/json" }, x || {});
const b2bOn = () => !!(settings.sbSession && settings.sbSession.refresh_token);
/* the refresh token changes at each renewal: one renewal at a time, take the newer session another tab saved,
   and drop it only when the server really refuses it (never on a network or server error) */
let sbRenewing = null;
const sbStored = () => store.get("settings", {}).sbSession;
async function sbRenew(s) {
  const r = await fetch(SB.url + "/auth/v1/token?grant_type=refresh_token", { method: "POST", headers: sbH(), body: JSON.stringify({ refresh_token: s.refresh_token }) });
  if (!r.ok) {
    const other = sbStored(); if (other && other.refresh_token !== s.refresh_token) { settings.sbSession = other; return other; }
    if ([400, 401, 403].includes(r.status)) { settings.sbSession = null; throw new Error("Session expired: sign in again"); }
    throw new Error("Portal unreachable (HTTP " + r.status + ")");
  }
  const j = await r.json(), n = { access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + j.expires_in * 1000, email: s.email }; settings.sbSession = n; return n;
}
async function sbToken() {
  let s = settings.sbSession; if (!s) throw new Error("Not connected to the B2B portal");
  const other = sbStored(); if (other && other.exp > s.exp) settings.sbSession = s = other;
  if (s.exp < Date.now() + 60000) s = await (sbRenewing ||= sbRenew(s).finally(() => sbRenewing = null));
  return s.access_token;
}
async function sb(path, opt = {}) {
  const t = await sbToken();
  const r = await fetch(SB.url + path, Object.assign({}, opt, { headers: sbH(t, opt.headers) }));
  if (!r.ok) { let m = "HTTP " + r.status; try { const j = await r.json(); m = j.message || j.msg || j.error_description || j.error || m; } catch { } const e = new Error(m); e.status = r.status; throw e; }
  const tx = await r.text(); return tx ? JSON.parse(tx) : null;
}

/* ---------- catalogue: Compass product -> portal row ---------- */
/* one photo per wine, wherever it is shown: the wine page field, else the one already on the portal */
const wineImg = sku => { const m = PMETA.get(sku); return m.image ?? m.img ?? (B2BS.cat || []).find(r => r.sku === sku)?.image_url ?? ""; };
const adoptPortalPhotos = () => (B2BS.cat || []).forEach(r => { const m = PMETA.get(r.sku); if (r.image_url && PM[r.sku] && m.image == null && m.img == null) PMETA.set(r.sku, { image: r.image_url, img: r.image_url }); });
const b2bVis = p => { const m = PMETA.get(p.sku); return m.b2b != null ? !!m.b2b : B2B0.has(p.sku); };
const isUp = w => /[A-ZÀ-Ý]/.test(w) && w === w.toUpperCase();
const titleCase = s => s.toLowerCase().replace(/(^|[\s\-'.])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
function b2bNames(p) {
  /* Cin7 names read "PRODUCER Cuvée Vintage (Colour)" ; producer = brand, else the UPPERCASE prefix */
  const name = String(p.name || "").replace(/\s*\((white|red|ros[eé]|sparkling|spkg)\)\s*$/i, "").replace(/\s*-\s*\d+(\.\d+)?\s*cl\s*$/i, "").trim();
  const tk = name.split(/\s+/); let last = -1, seen = false;
  for (let i = 0; i < tk.length; i++) { if (isUp(tk[i])) { last = i; seen = true; } else if (seen && /[a-zà-ÿ]/.test(tk[i])) break; }
  const prefix = tk.slice(0, last + 1).join(" ").replace(/\s*-\s*$/, "");
  let cuv = tk.slice(last + 1).join(" ");
  if (p.vint && p.vint !== "NV") cuv = cuv.replace(new RegExp("\\s*\\b" + p.vint + "\\s*$"), ""); cuv = cuv.replace(/\s+NV\s*$/i, "").trim();
  return [p.brand || titleCase(prefix) || name, cuv || name];
}
const b2bRegion = regionOf; /* moved to core.js */
const nOrNull = v => v === "" || v == null || isNaN(+v) ? null : +v;
const sOrNull = v => { const s = v == null ? "" : String(v).trim(); return s || null; };
const cleanScores = a => (Array.isArray(a) ? a : []).map(s => ({ critic: String(s && s.critic || "").trim(), score: String(s && s.score || "").trim() })).filter(s => s.critic || s.score);
function incomingEta(sku) { /* earliest ETA of a shipment carrying an open PO with this wine */
  const open = new Set(PO.all().filter(po => po.status !== "Received" && po.lines.some(l => l.sku === sku)).map(po => po.id));
  return SHIP.all().filter(s => s.eta && s.status !== "Delivered" && (s.pos || []).some(id => open.has(id))).map(s => s.eta).sort()[0] || null;
}
const b2bProducer = p => b2bNames(p)[0];
function b2bRow(p) { /* one row of payload.products — keys exactly as in the contract; no cost */
  const m = PMETA.get(p.sku), [producer, name] = b2bNames(p), [region, area] = regionOf(p), sc = cleanScores(m.scores);
  return { sku: p.sku, producer, producer_id: slugId(producer), name, cuvee: sOrNull(m.cuvee) || name, vintage: String(p.vint || "NV"), size_cl: Math.round(+p.size) || 75,
    colour: sOrNull(m.colour) || colourOf(p) || null, wine_type: sOrNull(p.cat) || colourOf(p) || null, country: countryOf(p) || null,
    region: sOrNull(m.region) || sOrNull(region), area: sOrNull(m.area) || sOrNull(area), appellation: sOrNull(m.appellation), grape: sOrNull(m.grape ?? m.grapes),
    alcohol: nOrNull(m.alcohol), case_size: nOrNull(m.case_size ?? m.caseSize) ?? caseSizeOf(p), rating: sOrNull(m.rating) || (sc[0] ? sc[0].score : null), scores: sc,
    tasting_note: sOrNull(m.tasting_note), food_pairing: sOrNull(m.food_pairing), stock: Math.max(0, Math.floor(p.avail || 0)), incoming: Math.max(0, Math.floor(p.incoming ?? ((+p.onOrder || 0) + (+p.inTransit || 0)))),
    incoming_eta: incomingEta(p.sku), allocation: isAlloc(p), price_wholesale: +p.ws || null, price_msp: m.msp != null && m.msp !== "" ? +m.msp : null,
    price_retail: +p.rt || null, image_url: sOrNull(m.image ?? m.img), b2b_visible: b2bVis(p) };
}
function b2bProducerRow(name) { /* one row of payload.producers */
  const r = producerOf(name), int = v => { const n = nOrNull(v); return n == null ? null : Math.round(n); };
  return { id: r.id, name, country: sOrNull(r.country), region: sOrNull(r.region), area: sOrNull(r.area), tagline: sOrNull(r.tagline), description: sOrNull(r.description),
    farming: sOrNull(r.farming), hectares: nOrNull(r.hectares), founded: int(r.founded), winemaker: sOrNull(r.winemaker), website_url: sOrNull(r.website_url),
    galiena_url: sOrNull(r.galiena_url), image_url: sOrNull(r.image), logo_url: sOrNull(r.logo), allocation: domainAlloc(name), b2b_visible: r.b2b_visible, sort: int(r.sort) };
}
/* full payload: every B2B-visible wine + the producers of those wines */
function compassPayload() {
  const rows = products.filter(b2bVis).map(b2bRow), names = [...new Set(rows.map(r => r.producer))].sort();
  return { full: true, producers: names.map(b2bProducerRow), products: rows };
}
const PAY_P = ["sku", "producer", "producer_id", "name", "cuvee", "vintage", "size_cl", "colour", "wine_type", "country", "region", "area", "appellation", "grape", "alcohol", "case_size", "rating", "scores",
  "tasting_note", "food_pairing", "stock", "incoming", "incoming_eta", "allocation", "price_wholesale", "price_msp", "price_retail", "image_url", "b2b_visible"];
const PAY_PR = ["id", "name", "country", "region", "area", "tagline", "description", "farming", "hectares", "founded", "winemaker", "website_url", "galiena_url", "image_url", "logo_url", "allocation", "b2b_visible", "sort"];
/* checks a payload against the contract; returns a list of problems (empty = valid) */
function compassValidate(pl) {
  const E = [], isNum = v => v === null || (typeof v === "number" && isFinite(v)), isStr = v => v === null || typeof v === "string";
  if (!pl || typeof pl.full !== "boolean") E.push("full must be a boolean");
  if (!Array.isArray(pl.producers) || !Array.isArray(pl.products)) { E.push("producers and products must be arrays"); return E; }
  if (/"cost"|"avgCost"|"cost_/i.test(JSON.stringify(pl))) E.push("cost must never be sent");
  const ids = new Set(), names = new Set();
  pl.producers.forEach((r, i) => { const w = `producer ${i} (${r.name})`;
    Object.keys(r).forEach(k => { if (!PAY_PR.includes(k)) E.push(`${w}: unknown key ${k}`); });
    if (!r.id || r.id !== slugId(r.name)) E.push(`${w}: id ${r.id} is not the slug of the name`);
    if (ids.has(r.id)) E.push(`${w}: duplicate id ${r.id}`); if (names.has(r.name)) E.push(`${w}: duplicate name`); ids.add(r.id); names.add(r.name);
    ["hectares", "founded", "sort"].forEach(k => { if (!isNum(r[k] ?? null)) E.push(`${w}: ${k} must be a number or null`); });
    ["country", "region", "area", "tagline", "description", "farming", "winemaker", "website_url", "galiena_url", "image_url", "logo_url"].forEach(k => { if (!isStr(r[k] ?? null)) E.push(`${w}: ${k} must be text or null`); });
    ["allocation", "b2b_visible"].forEach(k => { if (typeof r[k] !== "boolean") E.push(`${w}: ${k} must be a boolean`); }); });
  const skus = new Set();
  pl.products.forEach((r, i) => { const w = `product ${r.sku || i}`;
    Object.keys(r).forEach(k => { if (!PAY_P.includes(k)) E.push(`${w}: unknown key ${k}`); });
    if (!r.sku) E.push(`${w}: no sku`); if (skus.has(r.sku)) E.push(`${w}: duplicate sku`); skus.add(r.sku);
    if (!r.producer_id || !ids.has(r.producer_id)) E.push(`${w}: producer_id ${r.producer_id} not in the producers sent`);
    if (r.producer_id !== slugId(r.producer)) E.push(`${w}: producer_id does not match producer`);
    ["size_cl", "alcohol", "case_size", "stock", "incoming", "price_wholesale", "price_msp", "price_retail"].forEach(k => { if (!isNum(r[k] ?? null)) E.push(`${w}: ${k} must be a number or null`); });
    if (!(Number.isInteger(r.stock) && r.stock >= 0)) E.push(`${w}: stock must be an integer ≥ 0`);
    if (!Array.isArray(r.scores) || r.scores.some(s => typeof s.critic !== "string" || typeof s.score !== "string" || Object.keys(s).length !== 2)) E.push(`${w}: scores must be [{critic, score}]`);
    if (r.incoming_eta != null && !/^\d{4}-\d{2}-\d{2}$/.test(r.incoming_eta)) E.push(`${w}: incoming_eta must be YYYY-MM-DD`);
    ["allocation", "b2b_visible"].forEach(k => { if (typeof r[k] !== "boolean") E.push(`${w}: ${k} must be a boolean`); });
    ["producer", "name", "vintage"].forEach(k => { if (typeof r[k] !== "string" || !r[k]) E.push(`${w}: ${k} required`); }); });
  if (pl.full && pl.products.some(r => !r.b2b_visible)) E.push("a full sync sends visible wines only");
  return E;
}
/* rows to send: everything visible, plus anything that was or may be on the portal (so a hidden wine is withdrawn) */
const b2bCandidates = () => { const remote = new Set((B2BS.cat || []).map(x => x.sku));
  return products.filter(p => b2bVis(p) || B2B0.has(p.sku) || remote.has(p.sku) || PMETA.get(p.sku).b2b === false); };
function b2bDiff(p, r) { /* what differs between Compass and the portal for one wine */
  const x = b2bRow(p); if (!r) return x.b2b_visible ? ["not on the portal"] : [];
  const d = [];
  if ((r.b2b_visible !== false) !== x.b2b_visible) d.push(x.b2b_visible ? "to show" : "to hide");
  if (x.b2b_visible) { if ((+r.stock || 0) !== x.stock) d.push("stock"); if (+(r.price_wholesale ?? r.price) !== +x.price_wholesale) d.push("price");
    if (x.price_msp != null && +r.price_msp !== x.price_msp) d.push("MSP"); if (x.image_url && r.image_url !== x.image_url) d.push("photo"); if (r.stock_simulated) d.push("simulated stock"); }
  return d;
}

/* ---------- orders & samples coming from the portal ---------- */
const B2B_ST = { received: ["Received", "a"], confirmed: ["Confirmed", "b"], dispatched: ["Dispatched", "b"], delivered: ["Delivered", "g"], cancelled: ["Cancelled", ""], requested: ["Requested", "a"], picked: ["Picked", "b"] };
const b2bDocOf = (kind, id) => DOCS.all().find(d => d.b2b && d.b2b.kind === kind && String(d.b2b.id) === String(id));
const docToB2B = d => d.status === "Cancelled" || d.status === "Lost" ? "cancelled" : d.status === "Delivered" ? "delivered" : d.status === "With warehouse" ? "dispatched" : "confirmed";
const sampleToB2B = d => d.status === "Cancelled" ? "cancelled" : d.status === "Delivered" ? "delivered" : "picked";
function b2bCust(email, company) {
  const a = (B2BS.accounts || []).find(a => a.email.toLowerCase() === String(email || "").toLowerCase());
  if (a && a.core_customer && CM[a.core_customer]) return a.core_customer;
  const k = norm(company || (a && a.company)); if (!k) return "";
  const c = customers.find(c => c.key === k) || customers.find(c => c.key.startsWith(k + " ") || k.startsWith(c.key + " "));
  return c ? c.name : "";
}
const b2bPending = () => (B2BS.orders || []).filter(o => !b2bDocOf("order", o.id) && (o.status || "received") === "received").length
  + (B2BS.samples || []).filter(s => !b2bDocOf("sample", s.id) && (s.status || "requested") === "requested").length;

/* access requests left on the portal sign-in page */
const newRequests = () => (B2BS.requests || []).filter(r => (r.status || "new") === "new");
async function b2bReadRequests() {
  const before = B2BS.requests ? newRequests().length : null, sig = JSON.stringify(B2BS.requests);
  try { B2BS.requests = await sb("/rest/v1/access_requests?select=*&order=created_at.desc"); } catch (e) { B2BS.requests ||= []; return false; }
  if (before != null && newRequests().length > before) toast(plural(newRequests().length - before, "new access request") + " on the B2B portal");
  return JSON.stringify(B2BS.requests) !== sig;
}
async function b2bRefresh(quiet) {
  if (!b2bOn() || B2BS.busy) return; B2BS.busy = "Loading…"; B2BS.err = ""; if (!quiet) rerender();
  const one = async (k, path, fb) => { try { B2BS[k] = await sb(path); return true; } catch (e) { if (fb) { try { B2BS[k] = await sb(fb); return false; } catch (e2) { e = e2; } } B2BS.err = (B2BS.err ? B2BS.err + " · " : "") + k + ": " + e.message; return false; } };
  const m = await Promise.all([
    one("orders", "/rest/v1/orders?select=*&order=created_at.desc&or=(slot.is.null,slot.neq.history)", null),
    one("samples", "/rest/v1/samples?select=*&order=created_at.desc", null),
    one("accounts", "/rest/v1/accounts?select=*&order=company", null),
    (async () => { try { B2BS.cat = await sb("/rest/v1/rpc/b2b_catalogue", { method: "POST", body: "{}" }); adoptPortalPhotos(); return true; }
      catch (e) { try { B2BS.cat = await sb("/rest/v1/products?select=sku,stock,price,stock_simulated"); } catch (e2) { B2BS.err = (B2BS.err ? B2BS.err + " · " : "") + "catalogue: " + e2.message; } return false; } })()]);
  await b2bReadRequests();
  B2BS.migrated = m[3] && B2BS.orders && (!B2BS.orders.length || "status" in B2BS.orders[0]);
  B2BS.at = Date.now(); B2BS.busy = ""; rerender();
  if (B2BS.migrated) { b2bAutoImport(); b2bPushStatuses(true); }
  await B2BX.refresh(); renderNav(cur.view); if (cur.view === "b2b" && !pageBusy()) rerender();
}
async function b2bPushStatuses(quiet) {
  if (!b2bOn()) return 0; await B2BX.statuses(); if (!B2BS.orders) return 0; let n = 0;
  for (const d of DOCS.all().filter(d => d.b2b && d.b2b.kind !== "offer")) {
    const list = d.b2b.kind === "sample" ? B2BS.samples : B2BS.orders, r = (list || []).find(x => String(x.id) === String(d.b2b.id)); if (!r) continue;
    const st = d.b2b.kind === "sample" ? sampleToB2B(d) : docToB2B(d), ref = d.orderNo;
    if (r.status === st && (r.core_ref || "") === ref) continue;
    try { const body = d.b2b.kind === "sample" ? { status: st, core_ref: ref } : { status: st, core_ref: ref, status_at: new Date().toISOString() };
      await sb(`/rest/v1/${d.b2b.kind === "sample" ? "samples" : "orders"}?id=eq.${encodeURIComponent(d.b2b.id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(body) });
      r.status = st; r.core_ref = ref; n++; } catch (e) { if (!quiet) toast("Status not sent: " + e.message); break; }
  }
  if (n && !quiet) toast(plural(n, "status") + " sent to the portal"); if (n && !pageBusy()) rerender();
  return n;
}
function b2bNewCustomer(name, a) {
  NEWC.upsert({ id: name, name, addr: "", due: 0, hold: 0, last: "" });
  CPROF.set(name, { type: guessType(name), terms: "30 days", tier: a && (a.tier === "Retail" || a.tier === "MSP") ? a.tier : "Wholesale", rep: settings.me, contacts: a ? [{ name: a.contact_name || name, email: a.email, role: "Main contact" }] : [] });
  const c = buildCustomer({ name, addr: "", isNew: true }); customers.push(c); CM[name] = c;
}
/* an account is never re-linked; a guessed customer name is left for a person to confirm (its invoices would go to that account) */
const linkable = a => !!(a && a.role === "client" && !a.core_customer && B2BS.migrated);
const sameName = (a, cust) => !!CM[cust] && norm(a.company) === CM[cust].key;
function b2bAutoImport() {
  if (!b2bOn() || !B2BS.migrated || !B2BS.accounts) return 0; let n = 0;
  const todo = [...(B2BS.orders || []).filter(o => (o.status || "received") === "received").map(o => ["order", o, o.account_email, o.account]),
    ...(B2BS.samples || []).filter(o => (o.status || "requested") === "requested").map(o => ["sample", o, o.client_email, o.client_name])].reverse();
  for (const [kind, o, email, company] of todo) {
    if (b2bDocOf(kind, o.id) || !(o.lines || []).length || !(o.lines || []).every(l => PM[l.sku])) continue;
    const a = B2BS.accounts.find(a => a.email.toLowerCase() === String(email || "").toLowerCase());
    let cust = b2bCust(email, company);
    if (!cust) { cust = String((a && a.company) || company || "").trim(); if (!cust) continue; if (!CM[cust]) b2bNewCustomer(cust, a); }
    b2bImport(kind, o.id, cust, true); n++;
  }
  if (n) { toast(`${plural(n, "portal order")} created in Compass`); renderNav(cur.view); }
  return n;
}
function b2bImport(kind, id, customer, auto) {
  const o = ((kind === "sample" ? B2BS.samples : B2BS.orders) || []).find(x => String(x.id) === String(id)); if (!o) return;
  if (b2bDocOf(kind, id)) { toast("Already imported"); return; }
  if (!CM[customer]) { toast("Pick a Compass customer first"); return; }
  const lines = (o.lines || []).map(l => ({ sku: l.sku, qty: +l.qty || 0, price: kind === "sample" ? 0 : (+l.price || lastPrice(customer, l.sku)), disc: 0, comment: kind === "sample" ? "Sample" : "" }));
  const msg = kind === "sample" ? `B2B portal sample #${o.id} · ${o.month || ""} · by ${o.admin_email || ""}`
    : `B2B portal order #${o.id} · ${o.account} (${o.account_email || ""}) · placed by ${o.placed_by || ""}${o.slot ? " · delivery " + o.slot : ""}${o.note ? "\nNote: " + o.note : ""}`;
  const d = newDoc({ kind: "order", customer, lines, ref: (kind === "sample" ? "B2B-S" : "B2B-") + o.id, source: kind === "sample" ? "B2B sample" : "B2B", note: o.note || "", message: msg });
  d.b2b = { kind, id: o.id, email: String((kind === "sample" ? o.client_email : o.account_email) || "").toLowerCase(), at: new Date().toISOString() }; d.delivery = d.delivery || "";
  const tier = ((B2BS.accounts || []).find(a => a.email.toLowerCase() === String(o.account_email || "").toLowerCase()) || {}).tier;
  const warn = kind === "sample" ? [] : lines.flatMap(l => { const p = PM[l.sku]; if (!p) return []; const ref = +(tier === "Retail" ? p.rt : tier === "MSP" ? PMETA.get(l.sku).msp || p.ws : p.ws) || 0, w = [];
    if (ref && Math.abs(ref - l.price) > 0.01) w.push(`Check price ${l.sku}: portal ${money(l.price, 2)}, Compass ${money(ref, 2)}`);
    const left = (p.avail || 0) + l.qty; if (l.qty > left) /* the order just created is already reserved */ w.push(`Check stock ${l.sku}: ${l.qty} ordered, ${Math.max(0, left)} available`); return w; });
  if (warn.length) d.message += "\n" + warn.join("\n");
  DOCS.upsert(d);
  const a = (B2BS.accounts || []).find(a => a.email.toLowerCase() === d.b2b.email);
  if (linkable(a) && (!auto || sameName(a, customer))) b2bLink(a.email, customer, true);
  if (auto) return d;
  closeModal(); toast(`${d.orderNo} created from the portal`); b2bPushStatuses(true).then(() => rerender());
  location.hash = "#/doc/" + encodeURIComponent(d.id);
}
async function b2bLink(email, cust, quiet) {
  try { await sb(`/rest/v1/accounts?email=eq.${encodeURIComponent(email)}${quiet ? "&core_customer=is.null" : ""}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ core_customer: cust || null }) });
    const a = (B2BS.accounts || []).find(a => a.email === email); if (a) a.core_customer = cust || null; B2BX.push(); if (!quiet) { toast("Account linked"); rerender(); } }
  catch (e) { if (!quiet) toast("Not saved: " + e.message); }
}

/* ---------- publish (rpc compass_publish) & auto-sync ---------- */
const SYNC = { busy: false, err: "", offErr: "", docErr: "", ok: null, pending: false, again: false, t: 0, polled: 0 };
const hashStr = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + "." + s.length; };
/* why: "manual" (button), "change" (5 s after an edit), "start", "timer" (5 min), "partial" */
async function compassPublish(why = "manual", partial) {
  if (!b2bOn()) { if (why === "manual") toast("Sign in to the B2B portal first"); return; }
  if (B2BS.migrated && B2BS.orders) b2bPushStatuses(true);
  B2BX.push(why); /* offers, picks, invoices and incoming orders go their own way: a paused or invalid catalogue does not hold them */
  if (SYNC.busy) { SYNC.again = true; return; }
  const pl = partial || compassPayload(), errs = compassValidate(pl), last = store.get("b2b_pub", null);
  if (errs.length) { SYNC.ok = false; SYNC.err = "Not sent: " + errs[0] + (errs.length > 1 ? ` (+${errs.length - 1})` : ""); console.warn("compass_publish payload", errs); syncShow(); if (why === "manual") toast(SYNC.err); return; }
  const h = partial ? "" : hashStr(JSON.stringify(pl));
  if (!partial && why === "change" && last && last.hash === h && SYNC.ok) { SYNC.pending = false; syncShow(); return; } /* nothing the portal sees has changed */
  /* safety: an automatic full sync never withdraws most of the catalogue — that needs the Publish now button */
  if (!partial && why !== "manual" && (!pl.products.length || (last && last.n >= 10 && pl.products.length < last.n / 2))) {
    SYNC.ok = false; SYNC.pending = false; SYNC.err = `Auto-sync paused: ${plural(pl.products.length, "wine")} visible (${last ? last.n : 0} last time). Check the B2B catalogue, then Publish now (B2B portal → Connection).`; syncShow(); return; }
  SYNC.busy = true; SYNC.pending = false; syncShow();
  try { const r = await sb("/rest/v1/rpc/compass_publish", { method: "POST", body: JSON.stringify({ payload: pl }) });
    if (!partial) store.set("b2b_pub", { at: new Date().toISOString(), n: pl.products.length, np: pl.producers.length, by: settings.me, hash: h, res: r || null });
    else store.set("b2b_pub", Object.assign({}, last || {}, { partialAt: new Date().toISOString() }));
    SYNC.ok = true; SYNC.err = "";
    if (why === "manual") toast(`Published · ${plural(pl.products.length, "wine")} · ${plural(pl.producers.length, "producer")}${r && r.removed ? ` · ${r.removed} removed` : ""}`); }
  catch (e) { SYNC.ok = false; SYNC.err = e.status === 404 ? "compass_publish not found: the portal database is not migrated (002_compass.sql)" : e.message;
    if (why === "manual" || why === "partial") toast("Publish failed: " + SYNC.err); }
  SYNC.busy = false; syncShow();
  if (SYNC.again) { SYNC.again = false; compassSchedule(); }
  if (cur.view === "b2b" && !pageBusy()) b2bRefresh(true);
}
const b2bPublish = () => compassPublish("manual"); /* old name, kept for callers */
function compassSchedule() { if (!b2bOn()) return; SYNC.pending = true; clearTimeout(SYNC.t); SYNC.t = setTimeout(() => compassPublish("change"), 5000); syncShow(); }
const pageBusy = () => { const a = document.activeElement; return !!(a && a.closest && a.closest("#page,#modal") && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || $("#modal").classList.contains("on"); };
/* new portal orders / samples, every 60 s: light read, re-render only when something changed */
async function b2bPollOrders() {
  if (!b2bOn() || B2BS.busy) return;
  try { const [o, s] = await Promise.all([sb("/rest/v1/orders?select=*&order=created_at.desc&or=(slot.is.null,slot.neq.history)"), sb("/rest/v1/samples?select=*&order=created_at.desc")]);
    const sig = x => JSON.stringify((x || []).map(r => [r.id, r.status, r.core_ref || ""])), ch = sig(o) !== sig(B2BS.orders) || sig(s) !== sig(B2BS.samples), before = b2bPending();
    B2BS.orders = o; B2BS.samples = s; SYNC.polled = Date.now(); SYNC.pollErr = "";
    const known = new Set((B2BS.accounts || []).map(a => a.email.toLowerCase()));
    if (!B2BS.accounts || (o || []).some(x => (x.status || "received") === "received" && !known.has(String(x.account_email || "").toLowerCase()))) await b2bRefresh(true);
    else if (b2bAutoImport()) b2bPushStatuses(true);
    if (ch) { if (b2bPending() > before) toast(`New on the B2B portal: ${plural(b2bPending() - before, "order")} to import`); renderNav(cur.view); if (cur.view === "b2b" && !pageBusy()) rerender(); } }
  catch (e) { SYNC.pollErr = e.message; }
  if (await b2bReadRequests()) { renderNav(cur.view); if (cur.view === "b2b" && !pageBusy()) rerender(); }
  await B2BX.poll();
  syncShow();
}
const ago = iso => { const s = Math.max(0, (Date.now() - new Date(iso)) / 1000); return s < 50 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : fmtDs(String(iso).slice(0, 10)); };
function syncText() {
  const last = store.get("b2b_pub", null);
  if (!b2bOn()) return ["off", "Portal sync off · sign in"];
  if (SYNC.busy) return ["run", "Syncing…"];
  const bad = SYNC.err || SYNC.offErr || SYNC.docErr; if (bad) return ["err", "⚠ " + bad];
  if (SYNC.pending) return ["run", "Change saved · syncing in 5 s"];
  if (last && last.at) return ["ok", `Synced ${ago(last.at)} · ${plural(last.n, "wine")} · ${plural(last.np || 0, "producer")}`];
  return ["run", "Waiting for the first sync"];
}
function syncShow() { const el = $("#syncSt"); if (!el) return; const [c, tx] = syncText(); el.className = "sync " + c; el.title = tx; el.innerHTML = `<i></i><span>${esc(tx)}</span>`; }
async function b2bPublishHistory() {
  const links = (B2BS.accounts || []).filter(a => a.core_customer && CM[a.core_customer]); if (!links.length) { toast("Link at least one portal account to a Compass customer"); return; }
  const rows = links.flatMap(a => cstats(a.core_customer).top.map(t => ({ account_email: a.email, sku: t.sku, qty: t.qty, last_price: t.price || null, last_date: t.last || null })));
  try { await sb("/rest/v1/account_history?on_conflict=account_email,sku", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
    toast(`Purchase history published · ${plural(links.length, "account")} · ${plural(rows.length, "line")}`); } catch (e) { toast("Not published: " + e.message); }
}
/* photo: resize in the browser, upload to galiena-media/pics/<sku>.jpg, keep the URL in pmeta, push that wine */
function b2bResize(file, max = 1000) {
  return new Promise((ok, ko) => { const img = new Image(); img.onload = () => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); c.toBlob(b => b ? ok(b) : ko(new Error("Unreadable image")), "image/jpeg", 0.85); URL.revokeObjectURL(img.src); };
    img.onerror = () => ko(new Error("Unreadable image")); img.src = URL.createObjectURL(file); });
}
async function sbUpload(path, blob, type) {
  await sb(`/storage/v1/object/${SB.bucket}/${path}`, { method: "POST", headers: { "Content-Type": type, "x-upsert": "true" }, body: blob });
  return `${SB.url}/storage/v1/object/public/${SB.bucket}/${path}?v=${Date.now().toString(36)}`;
}
async function b2bPhoto(sku, file) { /* wine photo → pics/<sku>.jpg, kept in pmeta.image; the auto-sync sends it */
  if (!b2bOn()) { toast("Sign in to the B2B portal first (B2B portal → Connection), or paste an image URL"); return; }
  try { const url = await sbUpload(`pics/${sku}.jpg`, await b2bResize(file), "image/jpeg"); PMETA.set(sku, Object.assign({ image: url, img: url }, undraft(PMETA.get(sku), "image"))); toast("Photo uploaded"); rerender(); }
  catch (e) { toast("Photo not uploaded: " + e.message); }
}
async function producerUpload(name, kind, file) { /* producer photo → producers/<id>.jpg ; logo → producers/<id>-logo.<ext> (kept as is, to keep transparency) */
  if (!b2bOn()) { toast("Sign in to the B2B portal first (B2B portal → Connection), or paste an image URL"); return; }
  try { const id = slugId(name); let url;
    if (kind === "logo") { const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png"; if (file.size > 2e6) throw new Error("logo over 2 MB");
      url = await sbUpload(`producers/${id}-logo.${ext}`, file, file.type || "image/png"); }
    else url = await sbUpload(`producers/${id}.jpg`, await b2bResize(file, 1600), "image/jpeg");
    PRODS.set(name, Object.assign({ [kind]: url }, undraft(PRODS.get(name), kind))); toast(kind === "logo" ? "Logo uploaded" : "Photo uploaded"); rerender(); }
  catch (e) { toast("Not uploaded: " + e.message); }
}
/* ---------- page ---------- */
V.b2b = () => {
  const u = ui("b2b", { tab: b2bOn() ? "orders" : "connect", show: "visible", q: "" }), on = b2bOn(), pub = store.get("b2b_pub", null);
  if (on && !B2BS.at && !B2BS.busy) setTimeout(() => b2bRefresh(true), 0);
  const pend = b2bPending(), RC = Object.fromEntries((B2BS.cat || []).map(r => [r.sku, r]));
  const vis = products.filter(b2bVis), changed = on && B2BS.cat ? b2bCandidates().filter(p => b2bDiff(p, RC[p.sku]).length).length : null;
  const head = ph("B2B portal", on ? `Connected as <b>${esc(settings.sbSession.email || "")}</b>${B2BS.at ? " · read " + new Date(B2BS.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : ""}${B2BS.busy ? " · " + esc(B2BS.busy) : ""}`
      : "Not connected: sign in with your portal admin account.",
    on ? `<button class="btn" data-act="b2bRefresh">↻ Refresh</button>` : "", "Galiena Trade");
  const warn = (B2BS.err ? `<div class="notice">${esc(B2BS.err)}</div>` : "") + (on && B2BS.migrated === false ? `<div class="notice">The portal database is not migrated yet (sync/001_core_sync.sql, 002_compass.sql). Orders can be read; publishing, statuses and photos wait for the migration.</div>` : "")
    + (on ? `<div class="syncbar ${syncText()[0]}"><i></i><span>${esc(syncText()[1])}</span><span class="small muted">Auto-sync: 5 s after a change, at startup and every 5 minutes · orders checked every minute${SYNC.polled ? " (last " + ago(new Date(SYNC.polled).toISOString()) + ")" : ""}</span></div>` : "");
  const kp = `<div class="grid g4 mb">${kpi("To import", num(pend), "orders and samples from the portal", "", pend ? "dark" : "")}${kpi("On the portal", num(vis.length), "wines ticked visible")}
    ${kpi("Changes to publish", changed == null ? "—" : num(changed), changed == null ? "connect to compare" : "stock, prices, visibility")}${kpi("Last sync", pub && pub.at ? ago(pub.at) : "—", pub && pub.at ? `${plural(pub.n, "wine")} · ${plural(pub.np || 0, "producer")}` : "never from this browser")}</div>`;
  const T = [["orders", "Orders", pend || null], ["catalogue", "Catalogue", vis.length], ["accounts", "Accounts", newRequests().length || (B2BS.accounts || []).filter(a => a.role === "client").length || null], ["connect", "Connection"]];
  T.splice(3, 0, ...B2BX.tabs());
  let body = B2BX.body(u.tab);
  if (u.tab === "connect") body = `<div class="grid g2"><div class="card"><h3>Portal admin account</h3>${on ? `<p>Signed in as <b>${esc(settings.sbSession.email || "")}</b>. The session renews itself; the password is not kept.</p><button class="btn" data-act="b2bLogout">Sign out</button>`
    : `<div class="form" style="grid-template-columns:1fr"><label>Email<input id="b2bEmail" type="email" value="${esc(settings.sbEmail || "")}" autocomplete="username"></label><label>Password<input id="b2bPw" type="password" autocomplete="current-password"></label></div>
       <button class="btn pri" style="margin-top:10px" data-act="b2bLogin">Sign in</button><p class="small muted">The same account you use as admin on the portal. Only the session is stored in this browser.</p>`}</div>
    <div class="card"><h3>How the sync works</h3><dl class="kv"><dt>Compass → portal</dt><dd>Wines ticked visible with their wine page (cuvée, appellation, grape, notes, scores, photo), available and incoming stock, Wholesale / MSP / Retail prices, and the <a href="#/domains">producer pages</a>. Cost is never sent. Each client sees only their tier's price.</dd>
      <dt>Automatic</dt><dd>While you are signed in, Compass publishes 5 s after any change, when it opens and every 5 minutes. A full sync withdraws from the portal what is no longer ticked.</dd>
      <dt>Portal → Compass</dt><dd>Orders and samples are checked every minute and become GSO orders (source B2B) on the account’s client, by themselves. Portal stock goes down accordingly; the order message flags any price or stock to check.</dd>
      <dt>Offers & picks</dt><dd>Allocations, pre-orders and Alex’s Pick are sent the same way; answers are checked every minute and an accepted one becomes a GSO order on the client.</dd><dt>Compass → client</dt><dd>The order status (Confirmed, Dispatched, Delivered, Cancelled) and the GSO number are shown to the client on the portal.</dd><dt>Cin7</dt><dd>Never touched.</dd></dl></div>
    <div class="card"><h3>Publishing</h3>${(() => { const pl = compassPayload(), errs = compassValidate(pl), pub = store.get("b2b_pub", null);
      return `<dl class="kv"><dt>Next payload</dt><dd>${plural(pl.products.length, "wine")} · ${plural(pl.producers.length, "producer")} · ${errs.length ? badge(plural(errs.length, "problem"), "r") : badge("valid", "g")}</dd>
        <dt>Last sync</dt><dd>${pub && pub.at ? `${fmtD(pub.at)} ${new Date(pub.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · ${plural(pub.n, "wine")} · ${plural(pub.np || 0, "producer")}${pub.res && pub.res.removed ? ` · ${pub.res.removed} removed` : ""}` : "never"}</dd></dl>
        ${errs.length ? `<div class="notice">${errs.slice(0, 5).map(esc).join("<br>")}${errs.length > 5 ? "<br>…" : ""}</div>` : ""}
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">${on ? `<button class="btn sm" data-act="b2bPublishAll">Publish now</button>` : ""}<button class="btn" data-act="b2bPayload">Download payload (JSON)</button></div>
        <p class="small muted" style="margin-bottom:0">The payload is what <code>compass_publish</code> receives.</p>`; })()}</div></div>`;
  if (u.tab === "orders") {
    const rows = (B2BS.orders || []).map(o => ({ kind: "order", id: o.id, date: o.created_at, who: o.account, email: o.account_email, n: sum(o.lines || [], l => +l.qty), total: +o.total || 0, st: o.status || "received", note: [o.slot, o.note].filter(Boolean).join(" · "), doc: b2bDocOf("order", o.id) }))
      .concat((B2BS.samples || []).map(s => ({ kind: "sample", id: s.id, date: s.created_at, who: s.client_name || "Samples " + (s.month || ""), email: s.client_email, n: sum(s.lines || [], l => +l.qty), total: +s.total || 0, st: s.status || "requested", note: "Sample · " + (s.admin_email || ""), doc: b2bDocOf("sample", s.id) })));
    body = !on ? `<div class="card empty">Connect to the portal to see its orders.</div>` : `<div class="card">${table("b2bo", [
      { k: "date", l: "Placed", f: r => fmtD(r.date) }, { k: "kind", l: "", f: r => badge(r.kind === "sample" ? "sample" : "order", r.kind === "sample" ? "au" : "") }, { k: "who", l: "Account", f: r => `${esc(r.who)}<div class="small muted">${esc(r.email || "")}</div>` },
      { k: "n", l: "Bottles", n: 1 }, { k: "total", l: "Total ex GST", n: 1, f: r => money(r.total, 2) }, { k: "note", l: "Delivery / note", f: r => `<span class="small">${esc(r.note)}</span>${typeof profileLine === "function" && profileLine(r.email) ? `<div class="small muted">${esc(profileLine(r.email))}</div>` : ""}` },
      { k: "st", l: "Portal status", f: r => badge((B2B_ST[r.st] || [r.st])[0], (B2B_ST[r.st] || [0, ""])[1]) },
      { k: "doc", l: "In Compass", sort: false, f: r => r.doc ? dlink(localRow(r.doc)) : `<button class="btn sm pri" data-act="b2bImportAsk" data-k="${r.kind}" data-id="${esc(r.id)}">Import</button>` }], rows, { sort: "date", dir: -1, empty: B2BS.busy ? "Loading…" : "No order on the portal yet." })}
      <p class="small muted" style="margin:10px 0 0">Imported orders keep their portal number as customer PO (B2B-…). Statuses go back to the portal on each refresh${B2BS.migrated ? "" : " once the database is migrated"}. <a data-act="b2bPushStatuses">Send statuses now</a></p></div>`;
  }
  if (u.tab === "catalogue") {
    const q = norm(u.q), base = u.show === "visible" ? vis : u.show === "changed" ? b2bCandidates().filter(p => b2bDiff(p, RC[p.sku]).length) : u.show === "instock" ? products.filter(p => p.isWine && p.avail > 0 && !b2bVis(p)) : products.filter(p => p.isWine);
    const rows = base.filter(p => !q || p.key.includes(q) || norm(p.sku).includes(q));
    body = `<div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">${chips("b2b", "show", [["visible", "Visible on B2B", vis.length], ["changed", "To publish", changed], ["instock", "In stock, not on B2B", products.filter(p => p.isWine && p.avail > 0 && !b2bVis(p)).length], ["all", "All wines"]])}
      <input class="grow" style="min-width:220px" placeholder="Search wine, domain, SKU…" data-in="uiSet" data-v="b2b" data-key="q" data-pick="wine" data-pickfree autocomplete="off" value="${esc(u.q)}"></div>
      ${table("b2bc", [
        { k: "vis", l: "B2B", s: p => b2bVis(p) ? 1 : 0, f: p => `<span class="chk ${b2bVis(p) ? "on" : ""}" data-act="b2bVis" data-sku="${esc(p.sku)}" title="Visible on the portal">${b2bVis(p) ? "✓" : ""}</span>` },
        { k: "img", l: "Photo", sort: false, f: p => { const src = wineImg(p.sku);
          return `<label class="btn sm" title="Upload a bottle photo">${src ? `<img src="${esc(src)}" alt="" style="height:26px;width:20px;object-fit:cover;vertical-align:middle">` : "⇪"}<input type="file" accept="image/*" data-in="b2bPhoto" data-sku="${esc(p.sku)}" style="display:none"></label>`; } },
        { k: "name", l: "Wine", f: p => { const [pr, cv] = b2bNames(p); return `${plink(p.sku)}<div class="small muted">${esc(pr)} · ${esc(cv)} · ${esc(b2bRegion(p)[0])}</div>`; } },
        { k: "avail", l: "Avail.", n: 1, f: p => num(p.avail) }, { k: "ws", l: "Wholesale", n: 1, f: p => p.ws ? money(p.ws, 2) : `<span class="badge r">no price</span>` },
        { k: "msp", l: "MSP", n: 1, s: p => +PMETA.get(p.sku).msp || 0, f: p => PMETA.get(p.sku).msp ? money(PMETA.get(p.sku).msp, 2) : `<span class="muted small">= wholesale</span>` }, { k: "rt", l: "Retail", n: 1, f: p => p.rt ? money(p.rt, 2) : "—" },
        { k: "portal", l: "On the portal", sort: false, f: p => { if (!on || !B2BS.cat) return `<span class="muted small">—</span>`; const d = b2bDiff(p, RC[p.sku]); const r = RC[p.sku];
          return d.length ? badge(d.join(", "), "a") : r && r.b2b_visible !== false ? badge("up to date", "g") : `<span class="muted small">hidden</span>`; } }], rows, { sort: "vis", dir: -1, empty: "No wine here." })}
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn" data-act="b2bVisAll" data-v="1">Tick all shown</button><button class="btn" data-act="b2bVisAll" data-v="0">Untick all shown</button>
      <span class="small muted" style="align-self:center">Ticks are saved here and sent to the portal automatically (5 s later) with stock, prices and wine pages. MSP is set on the product's Pricing tab; empty = the client pays wholesale.</span></div></div>`;
  }
  if (u.tab === "accounts") {
    const acc = (B2BS.accounts || []).filter(a => a.role === "client");
    const reqs = newRequests();
    body = !on ? `<div class="card empty">Connect to the portal to see its accounts.</div>` : (reqs.length ? `<div class="card"><h3>Access requests<span class="r">${plural(reqs.length, "new request")}</span></h3>${table("b2br", [
      { k: "name", l: "From", f: r => `<b>${esc(r.name || "")}</b><div class="small muted">${esc(r.company || "")}</div>` },
      { k: "email", l: "Contact", f: r => `${esc(r.email || "")}<div class="small muted">${esc(r.phone || "")}</div>` },
      { k: "message", l: "Message", sort: false, f: r => `<span class="small">${esc(r.message || "")}</span>` }, { k: "created_at", l: "Received", f: r => fmtDs(String(r.created_at || "").slice(0, 10)) },
      { k: "a", l: "", sort: false, f: r => `<button class="btn sm pri" data-act="reqApprove" data-id="${esc(r.id)}">Approve</button> <button class="btn sm" data-act="reqRefuse" data-id="${esc(r.id)}">Refuse</button>` }], reqs, { sort: "created_at", dir: -1, all: 1 })}</div>` : "") + `<div class="card">${table("b2ba", [
      { k: "company", l: "Portal account", f: a => `${esc(a.company)}<div class="small muted">${esc(a.email)}${a.active === false ? " · inactive" : ""}</div>` }, { k: "tier", l: "Portal tier" },
      { k: "delivery", l: "Delivery details", sort: false, f: a => (typeof profileList === "function" && profileList(profileOf(a.email))) || `<span class="muted small">not filled in</span>` },
      { k: "core", l: "Compass customer", sort: false, f: a => { const g = a.core_customer || b2bCust(a.email, a.company); return `<input data-pick="cust" autocomplete="off" style="min-width:180px;max-width:220px" value="${esc(g)}" data-in="b2bLink" data-email="${esc(a.email)}" placeholder="Pick a customer">${a.core_customer ? "" : g ? ` <span class="small muted">suggested</span>` : ""}`; } },
      { k: "ctier", l: "Compass tier", sort: false, f: a => { const c = CM[a.core_customer]; return c ? (c.tier === a.tier ? esc(c.tier) : badge(c.tier + " ≠ portal", "a")) : "—"; } },
      { k: "hist", l: "Wines bought", n: 1, sort: false, f: a => a.core_customer && CM[a.core_customer] ? num(cstats(a.core_customer).top.length) : "—" }], acc, { sort: "company", dir: 1, all: 1, empty: B2BS.busy ? "Loading…" : "No client account." })}
      <div style="display:flex;gap:8px;margin-top:10px;align-items:center"><button class="btn pri" data-act="b2bHist">Publish purchase history</button><span class="small muted">Sends each linked customer's Cin7 + Compass purchases (wine, bottles, last price, last date) so the portal can show “Your wines” and reorders.</span></div></div>`;
  }
  return head + warn + kp + tabs("b2b", T) + body;
};

Object.assign(ACT, {
  async b2bLogin() {
    const email = ($("#b2bEmail").value || "").trim().toLowerCase(), password = $("#b2bPw").value;
    if (!/^\S+@\S+\.\S+$/.test(email) || !password) { toast("Enter your email and password"); return; }
    try { const r = await fetch(SB.url + "/auth/v1/token?grant_type=password", { method: "POST", headers: sbH(), body: JSON.stringify({ email, password }) });
      $("#b2bPw").value = ""; if (!r.ok) { toast(r.status === 400 ? "Wrong email or password" : "Sign-in failed (" + r.status + ")"); return; }
      const j = await r.json(); settings.sbEmail = email; settings.sbSession = { access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + j.expires_in * 1000, email };
      const me = await sb(`/rest/v1/accounts?select=role&email=eq.${encodeURIComponent(email)}`);
      if (!me || !me[0] || me[0].role !== "admin") { settings.sbSession = null; toast("This account is not a portal admin"); rerender(); return; }
      ui("b2b").tab = "orders"; toast("Connected to the B2B portal"); B2BS.at = 0; SYNC.err = ""; rerender(); syncShow(); setTimeout(() => compassPublish("start"), 1500); }
    catch (e) { toast("No connection: " + e.message); }
  },
  b2bLogout() { const s = settings.sbSession; settings.sbSession = null; Object.assign(B2BS, { orders: null, samples: null, accounts: null, requests: null, cat: null, at: 0, err: "", migrated: null }); B2BX.reset(); clearTimeout(SYNC.t); Object.assign(SYNC, { err: "", pending: false, ok: null }); syncShow();
    if (s) fetch(SB.url + "/auth/v1/logout", { method: "POST", headers: sbH(s.access_token) }).catch(() => { }); rerender(); },
  b2bRefresh() { b2bRefresh(); },
  b2bPushStatuses() { b2bPushStatuses(false); },
  b2bPublishAll() { const pl = compassPayload(), noPrice = pl.products.filter(r => !r.price_wholesale).length, last = store.get("b2b_pub", null);
    if (noPrice && !confirm(`${noPrice} visible wine(s) have no wholesale price and would show at $0. Publish anyway?`)) return;
    if (last && last.n >= 10 && pl.products.length < last.n / 2 && !confirm(`Only ${pl.products.length} wines are ticked (${last.n} last time). The others will be withdrawn from the portal. Publish?`)) return;
    clearTimeout(SYNC.t); compassPublish("manual"); },
  b2bPayload() { const pl = compassPayload(), errs = compassValidate(pl); saveFile(`compass-payload-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ payload: pl }, null, 2), "application/json");
    toast(errs.length ? plural(errs.length, "problem") + " — see the Connection tab" : `Payload valid · ${plural(pl.products.length, "wine")} · ${plural(pl.producers.length, "producer")}`); },
  b2bVis(el) { const p = PM[el.dataset.sku]; PMETA.set(p.sku, { b2b: !b2bVis(p) }); rerender(); },
  b2bVisAll(el) { const u = ui("b2b"), q = norm(u.q), RC = Object.fromEntries((B2BS.cat || []).map(r => [r.sku, r]));
    const base = u.show === "visible" ? products.filter(b2bVis) : u.show === "changed" ? b2bCandidates().filter(p => b2bDiff(p, RC[p.sku]).length) : u.show === "instock" ? products.filter(p => p.isWine && p.avail > 0 && !b2bVis(p)) : products.filter(p => p.isWine);
    const ps = base.filter(p => !q || p.key.includes(q) || norm(p.sku).includes(q)); if (ps.length > 300 && !confirm(`Change ${ps.length} wines?`)) return;
    const o = PMETA.all(); ps.forEach(p => { o[p.sku] = Object.assign(o[p.sku] || {}, { b2b: el.dataset.v === "1" }); }); store.set("pmeta", o); rerender(); },
  b2bImportAsk(el) {
    const kind = el.dataset.k, o = ((kind === "sample" ? B2BS.samples : B2BS.orders) || []).find(x => String(x.id) === el.dataset.id); if (!o) return;
    const guess = kind === "sample" ? (o.client_name ? b2bCust(o.client_email, o.client_name) : "") : b2bCust(o.account_email, o.account);
    const lines = (o.lines || []).map(l => { const p = PM[l.sku], cp = guess ? lastPrice(guess, l.sku) : (p && p.ws) || 0;
      return `<tr><td>${p ? plink(l.sku) : `${esc(l.sku)} ${badge("unknown SKU", "r")}`}</td><td class="n">${num(l.qty)}</td><td class="n">${kind === "sample" ? "sample" : money(l.price, 2)}</td><td class="n">${kind === "sample" ? "" : +l.price !== +cp ? badge("Compass " + money(cp, 2), "a") : ""}</td><td class="n">${p ? (p.avail < l.qty ? badge(num(p.avail) + " avail.", "r") : num(p.avail)) : "—"}</td></tr>`; }).join("");
    modal(`Import ${kind === "sample" ? "sample" : "portal order"} #${esc(o.id)}`, `<div class="form" style="grid-template-columns:1fr"><label>Compass customer<input id="b2bCust" data-pick="cust" autocomplete="off" value="${esc(guess)}" placeholder="Pick the customer"></label></div>
      <p class="small muted">${esc(kind === "sample" ? (o.client_name || "No client") + " · " + (o.admin_email || "") : o.account + " · " + (o.account_email || "") + (o.slot ? " · " + o.slot : ""))}${o.note ? "<br>Note: " + esc(o.note) : ""}</p>
      ${typeof profileList === "function" ? profileList(profileOf(kind === "sample" ? o.client_email : o.account_email)) : ""}
      <table class="t"><thead><tr><th>Wine</th><th class="n">Qty</th><th class="n">Portal price</th><th class="n"></th><th class="n">Avail.</th></tr></thead><tbody>${lines}</tbody></table>
      <p class="small muted">Creates order GSO-… (source ${kind === "sample" ? "B2B sample" : "B2B"}) at the portal price${kind === "sample" ? " (samples at 0)" : ""}; the client then sees it confirmed.</p>`,
      `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="b2bImport" data-k="${kind}" data-id="${esc(o.id)}">Create order</button>`, true);
  },
  b2bImport(el) { b2bImport(el.dataset.k, el.dataset.id, ($("#b2bCust").value || "").trim()); },
  b2bHist() { b2bPublishHistory(); },
});
INP.b2bPhoto = el => { const f = el.files && el.files[0]; if (f) b2bPhoto(el.dataset.sku, f); el.value = ""; };
INP.b2bLink = el => { const v = el.value.trim(); if (v && !CM[v]) { toast("Unknown customer: pick one from the list"); return; } b2bLink(el.dataset.email, v); };

/* nav entry + counter, and push statuses when a B2B document moves */
NAV.splice(NAV.findIndex(n => n[0] === "customers") + 1, 0, ["b2b", "⇄", "B2B portal"]);
{ const nc0 = navCount; navCount = k => k === "b2b" ? (b2bPending() + newRequests().length ? [b2bPending() + newRequests().length, "hot"] : null) : nc0(k); }
{ const up0 = DOCS.upsert.bind(DOCS); let t2; DOCS.upsert = x => { const r = up0(x); if (x && x.b2b && b2bOn() && B2BS.migrated) { clearTimeout(t2); t2 = setTimeout(() => b2bPushStatuses(true), 800); } return r; }; }
document.addEventListener("visibilitychange", () => { if (!document.hidden && b2bOn() && Date.now() - B2BS.at > 120000) b2bRefresh(true); });
/* auto-sync: any change to wines, wine pages, producer pages, allocations or B2B ticks → publish 5 s later */
{ const set0 = store.set; const WATCH = new Set(["payments", "pmeta", "producers", "newproducts", "alloc", "docs", "offers", "picks", "pos", "shipments", "cprof"]); store.set = (k, v) => { set0.call(store, k, v); if (WATCH.has(k)) compassSchedule(); }; }
if (b2bOn()) { setTimeout(() => b2bRefresh(true), 400); setTimeout(() => compassPublish("start"), 2500); }
setInterval(() => compassPublish("timer"), 5 * 60 * 1000);
setInterval(b2bPollOrders, 60 * 1000);
setInterval(syncShow, 20 * 1000);
window.compassPayload = compassPayload; window.compassValidate = compassValidate; /* for checks from the console */
syncShow();
route(true);
