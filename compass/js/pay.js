/* Import payments from a bank or QuickBooks export: match them to open invoices, check by hand, then apply.
   Nothing is recorded before the confirmation. Payments are kept here only (Cin7 and QuickBooks are not touched). */
"use strict";

const PAYI = { file: "", rows: [], note: "" };

function csvRows(text) {
  const first = text.split("\n").slice(0, 10).join("\n"), sep = ["\t", ";", ","].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const out = [[]]; let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { out.at(-1).push(cell); cell = ""; }
    else if (c === "\n") { out.at(-1).push(cell); cell = ""; out.push([]); }
    else if (c !== "\r") cell += c;
  }
  out.at(-1).push(cell); return out.filter(r => r.some(x => String(x).trim()));
}
function payDate(v) {
  if (v instanceof Date) return new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const s = String(v || "").trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d\d)-(\d\d)/))) return m[0];
  if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/))) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; /* day first, as in Singapore */
  const t = Date.parse(s + " UTC"); return isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}
const payAmount = v => { if (typeof v === "number") return v; const s = String(v || "").replace(/[^\d.,()-]/g, ""); const n = parseFloat(s.replace(/[(),]/g, "")); return isNaN(n) ? 0 : /^\(.*\)$|^-/.test(s) ? -n : n; };
/* rows of cells → incoming payments only */
function readPayments(table) {
  const h = table.slice(0, 15).findIndex(r => r.some(c => /amount|credit|deposit|money in|paid in|received/i.test(c)) && r.some(c => /date/i.test(c)));
  if (h < 0) return null;
  const head = table[h].map(c => String(c ?? "").trim().toLowerCase()), col = re => head.findIndex(c => re.test(c));
  const date = col(/date/), credit = col(/^(credit|deposit|money in|paid in|amount received|received)/), amount = credit >= 0 ? credit : col(/amount/),
    type = col(/^(transaction )?type$/), name = col(/^(name|customer|payer|from|counterparty|received from)/), skip = new Set([date, amount, col(/debit|withdrawal/), col(/balance/), type]);
  if (amount < 0) return null;
  return table.slice(h + 1).map(r => ({ date: payDate(r[date]), amount: Math.round(payAmount(r[amount]) * 100) / 100, name: name >= 0 ? String(r[name] || "").trim() : "",
    ref: r.filter((c, i) => !skip.has(i) && i !== name && String(c ?? "").trim()).map(c => c instanceof Date ? payDate(c) : String(c).trim()).join(" · "), type: type >= 0 ? String(r[type] || "") : "" }))
    .filter(p => p.date && p.amount > 0 && (!p.type || /payment|deposit|receipt|received|transfer/i.test(p.type)));
}

const openInvoices = () => allRows().filter(r => r.kind === "order" && r.invoiced && !r.paid && !r.void && r.due > 0);
const compact = s => norm(s).replace(/ /g, "");
const payKey = p => [p.date, p.amount.toFixed(2), norm(p.name + " " + p.ref)].join("|");
function scoreInvoice(p, r) {
  const text = norm(p.name + " " + p.ref), c = compact(p.name + " " + p.ref), tokens = new Set(text.split(" "));
  const num = [r.invNo, r.no].filter(Boolean).some(n => (compact(n).length > 4 && c.includes(compact(n))) || (String(n).match(/\d{4,}/) || []).some(d => tokens.has(d)));
  const amt = Math.abs(r.due - p.amount) < 0.015, w = norm(r.customer).split(" ").filter(x => x.length > 2 && !CUST_STOP.has(x));
  const cust = w.length > 0 && w.filter(x => tokens.has(x)).length / w.length >= .5;
  return { r, num, amt, cust, score: num * 4 + amt * 2 + cust };
}
function matchPayment(p, open, taken) {
  const c = open.filter(r => !taken.has(r.id)).map(r => scoreInvoice(p, r)).filter(x => x.score).sort((a, b) => b.score - a.score || (a.r.date > b.r.date ? 1 : -1));
  const best = c[0]; if (!best) return { id: "", conf: "none" };
  const alone = !c[1] || c[1].score < best.score;
  if (alone && ((best.num && (best.amt || best.cust)) || (best.amt && best.cust))) return { id: best.r.id, conf: "sure" };
  return best.num || best.amt ? { id: best.r.id, conf: "check" } : { id: "", conf: "none" };
}
function matchAll(list) {
  const open = openInvoices(), taken = new Set(), seen = new Set(PAYS.all().map(x => x.key));
  return list.map(p => {
    if (seen.has(payKey(p))) return Object.assign(p, { key: payKey(p), id: "", conf: "done", on: false });
    const m = matchPayment(p, open, taken); if (m.conf === "sure") taken.add(m.id);
    return Object.assign(p, { key: payKey(p), id: m.id, conf: m.conf, on: m.conf === "sure" });
  });
}

V.payimport = () => {
  const L = PAYI.rows, open = openInvoices(), by1 = Object.fromEntries(open.map(r => [r.id, r]));
  const chosen = L.filter(p => p.on && by1[p.id]);
  const label = r => `${r.invNo || r.no} · ${r.customer} · ${money(r.due, 2)}`;
  const options = p => { const near = open.map(r => scoreInvoice(p, r)).filter(x => x.score).sort((a, b) => b.score - a.score).slice(0, 8).map(x => x.r);
    const opt = r => `<option value="${esc(r.id)}" ${p.id === r.id ? "selected" : ""}>${esc(label(r))}</option>`;
    return `<option value="">— not matched —</option>${near.length ? `<optgroup label="Closest">${near.map(opt).join("")}</optgroup>` : ""}<optgroup label="All open invoices">${open.filter(r => !near.includes(r)).sort(by(r => r.customer, 1)).map(opt).join("")}</optgroup>`; };
  const tag = { sure: ["matched", "g"], check: ["to check", "a"], none: ["not found", "r"], done: ["already imported", ""], hand: ["by hand", "b"] };
  return `<div class="crumb"><a href="#/accounting">Accounting</a> › Import payments</div>` + ph("Import payments", "A bank or QuickBooks export (CSV or Excel) with a date and an amount column. Incoming amounts are matched to open invoices by number, amount and customer; you check, then apply. Recorded in Compass only.", "", "Operations") +
    `<div class="card"><label class="drop"><input type="file" accept=".csv,.txt,.xlsx,.xls" style="display:none" data-in="payFile"><div style="font-size:26px">⇪</div><b>Drop the export here or click to choose</b><div class="small">${PAYI.file ? "Loaded: " + esc(PAYI.file) : "CSV or Excel"}</div></label>${PAYI.note ? `<div class="notice" style="margin:12px 0 0">${esc(PAYI.note)}</div>` : ""}</div>` +
    (L.length ? `<div class="card"><h3>Check the matches<span class="r">${plural(L.length, "payment")} · ${L.filter(p => p.conf === "sure").length} matched · ${L.filter(p => p.conf === "none").length} not found</span></h3><div class="twrap"><table class="t"><thead><tr><th>Apply</th><th>Payment</th><th class="n">Amount</th><th>Invoice</th><th></th></tr></thead><tbody>
      ${L.map((p, i) => { const r = by1[p.id], diff = r ? Math.round((p.amount - r.due) * 100) / 100 : 0;
        return `<tr><td>${p.conf === "done" ? "" : `<span class="chk ${p.on && r ? "on" : ""}" data-act="payTick" data-i="${i}">${p.on && r ? "✓" : ""}</span>`}</td>
        <td><b>${fmtD(p.date)}</b> ${esc(p.name)}<div class="small muted">${esc(p.ref)}</div></td><td class="n">${money(p.amount, 2)}</td>
        <td>${p.conf === "done" ? "" : `<select class="inp" style="max-width:380px;width:100%" data-in="paySel" data-i="${i}">${options(p)}</select>`}
          ${r && diff < -0.01 ? `<div class="small amber">Part payment: ${money(-diff, 2)} will stay open</div>` : ""}${r && diff > 0.01 ? `<div class="small amber">${money(diff, 2)} more than the invoice — <a data-act="paySplit" data-i="${i}">match the rest to another invoice</a></div>` : ""}</td>
        <td>${badge(...tag[p.conf])}</td></tr>`; }).join("")}</tbody></table></div>
      <div class="tbar" style="margin:14px 0 0"><button class="btn ghost" data-act="payClear">Clear</button><span class="sp"></span><button class="btn pri" data-act="payAsk" ${chosen.length ? "" : "disabled"}>Apply ${chosen.length} payment${chosen.length === 1 ? "" : "s"}…</button></div></div>` : "");
};
/* what is about to be recorded: never more than what each invoice still owes */
function payPlan() {
  const left = Object.fromEntries(openInvoices().map(r => [r.id, { r, due: r.due }]));
  return PAYI.rows.filter(p => p.on && left[p.id]).map(p => { const x = left[p.id], amount = Math.min(p.amount, x.due); x.due = Math.round((x.due - amount) * 100) / 100; return { p, r: x.r, amount }; }).filter(x => x.amount > 0);
}

Object.assign(ACT, {
  payTick(el) { const p = PAYI.rows[+el.dataset.i]; if (!p.id) { toast("Choose the invoice first"); return; } p.on = !p.on; rerender(); },
  paySplit(el) { const i = +el.dataset.i, p = PAYI.rows[i], r = openInvoices().find(x => x.id === p.id); if (!r) return;
    const rest = Object.assign({}, p, { amount: Math.round((p.amount - r.due) * 100) / 100, id: "", conf: "hand", on: false, key: p.key + "|rest" + PAYI.rows.length });
    p.amount = r.due; PAYI.rows.splice(i + 1, 0, rest); rerender(); },
  payClear() { Object.assign(PAYI, { file: "", rows: [], note: "" }); rerender(); },
  payAsk() { const plan = payPlan(); if (!plan.length) return;
    modal("Apply these payments?", `<p>${plural(plan.length, "payment")} · ${money(sum(plan, x => x.amount), 2)} will be recorded against:</p>${plan.map(x => `<div class="list-row"><span class="grow">${esc(x.r.invNo || x.r.no)} · ${esc(x.r.customer)}</span><b>${money(x.amount, 2)}</b></div>`).join("")}`,
      `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="payApply">Confirm</button>`, true); },
  payApply() { const plan = payPlan(); PAYS.save(plan.map(x => ({ id: uid("P"), docId: x.r.id, amount: x.amount, date: x.p.date, key: x.p.key, ref: [x.p.name, x.p.ref].filter(Boolean).join(" · "), by: settings.me })).concat(PAYS.all()));
    resetStats(); closeModal(); const done = new Set(plan.map(x => x.p)); PAYI.rows = PAYI.rows.filter(p => !done.has(p)); PAYI.note = `${plural(plan.length, "payment")} recorded. Each one can be removed on its order page.`; rerender(); },
  payDel(el) { if (!confirm("Remove this payment? The invoice becomes open again.")) return; PAYS.remove(el.dataset.id); resetStats(); rerender(); },
});
Object.assign(INP, {
  async payFile(el) { const f = el.files && el.files[0]; if (!f) return; PAYI.note = "";
    try {
      let table;
      if (/\.xlsx?$/i.test(f.name)) { const XLSX = await import("https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs"); const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true }); table = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" }); }
      else table = csvRows((await f.text()).replace(/^﻿/, ""));
      const list = readPayments(table); PAYI.file = f.name;
      if (!list) { PAYI.rows = []; PAYI.note = "No header line with a date and an amount column was found in this file."; }
      else { PAYI.rows = matchAll(list); if (!list.length) PAYI.note = "No incoming payment in this file."; }
    } catch (e) { PAYI.note = "Could not read the file: " + (e.message || e); }
    rerender(); },
  paySel(el) { const p = PAYI.rows[+el.dataset.i]; p.id = el.value; p.conf = el.value ? "hand" : "none"; p.on = !!el.value; rerender(); },
});
