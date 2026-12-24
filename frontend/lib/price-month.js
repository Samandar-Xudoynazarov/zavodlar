// Oy narxlari: /finance/prices/:month javobidan shu oyning materiallari va kalkulyatsiyalari.
// Oy yopilgan bo'lsa — muhrdan (snapshot), bo'lmasa — narx tarixidan (history).
import { applyScheme } from "./calc";

/**
 * base — API javobi; current — page.js dagi data (mats, rawProds, schemes, settings).
 * Natija: { mats: Map, prods: Map (andoza qo'llangan), settings, source, snapshotAt, locked }
 */
export function monthCost(base, current) {
  const mats = new Map(current.mats);
  for (const m of base?.materials || []) mats.set(m.id, { ...(current.mats.get(m.id) || {}), ...m });
  const schemes = base?.settings?.costSchemes?.length ? base.settings.costSchemes : current.schemes || [];
  const prods = new Map(current.prods);
  for (const p of base?.products || []) prods.set(p.id, applyScheme({ ...(current.rawProds?.get(p.id) || current.prods.get(p.id) || {}), ...p }, schemes));
  const settings = { ...(current.settings || {}), electrodePct: base?.settings?.electrodePct ?? current.settings?.electrodePct };
  return { mats, prods, settings, source: base?.source || "current", snapshotAt: base?.updatedAt || base?.snapshotAt || null, locked: !!base?.locked };
}

/** Oxirgi (hozirgi) kalkulyatsiya: «Kalkulyatsiya» bo'limi ko'rsatadigan narx, norma va andozalar. monthCost uchun base. */
export const latestBase = (materials, products, settings) => ({
  source: "calc", snapshotAt: null, materials: materials || [], products: products || [],
  settings: { electrodePct: settings?.electrodePct, costSchemes: settings?.costSchemes || [] },
});

/**
 * Material hisoboti qaysi narx bilan ishlaydi:
 *  - oy yopilgan yoki muhri bor — o'sha oy narxlari;
 *  - hali saqlanmagan (yoki avval oxirgi kalkulyatsiya bilan saqlangan) — oxirgi kalkulyatsiya;
 *  - oldin oy narxi bilan saqlangan — o'sha oy narxlari (narx tarixi).
 */
export const usesLatest = ({ report, locked, source }) => !locked && source !== "snapshot" && (!report || report.priceSource === "calc");

/** {materialId: narx} — hisobot qaysi narxlar bilan tuzilganini saqlash uchun */
export const priceMap = (mats) => Object.fromEntries([...mats.values()].filter((m) => m?.id).map((m) => [m.id, +m.price || 0]));

/** Foiz o'zgarish (a → b); a = 0 bo'lsa null */
export const pctChange = (a, b) => (+a ? ((+b - +a) / +a) * 100 : null);
