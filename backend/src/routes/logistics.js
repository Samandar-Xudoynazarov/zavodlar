// Logistika: shartnoma (buyurtma) bo'yicha barcha jo'natmalar — kunlik hisobot va eski (tizimdan oldingi) jo'natmalar,
// har reysning yo'l haqi, boshqa zavodlardan kelgan mahsulot (Приход) va «Накладная_Логистика.xlsx» dan import.
// /api/finance/logistics ostida ulanadi — faqat admin, rahbar va buxgalter (finance.js tekshiradi).
import crypto from 'node:crypto';
import { Router } from 'express';
import { one, rows, tx } from '../db.js';
import { isId, validDate, ValidationError, ConflictError } from '../valid.js';
import { text } from '../payroll.js';
import { actor } from '../dispatch.js';
import { itemsOf } from '../orders.js';
import { financeLock } from '../finance-integrity.js';
import { isMonthLocked } from '../finance-period-lock.js';
import { audit } from '../audit.js';
import { ARCHIVE_FROM } from './sales-archive.js';

const r = Router();

/* ---------- moslash uchun normallashtirish ---------- */
const LAT = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
const CYR = { А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X', У: 'Y' };
/** mahsulot kodi: kichik harf, lotin o'xshash harflar kirillga, qavs ichidagi izoh, bo'shliq, chiziq va nuqtasiz */
export const normCode = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[abcehkmoptxy]/g, (c) => LAT[c]).replace(/ё/g, 'е').replace(/,/g, '.').replace(/[\s\-.]/g, '');
/** ikkinchi daraja: birinchi harf + raqamlar ketma-ketligi («Лоток Л 20,5» ≈ «ЛК-20.5», «Лоток 8-8» ≈ «Л 8-8») */
const looseCode = (s) => {
  const n = String(s || '').toLowerCase().replace(/[abcehkmoptxy]/g, (c) => LAT[c]).replace(/,/g, '.');
  const digits = (n.match(/\d+(?:\.\d+)?/g) || []).join('-');
  const letter = (n.match(/[а-яё]/) || [''])[0];
  return digits ? letter + ':' + digits : '';
};
export const normNo = (s) => String(s || '').replace(/[№#\s]/g, '').toLowerCase();
export const normCar = (s) => String(s || '').toUpperCase().replace(/[^0-9A-ZА-ЯЁ]/g, '').replace(/[АВСЕНКМОРТХУ]/g, (c) => CYR[c]);
/** reys kaliti: bitta накладная (yoki накладнаяsiz — bitta mashina) bir kunda — bitta reys */
export const tripKey = (date, no, vehicle) => (normNo(no) ? `${date}|n:${normNo(no)}` : `${date}|v:${normCar(vehicle)}`);
/** shartnoma raqami: oxirgi raqamlar («ЕКМ 14», «EKM-14», «ЕКМ-№14», «25» → 14 / 25) */
export const contractNum = (s) => { const m = String(s || '').match(/(\d+)\s*$/); return m ? +m[1] : null; };

function matchItem(order, products, prod) {
  const items = itemsOf(order).map((i) => ({ ...i, code: products.get(String(i.productId))?.code || '' }));
  const n = normCode(prod);
  let hit = items.filter((i) => normCode(i.code) === n);
  if (hit.length === 1) return hit[0];
  hit = items.filter((i) => { const a = normCode(i.code); return n.length > 2 && a.length > 2 && (a.includes(n) || n.includes(a)); });
  if (hit.length === 1) return hit[0];
  const l = looseCode(prod);
  hit = l ? items.filter((i) => looseCode(i.code) === l) : [];
  return hit.length === 1 ? hit[0] : null;
}

/* ---------- ro'yxat ---------- */
async function loadAll(f, c) {
  // bitta tranzaksiya mijozida so'rovlar ketma-ket bo'lishi shart
  const run = async (list) => { if (!c) return Promise.all(list.map((f2) => f2())); const out = []; for (const f2 of list) out.push(await f2()); return out; };
  const [orders, products, days, legacy, docs, costs, incoming] = await run([
    () => rows('SELECT id,no,contract_no,customer,date,status,items FROM orders WHERE factory_id=$1 ORDER BY no', [f], c),
    () => rows('SELECT id,code,name FROM products WHERE factory_id=$1', [f], c),
    () => rows('SELECT date,shipments FROM days WHERE factory_id=$1 AND jsonb_array_length(shipments)>0 ORDER BY date', [f], c),
    () => rows('SELECT id,order_id,product_id,date,qty,dispatch_no,vehicle,receiver,note,size_bytes,created_at FROM legacy_shipments WHERE factory_id=$1 AND voided_at IS NULL ORDER BY date,created_at', [f], c),
    () => rows('SELECT id,number FROM dispatch_documents WHERE factory_id=$1', [f], c),
    () => rows('SELECT scope,trip_key,amount,own FROM logistics_costs WHERE factory_id=$1', [f], c),
    () => rows('SELECT * FROM logistics_incoming WHERE factory_id=$1 ORDER BY date,created_at', [f], c),
  ]);
  return { orders, products: new Map(products.map((p) => [String(p.id), p])), days, legacy, docs: new Map(docs.map((d) => [String(d.id), d])), costs, incoming };
}

function shipmentRows(all) {
  const out = [];
  for (const d of all.days) (d.shipments || []).forEach((s, index) => {
    const doc = s.dispatchId ? all.docs.get(String(s.dispatchId)) : null;
    const dispatchNo = doc?.number || s.dispatchNo || '';
    out.push({ source: 'day', ref: `${d.date}#${index}`, index, orderId: s.orderId || null, productId: String(s.productId), date: d.date, qty: +s.qty, place: s.customer || '', dispatchNo, vehicle: s.vehicle || '', resale: !!s.resale, pdf: doc ? { kind: 'day', id: doc.id } : null });
  });
  for (const l of all.legacy) out.push({ source: 'legacy', ref: l.id, orderId: l.orderId, productId: String(l.productId), date: l.date, qty: +l.qty, place: l.receiver || '', dispatchNo: l.dispatchNo || '', vehicle: l.vehicle || '', note: l.note || '', pdf: l.sizeBytes > 0 ? { kind: 'legacy', id: l.id } : null });
  for (const x of out) { x.code = all.products.get(x.productId)?.code || '?'; x.tripKey = tripKey(x.date, x.dispatchNo, x.vehicle); }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.tripKey.localeCompare(b.tripKey));
}

r.get('/', async (req, res) => {
  const all = await loadAll(req.factoryId);
  const ships = shipmentRows(all);
  const costs = new Map(all.costs.map((c) => [c.scope + '|' + c.tripKey, { amount: c.amount === null ? null : +c.amount, own: c.own }]));
  const withCost = (x) => ({ ...x, cost: costs.get((x.orderId || '') + '|' + x.tripKey) || null });
  const orders = all.orders.map((o) => ({ id: o.id, no: o.no, contractNo: o.contractNo || '', customer: o.customer, date: o.date, status: o.status, rows: ships.filter((s) => s.orderId === o.id).map(withCost) })).filter((o) => o.rows.length);
  const unlinked = ships.filter((s) => !s.orderId).map(withCost);
  // katalog mahsuloti tanlanmagan eski Приход qatorlari: nomi katalogdagi kodga aniq mos kelsa — shu mahsulot deb olinadi
  const byCode = new Map();
  for (const p of all.products.values()) { const k = normCode(p.code); if (k) byCode.set(k, byCode.has(k) ? null : String(p.id)); }
  const incoming = all.incoming.map((i) => {
    const x = incomingOut(i);
    if (!x.productId) { const id = byCode.get(normCode(x.product)); if (id) { x.productId = id; x.autoProduct = true; } }
    return x;
  });
  const orderTitle = new Map(all.orders.map((o) => [o.id, { no: o.no, contractNo: o.contractNo || '', customer: o.customer }]));
  const { incoming: linked, unmatched } = linkResale(incoming, ships.map(withCost), orderTitle);
  res.json({ orders, unlinked, incoming: linked, resaleUnmatched: unmatched, resale: resaleSummary(incoming, ships, all.products), products: [...all.products.values()].map((p) => ({ id: p.id, code: p.code })).sort((a, b) => String(a.code).localeCompare(String(b.code))) });
});

const incomingOut = (i) => ({ ...i, qty: +i.qty, amount: i.amount === null ? null : +i.amount, price: i.price == null ? null : +i.price, productId: i.productId || null });

/**
 * Приход qatori (boshqa zavod накладнаяsi) va bizning «Prixod» belgili jo'natmamiz — bitta yuk: boshqa zavod mijozga
 * o'zidan jo'natadi, biz o'z накладнаямизni yozib qo'yamiz. Moslash: bir xil sana, mahsulot va son
 * (mashina raqami ham mos kelgani birinchi). Har jo'natma faqat bitta Приход qatoriga bog'lanadi.
 * Natija: incoming[].ours — bizning накладная (bo'lmasa null), unmatched — Приход yozilmagan prixod jo'natmalar.
 */
export function linkResale(incoming, ships, orders = new Map()) {
  const pool = ships.filter((s) => s.resale);
  const used = new Set();
  const view = (s) => ({ source: s.source, ref: s.ref, date: s.date, productId: s.productId, code: s.code, qty: s.qty, dispatchNo: s.dispatchNo || '', vehicle: s.vehicle || '', place: s.place || '', orderId: s.orderId || null, order: s.orderId ? orders.get(s.orderId) || null : null, pdf: s.pdf || null, cost: s.cost || null, tripKey: s.tripKey });
  const out = incoming.map((i) => {
    const cands = pool.filter((s) => !used.has(s) && i.productId && s.productId === String(i.productId) && s.date === i.date && Math.abs(s.qty - i.qty) < 1e-6);
    const hit = cands.find((s) => normCar(s.vehicle) && normCar(s.vehicle) === normCar(i.vehicle)) || cands[0];
    if (!hit) return { ...i, ours: null };
    used.add(hit);
    return { ...i, ours: view(hit) };
  });
  return { incoming: out, unmatched: pool.filter((s) => !used.has(s)).map(view) };
}

/**
 * Prixod tovar qoldig'i (mahsulot bo'yicha): kelgan (Приход, katalog mahsuloti tanlangan) − mijozga jo'natilgan (resale qatorlar).
 * Sotib olish summasi — narxi kiritilgan kirimlardan; o'rtacha narx jo'natilganining tannarxini hisoblash uchun.
 */
export function resaleSummary(incoming, ships, products) {
  const m = new Map();
  const get = (pid) => {
    if (!m.has(pid)) m.set(pid, { productId: pid, code: products.get(pid)?.code || '?', inQty: 0, shipped: 0, left: 0, bought: 0, pricedQty: 0, avgPrice: null, shippedCost: null });
    return m.get(pid);
  };
  for (const i of incoming) if (i.productId) {
    const x = get(String(i.productId));
    x.inQty += i.qty;
    if (i.price != null) { x.bought += i.qty * i.price; x.pricedQty += i.qty; }
  }
  for (const s of ships) if (s.resale) get(s.productId).shipped += s.qty;
  const r2 = (v) => Math.round(v * 100) / 100;
  return [...m.values()].map((x) => {
    const avg = x.pricedQty > 0 ? x.bought / x.pricedQty : null;
    return { ...x, left: x.inQty - x.shipped, bought: r2(x.bought), avgPrice: avg === null ? null : r2(avg), shippedCost: avg === null ? null : r2(avg * x.shipped) };
  }).sort((a, b) => a.code.localeCompare(b.code));
}

/* ---------- reys yo'l haqi ---------- */
const costValue = (b) => {
  const own = b.own === true;
  if (own || b.amount === null || b.amount === '' || b.amount === undefined) return { own, amount: null };
  const a = Number(b.amount);
  if (!Number.isFinite(a) || a < 0 || a > 1e12) throw new ValidationError('Logistika summasi noto‘g‘ri');
  return { own, amount: Math.round(a * 100) / 100 };
};
async function saveCost(c, req, scope, key, v) {
  if (v.amount === null && !v.own) return c.query('DELETE FROM logistics_costs WHERE factory_id=$1 AND scope=$2 AND trip_key=$3', [req.factoryId, scope, key]);
  return c.query(`INSERT INTO logistics_costs(factory_id,scope,trip_key,amount,own,updated_by) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT (factory_id,scope,trip_key) DO UPDATE SET amount=EXCLUDED.amount,own=EXCLUDED.own,updated_by=EXCLUDED.updated_by,updated_at=now()`, [req.factoryId, scope, key, v.amount, v.own, actor(req)]);
}
r.put('/costs', async (req, res) => {
  const b = req.body || {};
  const scope = b.orderId ? String(b.orderId).toLowerCase() : '';
  if (scope && !isId(scope)) throw new ValidationError('Buyurtma topilmadi');
  const key = String(b.tripKey || '');
  if (!/^\d{4}-\d{2}-\d{2}\|[nv]:/.test(key) || key.length > 200) throw new ValidationError('Reys topilmadi');
  const v = costValue(b);
  await tx(async (c) => {
    if (scope && !(await one('SELECT 1 AS x FROM orders WHERE factory_id=$1 AND id=$2', [req.factoryId, scope], c))) throw new ValidationError('Buyurtma topilmadi');
    await saveCost(c, req, scope, key, v);
  });
  await audit(req, { action: 'update', entity: 'logistics', entityId: key, label: `Logistika ${key.replace('|n:', ' · №').replace('|v:', ' · ')}: ${v.own ? 'o‘z mashinasi' : v.amount ?? '—'}`, changes: [{ p: 'amount', a: null, b: v.own ? 'Свои' : v.amount }] });
  res.json(v);
});

/* ---------- Приход (boshqa zavoddan kelgan mahsulot) ---------- */
function incomingBody(b) {
  if (!validDate(b.date)) throw new ValidationError('Sana noto‘g‘ri');
  const qty = Number(b.qty);
  if (!(qty > 0) || qty > 1e9) throw new ValidationError('Soni noto‘g‘ri');
  const product = text(b.product, 120);
  if (!product) throw new ValidationError('Mahsulot nomini yozing');
  let price = null;
  if (b.price !== null && b.price !== undefined && b.price !== '') {
    price = Number(b.price);
    if (!Number.isFinite(price) || price < 0 || price > 1e12) throw new ValidationError('Sotib olish narxi noto‘g‘ri');
    price = Math.round(price * 100) / 100;
  }
  const productId = b.productId ? String(b.productId).toLowerCase() : null;
  if (productId && !isId(productId)) throw new ValidationError('Mahsulot topilmadi');
  return { date: b.date, product, unit: text(b.unit, 20) || 'Шт', qty, source: text(b.source, 160), dispatchNo: text(b.dispatchNo, 80), vehicle: text(b.vehicle, 40), productId, price, ...costValue(b) };
}
async function checkIncomingProduct(c, req, v) {
  if (v.productId && !(await one('SELECT 1 AS x FROM products WHERE factory_id=$1 AND id=$2', [req.factoryId, v.productId], c))) throw new ValidationError('Mahsulot topilmadi yoki boshqa zavodga tegishli');
}
const insertIncoming = (c, req, v) => one(`INSERT INTO logistics_incoming(factory_id,date,product,unit,qty,source,dispatch_no,vehicle,amount,own,created_by,product_id,price)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [req.factoryId, v.date, v.product, v.unit, v.qty, v.source, v.dispatchNo, v.vehicle, v.amount, v.own, actor(req), v.productId || null, v.price ?? null], c);
r.post('/incoming', async (req, res) => {
  const v = incomingBody(req.body || {});
  const doc = await tx(async (c) => { await checkIncomingProduct(c, req, v); return insertIncoming(c, req, v); });
  await audit(req, { action: 'create', entity: 'logistics_incoming', entityId: doc.id, label: `Приход ${doc.date} ${doc.product} ${doc.qty}`, after: doc });
  res.status(201).json(doc);
});
r.put('/incoming/:id', async (req, res) => {
  if (!isId(req.params.id)) throw new ValidationError('Yozuv topilmadi');
  const v = incomingBody(req.body || {});
  const { before, doc } = await tx(async (c) => {
    await checkIncomingProduct(c, req, v);
    const before = await one('SELECT * FROM logistics_incoming WHERE factory_id=$1 AND id=$2 FOR UPDATE', [req.factoryId, req.params.id], c);
    if (!before) throw new ConflictError('Yozuv topilmadi');
    const doc = await one(`UPDATE logistics_incoming SET date=$3,product=$4,unit=$5,qty=$6,source=$7,dispatch_no=$8,vehicle=$9,amount=$10,own=$11,product_id=$12,price=$13 WHERE factory_id=$1 AND id=$2 RETURNING *`,
      [req.factoryId, req.params.id, v.date, v.product, v.unit, v.qty, v.source, v.dispatchNo, v.vehicle, v.amount, v.own, v.productId, v.price], c);
    return { before, doc };
  });
  await audit(req, { action: 'update', entity: 'logistics_incoming', entityId: doc.id, label: `Приход ${doc.date} ${doc.product}`, before, after: doc });
  res.json(doc);
});
r.delete('/incoming/:id', async (req, res) => {
  if (!isId(req.params.id)) throw new ValidationError('Yozuv topilmadi');
  const doc = await one('DELETE FROM logistics_incoming WHERE factory_id=$1 AND id=$2 RETURNING *', [req.factoryId, req.params.id]);
  if (!doc) throw new ConflictError('Yozuv topilmadi');
  await audit(req, { action: 'delete', entity: 'logistics_incoming', entityId: doc.id, label: `Приход ${doc.date} ${doc.product} ${doc.qty}`, before: doc });
  res.json({ ok: true });
});

/* ---------- Excel'dan import: avval ko'rib chiqish, keyin tasdiqlash ---------- */
// rows: [{ sheet, row, kind: 'out'|'in', date, prod, unit, qty, place, no, car, cost: number|'own'|null, productId? }]
const STATUS = {
  new: 'Yangi: eski jo‘natma sifatida qo‘shiladi',
  legacy: 'Allaqachon kiritilgan',
  day: 'Kunlik hisobotda bor',
  'in-new': 'Приход: yangi',
  'in-exists': 'Приход: allaqachon bor',
  'no-order': 'Shartnoma topilmadi',
  'no-product': 'Mahsulot bu buyurtmada yo‘q',
  over: 'Buyurtma sonidan oshib ketadi',
  early: `Sana ${ARCHIVE_FROM} dan oldin`,
  locked: 'Oy yopilgan',
  bad: 'Qator noto‘g‘ri',
};

function cleanImportRow(x, i) {
  const qty = Number(x?.qty);
  const cost = x?.cost === 'own' ? 'own' : (x?.cost === null || x?.cost === undefined || x?.cost === '' ? null : Number(x.cost));
  return {
    i, sheet: text(x?.sheet, 60), row: Number.isInteger(x?.row) ? x.row : 0, kind: x?.kind === 'in' ? 'in' : 'out',
    date: String(x?.date || ''), prod: text(x?.prod, 120), unit: text(x?.unit, 20) || 'Шт', qty, place: text(x?.place, 160),
    no: text(x?.no, 80).replace(/^№\s*/, ''), car: text(x?.car, 40), cost: cost === 'own' || cost === null || (Number.isFinite(cost) && cost >= 0 && cost < 1e12) ? cost : null,
    productId: isId(x?.productId) ? String(x.productId).toLowerCase() : null,
  };
}

async function planImport(c, f, input) {
  const all = await loadAll(f, c);
  const ships = shipmentRows(all);
  const byNum = new Map();
  for (const o of all.orders) { const n = contractNum(o.contractNo); if (n !== null) (byNum.get(n) || byNum.set(n, []).get(n)).push(o); }
  // buyurtma mahsuloti bo'yicha hozirgi holat (oshib ketishni tekshirish uchun)
  const state = new Map();
  const st = (o, productId) => {
    const k = o.id + '|' + productId;
    if (!state.has(k)) {
      const item = itemsOf(o).find((i) => String(i.productId) === productId);
      const shipped = ships.filter((s) => s.orderId === o.id && s.productId === productId).reduce((a, s) => a + s.qty, 0);
      state.set(k, { qty: +item.qty || 0, before: +item.shippedBefore || 0, shipped, cut: 0 });
    }
    return state.get(k);
  };
  const used = new Set();
  const lockCache = new Map();
  const locked = async (date) => { const m = date.slice(0, 7); if (!lockCache.has(m)) lockCache.set(m, await isMonthLocked(c, f, date)); return lockCache.get(m); };
  const out = [];
  for (const x of input) {
    const res = { ...x, status: 'bad' };
    out.push(res);
    if (!validDate(x.date) || !(x.qty > 0) || !x.prod) continue;
    if (x.kind === 'in') {
      const dup = all.incoming.find((i) => !used.has('in:' + i.id) && i.date === x.date && normCode(i.product) === normCode(x.prod) && +i.qty === x.qty && normNo(i.dispatchNo) === normNo(x.no));
      if (dup) { used.add('in:' + dup.id); res.status = 'in-exists'; } else res.status = 'in-new';
      continue;
    }
    const n = contractNum(String(x.sheet).replace(/№/g, ' '));
    const cands = byNum.get(n) || [];
    if (!cands.length) { res.status = 'no-order'; continue; }
    let order = null, item = null;
    if (x.productId) {
      order = cands.find((o) => itemsOf(o).some((i) => String(i.productId) === x.productId));
      if (order) item = itemsOf(order).find((i) => String(i.productId) === x.productId);
    } else for (const o of cands) { const it = matchItem(o, all.products, x.prod); if (it) { order = o; item = it; break; } }
    res.orderId = (order || cands[0]).id; res.orderNo = (order || cands[0]).no;
    res.options = (cands.length === 1 ? itemsOf(cands[0]) : []).map((i) => ({ id: String(i.productId), code: all.products.get(String(i.productId))?.code || '?' }));
    if (!item) { res.status = 'no-product'; continue; }
    const productId = String(item.productId);
    res.productId = productId; res.code = all.products.get(productId)?.code || '?';
    res.tripKey = tripKey(x.date, x.no, x.car);
    const same = (s) => !used.has(s.source + s.ref) && s.orderId === order.id && s.productId === productId && s.date === x.date && s.qty === x.qty;
    const hit = ships.find((s) => same(s) && s.source === 'legacy' && (normNo(s.dispatchNo) === normNo(x.no) || normCar(s.vehicle) === normCar(x.car))) || ships.find((s) => same(s));
    if (hit) { used.add(hit.source + hit.ref); res.status = hit.source === 'legacy' ? 'legacy' : 'day'; res.hasPdf = !!hit.pdf; res.tripKey = hit.tripKey; continue; }
    if (x.date < ARCHIVE_FROM) { res.status = 'early'; continue; }
    if (await locked(x.date)) { res.status = 'locked'; continue; }
    const s = st(order, productId);
    const cut = Math.min(s.before - s.cut, x.qty); // shu miqdor «oldin jo'natilgan» ichida edi
    if (s.before - s.cut - cut + s.shipped + x.qty > s.qty + 1e-6) { res.status = 'over'; res.left = Math.max(0, s.qty - (s.before - s.cut) - s.shipped); continue; }
    s.cut += cut; s.shipped += x.qty; res.cut = cut; res.status = 'new';
  }
  // reys yo'l haqi: Excel'da summa bor, dasturda hali yo'q bo'lsa — yoziladi
  const have = new Set(all.costs.map((c2) => c2.scope + '|' + c2.tripKey));
  const costs = new Map();
  for (const x of out) if (x.orderId && x.tripKey && ['new', 'legacy', 'day'].includes(x.status) && x.cost !== null) {
    const k = x.orderId + '|' + x.tripKey;
    if (!have.has(k) && !costs.has(k)) costs.set(k, { scope: x.orderId, key: x.tripKey, own: x.cost === 'own', amount: x.cost === 'own' ? null : x.cost });
  }
  const cuts = [...state.entries()].filter(([, s]) => s.cut > 0).map(([k, s]) => ({ orderId: k.split('|')[0], productId: k.split('|')[1], cut: s.cut, before: s.before }));
  return { rows: out, costs: [...costs.values()], cuts, orders: all.orders };
}

r.post('/import', async (req, res) => {
  const b = req.body || {};
  if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 3000) throw new ValidationError('Excel qatorlari topilmadi (3000 tagacha)');
  const input = b.rows.map(cleanImportRow);
  const commit = b.commit === true;
  const result = await tx(async (c) => {
    if (commit) await financeLock(c, req.factoryId);
    const plan = await planImport(c, req.factoryId, input);
    if (!commit) return plan;
    // 1) «oldin jo'natilgan» sonini kamaytirish (aks holda ikki marta hisoblanadi)
    const changed = [];
    for (const o of plan.orders) {
      const cuts = plan.cuts.filter((x) => x.orderId === o.id);
      if (!cuts.length) continue;
      const before = await one('SELECT * FROM orders WHERE factory_id=$1 AND id=$2 FOR UPDATE', [req.factoryId, o.id], c);
      const items = itemsOf(before).map((i) => { const x = cuts.find((y) => y.productId === String(i.productId)); return x ? { ...i, shippedBefore: Math.max(0, (+i.shippedBefore || 0) - x.cut) } : i; });
      const after = await one('UPDATE orders SET items=$3,updated_at=now() WHERE factory_id=$1 AND id=$2 RETURNING *', [req.factoryId, o.id, JSON.stringify(items)], c);
      changed.push({ before, after });
    }
    // 2) eski jo'natmalar (PDFsiz — keyin «PDF biriktirish» bilan)
    let created = 0;
    for (const x of plan.rows.filter((y) => y.status === 'new')) {
      await c.query(`INSERT INTO legacy_shipments(factory_id,request_id,order_id,product_id,date,qty,dispatch_no,vehicle,receiver,note,name,content_base64,size_bytes,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'','',0,$11)`, [req.factoryId, crypto.randomUUID(), x.orderId, x.productId, x.date, x.qty, x.no, x.car, x.place, `Excel: ${x.sheet}, ${x.row}-qator`, actor(req)]);
      created++;
    }
    // 3) Приход
    let incoming = 0;
    for (const x of plan.rows.filter((y) => y.status === 'in-new')) {
      await insertIncoming(c, req, { date: x.date, product: x.prod, unit: x.unit, qty: x.qty, source: x.place, dispatchNo: x.no, vehicle: x.car, amount: x.cost === 'own' ? null : x.cost, own: x.cost === 'own' });
      incoming++;
    }
    // 4) yo'l haqi
    for (const k of plan.costs) await saveCost(c, req, k.scope, k.key, k);
    return { ...plan, created, incoming, changed };
  });
  if (commit) {
    for (const ch of result.changed) await audit(req, { action: 'update', entity: 'order', entityId: ch.after.id, label: `№${ch.after.no} ${ch.after.customer} · Excel import: «oldin jo‘natilgan» kamaytirildi`, before: ch.before, after: ch.after });
    await audit(req, { action: 'create', entity: 'logistics_import', label: `Logistika Excel import: ${result.created} eski jo‘natma, ${result.incoming} приход, ${result.costs.length} reys summasi`, changes: [] });
  }
  const summary = {};
  for (const x of result.rows) summary[x.status] = (summary[x.status] || 0) + 1;
  res.json({
    committed: commit, summary, labels: STATUS, costs: result.costs.length, created: result.created || 0, incoming: result.incoming || 0,
    cuts: result.cuts.map((x) => ({ ...x, orderNo: result.orders.find((o) => o.id === x.orderId)?.no })),
    rows: result.rows.map(({ i, sheet, row, date, prod, qty, place, no, car, cost, status, orderNo, code, hasPdf, cut, left, options }) => ({ i, sheet, row, date, prod, qty, place, no, car, cost, status, orderNo, code, hasPdf, cut, left, options })),
  });
});

export default r;
