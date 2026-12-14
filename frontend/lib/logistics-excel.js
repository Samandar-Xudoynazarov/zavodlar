// «Накладная_Логистика.xlsx» shakli: har bir shartnoma — alohida varaq (ЕКМ-№14 …), birinchi varaq — «Приход».
// readLogistics(wb)  — Excel'dan qatorlar (import uchun)
// buildLogistics(wb, data) — dasturdagi ma'lumotdan xuddi shu ko'rinishdagi fayl
// Faqat ExcelJS ob'ektlari bilan ishlaydi (brauzer va node'da bir xil).

const cellValue = (v) => {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return v.result;
    if (v.richText) return v.richText.map((x) => x.text).join('');
    if ('text' in v) return v.text;
    return null;
  }
  return v;
};
const isoDate = (v) => {
  if (v instanceof Date && !Number.isNaN(+v)) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const m = String(v || '').trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
};
const str = (v) => String(cellValue(v) ?? '').replace(/\s+/g, ' ').trim();

/** Excel ish kitobidan jo'natma qatorlari. Birlashtirilgan (merge) kataklar qiymati yuqoridagi qatordan olinadi. */
export function readLogistics(wb) {
  const out = [];
  wb.eachSheet((ws) => {
    let header = 0;
    const col = {};
    ws.eachRow((row, n) => {
      if (header) return;
      const vals = row.values.map(cellValue);
      if (!vals.some((x) => typeof x === 'string' && /дата\s*отправки/i.test(x))) return;
      header = n;
      vals.forEach((x, k) => {
        if (typeof x !== 'string') return;
        const s = x.toLowerCase();
        if (/^№$/.test(s.trim())) col.num = k;
        else if (/дата/.test(s)) col.date = k;
        else if (/наимов|изделия/.test(s)) col.prod = k;
        else if (/изм/.test(s)) col.unit = k;
        else if (/кол/.test(s)) col.qty = k;
        else if (/обек|объек|откуда|куда/.test(s)) { col.place = k; col.kind = /откуда/.test(s) ? 'in' : 'out'; }
        else if (/накладн/.test(s)) col.no = k;
        else if (/машин/.test(s)) col.car = k;
        else if (/сумма|логист/.test(s)) col.cost = k;
      });
      if (!col.no && col.place && col.car === col.place + 2) col.no = col.place + 1; // sarlavhasi bo'sh qolgan ustun
    });
    if (!header || !col.date || !col.prod || !col.qty) return;
    const kind = /приход/i.test(ws.name) || col.kind === 'in' ? 'in' : 'out';
    for (let n = header + 1; n <= ws.rowCount; n++) {
      const row = ws.getRow(n);
      const get = (k) => (col[k] ? cellValue(row.getCell(col[k]).value) : null);
      const date = isoDate(get('date'));
      const prod = str(get('prod'));
      const qty = Number(get('qty'));
      if (!date || !prod || !(qty > 0)) continue;
      const rawCost = get('cost');
      const cost = typeof rawCost === 'number' ? rawCost : /свои|o[‘'`]?z/i.test(String(rawCost || '')) ? 'own' : null;
      out.push({ sheet: ws.name, row: n, kind, date, prod, unit: str(get('unit')) || 'Шт', qty, place: str(get('place')), no: str(get('no')), car: str(get('car')), cost });
    }
  });
  return out;
}

/* ---------- eksport ---------- */
const FONT = { name: 'Calibri', size: 11 };
const BOLD = { ...FONT, bold: true };
const MONEY = '_-* #,##0_-;-* #,##0_-;_-* "-"??_-;_-@_-';
const thin = { style: 'thin' };
const BOX = { top: thin, left: thin, bottom: thin, right: thin };
const HEAD_BOX = { top: { style: 'medium' }, left: thin, bottom: { style: 'medium' }, right: thin };
const GREEN = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF92D050' } };
const CENTER = { horizontal: 'center', vertical: 'middle', wrapText: true };
const excelDate = (iso) => new Date(iso + 'T00:00:00Z');

/** Reyslar: bir sana + накладная (yoki mashina) — bitta guruh, kataklari birlashtiriladi */
function trips(rows) {
  const list = [];
  const map = new Map();
  for (const r of rows) {
    let t = map.get(r.tripKey);
    if (!t) { t = { key: r.tripKey, rows: [], first: r }; map.set(r.tripKey, t); list.push(t); }
    t.rows.push(r);
  }
  return list;
}

function sheetName(base, used) {
  let name = String(base).replace(/[\\/?*[\]:]/g, '-').slice(0, 28) || 'Varaq';
  let k = 2;
  const orig = name;
  while (used.has(name.toLowerCase())) name = `${orig} (${k++})`;
  used.add(name.toLowerCase());
  return name;
}
export const contractTitle = (o) => {
  const m = String(o.contractNo || '').match(/(\d+)\s*$/);
  return m ? `ЕКМ-№${m[1]}` : `Буюртма №${o.no}`;
};

function header(ws, r, labels, startCol) {
  const row = ws.getRow(r);
  row.height = 30.75;
  labels.forEach((l, i) => { const c = row.getCell(startCol + i); c.value = l; c.font = BOLD; c.alignment = CENTER; c.border = HEAD_BOX; });
}

/** Jo'natmalar varag'i (bitta shartnoma). rows: [{date, code, qty, place, dispatchNo, vehicle, tripKey, cost:{amount,own}, pdf}] */
function shipmentSheet(ws, order, rows) {
  ws.columns = [{ width: 3 }, { width: 3 }, { width: 3 }, { width: 10.14 }, { width: 13.71 }, { width: 15.29 }, { width: 9.14 }, { width: 9.14 }, { width: 18 }, { width: 15.14 }, { width: 14.71 }, { width: 15 }, { width: 3 }, { width: 16 }, { width: 8 }];
  const t1 = ws.getCell('D2');
  t1.value = order.title || `${contractTitle(order)} — ${order.customer || ''}`.trim();
  t1.font = { ...BOLD, size: 13 };
  ws.mergeCells('D2:L2');
  header(ws, 4, ['№', 'Дата отправки', 'Наимования изделия', 'Изм-я', 'Кол-во', 'Обекть', 'Нумер Накладная', 'Нумер Машина', 'Сумма логистика'], 4);
  let r = 5;
  const first = r;
  trips(rows).forEach((t, i) => {
    const start = r;
    for (const x of t.rows) {
      const row = ws.getRow(r);
      const set = (c, v, extra = {}) => { const cell = row.getCell(c); cell.value = v; cell.font = FONT; cell.alignment = CENTER; cell.border = BOX; Object.assign(cell, extra); if (x.pdf) cell.fill = GREEN; };
      set(4, i + 1);
      set(5, excelDate(t.first.date), { numFmt: 'dd.mm.yyyy' });
      set(6, x.code);
      set(7, 'Шт');
      set(8, x.qty);
      set(9, t.first.place || null);
      set(10, t.first.dispatchNo ? '№' + String(t.first.dispatchNo).replace(/^№\s*/, '') : null);
      set(11, t.first.vehicle || null);
      const cost = t.first.cost;
      set(12, cost?.own ? 'Свои' : cost?.amount ?? null, { numFmt: MONEY });
      r++;
    }
    if (r - start > 1) for (const c of ['D', 'E', 'I', 'J', 'K', 'L']) ws.mergeCells(`${c}${start}:${c}${r - 1}`);
  });
  const last = Math.max(r - 1, first);
  const tot = ws.getRow(r);
  ws.mergeCells(`D${r}:K${r}`);
  tot.getCell(4).value = 'Итого';
  tot.getCell(4).font = { ...BOLD, size: 14 };
  tot.getCell(4).alignment = CENTER;
  tot.getCell(12).value = { formula: `SUM(L${first}:L${last})` };
  tot.getCell(12).font = BOLD;
  tot.getCell(12).numFmt = MONEY;
  for (let c = 4; c <= 12; c++) tot.getCell(c).border = HEAD_BOX;
  // o'ng tomonda: mahsulot bo'yicha jami jo'natilgan
  const sums = new Map();
  for (const x of rows) sums.set(x.code, (sums.get(x.code) || 0) + x.qty);
  ws.mergeCells('N4:O4');
  const h = ws.getCell('N4');
  h.value = 'Отправили'; h.font = BOLD; h.alignment = CENTER; h.border = HEAD_BOX;
  let k = 5;
  for (const [code, q] of sums) {
    const a = ws.getCell(`N${k}`), b = ws.getCell(`O${k}`);
    a.value = code; b.value = q; a.font = FONT; b.font = BOLD; a.border = BOX; b.border = BOX; a.alignment = CENTER; b.alignment = CENTER;
    k++;
  }
  ws.views = [{ state: 'frozen', ySplit: 4 }];
}

/** Приход varag'i */
function incomingSheet(ws, list) {
  ws.columns = [{ width: 3 }, { width: 3 }, { width: 3 }, { width: 10.14 }, { width: 13.71 }, { width: 15.29 }, { width: 9.14 }, { width: 9.14 }, { width: 15 }, { width: 15.14 }, { width: 14.71 }, { width: 15 }, { width: 3 }, { width: 16 }, { width: 8 }];
  header(ws, 2, ['№', 'Дата отправки', 'Наимования изделия', 'Изм-я', 'Кол-во', 'Откуда', 'Нумер Накладная', 'Нумер Машина', 'Сумма логистика'], 4);
  let r = 3;
  const first = r;
  const groups = trips(list.map((x) => ({ ...x, tripKey: x.date + '|' + (x.dispatchNo || x.vehicle) })));
  groups.forEach((t, i) => {
    const start = r;
    for (const x of t.rows) {
      const row = ws.getRow(r);
      const set = (c, v, extra = {}) => { const cell = row.getCell(c); cell.value = v; cell.font = FONT; cell.alignment = CENTER; cell.border = BOX; Object.assign(cell, extra); };
      set(4, i + 1);
      set(5, excelDate(t.first.date), { numFmt: 'dd.mm.yyyy' });
      set(6, x.product);
      set(7, x.unit || 'Шт');
      set(8, x.qty);
      set(9, t.first.source || null);
      set(10, t.first.dispatchNo ? '№' + String(t.first.dispatchNo).replace(/^№\s*/, '') : null);
      set(11, t.first.vehicle || null);
      set(12, t.first.own ? 'Свои' : t.first.amount ?? null, { numFmt: MONEY });
      r++;
    }
    if (r - start > 1) for (const c of ['D', 'E', 'I', 'J', 'K', 'L']) ws.mergeCells(`${c}${start}:${c}${r - 1}`);
  });
  const last = Math.max(r - 1, first);
  ws.mergeCells(`D${r}:K${r}`);
  const tot = ws.getRow(r);
  tot.getCell(4).value = 'Итого'; tot.getCell(4).font = { ...BOLD, size: 14 }; tot.getCell(4).alignment = CENTER;
  tot.getCell(12).value = { formula: `SUM(L${first}:L${last})` }; tot.getCell(12).font = BOLD; tot.getCell(12).numFmt = MONEY;
  for (let c = 4; c <= 12; c++) tot.getCell(c).border = HEAD_BOX;
  const sums = new Map();
  for (const x of list) sums.set(x.product, (sums.get(x.product) || 0) + x.qty);
  ws.mergeCells('N2:O2');
  const h = ws.getCell('N2'); h.value = 'Получили'; h.font = BOLD; h.alignment = CENTER; h.border = HEAD_BOX;
  let k = 3;
  for (const [p, q] of sums) { const a = ws.getCell(`N${k}`), b = ws.getCell(`O${k}`); a.value = p; b.value = q; a.font = FONT; b.font = BOLD; a.border = BOX; b.border = BOX; a.alignment = CENTER; b.alignment = CENTER; k++; }
  ws.views = [{ state: 'frozen', ySplit: 2 }];
}

/** data: /finance/logistics javobi */
export function buildLogistics(wb, data) {
  const used = new Set();
  incomingSheet(wb.addWorksheet(sheetName('Приход', used)), data.incoming || []);
  const orders = [...(data.orders || [])].sort((a, b) => {
    const na = +(String(a.contractNo).match(/(\d+)\s*$/) || [])[1] || 1e6 + a.no, nb = +(String(b.contractNo).match(/(\d+)\s*$/) || [])[1] || 1e6 + b.no;
    return na - nb || a.no - b.no;
  });
  for (const o of orders) shipmentSheet(wb.addWorksheet(sheetName(contractTitle(o), used)), o, o.rows);
  if (data.unlinked?.length) shipmentSheet(wb.addWorksheet(sheetName('Буюртмасиз', used)), { title: 'Буюртмага боғланмаган жўнатмалар' }, data.unlinked);
  return wb;
}
