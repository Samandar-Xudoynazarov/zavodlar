/**
 * Kalkulyatsiya imzolari: tepada «Тасдиқлайман» (direktor), tagida ПТО. Rasmiy hujjat — har doim o'zbekcha kirillda.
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

/** Hisobot imzo qo'yuvchilaridan ПТО: «Инженер ПТО Худойназаров С.» → «С. Худойназаров» */
function ptoFrom(signers) {
  const line = (signers || []).find((s) => /ПТО|PTO|ИЧТБ/i.test(s)) || "";
  const m = line.match(/(\S+)\s+(\S)\.(?:\s*\S\.)?\s*$/) || null;
  if (m) return `${toCyr(m[2])}. ${toCyr(m[1])}`;
  const r = line.match(/(\S)\.\s*(?:\S\.\s*)?(\S{3,})\s*$/);
  return r ? `${toCyr(r[1])}. ${toCyr(r[2])}` : "";
}

/** Rekvizitlardan olinadigan qiymatlar (sozlanmagan maydonlar uchun) */
export function costSignDefaults(settings) {
  const p = settings?.documentProfile || {};
  const company = String(p.company || settings?.company || "").replace(/["«»“”]/g, "").trim();
  const form = String(p.legalForm || "").trim();
  const title = cyr(p.directorTitle || "direktor");
  return {
    company: company ? `"${cap(cyr(company))}"` : "",
    directorTitle: `${/^(mchj|мчж)$/i.test(form) ? "МЧЖ" : cyr(form)} ${title === "директор" ? "директори" : title}`.trim(),
    director: shortName(p.director),
    ptoTitle: "ПТО муҳандиси",
    pto: ptoFrom(settings?.signers),
  };
}

export function costSign(settings) {
  const d = costSignDefaults(settings);
  const own = settings?.costSign || {};
  return Object.fromEntries(Object.keys(d).map((k) => [k, own[k] || d[k]]));
}

const MONTHS = ["январ", "феврал", "март", "апрел", "май", "июн", "июл", "август", "сентябр", "октябр", "ноябр", "декабр"];
/** "2026-12-24" → «"24" декабр 2026 й.» */
export function costSignDate(date) {
  const [y, m, d] = date.split("-");
  return `"${d}" ${MONTHS[+m - 1]} ${y} й.`;
}
