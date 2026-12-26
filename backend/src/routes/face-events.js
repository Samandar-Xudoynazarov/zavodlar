import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { one, q, rows, tx } from '../db.js';
import { isId, ValidationError, validDate } from '../valid.js';
import { TIME_ROLES, today } from '../payroll.js';
import { suggestEmployee } from '../face-names.js';
import { clearFaceDays, faceDays, faceLinks, fillTimesheet, hasLeft, matchEmployee, sameDay } from '../face-timesheet.js';

// Ofisdagi dastur (face-id/agent.mjs) FACE_ID_TOKEN bilan yozadi. Token o'rnatilmagan bo'lsa, qabul qilish o'chiq.
const hash = (v) => createHash('sha256').update(String(v)).digest();
export function validFaceToken(header) {
  const secret = process.env.FACE_ID_TOKEN || '';
  if (secret.length < 32) return false;
  return timingSafeEqual(hash(String(header || '').replace(/^Bearer\s+/i, '')), hash(secret));
}
const str = (v, max) => String(v ?? '').trim().slice(0, max);
function cleanEvent(e) {
  const serial = Number(e?.serialNo), method = Number(e?.method), personNo = str(e?.personNo, 40);
  // Vaqt mintaqasi ko'rsatilmagan vaqt qabul qilinmaydi: server boshqa mintaqada bo'lishi mumkin
  const timed = typeof e?.time === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(e.time);
  if (!Number.isSafeInteger(serial) || serial < 0 || !Number.isInteger(method) || method < 0 || method > 1e6 || !personNo || !timed || Number.isNaN(Date.parse(e.time)))
    throw new ValidationError("Face ID yozuvi noto'g'ri");
  return { serialNo: serial, time: new Date(e.time).toISOString(), personNo, personName: str(e.personName, 120), method, mark: str(e.mark, 30) };
}

const filledOn = new Map();
export const faceIngest = Router();
faceIngest.post('/', async (req, res) => {
  if (!validFaceToken(req.get('authorization'))) return res.status(403).json({ error: 'Face ID kaliti tasdiqlanmadi' });
  const b = req.body || {}, device = str(b.device, 60);
  if (!device || !Array.isArray(b.events) || b.events.length > 500) throw new ValidationError("Face ID so'rovi noto'g'ri");
  const factory = await one('SELECT id FROM factories WHERE code=$1 AND NOT archived', [str(b.factory, 60)]);
  if (!factory) throw new ValidationError('Bunday kodli zavod topilmadi');
  const events = b.events.map(cleanEvent);
  // Qayta yuborilgan yozuv ikkinchi marta qo'shilmaydi
  const r = await q(
    `INSERT INTO hr_face_events(factory_id,device,serial_no,event_at,person_no,person_name,method,mark)
     SELECT $1,$2,x."serialNo",x.time,x."personNo",x."personName",x.method,x.mark
     FROM jsonb_to_recordset($3::jsonb) AS x("serialNo" bigint,time timestamptz,"personNo" text,"personName" text,method int,mark text)
     ON CONFLICT DO NOTHING`,
    [factory.id, device, JSON.stringify(events)]
  );
  // Tabel yangi yozuv kelganda va har kuni bir marta (kecha tugagan kun uchun) to'ldiriladi
  let filled = 0;
  if (r.rowCount || filledOn.get(factory.id) !== today()) {
    filled = await fillTimesheet(factory.id);
    filledOn.set(factory.id, today());
  }
  res.json({ received: events.length, added: r.rowCount, filled });
});

const actor = (req) => ({ id: req.user.id, name: req.user.name || req.user.username });
// Bir kunlik keldi-ketdi va tabeldagi holati
const r = Router();
r.get('/face-events', async (req, res) => {
  const date = req.query.date || today();
  if (!validDate(date)) throw new ValidationError("Sana noto'g'ri");
  const f = req.factoryId, day = String(+date.slice(8));
  const enabled = !!(await one('SELECT 1 AS x FROM hr_face_events WHERE factory_id=$1 LIMIT 1', [f]));
  if (!enabled) return res.json({ date, enabled, people: [] });
  const employees = await rows('SELECT id,code,name,department,attendance_mode,work_start FROM hr_employees WHERE factory_id=$1', [f]);
  const month = await one('SELECT attendance FROM hr_months WHERE factory_id=$1 AND month=$2', [f, date.slice(0, 7)]);
  const written = new Map((await rows('SELECT employee_id,hours FROM hr_face_days WHERE factory_id=$1 AND work_date=$2', [f, date])).map((x) => [x.employeeId, x.hours]));
  const people = (await faceDays(f, date, date, employees)).map(({ employee: e, ...d }) => {
    const cell = e && month?.attendance[e.id]?.[day], mine = e && written.get(e.id);
    const status = !e ? 'unknown' : mine !== undefined ? (sameDay(cell, mine) ? 'filled' : 'manual') : cell?.status ? 'manual' : date >= today() ? 'today' : d.state === 'ok' ? 'waiting' : d.state;
    return { personNo: d.personNo, name: e?.name || d.personName, employeeId: e?.id || null, firstAt: d.first, lastAt: hasLeft(d) ? d.last : null, passes: d.passes, hours: d.hours, status };
  });
  res.json({ date, enabled, people });
});

// Face ID bazasidan olingan Excel (kunlik birinchi kelish va oxirgi ketish, daqiqagacha). commit=false — faqat tekshiruv
const EXCEL = 'excel';
const excelSerial = (personNo) => parseInt(createHash('sha256').update(personNo).digest('hex').slice(0, 12), 16);
r.post('/face-events/import', async (req, res) => {
  if (!TIME_ROLES.includes(req.user.role)) return res.status(403).json({ error: "Sizda bu amal uchun ruxsat yo'q" });
  const list = req.body?.rows, f = req.factoryId;
  if (!Array.isArray(list) || list.length > 5000) throw new ValidationError('Fayldagi sana yoki vaqt noto‘g‘ri');
  const events = new Map(), people = new Map();
  for (const x of list) {
    const personNo = str(x?.personNo, 40), personName = str(x?.name, 120);
    for (const v of [x?.inAt, x?.outAt]) {
      if (!v) continue;
      const [date, time] = String(v).split(' '), at = new Date(`${date}T${time}:00+05:00`);
      if (!personNo || !validDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '') || at > Date.now() + 60e3) throw new ValidationError('Fayldagi sana yoki vaqt noto‘g‘ri');
      people.set(personNo, { personNo, personName });
      events.set(`${personNo} ${v}`, { serialNo: excelSerial(personNo), time: at.toISOString(), date, personNo, personName });
    }
  }
  const all = [...events.values()], dates = all.map((e) => e.date).sort();
  if (!all.length) throw new ValidationError('Faylda keldi-ketdi yozuvi topilmadi');
  const employees = await rows('SELECT id,code,name FROM hr_employees WHERE factory_id=$1', [f]);
  const links = await faceLinks(f);
  const unknown = [...people.values()].filter((p) => !matchEmployee(p, employees, links)).map((p) => p.personName || p.personNo);
  // Terminal yoki oldingi fayl shu odamning shu daqiqadagi o'tishini yozgan bo'lsa, qayta qo'shilmaydi
  const fresh = `FROM jsonb_to_recordset($2::jsonb) AS x("serialNo" bigint,time timestamptz,"personNo" text,"personName" text)
    WHERE NOT EXISTS (SELECT 1 FROM hr_face_events e WHERE e.factory_id=$1 AND e.person_no=x."personNo" AND e.event_at>=x.time AND e.event_at<x.time+interval '1 minute')`;
  const args = [f, JSON.stringify(all)];
  const info = { from: dates[0], to: dates.at(-1), people: people.size, unknown };
  if (req.body.commit !== true) {
    const added = Number((await one(`SELECT count(*) AS n ${fresh}`, args)).n);
    return res.json({ ...info, added, existing: all.length - added });
  }
  const added = await tx(async (c) => {
    const n = (await c.query(`INSERT INTO hr_face_events(factory_id,device,serial_no,event_at,person_no,person_name,method,mark)
      SELECT $1,'${EXCEL}',x."serialNo",x.time,x."personNo",x."personName",0,'' ${fresh} ON CONFLICT DO NOTHING`, args)).rowCount;
    if (n) await c.query('INSERT INTO hr_events(factory_id,actor,action,entity_id,detail) VALUES($1,$2,$3,$4,$5)', [f, actor(req), 'face.import', info.from.slice(0, 7), JSON.stringify({ from: info.from, to: info.to, added: n })]);
    return n;
  });
  res.json({ ...info, added, existing: all.length - added, filled: await fillTimesheet(f) });
});

// Face ID raqamini xodimga bog'lash: oxirgi 31 kunda o'tgan, ammo topilmagan odamlar va qo'lda bog'langanlar
const seenPeople = (f, c) => rows(
  `SELECT person_no,(array_agg(person_name ORDER BY event_at DESC))[1] AS person_name,max(event_at)>=now()-interval '31 days' AS recent
   FROM hr_face_events WHERE factory_id=$1 GROUP BY 1 ORDER BY 2,1`, [f], c);
r.get('/face-links', async (req, res) => {
  const f = req.factoryId, links = await faceLinks(f), people = await seenPeople(f);
  const employees = await rows('SELECT id,code,name FROM hr_employees WHERE factory_id=$1 ORDER BY name,code', [f]);
  const matched = new Map(people.map((p) => [p.personNo, matchEmployee(p, employees, links)]));
  const taken = new Set([...matched.values()].filter(Boolean).map((e) => e.id)), free = employees.filter((e) => !taken.has(e.id));
  res.json({
    employees,
    unknown: people.filter((p) => p.recent && !matched.get(p.personNo)).map((p) => ({ personNo: p.personNo, name: p.personName, suggestedId: suggestEmployee(p.personName, free)?.id || null })),
    links: people.filter((p) => links.has(p.personNo)).map((p) => ({ personNo: p.personNo, name: p.personName, employeeId: links.get(p.personNo) })),
  });
});
r.put('/face-links', async (req, res) => {
  if (!TIME_ROLES.includes(req.user.role)) return res.status(403).json({ error: "Sizda bu amal uchun ruxsat yo'q" });
  const f = req.factoryId, list = req.body?.links;
  if (!Array.isArray(list) || !list.length || list.length > 500) throw new ValidationError('Bog‘lash uchun xodim tanlanmagan');
  await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,8172))', [f]);
    const employees = await rows('SELECT id,code,name FROM hr_employees WHERE factory_id=$1', [f], c), people = new Map((await seenPeople(f, c)).map((p) => [p.personNo, p]));
    for (const x of list) {
      const p = people.get(str(x?.personNo, 40)), id = x?.employeeId || null, e = id && isId(id) && employees.find((y) => y.id === id);
      if (!p || (id && !e)) throw new ValidationError('Xodim topilmadi');
      const old = matchEmployee(p, employees, await faceLinks(f, c));
      if (e) await c.query('INSERT INTO hr_face_links(factory_id,person_no,employee_id,created_by) VALUES($1,$2,$3,$4) ON CONFLICT(factory_id,person_no) DO UPDATE SET employee_id=EXCLUDED.employee_id,created_by=EXCLUDED.created_by,created_at=now()', [f, p.personNo, e.id, actor(req)]);
      else await c.query('DELETE FROM hr_face_links WHERE factory_id=$1 AND person_no=$2', [f, p.personNo]);
      const now = matchEmployee(p, employees, await faceLinks(f, c));
      if (old && old.id !== now?.id) await clearFaceDays(f, old.id, p.personNo, c);
      await c.query('INSERT INTO hr_events(factory_id,actor,action,entity_id,detail) VALUES($1,$2,$3,$4,$5)', [f, actor(req), 'face.link', p.personNo, JSON.stringify({ faceName: p.personName, employeeId: e?.id || null, name: e?.name || '' })]);
    }
  });
  res.json({ ok: true, filled: await fillTimesheet(f) });
});

// Davomat rejimi: hours | single | free (ma'nosi sql/050 da)
const MODE_ROLES = ['admin', 'kadrlar']; // kimga qaysi rejimni har bir zavodda shular hal qiladi
r.put('/attendance-modes', async (req, res) => {
  if (!MODE_ROLES.includes(req.user.role)) return res.status(403).json({ error: "Sizda bu amal uchun ruxsat yo'q" });
  const f = req.factoryId, list = req.body?.changes;
  if (!Array.isArray(list) || !list.length || list.length > 1000 || list.some((x) => !isId(x?.employeeId) || !['hours', 'single', 'free'].includes(x.mode) || !/^(([01]\d|2[0-3]):[0-5]\d)?$/.test(x.workStart ?? ''))) throw new ValidationError('Davomat rejimi noto‘g‘ri');
  await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,8172))', [f]);
    for (const x of list) {
      const e = await one('SELECT id,name,attendance_mode,work_start FROM hr_employees WHERE factory_id=$1 AND id=$2', [f, x.employeeId], c);
      if (!e) throw new ValidationError('Xodim topilmadi');
      const start = x.workStart ?? e.workStart;
      if (e.attendanceMode === x.mode && e.workStart === start) continue;
      await c.query('UPDATE hr_employees SET attendance_mode=$3,work_start=$4,version=version+1,updated_at=now() WHERE factory_id=$1 AND id=$2', [f, e.id, x.mode, start]);
      await clearFaceDays(f, e.id, null, c);
      await c.query('INSERT INTO hr_events(factory_id,actor,action,entity_id,detail) VALUES($1,$2,$3,$4,$5)', [f, actor(req), 'attendance.mode', e.id, JSON.stringify({ name: e.name, before: e.attendanceMode, after: x.mode, workStart: start })]);
    }
  });
  res.json({ ok: true, filled: await fillTimesheet(f) });
});
export default r;
