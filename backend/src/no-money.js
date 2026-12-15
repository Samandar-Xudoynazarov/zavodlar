// Avval kuzatuvchi va kurator pulni ko'rmas edi. 2026-12 dan: kuzatuvchi ham hamma narsani (Moliya bilan) ko'radi,
// faqat o'zgartira olmaydi (access.js). stripMoney yordamchisi kerak bo'lsa qoldirildi.
export const MONEY_KEYS = new Set([
  "price", "excelPrice", "minPrice", "maxPrice", "lastPrice", "prevPrice", "prices",
  "amount", "salary", "cost", "costs", "otherCosts", "originalTotal", "openingBalance", "balance",
  "receivable", "advance", "prodRows", "otherRows", "margin", "vat", "taxRate", "costSchemes",
  "kirimSum", "finance", "rates", "payments", "adjustments", "money", "revenue", "profit",
]);

export function stripMoney(value, depth = 0) {
  if (depth > 40 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((x) => stripMoney(x, depth + 1));
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) if (!MONEY_KEYS.has(k)) out[k] = stripMoney(v, depth + 1);
  return out;
}
