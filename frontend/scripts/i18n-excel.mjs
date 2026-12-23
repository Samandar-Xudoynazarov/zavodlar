// Tarjimalar bilan Excel orqali ishlash. frontend papkasidan ishga tushiriladi:
//   npm run i18n                       bo'limlar bo'yicha holat jadvali
//   npm run i18n:export                faqat tarjimasi yo'q matnlar → tarjimalar.xlsx
//   npm run i18n:export -- --all       hamma matn (tekshirib, tuzatish uchun)
//   npm run i18n:import -- fayl.xlsx   to'ldirilgan faylni dasturga qaytarish (lib/dict-import.js)
// Bo'sh katak hech narsani o'chirmaydi; to'ldirilgani shu tildagi tarjimani yangilaydi.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
import { loadDict, normApos, root, scan } from "./i18n-scan.mjs";

const { toCyr } = await import(pathToFileURL(join(root, "lib/script.js")).href);
const OUT = join(root, "lib/dict-import.js");
const HEAD = ["Bo'lim", "ID", "Qayerda", "O'zbekcha (lotin)", "Ўзбекча (кирилл)", "Русский"];
const idOf = (key) => createHash("sha1").update(normApos(key)).digest("hex").slice(0, 10);
const [cmd = "status", ...args] = process.argv.slice(2);

const { DICT, ruOf } = await loadDict();
const kr = new Map(Object.entries(DICT.kr).map(([k, v]) => [normApos(k), v]));
const items = scan().items.map((e) => ({ ...e, id: idOf(e.key), kr: kr.get(normApos(e.key)) ?? toCyr(e.key), ru: ruOf(e.key) }));

function status() {
  const by = new Map();
  for (const e of items) {
    const r = by.get(e.section) || by.set(e.section, { Matn: 0, UZ: 0, "ЎЗ": 0, RU: 0, "Yo'q": 0 }).get(e.section);
    r.Matn++, r.UZ++, r["ЎЗ"]++;
    e.ru === undefined ? r["Yo'q"]++ : r.RU++;
  }
  console.table(Object.fromEntries(by));
  console.log(`Jami ${items.length} ta matn, ruschasi yo'q: ${items.filter((e) => e.ru === undefined).length} ta`);
}

async function exportFile() {
  const all = args.includes("--all");
  const file = resolve(args.find((a) => !a.startsWith("--")) || "tarjimalar.xlsx");
  const list = items.filter((e) => all || e.ru === undefined).sort((a, b) => a.section.localeCompare(b.section) || a.files[0].localeCompare(b.files[0], "en", { numeric: true }));
  if (!list.length) return console.log("Tarjimasi yo'q matn qolmagan.");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Tarjimalar", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = HEAD.map((header, i) => ({ header, width: [20, 13, 30, 60, 60, 60][i] }));
  for (const e of list) ws.addRow([e.section, e.id, e.files[0], e.key, e.kr, e.ru ?? ""]);
  ws.getRow(1).font = { bold: true };
  ws.eachRow((row, n) => {
    row.alignment = { wrapText: true, vertical: "top" };
    if (n > 1 && !row.getCell(6).value) row.getCell(6).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } };
  });
  ws.autoFilter = "A1:F1";
  await wb.xlsx.writeFile(file);
  console.log(`${list.length} ta matn → ${file}`);
}

const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
async function importFile() {
  if (!args[0]) throw new Error("Fayl nomini yozing: npm run i18n:import -- tarjimalar.xlsx");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(readFileSync(resolve(args[0])));
  const ws = wb.worksheets[0];
  const head = {};
  ws.getRow(1).eachCell((c, i) => (head[c.text.trim()] = i));
  for (const h of ["ID", HEAD[4], HEAD[5]]) if (!head[h]) throw new Error(`«${h}» ustuni topilmadi`);

  const { RU_IMPORT, KR_IMPORT } = await import(pathToFileURL(OUT).href);
  const byId = new Map(items.map((e) => [e.id, e]));
  const ru = { ...RU_IMPORT }, krOut = { ...KR_IMPORT };
  let saved = 0;
  const bad = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const id = row.getCell(head.ID).text.trim();
    if (!id) return;
    const e = byId.get(id);
    if (!e) return bad.push(`${n}-qator: bu matn dasturda endi yo'q (${id})`);
    for (const [col, old, to] of [[HEAD[5], e.ru, ru], [HEAD[4], e.kr, krOut]]) {
      const v = row.getCell(head[col]).text.trim();
      if (!v || v === old) continue;
      if (vars(v) !== vars(e.key)) { bad.push(`${n}-qator, ${col}: {…} belgilar asl matndagidek qolishi kerak: ${e.key}`); continue; }
      to[normApos(e.key)] = v;
      saved++;
    }
  });
  const block = (name, o) => `export const ${name} = {\n${Object.keys(o).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(o[k])},\n`).join("")}};\n`;
  writeFileSync(OUT, "// Excel'dan olingan tarjimalar. Qo'lda yozilmaydi: npm run i18n:import -- fayl.xlsx\n// Boshqa lug'at fayllaridagi shu kalitdan ustun turadi.\n" + block("RU_IMPORT", ru) + "\n" + block("KR_IMPORT", krOut));
  bad.forEach((b) => console.log("! " + b));
  console.log(`Yangilandi: ${saved} ta tarjima. O'tkazib yuborildi: ${bad.length} ta qator.`);
  if (bad.length) process.exitCode = 1;
}

const run = { status, export: exportFile, import: importFile }[cmd];
if (!run) throw new Error("Buyruq: status, export yoki import");
await run();
