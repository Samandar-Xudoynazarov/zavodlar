// Material narxi tarixi va oylik narx muhri.
// Narxlar har oy xarid narxiga (QQSsiz) qarab yangilanadi. Har o'zgarish «qaysi oy uchun» bilan yoziladi,
// shuning uchun istalgan oyning narxini keyin ham aniq tiklash mumkin. Oy yopilganda o'sha oyning
// narxlari va kalkulyatsiyalari finance_month_snapshots jadvaliga muhrlanadi va keyin o'zgarmaydi.
import { one, rows } from "./db.js";
import { getSettings, todayTashkent } from "./common.js";
import { validMonth } from "./valid.js";

export const currentMonth = () => todayTashkent().slice(0, 7);
export const BASE_MONTH = "0000-00"; // boshlang'ich narx (material yaratilganda) — har qanday oydan oldin turadi
export const prevMonth = (m) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7); };

/**
 * Bitta material uchun M oyidagi narx (sof funksiya).
 * entries: shu materialning tarix yozuvlari [{month, oldPrice, newPrice, changedAt, id}]
 *  - M oyi yoki undan oldingi eng oxirgi yozuvning yangi narxi;
 *  - bunday yozuv bo'lmasa — M dan keyingi birinchi yozuvning eski narxi (o'sha paytgacha shu narx turgan);
 *  - tarix umuman bo'lmasa — hozirgi narx.
 */
export function priceForMonth(entries, month, current) {
  const list = [...(entries || [])].sort(
    (a, b) => a.month.localeCompare(b.month) || new Date(a.changedAt) - new Date(b.changedAt)
  );
  let found = null;
  for (const e of list) if (e.month <= month) found = e;
  if (found) return +found.newPrice || 0;
  const next = list.find((e) => e.month > month);
  if (next) return next.oldPrice === null || next.oldPrice === undefined ? +next.newPrice || 0 : +next.oldPrice || 0;
  return +current || 0;
}

const pickMaterial = (m, price) => ({
  id: m.id, name: m.name, unit: m.unit, group: m.group, code: m.code || "", price: Math.round((+price || 0) * 1e6) / 1e6,
  recipe: m.recipe || [], writeoff: m.writeoff || [], electrodeBase: !!m.electrodeBase, isElectrode: !!m.isElectrode, archived: !!m.archived, sort: m.sort || 0,
});
const pickProduct = (p) => ({ id: p.id, code: p.code, name: p.name, sort: p.sort || 0, norms: p.norms || [], calc: p.calc || {} });

/** Barcha materiallarning M oyidagi narxi (tarixdan) */
export async function monthPrices(c, factoryId, month) {
  const mats = await rows("SELECT * FROM materials WHERE factory_id = $1 ORDER BY sort, name", [factoryId], c);
  const hist = await rows("SELECT id, material_id, month, old_price, new_price, changed_at FROM material_price_history WHERE factory_id = $1", [factoryId], c);
  const byMat = new Map();
  for (const h of hist) (byMat.get(h.materialId) || byMat.set(h.materialId, []).get(h.materialId)).push(h);
  return mats.map((m) => pickMaterial(m, priceForMonth(byMat.get(m.id), month, m.price)));
}

/** Narx o'zgarishini tarixga yozadi (bir xil narx — yozilmaydi) */
export async function recordPriceChange(c, { factoryId, materialId, oldPrice, newPrice, month, user, source = "edit" }) {
  if (oldPrice !== null && oldPrice !== undefined && +oldPrice === +newPrice) return null;
  return one(
    `INSERT INTO material_price_history (factory_id, material_id, month, old_price, new_price, source, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [factoryId, materialId, source === "create" ? BASE_MONTH : validMonth(month) ? month : currentMonth(), oldPrice ?? null, +newPrice || 0, source, user || null],
    c
  );
}

/**
 * Oy muhrini oladi yoki yangilaydi (oy yopilganda).
 * Narxlar har safar tarixdan qayta olinadi (oy qayta ochilib, o'sha oy narxi to'g'rilangan bo'lishi mumkin).
 * Kalkulyatsiyalar esa birinchi muhrdagicha qoladi — keyingi oylarda o'zgartirilgan norma eski oyga tushmasin.
 */
export async function saveSnapshot(c, factoryId, month, user) {
  const materials = await monthPrices(c, factoryId, month);
  const old = await one("SELECT products, settings FROM finance_month_snapshots WHERE factory_id = $1 AND month = $2 FOR UPDATE", [factoryId, month], c);
  let products = old?.products;
  let settings = old?.settings;
  if (!old) {
    products = (await rows("SELECT * FROM products WHERE factory_id = $1 ORDER BY sort, code", [factoryId], c)).map(pickProduct);
    const s = await getSettings(factoryId, c);
    settings = { electrodePct: +s.electrodePct || 0, costSchemes: s.costSchemes || [] };
  }
  return one(
    `INSERT INTO finance_month_snapshots (factory_id, month, materials, products, settings, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (factory_id, month) DO UPDATE SET materials = EXCLUDED.materials, updated_at = now()
     RETURNING month, created_at, updated_at, created_by`,
    [factoryId, month, JSON.stringify(materials), JSON.stringify(products), JSON.stringify(settings), user || null],
    c
  );
}

/**
 * M oyi uchun narxlar va kalkulyatsiyalar: muhr bo'lsa — muhrdan, bo'lmasa — narx tarixidan (kalkulyatsiya hozirgisi).
 * source: snapshot | history
 */
export async function monthCostBase(c, factoryId, month) {
  const snap = await one("SELECT * FROM finance_month_snapshots WHERE factory_id = $1 AND month = $2", [factoryId, month], c);
  if (snap) return { month, source: "snapshot", snapshotAt: snap.createdAt, updatedAt: snap.updatedAt, materials: snap.materials, products: snap.products, settings: snap.settings };
  const materials = await monthPrices(c, factoryId, month);
  const products = (await rows("SELECT * FROM products WHERE factory_id = $1 ORDER BY sort, code", [factoryId], c)).map(pickProduct);
  const s = await getSettings(factoryId, c);
  return { month, source: "history", snapshotAt: null, materials, products, settings: { electrodePct: +s.electrodePct || 0, costSchemes: s.costSchemes || [] } };
}
