/* Operations: warehouse dispatch, accounting (QBO), WSET school, settings */
"use strict";

/* ---------- WAREHOUSE DISPATCH ---------- */
const whQueue = () => allRows().filter(r => r.open && !DISP.get(r.id)?.batch);
const WH_INIT = { stock: "ready" };
const bottles = r => sum(r.lines, l => l.qty);
const whDefs = rows => { const uniq = g => [...new Set(rows.map(g).filter(Boolean))].sort();
  return [{ k: "q", l: "Search", type: "text", pick: "cust", ph: "Order or customer…", get: r => r.no + " " + r.customer },
    { k: "stock", l: "Stock", type: "sel", opts: [["ready", "Ready to pick"], ["na", "Waiting for stock"]], get: r => r.ful === "NOT AVAILABLE" ? "na" : "ready" },
    { k: "loc", l: "From", type: "sel", opts: uniq(r => r.loc), get: r => r.loc }, { k: "rep", l: "Rep", type: "sel", opts: uniq(r => r.rep), get: r => r.rep },
    { k: "reqBy", l: "Required", type: "date", get: r => r.reqBy || r.date }, { k: "btl", l: "Bottles", type: "range", get: bottles }]; };
const WH_VIEWS = [{ n: "Ready to pick", flt: { stock: "ready" } }, { n: "Waiting for stock", flt: { stock: "na" } }, { n: "All open", flt: { stock: "" } }];
const batchDefs = rows => [{ k: "q", l: "Search", type: "text", pick: "cust", ph: "Batch, order or customer…", get: b => [b.id, ...b.sos.map(s => { const r = rowById(s); return r ? r.no + " " + r.customer : s; })].join(" ") },
  { k: "status", l: "Status", type: "sel", opts: ["Sent", "Picked", "Delivered"], get: b => b.status }, { k: "wh", l: "Warehouse", type: "sel", opts: LOCS, get: b => b.wh },
  { k: "date", l: "Sent", type: "date", get: b => b.date }, { k: "deliver", l: "Delivery", type: "date", get: b => b.deliver }];
const BATCH_VIEWS = [{ n: "All batches", flt: {} }, { n: "Sent", flt: { status: "Sent" } }, { n: "Picked", flt: { status: "Picked" } }];
V.warehouse = () => {
  const u = ui("wh", { tab: "queue" }); const sel = u.sel ||= {};
  const base = whQueue(), batches = BATCH.all();
  const n = Object.keys(sel).filter(k => sel[k]).length;
  let body;
  if (u.tab === "queue") { const defs = whDefs(base), q = listFilter("wh", defs, base, WH_INIT);
    body = listBar("wh", defs, WH_VIEWS, WH_INIT) + `<div class="tbar"><span class="small muted">${plural(q.length, "order")} · ${num(sum(q, bottles))} bottles</span><span class="sp"></span><span class="chip" data-act="whSelAll">Select all</span>${n ? `<span class="chip" data-act="whSelNone">Unselect (${n})</span>` : ""}</div><div class="card">` +
      table("wh", listCols("wh", [
        { k: "sel", l: "", name: "Selection", sort: false, f: r => `<span class="chk ${sel[r.id] ? "on" : ""}" data-act="selWh" data-id="${esc(r.id)}">${sel[r.id] ? "✓" : ""}</span>` },
        { k: "no", l: "Order", f: r => `<b>${dlink(r)}</b>${r.src === "here" ? " " + badge("here", "au") : ""}` },
        { k: "reqBy", l: "Required", s: r => r.reqBy || r.date, f: r => r.reqBy ? `<span class="${r.reqBy < ASOF ? "red" : ""}">${fmtD(r.reqBy)}</span>` : `<span class="muted">ordered ${fmtD(r.date)}</span>` },
        { k: "customer", l: "Customer", f: r => clink(r.customer) + `<div class="small muted">${esc((r.doc?.shipTo || CM[r.customer]?.prof?.addresses?.[0]?.addr || CM[r.customer]?.addr || "").slice(0, 60))}</div>` },
        { k: "loc", l: "From" }, { k: "rep", l: "Rep" }, { k: "btl", l: "Bottles", n: 1, s: bottles, f: r => r.lines.length ? num(bottles(r)) : `<span class="muted">?</span>` },
        { k: "ful", l: "Stock", f: r => fulBadge(r.ful) }, { k: "total", l: "Value", n: 1, f: r => money(r.total) }]), q, { sort: "reqBy", dir: 1, empty: base.length ? "No open order matches these filters." : "Nothing waiting — all open orders are with the warehouse." }) + "</div>";
  } else { const defs = batchDefs(batches), list = listFilter("batches", defs, batches);
    body = listBar("batches", defs, BATCH_VIEWS) + `<div class="card">` + table("batches", listCols("batches", [
      { k: "id", l: "Batch", f: b => `<b>${b.id}</b><div class="small muted">by ${esc(b.by || "")}</div>` }, { k: "date", l: "Sent", f: b => fmtD(b.date) }, { k: "deliver", l: "Delivery", f: b => fmtD(b.deliver) },
      { k: "wh", l: "Warehouse" }, { k: "sos", l: "Orders", f: b => b.sos.map(s => { const r = rowById(s); return r ? dlink(r) : esc(s); }).join(", ") },
      { k: "status", l: "Status", f: b => badge(b.status, b.status === "Delivered" ? "g" : b.status === "Picked" ? "a" : "b") },
      { k: "a", l: "", name: "Actions", sort: false, f: b => `${b.status === "Sent" ? `<button class="btn sm" data-act="batchSet" data-id="${b.id}" data-s="Picked">Picked</button>` : ""}${b.status !== "Delivered" ? ` <button class="btn sm pri" data-act="batchSet" data-id="${b.id}" data-s="Delivered">Delivered</button>` : ""} <button class="btn sm" data-act="batchView" data-id="${b.id}">Pick list</button>` }]),
      list, { sort: "date", dir: -1, empty: batches.length ? "No batch matches these filters." : "No batch sent yet." }) + "</div>"; }
  return ph("Warehouse dispatch", "Admins tick the open orders, send <b>one consolidated pick list</b> to the warehouse (email, print or copy), then follow each batch until it is delivered. Orders created here move to <i>With warehouse</i>, then <i>Delivered</i>.",
    `<button class="btn pri" data-act="whSend" ${n ? "" : "disabled"}>⇪ Send ${n || ""} to warehouse</button>`, "Operations") +
    tabs("wh", [["queue", "To send", base.length], ["batches", "Batches", batches.length]]) + body;
};
function pickList(ids, wh, deliver, note) {
  const orders = ids.map(rowById).filter(Boolean); const agg = {};
  orders.forEach(o => o.lines.forEach(l => { (agg[l.sku] ||= { sku: l.sku, qty: 0 }).qty += l.qty; }));
  const pl = Object.values(agg).sort(by(x => pname(x.sku), 1)); const missing = orders.filter(o => !o.lines.length);
  const addr = o => o.doc?.shipTo || CM[o.customer]?.prof?.addresses?.[0]?.addr || CM[o.customer]?.addr || "";
  const txt = `PICK LIST — ${plural(orders.length, "order")} · from ${wh} · delivery ${fmtD(deliver)}\n${note ? "Note: " + note + "\n" : ""}\n1) PICK (all orders together)\n` +
    (pl.map(x => `[ ] ${String(x.qty).padStart(4)} × ${pname(x.sku)}  (${x.sku})`).join("\n") || "(no line detail)") +
    `\n\n2) DELIVERIES\n` + orders.map(o => `■ ${o.no} — ${o.customer}${o.ref ? " · ref " + o.ref : ""}\n   ${addr(o)}${CM[o.customer]?.prof?.delivery ? "\n   ⚑ " + CM[o.customer].prof.delivery : ""}\n` +
      (o.lines.length ? o.lines.map(l => `   ${String(l.qty).padStart(4)} × ${pname(l.sku)}`).join("\n") : "   (lines: see Cin7)")).join("\n\n") +
    (missing.length ? `\n\n⚠ No line detail for ${missing.map(o => o.no).join(", ")} — check them in Cin7.` : "") + `\n\nSent by ${settings.me} · Compass`;
  return { orders, pl, txt };
}
function whSendModal(ids) {
  if (!ids.length) { toast("Select orders first"); return; }
  const deliver = ids.map(id => rowById(id)?.reqBy).filter(d => d && d >= ASOF).sort()[0] || addDays(ASOF, 1);
  const pl = pickList(ids, settings.defaultWh, deliver, ""), ds = esc(ids.join(","));
  modal(`Send ${plural(ids.length, "order")} to the warehouse`, `<div class="form"><label>Warehouse<select id="whLoc">${LOCS.map(l => `<option ${settings.defaultWh === l ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
    <label>Delivery date<input type="date" id="whDate" value="${deliver}"></label><label class="full">Note for the warehouse<input id="whNote" placeholder="e.g. call the restaurant 30 min before"></label></div>
    <div style="margin-top:12px" class="small muted">${plural(pl.pl.length, "wine")} · ${num(sum(pl.pl, x => x.qty))} bottles to pick${settings.whEmail ? " · to " + esc(settings.whEmail) : " · <span class='red'>no warehouse email in Settings yet</span>"}</div><pre class="mail" style="margin-top:8px">${esc(pl.txt)}</pre>`,
    `<button class="btn" data-act="whConfirm" data-how="copy" data-ids="${ds}">Copy & mark sent</button><button class="btn" data-act="whConfirm" data-how="print" data-ids="${ds}">Print & mark sent</button><button class="btn pri" data-act="whConfirm" data-how="mail" data-ids="${ds}">Email warehouse</button>`, true);
}

/* ---------- ACCOUNTING · QBO ---------- */
const invAge = r => dayDiff(r.date, ASOF);
const acctState = r => !r.invoiced ? "notinv" : r.paid ? "paid" : "unpaid";
const acctDefs = rows => { const uniq = g => [...new Set(rows.map(g).filter(Boolean))].sort();
  return [{ k: "q", l: "Search", type: "text", pick: "cust", ph: "Order, invoice, customer…", get: r => r.no + " " + (r.invNo || "") + " " + r.customer },
    { k: "state", l: "Invoice", type: "sel", opts: [["unpaid", "Unpaid"], ["notinv", "Not invoiced"], ["inv", "All invoiced"]], get: acctState, match: (r, v) => v === "inv" ? r.invoiced : acctState(r) === v },
    { k: "rep", l: "Rep", type: "sel", opts: [...new Set(uniq(r => r.rep).concat(settings.me))], get: r => r.rep },
    { k: "customer", l: "Customer", type: "pick", pick: "cust", get: r => r.customer, match: (r, v) => hasWords(r.customer, v) },
    { k: "date", l: "Date", type: "date", get: r => r.date }, { k: "age", l: "Age (days)", type: "range", get: invAge }, { k: "total", l: "Amount", type: "range", get: r => r.total }]; };
V.accounting = () => {
  setTimeout(() => { const a = $("#page .ph .act"); if (a && !a.querySelector(".payimp")) a.insertAdjacentHTML("afterbegin", `<a class="btn gold payimp" href="#/payimport">⇪ Import payments</a>`); }, 0);
  const u = ui("acct", { tab: "inv" }), init = { state: "unpaid", rep: settings.role === "sales" ? settings.me : "" };
  const rows0 = allRows().filter(r => r.kind === "order" && !r.void && (r.invoiced || r.ful === "FULFILLED" || r.src === "here"));
  const defs = acctDefs(rows0), list = listFilter("acct", defs, rows0, init), rep = listState("acct", init).flt.rep || "";
  const unpaid = rows0.filter(r => acctState(r) === "unpaid" && (!rep || r.rep === rep));
  const bucket = r => { const a = invAge(r); return a <= 30 ? "0–30 days" : a <= 60 ? "31–60 days" : a <= 90 ? "61–90 days" : "Over 90 days"; };
  const B = ["0–30 days", "31–60 days", "61–90 days", "Over 90 days"].map(b => [b, sum(unpaid.filter(r => bucket(r) === b), r => r.due)]);
  const dueC = customers.filter(c => custDue(c.name) > 0 && (!rep || custRep(c.name) === rep)).sort(by(c => custDue(c.name), -1));
  const due = r => r.invoiced && !r.paid;
  const views = [{ n: "Unpaid", flt: { state: "unpaid" } }, { n: "Over 30 days", flt: { state: "unpaid", age_from: "31" } }, { n: "Not invoiced", flt: { state: "notinv" } }, { n: "All invoiced", flt: { state: "inv" } }];
  return ph("Accounting · QuickBooks", "Receivables as accounting sees them, without a QuickBooks login. Cin7 Core sends every invoice and payment to QuickBooks Online; this page reads the invoice and payment status Cin7 holds for November – December, plus invoices created here.",
    `<a class="btn" target="_blank" rel="noopener" href="https://qbo.intuit.com/">Open QuickBooks ↗</a><button class="btn" data-act="acctCsv">Export for accounting</button>`, "Operations") +
  tabs("acct", [["inv", "Invoices", unpaid.length], ["age", "Ageing & balances"], ["qbo", "QuickBooks"]]) +
    (u.tab === "age" ? `<div class="tbar"><select data-in="lf" data-v="acct" data-key="rep"><option value="">All reps</option>${REPS.map(r => `<option ${rep === r ? "selected" : ""}>${esc(r)}</option>`).join("")}</select><span class="small muted">Balance due ${money(sum(dueC, c => custDue(c.name)))} · ${plural(dueC.length, "customer")}</span></div>
    <div class="grid g2"><div class="card"><h3>Ageing of unpaid invoices</h3>${B.map(([b, v]) => `<div style="margin-bottom:10px"><div style="display:flex"><span style="flex:1">${b}</span><b>${money(v)}</b></div><div class="bar ${b === "Over 90 days" ? "r" : b === "61–90 days" ? "a" : ""}"><i style="width:${Math.min(100, v / Math.max(1, ...B.map(x => x[1])) * 100)}%"></i></div></div>`).join("")}</div>
    <div class="card"><h3>Biggest balances</h3>${dueC.slice(0, 10).map(c => `<div class="list-row"><span class="grow">${clink(c.name)}${c.hold ? " " + badge("hold", "r") : ""}</span><b>${money(custDue(c.name), 2)}</b></div>`).join("") || `<div class="empty">No balance due.</div>`}</div></div>`
    : u.tab === "qbo" ? `<div class="card"><h3>How QuickBooks fits in</h3><p class="small" style="margin:0">Cin7 Core is connected to Galiena's QuickBooks Online: invoices, credit notes and payments flow from Cin7 into QBO, where accounting reconciles the bank and files GST; payments recorded in QBO come back to Cin7 as <i>paid</i>. Invoices created here are not in QBO until they are keyed into Cin7 (import file on each order). A live QBO connection would need an Intuit developer app and a small server, so it is not built in.</p></div>`
    : listBar("acct", defs, views, init) + `<div class="small muted" style="margin:0 0 8px">${plural(list.length, "order")} · ${money(sum(list.filter(due), r => r.due))} to collect</div>
    <div class="card">${table("acct", listCols("acct", [{ k: "no", l: "Order", f: r => `<b>${dlink(r)}</b>${r.invNo ? `<div class="small muted">${esc(r.invNo)}</div>` : ""}` }, { k: "customer", l: "Customer", f: r => clink(r.customer) }, { k: "rep", l: "Rep" },
      { k: "date", l: "Date", f: r => fmtD(r.date) }, { k: "age", l: "Age", n: 1, s: invAge, f: r => { const a = invAge(r); return `<span class="${a > 60 ? "red b" : a > 30 ? "amber" : ""}">${a} d</span>`; } },
      { k: "pay", l: "Payment", f: payBadge }, { k: "total", l: "Amount", n: 1, f: r => money(r.total, 2) }, { k: "due", l: "To pay", n: 1, s: r => due(r) ? r.due : 0, f: r => due(r) ? money(r.due, 2) : "" },
      { k: "a", l: "", name: "Reminder", sort: false, f: r => due(r) ? `<button class="btn sm" data-act="custRemind" data-c="${esc(r.customer)}">Reminder</button>` : "" }]), list, { sort: "age", dir: -1, empty: "Nothing to show." })}</div>`);
};

/* ---------- WSET SCHOOL ---------- */
const CAND_CHECKS = [["paid", "Paid"], ["regForm", "Reg. form"], ["confirmed", "Confirmed"], ["confSent", "Confirmation sent"], ["book", "Book"], ["certPin", "Certificate & pin"]];
const TYPES = ["Retail", "On-Trade", "Staff", "Corporate"];
const priceFor = (co, t) => t === "Staff" ? co.prices.staff : t === "Retail" ? co.prices.retail : co.prices.ontrade;
const fee = (co, x) => x.amount ?? priceFor(co, x.type);
V.wset = () => {
  const W = WSET.get(), all = W.cands;
  const cards = W.courses.slice().sort(by(c => c.exam || "9999", -1)).map(c => { const cs = W.cands.filter(x => x.course === c.id), ws = W.wines.filter(x => x.course === c.id); const done = c.exam && c.exam < ASOF;
    const steps = cs.length ? Math.round(sum(cs, x => CAND_CHECKS.filter(k => x[k[0]]).length) / (cs.length * CAND_CHECKS.length) * 100) : 0;
    return `<div class="card kpi link" data-act="go" data-h="#/course/${c.id}"><h3>${esc(c.title)}<span class="r">${badge(done ? "Exam done" : c.exam ? "Upcoming" : "Planning", done ? "" : c.exam ? "b" : "a")}</span></h3>
      <dl class="kv tight"><dt>Course</dt><dd>${esc(c.dates || "—")}</dd><dt>Exam</dt><dd>${fmtD(c.exam) || `<span class="amber">date to set</span>`} ${esc(c.examTime || "")}</dd><dt>Candidates</dt><dd>${cs.length} · ${cs.filter(x => x.paid).length} paid · ${cs.filter(x => x.confirmed).length} confirmed</dd>
      <dt>Tasting wines</dt><dd>${ws.length ? `${ws.filter(x => /received|no need|in stock/i.test(x.status)).length}/${ws.length} ready` : "—"}</dd><dt>Fees</dt><dd>${money(sum(cs.filter(x => x.paid), x => fee(c, x)))} of ${money(sum(cs, x => fee(c, x)))}</dd></dl>
      <div class="small muted" style="margin-top:8px">Follow-up ${steps}% done</div><div class="bar au"><i style="width:${steps}%"></i></div></div>`; }).join("");
  const todo = all.filter(x => !x.paid || !x.confirmed).length;
  return ph("WSET School", "Galiena is WSET Approved Programme Provider #3055. Courses, candidates, payments, books and certificates, tasting wines and the WSET registration form — in one place instead of the Excel follow-up files.",
    `<button class="btn pri" data-act="courseNew">+ New course</button>`, "Education") +
    `<div class="grid g4 mb">${kpi("Courses", W.courses.length, W.courses.filter(c => c.exam && c.exam >= ASOF).length + " exams to come", "", "dark")}${kpi("Candidates", all.length, todo + " with a step to do")}
      ${kpi("Fees received", money(sum(all.filter(x => x.paid), x => { const c = W.courses.find(k => k.id === x.course); return c ? fee(c, x) : 0; })), "")}${kpi("Certificates to hand over", all.filter(x => !x.certPin).length, "")}</div>` +
    `<div class="grid g2">${cards || `<div class="card empty">No course yet.</div>`}</div>`;
};
V.course = id => {
  const W = WSET.get(); const c = W.courses.find(x => x.id === id); if (!c) return ph("Course not found", "", `<a class="btn" href="#/wset">All courses</a>`);
  const u = ui("course-" + id, { tab: "cands" }); const cs = W.cands.filter(x => x.course === id), ws = W.wines.filter(x => x.course === id);
  const exp = sum(cs, x => fee(c, x)), got = sum(cs.filter(x => x.paid), x => fee(c, x));
  let body = "";
  if (u.tab === "cands") body = `<div class="grid g4 mb">${kpi("Candidates", cs.length, cs.filter(x => x.resit).length + " resit")}${kpi("Paid", `${cs.filter(x => x.paid).length}/${cs.length}`, money(got) + " of " + money(exp))}${kpi("Confirmed", `${cs.filter(x => x.confirmed).length}/${cs.length}`, `${cs.filter(x => x.confSent).length} confirmations sent`)}${kpi("Certificates", `${cs.filter(x => x.certPin).length}/${cs.length}`, `${cs.filter(x => x.book).length} books collected`)}</div>
    <div class="tbar"><button class="btn pri" data-act="candNew" data-c="${id}">+ Candidate</button><button class="btn" data-act="candPaste" data-c="${id}">Paste from Excel</button><button class="btn" data-act="candMailConf" data-c="${id}">Confirmation email</button></div>
    <div class="card"><div class="twrap"><table class="t dense"><thead><tr><th>Candidate</th><th>Type</th><th class="n">Fee</th>${CAND_CHECKS.map(k => `<th style="text-align:center">${k[1]}</th>`).join("")}<th>Comments</th><th></th></tr></thead><tbody>
    ${cs.map(x => `<tr><td><b>${esc(x.cert || [x.first, x.middle, x.last].filter(Boolean).join(" "))}</b><div class="small muted">${esc(x.email || "no email")}${x.resit ? " · resit" : ""}</div></td>
      <td><select class="inp" data-in="candField" data-id="${x.id}" data-f="type">${TYPES.concat(TYPES.includes(x.type) ? [] : [x.type]).map(t => `<option ${x.type === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>${x.company ? `<div class="small muted">${esc(x.company)}</div>` : ""}</td>
      <td class="n"><input class="q w" type="number" value="${fee(c, x)}" data-in="candField" data-id="${x.id}" data-f="amount"></td>
      ${CAND_CHECKS.map(k => `<td style="text-align:center"><span class="chk ${x[k[0]] ? "on" : ""}" data-act="candChk" data-id="${x.id}" data-f="${k[0]}">${x[k[0]] ? "✓" : ""}</span></td>`).join("")}
      <td><input class="inp" style="width:100%;min-width:140px" value="${esc(x.comments || "")}" data-in="candField" data-id="${x.id}" data-f="comments"></td>
      <td><button class="btn sm" data-act="candEdit" data-id="${x.id}">Edit</button></td></tr>`).join("") || `<tr><td colspan="${CAND_CHECKS.length + 5}" class="empty">No candidate yet.</td></tr>`}</tbody></table></div></div>`;
  if (u.tab === "wines") { const SRC = ["Galiena", "Angra", "Lazada", "BoundbyWine", "SWC", "Other"], ST = ["To source", "Ordered", "Received", "In stock", "No need"];
    body = `<div class="tbar"><button class="btn" data-act="wineAdd" data-c="${id}">+ Wine slot</button><button class="btn pri" data-act="wineReq" data-c="${id}">Email purchasing the Galiena wines to source</button><span class="small muted">Link each WSET requirement to a Galiena SKU — stock is checked live.</span></div>
    <div class="card"><div class="twrap"><table class="t dense"><thead><tr><th>Session</th><th>#</th><th>WSET requirement</th><th>Wine</th><th>Source</th><th>Status</th><th class="n">Galiena stock</th><th></th></tr></thead><tbody>
    ${ws.map(x => { const p = PM[x.sku]; return `<tr><td><input class="inp" style="width:56px" value="${esc(x.session)}" data-in="wineField" data-id="${x.id}" data-f="session"></td><td><input class="inp" style="width:50px" value="${esc(x.n)}" data-in="wineField" data-id="${x.id}" data-f="n"></td>
      <td class="small"><textarea class="inp" rows="2" style="width:250px" data-in="wineField" data-id="${x.id}" data-f="req">${esc(x.req)}</textarea></td>
      <td style="min-width:250px"><input class="inp" style="width:100%" data-pick="wine" autocomplete="off" value="${esc(x.sku ? x.sku + " — " + (p?.name || x.name) : x.name || "")}" data-in="wineSku" data-id="${x.id}"></td>
      <td><select class="inp" data-in="wineField" data-id="${x.id}" data-f="source">${SRC.concat(x.source && !SRC.includes(x.source) ? [x.source] : []).map(s => `<option ${x.source === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></td>
      <td><select class="inp" data-in="wineField" data-id="${x.id}" data-f="status">${ST.concat(x.status && !ST.map(norm).includes(norm(x.status)) ? [x.status] : []).map(s => `<option ${norm(x.status) === norm(s) ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></td>
      <td class="n">${p ? `<span class="${p.avail < 2 ? "red b" : ""}">${num(p.avail)}</span>` : ""}</td><td><button class="btn sm danger" data-act="wineDel" data-id="${x.id}">✕</button></td></tr>`; }).join("") || `<tr><td colspan="8" class="empty">No tasting wine yet.</td></tr>`}</tbody></table></div></div>`; }
  if (u.tab === "exam") body = `<div class="card"><h3>WSET candidate registration form</h3>
    <dl class="kv"><dt>APP number</dt><dd>3055</dd><dt>APP name</dt><dd>Galiena</dd><dt>Exam date</dt><dd>${fmtD(c.exam) || "<span class='red'>set it in Course details</span>"}</dd><dt>Exam time</dt><dd>${esc(c.examTime || "—")}</dd><dt>Candidates</dt><dd>${cs.length}</dd></dl>
    <p class="small muted">Copies the columns of WSET's form (No., First, Middle, Last name, Certificate name, Email, Date of birth dd/mm/yyyy, Resit) — paste them into the official xlsx at row 12.</p>
    <div style="display:flex;gap:8px"><button class="btn pri" data-act="examCopy" data-c="${id}">Copy rows for the WSET form</button><button class="btn" data-act="examCsv" data-c="${id}">Download CSV</button></div>
    ${cs.filter(x => !x.email || !x.dob).length ? `<div class="notice" style="margin:12px 0 0">Missing email or date of birth for: ${cs.filter(x => !x.email || !x.dob).map(x => esc(x.cert || x.first)).join(", ")}</div>` : ""}</div>`;
  if (u.tab === "setup") body = `<div class="card"><div class="form g3f">
    <label class="full">Title<input data-in="courseField" data-id="${id}" data-f="title" value="${esc(c.title)}"></label>
    <label>Level<select data-in="courseField" data-id="${id}" data-f="level">${["1", "2", "3", "4"].map(l => `<option ${String(c.level) === l ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>Course dates<input data-in="courseField" data-id="${id}" data-f="dates" value="${esc(c.dates || "")}"></label><label>Venue<input data-in="courseField" data-id="${id}" data-f="venue" value="${esc(c.venue || "")}"></label>
    <label>Exam date<input type="date" data-in="courseField" data-id="${id}" data-f="exam" value="${esc(c.exam || "")}"></label><label>Exam time<input data-in="courseField" data-id="${id}" data-f="examTime" value="${esc(c.examTime || "")}"></label><span></span>
    <label>Retail fee (net)<input type="number" data-in="coursePrice" data-id="${id}" data-f="retail" value="${c.prices.retail}"></label>
    <label>On-trade fee (net)<input type="number" data-in="coursePrice" data-id="${id}" data-f="ontrade" value="${c.prices.ontrade}"></label>
    <label>Staff fee (net)<input type="number" data-in="coursePrice" data-id="${id}" data-f="staff" value="${c.prices.staff}"></label></div>
    <button class="btn danger sm" style="margin-top:14px" data-act="courseDel" data-id="${id}">Delete course</button></div>`;
  return `<div class="crumb"><a href="#/wset">WSET School</a> › ${esc(c.title)}</div><div class="hero"><div class="pic">L${esc(c.level)}</div><div><h1>${esc(c.title)}</h1>
      <div class="meta"><span class="tag">${esc(c.dates || "dates tbc")}</span><span class="tag">exam ${fmtD(c.exam) || "tbc"}</span><span class="tag">retail ${money(c.prices.retail)} · on-trade ${money(c.prices.ontrade)} · staff ${money(c.prices.staff)}</span></div></div></div>` +
    tabs("course-" + id, [["cands", "Candidates", cs.length], ["wines", "Tasting wines", ws.length], ["exam", "Exam registration"], ["setup", "Course details"]]) + body;
};
function candModal(courseId, x = {}) {
  modal(x.id ? "Edit candidate" : "Add candidate", `<div class="form">
    <label>First name(s)<input id="cdFirst" value="${esc(x.first || "")}"></label><label>Middle name(s)<input id="cdMiddle" value="${esc(x.middle || "")}"></label>
    <label>Last name(s)<input id="cdLast" value="${esc(x.last || "")}"></label><label>Certificate name<input id="cdCert" value="${esc(x.cert || "")}"></label>
    <label>Email<input id="cdEmail" value="${esc(x.email || "")}"></label><label>Date of birth<input type="date" id="cdDob" value="${esc(x.dob || "")}"></label>
    <label>Type<select id="cdType">${TYPES.concat(x.type && !TYPES.includes(x.type) ? [x.type] : []).map(t => `<option ${x.type === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
    <label>Company (on-trade / corporate)<input id="cdCo" value="${esc(x.company || "")}"></label>
    <label>Resit?<select id="cdResit"><option value="">No</option><option value="1" ${x.resit ? "selected" : ""}>Yes</option></select></label></div>`,
    `${x.id ? `<button class="btn danger" data-act="candDel" data-id="${x.id}">Remove</button><span style="flex:1"></span>` : ""}<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="candSave" data-c="${courseId}" data-id="${x.id || ""}">Save</button>`);
}
const examRows = cid => WSET.get().cands.filter(x => x.course === cid).map((x, i) => [i + 1, x.first, x.middle || "", x.last, x.cert, x.email, x.dob ? x.dob.split("-").reverse().join("/") : "", x.resit ? "Yes" : "No"]);

/* ---------- SETTINGS ---------- */
V.settings = () => { const tab = ui("set", { tab: "you" }).tab; const card = {
  you: () => `<div class="card"><h3>You</h3><div class="form">
    <label>Your name (Cin7 sales rep)<select data-in="setting" data-f="me">${REPS.concat(REPS.includes(settings.me) ? [] : [settings.me]).map(r => `<option ${settings.me === r ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
    <label>Default dispatch warehouse<select data-in="setting" data-f="defaultWh">${LOCS.map(l => `<option ${settings.defaultWh === l ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
    <label>Unconfirmed orders: prices valid (days)<input type="number" data-in="setting" data-f="quoteDays" value="${settings.quoteDays}"></label></div></div>`,
  mail: () => `<div class="card"><h3>Email addresses</h3><div class="form">
    <label>Warehouse<input data-in="setting" data-f="whEmail" value="${esc(settings.whEmail)}" placeholder="warehouse@…"></label><label>Purchasing<input data-in="setting" data-f="purchEmail" value="${esc(settings.purchEmail)}"></label>
    <label>Forwarder<input data-in="setting" data-f="fwdEmail" value="${esc(settings.fwdEmail)}"></label><label>Accounting<input data-in="setting" data-f="acctEmail" value="${esc(settings.acctEmail)}"></label></div></div>`,
  stock: () => `<div class="card"><h3>Depletion & replenishment</h3><div class="form">
    <label>Target cover (weeks)<input type="number" data-in="setting" data-f="targetWeeks" value="${settings.targetWeeks}"></label><label>Supplier lead time (weeks)<input type="number" data-in="setting" data-f="leadWeeks" value="${settings.leadWeeks}"></label></div>
    <p class="small muted" style="margin-bottom:0">Critical = cover below half the target; Low = below the target. Suggested quantities cover target + lead time. Allocated domains (see <a href="#/domains">Domains</a>) never raise an alert.</p></div>`,
  ai: () => `<div class="card"><h3>AI · Claude</h3><div class="form">
    <label class="full">Anthropic API key<input type="password" data-in="setting" data-f="aiKey" value="${esc(settings.aiKey)}" placeholder="sk-ant-…" autocomplete="off"></label>
    <label>Model<select data-in="setting" data-f="aiModel">${["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"].map(m => `<option ${settings.aiModel === m ? "selected" : ""}>${m}</option>`).join("")}</select></label></div>
    <p class="small muted" style="margin-bottom:0">Used by the AI Order Desk and to read supplier invoices (PDF, photos). Create a key at console.anthropic.com; it stays in this browser and is sent only to Anthropic. Without a key, the built-in offline readers are used.</p></div>`,
  data: () => `<div class="card"><h3>Data</h3><dl class="kv"><dt>Cin7 snapshot</dt><dd>${fmtD(ASOF)} · beta window from ${fmtD(FROM)}</dd><dt>Wines</dt><dd>${num(products.length)} (${NEWP.all().length} created here)</dd><dt>Customers</dt><dd>${num(customers.length)}</dd><dt>Cin7 sales</dt><dd>${num(sales.length)}</dd><dt>Documents created here</dt><dd>${DOCS.all().length}</dd></dl>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="btn" data-act="backup">Back up my data</button><label class="btn">Restore<input type="file" accept=".json" data-in="restore" style="display:none"></label><button class="btn danger" data-act="resetAll">Reset everything</button></div></div>` };
  return ph("Settings", "Stored in this browser only.", "", "Compass") + tabs("set", [["you", "You"], ["mail", "Email addresses"], ["stock", "Depletion & replenishment"], ["ai", "AI"], ["data", "Data"]]) + `<div style="max-width:720px">${(card[tab] || card.you)()}</div>`; };

Object.assign(ACT, {
  selWh(el) { const s = ui("wh").sel; s[el.dataset.id] = !s[el.dataset.id]; rerender(); },
  whSelAll() { const u = ui("wh"), base = whQueue(); listFilter("wh", whDefs(base), base, WH_INIT).forEach(r => u.sel[r.id] = true); rerender(); },
  whSelNone() { ui("wh").sel = {}; rerender(); },
  whSend() { const s = ui("wh").sel; whSendModal(Object.keys(s).filter(k => s[k])); },
  whConfirm(el) { const ids = el.dataset.ids.split(","); const wh = $("#whLoc").value, deliver = $("#whDate").value, note = $("#whNote").value; const pl = pickList(ids, wh, deliver, note);
    const today1 = BATCH.all().find(b => b.date === ASOF && b.wh === wh && b.status === "Sent"); /* one batch a day: later orders join it */
    const id = today1 ? today1.id : "B" + String(seq("batch")).padStart(4, "0"); const sos = today1 ? [...new Set(today1.sos.concat(ids))] : ids;
    BATCH.upsert({ id, date: ASOF, deliver, wh, note: note || today1?.note || "", sos, status: "Sent", by: settings.me });
    if (today1) pl.txt = pickList(sos, wh, deliver, note || today1.note).txt;
    ids.forEach(x => { DISP.set(x, { state: "Sent", batch: id }); const d = DOCS.get(x); if (d) { d.status = "With warehouse"; logDoc(d, `Sent to warehouse (${id}, ${wh})`); DOCS.upsert(d); } });
    if (ui("wh").sel) ui("wh").sel = {}; resetStats();
    if (el.dataset.how === "mail") mailto(settings.whEmail, `Pick list ${id} — ${plural(ids.length, "order")} — ${fmtD(deliver)}`, pl.txt); else if (el.dataset.how === "print") printText(pl.txt, "Pick list " + id); else copyText(pl.txt);
    closeModal(); toast(today1 ? `Added to today's batch ${id} — send the updated pick list` : `Batch ${id} sent`); rerender(); },
  batchSet(el) { const b = BATCH.get(el.dataset.id); b.status = el.dataset.s; BATCH.upsert(b);
    b.sos.forEach(x => { DISP.set(x, { state: el.dataset.s }); const d = DOCS.get(x); if (d && el.dataset.s === "Delivered") { d.status = "Delivered"; logDoc(d, "Delivered"); DOCS.upsert(d); } }); resetStats(); rerender(); },
  batchView(el) { const b = BATCH.get(el.dataset.id); showMail(`Pick list ${b.id}`, settings.whEmail, pickList(b.sos, b.wh, b.deliver, b.note).txt); },
  acctCsv() { saveFile("galiena-receivables.csv", csv([["Order", "Invoice", "Customer", "Rep", "Date", "Age (days)", "Payment", "Amount incl. GST", "To pay"], ...allRows().filter(r => (r.invoiced && !r.paid) || r.kind === "credit").map(r => [r.no, r.invNo || "", r.customer, r.rep, r.date, dayDiff(r.date, ASOF), r.kind === "credit" ? "CREDIT NOTE" : r.pay, r.total.toFixed(2), r.kind === "credit" ? "" : r.due.toFixed(2)])])); },
  courseNew() { const W = WSET.get(); const c = { id: uid("C"), title: "WSET Level 2 — new course", level: "2", dates: "", exam: "", examTime: "", venue: "Galiena", prices: { retail: 990, ontrade: 872, staff: 599.5 } }; W.courses.push(c); WSET.save(W); ui("course-" + c.id, { tab: "setup" }); location.hash = "#/course/" + c.id; },
  courseDel(el) { if (!confirm("Delete this course and its candidates?")) return; const W = WSET.get(), id = el.dataset.id; W.courses = W.courses.filter(c => c.id !== id); W.cands = W.cands.filter(c => c.course !== id); W.wines = W.wines.filter(c => c.course !== id); WSET.save(W); location.hash = "#/wset"; },
  candNew(el) { candModal(el.dataset.c); },
  candEdit(el) { const x = WSET.get().cands.find(c => c.id === el.dataset.id); candModal(x.course, x); },
  candSave(el) { const W = WSET.get(), id = el.dataset.id; const x = id ? W.cands.find(c => c.id === id) : { id: uid("K"), course: el.dataset.c, type: "Retail" };
    const f = $("#cdFirst").value.trim(), m = $("#cdMiddle").value.trim(), l = $("#cdLast").value.trim(); if (!f && !l) { toast("Name needed"); return; }
    Object.assign(x, { first: f, middle: m, last: l, cert: $("#cdCert").value.trim() || [f, m, l].filter(Boolean).join(" "), email: $("#cdEmail").value.trim(), dob: $("#cdDob").value, type: $("#cdType").value, company: $("#cdCo").value.trim(), resit: !!$("#cdResit").value });
    if (!id) W.cands.push(x); WSET.save(W); closeModal(); rerender(); },
  candDel(el) { if (!confirm("Remove this candidate?")) return; const W = WSET.get(); W.cands = W.cands.filter(c => c.id !== el.dataset.id); WSET.save(W); closeModal(); rerender(); },
  candChk(el) { const W = WSET.get(); const x = W.cands.find(c => c.id === el.dataset.id); x[el.dataset.f] = !x[el.dataset.f]; WSET.save(W); rerender(); },
  candPaste(el) { modal("Paste candidates from Excel", `<p class="small muted" style="margin-top:0">Copy rows from the follow-up sheet in this column order: First name, Middle name, Last name, Certificate name, Email, Birth date (dd/mm/yyyy), Resit, Phone, On-Trade or Retail — then paste below.</p><textarea id="cdPaste" class="big"></textarea>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="candPasteGo" data-c="${el.dataset.c}">Import</button>`); },
  candPasteGo(el) { const W = WSET.get(); let n = 0; $("#cdPaste").value.split(/\n/).map(r => r.split("\t")).filter(r => r.length >= 3 && r[0].trim()).forEach(r => {
      const m = String(r[5] || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      W.cands.push({ id: uid("K"), course: el.dataset.c, first: r[0].trim(), middle: (r[1] || "").trim(), last: (r[2] || "").trim(), cert: (r[3] || "").trim() || [r[0], r[1], r[2]].map(s => (s || "").trim()).filter(Boolean).join(" "), email: (r[4] || "").trim(), dob: m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "", resit: /^y/i.test(r[6] || ""),
        phone: (r[7] || "").trim(), type: /on.?trade/i.test(r[8] || "") ? "On-Trade" : "Retail" }); n++; });
    WSET.save(W); closeModal(); toast(n + " candidates imported"); rerender(); },
  candMailConf(el) { const W = WSET.get(); const c = W.courses.find(x => x.id === el.dataset.c); const cs = W.cands.filter(x => x.course === c.id && !x.confSent);
    showMail(`Your ${c.title} at Galiena — confirmation`, cs.map(x => x.email).filter(Boolean).join(","), `Dear candidate,\n\nWe are pleased to confirm your place on ${c.title}.\n\nCourse: ${c.dates || "tbc"}\nExam: ${fmtD(c.exam) || "tbc"} ${c.examTime || ""}\nVenue: ${c.venue || "Galiena"}\n\nPlease bring a photo ID on exam day. Your study pack will be ready for collection before the course.\n\nSee you soon,\n${settings.me}\nGaliena — WSET Approved Programme Provider #3055`); },
  wineAdd(el) { const W = WSET.get(); W.wines.push({ id: uid("W"), course: el.dataset.c, session: "", n: "", req: "", sku: "", name: "", source: "Galiena", status: "To source" }); WSET.save(W); rerender(); },
  wineDel(el) { const W = WSET.get(); W.wines = W.wines.filter(w => w.id !== el.dataset.id); WSET.save(W); rerender(); },
  wineReq(el) { const W = WSET.get(); const c = W.courses.find(x => x.id === el.dataset.c); const need = W.wines.filter(w => w.course === c.id && w.sku && /to source/i.test(w.status) && w.source === "Galiena");
    if (!need.length) { toast("No Galiena wine left to source"); return; }
    showMail(`WSET tasting wines — ${c.title}`, settings.purchEmail, `Hi,\n\nFor ${c.title} (exam ${fmtD(c.exam) || "tbc"}) we need these Galiena wines for the tastings:\n\n${need.map(w => `  2 × ${pname(w.sku)} (${w.sku}) — ${PM[w.sku]?.avail ?? 0} available`).join("\n")}\n\nThanks,\n${settings.me}`);
    need.forEach(w => w.status = "Ordered"); WSET.save(W); },
  examCopy(el) { copyText(examRows(el.dataset.c).map(r => r.join("\t")).join("\n")); },
  examCsv(el) { const c = WSET.get().courses.find(x => x.id === el.dataset.c); saveFile(`WSET_L${c.level}_Candidate_Registration_${c.exam || "tbc"}.csv`, csv([["Candidate No.", "First Name(s)", "Middle Name(s)", "Last Name(s)", "Certificate Name", "Email address", "Date of Birth", "Resit / Re-reg"], ...examRows(el.dataset.c)])); },
  backup() { const o = {}; for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (k && k.startsWith("g3_")) o[k] = LS.getItem(k); } saveFile(`compass-backup-${ASOF}.json`, JSON.stringify(o), "application/json"); },
  resetAll() { if (!confirm("Erase everything created in this browser (orders, customers' notes, POs, shipments, new products, WSET edits)?")) return; const ks = []; for (let i = 0; i < LS.length; i++) ks.push(LS.key(i)); ks.filter(k => k && k.startsWith("g3_")).forEach(k => LS.removeItem(k)); location.hash = ""; location.reload(); },
});
Object.assign(INP, {
  candField(el) { const W = WSET.get(); const x = W.cands.find(c => c.id === el.dataset.id); x[el.dataset.f] = el.dataset.f === "amount" ? +el.value : el.value; WSET.save(W); if (el.dataset.f !== "comments") rerender(); },
  wineField(el) { const W = WSET.get(); const x = W.wines.find(c => c.id === el.dataset.id); x[el.dataset.f] = el.value; WSET.save(W); },
  wineSku(el) { const W = WSET.get(); const x = W.wines.find(c => c.id === el.dataset.id); const s = skuFromInput(el.value); if (s) { x.sku = s; x.name = PM[s].name; x.source = "Galiena"; } else { x.sku = ""; x.name = el.value; } WSET.save(W); rerender(); },
  courseField(el) { const W = WSET.get(); const c = W.courses.find(x => x.id === el.dataset.id); c[el.dataset.f] = el.value; WSET.save(W); },
  coursePrice(el) { const W = WSET.get(); const c = W.courses.find(x => x.id === el.dataset.id); c.prices[el.dataset.f] = +el.value; WSET.save(W); },
  setting(el) { const f = el.dataset.f; settings[f] = /Weeks$|quoteDays/.test(f) ? +el.value : el.value; if (/Weeks$/.test(f)) refreshStatus(); if (f === "role" || f === "me") { Object.keys(UI).forEach(k => delete UI[k]); $("#roleSel").value = settings.role; renderNav(cur.view); renderMe(); } },
  restore(el) { const f = el.files[0]; if (!f) return; f.text().then(t => { const o = JSON.parse(t); Object.entries(o).forEach(([k, v]) => k.startsWith("g3_") && LS.setItem(k, v)); location.reload(); }); },
});
["courseField", "wineField", "candField", "setting"].forEach(k => LIVE.add(k));
