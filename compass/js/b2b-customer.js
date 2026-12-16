/* B2B portal — what the portal knows about a customer (tab "Portal" of the customer page), and the
   withdrawal of deleted documents. Loaded after b2b-docs.js. Nothing here talks to the real Cin7. */
"use strict";

/* ---------- favourites and follows the client ticked on the portal ---------- */
B2BS.prefs = null;
async function loadPrefs() {
  if (!b2bOn()) return;
  try { B2BS.prefs = await sb("/rest/v1/client_prefs?select=*") || []; } catch { B2BS.prefs = B2BS.prefs || false; } /* false = not readable */
}

/* ---------- a deleted document must not stay "confirmed" on the portal ---------- */
const cancelQ = () => store.get("b2b_cancel", []);
function queueCancel(d) {
  if (!d || d.kind !== "order") return;
  const b = d.b2b, x = b ? { kind: b.kind, id: b.id, offer: b.offer, email: b.email, ref: d.orderNo } : { kind: "history", ref: d.orderNo };
  quietSave("b2b_cancel", cancelQ().concat(x));
}
async function cancelFlush() {
  if (!b2bOn()) return;
  for (const x of cancelQ()) {
    const min = { method: "PATCH", headers: { Prefer: "return=minimal" } }, ref = encodeURIComponent(x.ref);
    const [path, body] = x.kind === "order" ? [`orders?id=eq.${encodeURIComponent(x.id)}`, { status: "cancelled" }]
      : x.kind === "sample" ? [`samples?id=eq.${encodeURIComponent(x.id)}`, { status: "cancelled" }]
      : x.kind === "offer" ? [`offer_responses?id=eq.${encodeURIComponent(x.id)}`, { status: "cancelled" }] : [null, null];
    try {
      if (path) await sb("/rest/v1/" + path, Object.assign({ body: JSON.stringify(body) }, min));
      /* the line shown in the client's order history (sales made here, orders from offers) */
      if (x.kind === "history" || x.kind === "offer") await sb(`/rest/v1/orders?core_ref=eq.${ref}&slot=eq.history`, Object.assign({ body: JSON.stringify({ status: "cancelled" }) }, min));
      quietSave("b2b_cancel", cancelQ().filter(y => !(y.kind === x.kind && y.ref === x.ref)));
    } catch { return; } /* tried again at the next sync */
  }
}
{ const del = ACT.docDelete; ACT.docDelete = el => { const d = DOCS.get(el.dataset.id); del(el); if (d && !DOCS.get(d.id)) { queueCancel(d); cancelFlush(); } }; }
{ const base = Object.assign({}, B2BX);
  Object.assign(B2BX, {
    statuses() { return Promise.all([base.statuses(), cancelFlush()]); },
    async refresh() { await base.refresh(); await loadPrefs(); await cancelFlush(); },
    reset() { base.reset(); B2BS.prefs = null; },
  });
}

/* ---------- customer page, tab "Portal" ---------- */
const custAccounts = name => accountsOfCustomer(name);
const isLinked = (a, name) => a.core_customer === name;
function portalData(name) {
  const acc = custAccounts(name), mails = new Set(acc.map(a => lc(a.email))), mine = e => mails.has(lc(e));
  return { acc,
    orders: (B2BS.orders || []).filter(o => mine(o.account_email)),
    samples: (B2BS.samples || []).filter(s => mine(s.client_email) || (s.client_name && b2bCust(s.client_email, s.client_name) === name)),
    offers: rowsGet("offers").filter(o => !o.gone && (mine(o.account_email) || (!o.account_email && mails.size && o.status === "open") || (B2BS.responses || []).some(r => r.offer_id === o.id && mine(r.account_email)))),
    picks: rowsGet("picks").filter(p => mine(p.account_email)),
    prefs: (B2BS.prefs || []).filter(p => mine(p.client_email)), mine };
}
const portalCount = name => b2bOn() && B2BS.accounts ? custAccounts(name).length || null : null;
function portalTab(name) {
  if (!b2bOn()) return `<div class="card empty">Sign in to the B2B portal to see what this client does there (<a href="#/b2b">B2B portal → Connection</a>).</div>`;
  if (!B2BS.accounts) { if (!B2BS.busy) setTimeout(() => b2bRefresh(true), 0); return `<div class="card empty">Reading the portal…</div>`; }
  const d = portalData(name);
  if (!d.acc.length) return `<div class="card empty">No portal account for this customer. <div style="margin-top:10px"><button class="btn sm pri" data-act="b2bInvite" data-c="${esc(name)}">Create B2B access</button></div></div>`;
  const row = (main, side) => `<div class="list-row"><div class="grow">${main}</div><div style="text-align:right">${side}</div></div>`;
  const st = s => badge((B2B_ST[s] || [s])[0], (B2B_ST[s] || [0, ""])[1]);
  const wine = sku => PM[sku] ? plink(sku) : esc(sku);
  const lines = l => (l || []).map(x => `${num(x.qty)} × ${wine(x.sku)}`).join("<br>");
  const card = (title, rows, empty, right = "") => `<div class="card"><h3>${title}<span class="r">${right}</span></h3>${rows.join("") || `<div class="small muted">${empty}</div>`}</div>`;
  const inDoc = (kind, o) => { const x = b2bDocOf(kind, o.id); return x ? dlink(localRow(x)) : `<a class="small" href="#/b2b">to import</a>`; };
  const accounts = card("Portal account" + (d.acc.length > 1 ? "s" : ""), d.acc.map(a => row(`<b>${esc(a.company || a.email)}</b><div class="small muted">${esc(a.email)} · ${esc(a.tier || "")} price${a.active === false ? " · inactive" : ""}</div>${profileList(profileOf(a.email)) || `<div class="small muted">No delivery details filled in yet.</div>`}`,
    isLinked(a, name) ? badge("linked", "g") : a.core_customer ? badge("linked to " + a.core_customer, "a") : `<button class="btn sm" data-act="cpLink" data-email="${esc(a.email)}" data-c="${esc(name)}" title="Invoices, order history and delivery details will be sent to this account">Link to this customer</button>`)), "");
  const orders = card("Portal orders", d.orders.slice(0, 20).map(o => row(`<div class="small muted">${fmtD(o.created_at)}${o.slot ? " · " + esc(o.slot) : ""}</div>${lines(o.lines)}${o.note ? `<div class="small muted">${esc(o.note)}</div>` : ""}`, `${st(o.status || "received")}<div class="small">${money(o.total, 2)} ex GST</div><div class="small">${inDoc("order", o)}</div>`)), "No order placed on the portal.");
  const samples = card("Samples", d.samples.map(s => row(`<div class="small muted">${fmtD(s.created_at)}</div>${lines(s.lines)}`, `${st(s.status || "requested")}<div class="small">${inDoc("sample", s)}</div>`)), "No sample.");
  const offers = card("Offers and answers", d.offers.slice(0, 30).map(o => { const r = (B2BS.responses || []).find(r => r.offer_id === o.id && d.mine(r.account_email));
    return row(`${o.sku && PM[o.sku] ? plink(o.sku) : esc([o.producer, o.name, o.vintage].filter(Boolean).join(" "))}<div class="small muted">${o.kind === "preorder" ? "Pre-order" : "Allocation"}${o.qty ? " · " + (o.kind === "preorder" ? "max " : "") + num(o.qty) + " btl" : ""}${o.price != null ? " · " + money(o.price, 2) : ""}${o.closes_at ? " · reply by " + fmtD(o.closes_at) : ""}${o.account_email ? "" : " · every client"}</div>`,
      `${o.status === "open" ? "" : badge("closed", "")} ${respBadge(o, r)}`); }), "No offer made yet.", `<button class="btn sm pri" data-act="cpOffer" data-c="${esc(name)}">+ Make an offer</button>`);
  const picks = card("Alex's Pick for them", d.picks.map(p => row(`${wine(p.sku)}<div class="small muted">${esc(p.note || "")}</div>`, "")), `None. Add one in <a href="#/b2b">B2B portal → Alex's Pick</a>.`);
  const favs = [...new Set(d.prefs.flatMap(p => p.favs || []))], follows = [...new Set(d.prefs.flatMap(p => p.follows || []))];
  const prefs = card("Favourites and follows", [...favs.map(k => row(wine(k), PM[k] ? `<span class="small muted">${num(PM[k].avail)} avail.</span>` : "")),
    follows.length ? row(`<div class="small muted">Follows</div>${follows.map(esc).join(", ")}`, "") : ""].filter(Boolean), B2BS.prefs === false ? "Favourites cannot be read from the portal." : "Nothing marked as favourite yet.");
  return `<div class="grid g2"><div>${accounts}${orders}${samples}</div><div>${offers}${picks}${prefs}</div></div>`;
}

Object.assign(ACT, {
  async cpLink(el) { await b2bLink(el.dataset.email, el.dataset.c); },
  cpOffer(el) {
    const name = el.dataset.c, acc = custAccounts(name).filter(a => a.active !== false);
    if (!acc.length) { toast("This customer has no active portal account"); return; }
    modal("Offer to " + esc(name), `<div class="form">
      <label class="full">Portal account<select id="cpAcc">${acc.map(a => `<option value="${esc(a.email)}">${esc(a.company || a.email)} · ${esc(a.email)}</option>`).join("")}</select></label>
      <label class="full">Wine<input id="cpWine" data-pick="wine" autocomplete="off" placeholder="Search a wine or SKU"></label>
      <label>Bottles<input id="cpQty" type="number" min="1" step="1"></label><label>Price a bottle (empty = their tier)<input id="cpPrice" type="number" min="0" step="0.01"></label>
      <label>Reply by<input id="cpCloses" type="date" value="${addDays(realToday(), 14)}"></label><label>Note<input id="cpNote"></label></div>`,
      `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="cpOfferSave">Send offer</button>`);
  },
  cpOfferSave() {
    const sku = String($("#cpWine").value || "").split(" — ")[0].trim(), email = $("#cpAcc").value;
    const lines = checkAllocations([{ line: 1, client: email, sku: skuCell(sku), qty: $("#cpQty").value, price: $("#cpPrice").value, closes_at: $("#cpCloses").value, note: $("#cpNote").value }]);
    if (lines[0].errs.length) { toast(lines[0].errs[0]); return; }
    createAllocations(lines); closeModal(); toast(lines[0].warns[0] || "Offer saved · sent to the portal with the next sync"); rerender();
  },
});

/* ---------- local Compass.html → online Compass (table compass_state, sync/005_standalone.sql) ---------- */
const ONLINE_KEEP = "g3_online_sent"; /* when and which version this browser last sent; stays here */
function onlineRows() {
  const rows = [{ key: "data", value: Object.assign({}, DB, { CO, B2B0: [...B2B0] }) }];
  for (let i = 0; i < LS.length; i++) {
    const key = LS.key(i); if (!key || !key.startsWith("g3_") || key === "g3__t" || key === ONLINE_KEEP) continue;
    let value; try { value = JSON.parse(LS.getItem(key)); } catch { continue; }
    if (key === "g3_settings") { delete value.sbSession; delete value.aiKey; } /* never the sign-in, never the AI key */
    if (value !== null) rows.push({ key, value });
  }
  if (!rows.some(r => r.key === "g3_settings")) { const value = Object.assign({}, settings); delete value.sbSession; delete value.aiKey; rows.push({ key: "g3_settings", value }); }
  return rows;
}
async function onlineSend() {
  if (!b2bOn()) { toast("Sign in to the B2B portal first"); return; }
  try {
    const have = await sb("/rest/v1/compass_state?select=key,rev"), last = store.get("online_sent", null);
    const worked = last && have.some(r => !/^g3_b2b_(pub|profiles|sent_)/.test(r.key) && last.revs[r.key] !== +r.rev);
    if (!confirm((worked ? "THE ONLINE VERSION HAS BEEN CHANGED SINCE YOU LAST SENT IT. Sending now overwrites those changes.\n\n" : have.length && !last ? "The online version already holds data: it will be replaced.\n\n" : "") +
      "Upload the whole of Compass (Cin7 snapshot with customers, prices and costs, and everything created here) to the portal database? Only portal admins can read it.\n\nAfterwards, work in the online version and sign out of the portal here, so the two copies do not overwrite each other.")) return;
    const rev = Object.fromEntries(have.map(r => [r.key, +r.rev])), at = new Date().toISOString();
    const rows = onlineRows().map(r => Object.assign(r, { rev: (rev[r.key] || 0) + 1, updated_at: at }));
    toast("Sending…");
    const post = part => sb("/rest/v1/compass_state?on_conflict=key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(part) });
    await post(rows.filter(r => r.key !== "data"));
    const gone = have.map(r => r.key).filter(k => k.startsWith("g3_") && !rows.some(r => r.key === k));
    if (gone.length) await sb(`/rest/v1/compass_state?key=in.(${gone.map(encodeURIComponent).join(",")})`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
    await post(rows.filter(r => r.key === "data")); /* last: the online version opens once this is there */
    quietSave("online_sent", { at, revs: Object.fromEntries(rows.map(r => [r.key, r.rev])) });
    toast(`Sent to the online version · ${plural(rows.length, "item")}`); rerender();
  } catch (e) { toast(e.status === 404 ? "compass_state not found on the portal database (005)" : "Not sent: " + e.message); }
}
ACT.onlineSend = () => onlineSend();
{ const page = V.b2b; V.b2b = a => { const html = page(a); if (ui("b2b").tab !== "connect" || !b2bOn()) return html;
  if (window.COMPASS_LS) return html + `<div class="card"><h3>Compass online</h3><p class="small muted">Everything you do here is saved to the portal database (see “Saved” at the bottom of the screen).</p><button class="btn" data-act="onlineOut">Sign out</button></div>`;
  const last = store.get("online_sent", null);
  return html + `<div class="card"><h3>Online version</h3><p class="small muted">Copies this Compass to the portal database so it can be used from any device, admin accounts only.${last ? ` Last sent ${fmtD(last.at)}.` : ""}</p><button class="btn" data-act="onlineSend">Send my Compass to the online version</button></div>`; }; }
if (cur.view === "customer" || cur.view === "b2b") rerender();

/* portal access for one customer: the portal function creates the account and returns the link to pass on */
function inviteContact(name) { const cs = CPROF.get(name).contacts || []; return cs.find(c => c.email) || cs[0] || {}; }
/* one dialog for both ways in: from a customer file, or from an access request (the customer is then linked or created) */
function inviteModal(name, req) {
  if (!b2bOn()) { modal("Create B2B access", `<p>Sign in to the portal once (B2B portal → Connection), then this button creates the access.</p>`, `<button class="btn" data-act="closeModal">Close</button><a class="btn pri" href="#/b2b">Open Connection</a>`); return; }
  const c = CM[name], tier = c && ["Retail", "MSP"].includes(c.tier) ? c.tier : "Wholesale";
  modal("Create B2B access — " + esc(req ? req.company || req.name : name), `<div class="form">${req ? `<label class="full">Compass customer (pick one, or a new name to create it)<input id="ivCust" data-pick="cust" autocomplete="off" value="${esc(name)}"></label>` : ""}
    <label class="full">E-mail<input id="ivE" type="email" value="${esc(req ? req.email || "" : inviteContact(name).email || "")}" placeholder="buyer@…"></label>
    <label>Company shown on the portal<input id="ivC" value="${esc(req ? req.company || name : name)}"></label><label>Price tier<select id="ivT">${["Wholesale", "MSP", "Retail"].map(t => `<option ${t === tier ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="b2bInviteGo" data-c="${esc(name)}" data-req="${esc(req ? req.id : "")}">Create access</button>`);
}
const reqOf = id => (B2BS.requests || []).find(r => String(r.id) === String(id));
async function reqSet(id, status) {
  await sb(`/rest/v1/access_requests?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status }) });
  const r = reqOf(id); if (r) r.status = status; renderNav(cur.view);
}
Object.assign(ACT, {
  b2bInvite(el) { const name = el.dataset.c; if (CM[name]) inviteModal(name); },
  reqApprove(el) { const r = reqOf(el.dataset.id); if (r) inviteModal(resolveCust(r.company || r.name) || r.company || r.name || "", r); },
  async reqRefuse(el) { const r = reqOf(el.dataset.id); if (!r || !confirm(`Refuse the access request of ${r.company || r.name}?`)) return;
    try { await reqSet(r.id, "refused"); toast("Request refused"); } catch (e) { toast("Not saved: " + e.message); } rerender(); },
  async b2bInviteGo(el) { const req = el.dataset.req ? reqOf(el.dataset.req) : null, email = $("#ivE").value.trim().toLowerCase(), company = $("#ivC").value.trim(), tier = $("#ivT").value;
    let customer = req ? $("#ivCust").value.trim() : el.dataset.c;
    if (!/^\S+@\S+\.\S+$/.test(email)) { toast("Enter a valid e-mail"); return; }
    if (!customer) { toast("Choose or name the Compass customer"); return; }
    el.disabled = true;
    try {
      if (req) customer = customers.find(c => norm(c.name) === norm(customer))?.name
        || newCustomer(customer, { prof: { contacts: [{ name: req.name || "", email, phone: req.phone || "", role: "Main contact" }] } });
      const res = await sb("/functions/v1/client-invite", { method: "POST", body: JSON.stringify({ email, company, customer, tier }) });
      if (!res || !res.link) throw new Error("no link returned");
      let warn = "";
      if (req) try { await reqSet(req.id, "approved"); } catch (e) { warn = "The access exists, but the request could not be marked approved: " + e.message; }
      B2BS.at = 0; b2bRefresh(true);
      const phone = String((req && req.phone) || inviteContact(customer).phone || "").replace(/\D/g, ""), wa = phone.length === 8 ? "65" + phone : phone;
      const msg = `Hello, here is your access to the Galiena trade portal: ${res.link}`;
      modal("Access ready", `${warn ? `<div class="notice">${esc(warn)}</div>` : ""}<p class="small muted" style="margin-top:0">For ${esc(email)} · ${esc(tier)} prices. Send this link to the client.</p><div class="form" style="grid-template-columns:1fr"><label>Link<input id="ivL" readonly value="${esc(res.link)}"></label></div>`,
        `<button class="btn" data-act="closeModal">Close</button><button class="btn" data-act="b2bInviteCopy">Copy link</button><a class="btn" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}">WhatsApp</a><a class="btn pri" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Your Galiena trade access")}&body=${encodeURIComponent(msg)}">E-mail</a>`, true);
    } catch (e) { el.disabled = false; toast("Access not created: " + e.message); }
  },
  b2bInviteCopy() { copyText($("#ivL").value); },
});
