/* Compass online — sign-in, then load Compass from the table compass_state (sync/005_standalone.sql, admin only),
   run it, and save every change back. The hosted files hold no company data: all of it arrives after sign-in
   and is kept in memory only. build.py copies this file to web/compass/online.js. Nothing here talks to the real Cin7. */
"use strict";
(() => {
  const URL_ = "https://duecmtzeiafffrzvrwgo.supabase.co", KEY = "sb_publishable_dBBY55xULrzdruhtNSw7Kw_wN0xAK57", SCRIPTS = ["js/core.js", "js/pick.js", "js/list.js", "js/pdf.js", "js/sales.js", "js/customers.js", "js/stock.js", "js/buy.js", "js/ops.js", "js/pay.js", "js/boot.js", "js/b2b.js", "js/b2b-offers.js", "js/b2b-docs.js", "js/b2b-customer.js"], VER = "96592519";
  const SES = "compass_online_session", AIKEY = "compass_online_ai";
  const LWW = k => /^g3_b2b_(pub|profiles|sent_)/.test(k); /* sync bookkeeping: the last writer wins */
  const $id = id => document.getElementById(id);
  const mem = new Map(), revs = new Map(), sent = new Map(), dirty = new Set();
  let running = false, saving = false, conflict = false, failed = "", timer = 0;

  /* ---------- session ---------- */
  const readSes = () => { try { return JSON.parse(sessionStorage.getItem(SES) || "null"); } catch { return null; } };
  const keepSes = s => { try { if (s) sessionStorage.setItem(SES, JSON.stringify(s)); else sessionStorage.removeItem(SES); } catch { } };
  async function api(path, opt = {}, token) {
    const r = await fetch(URL_ + path, Object.assign({}, opt, { headers: Object.assign({ apikey: KEY, Authorization: "Bearer " + (token || KEY), "Content-Type": "application/json" }, opt.headers) }));
    const t = await r.text(), j = t ? JSON.parse(t) : null;
    if (!r.ok) { const e = new Error((j && (j.message || j.msg || j.error_description)) || "HTTP " + r.status); e.status = r.status; throw e; }
    return j;
  }
  async function fresh(s) {
    if (s.exp > Date.now() + 60000) return s;
    const j = await api("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: JSON.stringify({ refresh_token: s.refresh_token }) });
    return { access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + j.expires_in * 1000, email: s.email };
  }

  /* ---------- the app's storage: in memory, mirrored to compass_state ---------- */
  const clean = (k, raw) => { if (k !== "g3_settings") return raw; const o = JSON.parse(raw); delete o.sbSession; delete o.aiKey; return JSON.stringify(o); };
  function changed(k) { if (!running) return; dirty.add(k); schedule(); show(); }
  const LSmem = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem(k, v) {
      v = String(v); if (k === "g3__t") return;
      mem.set(k, v);
      if (k === "g3_settings") { /* the session and the AI key stay on this device */
        let o = {}; try { o = JSON.parse(v); } catch { }
        if (o.sbSession) keepSes(o.sbSession); else if (running) { keepSes(null); askSignIn("Session expired: sign in again. Your changes are kept."); }
        try { if (o.aiKey) localStorage.setItem(AIKEY, o.aiKey); else localStorage.removeItem(AIKEY); } catch { }
      }
      if (sent.get(k) !== clean(k, v)) changed(k);
    },
    removeItem(k) { if (mem.delete(k)) changed(k); },
    key: i => [...mem.keys()][i] ?? null,
    get length() { return mem.size; },
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(save, 1200); };
  async function saveOne(k) {
    const q = "/rest/v1/compass_state?key=eq." + encodeURIComponent(k), rev = revs.get(k);
    if (!mem.has(k)) { if (rev != null) await sb(q, { method: "DELETE", headers: { Prefer: "return=minimal" } }); revs.delete(k); sent.delete(k); return; }
    const text = clean(k, mem.get(k)); if (sent.get(k) === text) return;
    const value = JSON.parse(text); if (value === null) return;
    const row = { key: k, value, rev: (rev || 0) + 1, updated_at: new Date().toISOString() };
    if (LWW(k)) await sb("/rest/v1/compass_state?on_conflict=key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
    else if (rev == null) await sb("/rest/v1/compass_state", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) });
    else { /* only if nobody saved this key since we read it */
      const hit = await sb(q + "&rev=eq." + rev + "&select=rev", { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
      if (!hit || !hit.length) { const e = new Error("changed elsewhere"); e.status = 409; throw e; }
    }
    revs.set(k, row.rev); sent.set(k, text);
  }
  async function save() {
    if (saving || conflict || !running) return;
    saving = true; show();
    try {
      for (const k of [...dirty]) { dirty.delete(k); try { await saveOne(k); } catch (e) { dirty.add(k); throw e; } }
      failed = "";
    } catch (e) { if (e.status === 409) conflict = true; else failed = e.message || "no connection"; }
    saving = false; show();
    if (dirty.size && !conflict) { clearTimeout(timer); timer = setTimeout(save, failed ? 10000 : 300); }
  }
  /* another device saved: take its version, unless something here is still waiting to be sent */
  async function lookElsewhere() {
    if (!running || conflict || saving || dirty.size || document.hidden) return;
    try {
      const rows = await sb("/rest/v1/compass_state?select=key,rev");
      if (saving || dirty.size) return;
      const moved = rows.some(r => !LWW(r.key) && revs.get(r.key) !== +r.rev) || [...revs.keys()].some(k => !LWW(k) && !rows.some(r => r.key === k));
      if (moved && !pageBusy()) location.reload();
    } catch { }
  }
  /* "keep mine": take the server's revision numbers and write over them */
  async function keepMine() {
    try { (await sb("/rest/v1/compass_state?select=key,rev")).forEach(r => { if (dirty.has(r.key)) revs.set(r.key, +r.rev); }); conflict = false; failed = ""; await save(); }
    catch (e) { failed = e.message; show(); }
  }

  /* ---------- saved / not saved ---------- */
  function show() {
    const el = $id("saveState"); if (!el || !running) return;
    const [cls, html] = conflict ? ["err", 'Not saved: changed on another device <button data-s="theirs">Load theirs</button><button data-s="mine">Keep mine</button>']
      : failed ? ["err", 'Not saved <button data-s="retry">Retry</button>'] : saving || dirty.size ? ["run", "Saving…"] : ["ok", "✓ Saved"];
    el.className = "savestate noprint " + cls; el.innerHTML = html; el.title = failed;
  }

  /* ---------- sign-in ---------- */
  const gate = (msg, form) => { $id("gate").hidden = false; $id("gateMsg").textContent = msg || ""; $id("gateForm").hidden = !form; };
  const askSignIn = msg => gate(msg, true);
  async function signIn(email, password) {
    const j = await api("/auth/v1/token?grant_type=password", { method: "POST", body: JSON.stringify({ email, password }) });
    const s = { access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + j.expires_in * 1000, email };
    await mustBeAdmin(s);
    return s;
  }
  async function mustBeAdmin(s) {
    const me = await api("/rest/v1/accounts?select=role&email=eq." + encodeURIComponent(s.email), {}, s.access_token);
    if (!me || !me[0] || me[0].role !== "admin") throw new Error("This account is not a Galiena Trade admin.");
  }
  async function signOut() {
    await save();
    if (dirty.size && !confirm("Some changes are not saved yet and will be lost. Sign out anyway?")) return;
    const s = readSes(); keepSes(null); running = false;
    if (s) await api("/auth/v1/logout", { method: "POST" }, s.access_token).catch(() => { });
    location.reload();
  }

  /* ---------- start ---------- */
  const script = src => new Promise((ok, ko) => { const x = document.createElement("script"); x.src = src + "?" + VER; x.async = false; x.onload = ok; x.onerror = () => ko(new Error("Could not load " + src)); document.body.appendChild(x); });
  async function start(s) {
    gate("Loading Compass…");
    await mustBeAdmin(s);
    const rows = await api("/rest/v1/compass_state?select=key,value,rev", {}, s.access_token);
    const data = rows.find(r => r.key === "data");
    if (!data) { keepSes(null); gate("Nothing here yet. On your computer, open Compass.html → B2B portal → Connection → “Send my Compass to the online version”, then sign in again.", true); return; }
    mem.clear(); revs.clear(); sent.clear(); dirty.clear();
    rows.forEach(r => { revs.set(r.key, +r.rev); if (r.key.startsWith("g3_")) { const t = JSON.stringify(r.value); mem.set(r.key, t); sent.set(r.key, t); } });
    let set = {}; try { set = JSON.parse(mem.get("g3_settings") || "{}"); } catch { }
    set.sbSession = s; set.sbEmail = s.email; try { set.aiKey = localStorage.getItem(AIKEY) || ""; } catch { }
    mem.set("g3_settings", JSON.stringify(set)); keepSes(s);
    window.DB = data.value; window.COMPASS_LS = LSmem;
    $id("app").hidden = false;
    for (const f of SCRIPTS) await script(f);
    running = true; $id("gate").hidden = true; wire(); show();
  }
  /* what changes when Compass runs online */
  function wire() {
    ACT.b2bLogout = signOut; ACT.onlineOut = signOut;
    ACT.resetAll = async () => {
      if (!confirm("Erase everything created in Compass online, on every device (quotes, orders, notes, POs, shipments, new products, WSET edits)?")) return;
      [...mem.keys()].filter(k => k !== "g3_settings").forEach(k => LSmem.removeItem(k)); await save(); if (!dirty.size) location.reload();
    };
    INP.restore = async el => {
      const f = el.files[0]; if (!f) return; let o; try { o = JSON.parse((await f.text()).replace(/^﻿/, "")); } catch { toast("Not a Compass backup file"); return; }
      Object.entries(o).forEach(([k, v]) => {
        if (!k.startsWith("g3_")) return;
        if (k === "g3_settings") { const n = JSON.parse(v), cur = JSON.parse(mem.get(k)); v = JSON.stringify(Object.assign(n, { sbSession: cur.sbSession, aiKey: cur.aiKey })); }
        LSmem.setItem(k, v);
      });
      await save(); if (!dirty.size) location.reload();
    };
    setInterval(lookElsewhere, 60000);
    document.addEventListener("visibilitychange", () => { if (document.hidden) save(); else lookElsewhere(); });
  }

  window.addEventListener("beforeunload", e => { if (running && dirty.size) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("click", e => { const a = e.target.dataset && e.target.dataset.s;
    if (a === "retry") { failed = ""; save(); } else if (a === "mine") keepMine(); else if (a === "theirs") { dirty.clear(); location.reload(); } });
  $id("gateForm").addEventListener("submit", async e => {
    e.preventDefault();
    const email = $id("gateEmail").value.trim().toLowerCase(), pw = $id("gatePw").value; if (!email || !pw) return;
    $id("gateBtn").disabled = true; $id("gateMsg").textContent = "Signing in…";
    try {
      const s = await signIn(email, pw); $id("gatePw").value = "";
      if (running) { settings.sbSession = s; $id("gate").hidden = true; failed = ""; save(); } else await start(s);
    } catch (err) { askSignIn(err.status === 400 ? "Wrong email or password" : err.message); }
    $id("gateBtn").disabled = false;
  });
  (async () => {
    const s = readSes(); if (!s) { askSignIn(); return; }
    try { await start(await fresh(s)); } catch (err) { keepSes(null); askSignIn(err.message); }
  })();
})();
