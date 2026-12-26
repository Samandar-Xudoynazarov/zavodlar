import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { readFaceExcel } from '../lib/face-excel.js';

const HEAD = ['Имя', 'Фамилия', 'Идентификатор', 'Дата', 'Check-In Date', 'Время прихода', 'Check-Out Date', 'Регистрация ухода в', 'Длительность'];
async function file(rows, head = HEAD) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Sheet1');
  ws.mergeCells('A1:I3'); // haqiqiy faylda logotip joyi: bo'sh birlashtirilgan kataklar
  ws.getRow(4).values = ['Запись о приходе и уходе'];
  ws.getRow(8).values = head;
  rows.forEach((r, i) => { ws.getRow(9 + i).values = r; });
  return wb.xlsx.writeBuffer();
}
test('reads arrivals and departures, "-" means none', async () => {
  const rows = await readFaceExcel(await file([
    ['Ali Vali ogli', 'Karimov', '000000201', '2026-12-25', '2026-12-25', '07:52', '-', '-', '00 : 00'],
    ['Olim', 'Salimov', '9571860173', '2026-12-25', '2026-12-25', '08:00', '2026-12-26', '02:10', '18 : 10'],
  ]));
  assert.deepEqual(rows, [
    { personNo: '000000201', name: 'Ali Vali ogli Karimov', inAt: '2026-12-25 07:52', outAt: '' },
    { personNo: '9571860173', name: 'Olim Salimov', inAt: '2026-12-25 08:00', outAt: '2026-12-26 02:10' },
  ]);
});
test('refuses another workbook', async () => {
  await assert.rejects(readFaceExcel(await file([], ['A', 'B'])), /Face ID fayli emas/);
});
