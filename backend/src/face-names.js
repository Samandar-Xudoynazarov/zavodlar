// Face ID va Zavodlardagi ismlar yozilishi farq qilganda o'xshash xodimni TAKLIF qiladi (o'zi bog'lamaydi, odam tasdiqlaydi)
const LETTERS = { а: 'a', б: 'b', в: 'v', г: 'g', ғ: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', қ: 'k', л: 'l', м: 'm', н: 'n', о: 'o', ў: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ҳ: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', q: 'k', h: 'x' };
const SUFFIX = new Set(['ogli', 'ugli', 'kizi']);
/** Alifbo va imlo farqlarisiz so'zlar: «Худойназаров» va «Xudoynazarov» bir xil chiqadi */
export const nameWords = (v) => String(v).toLowerCase().replace(/[ʻʼ‘’`']/g, '')
  .replace(/sh|ch/g, (x) => (x === 'sh' ? 'ш' : 'ч')).replace(/./gu, (c) => LETTERS[c] ?? c)
  .replace(/dj/g, 'j').replace(/ye/g, 'e').split(/[^a-z]+/).filter((w) => w && !SUFFIX.has(w));

function likeness(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}
function score(a, b) {
  const [short, long] = a.length <= b.length ? [a, [...b]] : [b, [...a]];
  if (short.length < 2) return 0;
  let sum = 0;
  for (const w of short) {
    const best = long.map((x) => likeness(w, x)), i = best.indexOf(Math.max(...best));
    if (best[i] < 0.7) return 0; // Karim va Salim — familiyasi bir xil bo'lsa ham boshqa odam
    sum += best[i];
    long.splice(i, 1);
  }
  return sum / short.length;
}
export function suggestEmployee(name, employees) {
  const words = nameWords(name);
  const [first, second] = employees.map((e) => ({ e, s: score(words, nameWords(e.name)) })).filter((x) => x.s >= 0.8).sort((x, y) => y.s - x.s);
  return first && (!second || first.s - second.s >= 0.05) ? first.e : null;
}
