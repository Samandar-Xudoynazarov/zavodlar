// Face ID bazasidan olingan «Запись о приходе и уходе» faylini o'qiydi: [{personNo, name, inAt, outAt}]
const COLS = { first: 'Имя', last: 'Фамилия', personNo: 'Идентификатор', inDate: 'Check-In Date', inTime: 'Время прихода', outDate: 'Check-Out Date', outTime: 'Регистрация ухода в' };

export async function readFaceExcel(data) {
  const m = await import('exceljs'), wb = new (m.default || m).Workbook();
  await wb.xlsx.load(data);
  const ws = wb.worksheets[0], at = {};
  const plain = (c) => (c.value == null ? '' : c.text.trim()); // birlashtirilgan bo'sh kataklarda c.text xato beradi
  const text = (n, key) => { const v = plain(ws.getRow(n).getCell(at[key])); return v === '-' ? '' : v; };
  let head = 0;
  for (let n = 1; ws && n <= Math.min(ws.rowCount, 30) && !head; n++) {
    ws.getRow(n).eachCell((c, i) => { const k = Object.keys(COLS).find((x) => COLS[x] === plain(c)); if (k) at[k] = i; });
    if (at.personNo) head = n;
  }
  if (Object.keys(COLS).some((k) => !at[k])) throw new Error('Bu Face ID fayli emas: «Запись о приходе и уходе» hisobotini tanlang');
  const rows = [];
  for (let n = head + 1; n <= ws.rowCount; n++) {
    const personNo = text(n, 'personNo');
    if (!personNo) continue;
    const time = (d, h) => (text(n, d) && text(n, h) ? `${text(n, d)} ${text(n, h).slice(0, 5)}` : '');
    rows.push({ personNo, name: `${text(n, 'first')} ${text(n, 'last')}`.trim(), inAt: time('inDate', 'inTime'), outAt: time('outDate', 'outTime') });
  }
  return rows;
}
