/* One search-and-suggest picker for every customer, wine and supplier field.
   An input with data-pick="wine|cust|sup" gets a dropdown: case/accent-insensitive, all words in any order. */
"use strict";

const words = q => norm(q).split(" ").filter(Boolean);
const hasWords = (key, q) => { const k = norm(key); return words(q).every(w => k.includes(w)); };

/* ---------- suppliers / producers: Cin7 brands + the ones created here ---------- */
const supplierNames = () => [...new Set([...products.map(p => p.brand), ...Object.entries(PRODS.all()).filter(([, o]) => o.created).map(([n]) => n)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
function newSupplier(name, extra = {}) {
  name = String(name || "").trim().replace(/\s+/g, " "); if (!norm(name)) return "";
  const same = supplierNames().find(n => norm(n) === norm(name)); if (same) return same;
  PRODS.set(name, Object.assign({ created: today() }, extra));
  return name;
}

const wineKey = p => p.key + " " + (/^\d\d$/.test(p.vint) ? "20" + p.vint : "") + " " + norm(PMETA.get(p.sku).appellation || "");
const PICK = {
  wine: {
    find(q) { const act = p => (p.avail > 0 || p.rate > 0 || p.incoming > 0 || p.isNew) ? 1 : 0; const ws = words(q);
      return products.filter(p => { const k = wineKey(p); return ws.every(w => k.includes(w)); }).map(p => [p, act(p) * 1000 + (p.isWine ? 100 : 0) + Math.min(99, p.rate)]).sort((a, b) => b[1] - a[1])
        .map(([p]) => ({ v: p.sku + " — " + p.name, l: p.name, s: `${p.sku} · ${num(p.avail)} avail.` })); },
  },
  cust: {
    find(q) { const ws = words(q); return customers.filter(c => ws.every(w => c.key.includes(w))).sort((a, b) => (b.key.startsWith(ws.join(" ")) - a.key.startsWith(ws.join(" "))) || cstats(b.name).rev - cstats(a.name).rev)
      .map(c => ({ v: c.name, l: c.name, s: `${c.type}${cstats(c.name).last ? " · last order " + fmtD(cstats(c.name).last) : ""}` })); },
  },
  sup: {
    find(q) { const ws = words(q); return supplierNames().filter(n => ws.every(w => norm(n).includes(w))).map(n => { const k = products.filter(p => p.brand === n).length; return { v: n, l: n, s: k ? plural(k, "wine") : "no wine yet" }; }); },
    create: q => supplierNames().some(n => norm(n) === norm(q)) ? null : { v: q, l: `+ New supplier/producer “${q}”`, s: "", isNew: true },
  },
};
/* a record missing from the list can be created straight from the field */
function newCustomer(name, { addr = "", prof = {} } = {}) {
  name = String(name || "").trim().replace(/\s+/g, " "); if (!norm(name)) return "";
  const same = customers.find(c => norm(c.name) === norm(name)); if (same) return same.name;
  NEWC.upsert({ id: name, name, addr, due: 0, hold: 0, last: "" }); CPROF.set(name, Object.assign({ rep: settings.me }, prof));
  const c = buildCustomer({ name, addr, isNew: true }); customers.push(c); CM[name] = c; resetStats();
  return name;
}
PICK.cust.create = q => customers.some(c => norm(c.name) === norm(q)) ? null : { v: q, l: `+ New customer “${q}”`, s: "", isNew: true };
PICK.cust.add = v => { newCustomer(v); toast("Customer created — complete the file under Customers"); };
PICK.sup.add = v => { newSupplier(v); toast("Producer created — complete its sheet under Domains & Allocations"); };

/* typed text → exact value: same name whatever the case and accents, or the only match */
function resolvePick(kind, text) {
  const q = norm(text); if (!q) return "";
  const list = PICK[kind].find(text);
  const exact = list.find(x => norm(x.v) === q || norm(x.l) === q);
  return exact ? exact.v : list.length === 1 ? list[0].v : "";
}
const resolveCust = v => CM[v] ? v : resolvePick("cust", v);

/* ---------- dropdown ---------- */
const PKS = { el: null, box: null, items: [], i: 0 };
function pickClose() { if (PKS.box) PKS.box.remove(); PKS.box = null; PKS.el = null; PKS.items = []; }
function pickOpen(el) {
  const src = PICK[el.dataset.pick]; if (!src || el.disabled) return;
  const q = el.value.trim(), exact = src.find(q).find(x => x.v === q);
  const all = src.find(exact ? "" : q), shown = all.slice(0, 40);
  const free = "pickfree" in el.dataset;
  const add = !free && !("nonew" in el.dataset) && q && !exact && src.create && src.create(q); if (add) shown.push(add);
  if (!PKS.box) { PKS.box = document.createElement("div"); PKS.box.className = "pick"; document.body.appendChild(PKS.box); }
  PKS.el = el; PKS.items = shown; PKS.i = free ? -1 : 0;
  PKS.box.innerHTML = shown.map((x, i) => `<div class="${i === PKS.i ? "cur" : ""}${x.isNew ? " add" : ""}" data-i="${i}">${esc(x.l)}${x.s ? ` <small>${esc(x.s)}</small>` : ""}</div>`).join("") + (all.length > 40 ? `<div class="more">${num(all.length - 40)} more — keep typing</div>` : "") || `<div class="more">No match</div>`;
  const r = el.getBoundingClientRect(), below = innerHeight - r.bottom, up = below < 220 && r.top > below, w = Math.max(r.width, Math.min(420, innerWidth - 16));
  Object.assign(PKS.box.style, { width: w + "px", left: Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px", top: up ? "auto" : r.bottom + 2 + "px", bottom: up ? innerHeight - r.top + 2 + "px" : "auto", maxHeight: Math.max(140, Math.min(320, (up ? r.top : below) - 12)) + "px" });
}
function pickChoose(i) {
  const el = PKS.el, x = PKS.items[i]; if (!el || !x) return;
  if (x.isNew) PICK[el.dataset.pick].add(x.v);
  el.value = "pickfree" in el.dataset ? x.l : x.v; pickClose();
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
const pickable = t => t && t.dataset && t.dataset.pick;
document.addEventListener("input", e => { if (pickable(e.target)) pickOpen(e.target); });
document.addEventListener("click", e => { if (pickable(e.target)) pickOpen(e.target); else if (!e.target.closest(".pick")) pickClose(); });
document.addEventListener("mousedown", e => { const d = e.target.closest(".pick"); if (!d) return; e.preventDefault(); const it = e.target.closest("[data-i]"); if (it) pickChoose(+it.dataset.i); }, true);
document.addEventListener("keydown", e => {
  if (!pickable(e.target)) return;
  if (!PKS.box) { if (e.key === "ArrowDown") { e.preventDefault(); pickOpen(e.target); } return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = PKS.items.length || 1; PKS.i = PKS.i < 0 ? (e.key === "ArrowDown" ? 0 : n - 1) : (PKS.i + (e.key === "ArrowDown" ? 1 : -1) + n) % n; $$("[data-i]", PKS.box).forEach((d, i) => d.classList.toggle("cur", i === PKS.i)); $(".cur", PKS.box)?.scrollIntoView({ block: "nearest" }); }
  else if (e.key === "Enter") { if (PKS.i < 0) { pickClose(); return; } e.preventDefault(); e.stopPropagation(); pickChoose(PKS.i); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); pickClose(); }
  else if (e.key === "Tab") pickClose();
}, true);
document.addEventListener("focusout", e => {
  const el = e.target; if (!pickable(el)) return;
  if (PKS.el === el) pickClose();
  if ("pickfree" in el.dataset) return;
  const v = resolvePick(el.dataset.pick, el.value);
  if (v && v !== el.value) { el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }
});
window.addEventListener("hashchange", pickClose);
window.addEventListener("scroll", e => { if (PKS.box && !PKS.box.contains(e.target)) pickClose(); }, true);

/* a producer can be created before its first PO or wine */
Object.assign(ACT, {
  supNew() { modal("New supplier / producer", `<div class="form"><label class="full">Name<input id="snName" placeholder="Domaine, château, maison…"></label><label>Country<input id="snCountry" value="France"></label><label>Region<input id="snRegion"></label></div>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="supCreate">Create</button>`); },
  supCreate() { const n = $("#snName").value.trim(); if (!norm(n)) { toast("Write the producer's name"); return; }
    const had = supplierNames().find(x => norm(x) === norm(n));
    const name = newSupplier(n, { country: $("#snCountry").value.trim(), region: $("#snRegion").value.trim() }); closeModal(); toast(had ? "This producer already exists" : "Producer created"); location.hash = "#/domain/" + encodeURIComponent(name); },
});
