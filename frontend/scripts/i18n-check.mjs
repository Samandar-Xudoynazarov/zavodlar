// Tarjima va alifbo tekshiruvi:  node scripts/i18n-check.mjs
//  1) lotin ↔ kirill o'girish va qidiruv to'g'ri ishlashini tekshiradi
//  2) ekran, ro'yxat va server matnlarining ruschasi borligini tekshiradi (i18n-scan.mjs)
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadDict, scan } from "./i18n-scan.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { toCyr, toLat, matches } = await import(pathToFileURL(join(root, "lib/script.js")).href);

let failed = 0;
const eq = (label, got, want) => {
  if (got !== want) {
    failed++;
    console.log(`✗ ${label}: «${got}», kutilgan «${want}»`);
  }
};

// 1) o'girish
for (const [lat, cyr] of [
  ["Yo'l", "Йўл"], ["Yo‘q", "Йўқ"], ["yoki", "ёки"], ["Sex", "Цех"], ["Aksiya", "Акция"], ["Stansiya", "Станция"],
  ["Konsert", "Концерт"], ["Rayon", "Район"], ["Metall konstruksiya", "Металл конструкция"], ["O‘zbekiston", "Ўзбекистон"],
  ["Sentyabr", "Сентябрь"], ["Ma'lumot", "Маълумот"], ["Yevro", "Евро"], ["Kalkulyatsiya", "Калькуляция"], ["Pensiya", "Пенсия"],
  ["PTO hisoboti", "PTO ҳисоботи"], ["Shartnoma №{n}", "Шартнома №{n}"],
]) eq(`toCyr(${lat})`, toCyr(lat), cyr);

for (const [cyr, lat] of [
  ["Цех бошлиғи", "Sex boshlig'i"], ["Ахмедов Ўткир", "Axmedov O'tkir"], ["Ёқилғи", "Yoqilg'i"], ["Евро", "Yevro"],
  ["Акция", "Aksiya"], ["Маълумот", "Ma'lumot"], ["Иванов Сергей", "Ivanov Sergey"],
]) eq(`toLat(${cyr})`, toLat(cyr), lat);

for (const [hay, q] of [
  ["Ахмедов", "Axmedov"], ["Ахмедов", "ahmedov"], ["G'ulomov", "Гуломов"], ["Ғуломов", "gulomov"], ["Цех №2", "sex"],
  ["Konsert zali", "концерт"], ["Евро", "evro"], ["ООО «Бетон Сервис»", "beton"], ["Ф5", "f5"],
]) eq(`matches(${hay}, ${q})`, matches(hay, q), true);
eq("matches(Beton, Metall)", matches("Beton", "Metall"), false);

// 2) ruscha tarjima qamrovi
const { items } = scan();
const { ruOf } = await loadDict();
const missing = items.filter((e) => ruOf(e.key) === undefined);
for (const e of missing) console.log(`! ruschasi yo'q (${e.files[0]}): ${e.key}`);

if (failed) {
  console.log(`\n${failed} ta o'girish/qidiruv xatosi`);
  process.exit(1);
}
console.log(`\nO'girish va qidiruv: OK. Ruschasi yo'q matnlar: ${missing.length} ta${missing.length ? " (npm run i18n:export)" : ""}.`);
