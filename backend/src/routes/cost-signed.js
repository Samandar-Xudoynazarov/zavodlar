// Imzolangan kalkulyatsiyalar arxivi (oylar bo'yicha). Ko'rish hammaga, yuklash va o'chirish — admin, rahbar, pto
import { Router, raw } from "express";
import { one, rows } from "../db.js";
import { WRITE_ROLES } from "../auth.js";
import { writeRoles } from "../access.js";
import { audit } from "../audit.js";
import { isId, ValidationError } from "../valid.js";
import { notFound, todayTashkent, who } from "../common.js";
import { readContent, saveBuffer } from "../file-store.js";

const r = Router();
const MAX = 10 * 1024 * 1024;
const COLS = "id, month, title, name, mime, size_bytes, uploaded_by, uploaded_at";
r.use("/cost-signed", writeRoles(WRITE_ROLES));

/** Fayl turi nomidan emas, mazmunidan aniqlanadi */
function mimeOf(b) {
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  return "";
}
// keyingi oy ham mumkin: yangi oy kalkulyatsiyasi odatda oldindan imzolanadi
function lastMonth() {
  const [y, m] = todayTashkent().split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}
const label = (f) => `Imzolangan kalkulyatsiya ${f.month}: ${f.title || f.name}`;

r.get("/cost-signed", async (req, res) => {
  res.json(await rows(`SELECT ${COLS} FROM cost_signed_files WHERE factory_id = $1 ORDER BY month DESC, uploaded_at, id`, [req.factoryId]));
});

r.post("/cost-signed", raw({ type: "application/octet-stream", limit: MAX }), async (req, res) => {
  const b = req.body;
  const month = String(req.query.month || "");
  const title = String(req.query.title || "").trim().slice(0, 200);
  const name = String(req.query.name || "").trim().slice(0, 160) || `Kalkulyatsiya_${month}`;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < "2020-01" || month > lastMonth()) throw new ValidationError("Kalkulyatsiya oyini to'g'ri tanlang");
  const mime = Buffer.isBuffer(b) && b.length ? mimeOf(b) : "";
  if (!mime) throw new ValidationError("PDF, JPG yoki PNG fayl yuklang (10 MB gacha)");
  const file = await one(
    `INSERT INTO cost_signed_files (factory_id, month, title, name, mime, size_bytes, content_base64, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${COLS}`,
    [req.factoryId, month, title, name, mime, b.length, await saveBuffer(b), who(req.user)]
  );
  await audit(req, { action: "create", entity: "costSigned", entityId: file.id, label: label(file), after: { month, title, name } });
  res.status(201).json(file);
});

r.get("/cost-signed/:id", async (req, res) => {
  if (!isId(req.params.id)) return notFound(res);
  const f = await one("SELECT name, mime, content_base64 FROM cost_signed_files WHERE factory_id = $1 AND id = $2", [req.factoryId, req.params.id]);
  if (!f) return notFound(res);
  const body = await readContent(f.contentBase64);
  res.set({ "Content-Type": f.mime, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }).send(body);
});

r.delete("/cost-signed/:id", async (req, res) => {
  if (!isId(req.params.id)) return notFound(res);
  const f = await one("DELETE FROM cost_signed_files WHERE factory_id = $1 AND id = $2 RETURNING id, month, title, name", [req.factoryId, req.params.id]);
  if (!f) return notFound(res);
  await audit(req, { action: "delete", entity: "costSigned", entityId: f.id, label: label(f), before: { month: f.month, title: f.title, name: f.name } });
  res.json({ ok: true });
});

export default r;
