/* Shared list mechanism: filters like Cin7, saved views, column chooser (show / hide, reorder), all remembered.
   defs: { k, l, type: "text" | "sel" | "pick" | "date" | "range", get(row), opts: [value | [value, label]], match(row, value) } */
"use strict";

const LST = {};
const listState = (id, init) => LST[id] ||= { flt: Object.assign({}, init), view: null, init: Object.assign({}, init) };
const listReset = () => Object.values(TS).forEach(t => t.p = 0);

function listFilter(id, defs, rows, init) {
  const f = listState(id, init).flt;
  return rows.filter(r => defs.every(d => {
    if (d.type === "date" || d.type === "range") {
      const a = f[d.k + "_from"], b = f[d.k + "_to"]; if (!a && !b) return true;
      const v = d.get(r); if (v === "" || v == null) return false;
      return d.type === "date" ? (!a || v >= a) && (!b || v <= b) : (!a || +v >= +a) && (!b || +v <= +b);
    }
    const v = f[d.k]; if (!v) return true;
    if (d.match) return d.match(r, v);
    if (d.type === "text") return hasWords(d.get(r), v);
    return String(d.get(r)) === v;
  }));
}
const listViews = id => (store.get("views", {})[id] || []);

/* view chips (built-in + saved) and the filter fields */
function listBar(id, defs, presets, init) {
  const st = listState(id, init), f = st.flt, at = (k, v = "") => `data-in="lf" data-v="${id}" data-key="${k}"`;
  const same = flt => JSON.stringify(Object.entries(flt).filter(x => x[1]).sort()) === JSON.stringify(Object.entries(f).filter(x => x[1]).sort());
  const views = presets.map((p, i) => ({ n: p.n, flt: Object.assign({}, st.init, p.flt), i: "p" + i })).concat(listViews(id).map((v, i) => ({ n: "★ " + v.n, flt: v.flt, i: "s" + i, saved: i })));
  const cur = views.find(v => same(v.flt));
  const field = d => {
    if (d.type === "date" || d.type === "range") { const t = d.type === "date" ? "date" : "number";
      return `<label>${d.l}<span class="rg"><input type="${t}" ${at(d.k + "_from")} value="${esc(f[d.k + "_from"] || "")}" placeholder="min" aria-label="${d.l} from"><input type="${t}" ${at(d.k + "_to")} value="${esc(f[d.k + "_to"] || "")}" placeholder="max" aria-label="${d.l} to"></span></label>`; }
    if (d.type === "sel") return `<label>${d.l}<select ${at(d.k)}><option value="">All</option>${d.opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${f[d.k] === String(v) ? "selected" : ""}>${esc(l)}</option>`; }).join("")}</select></label>`;
    return `<label>${d.l}<input ${d.pick ? `data-pick="${d.pick}" ${d.type === "pick" ? "data-nonew" : "data-pickfree"} autocomplete="off"` : ""} ${at(d.k)} value="${esc(f[d.k] || "")}" placeholder="${esc(d.ph || "")}"></label>`;
  };
  return `<div class="tbar">${views.map(v => `<span class="chip ${cur && cur.i === v.i ? "on" : ""}" data-act="lview" data-v="${id}" data-flt="${esc(JSON.stringify(v.flt))}">${esc(v.n)}${v.saved != null && cur && cur.i === v.i ? ` <b data-act="lviewDel" data-v="${id}" data-i="${v.saved}" title="Delete this view">×</b>` : ""}</span>`).join("")}<span class="sp"></span>
      <button class="btn sm" data-act="lclear" data-v="${id}">Clear filters</button><button class="btn sm" data-act="lsave" data-v="${id}">★ Save view</button><button class="btn sm" data-act="lcols" data-v="${id}">▥ Columns</button></div>
    <div class="flt">${defs.map(field).join("")}</div>`;
}

/* columns in the chosen order, hidden ones left out; `off: true` = hidden until ticked */
const colPrefs = id => store.get("cols", {})[id] || {};
function listCols(id, cols) {
  const p = colPrefs(id), order = p.order || [];
  const pos = c => { const i = order.indexOf(c.k); return i < 0 ? order.length + cols.indexOf(c) : i; };
  const all = cols.slice().sort((a, b) => pos(a) - pos(b));
  listCols.last[id] = all;
  return all.filter(c => p.show && c.k in p.show ? p.show[c.k] : !c.off);
}
listCols.last = {};
function saveCols(id, order, show) { const o = store.get("cols", {}); o[id] = { order, show }; store.set("cols", o); }
function colsModal(id) {
  const p = colPrefs(id), all = listCols.last[id] || [];
  modal("Columns", `<p class="small muted" style="margin-top:0">Tick the columns to show, move them with the arrows. Remembered on this computer.</p>${all.map((c, i) => `<div class="list-row"><label class="grow"><input type="checkbox" data-act="lcolShow" data-v="${id}" data-k="${c.k}" ${(p.show && c.k in p.show ? p.show[c.k] : !c.off) ? "checked" : ""}> ${esc(c.name || c.l || c.k)}</label>
      <button class="btn sm" data-act="lcolMove" data-v="${id}" data-k="${c.k}" data-d="-1" ${i ? "" : "disabled"}>▲</button><button class="btn sm" data-act="lcolMove" data-v="${id}" data-k="${c.k}" data-d="1" ${i < all.length - 1 ? "" : "disabled"}>▼</button></div>`).join("")}`,
    `<button class="btn" data-act="lcolReset" data-v="${id}">Default</button><button class="btn pri" data-act="closeModal">Done</button>`);
}
const colsNow = id => { const p = colPrefs(id); return { order: (listCols.last[id] || []).map(c => c.k), show: Object.assign({}, p.show) }; };

Object.assign(ACT, {
  lview(el) { listState(el.dataset.v).flt = JSON.parse(el.dataset.flt); listReset(); rerender(); },
  lclear(el) { const st = listState(el.dataset.v); st.flt = {}; listReset(); rerender(); },
  lsave(el) { modal("Save this view", `<div class="form" style="grid-template-columns:1fr"><label>Name<input id="lvName" placeholder="e.g. My unpaid orders"></label></div>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="lsaveGo" data-v="${el.dataset.v}">Save</button>`); setTimeout(() => $("#lvName")?.focus(), 0); },
  lsaveGo(el) { const n = $("#lvName").value.trim(); if (!n) { toast("Give the view a name"); return; } const id = el.dataset.v, o = store.get("views", {});
    o[id] = (o[id] || []).filter(v => v.n !== n).concat({ n, flt: Object.assign({}, listState(id).flt) }); store.set("views", o); closeModal(); toast("View saved"); rerender(); },
  lviewDel(el) { const id = el.dataset.v, o = store.get("views", {}); o[id].splice(+el.dataset.i, 1); store.set("views", o); rerender(); },
  lcols(el) { colsModal(el.dataset.v); },
  lcolShow(el, e) { const id = el.dataset.v, c = colsNow(id), col = listCols.last[id].find(x => x.k === el.dataset.k);
    c.show[col.k] = !(col.k in c.show ? c.show[col.k] : !col.off); saveCols(id, c.order, c.show); rerender(); colsModal(id); },
  lcolMove(el) { const id = el.dataset.v, c = colsNow(id), i = c.order.indexOf(el.dataset.k), j = i + +el.dataset.d; if (j < 0 || j >= c.order.length) return;
    [c.order[i], c.order[j]] = [c.order[j], c.order[i]]; saveCols(id, c.order, c.show); rerender(); colsModal(id); },
  lcolReset(el) { const id = el.dataset.v, o = store.get("cols", {}); delete o[id]; store.set("cols", o); rerender(); colsModal(id); },
});
INP.lf = el => { listState(el.dataset.v).flt[el.dataset.key] = el.value; listReset(); rerender(); };
LIVE.add("lf");
