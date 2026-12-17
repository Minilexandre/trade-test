/* Sales: home, AI order desk, orders (unconfirmed → confirmed) → invoices */
"use strict";

/* ---------- documents ---------- */
/* typed quantities, prices and discounts stay within what makes sense */
const clampField = (f, v) => { const n = Math.max(0, +v || 0); return f === "qty" ? Math.round(n) : f === "disc" ? Math.min(100, n) : n; };
const QSTAGES = [["Order", "prepared & sent"], ["Confirmed", "by the client"], ["Warehouse", "picked & delivered"], ["Invoice", "tax invoice issued"], ["Paid", "payment received"]];
function docStage(r) {
  if (r.paid) return 5; if (r.invoiced) return 4;
  if (r.kind === "quote") return 0;
  if (r.src === "here") return r.doc.status === "Delivered" ? 3 : 2 - (r.doc.status === "Authorised" ? 1 : 0);
  return r.ful === "FULFILLED" ? 3 : 2 - (OPEN_FUL.has(r.ful) ? 1 : 0);
}
/* delivery addresses of a customer, the first saved one being the default */
const shipChoices = n => [...(CPROF.get(n).addresses || []).filter(a => a.addr).map(a => [a.addr, (a.label || "Delivery") + " — " + a.addr]), ...(CM[n]?.addr ? [[CM[n].addr, "Main address — " + CM[n].addr]] : [])];
const defaultShipTo = n => n ? shipChoices(n)[0]?.[0] || "" : "";
function newDoc(o) {
  const kind = o.kind || "quote";
  const d = { id: uid("D"), kind, quoteNo: "", orderNo: "GSO-" + String(seq("o")).padStart(4, "0"),
    invNo: "", paid: false, status: kind === "quote" ? "Draft" : "Authorised", date: today(), customer: o.customer || "", ref: o.ref || "", delivery: o.delivery || "",
    validUntil: kind === "quote" ? addDays(today(), +settings.quoteDays || 14) : "", rep: o.rep || (o.customer && custRep(o.customer)) || settings.me, shipTo: defaultShipTo(o.customer), loc: settings.defaultWh, terms: CM[o.customer]?.terms || "",
    lines: (o.lines || []).map(l => ({ sku: l.sku, qty: +l.qty || 0, price: +l.price || 0, disc: +l.disc || 0, comment: l.comment || "" })), note: o.note || "",
    source: o.source || "Manual", message: o.message || "", history: [{ d: today(), t: `Order created${kind === "quote" ? " (unconfirmed)" : ""} · ${o.source || "manual"} · ${settings.me}` }] };
  DOCS.upsert(d); resetStats(); return d;
}
const logDoc = (d, t) => { (d.history ||= []).push({ d: today(), t: t + " · " + settings.me }); };
function docPrintData(r, as) {
  const c = CM[r.customer] || { name: r.customer, addr: "" }; const d = r.doc || {};
  if (r.kind === "credit") return { title: "Credit Note", no: r.no, date: r.date, to: { name: c.name, addr: c.addr, email: (c.prof?.contacts || [])[0]?.email || "" }, toLabel: "Credit to", meta: [["Against invoice", d.invRef], ["Reason", d.reason], ["Sales rep", r.rep]], lines: r.lines.map(l => ({ ...l, name: pname(l.sku) })), terms: "Credit to be deducted or refunded" };
  const title = as === "invoice" ? "Tax Invoice" : as === "order" ? "Sales Order" : "Quote";
  const no = as === "invoice" ? (d.invNo || r.no) : as === "order" ? (d.orderNo || r.no) : (d.quoteNo || d.orderNo || r.no);
  return { title, no, date: as === "invoice" ? (d.invDate || r.date) : r.date, to: { name: c.name, addr: c.addr, email: (c.prof?.contacts || [])[0]?.email || "" },
    toLabel: as === "quote" ? "Quote to" : as === "invoice" ? "Bill to" : "Order for", meta: [["Customer PO", r.ref], ["Delivery", fmtD(r.reqBy)], ...(as === "quote" && d.validUntil ? [["Valid until", dmy(d.validUntil)]] : []), ["Sales rep", r.rep]],
    ...(d.shipTo && d.shipTo !== c.addr ? { shipLabel: "Deliver to", shipTo: { name: c.name, addr: d.shipTo } } : {}),
    lines: r.lines.map(l => ({ ...l, name: pname(l.sku) })), terms: d.terms || c.terms, conditions: as === "quote" ? "Prices in SGD excluding GST. Subject to availability at the time of order." : "",
    stamp: as === "invoice" && r.paid ? "PAID" : "" };
}
const docText = (r, as) => { const p = docPrintData(r, as); const sub = sum(p.lines, lineTotal);
  return `Dear ${p.to.name},\n\nPlease find our ${p.title.toLowerCase()} ${p.no}${r.ref ? " (your ref " + r.ref + ")" : ""}:\n\n` + p.lines.map(l => `  ${String(l.qty).padStart(4)} × ${l.name}  @ ${sgd(l.price)}${l.disc ? " −" + l.disc + "%" : ""}`).join("\n") +
    `\n\nSubtotal ${sgd(sub)} · GST 9% ${sgd(sub * CO.gst)} · Total ${sgd(sub * (1 + CO.gst))}${as === "quote" && r.doc?.validUntil ? "\nValid until " + fmtD(r.doc.validUntil) : ""}\nPayment terms: ${p.terms}\n\nBest regards,\n${settings.me}\n${CO.name}\n${CO.email}`; };

/* ---------- HOME ---------- */
V.home = () => {
  const role = settings.role, me = settings.me;
  const rows = allRows(); const month = ASOF.slice(0, 7), prevM = "2026-11";
  const mine = rows.filter(r => role !== "sales" || isMine(r));
  const ords = mine.filter(r => (r.kind === "order" || r.kind === "credit") && !r.void);
  const mtd = sum(ords.filter(r => r.date.startsWith(month)), r => r.total), prev = sum(ords.filter(r => r.date.startsWith(prevM)), r => r.total);
  const openQ = mine.filter(r => r.kind === "quote" && (r.src === "here" ? ["Draft", "Sent"].includes(r.status) : r.status === "QUOTE IN PROGRESS"));
  const toShip = rows.filter(r => r.open && !DISP.get(r.id)?.batch);
  const unpaid = mine.filter(r => r.invoiced && !r.paid);
  const crit = products.filter(p => (p.status === "Critical" || p.status === "Out") && p.isWine);
  const pos = PO.all(), ships = SHIP.all();
  let k;
  if (role === "sales") k = kpi("My sales · Dec", money(mtd), `Nov ${money(prev)}`, "#/sales", "dark") + kpi("Unpaid invoices", unpaid.length, money(sum(unpaid, r => r.due)), "#/accounting") + kpi("Wines running out", crit.filter(p => (PHIST[p.sku] || []).some(h => custRep(h.customer) === me)).length, "that your clients buy", "#/products");
  else if (role === "admin") k = kpi("To send to warehouse", toShip.length, `${toShip.filter(r => r.ful === "NOT AVAILABLE").length} waiting for stock`, "#/warehouse", "dark") + kpi("Batches in progress", BATCH.all().filter(b => b.status !== "Delivered").length, "sent, not delivered", "#/warehouse") +
    kpi("Orders to invoice", rows.filter(r => r.kind === "order" && !r.invoiced && !r.void && (r.ful === "FULFILLED")).length, "delivered, no invoice yet", "#/sales") + kpi("Unpaid invoices", unpaid.length, money(sum(unpaid, r => r.due)), "#/accounting");
  else if (role === "purchasing") k = kpi("Wines to reorder", crit.length, "critical or out · allocations excluded", "#/products", "dark") + kpi("Open POs", pos.filter(p => p.status !== "Received").length, money(sum(pos.filter(p => p.status !== "Received"), poValue)) + " at cost", "#/purchasing") +
    kpi("Shipments on the water", ships.filter(s => s.status === "On water").length, `${ships.filter(s => s.status === "Booked").length} booked`, "#/shipments") + kpi("New products", NEWP.all().length, "created here · to add in Cin7", "#/products");
  else k = kpi("Orders to pick", toShip.length, "open orders", "#/warehouse", "dark") + kpi("Batches to prepare", BATCH.all().filter(b => b.status === "Sent").length, "sent by admins", "#/warehouse") +
    kpi("Shipments arriving", ships.filter(s => s.eta && dayDiff(ASOF, s.eta) <= 14 && s.status !== "Delivered").length, "next 14 days", "#/shipments") + kpi("Wines in stock", num(products.filter(p => p.onHand > 0).length), "", "#/products");
  const att = [];
  if (role === "sales" || role === "admin") {
    openQ.filter(r => r.src === "here" && r.doc.validUntil && r.doc.validUntil <= addDays(ASOF, 3)).forEach(r => att.push(["a", `Unconfirmed order ${dlink(r)} for ${clink(r.customer)} expires ${fmtD(r.doc.validUntil)}`]));
    mine.filter(r => r.kind === "order" && r.ful === "NOT AVAILABLE").slice(0, 4).forEach(r => att.push(["r", `${dlink(r)} for ${clink(r.customer)} is waiting for stock`]));
    ACTS.all().filter(a => a.type === "Task" && !a.done && (role !== "sales" || a.by === me)).slice(0, 4).forEach(a => att.push([a.due && a.due <= ASOF ? "r" : "b", `Task for ${clink(a.cust)}: ${esc(a.text)}${a.due ? " · " + fmtDs(a.due) : ""}`]));
    customers.filter(c => (role !== "sales" || custRep(c.name) === me) && cstats(c.name).n >= 3).map(c => { const st = cstats(c.name); const gap = dayDiff(st.last, ASOF); const avg = dayDiff(st.first, st.last) / Math.max(1, st.n - 1); return { c, gap, avg }; })
      .filter(x => x.gap > Math.max(14, x.avg * 2)).sort(by(x => x.gap, -1)).slice(0, 5).forEach(x => att.push(["a", `${clink(x.c.name)} usually orders every ${Math.round(x.avg)} days — nothing for ${x.gap} days`]));
  }
  if (role === "purchasing" || role === "warehouse") { ships.filter(s => s.status === "On water").forEach(s => att.push(["b", `Shipment <a href="#/shipment/${s.id}">${esc(s.ref)}</a> on the water · ETA ${fmtD(s.eta) || "tbc"}`])); pos.filter(p => p.status === "Draft").slice(0, 4).forEach(p => att.push(["a", `Draft <a href="#/po/${p.id}">${p.id}</a> · ${esc(p.supplier)} not sent yet`])); }
  if (role === "admin" || role === "warehouse") toShip.slice(0, 5).forEach(r => att.push([r.ful === "NOT AVAILABLE" ? "r" : "a", `${dlink(r)} · ${clink(r.customer)} — ${r.reqBy ? "due " + fmtDs(r.reqBy) : "to dispatch"}`]));
  const W = WSET.get(); const nextC = W.courses.filter(c => c.exam && c.exam >= ASOF).sort(by(c => c.exam, 1))[0];
  if (nextC) att.push(["b", `WSET: <a href="#/course/${nextC.id}">${esc(nextC.title)}</a>${/exam/i.test(nextC.title) ? "" : " — exam " + fmtD(nextC.exam)}`]);
  const recent = rows.filter(r => role !== "sales" || isMine(r)).sort(by(r => r.date + r.id, -1)).slice(0, 8);
  const dep = crit.sort(by(p => p.rate, -1)).slice(0, 8);
  const greet = `Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}, ${esc(me)}`;
  return `<div class="hello"><div><div class="eyebrow" style="font:600 10.5px var(--hd);letter-spacing:.24em;text-transform:uppercase;color:var(--brass)">Galiena · ${ROLES[role]}</div><h1>${greet}</h1>
      <div class="sub">Cin7 snapshot of ${fmtD(ASOF)} · beta limited to November – December 2026</div></div>
      <div class="act">${role === "purchasing" ? `<a class="btn gold" href="#/poimport">⇪ PO from supplier invoice</a>` : `<a class="btn gold" href="#/ai">✦ Order with AI</a><button class="btn" data-act="docNew">+ New order</button>`}</div></div>
    <div class="grid ${role === "sales" ? "g3" : "g4"} mb">${k}</div>
    <div class="grid g21"><div>
      <div class="card"><h3>Needs attention<span class="r">${att.length} items</span></h3><ul class="att">${att.map(([c, t]) => `<li><span class="dot ${c}" style="margin-top:6px"></span><div>${t}</div></li>`).join("") || `<li class="muted">All clear.</li>`}</ul></div>
      <div class="card"><h3>${role === "sales" ? "My latest documents" : "Latest documents"}<span class="r"><a href="#/sales">All sales →</a></span></h3>
        ${table("home-docs", [{ k: "no", l: "No.", f: r => dlink(r) }, { k: "date", l: "Date", f: r => fmtD(r.date) }, { k: "customer", l: "Customer", f: r => clink(r.customer) },
          { k: "status", l: "Status", f: docBadge }, { k: "total", l: "Total", n: 1, f: r => money(r.total) }], recent, { all: 1, nopager: 1, sort: null })}</div></div>
      <div><div class="card"><h3>Depletion watch<span class="r"><a href="#/products">Products →</a></span></h3>
        ${dep.map(p => `<div class="list-row"><div class="grow"><a href="#/product/${encodeURIComponent(p.sku)}">${esc(p.name)}</a><div class="small muted">${num(p.rate, 1)}/week · ${num(p.avail)} left${p.incoming ? " · " + num(p.incoming) + " incoming" : ""}</div></div>${statusBadge(p.status)}</div>`).join("") || `<div class="muted">Nothing critical.</div>`}
        <div class="small muted" style="margin-top:10px">Allocated domains are left out: they cannot be reordered.</div></div>
      ${ships.length ? `<div class="card"><h3>Shipments<span class="r"><a href="#/shipments">All →</a></span></h3>${ships.slice(0, 4).map(s => `<div class="list-row"><div class="grow"><a href="#/shipment/${s.id}">${esc(s.ref)}</a><div class="small muted">${esc(s.carrier || "carrier tbc")} · ETA ${fmtD(s.eta) || "tbc"}</div></div>${badge(s.status, s.status === "On water" ? "b" : s.status === "Delivered" ? "g" : "")}</div>`).join("")}</div>` : ""}</div></div>`;
};

/* ---------- SALES LIST ---------- */
const salesDefs = rows => { const uniq = f => [...new Set(rows.map(f).filter(Boolean))].sort();
  return [{ k: "q", l: "Search", type: "text", pick: "cust", ph: "Number, customer, PO…", get: r => r.no + " " + r.customer + " " + (r.ref || "") + " " + (r.invNo || "") },
    { k: "stage", l: "Status", type: "sel", opts: [...STAGES, ["todo", "Confirmed, not delivered"]], get: orderStage, match: (r, v) => v === "todo" ? ["Confirmed", "With warehouse", "Partly delivered"].includes(orderStage(r)) : orderStage(r) === v },
    { k: "pay", l: "Payment", type: "sel", opts: ["Paid", "Unpaid", "Part paid", "Credited", ["open", "Not fully paid"]], get: payState, match: (r, v) => v === "open" ? ["Unpaid", "Part paid"].includes(payState(r)) : payState(r) === v },
    { k: "inv", l: "Invoiced", type: "sel", opts: ["Yes", "No"], get: r => r.invoiced ? "Yes" : "No" },
    { k: "ful", l: "Fulfilment", type: "sel", opts: uniq(r => r.ful).map(x => [x, x.toLowerCase()]), get: r => r.ful },
    { k: "rep", l: "Rep", type: "sel", opts: [...new Set(uniq(r => r.rep).concat(settings.me))], get: r => r.rep },
    { k: "customer", l: "Customer", type: "pick", pick: "cust", get: r => r.customer, match: (r, v) => hasWords(r.customer, v) },
    { k: "date", l: "Date", type: "date", get: r => r.date }, { k: "total", l: "Amount", type: "range", get: r => r.total }]; };
const SALES_VIEWS = [{ n: "All orders", flt: {} }, { n: "Unconfirmed", flt: { stage: "Unconfirmed" } }, { n: "Confirmed, not delivered", flt: { stage: "todo" } }, { n: "Created but unpaid", flt: { pay: "open" } },
  { n: "Unpaid invoices", flt: { inv: "Yes", pay: "open" } }, { n: "Invoices", flt: { inv: "Yes" } }, { n: "Credit notes", flt: { stage: "Credit note" } }];
const SALES_COLS = [
  { k: "no", l: "No.", f: r => `<b>${dlink(r)}</b>${r.src === "here" ? " " + badge("here", "au") : ""}${r.invNo && r.kind !== "credit" ? `<div class="small muted">${esc(r.invNo)}</div>` : ""}` },
  { k: "date", l: "Date", f: r => fmtD(r.date) }, { k: "customer", l: "Customer", f: r => clink(r.customer) + (r.ref ? `<div class="small muted">ref ${esc(r.ref)}</div>` : "") }, { k: "rep", l: "Rep" },
  { k: "status", l: "Status", s: orderStage, f: docBadge }, { k: "ful", l: "Fulfilment", f: r => fulBadge(r.ful) }, { k: "pay", l: "Payment", s: payState, f: payBadge },
  { k: "lines", l: "Lines", n: 1, off: true, s: r => r.lines.length, f: r => r.lines.length }, { k: "btl", l: "Bottles", n: 1, off: true, s: r => sum(r.lines, l => l.qty), f: r => num(sum(r.lines, l => l.qty)) },
  { k: "loc", l: "Location", off: true }, { k: "reqBy", l: "Required", off: true, f: r => fmtD(r.reqBy) },
  { k: "total", l: "Total", n: 1, f: r => money(r.total, 2) }];
V.sales = () => {
  const all = allRows(), init = { rep: settings.role === "sales" ? settings.me : "" }, defs = salesDefs(all);
  const list = listFilter("sales", defs, all, init), orders = list.filter(r => r.kind === "order" && !r.void), unpaid = orders.filter(r => r.invoiced && !r.paid);
  return ph("Sales", "Every order, from Cin7 (November – December) and the ones created here. An order stays <i>Unconfirmed</i> until the client says yes.",
    `<button class="btn pri" data-act="docNew">+ New order</button>`, "Sell") +
    listBar("sales", defs, SALES_VIEWS, init) +
    `<div class="small muted" style="margin:0 0 8px">${plural(list.length, "document")} · ${money(sum(list.filter(r => !r.void && r.kind !== "quote"), r => r.total))} confirmed · ${plural(unpaid.length, "unpaid invoice")} (${money(sum(unpaid, r => r.due))})</div>` +
    `<div class="card">${table("sales", listCols("sales", SALES_COLS), list, { sort: "date", dir: -1, href: r => "#/doc/" + encodeURIComponent(r.id), empty: "No order matches these filters." })}</div>`;
};

/* ---------- DOCUMENT PAGE ---------- */
V.doc = id => {
  const r = rowById(id); if (!r) return ph("Document not found", "", `<a class="btn" href="#/sales">Back to sales</a>`);
  if (r.kind === "credit") return creditView(r);
  const here = r.src === "here", d = r.doc, c = CM[r.customer];
  const st = docStage(r);
  const u = ui("doc-" + id, { prev: "" });
  const as = r.invoiced ? "invoice" : r.kind;
  const editable = here && (d.kind === "quote" ? ["Draft", "Sent"].includes(d.status) : d.status === "Authorised" && !d.invNo);
  const credits = DOCS.all().filter(x => x.kind === "credit" && x.srcId === id);
  const canCredit = r.invoiced && r.lines.length && creditable(r).some(l => l.left > 0);
  const title = r.kind === "quote" ? "Order (unconfirmed)" : r.invoiced ? "Order & invoice" : "Sales order";
  let acts = "";
  if (here) {
    if (d.kind === "quote") acts = `${d.status === "Draft" ? `<button class="btn" data-act="docSet" data-id="${id}" data-s="Sent">Mark sent</button>` : ""}<button class="btn" data-act="docMail" data-id="${id}" data-as="quote">Email to client</button><button class="btn" data-act="docPrint" data-id="${id}" data-as="quote">⎙ Print</button>
      <button class="btn danger" data-act="docSet" data-id="${id}" data-s="Lost">Lost</button><button class="btn gold" data-act="docConvert" data-id="${id}">✓ Confirm order</button>`;
    else { acts = `<button class="btn" data-act="docPrint" data-id="${id}" data-as="order">⎙ Order confirmation</button>`;
      if (d.status === "With warehouse") acts += `<button class="btn" data-act="docSet" data-id="${id}" data-s="Delivered">Mark delivered</button>`;
      if (!d.invNo && d.status !== "Cancelled") acts += `<button class="btn gold" data-act="docInvoice" data-id="${id}">Create invoice</button>`;
      if (d.invNo) acts += `<button class="btn" data-act="docPrint" data-id="${id}" data-as="invoice">⎙ Tax invoice</button><button class="btn" data-act="docMail" data-id="${id}" data-as="invoice">Email invoice</button>${r.paid ? "" : `<button class="btn pri" data-act="docPaid" data-id="${id}">Mark paid</button>`}`; }
  } else {
    acts = `<button class="btn" data-act="docPrint" data-id="${id}" data-as="${as}">⎙ Print</button><button class="btn gold" data-act="docCopy" data-id="${id}">Re-order</button>`;
  }
  acts += `<button class="btn" data-act="docPdf" data-id="${id}" data-as="${as}">⬇ Download PDF</button>`;
  if (canCredit) acts += `<button class="btn" data-act="docCredit" data-id="${id}">Credit note…</button>`;
  const sub = sum(r.lines, lineTotal);
  const lineRows = r.lines.map((l, i) => { const p = PM[l.sku]; const short = p && r.kind === "order" && r.open && (here ? p.avail < 0 : l.qty > p.avail);
    return `<tr><td>${p ? plink(l.sku) : esc(l.sku)}<div class="small muted">${esc(l.sku)}${p && isAlloc(p) ? " · " + badge("allocation", "au") : ""}</div></td>
      <td class="n ${short ? "red b" : ""}">${p ? num(p.avail) : "—"}</td>
      <td class="n">${editable ? `<input class="q" type="number" min="0" value="${l.qty}" data-in="docLine" data-id="${id}" data-i="${i}" data-f="qty">` : num(l.qty)}</td>
      <td class="n">${editable ? `<input class="q w" type="number" step="0.01" value="${l.price}" data-in="docLine" data-id="${id}" data-i="${i}" data-f="price">` : money(l.price, 2)}</td>
      <td class="n">${editable ? `<input class="q" style="width:56px" type="number" value="${l.disc || 0}" data-in="docLine" data-id="${id}" data-i="${i}" data-f="disc">` : l.disc ? l.disc + "%" : ""}</td>
      <td class="n">${money(lineTotal(l), 2)}</td>${editable ? `<td><button class="btn sm danger" data-act="docDelLine" data-id="${id}" data-i="${i}">✕</button></td>` : ""}</tr>`; }).join("");
  const st0 = c ? cstats(c.name) : null;
  return `<div class="crumb"><a href="#/sales">Sales</a> › ${esc(r.no)}</div>` +
    `<div class="hero"><div class="pic">${r.invoiced ? "INV" : "SO"}</div><div><h1>${title} ${esc(r.no)}</h1>
      <div class="meta">${clink(r.customer)} ${docBadge(r)} ${r.kind === "order" ? fulBadge(r.ful) + " " + payBadge(r) : ""} ${here ? badge("created here", "au") : badge("Cin7", "")}${r.invNo ? ` <span class="tag">Invoice ${esc(r.invNo)}</span>` : ""}${d?.quoteNo && r.kind === "order" ? ` <span class="tag">from quote ${esc(d.quoteNo)}</span>` : ""}</div></div>
      <div class="act">${acts}</div></div>` +
    (u.flash ? `<div class="notice ok">${u.flash}</div>` : "") +
    stages(QSTAGES, st) +
    `<div class="grid g21"><div>
      <div class="card"><h3>Lines<span class="r">${plural(r.lines.length, "line")} · ${num(sum(r.lines, l => l.qty))} btl</span></h3>
        <div class="twrap"><table class="t"><thead><tr><th>Wine</th><th class="n">Available</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Disc.</th><th class="n">Total</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>${lineRows || `<tr><td colspan="7" class="empty">No line yet — add wines below.</td></tr>`}</tbody>
        <tfoot><tr><td colspan="5" class="n">Subtotal</td><td class="n">${money(sub, 2)}</td>${editable ? "<td></td>" : ""}</tr><tr><td colspan="5" class="n muted" style="font-weight:400">GST 9%</td><td class="n muted" style="font-weight:400">${money(sub * CO.gst, 2)}</td>${editable ? "<td></td>" : ""}</tr><tr><td colspan="5" class="n">Total</td><td class="n" style="color:var(--g);font-size:15px">${money(sub * (1 + CO.gst), 2)}</td>${editable ? "<td></td>" : ""}</tr></tfoot></table></div>
        ${editable ? `<div class="tbar" style="margin:12px 0 0"><input class="inp" data-pick="wine" autocomplete="off" id="docAdd" placeholder="Add a wine by name or SKU…" style="flex:1;min-width:280px"><input class="q" id="docAddQ" type="number" value="6" title="bottles"><button class="btn" data-act="docAdd" data-id="${id}">Add</button>
          </div>` : ""}
        ${!here && !r.lines.length ? `<div class="notice" style="margin:12px 0 0">No line detail in the Cin7 snapshot for this order.</div>` : ""}</div>
      <div class="card noprint"><h3>Preview<span class="r">${["quote", "order", "invoice"].filter(a => a === "quote" ? r.kind === "quote" || d?.quoteNo : a === "invoice" ? r.invoiced : r.kind === "order").map(a => `<span class="chip ${(u.prev || as) === a ? "on" : ""}" data-act="chip" data-v="doc-${id}" data-key="prev" data-val="${a}">${a === "quote" ? "unconfirmed" : a}</span>`).join("")}</span></h3>
        <div class="docwrap">${docHTML(docPrintData(r, u.prev || as))}</div></div></div>
      <div>
        ${credits.length ? `<div class="card"><h3>Credit notes</h3>${credits.map(x => `<div class="list-row"><a class="grow" href="#/doc/${x.id}">${esc(x.crNo)} · ${fmtD(x.date)}</a><b>−${money(docTotal(x), 2)}</b></div>`).join("")}<div class="list-row"><span class="grow">${r.paid && r.pay !== "CREDITED" ? "Refund or credit owed to the client" : "Still to pay"}</span><b>${money(r.paid && r.pay !== "CREDITED" ? r.credited : r.due, 2)}</b></div></div>` : ""}
        ${(() => { const ps = PAYS.all().filter(x => x.docId === id); return ps.length ? `<div class="card"><h3>Payments recorded</h3>${ps.map(x => `<div class="list-row"><span class="grow">${fmtD(x.date)}<div class="small muted">${esc(x.ref)}</div></span><b>${money(x.amount, 2)}</b> <button class="btn sm danger" data-act="payDel" data-id="${x.id}">✕</button></div>`).join("")}<div class="list-row"><span class="grow">Still to pay</span><b>${money(r.due, 2)}</b></div></div>` : ""; })()}
        ${d?.b2b && typeof b2bDeliveryCard === "function" ? b2bDeliveryCard(d) : ""}
        <div class="card"><h3>Details</h3>${here ? `<div class="form" style="grid-template-columns:1fr 1fr">
          <label class="full">Customer<input data-pick="cust" autocomplete="off" value="${esc(d.customer)}" data-in="docField" data-id="${id}" data-f="customer" ${editable ? "" : "disabled"}></label>
          <label>Customer PO / ref<input value="${esc(d.ref)}" data-in="docField" data-id="${id}" data-f="ref"></label><label>Delivery date<input type="date" value="${esc(d.delivery)}" data-in="docField" data-id="${id}" data-f="delivery"></label>
          ${d.kind === "quote" ? `<label>Valid until<input type="date" value="${esc(d.validUntil)}" data-in="docField" data-id="${id}" data-f="validUntil"></label>` : `<label>Warehouse<select data-in="docField" data-id="${id}" data-f="loc">${LOCS.map(l => `<option ${d.loc === l ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`}
          ${shipChoices(d.customer).length ? `<label class="full">Deliver to<select data-in="docField" data-id="${id}" data-f="shipTo" ${editable ? "" : "disabled"}>${[...new Map([...shipChoices(d.customer), ...(d.shipTo && !shipChoices(d.customer).some(x => x[0] === d.shipTo) ? [[d.shipTo, d.shipTo]] : [])])].map(([v, l]) => `<option value="${esc(v)}" ${(d.shipTo || defaultShipTo(d.customer)) === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>` : ""}
          <label>Payment terms<select data-in="docField" data-id="${id}" data-f="terms">${[...new Set([c?.terms, d.terms, ...TERMS].filter(Boolean))].map(t => `<option value="${esc(t)}" ${(d.terms || c?.terms) === t ? "selected" : ""}>${esc(t)}${t === c?.terms ? " (customer default)" : ""}</option>`).join("")}</select></label>
          <label>Sales rep<select data-in="docField" data-id="${id}" data-f="rep">${[...new Set(REPS.concat(settings.me))].map(x => `<option ${d.rep === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <label class="full">Internal note<textarea rows="2" data-in="docField" data-id="${id}" data-f="note">${esc(d.note || "")}</textarea></label></div>`
          : `<dl class="kv tight"><dt>Date</dt><dd>${fmtD(r.date)}</dd><dt>Required by</dt><dd>${fmtD(r.reqBy) || "—"}</dd><dt>Customer ref</dt><dd>${esc(r.ref) || "—"}</dd><dt>Rep</dt><dd>${esc(r.rep)}</dd><dt>Location</dt><dd>${esc(r.loc)}</dd><dt>Cin7 status</dt><dd>${esc(r.status.toLowerCase())}</dd><dt>Invoice</dt><dd>${esc((r.inv || "").toLowerCase())}</dd><dt>Payment</dt><dd>${esc((r.pay || "").toLowerCase())}</dd></dl>`}</div>
        ${c ? `<div class="card"><h3>Customer<span class="r"><a href="#/customer/${encodeURIComponent(c.name)}">Open →</a></span></h3><div class="b">${esc(c.name)}</div><div class="small muted">${esc(c.addr || "no address")}</div>
          <dl class="kv tight" style="margin-top:10px"><dt>Type</dt><dd>${esc(c.type)}</dd><dt>Terms</dt><dd>${esc(c.terms)}</dd><dt>Balance</dt><dd class="${custDue(c.name) > 0 ? "red" : ""}">${money(custDue(c.name), 2)}${c.hold ? " " + badge("credit hold", "r") : ""}</dd><dt>Nov–Dec</dt><dd>${money(st0.rev)} · ${plural(st0.n, "order")}</dd></dl></div>` : here ? `<div class="notice">Choose a customer from the list.</div>` : ""}
        ${here ? `<div class="card"><h3>History</h3><ul class="tl">${(d.history || []).slice().reverse().map(h => `<li class="done"><div>${esc(h.t)}</div><div class="when">${fmtD(h.d)}</div></li>`).join("")}</ul>
          ${d.message ? `<details><summary class="small muted" style="cursor:pointer">Original message (${esc(d.source)})</summary><pre class="mail" style="margin-top:8px">${esc(d.message)}</pre></details>` : ""}
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn sm" data-act="docCsv" data-id="${id}">Cin7 import file</button><button class="btn sm" data-act="docCopy" data-id="${id}">Duplicate</button>${!d.invNo && !["Delivered", "With warehouse"].includes(d.status) ? `<button class="btn sm danger" data-act="docDelete" data-id="${id}">Delete</button>` : ""}</div></div>` : ""}
      </div></div>`;
};
/* ---------- credit notes ---------- */
function creditable(r) { /* invoiced lines, with what has not been credited yet */
  const done = {}; DOCS.all().filter(d => d.kind === "credit" && d.srcId === r.id).forEach(d => d.lines.forEach(l => done[l.i] = (done[l.i] || 0) + l.qty));
  return r.lines.map((l, i) => ({ ...l, i, left: Math.max(0, l.qty - (done[i] || 0)) }));
}
function creditView(r) {
  const d = r.doc, sub = docSub(d);
  return `<div class="crumb"><a href="#/sales">Sales</a> › ${esc(r.no)}</div>
    <div class="hero"><div class="pic">CN</div><div><h1>Credit note ${esc(r.no)}</h1><div class="meta">${clink(r.customer)} ${badge("Credit note", "v")} <span class="tag">against <a href="#/doc/${encodeURIComponent(d.srcId)}">${esc(d.invRef)}</a></span> <span class="tag">${d.restock ? "goods back in stock" : "no stock movement"}</span></div></div>
      <div class="act"><button class="btn" data-act="docPrint" data-id="${r.id}" data-as="credit">⎙ Print credit note</button><button class="btn" data-act="docPdf" data-id="${r.id}" data-as="credit">⬇ Download PDF</button><button class="btn" data-act="docMail" data-id="${r.id}" data-as="credit">Email credit note</button><button class="btn" data-act="docCsv" data-id="${r.id}">Cin7 import file</button><button class="btn danger" data-act="docDelete" data-id="${r.id}">Delete</button></div></div>
    <div class="card"><h3>Lines<span class="r">${esc(d.reason || "no reason given")} · ${fmtD(r.date)}</span></h3><div class="twrap"><table class="t"><thead><tr><th>Wine</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Disc.</th><th class="n">Total</th></tr></thead><tbody>
      ${d.lines.map(l => `<tr><td>${plink(l.sku)}</td><td class="n">${num(l.qty)}</td><td class="n">${money(l.price, 2)}</td><td class="n">${l.disc ? l.disc + "%" : ""}</td><td class="n">${money(lineTotal(l), 2)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="4" class="n">Subtotal</td><td class="n">${money(sub, 2)}</td></tr><tr><td colspan="4" class="n">GST 9%</td><td class="n">${money(docGst(d), 2)}</td></tr><tr><td colspan="4" class="n">Total credited</td><td class="n">${money(docTotal(d), 2)}</td></tr></tfoot></table></div></div>
    <div class="card noprint"><h3>Preview</h3><div class="docwrap">${docHTML(docPrintData(r, "credit"))}</div></div>`;
}
Object.assign(ACT, {
  docCredit(el) { const r = rowById(el.dataset.id);
    modal("Credit note for " + esc(r.invNo || r.no), `<div class="twrap"><table class="t"><thead><tr><th>Wine</th><th class="n">Invoiced</th><th class="n">Bottles to credit</th></tr></thead><tbody>${creditable(r).filter(l => l.left > 0).map(l => `<tr><td>${esc(pname(l.sku))}</td><td class="n">${num(l.qty)}${l.left < l.qty ? ` <span class="small muted">(${num(l.left)} left)</span>` : ""}</td><td class="n"><input class="q crq" type="number" min="0" max="${l.left}" value="${l.left}" data-i="${l.i}"></td></tr>`).join("")}</tbody></table></div>
      <div class="form" style="margin-top:12px"><label>Reason<input id="crWhy" placeholder="e.g. corked bottles, wrong vintage"></label><label>Goods<select id="crStock"><option value="1">Returned to stock</option><option value="">Not returned (broken, faulty, price only)</option></select></label></div>`,
      `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="docCreditSave" data-id="${esc(r.id)}">Create credit note</button>`, true); },
  docCreditSave(el) { const r = rowById(el.dataset.id), all = creditable(r);
    const lines = $$(".crq").map(i => { const l = all[+i.dataset.i]; return { i: l.i, sku: l.sku, qty: Math.min(l.left, Math.max(0, Math.floor(+i.value || 0))), price: l.price, disc: l.disc || 0 }; }).filter(l => l.qty > 0);
    if (!lines.length) { toast("Enter the bottles to credit"); return; }
    const d = { id: uid("D"), kind: "credit", crNo: "GCN-" + String(seq("cn")).padStart(4, "0"), srcId: r.id, invRef: r.invNo || r.no, date: today(), customer: r.customer, rep: r.rep, ref: r.ref || "", loc: r.loc || settings.defaultWh,
      lines, restock: !!$("#crStock").value, reason: $("#crWhy").value.trim(), status: "Credit note", history: [{ d: today(), t: "Credit note created · " + settings.me }] };
    DOCS.upsert(d); if (r.doc) { const src = DOCS.get(r.id); logDoc(src, "Credit note " + d.crNo); DOCS.upsert(src); }
    resetStats(); closeModal(); toast(d.crNo + " created"); location.hash = "#/doc/" + d.id; },
});
function docNewModal() {
  modal("New order", `<div class="form" style="grid-template-columns:1fr"><label>Customer<input id="ndCust" data-pick="cust" autocomplete="off" placeholder="Start typing a customer…"></label>
    <div class="small muted">It starts as <b>unconfirmed</b> (you can print it or email it); confirm it when the client says yes. To build it from a message, use the <a href="#/ai" data-act="closeModal">AI Order Desk</a>.</div></div>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="docCreate">Create order</button>`);
  setTimeout(() => $("#ndCust")?.focus(), 0);
}

/* ---------- AI ORDER DESK ---------- */
const AIS = { text: "", customer: "", ref: "", date: "", lines: [], mode: "local", busy: false, note: "", tier: "last" };
V.ai = () => {
  const hasKey = !!settings.aiKey, lines = AIS.lines, c = CM[AIS.customer];
  const total = sum(lines, lineTotal);
  return ph("AI Order Desk", "Paste a customer email, WhatsApp message or voice-note transcript. The desk finds the customer, matches every wine to a SKU, checks stock and prices it. You then create the <b>order</b> (unconfirmed until the client says yes) — it opens straight away, ready to print or send.", `<a class="btn" href="#/settings">AI settings</a>`, "Sell") +
  `<div class="steps"><div><b>1 · Paste the message</b>French or English, SKU codes, nicknames, cases or bottles.</div><div><b>2 · Check the match</b>green = sure, amber = check, red = choose. Stock and the client's last price are filled in.</div><div><b>3 · Create the order</b>the document opens: print or email it, then confirm it when the client says yes.</div></div>
  <div class="grid g2">
    <div class="card"><h3>Order message<span class="r">
        <span class="chip ${AIS.mode === "local" ? "on" : ""}" data-act="aimode" data-m="local">Built-in matcher</span>
        <span class="chip ${AIS.mode === "claude" ? "on" : ""}" data-act="aimode" data-m="claude">Claude${hasKey ? "" : " · key needed"}</span></span></h3>
      <textarea class="big" id="aiText" placeholder="e.g. Hi Alex, for Friday please: 12 of the white, 6 of the red, 2 cases of the sparkling. PO 1234. Thanks">${esc(AIS.text)}</textarea>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn pri" data-act="aiParse" ${AIS.busy ? "disabled" : ""}>${AIS.busy ? "Reading…" : "✦ Read message"}</button><button class="btn" data-act="aiExample">Try an example</button><button class="btn ghost" data-act="aiClear">Clear</button></div>
      ${AIS.note ? `<div class="notice info" style="margin:12px 0 0">${AIS.note}</div>` : ""}</div>
    <div class="card"><h3>Customer</h3><div class="form">
        <label class="full">Customer<input data-pick="cust" autocomplete="off" id="aiCust" value="${esc(AIS.customer)}" placeholder="Start typing…" data-in="aiCust"></label>
        <label>Customer PO / reference<input id="aiRef" value="${esc(AIS.ref)}"></label>
        <label>Delivery date<input type="date" id="aiDate" value="${esc(AIS.date)}"></label>
        <label class="full">Prices<select id="aiTier" data-in="aiTier"><option value="last" ${AIS.tier === "last" ? "selected" : ""}>Customer's last price</option><option value="ws" ${AIS.tier === "ws" ? "selected" : ""}>Wholesale</option><option value="rt" ${AIS.tier === "rt" ? "selected" : ""}>Retail</option></select></label></div>
      ${c ? `<div class="small" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line2)"><b>${esc(c.type)}</b> · ${esc(c.addr || "no address")} · terms ${esc(c.terms)}${custDue(c.name) ? ` · <span class="red">balance ${money(custDue(c.name), 2)}</span>` : ""}${c.hold ? ` · <b class="red">CREDIT HOLD</b>` : ""}
        ${cstats(c.name).top.length ? `<div style="margin-top:8px">Usually buys: ${cstats(c.name).top.slice(0, 5).map(t => `<a data-act="aiAddSku" data-sku="${esc(t.sku)}">+ ${esc(pname(t.sku))}</a>`).join(" · ")}</div>` : ""}</div>` : ""}</div>
  </div>
  <div class="card"><h3>Lines<span class="r">${plural(lines.length, "line")} · ${num(sum(lines, l => l.qty))} btl · <b>${money(total, 2)}</b> excl. GST</span></h3>
    ${lines.length ? `<div class="twrap"><table class="t"><thead><tr><th>Read as</th><th>Wine</th><th class="n">Bottles</th><th class="n">Price</th><th class="n">Disc %</th><th class="n">Available</th><th class="n">Line</th><th></th></tr></thead><tbody>
      ${lines.map((l, i) => { const p = PM[l.sku]; const short = p && l.qty > p.avail;
        return `<tr><td class="small" style="max-width:220px"><span class="conf ${l.conf >= .75 ? "hi" : l.conf >= .45 ? "mid" : "lo"}"></span>${esc(l.raw)}</td>
        <td><select class="inp" style="max-width:460px" data-in="aiSku" data-i="${i}">${[...new Set([l.sku, ...(l.alts || [])])].filter(Boolean).map(s => `<option value="${esc(s)}" ${s === l.sku ? "selected" : ""}>${esc(pname(s))} · ${esc(s)}${PM[s] ? " · " + PM[s].avail + " avail." : ""}</option>`).join("")}<option value="" ${l.sku ? "" : "selected"}>— not matched —</option></select></td>
        <td class="n"><input class="q" type="number" min="0" value="${l.qty}" data-in="aiQty" data-i="${i}"></td>
        <td class="n"><input class="q w" type="number" step="0.01" value="${l.price}" data-in="aiPrice" data-i="${i}"></td>
        <td class="n"><input class="q" type="number" step="1" value="${l.disc || 0}" data-in="aiDisc" data-i="${i}" style="width:55px"></td>
        <td class="n ${short ? "red b" : ""}">${p ? num(p.avail) : "—"}${short ? `<div class="small">short ${l.qty - Math.max(0, p.avail)}</div>` : ""}${p && isAlloc(p) ? `<div>${badge("allocation", "au")}</div>` : ""}</td>
        <td class="n">${money(lineTotal(l), 2)}</td><td><button class="btn sm danger" data-act="aiDel" data-i="${i}">✕</button></td></tr>`; }).join("")}
    </tbody></table></div>` : `<div class="empty">Paste a message and press <b>Read message</b>, or add wines below.</div>`}
    <div class="tbar" style="margin:12px 0 0"><input class="inp" data-pick="wine" autocomplete="off" id="aiAdd" placeholder="Add a wine by name or SKU…" style="min-width:320px;flex:1"><button class="btn" data-act="aiAddLine">Add</button><span class="sp"></span>
      ${lines.length ? `<button class="btn gold" data-act="aiCreate">Create order →</button>` : ""}</div></div>`;
};
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, dozen: 12, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six_: 6, douze: 12 };
const STOP = new Set(["de", "du", "la", "le", "les", "des", "x", "btl", "btls", "bottle", "bottles", "bouteille", "bouteilles", "case", "cases", "cs", "carton", "cartons", "caisse", "caisses", "of", "the", "and", "please", "pls", "svp", "for", "pour", "us", "send", "more", "again", "also", "aussi", "another", "can", "you", "we", "need", "would", "like", "order", "deliver"]);
const CUST_STOP = new Set(["pte", "ltd", "the", "llp", "restaurant", "bar", "and", "sg", "singapore", "group", "hotel", "co", "company", "private", "limited", "wine", "wines", "cafe", "bistro", "club", "de", "la", "le"]);
function findCustomer(text) {
  const t = " " + norm(text) + " "; let best = null, bs = 0;
  for (const c of customers) {
    const toks = c.key.split(" ").filter(w => w.length > 2 && !CUST_STOP.has(w)); if (!toks.length) continue;
    const hit = toks.filter(w => t.includes(" " + w + " ")).length / toks.length;
    const s = hit + (t.includes(" " + c.key + " ") ? 1 : 0) + Math.min(.2, cstats(c.name).n / 100);
    if (hit >= .5 && s > bs) { bs = s; best = c; }
  }
  return best;
}
function matchProducts(q, cust, pool = products) {
  const qn = norm(q); if (!qn) return [];
  const exact = pool.find(p => norm(p.sku) === qn || (p.sku.length > 5 && qn.includes(norm(p.sku))));
  const toks = qn.split(" ").filter(w => w.length > 1 && !STOP.has(w) && !/^(19|20)\d\d$/.test(w));
  const vm = qn.match(/\b(19|20)(\d{2})\b/); const vint = vm ? vm[2] : null;
  const hist = new Set(cust ? cstats(cust.name).top.map(t => t.sku) : []);
  const scored = [];
  for (const p of pool) {
    if (exact && p === exact) { scored.push([p, 9]); continue; }
    let s = 0; for (const w of toks) { if (p.key.includes(" " + w)) s += w.length > 3 ? 1 : .5; else if (w.length > 4 && p.key.includes(w.slice(0, 5))) s += .4; }
    if (!s) continue;
    const fit = Math.min(1, s / Math.max(1, toks.reduce((n, w) => n + (w.length > 3 ? 1 : .5), 0))); /* share of the words found */
    s = s / Math.max(2, toks.length);
    const pv = String(p.vint || "").slice(-2);
    if (vint && pv === vint) s += .35; else if (vint && pv) s -= .25;
    if (hist.has(p.sku)) s += .3 * fit; /* a habit only counts as much as the words match */
    if (p.avail > 0) s += .08; s += Math.min(.1, p.rate / 50);
    if (!p.isWine) s -= .3;
    scored.push([p, s]);
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, 6);
}
function localParse(text) {
  const cust = findCustomer(text);
  const ref = (text.match(/\b(?:p\.?o\.?|ref(?:erence)?|order no\.?|bc)\s*[:#n°]*\s*([A-Z0-9][A-Z0-9-]{2,})/i) || [])[1] || "";
  const out = [];
  const chunks = text.replace(/\r/g, "").split(/\n|;|,(?!\d)|\+|\band\b|\bet\b/i).map(s => s.replace(/^[\s\-•*·–]+/, "").trim()).filter(Boolean);
  for (const ch of chunks) {
    const lc = ch.toLowerCase().replace(/\b(19|20)\d{2}\b/g, m => "§" + m);
    const m = lc.match(/(?:^|[^\w§])(\d+(?:[.,]\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|un|une|deux|trois|quatre|cinq|douze)\s*(cases?|cs|cartons?|caisses?|ctns?|btls?|bottles?|bouteilles?|bt|x|pcs?)?\b/);
    if (!m) continue;
    let q = parseFloat(String(m[1]).replace(",", ".")); if (isNaN(q)) q = NUMW[m[1]] || 0;
    if (!q || q > 3000) continue;
    const isCase = /case|cs|carton|caisse|ctn/.test(m[2] || "");
    const rest = lc.replace(m[0], " ").replace(/§/g, "").replace(/\b(pls|please|svp|merci|thanks?|hi|hello|bonjour|alex)\b/g, " ");
    if (norm(rest).replace(/\b\d+\b/g, "").trim().length < 3) continue;
    const cands = matchProducts(rest, cust);
    if (!cands.length) { out.push({ raw: ch, sku: "", alts: [], qty: q, conf: 0 }); continue; }
    const [p, s] = cands[0], gap = cands[1] ? s - cands[1][1] : 1;
    out.push({ raw: ch, sku: p.sku, alts: cands.map(c => c[0].sku), qty: isCase ? q * caseSizeOf(p) : q, conf: s >= 5 ? 1 : Math.max(0, Math.min(1, s * .7 + gap * .8)) });
  }
  return { customer: cust ? cust.name : "", ref, lines: out };
}
async function claude(system, content, schema, maxTokens = 16000) {
  const { default: Anthropic } = await import("https://esm.sh/@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: settings.aiKey, dangerouslyAllowBrowser: true });
  const resp = await client.beta.messages.create({
    model: settings.aiModel || "claude-opus-5-5", max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema } },
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content }],
  });
  if (resp.stop_reason === "refusal") throw new Error("Claude declined this request" + (resp.stop_details?.explanation ? ": " + resp.stop_details.explanation : ""));
  if (resp.stop_reason === "max_tokens") throw new Error("the answer was cut off — try a shorter input");
  const tb = resp.content.find(b => b.type === "text"); if (!tb) throw new Error("no answer returned");
  return JSON.parse(tb.text);
}
async function claudeParse(text) {
  const active = products.filter(p => (p.avail > 0 || p.rate > 0) && p.isWine).sort(by(p => p.sku, 1));
  const catalog = active.map(p => `${p.sku}|${p.name}|${p.size || ""}cl|ws ${p.ws}|avail ${p.avail}`).join("\n");
  const custList = customers.map(c => c.name).sort().join("\n");
  const system = `You turn customer order messages for Galiena (fine-wine importer, Singapore) into structured order lines.
Match each wine to exactly one SKU from the CATALOG (format: SKU|name|size|wholesale price|available bottles). Quantities are in bottles; convert cases using 12 bottles per case for 75cl and 6 for 150cl unless the message says otherwise.
Pick the customer from the CUSTOMERS list when the message identifies them; otherwise return an empty string.
If a wine cannot be matched with reasonable confidence, return sku "" and explain in "note". Never invent SKUs.

CATALOG
${catalog}

CUSTOMERS
${custList}`;
  const schema = { type: "object", additionalProperties: false, required: ["customer", "reference", "delivery_date", "lines", "note"], properties: {
    customer: { type: "string" }, reference: { type: "string" }, delivery_date: { type: "string", description: "YYYY-MM-DD or empty" }, note: { type: "string" },
    lines: { type: "array", items: { type: "object", additionalProperties: false, required: ["raw", "sku", "quantity_bottles", "confidence"], properties: {
      raw: { type: "string" }, sku: { type: "string" }, quantity_bottles: { type: "integer" }, confidence: { type: "number" } } } } } };
  const j = await claude(system, `Today is ${today()}. Order message:\n\n${text}`, schema);
  const cust = CM[j.customer] || findCustomer(j.customer || "");
  return { customer: cust ? cust.name : "", ref: j.reference || "", date: /^\d{4}-\d{2}-\d{2}$/.test(j.delivery_date) ? j.delivery_date : "", note: j.note || "",
    lines: (j.lines || []).map(l => { const sku = PM[l.sku] ? l.sku : ""; const alts = matchProducts(l.raw, cust).map(c => c[0].sku);
      return { raw: l.raw, sku: sku || alts[0] || "", alts: sku ? [sku, ...alts] : alts, qty: l.quantity_bottles, conf: sku ? Math.max(.5, Math.min(1, l.confidence)) : .2 }; }) };
}
const aiPrice = l => { const p = PM[l.sku]; if (!p) return 0; return AIS.tier === "ws" ? p.ws : AIS.tier === "rt" ? p.rt : lastPrice(AIS.customer, l.sku); };
function aiReadForm() { if (!$("#aiText")) return; AIS.text = $("#aiText").value; AIS.customer = $("#aiCust").value; AIS.ref = $("#aiRef").value; AIS.date = $("#aiDate").value; }
const aiLine = sku => { const l = { raw: "(added)", sku, alts: [sku], qty: caseSizeOf(PM[sku]), conf: 1, disc: 0 }; l.price = aiPrice(l); return l; };

Object.assign(ACT, {
  docNew() { docNewModal(); },
  docPdf(el) { downloadPDF(docPrintData(rowById(el.dataset.id), el.dataset.as)); },
  docCreate(el) { const c = resolveCust($("#ndCust").value.trim()); if (!CM[c]) { toast("Choose a customer from the list"); return; } const d = newDoc({ customer: c }); closeModal(); location.hash = "#/doc/" + d.id; },
  docAdd(el) { const d = DOCS.get(el.dataset.id); const sku = skuFromInput($("#docAdd").value); if (!sku) { toast("Wine not found"); return; }
    d.lines.push({ sku, qty: Math.max(0, Math.round(+$("#docAddQ").value || 0)) || caseSizeOf(PM[sku]), price: lastPrice(d.customer, sku), disc: 0 }); DOCS.upsert(d); rerender(); setTimeout(() => $("#docAdd")?.focus(), 0); },
  docDelLine(el) { const d = DOCS.get(el.dataset.id); d.lines.splice(+el.dataset.i, 1); DOCS.upsert(d); rerender(); },
  docSet(el) { const d = DOCS.get(el.dataset.id); d.status = el.dataset.s; logDoc(d, "Marked " + el.dataset.s.toLowerCase()); if (el.dataset.s === "Delivered") { DISP.set(d.id, { state: "Delivered" }); } DOCS.upsert(d); resetStats(); rerender(); },
  docConvert(el) { const d = DOCS.get(el.dataset.id); if (!d.lines.some(l => l.qty > 0)) { toast("Add at least one wine"); return; } d.kind = "order"; d.orderNo ||= "GSO-" + String(seq("o")).padStart(4, "0"); d.status = "Authorised";
    logDoc(d, `Order ${d.orderNo} confirmed by the client${d.quoteNo ? " (was " + d.quoteNo + ")" : ""}`); DOCS.upsert(d); resetStats(); ui("doc-" + d.id).prev = "order"; ui("doc-" + d.id).flash = `Order ${d.orderNo} confirmed. It is now waiting in Warehouse Dispatch for the next batch; invoice it when ready.`; rerender(); },
  docInvoice(el) { const d = DOCS.get(el.dataset.id); if (d.invNo) return; if (!d.lines.some(l => l.qty > 0)) { toast("Add at least one wine before invoicing"); return; } d.invNo = "GINV-" + String(seq("inv")).padStart(4, "0"); d.invDate = today(); logDoc(d, "Invoice " + d.invNo + " issued"); DOCS.upsert(d); resetStats();
    ui("doc-" + d.id).prev = "invoice"; ui("doc-" + d.id).flash = `Tax invoice ${d.invNo} issued — print or email it. In Cin7, create the invoice from the import file so QuickBooks gets it.`; rerender(); },
  docPaid(el) { const d = DOCS.get(el.dataset.id); d.paid = true; d.paidDate = today(); logDoc(d, "Payment received"); DOCS.upsert(d); resetStats(); rerender(); },
  docPrint(el) { printHTML(docHTML(docPrintData(rowById(el.dataset.id), el.dataset.as))); },
  docMail(el) { const r = rowById(el.dataset.id); const p = docPrintData(r, el.dataset.as); showMail(`${p.title} ${p.no} — Galiena`, p.to.email, docText(r, el.dataset.as)); },
  docWh(el) { whSendModal([el.dataset.id]); },
  docCopy(el) { const r = rowById(el.dataset.id); const d = newDoc({ kind: "quote", customer: r.customer, lines: r.lines.map(l => ({ ...l, price: lastPrice(r.customer, l.sku) || l.price })), source: "Copy of " + r.no }); location.hash = "#/doc/" + d.id; toast("New order " + d.orderNo); },
  docDelete(el) { if (DOCS.all().some(x => x.kind === "credit" && x.srcId === el.dataset.id)) { toast("Delete its credit note first"); return; } if (!confirm("Delete this document?")) return; DOCS.remove(el.dataset.id); resetStats(); location.hash = "#/sales"; },
  docCsv(el) { const r = rowById(el.dataset.id); saveFile(`Cin7-import-${r.no}.csv`, csv([["CustomerName", "CustomerReference", "SKU", "Name", "Quantity", "Price", "Discount", "Comment"], ...r.lines.map(l => [r.customer, r.ref || "", l.sku, pname(l.sku), l.qty, l.price, l.disc || 0, ""])])); },
  /* AI desk */
  aimode(el) { aiReadForm(); if (el.dataset.m === "claude" && !settings.aiKey) { toast("Add your Anthropic API key in Settings first"); return; } AIS.mode = el.dataset.m; rerender(); },
  aiClear() { Object.assign(AIS, { text: "", customer: "", ref: "", date: "", lines: [], note: "" }); rerender(); },
  aiExample() {
    const pool = customers.filter(c => cstats(c.name).top.filter(t => PM[t.sku]?.isWine).length >= 3 && custRep(c.name) === settings.me); const all = pool.length ? pool : customers.filter(c => cstats(c.name).top.length >= 3);
    const c = all[Math.floor(Math.random() * Math.min(8, all.length))]; const qty = ["6", "1 case", "3 x"];
    const t = cstats(c.name).top.filter(x => PM[x.sku]?.isWine).slice(0, 3).map((x, i) => { const p = PM[x.sku]; const words = p.name.replace(/["'«»()]/g, " ").split(/\s+/).filter(w => w.length > 3 && !/^(domaine|chateau|château|maison)$/i.test(w)).slice(0, 3).join(" ");
      return `${qty[i]} ${words}${p.vint && /^\d{2,4}$/.test(p.vint) && !/\b(19|20)\d{2}\b/.test(words) ? " " + (String(p.vint).length === 2 ? "20" + p.vint : p.vint) : ""}`; });
    AIS.text = `Hi Alex,\nCould you please deliver this Friday:\n- ${t.join("\n- ")}\nOur PO: 4471\nThanks!\n${c.name}`;
    Object.assign(AIS, { lines: [], customer: "", ref: "", date: "", note: "" }); rerender();
  },
  async aiParse() {
    aiReadForm(); if (!AIS.text.trim()) { toast("Paste a message first"); return; }
    AIS.busy = true; AIS.note = ""; rerender(); let r;
    try { r = AIS.mode === "claude" ? await claudeParse(AIS.text) : localParse(AIS.text); }
    catch (e) { r = localParse(AIS.text); r.note = `<span class="red">Claude could not read it (${esc(e.message || e)}) — used the built-in matcher instead.</span>`; r.fail = 1; }
    AIS.customer = r.customer || AIS.customer; AIS.ref = r.ref || AIS.ref; if (r.date) AIS.date = r.date;
    if (!AIS.date) { const t = AIS.text.toLowerCase(); const dw = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].findIndex(d => t.includes(d));
      if (dw >= 0) { const d = new Date(ASOF + "T00:00:00"); d.setDate(d.getDate() + ((dw - d.getDay() + 7) % 7 || 7)); AIS.date = d.toISOString().slice(0, 10); } else if (/tomorrow|demain/.test(t)) AIS.date = addDays(today(), 1); }
    AIS.lines = r.lines.map(l => ({ ...l, disc: 0 })); AIS.lines.forEach(l => l.price = aiPrice(l));
    const unsure = AIS.lines.filter(l => l.conf < .45).length;
    AIS.note = (r.fail ? r.note + "<br>" : "") + `${AIS.mode === "claude" && !r.fail ? "Read by Claude" : "Read by the built-in matcher"}: ${plural(AIS.lines.length, "line")}${unsure ? `, <b>${unsure} to check</b>` : ""}.${AIS.customer ? "" : " <b>Customer not recognised — pick it.</b>"}${!r.fail && r.note ? " " + esc(r.note) : ""}`;
    AIS.busy = false; rerender();
  },
  aiDel(el) { aiReadForm(); AIS.lines.splice(+el.dataset.i, 1); rerender(); },
  aiAddLine() { aiReadForm(); const sku = skuFromInput($("#aiAdd").value); if (!sku) { toast("Wine not found"); return; } AIS.lines.push(aiLine(sku)); rerender(); },
  aiAddSku(el) { aiReadForm(); AIS.lines.push(aiLine(el.dataset.sku)); rerender(); },
  aiCreate(el) {
    aiReadForm(); AIS.customer = resolveCust(AIS.customer) || AIS.customer; if (!CM[AIS.customer]) { toast("Choose a customer from the list"); return; } const lines = AIS.lines.filter(l => l.sku && l.qty > 0); if (!lines.length) { toast("No matched line"); return; }
    const d = newDoc({ customer: AIS.customer, ref: AIS.ref, delivery: AIS.date, lines, source: AIS.mode === "claude" ? "AI desk · Claude" : "AI desk · built-in", message: AIS.text });
    Object.assign(AIS, { text: "", customer: "", ref: "", date: "", lines: [], note: "" });
    ui("doc-" + d.id).flash = `Order ${d.orderNo} created from the message. Check it, <b>print</b> or <b>email</b> it, then <b>confirm</b> it when the client says yes.`;
    location.hash = "#/doc/" + d.id;
  },
});
Object.assign(INP, {
  docLine(el) { const d = DOCS.get(el.dataset.id); d.lines[+el.dataset.i][el.dataset.f] = clampField(el.dataset.f, el.value); DOCS.upsert(d); rerender(); },
  docField(el) { const d = DOCS.get(el.dataset.id); const f = el.dataset.f; if (f === "customer" && (!CM[el.value] || el.value === d.customer)) return; d[f] = el.value;
    if (f === "customer") { d.lines.forEach(l => l.price = lastPrice(d.customer, l.sku)); d.terms = CM[d.customer].terms; d.rep = custRep(d.customer) || d.rep; d.shipTo = defaultShipTo(d.customer); } DOCS.upsert(d); resetStats(); if (f !== "note") rerender(); },
  aiCust(el) { if (CM[el.value]) { aiReadForm(); AIS.lines.forEach(l => { if (AIS.tier === "last") l.price = aiPrice(l); }); rerender(); } },
  aiTier(el) { aiReadForm(); AIS.tier = el.value; AIS.lines.forEach(l => l.price = aiPrice(l)); rerender(); },
  aiSku(el) { aiReadForm(); const l = AIS.lines[+el.dataset.i]; l.sku = el.value; l.conf = el.value ? 1 : 0; l.price = aiPrice(l); rerender(); },
  aiQty(el) { aiReadForm(); AIS.lines[+el.dataset.i].qty = clampField("qty", el.value); rerender(); },
  aiPrice(el) { aiReadForm(); AIS.lines[+el.dataset.i].price = clampField("price", el.value); rerender(); },
  aiDisc(el) { aiReadForm(); AIS.lines[+el.dataset.i].disc = clampField("disc", el.value); rerender(); },
});
