/* Buy & ship: purchase orders (incl. from a supplier invoice), new vintages, shipments with carrier tracking */
"use strict";
const PO_FLOW = ["Draft", "Sent", "Confirmed", "Shipped", "Received"];
const poValue = po => sum(po.lines, l => l.qty * l.cost);
/* what the supplier's sheet says, else what the last PO used */
function supTerms(name) { const a = ALLOCK.get(name), last = PO.all().filter(p => p.supplier === name).sort(by(p => p.date, -1))[0] || {};
  return { currency: a.currency || last.currency || "EUR", incoterm: a.incoterm || last.incoterm || "EXW", email: a.email || "" }; }
function newPO(supplier, o = {}) { const id = "PO-G" + String(seq("po")).padStart(4, "0");
  const t = supTerms(supplier);
  return PO.upsert(Object.assign({ id, supplier, date: today(), status: "Draft", currency: t.currency, incoterm: t.incoterm, invNo: "", lines: [], notes: "", shipment: "", source: "Manual", by: settings.me }, o)); }
function addToPOs(items) { const made = {};
  for (const it of items) { const p = PM[it.sku]; const sup = p?.brand || "Unknown supplier";
    const po = PO.all().find(x => x.status === "Draft" && x.supplier === sup) || newPO(sup, { source: "Reorder suggestions" });
    const ex = po.lines.find(l => l.sku === it.sku); if (ex) ex.qty += it.qty; else po.lines.push({ sku: it.sku, qty: it.qty, cost: +(p?.cost || 0).toFixed(2) });
    PO.upsert(po); made[sup] = po.id; }
  return made; }
const poBadge = s => badge(s, { Draft: "", Sent: "b", Confirmed: "v", Shipped: "a", Received: "g" }[s] ?? "");

const poDefs = rows => { const uniq = g => [...new Set(rows.map(g).filter(Boolean))].sort();
  return [{ k: "q", l: "Search", type: "text", pick: "sup", ph: "PO, supplier, invoice…", get: p => p.id + " " + p.supplier + " " + (p.invNo || "") },
    { k: "status", l: "Status", type: "sel", opts: [["open", "Open (not received)"], ...PO_FLOW], get: p => p.status, match: (p, v) => v === "open" ? p.status !== "Received" : p.status === v },
    { k: "supplier", l: "Supplier", type: "pick", pick: "sup", get: p => p.supplier, match: (p, v) => hasWords(p.supplier, v) },
    { k: "currency", l: "Currency", type: "sel", opts: uniq(p => p.currency || "EUR"), get: p => p.currency || "EUR" }, { k: "incoterm", l: "Incoterm", type: "sel", opts: uniq(p => p.incoterm), get: p => p.incoterm },
    { k: "date", l: "Created", type: "date", get: p => p.date }, { k: "val", l: "Value", type: "range", get: poValue }]; };
const PO_COLS = [
  { k: "id", l: "PO", f: p => `<b>${p.id}</b>` }, { k: "supplier", l: "Supplier", f: p => `${esc(p.supplier)}${p.invNo ? `<div class="small muted">invoice ${esc(p.invNo)}</div>` : ""}` }, { k: "date", l: "Created", f: p => fmtD(p.date) },
  { k: "lines", l: "Wines", n: 1, s: p => p.lines.length, f: p => p.lines.length }, { k: "btl", l: "Bottles", n: 1, s: p => sum(p.lines, l => l.qty), f: p => num(sum(p.lines, l => l.qty)) },
  { k: "val", l: "Value", n: 1, s: poValue, f: p => `${esc(p.currency || "EUR")} ${num(poValue(p), 2)}` }, { k: "status", l: "Status", f: p => poBadge(p.status) },
  { k: "shipment", l: "Shipment", f: p => p.shipment ? `<a href="#/shipment/${p.shipment}">${esc(SHIP.get(p.shipment)?.ref || "")}</a>` : "" },
  { k: "incoterm", l: "Incoterm", off: true }, { k: "ready", l: "Ready date", off: true, f: p => fmtD(p.ready) }];
const PO_VIEWS = [{ n: "Open", flt: { status: "open" } }, { n: "Drafts", flt: { status: "Draft" } }, { n: "All", flt: { status: "" } }];
V.purchasing = () => {
  const u = ui("purch", { tab: "pos" }); const all = PO.all();
  const sug = products.map(p => ({ p, need: suggestQty(p) })).filter(x => x.need > 0);
  let body = "";
  if (u.tab === "pos") { const init = { status: "open" }, defs = poDefs(all), list = listFilter("pos", defs, all, init);
    body = listBar("pos", defs, PO_VIEWS, init) + `<div class="small muted" style="margin:0 0 8px">${plural(list.length, "purchase order")} · ${num(sum(list, p => sum(p.lines, l => l.qty)))} bottles</div>` +
      `<div class="card">${table("pos", listCols("pos", PO_COLS), list, { sort: "date", dir: -1, href: p => "#/po/" + p.id, empty: "No purchase order here — import a supplier invoice or start from the suggestions." })}</div>`; }
  if (u.tab === "suggest") { const sel = ui("purch").sel ||= {}; const groups = groupBy(sug, x => x.p.brand || "Unknown supplier");
    body = `<div class="notice info">Wines whose cover is below ${settings.targetWeeks} weeks, with enough to cover ${settings.targetWeeks} weeks + ${settings.leadWeeks} weeks lead time, rounded to full cases. <b>Allocated domains are excluded.</b></div>
      <div class="tbar"><span class="chip" data-act="sugAll">Select all</span><span class="chip" data-act="sugNone">Clear</span><span class="sp"></span><button class="btn pri" data-act="sugToPO">Create draft POs from selection (${Object.values(sel).filter(Boolean).length})</button></div>
      ${Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([d, xs]) => `<div class="card"><h3>${esc(d)}<span class="r">${plural(xs.length, "wine")} · ${num(sum(xs, x => x.need))} btl</span></h3>${table("sug-" + d, [
        { k: "s", l: "", sort: false, f: x => `<span class="chk ${sel[x.p.sku] ? "on" : ""}" data-act="sugSel" data-sku="${esc(x.p.sku)}">${sel[x.p.sku] ? "✓" : ""}</span>` }, { k: "n", l: "Wine", f: x => plink(x.p.sku) + `<div class="small muted">${esc(x.p.sku)}</div>` },
        { k: "a", l: "Avail.", n: 1, f: x => num(x.p.avail) }, { k: "i", l: "Incoming", n: 1, f: x => num(x.p.incoming) }, { k: "r", l: "/week", n: 1, f: x => num(x.p.rate, 1) }, { k: "c", l: "Cover", f: x => coverCell(x.p) }, { k: "need", l: "Suggested", n: 1, f: x => `<b>${num(x.need)}</b>` }], xs, { all: 1, nopager: 1, sort: null })}</div>`).join("") || `<div class="card empty">Nothing to reorder right now.</div>`}`; }
  if (u.tab === "newp") { const np = NEWP.all();
    body = `<div class="card"><h3>Products created here<span class="r"><button class="btn sm" data-act="newProd">+ New product</button><button class="btn sm pri" data-act="newpCsv" ${np.length ? "" : "disabled"}>Cin7 product import file</button></span></h3>${table("newp", [
      { k: "sku", l: "SKU", f: n => `<span class="mono">${esc(n.sku)}</span>` }, { k: "name", l: "Name", f: n => plink(n.sku) + (n.from ? `<div class="small muted">new vintage of ${esc(pname(n.from))}</div>` : "") }, { k: "brand", l: "Domain" }, { k: "vint", l: "Vintage" },
      { k: "cost", l: "Cost", n: 1, f: n => num(n.cost, 2) }, { k: "ws", l: "Wholesale", n: 1, f: n => money(n.ws, 2) }, { k: "created", l: "Created", f: n => fmtD(n.created) }], np, { sort: "created", dir: -1, empty: "No new product yet. New vintages created from a product file or a supplier invoice land here." })}
      <p class="small muted">Import the file in Cin7 Core (Inventory → Products → Import) so the new SKUs exist there before the PO is keyed in.</p></div>`; }
  return ph("Purchase orders", "Prepare POs for the domains: from a <b>supplier invoice or proforma</b> (PDF, photo, Excel or pasted text), from the depletion suggestions, or by hand. New vintages are created on the fly. Purchasing is read-only in Cin7 for this profile, so each PO comes with a Cin7 import file.",
    `<button class="btn" data-act="poNew">+ Blank PO</button><button class="btn" data-act="poVint" data-id="">+ New vintage</button><a class="btn gold" href="#/poimport">⇪ From supplier invoice</a>`, "Buy & ship") +
    tabs("purch", [["pos", "Purchase orders", all.length], ["suggest", "Reorder suggestions", sug.length], ["newp", "New products", NEWP.all().length]]) + body;
};

V.po = id => {
  const po = PO.get(id); if (!po) return ph("PO not found", "", `<a class="btn" href="#/purchasing">All POs</a>`);
  const ed = po.status === "Draft" || po.status === "Sent", i = PO_FLOW.indexOf(po.status), ships = SHIP.all().filter(s => !["Arrived", "Delivered"].includes(s.status));
  const cur = po.currency || "EUR";
  if (ed && !po.lines.length && IMP.po !== id) impReset(id, po.supplier, cur); /* an empty draft offers the drop zone straight away */
  const reading = ed && IMP.po === id;
  return `<div class="crumb"><a href="#/purchasing">Purchase orders</a> › ${po.id}</div>
    <div class="hero"><div class="pic">PO</div><div><h1>${po.id} · ${esc(po.supplier)}</h1><div class="meta">${poBadge(po.status)}<span class="tag">${fmtD(po.date)}</span><span class="tag">${plural(po.lines.length, "wine")} · ${num(sum(po.lines, l => l.qty))} btl</span><span class="tag">${cur} ${num(poValue(po), 2)}</span>${po.invNo ? `<span class="tag">supplier invoice ${esc(po.invNo)}</span>` : ""}${po.source !== "Manual" ? `<span class="tag">${esc(po.source)}</span>` : ""}</div></div>
      <div class="act"><button class="btn" data-act="poPrint" data-id="${id}">⎙ Print PO</button><button class="btn" data-act="poMail" data-id="${id}">Email supplier</button><button class="btn" data-act="poCsv" data-id="${id}">Cin7 import file</button>
        ${po.status !== "Received" && po.lines.length && ACT.poPreorder ? `<button class="btn gold" data-act="poPreorder" data-id="${id}">Create pre-order</button>` : ""}
        ${po.status === "Confirmed" || po.status === "Shipped" ? `<button class="btn" data-act="poReceive" data-id="${id}">Mark received</button>` : ""}
        ${po.status === "Draft" || po.status === "Sent" ? `<button class="btn pri" data-act="poNext" data-id="${id}">Mark ${PO_FLOW[i + 1].toLowerCase()} →</button>` : ""}</div></div>` +
    stages(PO_FLOW.map(s => [s, ""]), i) +
    (po.status === "Confirmed" ? `<div class="card"><h3>Ship it</h3><div class="tbar" style="margin:0"><select class="inp" id="poShip"><option value="">Choose a shipment…</option>${ships.map(s => `<option value="${s.id}">${esc(s.ref)} · ${esc(s.status)}${s.etd ? " · ETD " + fmtD(s.etd) : ""}</option>`).join("")}<option value="__new">+ New shipment</option></select><button class="btn pri" data-act="poToShip" data-id="${id}">Load in shipment</button></div></div>` : "") +
    (reading ? impBody() : "") +
    `<div class="grid g21"><div class="card"><h3>Lines${ed ? `<span class="r">${reading ? "" : `<button class="btn sm" data-act="poImport" data-id="${id}">⇪ Import a supplier invoice</button>`}<button class="btn sm gold" data-act="poVint" data-id="${id}">+ New vintage</button><button class="btn sm" data-act="poNewProd" data-id="${id}">+ New product</button></span>` : ""}</h3>
      <div class="twrap"><table class="t"><thead><tr><th>Wine</th><th class="n">Avail.</th><th class="n">/week</th><th class="n">Bottles</th><th class="n">Cases</th><th class="n">Unit cost (${cur})</th><th class="n">Total</th>${ed ? "<th></th>" : ""}</tr></thead><tbody>
      ${po.lines.map((l, j) => { const p = PM[l.sku]; return `<tr><td>${p ? plink(l.sku) : esc(l.desc || l.sku)}<div class="small muted">${esc(l.sku)}${p?.isNew ? " · " + badge("new product", "au") : ""}${l.desc && p && norm(l.desc) !== norm(p.name) ? ` · invoice: “${esc(l.desc.slice(0, 60))}”` : ""}</div></td>
        <td class="n">${num(p?.avail)}</td><td class="n">${p?.rate ? num(p.rate, 1) : ""}</td>
        <td class="n">${ed ? `<input class="q" type="number" value="${l.qty}" data-in="poLine" data-id="${id}" data-i="${j}" data-f="qty">` : num(l.qty)}</td><td class="n">${num(l.qty / caseSizeOf(p), 1)}</td>
        <td class="n">${ed ? `<input class="q w" type="number" step="0.01" value="${l.cost}" data-in="poLine" data-id="${id}" data-i="${j}" data-f="cost">` : num(l.cost, 2)}</td><td class="n">${num(l.qty * l.cost, 2)}</td>
        ${ed ? `<td><button class="btn sm danger" data-act="poDelLine" data-id="${id}" data-i="${j}">✕</button></td>` : ""}</tr>`; }).join("") || `<tr><td colspan="8" class="empty">No line yet.</td></tr>`}</tbody>
      <tfoot><tr><td colspan="3">Total</td><td class="n">${num(sum(po.lines, l => l.qty))}</td><td class="n">${num(sum(po.lines, l => l.qty / caseSizeOf(PM[l.sku])), 1)}</td><td></td><td class="n">${cur} ${num(poValue(po), 2)}</td>${ed ? "<td></td>" : ""}</tr></tfoot></table></div>
      ${ed ? `<div class="tbar" style="margin:12px 0 0"><input class="inp" data-pick="wine" autocomplete="off" id="poAdd" placeholder="Add a wine by name or SKU…" style="flex:1"><button class="btn" data-act="poAddLine" data-id="${id}">Add</button></div>` : ""}</div>
    <div><div class="card"><h3>Terms</h3><div class="form" style="grid-template-columns:1fr 1fr"><label class="full">Supplier<input data-pick="sup" autocomplete="off" value="${esc(po.supplier)}" data-in="poField" data-id="${id}" data-f="supplier"></label>
      <label>Currency<select data-in="poField" data-id="${id}" data-f="currency">${["EUR", "SGD", "USD", "GBP", "CHF"].map(c => `<option ${cur === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Incoterm<select data-in="poField" data-id="${id}" data-f="incoterm">${["EXW", "FCA", "FOB", "CIF", "DAP", "DDP"].map(c => `<option ${po.incoterm === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Supplier invoice no.<input value="${esc(po.invNo || "")}" data-in="poField" data-id="${id}" data-f="invNo"></label><label>Ready date<input type="date" value="${esc(po.ready || "")}" data-in="poField" data-id="${id}" data-f="ready"></label>
      <label class="full">Notes<textarea rows="3" data-in="poField" data-id="${id}" data-f="notes">${esc(po.notes || "")}</textarea></label></div></div>
      ${po.shipment ? `<div class="card"><h3>Shipment</h3><a href="#/shipment/${po.shipment}">${esc(SHIP.get(po.shipment)?.ref || "")}</a> · ${esc(SHIP.get(po.shipment)?.status || "")}</div>` : ""}
      ${ed ? `<button class="btn danger sm" data-act="poDel" data-id="${id}">Delete PO</button>` : ""}</div></div>`;
};
const poDocData = po => ({ title: "Purchase Order", no: po.id, date: po.date, toLabel: "Supplier", to: { name: po.supplier, addr: "" }, shipLabel: "Deliver to", shipTo: { name: CO.name, addr: CO.addr },
  meta: [["Incoterm", po.incoterm], ["Supplier invoice", po.invNo], ["Ready date", fmtD(po.ready)]], lines: po.lines.map(l => ({ sku: l.sku, name: pname(l.sku), qty: l.qty, price: l.cost })), currency: po.currency || "EUR", gst: 0, terms: "As agreed", conditions: po.notes });

/* ---------- PO FROM A SUPPLIER INVOICE ---------- */
const IMP = { po: "", supplier: "", invNo: "", date: "", currency: "EUR", text: "", file: "", lines: [], busy: false, note: "" };
const impReset = (po, supplier = "", currency = "EUR") => Object.assign(IMP, { po, supplier, invNo: "", date: "", currency, text: "", file: "", lines: [], note: "", src: null });
V.poimport = () => {
  if (IMP.po) impReset("");
  return `<div class="crumb"><a href="#/purchasing">Purchase orders</a> › From a supplier invoice</div>` + ph("PO from a supplier invoice", "Drop the domain's invoice or proforma. Each line is matched to a Galiena SKU; a <b>new vintage</b> of a wine you already sell is recognised and created in one click; a brand-new wine opens a pre-filled product form.", "", "Buy & ship") + impBody();
};
/* the reader itself, used by the page above and by a draft PO */
function impBody() {
  const L = IMP.lines, hasKey = !!settings.aiKey;
  const stat = l => l.sku && PM[l.sku] ? "ok" : l.vintOf ? "vint" : "new";
  return `<div class="grid g2"><div class="card"><h3>1 · The invoice<span class="r">${hasKey ? badge("Claude reads PDFs & photos", "g") : badge("offline: text, CSV, Excel, PDF text", "")}</span></h3>
      <label class="drop" id="dropZone"><input type="file" id="impFile" accept=".pdf,.png,.jpg,.jpeg,.csv,.txt,.xlsx,.xls" style="display:none" data-in="impFile">
        <div style="font-size:26px">⇪</div><b>Drop the invoice here or click to choose</b><div class="small">${IMP.file ? "Loaded: " + esc(IMP.file) : "PDF, photo, Excel, CSV"}</div></label>
      <div class="small muted" style="margin:10px 0 6px">…or paste the lines (copy from the PDF or the email):</div>
      <textarea class="big" id="impText" style="min-height:130px" placeholder="Saint-Aubin 1er Cru En Remilly 2024   60   32,50   1 950,00">${esc(IMP.text)}</textarea>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri" data-act="impRead" ${IMP.busy ? "disabled" : ""}>${IMP.busy ? "Reading…" : "Read invoice"}</button><button class="btn" data-act="impExample">Example (new vintage)</button><button class="btn ghost" data-act="impClear">Clear</button></div>
      ${IMP.note ? `<div class="notice info" style="margin:12px 0 0">${IMP.note}</div>` : ""}</div>
    <div class="card"><h3>2 · Supplier</h3><div class="form"><label class="full">Domain / supplier<input id="impSup" data-pick="sup" autocomplete="off" value="${esc(IMP.supplier)}" data-in="impField" data-f="supplier" ${IMP.po ? "disabled" : ""}></label>
      <label>Supplier invoice no.<input id="impInv" value="${esc(IMP.invNo)}" data-in="impField" data-f="invNo"></label><label>Invoice date<input type="date" id="impDate" value="${esc(IMP.date)}" data-in="impField" data-f="date"></label>
      <label>Currency<select data-in="impField" data-f="currency">${["EUR", "SGD", "USD", "GBP", "CHF"].map(c => `<option ${IMP.currency === c ? "selected" : ""}>${c}</option>`).join("")}</select></label></div>
      ${L.length ? `<div class="grid g3" style="margin-top:14px">${kpi("Matched", L.filter(l => stat(l) === "ok").length, "existing SKUs")}${kpi("New vintages", L.filter(l => stat(l) === "vint").length, "1 click each")}${kpi("New wines", L.filter(l => stat(l) === "new").length, "form to fill")}</div>` : ""}</div></div>
  ${L.length ? `<div class="card"><h3>3 · Check the lines<span class="r">${L.some(l => stat(l) === "vint") ? `<button class="btn sm gold" data-act="impAllVint">Create all new vintages</button>` : ""}</span></h3><div class="twrap"><table class="t"><thead><tr><th>On the invoice</th><th>Galiena product</th><th class="n">Bottles</th><th class="n">Unit cost</th><th class="n">Total</th><th></th></tr></thead><tbody>
    ${L.map((l, i) => { const s = stat(l); return `<tr><td class="small" style="max-width:280px"><span class="conf ${s === "ok" ? (l.conf >= .6 ? "hi" : "mid") : s === "vint" ? "mid" : "lo"}"></span>${esc(l.desc)}</td>
      <td>${s === "ok" ? `<select class="inp" style="max-width:420px" data-in="impSku" data-i="${i}">${[...new Set([l.sku, ...(l.alts || [])])].filter(s => PM[s]).map(s => `<option value="${esc(s)}" ${s === l.sku ? "selected" : ""}>${esc(pname(s))} · ${esc(s)}</option>`).join("")}<option value="">— none of these —</option></select>`
        : s === "vint" ? `<div>${badge("new vintage " + l.vint, "au")} of ${plink(l.vintOf)}</div><div style="margin-top:6px;display:flex;gap:6px"><button class="btn sm gold" data-act="impVint" data-i="${i}">Create ${esc(l.vint)}</button><button class="btn sm" data-act="impNew" data-i="${i}">Edit first…</button></div>`
        : `<div>${badge("not in Galiena", "r")}</div><div style="margin-top:6px;display:flex;gap:6px"><button class="btn sm pri" data-act="impNew" data-i="${i}">Create product…</button><input class="inp" style="width:220px" data-pick="wine" autocomplete="off" placeholder="or pick an existing wine" data-in="impPick" data-i="${i}"></div>`}</td>
      <td class="n"><input class="q" type="number" value="${l.qty}" data-in="impLine" data-i="${i}" data-f="qty"></td><td class="n"><input class="q w" type="number" step="0.01" value="${l.cost}" data-in="impLine" data-i="${i}" data-f="cost"></td>
      <td class="n">${num(l.qty * l.cost, 2)}</td><td><button class="btn sm danger" data-act="impDel" data-i="${i}">✕</button></td></tr>`; }).join("")}</tbody>
    <tfoot><tr><td colspan="2">Total</td><td class="n">${num(sum(L, l => l.qty))}</td><td></td><td class="n">${IMP.currency} ${num(sum(L, l => l.qty * l.cost), 2)}</td><td></td></tr></tfoot></table></div>
    <div class="tbar" style="margin:14px 0 0"><span class="small muted">${L.filter(l => stat(l) !== "ok").length ? L.filter(l => stat(l) !== "ok").length + " line(s) still need a product — they will be skipped." : "All lines are matched."}</span><span class="sp"></span><button class="btn pri" data-act="impCreate">${IMP.po ? "Add these lines to " + IMP.po : "Create PO →"}</button></div></div>` : ""}`;
}
const parseNum = s => { s = String(s).replace(/[\s  ']/g, ""); if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", "."); else if (/^\d+(,\d{1,2})$/.test(s)) s = s.replace(",", "."); else s = s.replace(/,(?=\d{3}\b)/g, ""); return parseFloat(s); };
function parseInvoiceText(text) {
  const out = [];
  for (let raw of text.replace(/\r/g, "").split("\n")) {
    raw = raw.replace(/\t/g, "  ").trim(); if (!raw || !/[a-zA-Z]{3}/.test(raw)) continue;
    if (/^(total|sous-total|subtotal|tva|vat|gst|iban|bic|transport|freight|page|facture|invoice|date|qty|quantit|désignation|designation|description)\b/i.test(raw)) continue;
    const toks = raw.match(/\d{1,3}(?:,\d{3})+\.\d+|\d{1,3}(?:[ .  ]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?/g) || [];
    const nums = toks.map(t => ({ t, v: parseNum(t) })).filter(x => !isNaN(x.v));
    const yr = (raw.match(/\b(19[5-9]\d|20[0-4]\d)\b/) || [])[1] || "";
    const cands = nums.filter(x => x.t !== yr && (!/^(75|150|37[.,]5|300|50|70)$/.test(x.t) || nums.length > 4));
    if (cands.length < 2) continue;
    let qty = 0, cost = 0;
    for (let a = 0; a < cands.length && !qty; a++) for (let b = a + 1; b < cands.length && !qty; b++) for (let c = b + 1; c < cands.length; c++) {
      if (Math.abs(cands[a].v * cands[b].v - cands[c].v) <= Math.max(0.05, cands[c].v * 0.005) && Number.isInteger(cands[a].v)) { qty = cands[a].v; cost = cands[b].v; break; } }
    if (!qty) { const ints = cands.filter(x => Number.isInteger(x.v) && x.v > 0 && x.v < 5000); qty = ints.length ? ints[0].v : 0; cost = cands[cands.length - 1].v; if (cands.length >= 3 && /[.,]\d{2}$/.test(cands[cands.length - 2].t)) cost = cands[cands.length - 2].v; }
    if (!qty) continue;
    const isCase = /\b(cs|case|cases|carton|cartons|caisse|caisses|ctn)\b/i.test(raw) && qty < 60;
    let desc = raw; toks.slice().sort((a, b) => b.length - a.length).forEach(t => { if (t !== yr) desc = desc.replace(new RegExp("(^|\\s)" + t.replace(/[.]/g, "\\.") + "(?=\\s|$|€)"), "$1"); }); desc = desc.replace(/\b(cs|case|cases|carton|cartons|caisses?|ctn|btl|bt|bouteilles?|bottles?|x|€|eur|EUR|cl|CL)\b/g, " ").replace(/[|;€$]+/g, " ").replace(/\s+/g, " ").trim();
    out.push({ desc, vint: yr, qty, cost, isCase });
  }
  return out;
}
function matchInvoiceLines(lines, supplier) {
  const pool = supplier ? products.filter(p => norm(p.brand) === norm(supplier)) : products;
  return lines.map(l => {
    const pl = pool.length ? pool : products;
    const desc = l.desc + (l.vint ? " " + l.vint : "");
    const best = matchProducts(desc, null, pl); const top = best[0];
    const sameVint = top && (!l.vint || String(top[0].vint).slice(-2) === l.vint.slice(-2));
    const p0 = top ? top[0] : null;
    const qty = l.isCase && p0 ? l.qty * caseSizeOf(p0) : l.qty;
    if (top && sameVint && top[1] > .45) return { ...l, qty, sku: p0.sku, alts: best.map(b => b[0].sku), conf: Math.min(1, top[1]) };
    /* same wine, other vintage → new vintage */
    const noV = matchProducts(l.desc, null, pl)[0];
    if (l.vint && noV && noV[1] > .45) { const ex = products.find(p => p.brand === noV[0].brand && norm(p.name.replace(/\b(19|20)\d{2}\b/g, "")) === norm(noV[0].name.replace(/\b(19|20)\d{2}\b/g, "")) && String(p.vint).slice(-2) === l.vint.slice(-2));
      if (ex) return { ...l, qty, sku: ex.sku, alts: [ex.sku], conf: .9 };
      return { ...l, qty, sku: "", vintOf: noV[0].sku, alts: [], conf: .5 }; }
    return { ...l, qty, sku: "", alts: best.map(b => b[0].sku), conf: 0 };
  });
}
async function readInvoiceFile(f) {
  const ext = f.name.split(".").pop().toLowerCase();
  if (["csv", "txt"].includes(ext)) { const t = await f.text();
    if (ext === "txt" || /\t/.test(t)) return { text: t };
    return { text: /;/.test(t) ? t.replace(/;/g, "  ") : t.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, "  ").replace(/"/g, "") }; }
  if (["xlsx", "xls"].includes(ext)) { const XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs"); const wb = XLSX.read(await f.arrayBuffer());
    return { text: wb.SheetNames.flatMap(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false }).map(r => r.join("\t"))).join("\n") }; }
  const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(f); });
  if (settings.aiKey) return { b64, media: ext === "pdf" ? "application/pdf" : f.type || "image/jpeg" };
  if (ext === "pdf") { const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs"); pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise; let text = "";
    for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i); const tc = await pg.getTextContent(); const rows = {}; tc.items.forEach(it => { const y = Math.round(it.transform[5] / 3); (rows[y] ||= []).push([it.transform[4], it.str]); });
      text += Object.keys(rows).sort((a, b) => b - a).map(y => rows[y].sort((a, b) => a[0] - b[0]).map(x => x[1]).join("  ")).join("\n") + "\n"; }
    return { text }; }
  throw new Error("photos need Claude — add an API key in Settings, or paste the lines");
}
async function claudeInvoice(src) {
  const schema = { type: "object", additionalProperties: false, required: ["supplier", "invoice_no", "date", "currency", "lines"], properties: { supplier: { type: "string" }, invoice_no: { type: "string" }, date: { type: "string" }, currency: { type: "string" },
    lines: { type: "array", items: { type: "object", additionalProperties: false, required: ["description", "vintage", "bottles", "unit_price"], properties: { description: { type: "string" }, vintage: { type: "string" }, bottles: { type: "number" }, unit_price: { type: "number" } } } } } };
  const sys = "You read wine supplier invoices and proformas for Galiena, a Singapore importer. Return every wine line: description as printed (domain, appellation, cuvée), vintage (4 digits or empty for NV), quantity converted to BOTTLES (cases × bottles per case; magnums count as bottles), and unit price per bottle in the invoice currency. Skip transport, packaging, taxes and totals. Date as YYYY-MM-DD.";
  const content = src.b64 ? [{ type: src.media === "application/pdf" ? "document" : "image", source: { type: "base64", media_type: src.media, data: src.b64 } }, { type: "text", text: "Extract the invoice." }] : `Invoice text:\n\n${src.text}`;
  const j = await claude(sys, content, schema);
  return { supplier: j.supplier, invNo: j.invoice_no, date: /^\d{4}-\d{2}-\d{2}$/.test(j.date) ? j.date : "", currency: j.currency || "EUR", lines: j.lines.map(l => ({ desc: l.description, vint: /^\d{4}$/.test(l.vintage) ? l.vintage : "", qty: l.bottles, cost: l.unit_price })) };
}
const domainFor = s => { const n = norm(s); if (!n) return ""; const ds = supplierNames(); return ds.find(d => norm(d) === n) || ds.find(d => n.includes(norm(d).replace(/^(domaine|chateau|maison|champagne) /, ""))) || ds.find(d => norm(d).includes(n)) || s; };

/* ---------- SHIPMENTS ---------- */
const SHIP_FLOW = ["Planning", "Booked", "On water", "Arrived", "Cleared", "Delivered"];
const CAP = { "20' reefer": 10, "40' reefer": 20, "20' dry": 10, "40' dry": 20, "LCL / groupage": 4, "Air freight": 2 };
const CARRIERS = {
  "Maersk": { pre: ["MSKU", "MRKU", "MAEU", "MSAU", "MRSU", "MCAU", "SEAU", "MCRU"], url: n => `https://www.maersk.com/tracking/${n}` },
  "MSC": { pre: ["MSCU", "MEDU", "MSDU", "MSMU", "MSNU", "FSCU"], url: n => `https://www.msc.com/en/track-a-shipment?agencyPath=msc&trackingNumber=${n}` },
  "CMA CGM": { pre: ["CMAU", "CGMU", "APHU", "APLU", "ANNU", "ECMU"], url: n => `https://www.cma-cgm.com/ebusiness/tracking/search?SearchBy=Container&Reference=${n}` },
  "Hapag-Lloyd": { pre: ["HLXU", "HLBU", "HAMU", "UACU", "HLCU"], url: n => `https://www.hapag-lloyd.com/en/online-business/track/track-by-container-solution.html?container=${n}` },
  "ONE": { pre: ["ONEU", "NYKU", "MOLU", "KKFU", "KKLU"], url: n => `https://ecomm.one-line.com/one-ecom/manage-shipment/cargo-tracking?trakNoParam=${n}` },
  "Evergreen": { pre: ["EGHU", "EMCU", "EGSU", "EISU", "EITU"], url: n => `https://ct.shipmentlink.com/servlet/TDB1_CargoTracking.do?CNTR=${n}` },
  "COSCO / OOCL": { pre: ["CCLU", "CSNU", "CBHU", "OOLU", "OOCU"], url: n => `https://elines.coscoshipping.com/ebusiness/cargoTracking?trackingType=CONTAINER&number=${n}` },
  "Yang Ming": { pre: ["YMLU", "YMMU"], url: n => `https://www.yangming.com/e-service/track_trace/track_trace_cargo_tracking.aspx?str=${n}` },
  "ZIM": { pre: ["ZIMU", "ZCSU"], url: n => `https://www.zim.com/tools/track-a-shipment?consnumber=${n}` },
  "HMM": { pre: ["HDMU", "HMMU"], url: n => `https://www.hmm21.com/e-service/general/trackNTrace/TrackNTrace.do?numbers=${n}` },
};
const detectCarrier = n => { const p = String(n || "").toUpperCase().slice(0, 4); return Object.keys(CARRIERS).find(k => CARRIERS[k].pre.includes(p)) || ""; };
function isoCheck(n) { n = String(n || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); if (!/^[A-Z]{4}\d{7}$/.test(n)) return null;
  const val = c => { if (/\d/.test(c)) return +c; let v = c.charCodeAt(0) - 55; return v + Math.floor((v - 1) / 10); };
  let s = 0; for (let i = 0; i < 10; i++) s += val(n[i]) * Math.pow(2, i); return (s % 11) % 10 === +n[10]; }
function packing(s) { const lines = []; (s.pos || []).forEach(id => { const po = PO.get(id); if (!po) return; po.lines.forEach(l => { const p = PM[l.sku]; const cs = caseSizeOf(p); const cases = Math.ceil(l.qty / cs);
  lines.push({ po: po.id, supplier: po.supplier, sku: l.sku, qty: l.qty, cs, cases, kg: l.qty * (Number(p?.size) >= 150 ? 3.2 : 1.35) + cases * 0.8 }); }); });
  const cases = sum(lines, l => l.cases); return { lines, cases, bottles: sum(lines, l => l.qty), kg: sum(lines, l => l.kg), pallets: Math.ceil(cases / 60) }; }
function newShip() { return SHIP.upsert({ id: uid("SH"), ref: "GAL-" + ASOF.slice(0, 4) + "-" + String(seq("ship")).padStart(2, "0"), type: "20' reefer", carrier: "", container: "", bl: "", booking: "", vessel: "", voyage: "", pol: "Le Havre, FR", pod: "Singapore", forwarder: "", etd: "", eta: "", status: "Planning", pos: [], events: [] }); }
const shipLanded = s => ["Arrived", "Cleared", "Delivered"].includes(s.status);
const shipDefs = rows => { const uniq = g => [...new Set(rows.map(g).filter(Boolean))].sort();
  return [{ k: "q", l: "Search", type: "text", ph: "Ref, vessel, container, supplier…", get: s => [s.ref, s.vessel, s.container, s.bl, ...(s.pos || []).map(id => PO.get(id)?.supplier)].join(" ") },
    { k: "status", l: "Status", type: "sel", opts: [...SHIP_FLOW, ["open", "Not arrived yet"]], get: s => s.status, match: (s, v) => v === "open" ? !shipLanded(s) : s.status === v },
    { k: "supplier", l: "Supplier", type: "pick", pick: "sup", get: s => (s.pos || []).map(id => PO.get(id)?.supplier || "").join(" "), match: (s, v) => (s.pos || []).some(id => hasWords(PO.get(id)?.supplier || "", v)) },
    { k: "carrier", l: "Carrier", type: "sel", opts: uniq(s => s.carrier), get: s => s.carrier }, { k: "etd", l: "ETD", type: "date", get: s => s.etd }, { k: "eta", l: "ETA", type: "date", get: s => s.eta }]; };
const SHIP_COLS = [
  { k: "ref", l: "Shipment", f: s => `<b>${esc(s.ref)}</b>` }, { k: "status", l: "Status", f: s => badge(s.status, s.status === "On water" ? "b" : shipLanded(s) ? "g" : "") },
  { k: "carrier", l: "Carrier", f: s => `${esc(s.carrier || "—")}${s.vessel ? `<div class="small muted">${esc(s.vessel)}</div>` : ""}` }, { k: "container", l: "Container", f: s => `<span class="mono">${esc(s.container || "")}</span>` },
  { k: "etd", l: "ETD", f: s => fmtD(s.etd) }, { k: "eta", l: "ETA", f: s => `${fmtD(s.eta)}${s.eta && !shipLanded(s) ? `<div class="small muted">${dayDiff(ASOF, s.eta) >= 0 ? dayDiff(ASOF, s.eta) + " days to go" : "ETA passed"}</div>` : ""}` },
  { k: "npo", l: "POs", n: 1, s: s => (s.pos || []).length, f: s => (s.pos || []).length }, { k: "cases", l: "Cases", n: 1, s: s => packing(s).cases, f: s => num(packing(s).cases) }, { k: "btl", l: "Bottles", n: 1, s: s => packing(s).bottles, f: s => num(packing(s).bottles) },
  { k: "type", l: "Type", off: true }, { k: "pol", l: "Port of loading", off: true }, { k: "forwarder", l: "Forwarder", off: true }, { k: "bl", l: "Bill of lading", off: true }];
const SHIP_VIEWS = [{ n: "All shipments", flt: {} }, { n: "Not arrived", flt: { status: "open" } }, { n: "Booked", flt: { status: "Booked" } }, { n: "On water", flt: { status: "On water" } }, { n: "Arrived", flt: { status: "Arrived" } }];
V.shipments = () => {
  const all = SHIP.all(), defs = shipDefs(all), list = listFilter("ship", defs, all);
  return ph("Shipments", "Group confirmed POs into a container, build the packing list for the forwarder and <b>track the vessel</b>: give the carrier's container or BL number and Compass opens the right tracking page, checks the number and follows the voyage.",
    `<button class="btn pri" data-act="shipNew">+ New shipment</button>`, "Buy & ship") +
    listBar("ship", defs, SHIP_VIEWS) + `<div class="small muted" style="margin:0 0 8px">${plural(list.length, "shipment")} · ${num(sum(list, s => packing(s).bottles))} bottles</div>` +
    `<div class="card">${table("ship", listCols("ship", SHIP_COLS), list, { sort: "eta", dir: -1, href: s => "#/shipment/" + s.id, empty: all.length ? "No shipment matches these filters." : "No shipment yet. Confirm a PO, then load it into a shipment." })}</div>`;
};
function voyage(s) {
  if (!s.etd || !s.eta) return `<div class="small muted">Set ETD and ETA to follow the voyage.</div>`;
  const tot = Math.max(1, dayDiff(s.etd, s.eta)), done = Math.max(0, Math.min(tot, dayDiff(s.etd, ASOF))); const pc = ["Arrived", "Cleared", "Delivered"].includes(s.status) ? 100 : Math.round(done / tot * 100);
  return `<div class="voy"><div class="ln"></div><div class="pg" style="width:${pc}%"></div><div class="shp" style="left:${pc}%">⛴</div><div class="pt" style="left:0">${esc((s.pol || "").split(",")[0])} · ${fmtDs(s.etd)}</div><div class="pt" style="right:0">${esc((s.pod || "").split(",")[0])} · ${fmtDs(s.eta)}</div></div>
    <div class="small muted" style="margin-top:6px">${pc >= 100 ? "Arrived" : dayDiff(ASOF, s.eta) >= 0 ? dayDiff(ASOF, s.eta) + " days to go" : "ETA passed — check the carrier"}</div>`;
}
V.shipment = id => {
  const s = SHIP.get(id); if (!s) return ph("Shipment not found", "", `<a class="btn" href="#/shipments">All shipments</a>`);
  const pk = packing(s), cap = CAP[s.type] || 10, i = SHIP_FLOW.indexOf(s.status), car = s.carrier || detectCarrier(s.container) || detectCarrier(s.bl);
  const chk = isoCheck(s.container), num0 = (s.container || s.bl || s.booking || "").toUpperCase().replace(/\s/g, "");
  const conf = PO.all().filter(p => p.status === "Confirmed" && !p.shipment);
  const f = (k, l, ph = "", type = "text") => `<label>${l}<input type="${type}" value="${esc(s[k] || "")}" placeholder="${esc(ph)}" data-in="shipField" data-id="${id}" data-f="${k}"></label>`;
  const MIL = ["Booking confirmed", "Picked up at the domain", "Gate in at port", "Loaded on vessel", "Departed", "Transhipment", "Arrived at Singapore", "Discharged", "Customs cleared", "Delivered to warehouse"];
  const bySup = groupBy(pk.lines, l => l.supplier);
  return `<div class="crumb"><a href="#/shipments">Shipments</a> › ${esc(s.ref)}</div>
    <div class="hero"><div class="pic">⛴</div><div><h1>${esc(s.ref)}</h1><div class="meta">${badge(s.status, s.status === "On water" ? "b" : "")}<span class="tag">${esc(s.type)}</span>${car ? `<span class="tag">${esc(car)}</span>` : ""}${s.vessel ? `<span class="tag">${esc(s.vessel)}${s.voyage ? " / " + esc(s.voyage) : ""}</span>` : ""}<span class="tag">${num(pk.cases)} cases · ${num(pk.bottles)} btl · ≈${num(pk.kg)} kg</span></div></div>
      <div class="act"><button class="btn" data-act="shipPrint" data-id="${id}">⎙ Packing list</button><button class="btn" data-act="shipMail" data-id="${id}">Email forwarder</button>${i < SHIP_FLOW.length - 1 ? `<button class="btn pri" data-act="shipNext" data-id="${id}">Mark ${SHIP_FLOW[i + 1].toLowerCase()} →</button>` : ""}</div></div>` +
    stages(SHIP_FLOW.map(x => [x, ""]), i) +
    `<div class="grid g21"><div>
      <div class="card"><h3>Tracking</h3>
        <div class="form g3f">${f("container", "Container number", "e.g. MSKU1234565")}${f("bl", "Bill of lading", "e.g. MAEU123456789")}${f("booking", "Booking number")}
          <label>Carrier<select data-in="shipField" data-id="${id}" data-f="carrier"><option value="">${car && !s.carrier ? "Detected: " + esc(car) : "—"}</option>${Object.keys(CARRIERS).concat(["Other"]).map(c => `<option ${s.carrier === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>${f("vessel", "Vessel", "e.g. CMA CGM JULES VERNE")}${f("voyage", "Voyage")}</div>
        ${s.container ? `<div class="small" style="margin-top:8px">${chk === true ? `<span class="okc">✓ Valid ISO 6346 container number</span>` : chk === false ? `<span class="red">✗ Check digit does not match — typo in the container number?</span>` : `<span class="muted">Container numbers are 4 letters + 7 digits.</span>`}</div>` : ""}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">${num0 && car && CARRIERS[car] ? `<a class="btn pri" target="_blank" rel="noopener" href="${esc(CARRIERS[car].url(num0))}">Track on ${esc(car)} ↗</a>` : ""}
          ${num0 ? `<a class="btn" target="_blank" rel="noopener" href="https://www.searates.com/container/tracking/?number=${encodeURIComponent(num0)}">SeaRates ↗</a><a class="btn" target="_blank" rel="noopener" href="https://www.track-trace.com/container">Track-trace ↗</a>` : `<span class="small muted">Enter the container or BL number to get tracking links.</span>`}
          ${s.vessel ? `<a class="btn" target="_blank" rel="noopener" href="https://www.vesselfinder.com/vessels?name=${encodeURIComponent(s.vessel)}">Vessel position ↗</a>` : ""}</div>
        <p class="small muted" style="margin-bottom:0">Live position inside this page would need a paid tracking API (e.g. SeaRates, Vizion) and a small server; the links open the carrier's own live tracking.</p></div>
      <div class="card"><h3>Voyage</h3>${voyage(s)}<div class="form g3f" style="margin-top:14px">${f("pol", "Port of loading")}${f("etd", "ETD", "", "date")}${f("pod", "Port of discharge")}${f("eta", "ETA", "", "date")}${f("forwarder", "Forwarder")}
        <label>Type<select data-in="shipField" data-id="${id}" data-f="type">${Object.keys(CAP).map(t => `<option ${s.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></label></div></div>
      <div class="card"><h3>Packing list<span class="r">${num(pk.pallets)} / ${cap} pallets</span></h3><div class="bar ${pk.pallets > cap ? "r" : "au"}" style="margin-bottom:14px"><i style="width:${Math.min(100, pk.pallets / cap * 100)}%"></i></div>
        ${Object.entries(bySup).map(([sup, ls]) => `<div class="b" style="margin:10px 0 6px">${esc(sup)} <span class="small muted">${[...new Set(ls.map(l => l.po))].map(p => `<a href="#/po/${p}">${p}</a>`).join(", ")}</span></div>
          <table class="t"><thead><tr><th>Wine</th><th class="n">Btl/case</th><th class="n">Cases</th><th class="n">Bottles</th><th class="n">≈ kg</th></tr></thead><tbody>${ls.map(l => `<tr><td>${plink(l.sku)}</td><td class="n">${l.cs}</td><td class="n">${l.cases}</td><td class="n">${l.qty}</td><td class="n">${num(l.kg)}</td></tr>`).join("")}</tbody></table>`).join("") || `<div class="muted">Add confirmed POs to build the packing list.</div>`}
        <div class="tbar" style="margin:14px 0 0">${conf.length ? `<select class="inp" id="shipAddPO">${conf.map(p => `<option value="${p.id}">${p.id} · ${esc(p.supplier)}</option>`).join("")}</select><button class="btn" data-act="shipAddPO" data-id="${id}">Add PO</button>` : `<span class="small muted">No confirmed PO waiting for a shipment.</span>`}</div></div></div>
    <div><div class="card"><h3>Milestones</h3><ul class="tl">${(s.events || []).slice().sort(by(e => e.date, -1)).map((e, j) => `<li class="done"><div>${esc(e.text)}${e.place ? ` <span class="muted">· ${esc(e.place)}</span>` : ""}</div><div class="when">${fmtD(e.date)}</div></li>`).join("") || `<li class="todo"><div class="muted">No milestone yet.</div></li>`}</ul>
        <div class="form" style="grid-template-columns:1fr 1fr;margin-top:6px"><label class="full">Milestone<select id="evT">${MIL.map(m => `<option>${m}</option>`).join("")}<option>Other…</option></select></label><label>Date<input type="date" id="evD" value="${ASOF}"></label><label>Place<input id="evP"></label></div>
        <button class="btn sm pri" style="margin-top:10px" data-act="shipEvent" data-id="${id}">Add milestone</button></div>
      <div class="card"><h3>Purchase orders</h3>${(s.pos || []).map(p => `<div class="list-row"><a class="grow" href="#/po/${p}">${p} · ${esc(PO.get(p)?.supplier || "")}</a><button class="btn sm danger" data-act="shipRemPO" data-id="${id}" data-po="${p}">Remove</button></div>`).join("") || `<div class="muted small">None yet.</div>`}</div>
      <button class="btn danger sm" data-act="shipDel" data-id="${id}">Delete shipment</button></div></div>`;
};
const shipText = s => { const pk = packing(s); return `Shipment ${s.ref} · ${s.type}\n${s.pol || ""} → ${s.pod || "Singapore"} · ETD ${fmtD(s.etd) || "tbc"} · ETA ${fmtD(s.eta) || "tbc"}${s.container ? "\nContainer: " + s.container : ""}${s.bl ? "\nBL: " + s.bl : ""}\n\n` +
  Object.entries(groupBy(pk.lines, l => l.supplier)).map(([sup, ls]) => `${sup}\n` + ls.map(l => `  ${String(l.cases).padStart(4)} cs × ${l.cs}  ${pname(l.sku)}`).join("\n")).join("\n\n") + `\n\nTOTAL ${pk.cases} cases · ${pk.bottles} bottles · ≈${Math.round(pk.kg)} kg · ${plural(pk.pallets, "pallet")}\n\n${settings.me}\n${CO.name}`; };
function receivePO(po) { if (po.status === "Received") return; po.status = "Received"; po.received = today(); PO.upsert(po); }

Object.assign(ACT, {
  poNew() { modal("New purchase order", `<div class="form"><label class="full">Supplier (domain)<input id="poSup" data-pick="sup" autocomplete="off" placeholder="e.g. Domaine Example"></label></div>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="poCreate">Create</button>`); },
  poCreate() { const s = resolvePick("sup", $("#poSup").value); if (!s) { toast("Pick a supplier from the list, or create it with “+ New supplier/producer”"); return; } const po = newPO(s); closeModal(); location.hash = "#/po/" + po.id; },
  poNewFor(el) { const po = newPO(el.dataset.s); location.hash = "#/po/" + po.id; },
  addToPO(el) { const made = addToPOs([{ sku: el.dataset.sku, qty: +el.dataset.q || caseSizeOf(PM[el.dataset.sku]) }]); const id = Object.values(made)[0]; toast("Added to " + id); location.hash = "#/po/" + id; },
  sugSel(el) { const s = ui("purch").sel; s[el.dataset.sku] = !s[el.dataset.sku]; rerender(); },
  sugAll() { const s = ui("purch").sel ||= {}; products.forEach(p => { if (suggestQty(p)) s[p.sku] = true; }); rerender(); }, sugNone() { ui("purch").sel = {}; rerender(); },
  sugToPO() { const s = ui("purch").sel || {}; const items = products.filter(p => s[p.sku]).map(p => ({ sku: p.sku, qty: suggestQty(p) })).filter(x => x.qty); if (!items.length) { toast("Select wines first"); return; }
    const made = addToPOs(items); ui("purch").sel = {}; ui("purch").tab = "pos"; toast(Object.keys(made).length + " draft PO(s) created or updated"); rerender(); },
  newpCsv() { saveFile("cin7-new-products.csv", csv([["ProductCode", "Name", "Category", "Brand", "Type", "UOM", "PriceTier1", "PriceTier2", "AverageCost", "AdditionalAttribute1", "AdditionalAttribute2", "AdditionalAttribute3"],
    ...NEWP.all().map(n => [n.sku, n.name, n.cat, n.brand, "Stock", "Item", n.ws, n.rt, n.cost, n.vint, n.region, n.size ? n.size + "cl" : ""])])); },
  poReceive(el) { const po = PO.get(el.dataset.id); if (!confirm(`Receive ${po.id}: add ${num(sum(po.lines, l => l.qty))} bottles to stock?`)) return; receivePO(po); rerender(); },
  poNext(el) { const po = PO.get(el.dataset.id); po.status = PO_FLOW[PO_FLOW.indexOf(po.status) + 1]; PO.upsert(po); rerender(); },
  poAddLine(el) { const po = PO.get(el.dataset.id); const sku = skuFromInput($("#poAdd").value); if (!sku) { toast("Wine not found"); return; } po.lines.push({ sku, qty: caseSizeOf(PM[sku]), cost: +(PM[sku].cost || 0).toFixed(2) }); PO.upsert(po); rerender(); },
  poDelLine(el) { const po = PO.get(el.dataset.id); po.lines.splice(+el.dataset.i, 1); PO.upsert(po); rerender(); },
  poDel(el) { if (!confirm("Delete this PO?")) return; PO.remove(el.dataset.id); location.hash = "#/purchasing"; },
  poPrint(el) { printHTML(docHTML(poDocData(PO.get(el.dataset.id)))); },
  poMail(el) { const po = PO.get(el.dataset.id); showMail(`Purchase order ${po.id} — Galiena`, supTerms(po.supplier).email, `Bonjour,\n\nPlease find our purchase order ${po.id}${po.invNo ? " (your invoice " + po.invNo + ")" : ""}:\n\n` + po.lines.map(l => `  ${String(l.qty).padStart(4)} btl  ${pname(l.sku)}  @ ${po.currency || "EUR"} ${num(l.cost, 2)}`).join("\n") +
    `\n\nTotal ${po.currency || "EUR"} ${num(poValue(po), 2)} · ${po.incoterm || "EXW"}\nDelivery to our forwarder — we will confirm the pick-up date.\n\nBest regards,\n${settings.me}\n${CO.name}`); },
  poCsv(el) { const po = PO.get(el.dataset.id); saveFile(`${po.id}-cin7.csv`, csv([["Supplier", "SupplierInvoiceNumber", "ProductCode", "ProductName", "Quantity", "Price", "Currency"], ...po.lines.map(l => [po.supplier, po.invNo || "", l.sku, pname(l.sku), l.qty, l.cost, po.currency || "EUR"])])); },
  poToShip(el) { const po = PO.get(el.dataset.id); let sid = $("#poShip").value; if (!sid) { toast("Choose a shipment"); return; } if (sid === "__new") sid = newShip().id;
    const s = SHIP.get(sid); s.pos = [...new Set([...(s.pos || []), po.id])]; SHIP.upsert(s); po.shipment = sid; po.status = "Shipped"; PO.upsert(po); location.hash = "#/shipment/" + sid; },
  poVint(el) { const id = el.dataset.id; modal("New vintage on this PO", `<div class="form"><label class="full">Wine you already sell<input id="pvW" data-pick="wine" autocomplete="off" placeholder="e.g. producer, village, vineyard"></label><label>New vintage<input id="pvV" value="${+ASOF.slice(0, 4) - 2}"></label><label>Bottles<input id="pvQ" type="number" value="12"></label></div>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn gold" data-act="poVintGo" data-id="${id}">Create & add</button>`); },
  poVintGo(el) { let po = PO.get(el.dataset.id); const base = skuFromInput($("#pvW").value); if (!base) { toast("Choose a wine"); return; } const v = $("#pvV").value.trim(); if (!/^\d{4}$/.test(v)) { toast("Vintage = 4 digits"); return; }
    const ex = products.find(p => p.brand === PM[base].brand && norm(p.name.replace(/\b(19|20)\d{2}\b/g, "")) === norm(PM[base].name.replace(/\b(19|20)\d{2}\b/g, "")) && String(p.vint).slice(-2) === v.slice(-2));
    const p = ex || addProduct(nextVintage(PM[base], v)); const from = !po;
    po ||= PO.all().find(x => x.status === "Draft" && x.supplier === p.brand) || newPO(p.brand); po.lines.push({ sku: p.sku, qty: clampField("qty", $("#pvQ").value) || 12, cost: +(PM[base].cost || 0).toFixed(2) }); PO.upsert(po); closeModal(); toast(ex ? "Vintage already exists — added" : "New product " + p.sku + " created and added"); if (from) location.hash = "#/po/" + po.id; else rerender(); },
  poNewProd(el) { const id = el.dataset.id; PROD_CB.fn = p => { const po = PO.get(id); po.lines.push({ sku: p.sku, qty: caseSizeOf(p), cost: p.cost || 0 }); PO.upsert(po); rerender(); }; prodModal({ brand: PO.get(id).supplier }); },
  /* invoice import */
  impExample() { const d = products.filter(p => p.brand && !isAlloc(p) && p.isWine && /^\d{4}$/.test(p.vint)).sort(by(p => p.rate, -1)); const dom = d[0].brand; const ws = d.filter(p => p.brand === dom).slice(0, 4);
    IMP.supplier = dom; IMP.invNo = "F-2026-1187"; IMP.date = ASOF; IMP.currency = "EUR"; IMP.file = "";
    IMP.text = `${dom.toUpperCase()} — FACTURE PRO FORMA F-2026-1187\nDésignation  Qté  P.U. HT  Total HT\n` + ws.map((p, i) => { const v = i < 2 ? +p.vint + 1 : +p.vint; const q = [60, 36, 24, 12][i]; const pu = Math.max(8, +(p.cost * (i < 2 ? 1.04 : 1)).toFixed(2));
      return `${p.name.replace(/\b(19|20)\d{2}\b/, v)}   ${q}   ${String(pu.toFixed(2)).replace(".", ",")}   ${String((q * pu).toFixed(2)).replace(".", ",")}`; }).join("\n") + `\nTransport  1  180,00  180,00\nTotal HT  ...`;
    IMP.lines = []; IMP.note = ""; rerender(); },
  impClear() { const po = IMP.po && PO.get(IMP.po); impReset(po ? po.id : "", po ? po.supplier : "", po ? po.currency : "EUR"); rerender(); },
  poImport(el) { const po = PO.get(el.dataset.id); impReset(po.id, po.supplier, po.currency || "EUR"); rerender(); setTimeout(() => $("#dropZone")?.scrollIntoView({ block: "center" }), 0); },
  async impRead() { IMP.text = $("#impText").value; IMP.supplier = $("#impSup").value; IMP.busy = true; IMP.note = ""; rerender();
    try { let r;
      if (IMP.src && settings.aiKey) { r = await claudeInvoice(IMP.src); }
      else if (settings.aiKey && IMP.text.trim()) { r = await claudeInvoice({ text: IMP.text }); }
      else { const t = IMP.text || IMP.src?.text || ""; r = { lines: parseInvoiceText(t) }; const first = t.split("\n").find(x => /[a-z]{3}/i.test(x)) || ""; if (!IMP.supplier) r.supplier = first.split(/[—\-|]/)[0].trim(); r.invNo = (t.match(/\b(?:facture|invoice|pro ?forma|n°|no\.?)\s*[:#]?\s*([A-Z]{0,3}-?\d[\w\-\/]{2,})/i) || [])[1] || ""; }
      if (r.supplier && !IMP.supplier) IMP.supplier = domainFor(r.supplier); if (r.invNo) IMP.invNo = r.invNo; if (r.date) IMP.date = r.date; if (r.currency) IMP.currency = r.currency;
      IMP.lines = matchInvoiceLines(r.lines, IMP.supplier);
      IMP.note = `${settings.aiKey ? "Read by Claude" : "Read offline"}: ${plural(IMP.lines.length, "wine line")}. ${IMP.lines.filter(l => l.vintOf).length ? "<b>" + IMP.lines.filter(l => l.vintOf).length + " new vintage(s)</b> spotted." : ""}`;
    } catch (e) { IMP.note = `<span class="red">Could not read it: ${esc(e.message || e)}</span>`; }
    IMP.busy = false; rerender(); },
  impDel(el) { IMP.lines.splice(+el.dataset.i, 1); rerender(); },
  impVint(el) { const l = IMP.lines[+el.dataset.i]; const p = addProduct(Object.assign(nextVintage(PM[l.vintOf], l.vint), { cost: l.cost || PM[l.vintOf].cost })); l.sku = p.sku; l.vintOf = ""; l.conf = 1; toast("Created " + p.sku); rerender(); },
  impAllVint() { let n = 0; IMP.lines.filter(l => l.vintOf).forEach(l => { const p = addProduct(Object.assign(nextVintage(PM[l.vintOf], l.vint), { cost: l.cost || PM[l.vintOf].cost })); l.sku = p.sku; l.vintOf = ""; l.conf = 1; n++; }); toast(n + " new vintages created"); rerender(); },
  impNew(el) { const i = +el.dataset.i, l = IMP.lines[i]; PROD_CB.fn = p => { IMP.lines[i].sku = p.sku; IMP.lines[i].vintOf = ""; IMP.lines[i].conf = 1; rerender(); };
    if (l.vintOf) prodModal(Object.assign(nextVintage(PM[l.vintOf], l.vint), { cost: l.cost })); else prodModal({ name: l.desc + (l.vint && !l.desc.includes(l.vint) ? " " + l.vint : ""), brand: IMP.supplier, vint: l.vint, cost: l.cost, ws: +(l.cost * 2.2).toFixed(0) || "" }); },
  impCreate() { const ok = IMP.lines.filter(l => l.sku && PM[l.sku]); if (!ok.length) { toast("No matched line"); return; } const sup = $("#impSup").value.trim() || IMP.supplier || PM[ok[0].sku].brand;
    const into = IMP.po && PO.get(IMP.po);
    if (into) { const empty = !into.lines.length; if (empty) into.currency = IMP.currency;
      into.lines.push(...ok.map(l => ({ sku: l.sku, qty: +l.qty, cost: +l.cost, desc: l.desc }))); into.invNo = IMP.invNo || into.invNo; into.source = "Supplier invoice" + (IMP.file ? " · " + IMP.file : "");
      PO.upsert(into); const other = !empty && IMP.currency !== into.currency; impReset("");
      toast(other ? `Lines added — the invoice is in another currency than ${into.id} (${into.currency}): check the costs` : "Lines added to " + into.id); rerender(); return; }
    const po = newPO(sup, { invNo: IMP.invNo, currency: IMP.currency, source: "Supplier invoice" + (IMP.file ? " · " + IMP.file : ""), lines: ok.map(l => ({ sku: l.sku, qty: +l.qty, cost: +l.cost, desc: l.desc })) });
    Object.assign(IMP, { supplier: "", invNo: "", date: "", text: "", file: "", lines: [], note: "", src: null }); toast(po.id + " created"); location.hash = "#/po/" + po.id; },
  /* shipments */
  shipNew() { location.hash = "#/shipment/" + newShip().id; },
  shipNext(el) { const s = SHIP.get(el.dataset.id); s.status = SHIP_FLOW[SHIP_FLOW.indexOf(s.status) + 1]; (s.events ||= []).push({ date: ASOF, text: "Status: " + s.status, place: "" }); SHIP.upsert(s);
    if (s.status === "Delivered") (s.pos || []).forEach(id => { const po = PO.get(id); if (po) receivePO(po); }); rerender(); },
  shipAddPO(el) { const s = SHIP.get(el.dataset.id); const id = $("#shipAddPO").value; s.pos = [...new Set([...(s.pos || []), id])]; SHIP.upsert(s); const po = PO.get(id); po.shipment = s.id; po.status = "Shipped"; PO.upsert(po); rerender(); },
  shipRemPO(el) { const s = SHIP.get(el.dataset.id); s.pos = s.pos.filter(p => p !== el.dataset.po); SHIP.upsert(s); const po = PO.get(el.dataset.po); if (po) { po.shipment = ""; if (po.status !== "Received") po.status = "Confirmed"; PO.upsert(po); } rerender(); },
  shipDel(el) { if (!confirm("Delete this shipment?")) return; const s = SHIP.get(el.dataset.id); (s.pos || []).forEach(id => { const po = PO.get(id); if (po) { po.shipment = ""; if (po.status !== "Received") po.status = "Confirmed"; PO.upsert(po); } }); SHIP.remove(s.id); location.hash = "#/shipments"; },
  shipEvent(el) { const s = SHIP.get(el.dataset.id); let t = $("#evT").value; if (t === "Other…") t = prompt("Milestone") || ""; if (!t) return; (s.events ||= []).push({ date: $("#evD").value || ASOF, text: t, place: $("#evP").value });
    if (/Departed|Loaded/.test(t) && SHIP_FLOW.indexOf(s.status) < 2) s.status = "On water"; if (/Arrived|Discharged/.test(t) && SHIP_FLOW.indexOf(s.status) < 3) { s.status = "Arrived"; }
    if (/Delivered to/.test(t)) { s.status = "Delivered"; (s.pos || []).forEach(id => { const po = PO.get(id); if (po) receivePO(po); }); }
    if (/Customs/.test(t) && SHIP_FLOW.indexOf(s.status) < 4) s.status = "Cleared"; if (/Delivered/.test(t)) s.status = "Delivered"; SHIP.upsert(s); rerender(); },
  shipPrint(el) { const s = SHIP.get(el.dataset.id); printText(shipText(s), "Packing list " + s.ref); },
  shipMail(el) { const s = SHIP.get(el.dataset.id); showMail(`Packing list ${s.ref}`, settings.fwdEmail, shipText(s)); },
});
Object.assign(INP, {
  poLine(el) { const po = PO.get(el.dataset.id); po.lines[+el.dataset.i][el.dataset.f] = clampField(el.dataset.f, el.value); PO.upsert(po); rerender(); },
  poField(el) { const po = PO.get(el.dataset.id); po[el.dataset.f] = el.value; PO.upsert(po); if (el.tagName === "SELECT") rerender(); },
  shipField(el) { const s = SHIP.get(el.dataset.id); const f = el.dataset.f; s[f] = f === "container" || f === "bl" ? el.value.toUpperCase().replace(/\s/g, "") : el.value; if (f === "container" && !s.carrier) s.carrier = detectCarrier(s[f]); SHIP.upsert(s); rerender(); },
  impField(el) { IMP[el.dataset.f] = el.value; if (el.dataset.f === "currency") rerender(); },
  impSku(el) { const l = IMP.lines[+el.dataset.i]; l.sku = el.value; if (!el.value) l.alts = []; rerender(); },
  impPick(el) { const sku = skuFromInput(el.value); if (!sku) return; const l = IMP.lines[+el.dataset.i]; l.sku = sku; l.vintOf = ""; l.conf = 1; rerender(); },
  impLine(el) { IMP.lines[+el.dataset.i][el.dataset.f] = clampField(el.dataset.f === "qty" ? "qty" : "price", el.value); rerender(); },
  async impFile(el) { const f = el.files[0]; if (!f) return; IMP.text = $("#impText").value; IMP.file = f.name; IMP.busy = true; rerender();
    try { const src = await readInvoiceFile(f); IMP.src = src; if (src.text) IMP.text = src.text; IMP.busy = false; await ACT.impRead(); } catch (e) { IMP.busy = false; IMP.note = `<span class="red">${esc(e.message || e)}</span>`; rerender(); } },
});
LIVE.add("poField"); LIVE.add("impField");
