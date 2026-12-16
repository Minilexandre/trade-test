/* Router, navigation, global search, event wiring */
"use strict";
const NAV = [
  ["Sell"], ["home", "⌂", "Home"], ["ai", "✦", "AI Order Desk"], ["sales", "≡", "Sales"], ["customers", "☺", "Customers"],
  ["Stock"], ["products", "▦", "Products & Depletion"], ["domains", "❖", "Domains & Allocations"],
  ["Buy & ship"], ["purchasing", "⇣", "Purchase Orders"], ["shipments", "⛴", "Shipments"],
  ["Operations"], ["warehouse", "⇪", "Warehouse Dispatch"], ["accounting", "$", "Accounting · QBO"],
  ["Education"], ["wset", "◎", "WSET School"],
];
const SECTION = { producers: "domains", payimport: "accounting", doc: "sales", customer: "customers", product: "products", domain: "domains", po: "purchasing", poimport: "purchasing", shipment: "shipments", course: "wset" };
function navCount(k) {
  if (k === "warehouse") { const n = whQueue().length; return n ? [n, settings.role === "admin" || settings.role === "warehouse" ? "hot" : ""] : null; }
  if (k === "products") { const n = products.filter(p => ["Critical", "Out"].includes(p.status) && p.isWine).length; return n ? [n, settings.role === "purchasing" ? "hot" : ""] : null; }
  if (k === "purchasing") { const n = PO.all().filter(p => p.status !== "Received").length; return n ? [n, ""] : null; }
  if (k === "shipments") { const n = SHIP.all().filter(s => s.status === "On water").length; return n ? [n, ""] : null; }
  return null;
}
function renderNav(view) {
  const curK = SECTION[view] || view;
  $("#nav").innerHTML = NAV.map(n => n.length === 1 ? `<li class="grp">${n[0]}</li>` : (() => { const c = navCount(n[0]);
    return `<li><a href="#/${n[0]}" class="${curK === n[0] ? "cur" : ""}"><span class="ic">${n[1]}</span>${n[2]}${c ? `<span class="cnt ${c[1]}">${num(c[0])}</span>` : ""}</a></li>`; })()).join("");
}
function renderMe() { $("#meName").textContent = settings.me + " · " + ROLES[settings.role]; $("#avatar").textContent = initials(settings.me); $("#roleSel").value = settings.role; }
let cur = { view: "", arg: "" };
function route(keep) {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, "").split("?")[0]) || "home";
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  const [view, ...rest] = h.split("/"); const arg = rest.join("/");
  const nv = V[view] ? view : "home"; const changed = nv !== cur.view || arg !== cur.arg; cur = { view: nv, arg };
  if (changed && q.get("tab")) { const key = { purchasing: "purch" }[nv]; if (key) ui(key, {}).tab = q.get("tab"); }
  const y = window.scrollY, ae = document.activeElement;
  const fk = ae && ae.dataset && ae.dataset.in && ae.tagName !== "SELECT" ? [ae.dataset.in, ae.dataset.v, ae.dataset.key, ae.dataset.f, ae.dataset.id, ae.dataset.i, ae.dataset.c].join("|") : null; let ss = null; try { ss = ae.selectionStart; } catch { }
  try { $("#page").innerHTML = V[cur.view](arg); } catch (e) { console.error(e); $("#page").innerHTML = ph("Something went wrong", esc(e.message), `<a class="btn" href="#/home">Home</a>`); }
  renderNav(cur.view); fitDocs();
  if (changed && keep !== true) { window.scrollTo(0, 0); closeModal(); } else window.scrollTo(0, y);
  if (fk) { const el = $$("[data-in]").find(e => [e.dataset.in, e.dataset.v, e.dataset.key, e.dataset.f, e.dataset.id, e.dataset.i, e.dataset.c].join("|") === fk); if (el) { el.focus(); try { if (ss != null) el.setSelectionRange(ss, ss); } catch { } if ("pickfree" in el.dataset && PKS.el) setTimeout(() => pickOpen(el), 60); } }
  const nav = NAV.find(n => n[0] === (SECTION[cur.view] || cur.view)); document.title = "Compass · " + (nav ? nav[2] : "Settings");
}
function globalSearch(q) {
  const box = $("#gres"); q = norm(q); const ws = q.split(" "); if (q.length < 2) { box.classList.remove("on"); return; }
  const ps = products.filter(p => ws.every(w => wineKey(p).includes(w)) || norm(p.sku).includes(q)).sort(by(p => p.rate + (p.avail > 0 ? 1 : 0), -1)).slice(0, 6);
  const cs = customers.filter(c => ws.every(w => c.key.includes(w))).sort(by(c => cstats(c.name).rev, -1)).slice(0, 5);
  const ds = allRows().filter(r => hasWords(r.no + " " + (r.invNo || "") + " " + (r.ref || "") + " " + r.customer, q)).slice(0, 5);
  box.innerHTML = (ps.map(p => `<a href="#/product/${encodeURIComponent(p.sku)}">▦ ${esc(p.name)} <small>${esc(p.sku)} · ${num(p.avail)} avail.</small></a>`).join("") +
    cs.map(c => `<a href="#/customer/${encodeURIComponent(c.name)}">☺ ${esc(c.name)} <small>${esc(c.type)}${cstats(c.name).last ? " · last order " + fmtD(cstats(c.name).last) : ""}</small></a>`).join("") +
    ds.map(r => `<a href="#/doc/${encodeURIComponent(r.id)}">≡ ${esc(r.no)} <small>${orderStage(r)} · ${esc(r.customer)} · ${fmtD(r.date)}</small></a>`).join("")) || `<a>No match</a>`;
  box.classList.add("on");
}
Object.assign(ACT, {
  go(el) { location.hash = el.dataset.h; },
  sort(el) { const st = TS[el.dataset.t]; const k = el.dataset.k; if (st.k === k) st.d = -st.d; else { st.k = k; st.d = -1; } rerender(); },
  page(el) { TS[el.dataset.t].p += +el.dataset.d; rerender(); window.scrollTo(0, 0); },
  chip(el) { if (cur.view === "ai") aiReadForm(); ui(el.dataset.v)[el.dataset.key] = el.dataset.val; Object.values(TS).forEach(t => t.p = 0); rerender(); },
  closeModal,
  mailGo() { mailto($("#mailTo").value, $("#mailSubj").value, $("#mailBody").value); },
  mailCopy() { copyText($("#mailBody").value); },
  mailPrint() { printText($("#mailBody").value, $("#mailSubj").value); },
});
INP.uiSet = el => { ui(el.dataset.v)[el.dataset.key] = el.value; Object.values(TS).forEach(t => t.p = 0); rerender(); };

document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]");
  if (!e.target.closest(".search")) $("#gres").classList.remove("on");
  if (el && ACT[el.dataset.act]) {
    if (el.tagName === "TR" && e.target.closest("a,button,input,select,.chk")) return; /* inner controls win over row click */
    e.preventDefault(); ACT[el.dataset.act](el, e);
  } else if (e.target.closest("#gres a[href]")) { $("#gres").classList.remove("on"); $("#gq").value = ""; }
});
let tmr;
document.addEventListener("input", e => { const el = e.target; if (el.id === "gq") return globalSearch(el.value);
  const h = el.dataset && el.dataset.in; if (!h || !LIVE.has(h) || el.tagName === "SELECT" || el.type === "file" || el.type === "date" || (el.dataset.pick && !("pickfree" in el.dataset))) return;
  if (h === "candField" && el.dataset.f !== "comments") return;
  clearTimeout(tmr); tmr = setTimeout(() => INP[h](el), h === "uiSet" || h === "lf" ? 350 : 450); });
document.addEventListener("change", e => { const el = e.target; const h = el.dataset && el.dataset.in; if (!h || !INP[h]) return; clearTimeout(tmr); INP[h](el); });
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") { closeModal(); $("#gres").classList.remove("on"); } if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $("#gq").focus(); } });
/* top search: arrows and Enter, like every other picker */
$("#gq").addEventListener("keydown", e => {
  const all = $$("#gres a[href]"); if (!all.length || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
  e.preventDefault(); let i = all.findIndex(a => a.classList.contains("cur"));
  if (e.key === "Enter") { all[Math.max(0, i)].click(); e.target.blur(); return; }
  i = i < 0 ? (e.key === "ArrowDown" ? 0 : all.length - 1) : (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
  all.forEach((a, n) => a.classList.toggle("cur", n === i)); all[i].scrollIntoView({ block: "nearest" });
});
document.addEventListener("dragover", e => { if (e.target.closest(".drop")) { e.preventDefault(); e.target.closest(".drop").classList.add("on"); } });
document.addEventListener("dragleave", e => { const d = e.target.closest(".drop"); if (d) d.classList.remove("on"); });
document.addEventListener("drop", e => { const d = e.target.closest(".drop"); if (!d) return; e.preventDefault(); d.classList.remove("on"); const inp = d.querySelector("input[type=file]"); if (inp && e.dataTransfer.files.length) { inp.files = e.dataTransfer.files; INP[inp.dataset.in](inp); } });
$("#roleSel").addEventListener("change", e => { settings.role = e.target.value; Object.keys(UI).forEach(k => delete UI[k]); Object.keys(LST).forEach(k => delete LST[k]); renderMe(); route(true); });
window.addEventListener("hashchange", () => route());
$("#menuBtn").addEventListener("click", e => { e.stopPropagation(); document.body.classList.toggle("navopen"); });
document.addEventListener("click", e => { if (!e.target.closest(".side") || e.target.closest("a")) document.body.classList.remove("navopen"); });
$("#logoW").src = DB.LOGO.white;
$("#snap").innerHTML = `Cin7 snapshot <b>${fmtD(ASOF)}</b> · beta: Nov – Dec 2026`;
renderMe();
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => route(true));
