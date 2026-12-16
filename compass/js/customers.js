/* Customers: CRM list, customer file with tabs (overview, sales history, wines & prices, account, contacts, activity, details) */
"use strict";
const CTYPES = ["Restaurant / bar", "Hotel", "Retail / wine shop", "Corporate / trade", "Private client", "Distributor"];
const TIERS = ["Wholesale", "Retail", "MSP", "Trade special", "Staff"];
const TERMS = ["Due on receipt", "7 days", "14 days", "30 days", "45 days", "60 days", "Prepaid"];
const ACT_TYPES = [["Call", "☎"], ["Visit", "⌂"], ["Tasting", "🍷"], ["Email", "✉"], ["Note", "✎"], ["Task", "☐"]];
const custHealth = n => { const s = cstats(n); if (!s.n) return ["No order", ""]; const gap = dayDiff(s.last, ASOF); return gap <= 21 ? ["Active", "g"] : gap <= 40 ? ["Slowing", "a"] : ["Dormant", "r"]; };

const custDefs = () => { const uniq = f => [...new Set(customers.map(f).filter(Boolean))].sort();
  return [{ k: "q", l: "Search", type: "text", pick: "cust", ph: "Name or address…", get: c => c.name + " " + c.addr },
    { k: "rep", l: "Rep", type: "sel", opts: [...new Set(uniq(c => custRep(c.name)).concat(settings.me))], get: c => custRep(c.name) },
    { k: "type", l: "Type", type: "sel", opts: CTYPES, get: c => c.type }, { k: "tier", l: "Price tier", type: "sel", opts: uniq(c => c.tier), get: c => c.tier }, { k: "terms", l: "Payment terms", type: "sel", opts: TERMS, get: c => c.terms },
    { k: "health", l: "Status", type: "sel", opts: ["Active", "Slowing", "Dormant", "No order", ["back", "Slowing or dormant"]], get: c => custHealth(c.name)[0], match: (c, v) => v === "back" ? ["Slowing", "Dormant"].includes(custHealth(c.name)[0]) : custHealth(c.name)[0] === v },
    { k: "last", l: "Last order", type: "date", get: c => cstats(c.name).last }, { k: "rev", l: "Revenue Nov–Dec", type: "range", get: c => cstats(c.name).rev }, { k: "due", l: "Balance", type: "range", get: c => custDue(c.name) }]; };
const CUST_COLS = [
  { k: "name", l: "Customer", f: c => `<div style="display:flex;gap:10px;align-items:center"><span class="av" style="width:30px;height:30px;font-size:11px;flex:none;background:${c.type === "Private client" ? "var(--brass)" : "var(--g)"}">${esc(initials(c.name))}</span><div><b>${esc(c.name)}</b>${c.isNew ? " " + badge("new", "au") : ""}<div class="small muted">${esc(c.type)}</div></div></div>` },
  { k: "rep", l: "Rep", s: c => custRep(c.name), f: c => esc(custRep(c.name)) }, { k: "last", l: "Last order", s: c => cstats(c.name).last, f: c => fmtD(cstats(c.name).last) || `<span class="muted">—</span>` },
  { k: "health", l: "Status", s: c => custHealth(c.name)[0], f: c => { const h = custHealth(c.name); return badge(h[0], h[1]); } },
  { k: "n", l: "Orders", n: 1, s: c => cstats(c.name).n, f: c => num(cstats(c.name).n) }, { k: "rev", l: "Nov–Dec", n: 1, s: c => cstats(c.name).rev, f: c => money(cstats(c.name).rev) },
  { k: "due", l: "Balance", n: 1, s: c => custDue(c.name), f: c => custDue(c.name) > 0 ? `<span class="${c.hold ? "red b" : ""}">${money(custDue(c.name), 2)}</span>` : `<span class="muted">—</span>` },
  { k: "tier", l: "Price tier", off: true, f: c => esc(c.tier) }, { k: "terms", l: "Payment terms", off: true, f: c => esc(c.terms) }, { k: "addr", l: "Address", off: true, f: c => esc(c.addr) }];
V.customers = () => {
  const me = settings.me, init = { rep: settings.role === "sales" ? me : "" }, defs = custDefs(), list = listFilter("cust", defs, customers, init);
  const views = [{ n: "My customers", flt: { rep: me } }, { n: "All customers", flt: { rep: "" } }, { n: "To win back", flt: { health: "back" } }, { n: "Balance due", flt: { due_from: "0.01" } }];
  return ph("Customers", "Every client who ordered in November – December, with their history, wines, prices, balance, contacts and your follow-up notes.",
    `<button class="btn pri" data-act="custNew">+ New customer</button>`, "Sell") +
    listBar("cust", defs, views, init) +
    `<div class="small muted" style="margin:0 0 8px">${plural(list.length, "customer")} · ${money(sum(list, c => cstats(c.name).rev))} confirmed Nov–Dec · ${money(sum(list, c => custDue(c.name)))} balance due</div>` +
    `<div class="card">${table("cust", listCols("cust", CUST_COLS), list, { sort: "rev", dir: -1, href: c => "#/customer/" + encodeURIComponent(c.name), empty: "No customer matches these filters." })}</div>`;
};

V.customer = name => {
  const c = CM[name]; if (!c) return ph("Customer not found", "", `<a class="btn" href="#/customers">All customers</a>`);
  const s = cstats(name), p = CPROF.get(name), u = ui("c-" + name, { tab: "overview", st: "all" });
  const acts = ACTS.all().filter(a => a.cust === name);
  const h = custHealth(name); const gap = s.last ? dayDiff(s.last, ASOF) : null;
  const contacts = p.contacts || [], addrs = p.addresses || [];
  const T = [["overview", "Overview"], ["sales", "Sales history", s.rows.length], ["wines", "Wines & prices", s.top.length], ["account", "Account", s.unpaid.length], ["contacts", "Contacts & addresses", contacts.length + addrs.length], ["activity", "Activity", acts.length], ["details", "Details"]];
  let body = "";
  if (u.tab === "overview") {
    const tasks = acts.filter(a => a.type === "Task" && !a.done);
    body = `<div class="grid g4 mb">${kpi("Nov–Dec revenue", money(s.rev), plural(s.n, "order"), "", "dark")}${kpi("Average order", money(s.n ? s.rev / s.n : 0), s.n > 1 ? `every ~${Math.round(dayDiff(s.first, s.last) / (s.n - 1))} days` : "")}
      ${kpi("Last order", s.last ? fmtDs(s.last) : "—", gap != null ? gap + " days ago" : "")}${kpi("Balance due", money(custDue(name), 2), c.hold ? "on credit hold" : s.unpaid.length + " unpaid invoice(s)")}</div>
    <div class="grid g21"><div>
      <div class="card"><h3>Latest documents<span class="r"><a data-act="chip" data-v="c-${esc(name)}" data-key="tab" data-val="sales">All →</a></span></h3>${docTable("c-ov-" + name, s.rows.slice().sort(by(r => r.date, -1)).slice(0, 6), true)}</div>
      <div class="card"><h3>Favourite wines<span class="r"><button class="btn sm" data-act="custQuoteFav" data-c="${esc(name)}">Order favourites</button></span></h3>
        ${s.top.slice(0, 6).map(t => { const pp = PM[t.sku]; return `<div class="list-row"><div class="grow">${plink(t.sku)}<div class="small muted">${num(t.qty)} btl · ${plural(t.n, "order")} · last ${fmtDs(t.last)} at ${money(t.price, 2)}</div></div>${pp ? statusBadge(pp.status) : ""}<span class="small ${pp && pp.avail <= 0 ? "red" : "muted"}">${pp ? num(pp.avail) + " avail." : ""}</span></div>`; }).join("") || `<div class="muted">No order in Nov–Dec.</div>`}</div></div>
      <div><div class="card"><h3>Follow-up</h3>${tasks.map(a => `<div class="list-row"><span class="chk" data-act="actDone" data-id="${a.id}"></span><div class="grow">${esc(a.text)}<div class="small ${a.due && a.due <= ASOF ? "red" : "muted"}">${a.due ? "due " + fmtD(a.due) : "no date"}</div></div></div>`).join("") || `<div class="muted small">No open task.</div>`}
        <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">${ACT_TYPES.map(([t, i]) => `<button class="btn sm" data-act="actNew" data-c="${esc(name)}" data-t="${t}">${i} ${t}</button>`).join("")}</div></div>
      <div class="card"><h3>Main contact</h3>${contacts[0] ? `<div class="b">${esc(contacts[0].name)}</div><div class="small muted">${esc(contacts[0].role || "")}</div><div class="small">${esc(contacts[0].email || "")}${contacts[0].phone ? " · " + esc(contacts[0].phone) : ""}</div>` : `<div class="small muted">No contact yet.</div>`}</div>
      ${p.delivery ? `<div class="card"><h3>Delivery instructions</h3><div class="small">${esc(p.delivery)}</div></div>` : ""}</div></div>`;
  }
  if (u.tab === "sales") { const F = { all: () => 1, quote: r => r.kind === "quote", order: r => r.kind === "order", inv: r => r.invoiced, unpaid: r => r.invoiced && !r.paid };
    body = `<div class="tbar">${chips("c-" + name, "st", [["all", "All", s.rows.length], ["quote", "Unconfirmed", s.quotes.length], ["order", "Confirmed", s.orders.length], ["inv", "Invoices", s.rows.filter(F.inv).length], ["unpaid", "Unpaid", s.unpaid.length]])}</div><div class="card">${docTable("c-s-" + name, s.rows.filter(F[u.st] || F.all))}</div>`; }
  if (u.tab === "wines") { const words = norm(u.q || "").split(/\s+/).filter(Boolean);
    const bought = !words.length ? s.top : s.top.filter(t => { const p = PM[t.sku] || {}, hay = norm([pname(t.sku), t.sku, p.brand, p.region, p.appellation, p.grape, p.country].filter(Boolean).join(" ")); return words.every(w => hay.includes(w)); });
    body = `<div class="tbar"><input class="inp" style="width:340px;max-width:100%" type="search" placeholder="Has ${esc(name)} bought…? Wine, producer, SKU" value="${esc(u.q || "")}" data-in="uiSet" data-v="c-${esc(name)}" data-key="q" data-pick="wine" data-pickfree autocomplete="off"><span class="sp"></span>
      ${words.length ? `<span class="small ${bought.length ? "" : "red"}">${bought.length ? `Yes: ${plural(bought.length, "wine")}, ${num(sum(bought, t => t.qty))} btl` : "Not in their Nov–Dec 2026 purchases"}</span>` : ""}</div><div class="card">${table("c-w-" + name, [
      { k: "sku", l: "Wine", s: t => pname(t.sku), f: t => plink(t.sku) + `<div class="small muted">${esc(t.sku)}</div>` }, { k: "qty", l: "Bottles", n: 1 }, { k: "n", l: "Orders", n: 1 }, { k: "last", l: "Last bought", f: t => fmtD(t.last) },
      { k: "price", l: "Last price", n: 1, f: t => money(t.price, 2) }, { k: "ws", l: "Wholesale", n: 1, s: t => PM[t.sku]?.ws || 0, f: t => PM[t.sku] ? money(PM[t.sku].ws, 2) : "" },
      { k: "avail", l: "Available", n: 1, s: t => PM[t.sku]?.avail ?? -1, f: t => PM[t.sku] ? `<span class="${PM[t.sku].avail <= 0 ? "red" : ""}">${num(PM[t.sku].avail)}</span>` : "" },
      { k: "st", l: "Stock", s: t => PM[t.sku]?.status || "", f: t => PM[t.sku] ? statusBadge(PM[t.sku].status) : "" },
      { k: "a", l: "", sort: false, f: t => `<button class="btn sm" data-act="custQuoteSku" data-c="${esc(name)}" data-sku="${esc(t.sku)}">+ Order</button>` }], bought, { sort: "qty", dir: -1, empty: words.length ? "No purchase matches this search." : "No wine bought in Nov–Dec." })}</div>`; }
  if (u.tab === "account") { const ages = s.unpaid.map(r => dayDiff(r.date, ASOF));
    body = `<div class="grid g4 mb">${kpi("Balance due", money(custDue(name), 2), c.hold ? "credit hold" : "Cin7 " + money(c.due, 2) + " + invoiced here")}${kpi("Unpaid invoices", s.unpaid.length, money(sum(s.unpaid, r => r.due)))}${kpi("Oldest unpaid", ages.length ? Math.max(...ages) + " days" : "—", "")}${kpi("Credit limit", p.credit ? money(p.credit) : "—", "terms " + c.terms)}</div>
    <div class="card"><h3>Unpaid invoices<span class="r">${s.unpaid.length ? `<button class="btn sm" data-act="custRemind" data-c="${esc(name)}">Payment reminder</button>` : ""}</span></h3>${table("c-a-" + name, [{ k: "no", l: "Order", f: r => dlink(r) }, { k: "date", l: "Date", f: r => fmtD(r.date) },
      { k: "age", l: "Age", n: 1, s: r => dayDiff(r.date, ASOF), f: r => { const a = dayDiff(r.date, ASOF); return `<span class="${a > 60 ? "red b" : a > 30 ? "amber" : ""}">${a} d</span>`; } }, { k: "pay", l: "Payment", f: payBadge }, { k: "due", l: "To pay", n: 1, f: r => money(r.due, 2) }], s.unpaid, { sort: "age", dir: -1, empty: "Nothing unpaid. 👍" })}</div>
    <div class="card"><h3>How this links to QuickBooks</h3><p class="small muted" style="margin:0">Invoices and payments come from Cin7, which syncs them with QuickBooks Online. Invoices created here must be keyed into Cin7 (import file on each order) to reach QuickBooks.</p></div>`; }
  if (u.tab === "contacts") body = `<div class="grid g2"><div class="card"><h3>Contacts<span class="r"><button class="btn sm" data-act="contactNew" data-c="${esc(name)}">+ Contact</button></span></h3>
      ${contacts.map((x, i) => `<div class="list-row"><span class="av" style="width:34px;height:34px;flex:none">${esc(initials(x.name))}</span><div class="grow"><b>${esc(x.name)}</b> <span class="small muted">${esc(x.role || "")}</span><div class="small">${x.email ? `<a href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : ""}${x.phone ? " · " + esc(x.phone) : ""}</div>${x.note ? `<div class="small muted">${esc(x.note)}</div>` : ""}</div><button class="btn sm" data-act="contactEdit" data-c="${esc(name)}" data-i="${i}">Edit</button></div>`).join("") || `<div class="empty">No contact yet — add the buyer, sommelier, accounts…</div>`}</div>
    <div class="card"><h3>Addresses<span class="r"><button class="btn sm" data-act="addrNew" data-c="${esc(name)}">+ Address</button></span></h3>
      <div class="list-row"><div class="grow"><b>Billing (Cin7)</b><div class="small">${esc(c.addr || "—")}</div></div></div>
      ${addrs.map((a, i) => `<div class="list-row"><div class="grow"><b>${esc(a.label || "Delivery")}</b><div class="small">${esc(a.addr)}</div>${a.hours ? `<div class="small muted">Hours: ${esc(a.hours)}</div>` : ""}</div><button class="btn sm danger" data-act="addrDel" data-c="${esc(name)}" data-i="${i}">✕</button></div>`).join("")}
      <div class="form" style="grid-template-columns:1fr;margin-top:12px"><label>Delivery instructions<textarea rows="3" data-in="cprof" data-c="${esc(name)}" data-f="delivery" placeholder="e.g. back door, before 11am, call the sommelier">${esc(p.delivery || "")}</textarea></label></div></div></div>`;
  if (u.tab === "activity") { const ev = acts.map(a => ({ d: a.date, html: `<b>${(ACT_TYPES.find(t => t[0] === a.type) || ["", "•"])[1]} ${esc(a.type)}</b> — ${esc(a.text)}${a.type === "Task" ? ` ${a.done ? badge("done", "g") : badge(a.due ? "due " + fmtDs(a.due) : "open", a.due && a.due <= ASOF ? "r" : "a")}` : ""}<div class="small muted">${esc(a.by)}</div>`, cls: a.type === "Task" && !a.done ? "au" : "done", id: a.id }))
      .concat(s.rows.map(r => ({ d: r.date, html: `${r.kind === "credit" ? "Credit note" : "Order"} ${dlink(r)} · ${money(r.total)} ${docBadge(r)}`, cls: "" })) ).sort(by(x => x.d, -1));
    body = `<div class="grid g12"><div class="card"><h3>Log something</h3><div class="form" style="grid-template-columns:1fr 1fr"><label>Type<select id="acType">${ACT_TYPES.map(t => `<option>${t[0]}</option>`).join("")}</select></label><label>Date / due<input type="date" id="acDate" value="${ASOF}"></label>
      <label class="full">What happened / what to do<textarea id="acText" rows="4" placeholder="e.g. Tasted the new vintage with the sommelier — wants 2 cases in January"></textarea></label></div><button class="btn pri" style="margin-top:12px" data-act="actSave" data-c="${esc(name)}">Save</button></div>
      <div class="card"><h3>Timeline</h3><ul class="tl">${ev.map(x => `<li class="${x.cls}"><div>${x.html}</div><div class="when">${fmtD(x.d)}${x.id ? ` · <a data-act="actDel" data-id="${x.id}">delete</a>` : ""}</div></li>`).join("") || `<li>No activity.</li>`}</ul></div></div>`; }
  if (u.tab === "details") { const f = (k, l, v, type = "text", full) => `<label class="${full ? "full" : ""}">${l}<input type="${type}" value="${esc(v ?? "")}" data-in="cprof" data-c="${esc(name)}" data-f="${k}"></label>`;
    const sel = (k, l, opts, v) => `<label>${l}<select data-in="cprof" data-c="${esc(name)}" data-f="${k}">${opts.map(o => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
    body = `<div class="grid g2"><div class="card"><h3>General</h3><div class="form">${sel("type", "Customer type", CTYPES, c.type)}${sel("tier", "Price tier", TIERS, c.tier)}${sel("terms", "Payment terms", TERMS.concat(TERMS.includes(c.terms) ? [] : [c.terms]), c.terms)}
      ${sel("rep", "Sales rep", [...new Set([custRep(name), ...REPS, settings.me])].filter(Boolean), custRep(name))}${f("credit", "Credit limit (SGD)", p.credit, "number")}${sel("status", "Status", ["Active", "On hold", "Inactive"], p.status || (c.hold ? "On hold" : "Active"))}
      ${f("tags", "Tags (comma separated)", p.tags, "text", 1)}${f("uen", "UEN / company number", p.uen)}${f("web", "Website / Instagram", p.web)}</div></div>
      <div class="card"><h3>From Cin7</h3><dl class="kv"><dt>Name</dt><dd>${esc(c.name)}</dd><dt>Billing address</dt><dd>${esc(c.addr || "—")}</dd><dt>Cin7 balance</dt><dd>${money(c.due, 2)}</dd><dt>Credit hold</dt><dd>${c.hold ? "Yes" : "No"}</dd><dt>Currency · tax</dt><dd>SGD · GST 9% (standard-rated)</dd><dt>First order (beta)</dt><dd>${fmtD(s.first) || "—"}</dd></dl>
        <p class="small muted">Changes here stay in Compass — remember to update Cin7 if they matter for invoices.</p></div></div>`; }
  if (typeof portalTab === "function") { T.push(["portal", "Portal", portalCount(name)]); if (u.tab === "portal") body = portalTab(name); }
  return `<div class="crumb"><a href="#/customers">Customers</a> › ${esc(name)}</div>
    <div class="hero"><div class="pic" style="${c.type === "Private client" ? "background:var(--brass)" : ""}">${esc(initials(name))}</div><div><h1>${esc(name)}</h1>
      <div class="meta">${badge(c.type, "gr")} ${badge(h[0], h[1])} <span class="tag">${esc(c.tier)}</span> <span class="tag">${esc(c.terms)}</span> ${custRep(name) ? `<span class="tag">rep ${esc(custRep(name))}</span>` : ""} ${c.hold ? badge("credit hold", "r") : ""}${(p.tags || "").split(",").filter(x => x.trim()).map(t => ` <span class="tag">#${esc(t.trim())}</span>`).join("")}</div>
      <div class="small muted" style="margin-top:6px">${esc(c.addr || "")}</div></div>
      <div class="act"><button class="btn" data-act="actNew" data-c="${esc(name)}" data-t="Call">☎ Log</button><button class="btn" data-act="aiFor" data-c="${esc(name)}">✦ AI order</button><button class="btn pri" data-act="custQuote" data-c="${esc(name)}">+ New order</button>${typeof portalTab === "function" ? `<button class="btn" data-act="b2bInvite" data-c="${esc(name)}">Create B2B access</button>` : ""}</div></div>` +
    tabs("c-" + name, T) + body;
};
const docTable = (id, rows, compact) => table(id, [{ k: "no", l: "No.", f: r => `<b>${dlink(r)}</b>` }, { k: "date", l: "Date", f: r => fmtD(r.date) },
  { k: "status", l: "Status", f: docBadge }, ...(compact ? [] : [{ k: "ful", l: "Fulfilment", f: r => fulBadge(r.ful) }, { k: "pay", l: "Invoice", f: payBadge }, { k: "rep", l: "Rep" }]), { k: "total", l: "Total", n: 1, f: r => money(r.total, 2) }], rows,
  { sort: compact ? null : "date", dir: -1, href: r => "#/doc/" + encodeURIComponent(r.id), all: compact, nopager: compact, empty: "No document." });

function contactModal(name, i) {
  const x = i != null ? (CPROF.get(name).contacts || [])[i] : {};
  modal(i != null ? "Edit contact" : "New contact", `<div class="form"><label>Name<input id="ctN" value="${esc(x.name || "")}"></label><label>Role<input id="ctR" value="${esc(x.role || "")}" placeholder="Buyer, sommelier, accounts…"></label>
    <label>Email<input id="ctE" value="${esc(x.email || "")}"></label><label>Phone<input id="ctP" value="${esc(x.phone || "")}"></label><label class="full">Note<input id="ctNo" value="${esc(x.note || "")}"></label></div>`,
    `${i != null ? `<button class="btn danger" data-act="contactDel" data-c="${esc(name)}" data-i="${i}">Remove</button><span style="flex:1"></span>` : ""}<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="contactSave" data-c="${esc(name)}" data-i="${i ?? ""}">Save</button>`);
}
const quoteFor = (name, lines) => { const d = newDoc({ kind: "quote", customer: name, lines: lines.map(l => ({ sku: l.sku, qty: l.qty || caseSizeOf(PM[l.sku]), price: lastPrice(name, l.sku) })), source: "Customer file" }); location.hash = "#/doc/" + d.id; };

Object.assign(ACT, {
  custNew() { modal("New customer", `<div class="form"><label class="full">Name<input id="ncN" placeholder="Company or person"></label><label>Type<select id="ncT">${CTYPES.map(t => `<option>${t}</option>`).join("")}</select></label>
      <label>Payment terms<select id="ncTe">${TERMS.map(t => `<option ${t === "30 days" ? "selected" : ""}>${t}</option>`).join("")}</select></label><label class="full">Billing address<input id="ncA"></label>
      <label>Contact name<input id="ncC"></label><label>Contact email<input id="ncE"></label></div><p class="small muted">Created here only — add it in Cin7 too before invoicing.</p>`,
      `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="custCreate">Create</button>`); },
  custCreate() { const n = $("#ncN").value.trim(); if (!n) return; if (customers.some(c => norm(c.name) === norm(n))) { toast("This customer already exists"); return; }
    newCustomer(n, { addr: $("#ncA").value.trim(), prof: { type: $("#ncT").value, terms: $("#ncTe").value, rep: settings.me, contacts: $("#ncC").value.trim() ? [{ name: $("#ncC").value.trim(), email: $("#ncE").value.trim(), role: "Main contact" }] : [] } }); closeModal(); location.hash = "#/customer/" + encodeURIComponent(n); },
  custQuote(el) { quoteFor(el.dataset.c, []); },
  custQuoteFav(el) { quoteFor(el.dataset.c, cstats(el.dataset.c).top.filter(t => PM[t.sku] && PM[t.sku].avail > 0).slice(0, 6).map(t => ({ sku: t.sku }))); },
  custQuoteSku(el) { quoteFor(el.dataset.c, [{ sku: el.dataset.sku }]); },
  aiFor(el) { Object.assign(AIS, { customer: el.dataset.c, text: "", lines: [], note: "" }); location.hash = "#/ai"; },
  custRemind(el) { const n = el.dataset.c; const s = cstats(n); showMail(`Payment reminder — ${n}`, (CPROF.get(n).contacts || []).find(x => /account|finance/i.test(x.role || ""))?.email || (CPROF.get(n).contacts || [])[0]?.email || "",
    `Dear ${n},\n\nOur records show the following invoices are still open:\n\n${s.unpaid.map(r => `  ${r.invNo || r.no} · ${fmtD(r.date)} · ${sgd(r.due)}`).join("\n")}\n\nTotal ${sgd(sum(s.unpaid, r => r.due))}.\nCould you please arrange payment at your earliest convenience, or let us know if it has already been settled.\n\nThank you,\n${settings.me}\n${CO.name}`); },
  contactNew(el) { contactModal(el.dataset.c); }, contactEdit(el) { contactModal(el.dataset.c, +el.dataset.i); },
  contactSave(el) { const n = el.dataset.c; const cs = (CPROF.get(n).contacts || []).slice(); const x = { name: $("#ctN").value.trim(), role: $("#ctR").value.trim(), email: $("#ctE").value.trim(), phone: $("#ctP").value.trim(), note: $("#ctNo").value.trim() };
    if (!x.name) return; if (el.dataset.i !== "") cs[+el.dataset.i] = x; else cs.push(x); CPROF.set(n, { contacts: cs }); CM[n].prof = CPROF.get(n); closeModal(); rerender(); },
  contactDel(el) { const n = el.dataset.c; const cs = (CPROF.get(n).contacts || []).slice(); cs.splice(+el.dataset.i, 1); CPROF.set(n, { contacts: cs }); closeModal(); rerender(); },
  addrNew(el) { modal("New delivery address", `<div class="form"><label>Label<input id="adL" value="Delivery"></label><label>Receiving hours<input id="adH" placeholder="e.g. 10:00–14:00"></label><label class="full">Address<input id="adA"></label></div>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="addrSave" data-c="${esc(el.dataset.c)}">Save</button>`); },
  addrSave(el) { const n = el.dataset.c; const a = (CPROF.get(n).addresses || []).slice(); a.push({ label: $("#adL").value, addr: $("#adA").value, hours: $("#adH").value }); CPROF.set(n, { addresses: a }); closeModal(); rerender(); },
  addrDel(el) { const n = el.dataset.c; const a = (CPROF.get(n).addresses || []).slice(); a.splice(+el.dataset.i, 1); CPROF.set(n, { addresses: a }); rerender(); },
  actNew(el) { const u = ui("c-" + el.dataset.c, { tab: "overview" }); u.tab = "activity"; if (!location.hash.includes("/customer/")) location.hash = "#/customer/" + encodeURIComponent(el.dataset.c); else rerender(); setTimeout(() => { if ($("#acType")) { $("#acType").value = el.dataset.t; $("#acText").focus(); } }, 30); },
  actSave(el) { const t = $("#acText").value.trim(); if (!t) { toast("Write something first"); return; } ACTS.upsert({ id: uid("A"), cust: el.dataset.c, type: $("#acType").value, date: $("#acDate").value || ASOF, due: $("#acType").value === "Task" ? $("#acDate").value : "", text: t, by: settings.me, done: false }); toast("Saved"); rerender(); },
  actDone(el) { const a = ACTS.get(el.dataset.id); a.done = true; ACTS.upsert(a); rerender(); },
  actDel(el) { ACTS.remove(el.dataset.id); rerender(); },
});
Object.assign(INP, {
  cprof(el) { const n = el.dataset.c, f = el.dataset.f; const v = f === "credit" ? +el.value || 0 : el.value; CPROF.set(n, { [f]: v }); const c = CM[n]; c.prof = CPROF.get(n); if (["type", "tier", "terms"].includes(f)) c[f] = v; if (f === "rep") resetStats(); if (!["delivery", "tags", "uen", "web", "credit"].includes(f)) rerender(); },
});
LIVE.add("cprof");
