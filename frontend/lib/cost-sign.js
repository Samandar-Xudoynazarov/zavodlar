/**
 * Kalkulyatsiya blanki: tepada korxona nomi va sana, tagida «Тасдиқлайди» — ПТО, bosh buxgalter, direktor va muhr joyi.
 * Rasmiy hujjat — har doim o'zbekcha kirillda.
 * Bo'sh qoldirilgan maydon zavod rekvizitlaridan (Boshqaruv) va hisobot imzo qo'yuvchilaridan olinadi,
 * shuning uchun direktor rekvizitlarda almashsa, PDF ham o'zi yangilanadi.
 */
import { toCyr } from "./script";

const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
// toCyr butunlay katta harfli lotin so'zni qisqartma deb qoldiradi — avval kichik harfga o'tkaziladi
const cyr = (s) => toCyr(String(s || "").trim().toLowerCase()).replace(/махсулот/g, "маҳсулот");
const SURNAME = /(ов|ова|ев|ева|ёв|ёва)$/;

/** «MAXMUDOV FAZLIDDIN AMINOVICH» yoki «Fazliddin Maxmudov Aminovich» → «Ф. Махмудов» */
export function shortName(full) {
  const raw = String(full || "").trim();
  if (!raw || raw.includes(".")) return raw; // «Ф. Махмудов» — tayyor
  const words = cyr(raw).split(/\s+/);
  if (words.length === 1) return cap(words[0]);
  const i = Math.max(0, words.findIndex((w) => SURNAME.test(w)));
  const first = words.find((_, j) => j !== i);
  return `${first.charAt(0).toUpperCase()}. ${cap(words[i])}`;
}

/** Hisobot imzo qo'yuvchilaridan: «Инженер ПТО Худойназаров С.» → «С. Худойназаров» */
function signerFrom(signers, role) {
  const line = (signers || []).find((s) => role.test(s)) || "";
  const m = line.match(/(\S+)\s+(\S)\.(?:\s*\S\.)?\s*$/) || null;
  if (m) return `${toCyr(m[2])}. ${toCyr(m[1])}`;
  const r = line.match(/(\S)\.\s*(?:\S\.\s*)?(\S{3,})\s*$/);
  return r ? `${toCyr(r[1])}. ${toCyr(r[2])}` : "";
}

/** Rekvizitlardan olinadigan qiymatlar (sozlanmagan maydonlar uchun) */
export function costSignDefaults(settings) {
  const p = settings?.documentProfile || {};
  const company = String(p.company || settings?.company || "").replace(/["«»“”]/g, "").trim();
  return {
    company: cyr(company).toUpperCase(),
    ptoTitle: "ПТО муҳандиси",
    pto: signerFrom(settings?.signers, /ПТО|PTO|ИЧТБ/i),
    accTitle: "Бош бухгалтер",
    acc: signerFrom(settings?.signers, /бу[хғ]?г?алтер|bux?g'?alter/i),
    directorTitle: cap(cyr(p.directorTitle || "direktor")),
    director: shortName(p.director),
  };
}

export function costSign(settings) {
  const d = costSignDefaults(settings);
  const own = settings?.costSign || {};
  return Object.fromEntries(Object.keys(d).map((k) => [k, own[k] || d[k]]));
}

/** Imzo qatorlari, hujjatdagi tartibda: [lavozim, ism]. Direktor oxirida — tagida muhr joyi */
export const signLines = (s) => [[s.ptoTitle, s.pto], [s.accTitle, s.acc], [s.directorTitle, s.director]];

const MONTHS = ["январ", "феврал", "март", "апрел", "май", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];
/** "2026-12-24" → «"24" декабр 2026 й.» */
export function costSignDate(date) {
  const [y, m, d] = date.split("-");
  return `"${d}" ${MONTHS[+m - 1]} ${y} й.`;
}
