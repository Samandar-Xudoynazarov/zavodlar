// Narx tarixi va oylik muhr: /api/finance/prices ostida (moliya rollari — admin, rahbar, buxgalter)
import { Router } from "express";
import { rows, tx } from "../db.js";
import { isId } from "../valid.js";
import { requireMonth, listLocks } from "../finance-period-lock.js";
import { monthCostBase, currentMonth } from "../price-history.js";

const r = Router();
const shift = (m, d) => { const [y, mo] = m.split("-").map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 1)); return t.toISOString().slice(0, 7); };

/** Bitta materialning narx o'zgarishlari (yangisi tepada) */
r.get("/material/:id/history", async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: "Material topilmadi" });
  res.json(await rows(
    "SELECT id, month, old_price, new_price, source, changed_by, changed_at FROM material_price_history WHERE factory_id = $1 AND material_id = $2 ORDER BY month DESC, changed_at DESC LIMIT 500",
    [req.factoryId, req.params.id]
  ));
});

/** Mahsulot kalkulyatsiyasi (norma, materiallar, xarajat qatorlari) qachon o'zgartirilgan — dastur jurnalidan */
r.get("/product/:id/changes", async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: "Mahsulot topilmadi" });
  const list = await rows(
    `SELECT "user", action, created_at, changes FROM audit_log WHERE factory_id = $1 AND entity = 'product' AND entity_id = $2 ORDER BY created_at DESC LIMIT 60`,
    [req.factoryId, req.params.id]
  );
  res.json(list
    .map((a) => ({ at: a.createdAt, user: a.user, action: a.action, paths: [...new Set((a.changes || []).map((c) => String(c.p || "").split(".")[0] === "calc" ? String(c.p).split(".").slice(0, 2).join(".") : String(c.p || "").split(".")[0]))].filter((p) => /^(norms|calc)/.test(p)) }))
    .filter((a) => a.action !== "update" || a.paths.length)
    .slice(0, 20));
});

/**
 * Oyning narxlari va kalkulyatsiya bazasi + oldingi oy narxi va shu oydagi o'zgarishlar.
 * Muhr bo'lsa (oy yopilgan) — muhrdan, bo'lmasa — narx tarixidan.
 */
r.get("/:month", async (req, res) => {
  const month = requireMonth(req.params.month);
  const data = await tx(async (c) => {
    await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    const base = await monthCostBase(c, req.factoryId, month);
    const prev = await monthCostBase(c, req.factoryId, shift(month, -1));
    const changes = await rows(
      "SELECT DISTINCT ON (material_id) material_id, old_price, new_price, changed_by, changed_at FROM material_price_history WHERE factory_id = $1 AND month = $2 ORDER BY material_id, changed_at DESC",
      [req.factoryId, month], c
    );
    const counts = await rows("SELECT material_id, count(*) AS n FROM material_price_history WHERE factory_id = $1 AND month = $2 GROUP BY material_id", [req.factoryId, month], c);
    return { base, prev, changes, counts, locks: await listLocks(req.factoryId, c) };
  });
  const prevPrice = new Map(data.prev.materials.map((m) => [m.id, m.price]));
  const change = new Map(data.changes.map((x) => [x.materialId, x]));
  const count = new Map(data.counts.map((x) => [x.materialId, x.n]));
  const lock = data.locks.find((l) => l.month === month && !l.reopenedAt) || null;
  res.json({
    ...data.base,
    current: month === currentMonth(),
    locked: !!lock,
    lockedAt: lock?.lockedAt || null,
    materials: data.base.materials.map((m) => {
      const ch = change.get(m.id);
      return { ...m, prevPrice: prevPrice.has(m.id) ? prevPrice.get(m.id) : null, changedAt: ch?.changedAt || null, changedBy: ch?.changedBy || null, changes: count.get(m.id) || 0 };
    }),
  });
});

export default r;
