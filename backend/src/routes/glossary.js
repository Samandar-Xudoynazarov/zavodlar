// Lug'at: nomlar va tayyor iboralarning o'zbekcha / ruscha shakli. /api/glossary ostida.
// Ko'rish — hamma rollar (ekranda tarjima uchun); qo'shish, tahrirlash, o'chirish — admin, rahbar, pto.
import { Router } from 'express';
import { one, rows, tx } from '../db.js';
import { isId, ValidationError } from '../valid.js';
import { audit } from '../audit.js';

const r = Router();
export const GLOSSARY_WRITE_ROLES = ['admin', 'rahbar', 'pto'];
const cols = 'id,uz,ru,kind,created_at,updated_at';
const writeOnly = (req, res, next) => GLOSSARY_WRITE_ROLES.includes(req.user.role) ? next() : res.status(403).json({ error: 'Lug‘atni faqat admin, rahbar yoki PTO o‘zgartiradi' });
const who = (u) => ({ id: String(u.id), name: u.name || u.username });
const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

export function cleanEntry(b) {
  const uz = norm(b?.uz), ru = norm(b?.ru), kind = b?.kind === undefined || b?.kind === '' ? 'name' : b.kind;
  if (!uz) throw new ValidationError('O‘zbekcha matnni kiriting');
  if (!ru) throw new ValidationError('Ruscha matnni kiriting');
  if (uz.length > 300 || ru.length > 300) throw new ValidationError('Matn 300 belgidan oshmasin');
  if (!['name', 'phrase'].includes(kind)) throw new ValidationError('Turi noto‘g‘ri');
  return { uz, ru, kind };
}

r.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const items = await rows(`SELECT ${cols} FROM glossary WHERE factory_id=$1 ORDER BY kind, lower(uz)`, [req.factoryId]);
  res.json({ items, canEdit: GLOSSARY_WRITE_ROLES.includes(req.user.role) });
});

// Lug'atga qo'shish uchun nomzodlar: shu zavodda ishlatilayotgan nomlar
r.get('/candidates', writeOnly, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const list = await rows(
    `SELECT DISTINCT ON (lower(btrim(text))) btrim(text) AS text, source FROM (
       SELECT name AS text, 'product' AS source FROM products WHERE factory_id=$1
       UNION ALL SELECT name, 'material' FROM materials WHERE factory_id=$1 AND NOT archived
       UNION ALL SELECT name, 'supplier' FROM suppliers WHERE factory_id=$1 AND NOT archived
       UNION ALL SELECT customer, 'customer' FROM orders WHERE factory_id=$1
       UNION ALL SELECT name, 'department' FROM hr_departments WHERE factory_id=$1
       UNION ALL SELECT position, 'position' FROM hr_employees WHERE factory_id=$1
     ) x WHERE btrim(coalesce(text, '')) <> '' ORDER BY lower(btrim(text)), source LIMIT 3000`,
    [req.factoryId]
  );
  res.json({ items: list });
});

r.post('/', writeOnly, async (req, res) => {
  const v = cleanEntry(req.body);
  const row = await one(`INSERT INTO glossary(factory_id,uz,ru,kind,created_by) VALUES($1,$2,$3,$4,$5) RETURNING ${cols}`, [req.factoryId, v.uz, v.ru, v.kind, who(req.user)]);
  await audit(req, { action: 'create', entity: 'glossary', entityId: row.id, label: `${v.uz} / ${v.ru}`, after: v });
  res.status(201).json(row);
});

// Excel'dan qaytgan tarjimalar. id bo'lsa — shu yozuv yangilanadi (bo'sh katak eskisini o'chirmaydi), bo'lmasa — qo'shiladi.
// Xato qatorlar o'tkazib yuboriladi va raqami bilan qaytariladi, qolganlari saqlanadi.
export const IMPORT_MAX = 3500;
r.post('/import', writeOnly, async (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || !items.length || items.length > IMPORT_MAX) throw new ValidationError(`Faylda 1–${IMPORT_MAX} ta qator bo‘lsin`);
  const key = (s) => norm(s).toLowerCase();
  const out = await tx(async (c) => {
    const old = await rows(`SELECT ${cols} FROM glossary WHERE factory_id=$1 FOR UPDATE`, [req.factoryId], c);
    const byId = new Map(old.map((e) => [e.id, e])), byUz = new Map(old.map((e) => [key(e.uz), e])), byRu = new Map(old.map((e) => [key(e.ru), e]));
    const r = { created: 0, updated: 0, same: 0, errors: [] };
    for (const it of items) {
      const row = Number(it?.row) || 0;
      try {
        const prev = it?.id ? byId.get(String(it.id)) : byUz.get(key(it?.uz)) || byRu.get(key(it?.ru));
        if (it?.id && !prev) throw new ValidationError('Yozuv topilmadi');
        const v = cleanEntry({ uz: norm(it?.uz) || prev?.uz, ru: norm(it?.ru) || prev?.ru, kind: prev?.kind || it?.kind });
        if (prev && prev.uz === v.uz && prev.ru === v.ru) { r.same++; continue; }
        const clash = [byUz.get(key(v.uz)), byRu.get(key(v.ru))].find((e) => e && e.id !== prev?.id);
        if (clash) throw new ValidationError('Bu nom lug‘atda boshqa yozuvda bor');
        const saved = prev
          ? await one(`UPDATE glossary SET uz=$3,ru=$4,updated_by=$5,updated_at=now() WHERE factory_id=$1 AND id=$2 RETURNING ${cols}`, [req.factoryId, prev.id, v.uz, v.ru, who(req.user)], c)
          : await one(`INSERT INTO glossary(factory_id,uz,ru,kind,created_by) VALUES($1,$2,$3,$4,$5) RETURNING ${cols}`, [req.factoryId, v.uz, v.ru, v.kind, who(req.user)], c);
        if (prev) { byUz.delete(key(prev.uz)); byRu.delete(key(prev.ru)); r.updated++; } else r.created++;
        byId.set(saved.id, saved); byUz.set(key(saved.uz), saved); byRu.set(key(saved.ru), saved);
      } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        r.errors.push({ row, error: e.message });
      }
    }
    return r;
  });
  if (out.created || out.updated) await audit(req, { action: 'import', entity: 'glossary', label: `Excel: ${out.created} ta yangi, ${out.updated} ta yangilandi`, after: { created: out.created, updated: out.updated } });
  res.json(out);
});

r.put('/:id', writeOnly, async (req, res) => {
  if (!isId(req.params.id)) throw new ValidationError('Yozuv topilmadi');
  const v = cleanEntry(req.body);
  const old = await one(`SELECT ${cols} FROM glossary WHERE factory_id=$1 AND id=$2`, [req.factoryId, req.params.id]);
  if (!old) return res.status(404).json({ error: 'Yozuv topilmadi' });
  const row = await one(`UPDATE glossary SET uz=$3,ru=$4,kind=$5,updated_by=$6,updated_at=now() WHERE factory_id=$1 AND id=$2 RETURNING ${cols}`, [req.factoryId, req.params.id, v.uz, v.ru, v.kind, who(req.user)]);
  await audit(req, { action: 'update', entity: 'glossary', entityId: row.id, label: `${v.uz} / ${v.ru}`, before: { uz: old.uz, ru: old.ru, kind: old.kind }, after: v });
  res.json(row);
});

r.delete('/:id', writeOnly, async (req, res) => {
  if (!isId(req.params.id)) throw new ValidationError('Yozuv topilmadi');
  const row = await one(`DELETE FROM glossary WHERE factory_id=$1 AND id=$2 RETURNING ${cols}`, [req.factoryId, req.params.id]);
  if (!row) return res.status(404).json({ error: 'Yozuv topilmadi' });
  await audit(req, { action: 'delete', entity: 'glossary', entityId: row.id, label: `${row.uz} / ${row.ru}`, before: { uz: row.uz, ru: row.ru, kind: row.kind } });
  res.json({ ok: true });
});

export default r;
