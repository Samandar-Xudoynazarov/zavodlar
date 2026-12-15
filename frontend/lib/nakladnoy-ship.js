// Накладная ↔ kunlik hisobotdagi jo'natish qatorlari. React'siz sof funksiyalar (testlanadi).
// Bitta mashina + bitta qabul qiluvchi = bitta guruh (bitta накладная).

export const NEW_TRIP = "__new__"; // «Yangi mashina» — накладная yangi qatorlar sifatida qo'shiladi

const num = (v) => +String(v ?? "").replace(/\s/g, "").replace(",", ".") || 0;
export const plateKey = (v) => String(v || "").replace(/\s+/g, "").toUpperCase();

/** Kunlik jo'natish qatorlarini mashina + qayerga bo'yicha guruhlash */
// all=true — hali to'ldirilmagan (mahsulot/soni yo'q) qatorlar ham kiradi (ekrandagi kartalar uchun)
export function groupShipments(ships, orders = [], { all = false } = {}) {
  const m = new Map();
  ships.forEach((s, idx) => {
    if (!all && (!s.productId || !(num(s.qty) > 0))) return;
    const o = orders.find((x) => x.id === s.orderId) || null;
    const k = `${plateKey(s.vehicle)}|${(s.customer || o?.customer || "").trim().toLowerCase()}`;
    if (!m.has(k)) m.set(k, { key: k, vehicle: s.vehicle || "", customer: s.customer || "", order: o, lines: [], dispatchNo: "", dispatchId: null });
    const g = m.get(k);
    g.order ||= o;
    if (s.dispatchId && !g.dispatchId) {
      g.dispatchId = s.dispatchId;
      g.dispatchNo = s.dispatchNo || "✓";
    }
    g.lines.push({ ...s, order: o, idx }); // idx — kunlik hisobotdagi jo'natish qatori
  });
  return [...m.values()];
}

/** Dialog ochilganda: накладнаяsi hali yo'q birinchi mashina, hammasida bo'lsa — yangi mashina */
export function defaultTripKey(groups) {
  return groups.find((g) => !g.dispatchNo)?.key || NEW_TRIP;
}

/**
 * Накладная saqlanganda kunlik hisobotdagi qaysi qatorlar almashtiriladi.
 * Tanlangan mashinaning raqami shaklda boshqasiga o'zgartirilgan bo'lsa — bu boshqa mashina,
 * eski qatorlar joyida qoladi va yangilari qo'shiladi (avval birinchi mashina o'chib ketardi).
 */
export function rowsToReplace(group, car) {
  if (!group) return [];
  if (plateKey(group.vehicle) && plateKey(car) !== plateKey(group.vehicle)) return [];
  return group.lines.map((l) => l.idx);
}

/** Jo'natish ro'yxatiga накладная qatorlarini qo'shish (replaceIdx dagilar olib tashlanadi) */
export function mergeShipments(ships, rows, replaceIdx = []) {
  const drop = new Set(replaceIdx);
  return [...ships.filter((_, i) => !drop.has(i)), ...rows];
}
