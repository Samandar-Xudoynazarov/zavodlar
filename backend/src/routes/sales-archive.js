// Eski (tizimdan oldingi) buyurtma jo'natmalari va oy bo'yicha hisob-kitob.
// /api/finance/archive ostida ulanadi — faqat admin, rahbar va buxgalter (finance.js tekshiradi).
// Eski jo'natma ombor qoldig'iga va kunlik hisobotga ta'sir qilmaydi, faqat buyurtmaning «jo'natildi» soniga qo'shiladi.
import crypto from 'node:crypto';
import { Router } from 'express';
import { one, rows, tx } from '../db.js';
import { isId, validDate, ValidationError, ConflictError } from '../valid.js';
import { money, number, text, today } from '../payroll.js';
import { pdfContent, sendPdf, actor } from '../dispatch.js';
import { saveBase64 } from '../file-store.js';
import { itemsOf, orderView } from '../orders.js';
import { shippedByOrder } from './production.js';
import { assertInvoiceCoverage, financeLock } from '../finance-integrity.js';
import { audit } from '../audit.js';
import { cleanCustomerName, customerKey } from '../customer-name.js';

const r = Router();
export const ARCHIVE_FROM = '2025-01-01';
const cols = 'id,order_id,product_id,date,qty,dispatch_no,vehicle,receiver,note,name,size_bytes,created_by,created_at,voided_at,void_reason';

// Oyni yopish moliya bo'limida qilinadi (finance-period-lock.js). Fayl hali bo'lmasa — tekshiruvsiz ishlaydi.
let periodLock = null;
async function assertOpen(c, f, date) {
  if (periodLock === null) {
    try { periodLock = (await import('../finance-period-lock.js')).assertMonthOpen || false; }
    catch (e) { if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e; periodLock = false; }
  }
  if (periodLock) await periodLock(c, f, date);
}

const scopedOrder = async (c, f, id, lock = false) => {
  if (!isId(id)) throw new ValidationError('Buyurtma topilmadi');
  const o = await one(`SELECT * FROM orders WHERE factory_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [f, id], c);
  if (!o) throw new ValidationError('Buyurtma topilmadi');
  return o;
};
const label = (o, s) => `№${o.no} ${o.customer} · eski jo‘natma ${s.date}${s.dispatchNo ? ' · накладная ' + s.dispatchNo : ''}`;

/* ---------- Buyurtmaning eski jo'natmalari ---------- */
r.get('/orders/:id/legacy-shipments', async (req, res) => {
  const o = await scopedOrder(null, req.factoryId, req.params.id);
  res.json(await rows(`SELECT ${cols} FROM legacy_shipments WHERE factory_id=$1 AND order_id=$2 ORDER BY date DESC,created_at DESC`, [req.factoryId, o.id]));
});

r.post('/orders/:id/legacy-shipments', async (req, res) => {
  const b = req.body || {};
  if (!isId(b.requestId)) throw new ValidationError('So‘rov raqami noto‘g‘ri');
  const result = await tx(async (c) => {
    await financeLock(c, req.factoryId);
    const o = await scopedOrder(c, req.factoryId, req.params.id, true);
    const old = await one(`SELECT ${cols} FROM legacy_shipments WHERE factory_id=$1 AND request_id=$2`, [req.factoryId, b.requestId], c);
    if (old) { if (old.orderId !== o.id) throw new ConflictError('So‘rov boshqa buyurtmaga tegishli'); return { o, doc: old, repeat: true }; }
    if (!validDate(b.date) || b.date < ARCHIVE_FROM || b.date > today()) throw new ValidationError(`Sana ${ARCHIVE_FROM} dan bugungacha bo‘lsin`);
    await assertOpen(c, req.factoryId, b.date);
    const productId = String(b.productId || '').toLowerCase();
    const line = orderView(o, await shippedByOrder(req.factoryId, [o.id], c)).items.find((i) => i.productId === productId);
    if (!line) throw new ValidationError('Mahsulot bu buyurtmada yo‘q');
    const qty = number(b.qty, 'Soni', 0.001, 1e9);
    if (line.shipped + qty > line.qty + 0.00001)
      throw new ValidationError(`Jami jo‘natilgan (${line.shipped + qty}) buyurtma sonidan (${line.qty}) oshib ketadi. «Oldin jo‘natilgan» sonini kamaytiring yoki buyurtmani tuzating`);
    let pdf = null;
    if (b.contentBase64) pdf = pdfContent(b.contentBase64);
    const doc = await one(
      `INSERT INTO legacy_shipments(factory_id,request_id,order_id,product_id,date,qty,dispatch_no,vehicle,receiver,note,name,content_base64,size_bytes,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING ${cols}`,
      [req.factoryId, b.requestId, o.id, productId, b.date, qty, text(b.dispatchNo, 80), text(b.vehicle, 40), text(b.receiver, 160), text(b.note, 1000),
        pdf ? text(b.name, 160) || 'Nakladnaya.pdf' : '', pdf ? await saveBase64(b.contentBase64) : '', pdf ? pdf.length : 0, actor(req)], c);
    return { o, doc };
  });
  if (!result.repeat) await audit(req, { action: 'create', entity: 'legacy_shipment', entityId: result.doc.id, label: label(result.o, result.doc), after: result.doc });
  res.status(result.repeat ? 200 : 201).json(result.doc);
});

// Накладная raqami va mashina raqamini solishtirish uchun (bo'sh joy, № belgisi hisobga olinmaydi)
const normNo = (s) => String(s || '').replace(/[№#\s]/g, '').toLowerCase();
const plate = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();

// Keyinroq накладная PDF biriktirish yoki almashtirish (replace). PDF butun reysga yoziladi:
// shu kuni shu накладная raqamli (raqam bo'lmasa — shu mashinadagi) PDF'siz eski jo'natmalar ham shu faylni oladi.
r.post('/legacy-shipments/:id/pdf', async (req, res) => {
  if (!isId(req.params.id)) throw new ValidationError('Yozuv topilmadi');
  const b = req.body || {};
  const pdf = pdfContent(b.contentBase64);
  const replace = !!b.replace;
  const result = await tx(async (c) => {
    await financeLock(c, req.factoryId);
    const s = await one('SELECT id,order_id,date,dispatch_no,vehicle,size_bytes,voided_at FROM legacy_shipments WHERE factory_id=$1 AND id=$2 FOR UPDATE', [req.factoryId, req.params.id], c);
    if (!s || s.voidedAt) throw new ConflictError('Yozuv topilmadi yoki bekor qilingan');
    if (s.sizeBytes > 0 && !replace) throw new ConflictError('PDF allaqachon biriktirilgan. Almashtirish uchun «PDF almashtirish»ni bosing');
    await assertOpen(c, req.factoryId, s.date);
    const others = await rows('SELECT id,dispatch_no,vehicle,size_bytes FROM legacy_shipments WHERE factory_id=$1 AND date=$2 AND voided_at IS NULL AND id<>$3 FOR UPDATE', [req.factoryId, s.date, s.id], c);
    const sameTrip = (x) => (normNo(s.dispatchNo) ? normNo(x.dispatchNo) === normNo(s.dispatchNo) : !normNo(x.dispatchNo) && !!plate(s.vehicle) && plate(x.vehicle) === plate(s.vehicle));
    const ids = [s.id, ...others.filter((x) => sameTrip(x) && (replace || !(x.sizeBytes > 0))).map((x) => x.id)];
    const no = text(b.dispatchNo, 80);
    const ref = await saveBase64(b.contentBase64);
    const docs = await rows(`UPDATE legacy_shipments SET name=$3,content_base64=$4,size_bytes=$5,dispatch_no=CASE WHEN $6<>'' THEN $6 ELSE dispatch_no END WHERE factory_id=$1 AND id = ANY($2::uuid[]) RETURNING ${cols}`,
      [req.factoryId, ids, text(b.name, 160) || 'Nakladnaya.pdf', ref, pdf.length, no], c);
    const doc = docs.find((d) => d.id === s.id);
    return { o: await scopedOrder(c, req.factoryId, s.orderId), doc, count: docs.length };
  });
  await audit(req, { action: 'update', entity: 'legacy_shipment', entityId: result.doc.id, label: label(result.o, result.doc) + (replace ? ' · PDF almashtirildi' : ' · PDF') + (result.count > 1 ? ` (reysdagi ${result.count} ta jo‘natma)` : ''), after: result.doc });
  res.json({ ...result.doc, count: result.count });
});

// Kunlik hisobotdagi jo'natmaga keyinroq накладная PDF biriktirish yoki almashtirish (replace).
// PDF butun reysga yoziladi: shu kunning shu mashina + qabul qiluvchi (+ Prixod belgisi) qatorlari — bitta накладная,
// xuddi kunlik hisobotdagi mashina kartasidek. Raqam shu mashinaning boshqa raqamidan farq qilsa yoki shu kuni
// boshqa mashinada ham bo'lsa — force bo'lmaguncha yozilmaydi, ogohlantirish (confirm) qaytadi.
// Faqat hujjat o'zgaradi: miqdor, sana, mashina o'zgarmaydi, shuning uchun yopilgan oyga ham ruxsat.
r.post('/orders/:id/day-shipments/pdf', async (req, res) => {
  const b = req.body || {};
  const idx = Number(b.index);
  if (!validDate(b.date) || !Number.isInteger(idx) || idx < 0) throw new ValidationError('Jo‘natish topilmadi');
  const productId = String(b.productId || '').toLowerCase();
  if (!isId(productId)) throw new ValidationError('Mahsulot topilmadi');
  const pdf = pdfContent(b.contentBase64);
  const replace = !!b.replace;
  const result = await tx(async (c) => {
    await financeLock(c, req.factoryId);
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['day:' + req.factoryId + ':' + b.date]);
    const o = await scopedOrder(c, req.factoryId, req.params.id);
    const day = await one('SELECT shipments FROM days WHERE factory_id=$1 AND date=$2 FOR UPDATE', [req.factoryId, b.date], c);
    const shipments = Array.isArray(day?.shipments) ? day.shipments : [];
    const line = shipments[idx];
    if (!line || String(line.orderId || '').toLowerCase() !== o.id || String(line.productId || '').toLowerCase() !== productId)
      throw new ConflictError('Jo‘natish topilmadi yoki o‘zgargan. Oynani qayta oching');

    const orderIds = [...new Set(shipments.map((s) => String(s?.orderId || '').toLowerCase()).filter(isId))];
    const customers = new Map((orderIds.length ? await rows('SELECT id,customer FROM orders WHERE factory_id=$1 AND id = ANY($2::uuid[])', [req.factoryId, orderIds], c) : []).map((x) => [x.id, x.customer]));
    const docIds = [...new Set(shipments.map((s) => String(s?.dispatchId || '').toLowerCase()).filter(isId))];
    const docNo = new Map((docIds.length ? await rows('SELECT id,number FROM dispatch_documents WHERE factory_id=$1 AND id = ANY($2::uuid[])', [req.factoryId, docIds], c) : []).map((x) => [x.id, x.number || '']));
    const hasDoc = (s) => docNo.has(String(s?.dispatchId || '').toLowerCase());
    const numOf = (s) => (hasDoc(s) ? docNo.get(String(s.dispatchId).toLowerCase()) : s?.dispatchNo || '');
    const tripOf = (s) => `${s.resale ? 'R' : ''}|${plate(s.vehicle)}|${String(s.customer || customers.get(String(s.orderId || '').toLowerCase()) || '').trim().toLowerCase()}`;
    const key = tripOf(line);
    const ids = plate(line.vehicle) ? shipments.map((s, i) => (s?.productId && tripOf(s) === key ? i : -1)).filter((i) => i >= 0) : [idx];

    if (!replace && ids.some((i) => hasDoc(shipments[i])))
      throw new ConflictError('Bu mashinaga накладная PDF allaqachon biriktirilgan. Almashtirish uchun «PDF almashtirish»ni bosing');
    const no = text(b.dispatchNo, 80) || text(numOf(line), 80);

    if (!b.force) {
      const warn = [];
      const differ = [...new Set(ids.map((i) => numOf(shipments[i])).filter((x) => normNo(x) && normNo(x) !== normNo(no)))];
      if (differ.length) warn.push(`${line.vehicle} mashinasining qatorlarida накладная № ${differ.join(', ')} yozilgan — hammasi № ${no || '(raqamsiz)'} bo‘ladi.`);
      if (normNo(no)) {
        const cars = new Set(shipments.filter((s, i) => s && !ids.includes(i) && normNo(numOf(s)) === normNo(no)).map((s) => s.vehicle || 'mashinasiz'));
        for (const l of await rows('SELECT dispatch_no,vehicle FROM legacy_shipments WHERE factory_id=$1 AND date=$2 AND voided_at IS NULL', [req.factoryId, b.date], c))
          if (normNo(l.dispatchNo) === normNo(no) && plate(l.vehicle) !== plate(line.vehicle)) cars.add(l.vehicle || 'mashinasiz');
        if (cars.size) warn.push(`№ ${no} shu kuni boshqa mashinada ham bor: ${[...cars].join(', ')}.`);
      }
      if (warn.length) return { confirm: warn.join('\n') };
    }

    const id = crypto.randomUUID();
    const before = ids.map((i) => shipments[i]);
    for (const i of ids) shipments[i] = { ...shipments[i], dispatchId: id, dispatchNo: no };
    const after = ids.map((i) => shipments[i]);
    await c.query(
      'INSERT INTO dispatch_documents(id,factory_id,number,date,receiver,vehicle,name,content_base64,size_bytes,payload,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [id, req.factoryId, no, b.date, text(line.customer || o.customer, 160), text(line.vehicle, 40), text(b.name, 160) || 'Nakladnaya.pdf', await saveBase64(b.contentBase64), pdf.length, JSON.stringify({ shipments: after, attachedLater: true, replaced: replace }), actor(req)]
    );
    await c.query('UPDATE days SET shipments=$3,version=version+1,updated_at=now() WHERE factory_id=$1 AND date=$2', [req.factoryId, b.date, JSON.stringify(shipments)]);
    return { o, id, no, before, after, count: ids.length };
  });
  if (result.confirm) return res.status(409).json({ error: result.confirm, confirm: true });
  await audit(req, { action: 'update', entity: 'day', entityId: b.date, label: `№${result.o.no} ${result.o.customer} · jo‘natma ${b.date} · накладная PDF ${replace ? 'almashtirildi' : 'biriktirildi'}${result.no ? ' (' + result.no + ')' : ''}${result.count > 1 ? ` · ${result.count} qator` : ''}`, before: result.before, after: result.after });
  res.json({ dispatchId: result.id, dispatchNo: result.no, count: result.count });
});

r.get('/legacy-shipments/:id/pdf', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ error: 'Накладная topilmadi' });
  const file = await one('SELECT name,content_base64 FROM legacy_shipments WHERE factory_id=$1 AND id=$2 AND size_bytes>0', [req.factoryId, req.params.id]);
  if (!file) return res.status(404).json({ error: 'Накладная topilmadi' });
  await sendPdf(res, file);
});

r.post('/legacy-shipments/:id/void', async (req, res) => {
  const reason = text(req.body?.reason, 500);
  if (!isId(req.params.id) || !reason) throw new ValidationError('Bekor qilish sababi majburiy');
  const result = await tx(async (c) => {
    await financeLock(c, req.factoryId);
    const s = await one('SELECT id,order_id,date FROM legacy_shipments WHERE factory_id=$1 AND id=$2 AND voided_at IS NULL FOR UPDATE', [req.factoryId, req.params.id], c);
    if (!s) throw new ConflictError('Yozuv topilmadi yoki bekor qilingan');
    await assertOpen(c, req.factoryId, s.date);
    const doc = await one(`UPDATE legacy_shipments SET voided_at=now(),void_reason=$3 WHERE factory_id=$1 AND id=$2 RETURNING ${cols}`, [req.factoryId, s.id, reason], c);
    await assertInvoiceCoverage(c, req.factoryId); // shu jo'natmaga faktura yozilgan bo'lsa — bekor qilib bo'lmaydi
    return { o: await scopedOrder(c, req.factoryId, s.orderId), doc };
  });
  await audit(req, { action: 'update', entity: 'legacy_shipment', entityId: result.doc.id, label: label(result.o, result.doc) + ' · bekor qilindi', before: { ...result.doc, voidedAt: null, voidReason: '' }, after: result.doc });
  res.json(result.doc);
});

/* ---------- Oy bo'yicha hisob-kitob (mijoz × oy) ---------- */
const validMonthStr = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
// openings — mijozlarning boshlang'ich qoldig'i (finance_customer_openings): qarz (+) yoki avans (−), o'z oyida qarzga qo'shiladi.
// Buyurtmaga bog'lanmagan to'lov (order_id bo'sh) mijoz nomi bo'yicha hisoblanadi.
export function monthlySummary({ orders, shipments, invoices, receipts, openings = [], from, to }) {
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const priceOf = new Map();
  for (const o of orders) for (const it of itemsOf(o)) priceOf.set(o.id + ':' + it.productId, +it.price || 0);
  // bir mijozning turli yozilishlari (tirnoq, apostrof) bitta qatorga jamlanadi
  const norm = customerKey;
  const nameOf = new Map();
  for (const o of orders) if (!nameOf.has(norm(o.customer))) nameOf.set(norm(o.customer), cleanCustomerName(o.customer) || '—');
  const key = (o) => nameOf.get(norm(o?.customer)) || '—';
  const byName = (name) => nameOf.get(norm(name)) || cleanCustomerName(name) || '—';
  const acc = new Map(); // customer -> month -> sums
  const cell = (customer, month) => {
    if (!acc.has(customer)) acc.set(customer, new Map());
    const m = acc.get(customer);
    if (!m.has(month)) m.set(month, { shippedQty: 0, shipped: 0, unpricedQty: 0, invoiced: 0, paid: 0, opening: 0 });
    return m.get(month);
  };
  for (const s of shipments) {
    const o = orderById.get(s.orderId); if (!o || !validDate(s.date)) continue;
    const c = cell(key(o), s.date.slice(0, 7)), price = priceOf.get(s.orderId + ':' + s.productId) || 0;
    c.shippedQty += +s.qty || 0;
    if (price > 0) c.shipped += (+s.qty || 0) * price; else c.unpricedQty += +s.qty || 0;
  }
  for (const i of invoices) { const o = orderById.get(i.orderId); if (o && validDate(i.date)) cell(key(o), i.date.slice(0, 7)).invoiced += +i.amount || 0; }
  for (const p of receipts) {
    const o = orderById.get(p.orderId); if (!validDate(p.date)) continue;
    if (o) cell(key(o), p.date.slice(0, 7)).paid += +p.amount || 0;
    else if (!p.orderId && String(p.customer || '').trim()) cell(byName(p.customer), p.date.slice(0, 7)).paid += +p.amount || 0;
  }
  for (const op of openings) {
    if (op.voidedAt || !validDate(op.date)) continue;
    cell(byName(op.customer), op.date.slice(0, 7)).opening += op.kind === 'advance' ? -(+op.amount || 0) : +op.amount || 0;
  }
  const out = [];
  for (const [customer, months] of [...acc].sort((a, b) => a[0].localeCompare(b[0]))) {
    let shippedTotal = 0, invoicedTotal = 0, paidTotal = 0, openingTotal = 0;
    const list = [];
    for (const [month, c] of [...months].sort((a, b) => a[0].localeCompare(b[0]))) {
      shippedTotal += c.shipped; invoicedTotal += c.invoiced; paidTotal += c.paid; openingTotal += c.opening;
      if (month < from || month > to) continue;
      list.push({ month, shippedQty: c.shippedQty, shipped: money(c.shipped), unpricedQty: c.unpricedQty, invoiced: money(c.invoiced), paid: money(c.paid), opening: money(c.opening),
        debt: money(openingTotal + invoicedTotal - paidTotal), notInvoiced: money(Math.max(0, shippedTotal - invoicedTotal)) });
    }
    if (list.length) out.push({ customer, months: list });
  }
  return out;
}
r.get('/monthly', async (req, res) => {
  const now = today().slice(0, 7);
  const from = validMonthStr(req.query.from) ? req.query.from : ARCHIVE_FROM.slice(0, 7);
  const to = validMonthStr(req.query.to) ? req.query.to : now;
  if (from > to) throw new ValidationError('Oylar oralig‘i noto‘g‘ri');
  const f = [req.factoryId];
  const data = await tx(async (c) => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return {
      orders: await rows('SELECT id,no,customer,items FROM orders WHERE factory_id=$1', f, c),
      shipments: (await rows(`SELECT d.date, s->>'orderId' AS order_id, s->>'productId' AS product_id, (s->>'qty')::numeric AS qty
        FROM days d, jsonb_array_elements(d.shipments) s WHERE d.factory_id=$1 AND s->>'orderId' IS NOT NULL`, f, c))
        .concat(await rows('SELECT date,order_id,product_id,qty FROM legacy_shipments WHERE factory_id=$1 AND voided_at IS NULL', f, c)),
      invoices: await rows('SELECT order_id,date,amount FROM finance_invoices WHERE factory_id=$1 AND voided_at IS NULL', f, c),
      receipts: await rows('SELECT order_id,customer,date,amount FROM finance_receipts WHERE factory_id=$1 AND voided_at IS NULL', f, c),
      openings: await rows('SELECT customer,date,kind,amount FROM finance_customer_openings WHERE factory_id=$1 AND voided_at IS NULL', f, c),
    };
  });
  const undated = data.orders.reduce((s, o) => s + itemsOf(o).reduce((x, it) => x + (+it.shippedBefore || 0), 0), 0);
  res.json({ from, to, customers: monthlySummary({ ...data, from, to }), undatedShippedBefore: undated });
});

export default r;
