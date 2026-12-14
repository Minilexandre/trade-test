/* B2B portal — invoices and incoming purchase orders sent with the sync, client delivery details read back
   (tables invoices, incoming_orders, client_profiles: sync/004_invoices_profiles_incoming.sql).
   Loaded after b2b-offers.js; it extends the B2BX hooks. Cost and supplier prices are never sent. Nothing here talks to the real Cin7. */
"use strict";
const DX = { busy: false, again: false, full: false };

/* ---------- invoices of the portal accounts linked to a Compass customer ---------- */
/* one account per customer owns the invoices (an invoice has a single account_email): the linked, active one */
function linkedAccounts() {
  const out = {};
  clientAccounts().filter(a => a.core_customer && CM[a.core_customer])
    .sort((a, b) => (a.active === false) - (b.active === false) || String(a.email).localeCompare(String(b.email)))
    .forEach(a => out[a.core_customer] ||= a.email);
  return out;
}
const termDays = t => +(String(t || "").match(/\d+/) || [0])[0];
const round2 = n => Math.round((+n || 0) * 100) / 100;
const isDead = r => r.void || r.status === "Cancelled" || r.status === "Lost";
function invoiceRows() {
  const link = linkedAccounts();
  return allRows().filter(r => r.kind === "order" && r.invoiced && !isDead(r) && link[r.customer])
    /* a credited Cin7 invoice that is not paid: what is still owed is unknown here, so it is left out */
    .filter(r => !(/CREDIT/.test(r.inv || "") && !r.paid))
    .map(r => {
      const d = r.doc, date = String((d && d.invDate) || r.date).slice(0, 10), total = round2(r.paid && r.pay !== "CREDITED" ? r.total : r.due); /* GST included; unpaid: net of credit notes */
      return { id: r.id, account_email: link[r.customer], number: d ? d.invNo : r.no, order_ref: (d ? d.orderNo : r.no) || null, invoice_date: date,
        due_date: addDays(date, termDays((d && d.terms) || (CM[r.customer] || {}).terms)), total, paid: !!r.paid, paid_date: (d && d.paid && d.paidDate) || null,
        lines: r.lines.map(l => ({ sku: l.sku, name: pname(l.sku), qty: +l.qty || 0, price: round2(l.price * (1 - (l.disc || 0) / 100)) })) };
    }).filter(x => x.total > 0 && x.invoice_date);
}

/* ---------- open purchase orders (admin only on the portal) ---------- */
const poEta = po => SHIP.all().filter(s => s.eta && (s.pos || []).includes(po.id)).map(s => s.eta).sort()[0] || null;
const openPOs = () => PO.all().filter(po => po.status !== "Received" && (po.lines || []).length);
function incomingRows() {
  return openPOs().map(po => ({ id: po.id, supplier: po.supplier || null, status: po.status, eta: poEta(po),
    lines: po.lines.map(l => { const p = PM[l.sku], n = p ? b2bNames(p) : [po.supplier, l.desc || l.sku];
      return { sku: l.sku, producer: n[0], name: n[1], vintage: p ? String(p.vint || "NV") : "", size_cl: p ? Math.round(+p.size) || 75 : 75, qty: +l.qty || 0, price: (p && +p.ws) || null }; }) })); /* price = our wholesale selling price */
}

/* ---------- send what changed, withdraw what is gone ---------- */
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const inList = ids => `id=in.(${ids.map(encodeURIComponent).join(",")})`;
/* `sent` remembers id → content of what this browser published, so only its own rows are ever withdrawn */
async function mirror(table, key, rows, gone, full) {
  const sent = store.get(key, {}), now = Object.fromEntries(rows.map(r => [r.id, hashStr(JSON.stringify(r))]));
  const keep = () => quietSave(key, sent);
  for (const part of chunks(rows.filter(r => full || sent[r.id] !== now[r.id]), 200)) {
    const at = new Date().toISOString();
    await sb(`/rest/v1/${table}?on_conflict=id`, { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(part.map(r => Object.assign({ updated_at: at }, r))) });
    part.forEach(r => sent[r.id] = now[r.id]); keep();
  }
  const del = [...new Set([...Object.keys(sent), ...(full ? gone : [])])].filter(id => !(id in now));
  for (const part of chunks(del, 100)) {
    await sb(`/rest/v1/${table}?${inList(part)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
    part.forEach(id => delete sent[id]); keep();
  }
}
/* ---------- past sales of the linked accounts → the client's order history and "Your wines" ---------- */
/* slot 'history' marks them: Compass leaves them out of its incoming portal orders. Sales that came from the portal are not repeated. */
function historyRows() {
  const link = linkedAccounts();
  return allRows().filter(r => r.kind === "order" && !isDead(r) && link[r.customer] && !(r.doc && r.doc.b2b && r.doc.b2b.kind !== "offer")).map(r => ({
    account: r.customer, account_email: link[r.customer], core_ref: r.no, slot: "history",
    status: /^FULFILLED/.test(r.ful || "") || (r.doc && r.doc.status === "Delivered") ? "delivered" : r.doc && r.doc.status === "With warehouse" ? "dispatched" : "confirmed",
    created_at: String(r.date).slice(0, 10) + "T04:00:00Z",
    lines: r.lines.map(l => ({ sku: l.sku, name: pname(l.sku), qty: +l.qty || 0, price: round2(l.price * (1 - (l.disc || 0) / 100)) })),
    total: round2(sum(r.lines, l => (+l.qty || 0) * l.price * (1 - (l.disc || 0) / 100))) }));
}
async function historyPush() {
  const rows = historyRows(); if (!rows.length) return;
  const have = new Map((await sb("/rest/v1/orders?select=core_ref,account_email,status,slot,total&core_ref=not.is.null") || []).map(o => [o.account_email + "|" + o.core_ref, o]));
  const add = rows.filter(r => !have.has(r.account_email + "|" + r.core_ref));
  const patch = (r, body) => sb(`/rest/v1/orders?core_ref=eq.${encodeURIComponent(r.core_ref)}&account_email=eq.${encodeURIComponent(r.account_email)}&slot=eq.history`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(body) });
  /* a sale already published that has moved on (dispatched, delivered) or changed (quantity) */
  for (const r of rows) { const o = have.get(r.account_email + "|" + r.core_ref);
    if (o && o.slot === "history" && (o.status !== r.status || round2(o.total) !== r.total)) await patch(r, { status: r.status, lines: r.lines, total: r.total }); }
  /* a sale cancelled here */
  for (const d of DOCS.all().filter(d => d.kind === "order" && d.orderNo && isDead(d))) for (const o of have.values())
    if (o.core_ref === d.orderNo && o.slot === "history" && o.status !== "cancelled") await patch(o, { status: "cancelled" });
  if (add.length) await sb("/rest/v1/orders", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(add) });
  const top = Object.entries(linkedAccounts()).flatMap(([cust, email]) => cstats(cust).top.map(t => ({ account_email: email, sku: t.sku, qty: Math.round(t.qty), last_price: t.price || null, last_date: t.last || null })));
  if (top.length) await sb("/rest/v1/account_history?on_conflict=account_email,sku", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(top) });
}

/* ---------- Compass customer card → the client's Account page: only fills what is still empty on the portal ---------- */
async function profilesPush() {
  await loadProfiles();
  const rows = Object.entries(linkedAccounts()).map(([cust, email]) => {
    const c = CM[cust], pr = CPROF.get(cust), k = (pr.contacts || [])[0] || {}, fin = (pr.contacts || []).find(x => /account|finance/i.test(x.role || "") && x.email);
    const ad = (pr.addresses || [])[0] || {};
    const from = { contact_name: k.name, phone: k.phone, address: ad.addr || c.addr, delivery_note: [pr.delivery, ad.hours && "Receiving " + ad.hours].filter(Boolean).join(" · "), billing_emails: fin && fin.email };
    const have = profileOf(email) || {}, row = { email }; let fresh = false;
    Object.entries(from).forEach(([f, v]) => { row[f] = have[f] || v || null; if (!have[f] && v) fresh = true; });
    return fresh ? row : null;
  }).filter(Boolean);
  if (!rows.length) return;
  await sb("/rest/v1/client_profiles?on_conflict=email", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  await loadProfiles();
}

/* full = send everything again (first sync of the session, Publish now): repairs anything changed or lost on the portal */
async function docsPush(full) {
  if (!b2bOn()) return; if (full) DX.full = false; if (DX.busy) { DX.again = true; return; }
  DX.busy = true;
  try {
    const all = !DX.full;
    await mirror("incoming_orders", "b2b_sent_po", incomingRows(), PO.all().filter(p => p.status === "Received").map(p => p.id), all);
    if (B2BS.accounts) { /* without the accounts nothing is sent and, above all, nothing withdrawn */
      await mirror("invoices", "b2b_sent_inv", invoiceRows(), DOCS.all().filter(d => d.kind === "order" && (d.status === "Cancelled" || d.status === "Lost")).map(d => d.id), all);
      await historyPush();
      await profilesPush();
      DX.full = true;
    }
    SYNC.docErr = "";
  } catch (e) { SYNC.docErr = e.status === 404 ? "invoices / incoming_orders not found on the portal database (004)" : "Invoices and incoming orders not sent: " + e.message; }
  DX.busy = false; syncShow();
  if (DX.again) { DX.again = false; await docsPush(); }
}

/* ---------- client delivery details (written by the client on the portal) ---------- */
B2BS.profiles = store.get("b2b_profiles", []);
async function loadProfiles() {
  if (!b2bOn()) return false;
  try { const p = await sb("/rest/v1/client_profiles?select=*"), changed = JSON.stringify(p || []) !== JSON.stringify(B2BS.profiles);
    B2BS.profiles = p || []; if (changed) quietSave("b2b_profiles", B2BS.profiles); return changed; }
  catch { return false; } /* the cached copy stays */
}
const profileOf = email => (B2BS.profiles || []).find(p => lc(p.email) === lc(email));
const PROF = [["contact_name", "Contact"], ["phone", "Phone"], ["address", "Delivery address"], ["delivery_note", "Delivery note"], ["billing_emails", "Billing emails"]];
function profileList(p) {
  const rows = p ? PROF.filter(([k]) => String(p[k] || "").trim()) : [];
  return rows.length ? `<dl class="kv tight">${rows.map(([k, l]) => `<dt>${l}</dt><dd style="white-space:pre-line">${esc(p[k])}</dd>`).join("")}</dl>` : "";
}
const profileLine = email => { const p = profileOf(email); return p ? [p.contact_name, p.phone, p.address, p.delivery_note].filter(Boolean).join(" · ") : ""; };
function docEmail(d) {
  if (d.b2b.email) return d.b2b.email;
  const o = ((d.b2b.kind === "sample" ? B2BS.samples : B2BS.orders) || []).find(x => String(x.id) === String(d.b2b.id));
  return (o && (o.account_email || o.client_email)) || (accountsOfCustomer(d.customer)[0] || {}).email || "";
}
function b2bDeliveryCard(d) { /* card on a B2B order (sales.js) */
  const email = docEmail(d), body = profileList(profileOf(email));
  return `<div class="card noprint"><h3>Delivery details<span class="r">from the portal</span></h3>${body || `<div class="small muted">${email ? "The client has not filled in delivery details on the portal." : "No portal account for this order."}</div>`}</div>`;
}

/* ---------- hooks ---------- */
{ const base = Object.assign({}, B2BX);
  Object.assign(B2BX, {
    push(why) { base.push(why); return docsPush(why === "manual" || why === "start"); },
    async refresh() { await base.refresh(); await loadProfiles(); await docsPush(); },
    async poll() { await base.poll(); if (await loadProfiles() && (cur.view === "b2b" || cur.view === "doc") && !pageBusy()) rerender(); },
    reset() { base.reset(); DX.full = false; SYNC.docErr = ""; B2BS.profiles = []; quietSave("b2b_profiles", []); },
  });
}
if (cur.view === "b2b" || cur.view === "doc" || cur.view === "po") rerender();
