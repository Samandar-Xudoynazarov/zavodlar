/**
 * Kalkulyatsiya kartalari — PDF (A4). Ko'rinishi «Kartalarni chop etish» bilan bir xil.
 * Har bir mahsulot (va beton) alohida sahifada va alohida imzolanadi: tepada korxona nomi va sana,
 * keyin nomi va kalkulyatsiya jadvali, tagida ПТО, bosh buxgalter, direktor imzosi va muhr joyi.
 * pdfmake va shrift plan-pdf.js orqali (faqat tugma bosilganda) yuklanadi.
 */
import { tr, show } from "./i18n";
import { costCard, fmt, fmtN, today } from "./calc";
import { costSign, costSignDate, signLines } from "./cost-sign";
import { buildPlanPdf, deliverPdf } from "./plan-pdf";

const C = { ink: "#111111", muted: "#6B7280", line: "#999999", sum: "#F7F9FC", total: "#2C5FD4" };

const typeHint = (r, card) => {
  if (r.type === "m3") return `${fmt(r.value)} × ${fmtN(card.V, 3)} m³`;
  if (r.type === "kg") return `${fmt(r.value)} × ${fmtN(card.kg, 2)} kg`;
  if (r.type === "pctPrev" || r.type === "pctSS") return `${fmtN(r.value, 2)} %`;
  return "";
};

const td = (text, o = {}) => ({ text: text ?? "", alignment: o.n ? "right" : "left", bold: o.bold, color: o.color || C.ink, fillColor: o.fill, colSpan: o.span, fontSize: o.size || 9.5 });
const pad = (n) => Array.from({ length: n }, () => ({}));

function cardTable(p, mats) {
  const c = costCard(p, mats);
  const head = [tr("Nomi"), tr("Birlik"), tr("Norma"), tr("Narx"), tr("Summa, so'm")].map((h, i) => td(h, { bold: true, n: i >= 2, fill: "#EEF1F6", size: 9 }));
  const sum = (label, v) => [td(label, { bold: true, span: 4, fill: C.sum }), ...pad(3), td(fmt(v), { n: true, bold: true, fill: C.sum })];
  const row = (label, hint, v) => [td(show(label)), td(hint, { span: 3, color: C.muted }), ...pad(2), td(fmt(v), { n: true })];
  const total = (label, v) => [td(label, { bold: true, span: 4, fill: C.total, color: "#FFFFFF", size: 11 }), ...pad(3), td(fmt(v), { n: true, bold: true, fill: C.total, color: "#FFFFFF", size: 11 })];
  const body = [
    head,
    ...c.items.map((it) => [
      td(it.m?.name || tr("— o'chirilgan —")),
      td(it.m?.unit || ""),
      td(fmtN(it.norm, 3), { n: true }),
      td(fmt(it.price, it.price % 1 ? 1 : 0), { n: true }),
      td(fmt(it.sum), { n: true }),
    ]),
    ...(p.concrete ? [total("Итого СС. материалов, 1 м³", c.materials)] : [
    sum("Итого СС. материалов", c.materials),
    ...c.prodRows.map((r) => row(r.name, typeHint(r, c), r.amount)),
    sum("Производственная СС.", c.prodSS),
    ...c.otherRows.map((r) => row(r.name, typeHint(r, c), r.amount)),
    sum(tr("Другие затраты, jami"), c.other),
    sum(tr("Итого (tannarx)"), c.itogo),
    row("Маржа", `${fmtN(c.margin, 2)} %`, c.marginAmt),
    sum("Цена без НДС", c.noVat),
    row("НДС", `${fmtN(c.vat, 2)} %`, c.vatAmt),
    total("Цена с НДС", c.final),
    ]),
  ];
  // imzolar jadval bilan bitta sahifada qolishi uchun uzun kalkulyatsiyada qatorlar zichroq
  const rowH = Math.min(17.7, 465 / body.length);
  const font = rowH < 15 ? 8.5 : 9.5;
  const padY = Math.max(0.8, Math.min(3, (rowH - 0.6 - font * 1.172) / 2));
  if (font < 9.5) body.forEach((r) => r.forEach((x) => { if (x.fontSize) x.fontSize = Math.min(x.fontSize, x.fontSize > 10 ? 10 : font); }));
  return {
    table: { headerRows: 1, widths: ["*", 50, 55, 70, 85], body },
    layout: {
      hLineWidth: () => 0.6,
      vLineWidth: () => 0.6,
      hLineColor: () => C.line,
      vLineColor: () => C.line,
      paddingLeft: () => 5,
      paddingRight: () => 5,
      paddingTop: () => padY,
      paddingBottom: () => padY,
    },
  };
}

/** list: [{ p }] — tanlangan mahsulotlar (kalkulyatsiyasi borlari) */
export function costPdfDefinition(list, { mats, settings, date = today() }) {
  const content = [];
  const sign = costSign(settings);
  const signatures = () => ({
    unbreakable: true,
    margin: [0, 18, 0, 0],
    stack: [
      { text: "Тасдиқлайди:", bold: true, fontSize: 12, margin: [0, 0, 0, 4] },
      ...signLines(sign).map(([title, name]) => ({
        fontSize: 11.5,
        margin: [0, 12, 0, 0],
        columns: [
          { width: 150, text: title },
          { width: "*", text: name },
          { width: 170, stack: [{ canvas: [{ type: "line", x1: 0, y1: 12, x2: 170, y2: 12, lineWidth: 0.8 }] }] },
        ],
      })),
      // muhr joyi: direktor imzosi tagida, diametri ~4 sm
      { columns: [{ width: "*", text: "" }, { width: 170, text: "М.Ў.", alignment: "center", color: C.muted, fontSize: 10, margin: [0, 46, 0, 40] }] },
    ],
  });
  list.forEach(({ p }, i) => {
    content.push({
      stack: [
        sign.company ? { text: sign.company, bold: true, fontSize: 20, alignment: "center" } : null,
        { text: costSignDate(date), fontSize: 11, alignment: "right", margin: [0, 6, 0, 8] },
        { text: "КАЛЬКУЛЯЦИЯ", bold: true, fontSize: 15, characterSpacing: 5, alignment: "center" },
        { text: `${show(p.name) || ""} ${p.code}`.trim(), bold: true, fontSize: 13, alignment: "center", margin: [0, 0, 0, 8] },
        cardTable(p, mats),
        signatures(),
      ].filter(Boolean),
      pageBreak: i > 0 ? "before" : undefined,
    });
  });
  return {
    pageSize: "A4",
    pageMargins: [36, 26, 36, 22],
    info: { title: tr("Kalkulyatsiya kartalari"), creator: "ПТО" },
    defaultStyle: { font: "Roboto", fontSize: 9.5, color: C.ink },
    content,
  };
}

const safe = (s) => String(s || "").replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "_");

export async function downloadCostPdf(list, ctx, { share = false } = {}) {
  const blob = await buildPlanPdf(costPdfDefinition(list, ctx), { letterhead: false });
  const d = ctx.date || today();
  const name = list.length === 1 ? `Kalkulyatsiya_${safe(list[0].p.code)}_${d}.pdf` : `Kalkulyatsiya_kartalari_${d}.pdf`;
  return deliverPdf(blob, name, { share });
}
