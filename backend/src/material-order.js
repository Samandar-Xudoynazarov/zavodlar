/**
 * Materiallar ro'yxati tartibi.
 * Metall materiallari (armatura, pruttok, sim…) turi bo'yicha birga turadi (nomning birinchi so'zi),
 * tur ichida esa o'lcham bo'yicha kattadan kichikka (28, 25, … 12, 10, 8, 6,5).
 * Shunda keyin qo'shilgan «Арматура … 10мм» oxirga tushib qolmaydi — 12 va 8 orasida turadi.
 * Turlarning o'zaro o'rni va metall bo'lmagan materiallar tartibi o'zgarmaydi (sort ustuni bo'yicha).
 */
const norm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").trim();
const typeOf = (m) => norm(m.name).split(/[\s.,-]+/)[0] || "";
// nomdagi oxirgi son — o'lcham («6,5мм» → 6.5)
const sizeOf = (m) => {
  const all = String(m.name || "").match(/\d+(?:[.,]\d+)?/g);
  return all ? parseFloat(all[all.length - 1].replace(",", ".")) : null;
};
const isMetal = (m) => (m.group ?? m.grp) === "metall";

export function orderMaterials(list) {
  const items = list.map((m, i) => ({ m, i, sort: Number(m.sort) || 0 }));
  // har bir metall turining o'rni — shu turdagi eng birinchi material o'rni
  const typePos = new Map();
  for (const x of items) {
    if (!isMetal(x.m)) continue;
    const t = typeOf(x.m);
    if (!typePos.has(t) || x.i < typePos.get(t)) typePos.set(t, x.i);
  }
  const key = (x) => (isMetal(x.m) ? typePos.get(typeOf(x.m)) : x.i);
  items.sort((a, b) => {
    const ka = key(a), kb = key(b);
    if (ka !== kb) return ka - kb;
    if (!isMetal(a.m) || !isMetal(b.m)) return a.i - b.i;
    const sa = sizeOf(a.m), sb = sizeOf(b.m);
    if (sa != null && sb != null && sa !== sb) return sb - sa;
    if ((sa == null) !== (sb == null)) return sa == null ? 1 : -1;
    return a.i - b.i;
  });
  return items.map((x) => x.m);
}
