// Zaxira nusxadan tiklash («Boshqaruv → Zaxira nusxa» bergan zavod-backup-….json).
//
//   npm run restore -- zavod-backup-2026-10-01-18-30.json          — nima tiklanishini ko'rsatadi
//   npm run restore -- zavod-backup-2026-10-01-18-30.json --yes    — tiklaydi
//
// Zaxira qaysi zavod(lar)niki bo'lsa, faqat o'sha zavod(lar)ning ma'lumoti almashtiriladi.
// Tiklashdan oldin joriy holat zavod-avto-zaxira-….json fayliga saqlanadi. Hammasi bitta tranzaksiyada:
// xato chiqsa, bazaga tegilmaydi. Foydalanuvchilar va parollar o'zgarmaydi.
import fs from "node:fs";
import { migrate, getPool, tx } from "../src/db.js";
import { BACKUP_TABLES } from "../src/app.js";
import { collectRefs, hasFile, importFiles, rowToDisk, filesDir } from "../src/file-store.js";

const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith(".json"));
const yes = args.includes("--yes");
if (!file) {
  console.log("Foydalanish: npm run restore -- <zavod-backup-….json> [--yes]");
  process.exit(1);
}
const backup = JSON.parse(fs.readFileSync(file, "utf8"));
if (backup.app !== "zavodlar" || backup.format !== 2 || !backup.data) {
  console.log(backup.app === "pto" ? "Bu eski ilova (MongoDB) zaxirasi — uning uchun: npm run import-mongo" : "Bu fayl zaxira nusxa emas");
  process.exit(1);
}
const D = backup.data;
if(Object.hasOwn(D,'hr_departments')&&!Array.isArray(D.hr_departments))throw new Error('Bo‘limlar zaxirasi noto‘g‘ri');
if(Object.hasOwn(D,'hr_staff_positions')&&!Array.isArray(D.hr_staff_positions))throw new Error('Shtat jadvali zaxirasi noto‘g‘ri');
const HR_TABLES = ['hr_employees', 'hr_rates', 'hr_months', 'hr_payments', 'hr_events'];
const NEW_HR_TABLES=['hr_records','hr_leave_allowances'];
const PERSONNEL_TABLES=['hr_employers','hr_employment_docs','hr_employee_files'];
const hasCompany=Object.hasOwn(D,'hr_company_files');
if(hasCompany&&!Array.isArray(D.hr_company_files))throw new Error('Korxona hujjatlari zaxirasi noto‘g‘ri');
const hasPersonnel=PERSONNEL_TABLES.some(t=>Object.hasOwn(D,t));
if(hasPersonnel&&PERSONNEL_TABLES.some(t=>!Array.isArray(D[t])))throw new Error('Shaxsiy delo zaxirasi to‘liq emas');
const hasNewHr=NEW_HR_TABLES.some(t=>Object.hasOwn(D,t));
if(hasNewHr&&NEW_HR_TABLES.some(t=>!Array.isArray(D[t])))throw new Error('Kadrlar boshqaruvi zaxirasi to‘liq emas');
const hasHr = HR_TABLES.some(t => Object.hasOwn(D, t));
if (hasHr && HR_TABLES.some(t => !Array.isArray(D[t]))) throw new Error('Kadrlar zaxirasi to‘liq emas');
const FINANCE_TABLES=['finance_order_progress','finance_invoices','finance_receipts'];
const hasFinance=FINANCE_TABLES.some(t=>Object.hasOwn(D,t));
if(hasFinance&&FINANCE_TABLES.some(t=>!Array.isArray(D[t])))throw new Error('Moliyaviy zaxira to‘liq emas');
const hasMaterialInvoices=Object.hasOwn(D,'material_invoices');
if(hasMaterialInvoices&&!Array.isArray(D.material_invoices))throw new Error('Material fakturalari zaxirasi noto‘g‘ri');
const settlementTables=['supplier_entries','supplier_allocations'];
const hasSettlements=settlementTables.some(t=>Object.hasOwn(D,t));
if(hasSettlements&&(!hasMaterialInvoices||settlementTables.some(t=>!Array.isArray(D[t]))))throw new Error('Ta’minotchilar hisob-kitobi zaxirasi to‘liq emas');
const hasDispatch=Object.hasOwn(D,'dispatch_documents');
if(hasDispatch&&!Array.isArray(D.dispatch_documents))throw new Error('Накладная arxivi noto‘g‘ri');
const fids = (D.factories || []).map((f) => f.id);
console.log(`Zaxira: ${backup.createdAt} (${backup.createdBy}), zavodlar: ${(D.factories || []).map((f) => f.name).join(", ")}`);
console.log(backup.counts);
if (!yes) {
  console.log("\nTiklash uchun oxiriga --yes qo'shing. Shu zavodlarning hozirgi ma'lumoti zaxiradagisi bilan almashtiriladi.");
  process.exit(0);
}

await migrate();
const pool = getPool();
// Fayllar (PDF, rasm) diskda saqlanadi: zaxirada fayllar bo'lsa — diskka yoziladi, havolalar tekshiriladi
console.log(`Fayllar papkasi: ${filesDir()}`);
if (backup.files) console.log(`Zaxiradagi fayllar diskka yozildi: ${await importFiles(backup.files)} ta`);
{
  let missing = 0;
  for (const ref of collectRefs(D)) if (!(await hasFile(ref))) missing++;
  if (missing) console.log(`DIQQAT: ${missing} ta fayl serverda yo'q (zaxira fayllarsiz olingan). Ma'lumot tiklanadi, lekin bu PDF/rasmlar ochilmaydi. Fayllar bilan olingan zaxiradan foydalaning yoki fayllar papkasini ham tiklang.`);
}
// 1) joriy holatni saqlab qo'yamiz
const now = await tx(async (c) => {
  await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
  const data = {};
  for (const t of BACKUP_TABLES) {
    const col = t === "factories" ? "id" : "factory_id";
    data[t] = (await c.query(`SELECT * FROM ${t} WHERE ${col} = ANY($1::uuid[])`, [fids])).rows;
  }
  return data;
});
const autoName = `zavod-avto-zaxira-${new Date(Date.now() + 5 * 36e5).toISOString().slice(0, 16).replace(/[T:]/g, "-")}.json`;
fs.writeFileSync(autoName, JSON.stringify({ app: "zavodlar", format: 2, db: "postgres", createdAt: new Date().toISOString(), createdBy: "restore", data: now }));
console.log(`Joriy holat saqlandi: ${autoName}`);

// 2) almashtirish (bog'lanishlar tartibida: avval bolalar o'chiriladi, keyin ota-onalar qo'shiladi)
const ORDER = ["factories", "settings", "materials", "products", "targets", "orders", "days", "inventories", "movements", "suppliers", "product_moves", "vehicle_logs", "acct_reports", "month_plans", "counters"];
// Older backups have no personnel data: preserve existing personnel tables.
if((hasNewHr||hasPersonnel||hasCompany||Object.hasOwn(D,'hr_staff_positions'))&&!hasHr)throw new Error('Kadrlar zaxirasi to‘liq emas');
if (hasHr) ORDER.push(...(Array.isArray(D.hr_departments)?['hr_departments']:[]),...(Array.isArray(D.hr_staff_positions)?['hr_staff_positions']:[]),...HR_TABLES,...(hasNewHr?NEW_HR_TABLES:[]),...(hasPersonnel?PERSONNEL_TABLES:[]),...(hasCompany?['hr_company_files']:[]));
// A legacy HR backup must not remove employees referenced by newer dossiers.
const preserveEmployeeRows=hasHr&&(!hasNewHr||!hasPersonnel);
if(hasDispatch)ORDER.push('dispatch_documents');
if(hasFinance)ORDER.push(...FINANCE_TABLES);
if(hasMaterialInvoices)ORDER.push('material_invoices');
if(Array.isArray(D.finance_contracts))ORDER.push('finance_contracts');
if(hasSettlements)ORDER.push(...settlementTables);
if(Array.isArray(D.material_invoice_matches))ORDER.push('material_invoice_matches');
if(Object.hasOwn(D,'legacy_shipments')){if(!Array.isArray(D.legacy_shipments))throw new Error('Eski jo‘natmalar zaxirasi noto‘g‘ri');ORDER.push('legacy_shipments');}
if(Object.hasOwn(D,'factory_imports')){if(!Array.isArray(D.factory_imports))throw new Error('Import arxivi noto‘g‘ri');ORDER.push('factory_imports');}
if(Object.hasOwn(D,'day_reviews')){if(!Array.isArray(D.day_reviews))throw new Error('Hisobot tasdiqlash tarixi noto‘g‘ri');ORDER.push('day_reviews');}
// Tabel PDF arxivi: eski zaxirada bo'lmasa, mavjud fayllar o'chirilmaydi
if(Object.hasOwn(D,'hr_timesheet_files')){if(!Array.isArray(D.hr_timesheet_files))throw new Error('Tabel arxivi zaxirasi noto‘g‘ri');ORDER.push('hr_timesheet_files');}
// Moliya: yopilgan oylar va mijozlarning boshlang'ich qoldig'i (eski zaxirada bo'lmasa — mavjudlari saqlanadi)
for(const t of ['finance_period_locks','finance_customer_openings','finance_cash_accounts','finance_cash_entries','quality_tests','glossary','finance_reconciliation_acts','material_price_history','finance_month_snapshots','acct_report_versions','logistics_costs','logistics_incoming','hr_face_events','hr_face_days','hr_face_links','cost_signed_files'])if(Object.hasOwn(D,t)){if(!Array.isArray(D[t]))throw new Error('Moliyaviy zaxira noto‘g‘ri: '+t);ORDER.push(t);}
const JSONB = new Set(["document_profile","signed_pdf","lines", "items", "rows", "customers", "extra_cols", "signers", "opening", "calc_template", "cost_schemes", "cost_sign", "plan", "recipe", "writeoff", "norms", "calc", "notes", "production", "materials", "shipments", "created_by", "approved_by", "updated_by"]);
for (const key of ['locked_by','reopened_by','changed_by','saved_by','prices','products','settings']) JSONB.add(key);
for (const key of ['history','source_data','previous_data','counts','work_days','holidays','attendance','adjustments','snapshot','closed_by','voided_by','actor','detail','profile','decided_by','payload','issued_by','uploaded_by','parsed','comparison']) JSONB.add(key);
try {
  await tx(async (c) => {
    if(!Object.hasOwn(D,'day_reviews')&&(await c.query('SELECT 1 FROM day_reviews WHERE factory_id=ANY($1::uuid[]) LIMIT 1',[fids])).rowCount)throw new Error('Bu eski zaxirada hisobot tasdiqlash tarixi yo‘q. Yangi to‘liq zaxiradan foydalaning.');
    for(const t of ['finance_contracts','material_invoice_matches']){
      if(Object.hasOwn(D,t)&&!Array.isArray(D[t]))throw new Error('Moliyaviy zaxira noto‘g‘ri: '+t);
      if(!Object.hasOwn(D,t)&&(await c.query('SELECT 1 FROM '+t+' WHERE factory_id=ANY($1::uuid[]) LIMIT 1',[fids])).rowCount)throw new Error('Bu eski zaxirada shartnomalar yoki bog‘langan kirimlar yo‘q. To‘liq zaxiradan foydalaning.');
    }
    if(!hasSettlements&&(await c.query('SELECT 1 FROM supplier_entries WHERE factory_id=ANY($1::uuid[]) LIMIT 1',[fids])).rowCount)throw new Error('Bu eski zaxirada ta’minotchilar hisob-kitobi yo‘q. To‘liq zaxiradan foydalaning.');
    if(!Object.hasOwn(D,'legacy_shipments')&&(await c.query('SELECT 1 FROM legacy_shipments WHERE factory_id=ANY($1::uuid[]) LIMIT 1',[fids])).rowCount)throw new Error('Bu eski zaxirada eski jo‘natmalar yo‘q. Yangi to‘liq zaxiradan foydalaning.');
    if(!hasMaterialInvoices&&(await c.query('SELECT 1 FROM material_invoices WHERE factory_id=ANY($1::uuid[]) LIMIT 1',[fids])).rowCount)throw new Error('Eski zaxirada material fakturalari yo‘q. Yangi to‘liq zaxiradan foydalaning.');
    if(!hasFinance){
      for(const table of FINANCE_TABLES){const existing=await c.query('SELECT 1 FROM '+table+' WHERE factory_id=ANY($1::uuid[]) LIMIT 1',[fids]);if(existing.rowCount)throw new Error('Bu eski zaxirada moliyaviy ma’lumotlar yo‘q. Faktura va to‘lovlar saqlanishi uchun yangi to‘liq zaxiradan foydalaning.');}
    }
    for (const t of [...ORDER].reverse()) {
      if (t === "factories") continue; // zavod qatorlari yangilanadi (foydalanuvchilar ularga bog'langan)
      if (t === 'hr_employees' && preserveEmployeeRows) continue;
      await c.query(`DELETE FROM ${t} WHERE factory_id = ANY($1::uuid[])`, [fids]);
    }
    // Zaxira boshqa versiyadagi bazadan olingan bo'lsa (masalan, keyin olib tashlangan ustun), bu bazada yo'q ustunlar tashlab yuboriladi
    const known = {}, skipped = new Set();
    const columnsOf = async (t) => (known[t] ??= new Set((await c.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1", [t])).rows.map((r) => r.column_name)));
    for (const t of ORDER) {
      const tableCols = await columnsOf(t);
      for (const src of D[t] || []) {
        // eski zaxira: fayl bazada (base64) — tiklashda diskka ko'chiriladi
        let row = await rowToDisk(t, src);
        // eski zaxiralar: buyurtmada bitta mahsulot (product_id, qty, price) yoki «lines» ustuni → items
        if (t === "orders" && !row.items) {
          const { product_id, qty, price, lines, ...rest } = row;
          const list = Array.isArray(lines) && lines.length ? lines : product_id ? [{ productId: product_id, qty: +qty || 0, price: +price || 0 }] : [];
          row = { ...rest, items: list.map((l) => ({ shippedBefore: 0, ...l })) };
        }
        for (const k of Object.keys(row)) if (!tableCols.has(k)) { skipped.add(`${t}.${k}`); const { [k]: _drop, ...keep } = row; row = keep; }
        const cols = Object.keys(row);
        const vals = cols.map((k) => (JSONB.has(k) && row[k] !== null && !(t === 'hr_employees' && k === 'notes') ? JSON.stringify(row[k]) : row[k]));
        const upsert = t === "factories" || (t === 'hr_employees' && preserveEmployeeRows) ? ` ON CONFLICT (id) DO UPDATE SET ${cols.filter((k) => k !== "id").map((k) => `${k} = EXCLUDED.${k}`).join(", ")}` : "";
        await c.query(`INSERT INTO ${t} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})${upsert}`, vals);
      }
    }
    if (skipped.size) console.log(`Bu bazada yo'q ustunlar tashlab yuborildi: ${[...skipped].join(", ")}`);
  });
  console.log("✓ Tiklandi");
} catch (err) {
  console.log(`✗ Tiklanmadi, bazaga tegilmadi: ${err.message}`);
  process.exitCode = 1;
}
await pool.end();
