// Lokal bazani butunlay tozalash va jadvallarni qaytadan yaratish: npm run db:reset
// Xavfsizlik: .env dagi baza localhost bo'lmasa, hech narsa o'chirilmaydi.
import { dbUrl, getPool, migrate } from "../src/db.js";

const url = dbUrl();
if (!url) {
  console.log("DATABASE_URL topilmadi (.env faylini tekshiring)");
  process.exit(1);
}
const u = new URL(url);
if (!["localhost", "127.0.0.1", "::1"].includes(u.hostname)) {
  console.log(`TO'XTATILDI: baza localhost emas (${u.hostname}). Server bazasini bu buyruq bilan tozalab bo'lmaydi.`);
  process.exit(1);
}
await getPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
console.log(`Baza tozalandi: ${u.pathname.slice(1)}`);
await migrate();
console.log("✓ Jadvallar qaytadan yaratildi. Endi admin va .env dagi APP_PASSWORD bilan kiring.");
await getPool().end();
