/* A4 PDF of a document (same input as docHTML), written here so that it works offline, and the A4 preview scaling. */
"use strict";

const PDF_W = 595.28, PDF_H = 841.89;
const PDF_CP = { "€": 128, "‘": 145, "’": 146, "“": 147, "”": 148, "•": 149, "–": 150, "—": 151, "œ": 156, "Œ": 140, "…": 133, "×": 215 };
const pdfBytes = s => Array.from(String(s ?? "").normalize("NFC")).map(c => { const n = c.charCodeAt(0); return PDF_CP[c] ?? (n < 256 ? n : (PDF_CP[c.normalize("NFD")[0]] ?? (c.normalize("NFD").charCodeAt(0) < 128 ? c.normalize("NFD").charCodeAt(0) : 63))); });
const pdfStr = s => pdfBytes(s).map(n => n === 40 || n === 41 || n === 92 ? "\\" + String.fromCharCode(n) : n < 32 ? " " : n > 126 ? "\\" + n.toString(8).padStart(3, "0") : String.fromCharCode(n)).join("");
let pdfCtx = null;
function pdfWidth(s, size, bold) { pdfCtx ||= document.createElement("canvas").getContext("2d"); pdfCtx.font = `${bold ? "bold " : ""}100px Helvetica, Arial, sans-serif`; return pdfCtx.measureText(String(s)).width * size / 100; }
function pdfWrap(s, w, size, bold) {
  const out = [];
  for (const para of String(s ?? "").split("\n")) { let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) { const t = line ? line + " " + word : word; if (line && pdfWidth(t, size, bold) > w) { out.push(line); line = word; } else line = t; }
    out.push(line); }
  return out;
}
const pdfLogo = () => new Promise(res => { const im = new Image(); im.onload = () => { const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0);
  res({ w: c.width, h: c.height, data: atob(c.toDataURL("image/jpeg", .92).split(",")[1]) }); }; im.onerror = () => res(null); im.src = DB.LOGO.green; });

async function docPDF(o) {
  const cur = o.currency || "SGD", gst = o.gst ?? CO.gst, logo = await pdfLogo();
  const sub = sum(o.lines, l => l.qty * l.price * (1 - (l.disc || 0) / 100)), tax = Math.round(sub * gst * 100) / 100;
  const M = 40, R = PDF_W - M, money2 = n => (Number(n) || 0).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pages = []; let ops, y; /* y is measured from the top */
  const page = () => { ops = []; pages.push(ops); y = M; };
  const text = (s, x, yy, size = 9, bold = false, align = "l") => { if (s === "" || s == null) return; const w = align === "l" ? 0 : pdfWidth(s, size, bold) / (align === "c" ? 2 : 1); ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${(x - w).toFixed(2)} ${(PDF_H - yy).toFixed(2)} Td (${pdfStr(s)}) Tj ET`); };
  const rule = (x1, x2, yy, g = .6) => ops.push(`${g} G .6 w ${x1} ${(PDF_H - yy).toFixed(2)} m ${x2} ${(PDF_H - yy).toFixed(2)} l S`);
  const fill = (x, yy, w, h) => ops.push(`.94 g ${x} ${(PDF_H - yy - h).toFixed(2)} ${w} ${h} re f 0 g`);
  page();
  if (logo) { const w = 165, h = w * logo.h / logo.w; ops.push(`q ${w} 0 0 ${h.toFixed(2)} ${M} ${(PDF_H - y - h).toFixed(2)} cm /Im1 Do Q`); y += h + 12; }
  text(CO.addr, M, y, 8); text(`${CO.email} | ${CO.web}`, M, y + 11, 8);
  text(o.title, R, M + 18, 18, false, "r"); text(`GST Registration No. ${CO.gstNo}`, R, M + 34, 8.5, false, "r"); if (o.stamp) text(o.stamp, R, M + 56, 14, true, "r");
  y += 38;
  const colW = (R - M) / 3, ship = o.shipTo || o.to;
  const block = (x, label, lines) => { let yy = y; text(label + ":", x, yy, 9, true); yy += 12; lines.filter(Boolean).forEach(l => pdfWrap(l, colW - 14, 9).forEach(t => { text(t, x, yy, 9); yy += 11.5; })); return yy; };
  const y1 = block(M, o.toLabel || "Bill to", [o.to.name, ...String(o.to.addr || "").split(/,\s*/), o.to.email ? "Email: " + o.to.email : ""]);
  const y2 = block(M + colW, o.shipLabel || "Ship to", [ship.name, ...String(ship.addr || "").split(/,\s*/)]);
  let y3 = y; [["Number", o.no], ["Date", dmy(o.date)], ...(o.meta || [])].filter(x => x[1]).forEach(([k, v]) => { text(k, M + colW * 2, y3, 9, true); pdfWrap(v, colW, 9).forEach(t => { y3 += 11.5; text(t, M + colW * 2, y3, 9); }); y3 += 18; });
  y = Math.max(y1, y2, y3) + 10;
  /* columns: [title, left edge, width, right aligned] */
  const C = [["SKU", M, 80], ["Name", M + 80, gst ? 190 : 225], ["Qty", 0, 30, 1], ["Unit Price", 0, 62, 1], ["Disc.", 0, 32, 1], ...(gst ? [["GST", 0, 30, 1]] : []), ["Total", 0, 66, 1]];
  let right = R; for (let i = C.length - 1; i > 1; i--) { right -= C[i][2]; C[i][1] = right; } C[1][2] = right - C[1][1] - 4;
  const head = () => { fill(M, y - 10, R - M, 16); C.forEach(([t, x, w, r]) => text(t, r ? x + w - 2 : x + 3, y, 8.5, true, r ? "r" : "l")); y += 8; rule(M, R, y); y += 13; };
  head();
  for (const l of o.lines) {
    const name = pdfWrap((l.name || pname(l.sku)) + (l.comment ? "\n" + l.comment : ""), C[1][2] - 4, 8.5), sku = pdfWrap(String(l.sku).replace(/-/g, "- "), C[0][2] - 4, 8).map(t => t.replace(/- /g, "-"));
    const h = Math.max(name.length, sku.length) * 10.5 + 7;
    if (y + h > PDF_H - 70) { page(); y = M + 12; head(); }
    sku.forEach((t, i) => text(t, M + 3, y + i * 10.5, 8)); name.forEach((t, i) => text(t, C[1][1] + 3, y + i * 10.5, 8.5));
    const vals = [num(l.qty), money2(l.price), l.disc ? l.disc + "%" : "", ...(gst ? [Math.round(gst * 100) + "%"] : []), money2(l.qty * l.price * (1 - (l.disc || 0) / 100))];
    vals.forEach((v, i) => { const [, x, w] = C[i + 2]; text(v, x + w - 2, y, 8.5, false, "r"); });
    y += h;
  }
  rule(M, R, y - 6, .8); y += 12;
  if (y + 110 > PDF_H - 50) { page(); y = M + 20; }
  let yy = y; text("Payment Terms", M, yy, 9, true); yy += 12; text(o.terms || "Due on receipt", M, yy, 9);
  if (o.conditions) { yy += 20; text("Conditions:", M, yy, 9, true); pdfWrap(o.conditions, 260, 9).forEach(t => { yy += 11.5; text(t, M, yy, 9); }); }
  const tot = [["Total Units:", num(sum(o.lines, l => l.qty))], ["Sub Total:", money2(sub)], ...(gst ? [[`GST (${Math.round(gst * 100)}%):`, money2(tax)]] : []), [`Total (${cur})`, money2(sub + tax)]];
  tot.forEach(([k, v], i) => { const last = i === tot.length - 1; text(k, R - 180, y + i * 15, 9.5, last); text(v, R - 2, y + i * 15, 9.5, last, "r"); });
  pages.forEach((p, i) => { ops = p; text(CO.addrLong, PDF_W / 2, PDF_H - 38, 7.5, false, "c"); text(`Email: ${CO.email} | GST Registration No. ${CO.gstNo}${pages.length > 1 ? ` | Page ${i + 1} of ${pages.length}` : ""}`, PDF_W / 2, PDF_H - 28, 7.5, false, "c"); });

  /* objects: 1 catalog, 2 pages, 3 font, 4 bold, 5 logo, then page + content pairs */
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    logo ? `<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.data.length} >>\nstream\n${logo.data}\nendstream` : "<< >>"];
  pages.forEach((p, i) => { const c = p.join("\n");
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_W} ${PDF_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${logo ? " /XObject << /Im1 5 0 R >>" : ""} >> /Contents ${7 + i * 2} 0 R >>`, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`); });
  let out = "%PDF-1.4\n"; const at = [];
  objs.forEach((b, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new Blob([Uint8Array.from(out, ch => ch.charCodeAt(0) & 255)], { type: "application/pdf" });
}
async function downloadPDF(o) {
  const blob = await docPDF(o), a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `${o.title} ${o.no}.pdf`.replace(/[\\/:*?"<>|]+/g, "-"); document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

/* previews are real A4 pages, scaled to the space available */
function fitDocs() { $$(".docwrap .doc").forEach(d => { const w = d.parentElement.clientWidth - 32; if (w > 0) d.style.zoom = Math.min(1, w / 794); }); }
window.addEventListener("resize", fitDocs);
