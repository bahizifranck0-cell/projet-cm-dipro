import PDFDocument from "pdfkit";
import path from "node:path";

// Mise en page commune des documents officiels CMDI Pro (logo officiel, références, pagination).
const LOGO = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "public/brand/logo-cmdpro-document.jpg");
const BLUE = "#0f3fa3", GREY = "#555555", LINE = "#c9d6ee";
export const HOSPITAL = { name: "Centre Médical Dieu est Fidélité", short: "CMDI Pro", city: "Goma — République démocratique du Congo" };

/** Helvetica (PDFKit) n'a pas les espaces fines insécables du format français ni le signe moins typographique. */
export const clean = (t: string) => t.replace(/[\u202f\u00a0\u2009]/g, " ").replace(/\u2212/g, "-").replace(/→/g, "->");

export type PdfMeta = { title: string; reference: string; date: Date; subtitle?: string; demo?: boolean };
export type Doc = PDFKit.PDFDocument;

const fmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Lubumbashi" });
export const fmtDate = (d: Date) => fmt.format(d);

export function createPdf(meta: PdfMeta, draw: (doc: Doc) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margins: { top: 50, bottom: 60, left: 50, right: 50 }, bufferPages: true, info: { Title: meta.title, Author: HOSPITAL.short } });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // En-tête
    doc.image(LOGO, 50, 40, { width: 72 });
    doc.fillColor(BLUE).font("Helvetica-Bold").fontSize(15).text(HOSPITAL.name, 135, 48);
    doc.fillColor(GREY).font("Helvetica").fontSize(9).text(HOSPITAL.city, 135, 68);
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#000").text(`Réf. ${meta.reference}`, 380, 48, { width: 165, align: "right" });
    doc.font("Helvetica").fillColor(GREY).text(fmtDate(meta.date), 380, 62, { width: 165, align: "right" });
    doc.moveTo(50, 112).lineTo(545, 112).strokeColor(LINE).lineWidth(1).stroke();
    doc.y = 125; doc.x = 50;
    doc.fillColor(BLUE).font("Helvetica-Bold").fontSize(17).text(meta.title, { align: "left" });
    if (meta.subtitle) doc.fillColor(GREY).font("Helvetica").fontSize(10).text(clean(meta.subtitle));
    if (meta.demo ?? process.env.CMDPRO_DEMO === "1") doc.fillColor("#b00020").font("Helvetica-Bold").fontSize(10).text("DOCUMENT DE DÉMONSTRATION — DONNÉES FICTIVES");
    doc.moveDown(0.8).fillColor("#000").font("Helvetica").fontSize(10);

    draw(doc);

    // Pied de page et pagination
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom; doc.page.margins.bottom = 0;
      doc.fontSize(8).fillColor(GREY).text(`${HOSPITAL.short} — ${meta.reference} — Page ${i + 1} / ${range.count}`, 50, doc.page.height - 40, { width: 495, align: "center" });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

/** Bloc « libellé : valeur » sur deux colonnes. */
export function fields(doc: Doc, rows: [string, string | null | undefined][]) {
  const startY = doc.y;
  rows.forEach(([k, v], i) => {
    const col = i % 2, x = 50 + col * 250, y = startY + Math.floor(i / 2) * 30;
    doc.font("Helvetica").fontSize(8).fillColor(GREY).text(k, x, y, { width: 240 });
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#000").text(clean(v || "—"), x, y + 10, { width: 240 });
  });
  doc.x = 50; doc.y = startY + Math.ceil(rows.length / 2) * 30 + 6;
}

export function section(doc: Doc, title: string) {
  if (doc.y > 720) doc.addPage();
  doc.moveDown(0.5).font("Helvetica-Bold").fontSize(11).fillColor(BLUE).text(title, 50);
  doc.moveTo(50, doc.y + 2).lineTo(545, doc.y + 2).strokeColor(LINE).stroke();
  doc.moveDown(0.5).font("Helvetica").fontSize(10).fillColor("#000");
}

export function paragraph(doc: Doc, text: string | null | undefined) {
  if (doc.y + doc.font("Helvetica").fontSize(10).heightOfString(clean(text?.trim() || "—"), { width: 495 }) > 770) doc.addPage();
  doc.font("Helvetica").fontSize(10).fillColor("#000").text(clean(text?.trim() || "—"), 50, doc.y, { width: 495 });
  doc.moveDown(0.4);
}

/** Tableau simple ; widths en points, total ≤ 495. */
export function table(doc: Doc, headers: string[], widths: number[], rows: string[][], align: ("left" | "right")[] = []) {
  const drawRow = (cells: string[], bold: boolean) => {
    cells = cells.map(clean);
    const h = Math.max(...cells.map((c, i) => doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).heightOfString(c, { width: widths[i] - 8 }))) + 8;
    if (doc.y + h > 770) { doc.addPage(); if (!bold) drawRow(headers, true); }
    const y = doc.y; let x = 50;
    if (bold) doc.rect(50, y, widths.reduce((a, b) => a + b, 0), h).fill("#eef3fc");
    cells.forEach((c, i) => { doc.fillColor("#000").font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).text(c, x + 4, y + 4, { width: widths[i] - 8, align: align[i] ?? "left" }); x += widths[i]; });
    doc.moveTo(50, y + h).lineTo(50 + widths.reduce((a, b) => a + b, 0), y + h).strokeColor(LINE).stroke();
    doc.x = 50; doc.y = y + h;
  };
  drawRow(headers, true);
  rows.forEach((r) => drawRow(r, false));
  doc.moveDown(0.6);
}

export function signature(doc: Doc, label: string, name?: string | null) {
  if (doc.y > 690) doc.addPage();
  doc.moveDown(1.5);
  const y = doc.y;
  doc.font("Helvetica").fontSize(9).fillColor(GREY).text(label, 330, y, { width: 215 });
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#000").text(name ?? "", 330, y + 12, { width: 215 });
  doc.moveTo(330, y + 55).lineTo(545, y + 55).strokeColor("#999").stroke();
  doc.x = 50; doc.y = y + 65;
}

// ───────── Indicateurs et graphiques vectoriels (module Rapports) ─────────
// Palette catégorielle validée pour fond blanc (contraste et distinction des couleurs).
export const CHART_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"];
const AXIS = "#8a94a6", GRID = "#e6ebf3";
const ensure = (doc: Doc, h: number) => { if (doc.y + h > 770) doc.addPage(); };
const short = (n: number) => clean(short0(n));
const short0 = (n: number) => Math.abs(n) >= 1e6 ? `${(n / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} M` : Math.abs(n) >= 1e4 ? `${(n / 1e3).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} k` : n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const niceMax = (v: number) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };

/** Grille de cartes d'indicateurs (3 par ligne), avec la comparaison à la période précédente. */
export function kpiGrid(doc: Doc, kpis: { label: string; value: string; delta?: string; hint?: string }[]) {
  const w = 157, h = 58, gap = 12;
  for (let i = 0; i < kpis.length; i += 3) {
    ensure(doc, h + 8);
    const y = doc.y;
    kpis.slice(i, i + 3).forEach((k, j) => {
      const x = 50 + j * (w + gap);
      doc.roundedRect(x, y, w, h, 4).fillAndStroke("#f4f7fc", LINE);
      doc.fillColor(GREY).font("Helvetica").fontSize(7.5).text(clean(k.label), x + 8, y + 7, { width: w - 16, height: 10, ellipsis: true });
      doc.fillColor(BLUE).font("Helvetica-Bold").fontSize(13).text(clean(k.value), x + 8, y + 19, { width: w - 16, height: 16, ellipsis: true });
      const sub = [k.delta, k.hint].filter(Boolean).join(" · ");
      if (sub) doc.fillColor(GREY).font("Helvetica").fontSize(6.8).text(clean(sub), x + 8, y + 39, { width: w - 16, height: 16, ellipsis: true });
    });
    doc.x = 50; doc.y = y + h + gap;
  }
}

type PSeries = { name: string; points: { label: string; value: number }[] };
function legend(doc: Doc, names: string[], y: number) {
  let x = 50;
  names.forEach((n, i) => {
    const w = doc.font("Helvetica").fontSize(8).widthOfString(n) + 22;
    if (x + w > 545) { x = 50; y += 12; }
    doc.rect(x, y + 1, 8, 8).fill(CHART_COLORS[i % CHART_COLORS.length]);
    doc.fillColor("#333").text(n, x + 12, y, { lineBreak: false });
    x += w;
  });
  return y + 14;
}
function chartTitle(doc: Doc, title: string) { doc.fillColor("#000").font("Helvetica-Bold").fontSize(9.5).text(clean(title), 50, doc.y); doc.moveDown(0.3); }
function axes(doc: Doc, x0: number, y0: number, w: number, h: number, max: number) {
  for (let i = 0; i <= 4; i++) {
    const y = y0 + h - (h * i) / 4;
    doc.moveTo(x0, y).lineTo(x0 + w, y).strokeColor(i ? GRID : AXIS).lineWidth(0.6).stroke();
    doc.fillColor(AXIS).font("Helvetica").fontSize(6.5).text(short((max * i) / 4), x0 - 42, y - 3, { width: 38, align: "right", lineBreak: false });
  }
}
function xLabels(doc: Doc, labels: string[], x0: number, step: number, y: number, center: boolean) {
  const every = Math.max(1, Math.ceil(labels.length / 12));
  labels.forEach((l, i) => { if (i % every) return; const cx = x0 + step * i + (center ? step / 2 : 0); doc.fillColor(AXIS).font("Helvetica").fontSize(6.5).text(l.length > 14 ? l.slice(0, 13) + "…" : l, cx - 32, y, { width: 64, align: "center", lineBreak: false }); });
}

/** Histogramme (une ou plusieurs séries côte à côte). */
export function barChart(doc: Doc, title: string, series: PSeries[], fmt: (n: number) => string = short) {
  const H = 130; ensure(doc, H + 70); chartTitle(doc, title);
  const labels = series[0]?.points.map((p) => p.label) ?? [];
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.value))));
  const x0 = 95, w = 450, y0 = doc.y + 4, step = w / Math.max(1, labels.length);
  axes(doc, x0, y0, w, H, max);
  const bw = Math.min(26, (step * 0.7) / series.length);
  series.forEach((s, si) => s.points.forEach((p, i) => {
    const bh = (H * p.value) / max, x = x0 + step * i + (step - bw * series.length) / 2 + si * bw;
    if (bh > 0) doc.rect(x, y0 + H - bh, bw - 1, bh).fill(CHART_COLORS[si % CHART_COLORS.length]);
    if (series.length === 1 && labels.length <= 12 && p.value) doc.fillColor("#333").fontSize(6.5).text(clean(fmt(p.value)), x - 20, y0 + H - bh - 9, { width: bw + 40, align: "center", lineBreak: false });
  }));
  xLabels(doc, labels, x0, step, y0 + H + 4, true);
  doc.y = y0 + H + 16; doc.x = 50;
  doc.y = series.length > 1 ? legend(doc, series.map((s) => s.name), doc.y) + 6 : doc.y + 8;
}

/** Courbes (évolution dans le temps). */
export function lineChart(doc: Doc, title: string, series: PSeries[]) {
  const H = 130; ensure(doc, H + 70); chartTitle(doc, title);
  const labels = series[0]?.points.map((p) => p.label) ?? [];
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p.value))));
  const x0 = 95, w = 450, y0 = doc.y + 4, step = labels.length > 1 ? w / (labels.length - 1) : w;
  axes(doc, x0, y0, w, H, max);
  series.forEach((s, si) => {
    const c = CHART_COLORS[si % CHART_COLORS.length];
    s.points.forEach((p, i) => { const x = x0 + step * i, y = y0 + H - (H * p.value) / max; if (i) doc.lineTo(x, y); else doc.moveTo(x, y); });
    doc.strokeColor(c).lineWidth(1.6).stroke();
    if (s.points.length <= 31) s.points.forEach((p, i) => doc.circle(x0 + step * i, y0 + H - (H * p.value) / max, 1.8).fill(c));
  });
  xLabels(doc, labels, x0 - step / 2, step, y0 + H + 4, true);
  doc.y = y0 + H + 16; doc.x = 50;
  doc.y = legend(doc, series.map((s) => s.name), doc.y) + 6;
}

/** Camembert (anneau) avec légende chiffrée : libellé, valeur, part. */
export function pieChart(doc: Doc, title: string, points: { label: string; value: number }[], fmt: (n: number) => string = short) {
  const R = 58; ensure(doc, 2 * R + 40); chartTitle(doc, title);
  const total = points.reduce((a, p) => a + p.value, 0) || 1;
  const cx = 50 + R + 10, cy = doc.y + R + 4;
  let a = -Math.PI / 2;
  points.forEach((p, i) => {
    const b = a + (2 * Math.PI * p.value) / total;
    const c = CHART_COLORS[i % CHART_COLORS.length];
    if (points.length === 1) doc.circle(cx, cy, R).fill(c);
    else { // tracé manuel de l'arc (PDFKit n'a pas de primitive « secteur »)
      doc.moveTo(cx, cy); const n = Math.max(2, Math.ceil((b - a) / 0.08));
      for (let k = 0; k <= n; k++) { const t = a + ((b - a) * k) / n; doc.lineTo(cx + R * Math.cos(t), cy + R * Math.sin(t)); }
      doc.closePath().fill(c);
    }
    a = b;
  });
  doc.circle(cx, cy, R * 0.55).fill("#ffffff");
  let ly = cy - R + 4;
  points.forEach((p, i) => {
    doc.rect(210, ly + 1, 8, 8).fill(CHART_COLORS[i % CHART_COLORS.length]);
    doc.fillColor("#333").font("Helvetica").fontSize(8.5).text(p.label, 224, ly, { width: 190, height: 11, ellipsis: true, lineBreak: false });
    doc.font("Helvetica-Bold").text(clean(`${fmt(p.value)} · ${Math.round((p.value / total) * 100)} %`), 415, ly, { width: 130, align: "right", lineBreak: false });
    ly += 15;
  });
  doc.x = 50; doc.y = Math.max(cy + R, ly) + 14;
}
