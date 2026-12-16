/* Stock: products & depletion, product file (Cin7-style tabs, wine page), domains & allocations, producer pages, fast product creation */
"use strict";
const COLOURS = { Red: "RD", White: "WH", Sparkling: "SP", Rose: "RS", "Rosé": "RS", Sweet: "SW", Spirits: "SR", Fortified: "FT" };
const picCls = p => /Red/i.test(p.cat || p.colour) ? "wine" : /White/i.test(p.cat || p.colour) ? "white" : /Spark|Champ/i.test(p.cat + p.name) ? "spark" : "";
const vintOf = p => { const v = String(p.vint || ""); return /^\d{4}$/.test(v) ? v : /^\d{2}$/.test(v) ? "20" + v : ""; };
function maxSkuNo() { let m = 0; products.forEach(p => { const x = p.sku.split("-")[2]; if (/^\d{4}$/.test(x)) m = Math.max(m, +x); }); return m; }
function makeSku(o) { /* o: {fmt:"B"/"M", colour, vint, code} */
  const cc = COLOURS[o.colour] || "WH", yy = /^\d{4}$/.test(o.vint) ? o.vint.slice(2) : (o.vint ? String(o.vint).slice(-2) : "NV");
  let n = maxSkuNo() + 1; let sku; do { sku = `${o.fmt || "B"}-${cc}${yy}-${n}-${(o.code || "NEW").toUpperCase()}`; n++; } while (PM[sku]); return sku; }
function nextVintage(p, vint) {
  const parts = p.sku.split("-"); const yy = String(vint).slice(-2);
  let sku; if (parts.length === 4 && /^[A-Z]{2}\d{2}$/.test(parts[1])) { let n = maxSkuNo() + 1; do { sku = `${parts[0]}-${parts[1].slice(0, 2)}${yy}-${n}-${parts[3]}`; n++; } while (PM[sku]); }
  else sku = makeSku({ colour: p.cat, vint, code: parts[parts.length - 1] });
  const old = vintOf(p); const name = old && p.name.includes(old) ? p.name.replace(old, vint) : /\b(19|20)\d{2}\b/.test(p.name) ? p.name.replace(/\b(19|20)\d{2}\b/, vint) : p.name.replace(/\bNV\b/, vint) === p.name ? p.name + " " + vint : p.name.replace(/\bNV\b/, vint);
  return { sku, name, brand: p.brand, cat: p.cat, region: p.region, vint: String(vint), size: p.size, colour: p.colour, ws: p.ws, rt: p.rt, cost: p.cost, from: p.sku, created: today(), by: settings.me };
}

/* ---------- PRODUCTS LIST ---------- */
const wineThumb = sku => wineImg(sku) ? `<img src="${esc(wineImg(sku))}" alt="" loading="lazy" style="height:40px;width:30px;object-fit:contain;vertical-align:middle">` : `<span class="muted">—</span>`;
const PF = { active: p => p.avail > 0 || p.sold > 0 || p.incoming > 0 || p.isNew, reorder: p => ["Critical", "Out"].includes(p.status) && p.isWine, low: p => p.status === "Low", alloc: p => p.status === "Allocation",
  incoming: p => p.incoming > 0, dead: p => p.status === "No movement", fresh: p => p.isNew, all: () => true };
const PF_NAMES = [["active", "Active"], ["reorder", "To reorder"], ["low", "Low"], ["alloc", "Allocation"], ["incoming", "Incoming"], ["dead", "No movement"], ["fresh", "New"], ["all", "All"]];
const prodDefs = () => { const uniq = f => [...new Set(products.map(f).filter(Boolean))].sort();
  const sel = (k, l, get, opts) => ({ k, l, type: "sel", get, opts: opts || uniq(get) });
  return [{ k: "q", l: "Search", type: "text", pick: "wine", ph: "Wine, domain, SKU, vintage…", get: wineKey },
    { k: "show", l: "Show", type: "sel", opts: PF_NAMES, match: (p, v) => (PF[v] || PF.all)(p) },
    sel("colour", "Colour", p => PMETA.get(p.sku).colour || colourOf(p)), sel("region", "Region", p => PMETA.get(p.sku).region || regionOf(p)[0]), sel("country", "Country", countryOf),
    { k: "dom", l: "Domain", type: "pick", pick: "sup", get: p => p.brand, match: (p, v) => hasWords(p.brand, v) },
    sel("vint", "Vintage", p => vintOf(p) || "NV"), sel("size", "Size", p => String(p.size || ""), uniq(p => String(p.size || "")).sort((a, b) => a - b).map(x => [x, x + " cl"])),
    sel("cat", "Category", p => p.cat), sel("status", "Stock status", p => p.status),
    { k: "price", l: "Wholesale price", type: "range", get: p => p.ws }, { k: "stock", l: "Bottles available", type: "range", get: p => p.avail }, { k: "cover", l: "Cover (weeks)", type: "range", get: p => p.rate > 0 ? p.cover : "" },
    sel("portal", "On portal", p => b2bVis(p) ? "Yes" : "No", ["Yes", "No"]), sel("photo", "Has photo", p => wineImg(p.sku) ? "Yes" : "No", ["Yes", "No"])]; };
const PROD_COLS = [
  { k: "pic", l: "", name: "Picture", sort: false, f: p => wineThumb(p.sku) },
  { k: "name", l: "Wine", f: p => `<a href="#/product/${encodeURIComponent(p.sku)}" class="b">${esc(p.name)}</a><div class="small muted">${esc(p.sku)} · ${esc(p.brand || "—")}${p.region ? " · " + esc(p.region) : ""}</div>` },
  { k: "avail", l: "Available", n: 1, f: p => `<b class="${p.avail <= 0 && p.rate > 0 ? "red" : ""}">${num(p.avail)}</b>${p.alloc ? `<div class="small muted">${num(p.alloc)} reserved</div>` : ""}` },
  { k: "incoming", l: "Incoming", n: 1, f: p => p.incoming ? num(p.incoming) : "" }, { k: "w", l: `Last ${NW} weeks`, sort: false, f: p => spark(p.w) },
  { k: "rate", l: "Per week", n: 1, f: p => p.rate ? num(p.rate, 1) : "" }, { k: "cover", l: "Cover", s: p => p.status === "Allocation" ? 999 : p.cover === Infinity ? 998 : p.cover, f: coverCell },
  { k: "status", l: "Status", f: p => statusBadge(p.status) }, { k: "ws", l: "Wholesale", n: 1, f: p => money(p.ws, 2) }, { k: "rt", l: "Retail", n: 1, f: p => money(p.rt, 2) },
  { k: "vint", l: "Vintage", off: true, s: p => vintOf(p), f: p => esc(vintOf(p) || "NV") }, { k: "size", l: "Size", off: true, n: 1, s: p => +p.size, f: p => p.size ? esc(p.size) + " cl" : "" },
  { k: "portal", l: "Portal", off: true, s: p => b2bVis(p) ? 1 : 0, f: p => b2bVis(p) ? badge("on portal", "g") : "" }];
V.products = () => {
  const init = { show: "active" }, defs = prodDefs(), list = listFilter("prod", defs, products, init);
  const views = PF_NAMES.map(([v, n]) => ({ n: `${n} ${num(products.filter(PF[v]).length)}`, flt: { show: v } }));
  return ph("Products & depletion", `One list for stock, depletion and product data. Depletion = bottles sold per week over the ${NW} weeks since ${fmtDs(WEEK0)} (Cin7 order lines and orders confirmed here); cover = available ÷ weekly rate; target ${settings.targetWeeks} weeks. <b>Allocated domains are kept apart</b> — they never raise a reorder alert.`,
    `<button class="btn" data-act="stockCsv">Export</button><button class="btn" data-act="newProd">+ New product</button>${settings.role === "purchasing" ? `<a class="btn pri" href="#/purchasing?tab=suggest">Reorder suggestions →</a>` : ""}`, "Stock") +
  listBar("prod", defs, views, init) + `<div class="small muted" style="margin:0 0 8px">${plural(list.length, "product")}</div>` +
  `<div class="card">${table("prod", listCols("prod", PROD_COLS), list, { sort: "rate", dir: -1, href: p => "#/product/" + encodeURIComponent(p.sku), empty: "No wine matches." })}</div>`;
};

/* ---------- PRODUCT FILE ---------- */
V.product = sku => {
  const p = PM[sku]; if (!p) return ph("Product not found", "", `<a class="btn" href="#/products">All products</a>`);
  const m = PMETA.get(sku), u = ui("p-" + sku, { tab: "general" }), alloc = isAlloc(p);
  const hist = (PHIST[sku] || []).concat(DOCS.all().filter(d => d.kind === "order" && d.status !== "Cancelled").flatMap(d => d.lines.filter(l => l.sku === sku).map(l => ({ so: d.orderNo, id: d.id, date: d.date, customer: d.customer, qty: l.qty, price: l.price, disc: l.disc, here: 1 })))).sort(by(h => h.date, -1));
  const custs = Object.values(hist.reduce((o, h) => { const x = o[h.customer] ||= { c: h.customer, qty: 0, n: 0, last: "", price: 0 }; x.qty += h.qty; x.n++; if (h.date >= x.last) { x.last = h.date; x.price = h.price; } return o; }, {})).sort((a, b) => b.qty - a.qty);
  const pos = PO.all().filter(po => po.lines.some(l => l.sku === sku));
  const cs = caseSizeOf(p), need = suggestQty(p);
  const mg = (pr) => pr && p.cost ? Math.round((1 - p.cost / pr) * 100) + "%" : "—";
  const T = [["general", "General"], ["inventory", "Stock & purchasing", pos.length], ["movements", "Movements", hist.length], ["customers", "Customers", custs.length], ["pricing", "Pricing"], ["attributes", "Wine page"]];
  let body = "";
  if (u.tab === "general") body = `<div class="grid g4 mb">${kpi("Available", num(p.avail), `${num(p.onHand)} on hand · ${num(p.alloc)} reserved`, "", "dark")}${kpi("Incoming", num(p.incoming), `${num(p.onOrder)} on order · ${num(p.inTransit)} in transit`)}
      ${kpi("Depletion", num(p.rate, 1) + " /wk", num(p.sold) + ` btl in ${NW} weeks`)}${kpi("Cover", alloc ? "Allocation" : p.rate > 0 ? (p.cover === Infinity ? "∞" : num(p.cover, 1) + " w") : "—", alloc ? "no reorder alert" : `target ${settings.targetWeeks} w`)}</div>
    <div class="grid g21"><div><div class="card"><h3>Bottles sold per week</h3>${spark(p.w, 1)}<div class="wk">${p.w.map((_, i) => `<span>${fmtDs(addDays(WEEK0, i * 7))}</span>`).join("")}</div></div>
      <div class="card"><h3>Latest sales<span class="r"><a data-act="chip" data-v="p-${esc(sku)}" data-key="tab" data-val="movements">All →</a></span></h3>${histTable("p-g-" + sku, hist.slice(0, 6), true)}</div></div>
      <div><div class="card"><h3>Product</h3><dl class="kv tight"><dt>SKU</dt><dd class="mono">${esc(p.sku)}</dd><dt>Domain</dt><dd>${p.brand ? `<a href="#/domain/${encodeURIComponent(p.brand)}">${esc(p.brand)}</a>` : "—"}</dd><dt>Category</dt><dd>${esc(p.cat || "—")}</dd><dt>Region</dt><dd>${esc(p.region || "—")}</dd>
        <dt>Vintage</dt><dd>${esc(p.vint || "NV")}</dd><dt>Size</dt><dd>${p.size ? esc(p.size) + " cl" : "—"}</dd><dt>Case</dt><dd>${cs} btl</dd>${m.appellation ? `<dt>Appellation</dt><dd>${esc(m.appellation)}</dd>` : ""}${m.grape || m.grapes ? `<dt>Grape</dt><dd>${esc(m.grape || m.grapes)}</dd>` : ""}</dl></div>
      <div class="card"><h3>Replenishment</h3>${alloc ? `<div class="notice" style="background:var(--brass-l);border-color:#e8dcc4;color:#6b5126;margin:0 0 10px">Allocated domain — this wine arrives by allocation, it is never suggested for reorder.${m.nextAlloc || ALLOCK.get(p.brand).next ? `<br>Next allocation: <b>${esc(m.nextAlloc || ALLOCK.get(p.brand).next)}</b>` : ""}</div>`
        : need ? `<div>Suggested reorder: <b>${num(need)} btl</b> (${num(need / cs, 1)} cases) to cover ${settings.targetWeeks} weeks + ${settings.leadWeeks} weeks lead time.</div>` : `<div class="muted small">No reorder needed.</div>`}
        <div style="margin-top:12px"><span class="chk ${alloc ? "on" : ""}" data-act="prodAlloc" data-sku="${esc(sku)}">${alloc ? "✓" : ""}</span> <span class="small">Treat as allocation</span></div></div></div></div>`;
  if (u.tab === "inventory") body = `<div class="grid g2"><div class="card"><h3>By location</h3>${table("p-l-" + sku, [{ k: 0, l: "Location", f: l => esc(l[0]) }, { k: 1, l: "Available", n: 1, f: l => num(l[1]) }, { k: 2, l: "On hand", n: 1, f: l => num(l[2]) }], p.locs,
      { all: 1, nopager: 1, empty: "No stock in any location.", foot: `<tfoot><tr><td>Total</td><td class="n">${num(p.avail)}</td><td class="n">${num(p.onHand)}</td></tr></tfoot>` })}
      <dl class="kv" style="margin-top:14px"><dt>Reserved on orders</dt><dd>${num(p.alloc)}</dd><dt>On order (PO confirmed)</dt><dd>${num(p.onOrder)}</dd><dt>In transit (PO shipped)</dt><dd>${num(p.inTransit)}</dd><dt>Cover</dt><dd>${alloc ? "allocation" : p.rate > 0 ? num(p.cover, 1) + " weeks at " + num(p.rate, 1) + " /week" : "no sale"}</dd></dl></div>
    <div><div class="card"><h3>Supplier & reorder</h3><dl class="kv"><dt>Domain</dt><dd>${p.brand ? `<a href="#/domain/${encodeURIComponent(p.brand)}">${esc(p.brand)}</a>` : "—"}</dd><dt>Supplier code</dt><dd class="mono">${esc(p.sku.split("-").pop())}</dd><dt>Average cost</dt><dd>${money(p.cost, 2)}</dd><dt>Case size</dt><dd>${cs}</dd>
      <dt>Suggested reorder</dt><dd>${alloc ? "— (allocation)" : need ? `<b>${num(need)} btl</b> (${num(need / cs, 1)} cases)` : "none"}</dd></dl>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn pri" data-act="addToPO" data-sku="${esc(sku)}" data-q="${need || cs}">Add ${num(need || cs)} btl to a PO</button></div></div>
    <div class="card"><h3>Purchase orders for this wine</h3>${pos.map(po => { const l = po.lines.find(x => x.sku === sku); return `<div class="list-row"><a class="grow" href="#/po/${po.id}">${po.id} · ${esc(po.supplier)}<div class="small muted">${fmtD(po.date)} · ${num(l.qty)} btl at ${po.currency || "EUR"} ${num(l.cost, 2)}</div></a>${badge(po.status, po.status === "Received" ? "g" : "b")}</div>`; }).join("") || `<div class="muted small">No PO created here for this wine.${p.incoming ? " The incoming bottles come from the Cin7 snapshot." : ""}</div>`}
      ${products.filter(x => x.from === sku || p.from === x.sku).map(x => `<div class="list-row"><span class="grow">Vintage link: ${plink(x.sku)}</span></div>`).join("")}</div></div></div>`;
  if (u.tab === "movements") body = `<div class="card">${histTable("p-m-" + sku, hist)}</div>`;
  if (u.tab === "customers") body = `<div class="card">${table("p-c-" + sku, [{ k: "c", l: "Customer", f: x => clink(x.c) }, { k: "qty", l: "Bottles", n: 1 }, { k: "n", l: "Orders", n: 1 }, { k: "last", l: "Last", f: x => fmtD(x.last) }, { k: "price", l: "Last price", n: 1, f: x => money(x.price, 2) },
      { k: "a", l: "", sort: false, f: x => `<button class="btn sm" data-act="custQuoteSku" data-c="${esc(x.c)}" data-sku="${esc(sku)}">+ Order</button>` }], custs, { sort: "qty", dir: -1, empty: "Nobody bought it in Nov–Dec." })}</div>`;
  if (u.tab === "pricing") body = `<div class="grid g2"><div class="card"><h3>Price list</h3><table class="t"><thead><tr><th>Tier</th><th class="n">Price excl. GST</th><th class="n">incl. GST</th><th class="n">Margin</th></tr></thead><tbody>
      <tr><td>Wholesale</td><td class="n">${money(p.ws, 2)}</td><td class="n">${money(p.ws * 1.09, 2)}</td><td class="n">${mg(p.ws)}</td></tr><tr><td>Retail</td><td class="n">${money(p.rt, 2)}</td><td class="n">${money(p.rt * 1.09, 2)}</td><td class="n">${mg(p.rt)}</td></tr>
      <tr><td>MSP (min. selling price)</td><td class="n"><input class="q w" type="number" step="0.01" value="${m.msp ?? ""}" data-in="pmeta" data-sku="${esc(sku)}" data-f="msp" placeholder="—"></td><td class="n">${m.msp ? money(m.msp * 1.09, 2) : ""}</td><td class="n">${mg(+m.msp)}</td></tr>
      <tr><td>Average cost</td><td class="n">${money(p.cost, 2)}</td><td></td><td></td></tr></tbody></table><p class="small muted">Prices from Cin7 (SGD). MSP is kept here.</p></div>
    <div class="card"><h3>Prices actually charged (Nov–Dec)</h3>${custs.length ? `<dl class="kv"><dt>Lowest</dt><dd>${money(Math.min(...hist.map(h => h.price)), 2)}</dd><dt>Highest</dt><dd>${money(Math.max(...hist.map(h => h.price)), 2)}</dd><dt>Average</dt><dd>${money(sum(hist, h => h.price * h.qty) / Math.max(1, sum(hist, h => h.qty)), 2)}</dd></dl>` : `<div class="muted">No sale.</div>`}
      ${custs.slice(0, 8).map(x => `<div class="list-row"><span class="grow">${clink(x.c)}</span><b>${money(x.price, 2)}</b></div>`).join("")}</div></div>`;
  if (u.tab === "attributes") { const f = (k, l, ph = "", type = "text", cls = "") => `<label class="${cls}">${l}${draftTag(m, k)}<input type="${type}" value="${esc(m[k] ?? "")}" placeholder="${esc(ph)}" data-in="pmeta" data-sku="${esc(sku)}" data-f="${k}"${type === "number" ? ' step="any"' : ""}></label>`;
    const ta = (k, l, ph, rows = 3) => `<label class="full">${l}${draftTag(m, k)}<textarea rows="${rows}" data-in="pmeta" data-sku="${esc(sku)}" data-f="${k}" placeholder="${esc(ph)}">${esc(m[k] || "")}</textarea></label>`;
    const cuvDef = b2bNames(p)[1], [rg, ar] = regionOf(p), sc = Array.isArray(m.scores) ? m.scores : [], vis = b2bVis(p), img = wineImg(sku);
    body = `<div class="grid g21"><div class="card"><h3>Wine page<span class="r"><span class="chk ${vis ? "on" : ""}" data-act="b2bVis" data-sku="${esc(sku)}">${vis ? "✓" : ""}</span> <span class="small">On the B2B portal</span></span></h3>
      <div class="form g3f">${f("cuvee", "Cuvée", cuvDef)}${f("appellation", "Appellation", "e.g. Saint-Aubin 1er Cru")}${f("grape", "Grape(s)", "e.g. Chardonnay")}
        <label>Colour<select data-in="pmeta" data-sku="${esc(sku)}" data-f="colour"><option value="">${esc(colourOf(p) || "—")} (from Cin7)</option>${COLOURS_LIST.map(c => `<option ${m.colour === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
        ${f("alcohol", "Alcohol %", "e.g. 13.5", "number")}${f("case_size", "Bottles per case", String(cs), "number")}
        ${f("region", "Region (portal)", rg || "")}${f("area", "Area", ar || "e.g. Morey-Saint-Denis")}${f("rating", "Headline rating", "e.g. 95")}
        ${f("food_pairing", "Food pairing", "e.g. roast duck, mushroom risotto", "text", "full")}${ta("tasting_note", "Tasting note", "Short, for clients", 4)}</div>
      <h3 style="margin-top:18px">Critic scores${draftTag(m, "scores")}</h3>${sc.length ? `<div class="scores">${sc.map((s, i) => `<input placeholder="Critic, e.g. Jasper Morris" value="${esc(s.critic || "")}" data-in="pmScore" data-sku="${esc(sku)}" data-i="${i}" data-c="critic"><input placeholder="Score" value="${esc(s.score || "")}" data-in="pmScore" data-sku="${esc(sku)}" data-i="${i}" data-c="score"><button class="btn sm" data-act="pmScoreDel" data-sku="${esc(sku)}" data-i="${i}" title="Remove">×</button>`).join("")}</div>` : `<div class="small muted">No score yet.</div>`}
      <button class="btn sm" style="margin-top:8px" data-act="pmScoreAdd" data-sku="${esc(sku)}">+ Add a score</button>
      <p class="small muted" style="margin-bottom:0">Stored in Compass and published to the B2B portal (automatically, while signed in). The Cin7 fields (name, prices, stock) are read-only here.</p></div>
    <div><div class="card"><h3>Photo</h3><div class="pimg">${img ? `<div><img class="ph wine" src="${esc(img)}" alt="">${srcLinks(m, "image")}</div>` : `<div class="ph wine"></div>`}<div class="form grow" style="grid-template-columns:1fr">${f("image", "Image URL", "https://…", "url")}
        <label class="btn sm" style="justify-self:start">Upload…<input type="file" accept="image/*" data-in="b2bPhoto" data-sku="${esc(sku)}" style="display:none"></label></div></div></div>
      <div class="card"><h3>Internal</h3><div class="form" style="grid-template-columns:1fr 1fr">${f("barcode", "Barcode (EAN)")}${f("hs", "HS code", "2204.21")}${f("nextAlloc", "Next allocation", "e.g. March 2027")}${f("drink", "Drinking window", "2027–2035")}
        <label class="full">Selling notes (not published)<textarea rows="3" data-in="pmeta" data-sku="${esc(sku)}" data-f="notes">${esc(m.notes || "")}</textarea></label></div></div></div></div>`; }
  return `<div class="crumb"><a href="#/products">Products</a> › ${p.brand ? `<a href="#/domain/${encodeURIComponent(p.brand)}">${esc(p.brand)}</a> › ` : ""}${esc(p.sku)}</div>
    <div class="hero">${wineImg(sku) ? `<div class="pic" style="background:#fff"><img src="${esc(wineImg(sku))}" alt="" style="max-width:100%;max-height:100%;object-fit:contain"></div>` : `<div class="pic ${picCls(p)}">${esc(vintOf(p).slice(2) || "NV")}</div>`}<div><h1>${esc(p.name)}</h1>
      <div class="meta"><span class="tag mono">${esc(p.sku)}</span>${statusBadge(p.status)}${p.isNew ? badge("created here", "au") : ""}${p.cat ? `<span class="tag">${esc(p.cat)}</span>` : ""}${p.region ? `<span class="tag">${esc(p.region)}</span>` : ""}${p.size ? `<span class="tag">${esc(p.size)} cl</span>` : ""}<span class="tag">WS ${money(p.ws, 2)}</span></div></div>
      <div class="act"><button class="btn" data-act="newVint" data-sku="${esc(sku)}">New vintage</button><button class="btn" data-act="addToPO" data-sku="${esc(sku)}" data-q="${need || cs}">Add to PO</button><button class="btn pri" data-act="quoteSku" data-sku="${esc(sku)}">+ Order</button></div></div>` + tabs("p-" + sku, T) + body;
};
const histTable = (id, rows, compact) => table(id, [{ k: "date", l: "Date", f: h => fmtD(h.date) }, { k: "so", l: "Order", f: h => `<a href="#/doc/${encodeURIComponent(h.id || h.so)}">${esc(h.so)}</a>` }, { k: "customer", l: "Customer", f: h => clink(h.customer) },
  { k: "qty", l: "Qty", n: 1 }, { k: "price", l: "Price", n: 1, f: h => money(h.price, 2) + (h.disc ? ` <span class="small muted">−${h.disc}%</span>` : "") }], rows, { sort: compact ? null : "date", dir: -1, all: compact, nopager: compact, empty: "No sale in Nov–Dec." });
function suggestQty(p) { if (isAlloc(p) || !p.isWine || p.rate <= 0) return 0; const want = p.rate * (settings.targetWeeks + settings.leadWeeks) - p.avail - p.incoming; if (want <= 0 || p.cover >= settings.targetWeeks) return 0; const cs = caseSizeOf(p); return Math.ceil(want / cs) * cs; }

/* ---------- DOMAINS ---------- */
const DOM_F = { all: () => true, alloc: d => d.alloc, free: d => !d.alloc, b2b: d => d.b2b > 0, todo: d => d.b2b > 0 && d.sc < 9 };
const DOM_COLS = [
  { k: "vis", l: "Portal", s: d => d.pr.b2b_visible ? 1 : 0, f: d => `<span class="chk ${d.pr.b2b_visible ? "on" : ""}" data-act="prodVis" data-d="${esc(d.name)}" title="Producer page shown on the portal">${d.pr.b2b_visible ? "✓" : ""}</span>` },
  { k: "img", l: "Photo", s: d => d.pr.image ? 1 : 0, f: d => d.pr.image ? `<img src="${esc(d.pr.image)}" alt="" loading="lazy" style="height:26px;width:40px;object-fit:cover;border-radius:4px;vertical-align:middle">` : "" },
  { k: "name", l: "Domain", f: d => `<a href="#/domain/${encodeURIComponent(d.name)}" class="b">${esc(d.name)}</a>${d.alloc ? " " + badge("allocation", "au") : ""}<div class="small muted">${esc(d.pr.tagline || d.region || "")}</div>` },
  { k: "region", l: "Region" }, { k: "code", l: "Code", off: true, f: d => `<span class="mono">${esc(d.code)}</span>` },
  { k: "n", l: "Wines", n: 1, s: d => d.ps.length, f: d => d.ps.length }, { k: "b2b", l: "On portal", n: 1, f: d => d.b2b ? num(d.b2b) : `<span class="muted">0</span>` },
  { k: "st", l: "Available", n: 1, s: d => sum(d.ps, p => p.avail), f: d => num(sum(d.ps, p => p.avail)) }, { k: "sold", l: "Sold Nov–Dec", n: 1, s: d => sum(d.ps, p => p.sold), f: d => num(sum(d.ps, p => p.sold)) },
  { k: "crit", l: "To reorder", n: 1, s: d => d.ps.filter(PF.reorder).length, f: d => d.ps.filter(PF.reorder).length || "" },
  { k: "next", l: "Next allocation", off: true, s: d => ALLOCK.get(d.name).next || "", f: d => d.alloc ? esc(ALLOCK.get(d.name).next || "—") : "" },
  { k: "sc", l: "Producer page", f: d => pfill(d.sc) },
  { k: "gal", l: "galiena.sg", off: true, s: d => d.pr.galiena_url ? 1 : 0, f: d => d.pr.galiena_url ? `<a href="${esc(d.pr.galiena_url)}" target="_blank" rel="noopener">page ↗</a>` : "" }];
const domDefs = rows => [{ k: "q", l: "Search", type: "text", pick: "sup", ph: "Domain, region, code…", get: d => d.name + " " + d.region + " " + d.code },
  { k: "kind", l: "Supply", type: "sel", opts: [["alloc", "Allocation"], ["free", "Replenishable"]], get: d => d.alloc ? "alloc" : "free" },
  { k: "portal", l: "Portal", type: "sel", opts: [["yes", "On the portal"], ["no", "Not on the portal"]], get: d => d.b2b > 0 ? "yes" : "no" },
  { k: "page", l: "Producer page", type: "sel", opts: [["todo", "To complete"]], get: d => DOM_F.todo(d) ? "todo" : "" },
  { k: "region", l: "Region", type: "sel", opts: [...new Set(rows.map(d => d.region).filter(Boolean))].sort(), get: d => d.region },
  { k: "st", l: "Available", type: "range", get: d => sum(d.ps, p => p.avail) }, { k: "sold", l: "Sold Nov–Dec", type: "range", get: d => sum(d.ps, p => p.sold) }];
const DOM_VIEWS = [{ n: "All domains", flt: {} }, { n: "Allocation", flt: { kind: "alloc" } }, { n: "Replenishable", flt: { kind: "free" } }, { n: "On the portal", flt: { portal: "yes" } }, { n: "Page to complete", flt: { page: "todo" } }];
V.domains = () => {
  const imp = store.get("site_import", null);
  const all = DOMAINS().map(d => Object.assign(d, { pr: producerOf(d.name), b2b: d.ps.filter(b2bVis).length, sc: prodScore(d.name) }));
  const defs = domDefs(all), ds = listFilter("domains", defs, all);
  return ph("Domains & allocations", "Every domain Galiena represents, with its producer page for the B2B portal. Open a domain for its profile, photos, wines, allocation setting and POs. The web import fills <b>empty fields only</b>, never your edits.",
    `<button class="btn pri" data-act="supNew">+ New supplier/producer</button>${webSources().length ? `<button class="btn" data-act="siteImport">Import web data</button>` : ""}<label class="btn">Import JSON files…<input type="file" accept=".json,application/json" multiple data-in="siteFiles" style="display:none"></label>`, "Stock") +
    listBar("domains", defs, DOM_VIEWS) +
    `<div class="small muted" style="margin:0 0 8px">${plural(ds.length, "domain")}${imp ? ` · web data imported ${fmtDs(imp.at)}` : ""}</div>` +
    `<div class="card">${table("dom", listCols("domains", DOM_COLS), ds, { sort: "sold", dir: -1, href: d => "#/domain/" + encodeURIComponent(d.name), empty: "No domain here." })}</div>`;
};
V.domain = name => {
  const d = DOMAINS().find(x => x.name === name); if (!d) return ph("Domain not found");
  const o = ALLOCK.get(name), pos = PO.all().filter(p => p.supplier === name);
  const tv = "dt-" + name, u = ui(tv, { tab: "profile" });
  return `<div class="crumb"><a href="#/domains">Domains</a> › ${esc(name)}</div><div class="hero"><div class="pic">${esc(initials(name))}</div><div><h1>${esc(name)}</h1><div class="meta">${d.alloc ? badge("Allocation", "au") : badge("Replenishable", "g")}<span class="tag">${esc(d.region || "—")}</span><span class="tag mono">${esc(d.code)}</span><span class="tag">${plural(d.ps.length, "wine")}</span><span class="tag">page ${prodScore(name)}/${PROD_FIELDS.length}</span></div></div>
      <div class="act"><button class="btn" data-act="newProd" data-dom="${esc(name)}">+ New wine</button><button class="btn pri" data-act="poNewFor" data-s="${esc(name)}">+ New PO</button></div></div>` + tabs(tv, [["profile", "Producer page"], ["photos", "Photo & logo"], ["wines", "Wines", d.ps.length], ["supply", "Allocation & POs"]]) +
    (u.tab === "wines" ? `<div class="card"><h3>Wines</h3>${table("d-" + name, [{ k: "name", l: "Wine", f: p => plink(p.sku) + `<div class="small muted">${esc(p.sku)}</div>` }, { k: "avail", l: "Avail.", n: 1, f: p => num(p.avail) }, { k: "incoming", l: "Incoming", n: 1, f: p => p.incoming ? num(p.incoming) : "" },
      { k: "rate", l: "/week", n: 1, f: p => p.rate ? num(p.rate, 1) : "" }, { k: "status", l: "Status", f: p => statusBadge(p.status) }, { k: "a", l: "", sort: false, f: p => `<button class="btn sm" data-act="newVint" data-sku="${esc(p.sku)}">New vintage</button>` }], d.ps, { sort: "rate", dir: -1 })}</div>
      `
    : u.tab === "supply" ? `<div class="grid g2"><div class="card"><h3>Allocation</h3><div><span class="chk ${d.alloc ? "on" : ""}" data-act="domAlloc" data-d="${esc(name)}">${d.alloc ? "✓" : ""}</span> This domain is on allocation</div>
        <div class="form" style="grid-template-columns:1fr;margin-top:12px"><label>Next allocation / release<input value="${esc(o.next || "")}" data-in="allocField" data-d="${esc(name)}" data-f="next" placeholder="e.g. March 2027 — 2024 vintage"></label>
        <label>Allocation notes<textarea rows="3" data-in="allocField" data-d="${esc(name)}" data-f="note" placeholder="e.g. 120 btl / year, offer to Odette and Les Amis first">${esc(o.note || "")}</textarea></label></div></div>
      <div><div class="card"><h3>Order terms</h3><div class="form">
        <label class="full">Order e-mail<input type="email" value="${esc(o.email || "")}" data-in="allocField" data-d="${esc(name)}" data-f="email" placeholder="orders@…"></label>
        ${[["currency", "Currency", ["EUR", "SGD", "USD", "GBP", "CHF"]], ["incoterm", "Incoterm", ["EXW", "FCA", "FOB", "CIF", "DAP", "DDP"]]].map(([k, l, opts]) => `<label>${l}<select data-in="allocField" data-d="${esc(name)}" data-f="${k}">${opts.map(x => `<option ${supTerms(name)[k] === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>`).join("")}</div>
        <p class="small muted" style="margin-bottom:0">Used for every new PO to this supplier.</p></div>
      <div class="card"><h3>Purchase orders</h3>${pos.map(p => `<div class="list-row"><a class="grow" href="#/po/${p.id}">${p.id} · ${fmtD(p.date)}</a>${badge(p.status, p.status === "Received" ? "g" : "b")}</div>`).join("") || `<div class="small muted">None yet.</div>`}</div></div></div></div>`
    : producerCard(name, u.tab));
};

/* ---------- PRODUCER PAGES ---------- */
/* "_draft": fields filled from an AI draft source; "_src" / "_note": where an imported image comes from. Edit a field → its tag and source go. */
const draftTag = (o, k) => (o && Array.isArray(o._draft) && o._draft.includes(k)) ? ` <span class="badge au" title="Filled from an AI draft: check and edit it">Draft (AI)</span>` : "";
function undraft(o, k) { const r = {}; if (Array.isArray(o._draft) && o._draft.includes(k)) r._draft = o._draft.filter(x => x !== k);
  if (o._src && o._src[k]) { r._src = Object.assign({}, o._src); delete r._src[k]; } if (o._note && o._note[k]) { r._note = Object.assign({}, o._note); delete r._note[k]; } return r; }
const srcLinks = (o, k) => { const u = (o && o._src && o._src[k]) || [], n = o && o._note && o._note[k];
  return u.length || n ? `<div class="small srcl">${u.map((x, i) => `<a href="${esc(x)}" target="_blank" rel="noopener">Source${u.length > 1 ? " " + (i + 1) : ""} ↗</a>`).join(" · ")}${n ? `<div class="muted">${esc(n)}</div>` : ""}</div>` : ""; };
const FARMING = ["Organic (certified)", "Organic (practising)", "Biodynamic (certified)", "Biodynamic (practising)", "Sustainable", "Conventional"];
const pfill = n => { const t = PROD_FIELDS.length; return `<div class="pfill"><div class="bar ${n < 5 ? "r" : n < 9 ? "a" : ""}"><i style="width:${Math.round(n / t * 100)}%"></i></div><span class="small nw">${n}/${t}</span></div>`; };
function producerCard(name, part) {
  const pr = producerOf(name), own = pr.own, d = pr.def, n = prodScore(name), dn = esc(name);
  const dr = k => draftTag(own, k);
  const pf = (k, l, ph = "", type = "text", cls = "") => `<label class="${cls}">${l}${dr(k)}<input type="${type}" value="${esc(own[k] ?? "")}" placeholder="${esc(ph)}" data-in="prodField" data-d="${dn}" data-f="${k}"${type === "number" ? ' step="any"' : ""}></label>`;
  const pic = (k, l, cls) => `<div class="pimg stack" style="margin-bottom:14px">${pr[k] ? `<img class="ph ${cls}" src="${esc(pr[k])}" alt="">` : `<div class="ph ${cls}"></div>`}${srcLinks(own, k)}<div class="form grow" style="grid-template-columns:1fr">${pf(k, l + " URL", "https://…", "url")}
    <label class="btn sm" style="justify-self:start">Upload ${l.toLowerCase()}…<input type="file" accept="image/*" data-in="prodImg" data-d="${dn}" data-k="${k}" style="display:none"></label></div></div>`;
  const def = (k, ex) => d[k] ? d[k] + " (from the wines)" : ex;
  return `<div class="card"><h3>Producer page · B2B portal<span class="r"><span class="small muted">${n}/${PROD_FIELDS.length} filled · id <span class="mono">${esc(pr.id)}</span></span>&nbsp;&nbsp;<span class="chk ${pr.b2b_visible ? "on" : ""}" data-act="prodVis" data-d="${dn}">${pr.b2b_visible ? "✓" : ""}</span> <span class="small">Shown on the portal</span></span></h3>
    ${part === "photos" ? `<div class="grid g2"><div>${pic("image", "Photo", "")}</div><div>${pic("logo", "Logo", "logo")}</div></div>
    <p class="small muted" style="margin:0">Uploads go to the portal's media bucket (producers/${esc(pr.id)}…) and need the B2B sign-in; a public URL works too. Saved as you type and published automatically.</p>`
    : `<div class="form g3f">${pf("country", "Country", def("country", "e.g. France"))}${pf("region", "Region", def("region", "e.g. Burgundy"))}${pf("area", "Area / village", def("area", "e.g. Morey-Saint-Denis"))}
      ${pf("tagline", "Tagline", "One line, e.g. Benchmark Morey-Saint-Denis since 1968", "text", "full")}
      <label class="full">Description${dr("description")}<textarea rows="7" data-in="prodField" data-d="${dn}" data-f="description" placeholder="Plain text. Leave an empty line between paragraphs.">${esc(own.description || "")}</textarea></label>
      <label>Farming${dr("farming")}<input list="farmList" value="${esc(own.farming || "")}" data-in="prodField" data-d="${dn}" data-f="farming" placeholder="e.g. Organic (certified)"></label>${pf("hectares", "Hectares", "e.g. 15.5", "number")}${pf("founded", "Founded", "e.g. 1968", "number")}
      ${pf("winemaker", "Winemaker")}${pf("website_url", "Producer website", "https://…", "url")}${pf("galiena_url", "Page on galiena.sg", "https://galiena.sg/…", "url")}</div>`}
    <datalist id="farmList">${FARMING.map(f => `<option value="${esc(f)}">`).join("")}</datalist></div>`;
}
V.producers = () => V.domains(); /* old links */
/* web data import: galiena.sg (data/galiena-site), then images, then descriptions (data/enrich). Fills empty fields only.
   Fields filled from a "draft": true entry are listed in _draft (tag "Draft (AI)" until edited); image sources in _src, photo notes in _note.
   These "_" keys stay in Compass: the payload only picks the contract fields. */
const WEB_ORDER = n => /^(producers|wines)\.json$/i.test(n) ? 0 : /^images/i.test(n) ? 1 : /^descriptions/i.test(n) ? 2 : 3;
function webSources() {
  const s = DB.SITE || {}, e = DB.ENRICH || {}, L = [];
  if (s.producers || s.wines) L.push({ label: "galiena.sg", prods: s.producers || [], wines: s.wines || [] });
  if (e["images-producers"] || e["images-wines"]) L.push({ label: "images", prods: e["images-producers"] || [], wines: e["images-wines"] || [] });
  if (e["descriptions-producers"] || e["descriptions-wines"]) L.push({ label: "descriptions", prods: e["descriptions-producers"] || [], wines: e["descriptions-wines"] || [] });
  return L;
}
function siteImport(sources, src) {
  const doms = DOMAINS().map(d => d.name), byNorm = Object.fromEntries(doms.map(n => [norm(n), n]));
  const S = { at: new Date().toISOString(), src, fields: 0, wineFields: 0, drafts: 0, fuzzy: new Set(), none: new Set(), unknown: new Set(), wineUnknown: 0, pages: new Set(), winesT: new Set(), by: {}, per: [] };
  const val = v => v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length) ? null : typeof v === "string" ? v.trim() : v;
  const urls = a => (Array.isArray(a) ? a : []).filter(u => typeof u === "string" && /^https?:\/\//.test(u));
  const o = PRODS.all(), pm = PMETA.all();
  sources.forEach(src => { const before = S.fields + S.wineFields;
    (src.prods || []).forEach(x => { const want = x.compass_name; if (!want || x.match === "none") { S.none.add(x.name_site || "?"); return; }
      const name = doms.includes(want) ? want : byNorm[norm(want)]; if (!name) { S.unknown.add(want); return; }
      if (x.match === "fuzzy") S.fuzzy.add(`${x.name_site} → ${name}`);
      const m = o[name] ||= {}, d = producerDefaults(name), draft = x.draft === true, su = urls(x.source_urls);
      const fill = (k, v, keepDefault) => { v = val(v); if (v == null) return; if (m[k] != null && m[k] !== "") return; if (keepDefault && d[k]) return; m[k] = v; S.fields++; S.pages.add(name); S.by[k] = (S.by[k] || 0) + 1;
        if (draft) { m._draft = [...new Set((m._draft || []).concat(k))]; S.drafts++; }
        if ((k === "image" || k === "logo") && su.length) m._src = Object.assign({}, m._src, { [k]: su }); };
      fill("country", x.country, true); fill("region", x.region, true); fill("area", x.area);
      ["tagline", "description", "farming", "hectares", "founded", "winemaker", "website_url", "galiena_url"].forEach(k => fill(k, x[k])); fill("image", x.image_url); fill("logo", x.logo_url); });
    (src.wines || []).forEach(w => { const sku = w.compass_sku; if (!sku || !PM[sku]) { S.wineUnknown++; return; } const m = pm[sku] ||= {}, draft = w.draft === true, su = urls(w.source_urls);
      const fill = (k, v, alias) => { v = val(v); if (v == null) return; const cur = m[k] ?? (alias ? m[alias] : null); if (cur != null && cur !== "" && !(Array.isArray(cur) && !cur.length)) return;
        m[k] = v; if (alias) m[alias] = v; S.wineFields++; S.winesT.add(sku); S.by["wine " + k] = (S.by["wine " + k] || 0) + 1;
        if (draft) { m._draft = [...new Set((m._draft || []).concat(k))]; S.drafts++; }
        if (k === "image") { if (su.length) m._src = Object.assign({}, m._src, { image: su }); if (val(w.note)) m._note = Object.assign({}, m._note, { image: w.note.trim() }); } };
      fill("grape", w.grape, "grapes"); fill("appellation", w.appellation); fill("alcohol", w.alcohol == null || w.alcohol === "" || isNaN(+w.alcohol) ? null : +w.alcohol); fill("tasting_note", w.tasting_note);
      fill("food_pairing", w.food_pairing); fill("scores", Array.isArray(w.scores) ? w.scores.map(s => typeof s === "string" ? { critic: "", score: s } : { critic: String(s.critic || ""), score: String(s.score ?? "") }) : null);
      fill("image", w.image_url, "img"); fill("galiena_url", w.galiena_url); });
    S.per.push(`${src.label}: ${plural(S.fields + S.wineFields - before, "field")}`); });
  store.set("producers", o); store.set("pmeta", pm); store.set("site_import", { at: S.at, src, fields: S.fields + S.wineFields, drafts: S.drafts });
  const li = a => a.length ? `<div class="small" style="max-height:120px;overflow:auto">${a.map(esc).join("<br>")}</div>` : `<span class="muted">none</span>`;
  modal("Web data import", `<p><b>${plural(S.fields, "field")}</b> filled on ${plural(S.pages.size, "producer page")} and <b>${plural(S.wineFields, "field")}</b> on ${plural(S.winesT.size, "wine")}${S.drafts ? ` · ${plural(S.drafts, "field")} marked <span class="badge au">Draft (AI)</span>` : ""}.</p>
    <p class="small muted">${esc(S.per.join(" · "))}${S.wineUnknown ? ` · ${plural(S.wineUnknown, "wine")} with no Compass SKU skipped` : ""}</p>
    <dl class="kv">${Object.entries(S.by).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${num(v)}</dd>`).join("") || "<dt>—</dt><dd>nothing to fill: every field was already filled</dd>"}</dl>
    <div class="grid g2" style="margin-top:12px"><div><h3>Fuzzy matches — please check</h3>${li([...S.fuzzy])}</div><div><h3>Not matched</h3>${li([...S.none].concat([...S.unknown].map(x => x + " (unknown domain)")))}</div></div>
    <p class="small muted">Fields you had already filled were left as they were. Country and region are only filled where the wines give none. Draft texts are published as normal text; the tag goes away when you edit the field.</p>`, `<button class="btn pri" data-act="closeModal">OK</button>`, true);
  rerender();
}

/* ---------- product creation ---------- */
function prodModal(pre = {}, ctx = "") {
  const doms = [...new Set(products.map(p => p.brand).filter(Boolean))].sort();
  modal(pre.from ? "New vintage" : "New product", `${pre.from ? `<div class="notice info">Copied from <b>${esc(pname(pre.from))}</b> — prices and cost carried over, check them.</div>` : ""}
    <div class="form g3f"><label class="full">Name<input id="npName" value="${esc(pre.name || "")}" placeholder="Domaine X Appellation &quot;Cuvée&quot; 2024"></label>
    <label>Domain<input id="npBrand" data-pick="sup" autocomplete="off" value="${esc(pre.brand || "")}"></label><label>Category<select id="npCat">${["Red", "White", "Sparkling", "Rose", "Sweet", "Spirits", "Accessories"].map(c => `<option ${pre.cat === c ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label>Region<input id="npReg" value="${esc(pre.region || "")}"></label><label>Vintage<input id="npVint" value="${esc(pre.vint || "")}" placeholder="2024 or NV"></label><label>Size (cl)<input id="npSize" type="number" value="${esc(pre.size || 75)}"></label>
    <label>Supplier code<input id="npCode" value="${esc(pre.code || (pre.from ? pre.from.split("-").pop() : ""))}" placeholder="e.g. LAM"></label>
    <label>Cost<input id="npCost" type="number" step="0.01" value="${esc(pre.cost ?? "")}"></label><label>Wholesale (SGD)<input id="npWs" type="number" step="0.01" value="${esc(pre.ws ?? "")}"></label><label>Retail (SGD)<input id="npRt" type="number" step="0.01" value="${esc(pre.rt ?? "")}"></label>
    <label class="full">SKU<input id="npSku" value="${esc(pre.sku || "")}" placeholder="generated from colour, vintage and supplier code"></label></div><p class="small muted">Created here with no stock. Export the Cin7 product file (Purchase Orders → New products) to add it in Cin7.</p>`,
    `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="prodSave" data-ctx="${esc(ctx)}" data-from="${esc(pre.from || "")}">Create product</button>`, true);
}
function readProdForm() {
  const o = { name: $("#npName").value.trim(), brand: $("#npBrand").value.trim(), cat: $("#npCat").value, region: $("#npReg").value.trim(), vint: $("#npVint").value.trim(), size: $("#npSize").value, colour: $("#npCat").value.toUpperCase(),
    cost: +$("#npCost").value || 0, ws: +$("#npWs").value || 0, rt: +$("#npRt").value || 0, created: today(), by: settings.me };
  o.sku = $("#npSku").value.trim() || makeSku({ fmt: +o.size >= 150 ? "M" : "B", colour: o.cat, vint: o.vint, code: $("#npCode").value.trim() || (o.brand.replace(/^(domaine|chateau|maison|champagne)\s+/i, "").replace(/[^A-Za-z]/g, "").slice(0, 3) || "NEW") });
  return o;
}

Object.assign(ACT, {
  stockCsv() { saveFile("galiena-products.csv", csv([["SKU", "Wine", "Domain", "Category", "Region", "Vintage", "Available", "On hand", "Incoming", `Sold ${NW}w`, "Per week", "Cover (weeks)", "Status", "Wholesale", "Retail", "Cost"],
    ...products.map(p => [p.sku, p.name, p.brand, p.cat, p.region, p.vint, p.avail, p.onHand, p.incoming, p.sold, p.rate.toFixed(1), p.rate > 0 && p.cover !== Infinity ? p.cover.toFixed(1) : "", p.status, p.ws, p.rt, p.cost])])); },
  newProd(el) { prodModal({ brand: el?.dataset?.dom || "" }); },
  newVint(el) { const p = PM[el.dataset.sku]; const v = String((+vintOf(p) || 2023) + 1); prodModal(nextVintage(p, v), el.dataset.ctx || ""); },
  prodSave(el) { const o = readProdForm(); if (!o.name) { toast("Give it a name"); return; } if (PM[o.sku]) { toast("This SKU already exists"); return; } if (el.dataset.from) o.from = el.dataset.from;
    const p = addProduct(o); closeModal(); toast("Product " + p.sku + " created");
    if (PROD_CB.fn) { const f = PROD_CB.fn; PROD_CB.fn = null; f(p); } else location.hash = "#/product/" + encodeURIComponent(p.sku); },
  prodAlloc(el) { const p = PM[el.dataset.sku]; PMETA.set(p.sku, { alloc: !isAlloc(p) }); refreshStatus(); rerender(); },
  domAlloc(el) { const n = el.dataset.d; ALLOCK.set(n, { on: !domainAlloc(n) }); refreshStatus(); rerender(); },
  quoteSku(el) { modal("Order this wine", `<div class="form" style="grid-template-columns:1fr"><label>Customer<input id="qsC" data-pick="cust" autocomplete="off"></label></div>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" data-act="quoteSkuGo" data-sku="${esc(el.dataset.sku)}">Create order</button>`); },
  prodVis(el) { const n = el.dataset.d; PRODS.set(n, { b2b_visible: !producerOf(n).b2b_visible }); rerender(); },
  siteImport() { const L = webSources(); siteImport(L, "bundled: " + L.map(s => s.label).join(", ")); },
  pmScoreAdd(el) { const sku = el.dataset.sku, sc = (PMETA.get(sku).scores || []).concat([{ critic: "", score: "" }]); PMETA.set(sku, { scores: sc }); rerender(); },
  pmScoreDel(el) { const sku = el.dataset.sku, sc = (PMETA.get(sku).scores || []).slice(); sc.splice(+el.dataset.i, 1); PMETA.set(sku, { scores: sc }); rerender(); },
  quoteSkuGo(el) { const c = resolveCust($("#qsC").value); if (!CM[c]) { toast("Choose a customer"); return; } closeModal(); quoteFor(c, [{ sku: el.dataset.sku }]); },
});
const PROD_CB = { fn: null };
Object.assign(INP, {
  pmeta(el) { const f = el.dataset.f, v = ["msp", "alcohol", "case_size", "caseSize"].includes(f) ? (el.value === "" ? null : +el.value) : el.value, o = { [f]: v };
    if (PM_ALIAS[f]) o[PM_ALIAS[f]] = v; Object.assign(o, undraft(PMETA.get(el.dataset.sku), f)); PMETA.set(el.dataset.sku, o); if (["msp", "case_size", "caseSize", "colour", "image"].includes(f)) rerender(); },
  pmScore(el) { const sku = el.dataset.sku, i = +el.dataset.i, sc = (PMETA.get(sku).scores || []).slice(); sc[i] = Object.assign({ critic: "", score: "" }, sc[i], { [el.dataset.c]: el.value.trim() }); PMETA.set(sku, Object.assign({ scores: sc }, undraft(PMETA.get(sku), "scores"))); },
  prodField(el) { const f = el.dataset.f, v = ["hectares", "founded"].includes(f) ? (el.value === "" ? null : +el.value) : el.value; PRODS.set(el.dataset.d, Object.assign({ [f]: v }, undraft(PRODS.get(el.dataset.d), f))); if (f === "image" || f === "logo") rerender(); },
  prodImg(el) { const f = el.files && el.files[0]; if (f) producerUpload(el.dataset.d, el.dataset.k, f); el.value = ""; },
  siteFiles(el) { const fs = Array.from(el.files || []); el.value = ""; if (!fs.length) return;
    Promise.all(fs.map(f => f.text().then(t => [f.name, JSON.parse(t)]))).then(list => {
      const L = list.sort((a, b) => WEB_ORDER(a[0]) - WEB_ORDER(b[0])).map(([n, j]) => { const a = Array.isArray(j) ? j : (j.producers || j.wines || []); if (!Array.isArray(a) || !a.length) return null;
        return a.some(x => x && "compass_sku" in x) || /wine/i.test(n) ? { label: n, wines: a } : { label: n, prods: a }; }).filter(Boolean);
      if (!L.length) { toast("No producer or wine found in these files"); return; }
      siteImport(L, fs.map(f => f.name).join(", ")); }).catch(e => toast("Not imported: " + e.message)); },
  allocField(el) { ALLOCK.set(el.dataset.d, { [el.dataset.f]: el.value }); },
});
LIVE.add("pmeta"); LIVE.add("allocField"); LIVE.add("pmScore"); LIVE.add("prodField");
