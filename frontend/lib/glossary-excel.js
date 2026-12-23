// Lug'at sahifasi: nomlarni Excel'ga chiqarish va tarjima qilingan faylni o'qish.
// Ustunlar: Bo'lim · ID · Asl nomi · O'zbekcha · Ruscha. Birinchi uchtasi — xizmat ustunlari.
import { newWorkbook } from "./excel";
import { tr } from "./i18n";
import { deliverBlob } from "./share";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const HEAD = ["Bo‘lim", "ID", "Asl nomi", "O‘zbekcha", "Ruscha"];
const COL_UZ = 4, COL_RU = 5;

/** rows: [{ section, id, name, uz, ru }] */
export async function exportGlossary(rows, filename) {
  const wb = await newWorkbook();
  const ws = wb.addWorksheet("Tarjimalar", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = HEAD.map((header, i) => ({ header, width: [18, 12, 46, 46, 46][i] }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const row = ws.addRow([tr(r.section), r.id || "", r.name, r.uz || "", r.ru || ""]);
    row.alignment = { wrapText: true, vertical: "top" };
    for (const c of [COL_UZ, COL_RU]) if (!row.getCell(c).value) row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } };
  }
  ws.autoFilter = "A1:E1";
  const buf = await wb.xlsx.writeBuffer();
  return deliverBlob(new Blob([buf], { type: XLSX_MIME }), filename, XLSX_MIME);
}

/** Fayldan ikkala tili to'ldirilgan qatorlar (yoki ID si bor qatorlar) olinadi; qolgani «empty» bo'lib sanaladi */
export async function readGlossary(file) {
  if (!file.name.toLowerCase().endsWith(".xlsx") || file.size > 5 * 1024 * 1024) throw new Error("XLSX fayl tanlang (5 MB gacha)");
  const wb = await newWorkbook();
  try {
    await wb.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error("Excel faylni o‘qib bo‘lmadi");
  }
  const ws = wb.worksheets[0];
  const cell = (row, i) => String(row.getCell(i).text ?? "").trim();
  if (!ws || HEAD.some((h, i) => i && cell(ws.getRow(1), i + 1) !== h)) throw new Error("Ustunlar o‘zgargan. Shu sahifadan yuklab olingan faylni to‘ldiring");
  const items = [];
  let empty = 0;
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const it = { row: n, id: cell(row, 2) || undefined, uz: cell(row, COL_UZ), ru: cell(row, COL_RU) };
    if (it.id || (it.uz && it.ru)) items.push(it);
    else if (it.uz || it.ru || cell(row, 3)) empty++;
  });
  return { items, empty };
}
