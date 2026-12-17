/**
 * Zavod blanki (xat boshi / header) — har zavodning o'z rekvizitlari.
 * Profil maydonlari (Sozlamalar → Zavod rekvizitlari):
 *   headerLeft   — chap ustun (o'zbekcha rekvizitlar), har qator alohida
 *   headerRight  — o'ng ustun (ruscha rekvizitlar)
 *   headerCenter — o'rtadagi yozuv (logo bo'lmasa), masalan "ЭКМ\nМЧЖ"
 *   headerBottom — chiziq ostidagi manzil/telefon qatori
 *   letterhead   — tayyor blank rasmi (PNG/JPEG); bo'lsa, yuqoridagilar o'rniga shu qo'yiladi
 */
export const headerLines = (s) => String(s || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
export const hasLetterhead = (b) => !!(b && (b.letterhead || headerLines(b.headerLeft).length || headerLines(b.headerRight).length));

/** pdfmake uchun blank bloki (hujjat boshiga qo'yiladi) yoki null */
export function letterheadPdf(b, width = 515) {
  if (!hasLetterhead(b)) return null;
  if (b.letterhead) return { image: b.letterhead, fit: [width, 150], alignment: "center", margin: [0, 0, 0, 10] };
  const side = { fontSize: 6.8, lineHeight: 1.05 };
  const center = b.logo
    ? { image: b.logo, fit: [width * 0.2, 80], alignment: "center" }
    : { text: (headerLines(b.headerCenter).length ? headerLines(b.headerCenter) : [b.shortName || b.company || ""]).join("\n"), fontSize: 22, bold: true, color: "#2E6E7E", alignment: "center" };
  const bottom = String(b.headerBottom || "").trim() || [b.address, b.phone && "Тел. " + b.phone].filter(Boolean).join(". ");
  return {
    stack: [
      {
        table: { widths: ["39%", "22%", "39%"], body: [[{ ...side, text: headerLines(b.headerLeft).join("\n") }, { stack: [center], margin: [0, 4, 0, 0] }, { ...side, text: headerLines(b.headerRight).join("\n") }]] },
        layout: { hLineWidth: () => 0, vLineWidth: (i) => (i === 1 || i === 2 ? 0.8 : 0), paddingLeft: (i) => (i === 0 ? 0 : 8), paddingRight: () => 6, paddingTop: () => 0, paddingBottom: () => 0 },
      },
      { canvas: [{ type: "line", x1: 0, y1: 4, x2: width, y2: 4, lineWidth: 0.6 }, { type: "line", x1: 0, y1: 6, x2: width, y2: 6, lineWidth: 0.6 }] },
      bottom ? { text: bottom, fontSize: 8.5, alignment: "center", margin: [0, 2, 0, 0] } : null,
    ].filter(Boolean),
    margin: [0, 0, 0, 12],
  };
}
