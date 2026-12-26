import { one, q, rows, tx } from './db.js';
import { DAY_HOURS, employment, today } from './payroll.js';

/* ---------- xodimni topish ---------- */
// Qurilmadagi raqamlar (000000201…) tabel raqamidan boshqa, shuning uchun xodim ismi bo'yicha topiladi.
// Qurilma "Ism Otasi Familiya", Zavodlar "Familiya Ism Otasi" tartibida yozadi — so'zlar tartibsiz solishtiriladi.
const nameKey = (v) => v.toLowerCase().replace(/ё/g, 'е').replace(/[ʻʼ‘’`']/g, '').split(/\s+/).filter(Boolean).sort().join(' ');
const bare = (v) => v.replace(/^0+(?=.)/, '');
/** Qo'lda bog'langan raqamlar: Map(personNo → employeeId). Ismdan ustun turadi */
export const faceLinks = async (factoryId, c) => new Map((await rows('SELECT person_no,employee_id FROM hr_face_links WHERE factory_id=$1', [factoryId], c)).map((x) => [x.personNo, x.employeeId]));
export function matchEmployee(p, employees, links) {
  const linked = links?.get(p.personNo);
  if (linked) return employees.find((e) => e.id === linked) || null;
  const key = nameKey(p.personName);
  const list = employees.filter((e) => (key ? nameKey(e.name) === key : bare(e.code) === bare(p.personNo)));
  return list.length === 1 ? list[0] : null; // ikki xodimga mos kelsa — taxmin qilinmaydi
}

/* ---------- ish soati ---------- */
const HOUR = 3600e3;
const localHour = (at) => (new Date(at).getTime() + 5 * HOUR) / HOUR % 24;
// Tushlik: ishlab chiqarish bo'limida 11:30–12:30, qolgan bo'limlarda (ITR) 12:00–13:00
const lunchStart = (department) => (/ishlab chiqarish|ишлаб чи[қк]ариш/i.test(department || '') ? 11.5 : 12);
/** Birinchi va oxirgi o'tishdan ish soati: shu oraliqqa tushgan tushlik vaqti ayriladi, natija yarim soatgacha yaxlitlanadi */
export function workedHours(first, last, department, start) {
  const came = localHour(first), to = came + (new Date(last) - new Date(first)) / HOUR;
  // start (HH:MM) — ish boshlanishi: undan oldin kelgani soatga kirmaydi
  const from = Math.min(to, start ? Math.max(came, +start.slice(0, 2) + start.slice(3) / 60) : came), lunch = lunchStart(department);
  return Math.round((to - from - Math.max(0, Math.min(to, lunch + 1) - Math.max(from, lunch))) * 2) / 2;
}
/**
 * Kun holati: ok — hisoblandi, one — ketgani (yoki kelgani) yo'q, night — tungi smenaga o'xshaydi.
 * Tungi smenada ertalabki o'tish ketish, kechqurungisi kelish bo'ladi: ularni kunduzgi kun deb hisoblab bo'lmaydi.
 */
// Odam eshik oldida ketma-ket ikki-uch marta tanilishi mumkin: bir soat ichidagi takror o'tish ketish emas
export const hasLeft = (d) => d.last - d.first >= HOUR;
export function dayState(d, before) {
  const eveningIn = before && (before.state === 'night' || (before.state === 'one' && localHour(before.first) >= 16));
  if (eveningIn && localHour(d.first) < 12) return localHour(d.last) >= 16 || !hasLeft(d) ? 'night' : 'one';
  if (!hasLeft(d)) return 'one';
  return d.last - d.first > 16 * HOUR ? 'night' : 'ok';
}
const nextDate = (d, n = 1) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/**
 * Erkin grafik: kechagi kunda faqat kelgani bor bo'lsa, bugun 06:00 gacha (16 soat ichida) o'tgani — kechagi ishdan ketgani.
 * Kecha ketgani ham bor bo'lsa, tungi o'tish yangi kunning kelishi bo'lib qoladi.
 */
function joinNight(days, key, d) {
  const before = days.get(`${d.employee.id} ${nextDate(d.date, -1)}`);
  if (!before || hasLeft(before) || localHour(d.first) >= 6 || d.first - before.first > 16 * HOUR) return;
  const left = d.times.filter((x) => x - d.first < HOUR), rest = d.times.slice(left.length);
  before.last = left.at(-1);
  before.passes += left.length;
  if (rest.length) Object.assign(d, { first: rest[0], last: rest.at(-1), passes: rest.length, times: rest });
  else days.delete(key);
}

/** Xodimlar kunlari: [{personNo, personName, employee, date, first, last, passes, state, hours}] */
export async function faceDays(factoryId, from, to, employees, c) {
  // Tungi smena zanjiri uchun bir oy oldingi kunlar ham o'qiladi
  const list = await rows(
    `SELECT person_no,(array_agg(person_name ORDER BY event_at DESC))[1] AS person_name,(event_at AT TIME ZONE 'Asia/Tashkent')::date::text AS date,
       min(event_at) AS first,max(event_at) AS last,count(*) AS passes,array_agg(event_at ORDER BY event_at) AS times
     FROM hr_face_events WHERE factory_id=$1 AND event_at>=($2::date::timestamp AT TIME ZONE 'Asia/Tashkent')
       AND event_at<(($3::date+1)::timestamp AT TIME ZONE 'Asia/Tashkent') GROUP BY 1,3 ORDER BY 3,4`,
    [factoryId, nextDate(from, -31), nextDate(to)], c
  );
  const days = new Map(), links = await faceLinks(factoryId, c);
  for (const x of list) {
    const e = matchEmployee(x, employees, links), key = `${e?.id || 'no:' + x.personNo} ${x.date}`, had = days.get(key);
    if (!had) days.set(key, { ...x, employee: e });
    else { had.first = new Date(Math.min(had.first, x.first)); had.last = new Date(Math.max(had.last, x.last)); had.passes += x.passes; had.times = [...had.times, ...x.times].sort((a, b) => a - b); }
  }
  for (const [key, d] of days) if (d.employee?.attendanceMode === 'free') joinNight(days, key, d);
  for (const d of days.values()) {
    d.state = dayState(d, days.get(`${d.employee?.id || 'no:' + d.personNo} ${nextDate(d.date, -1)}`));
    const single = d.employee?.attendanceMode === 'single';
    if (single) d.state = 'ok'; // bir marta o'tishning o'zi to'liq kun
    d.hours = single ? DAY_HOURS : d.state === 'ok' ? workedHours(d.first, d.last, d.employee?.department, d.employee?.attendanceMode === 'free' ? '' : d.employee?.workStart) : null;
  }
  return [...days.values()].filter((d) => d.date >= from && d.date <= to);
}
export const sameDay = (v, hours) => v?.status === 'work' && v.shift === 'day' && v.shiftCount !== 2 && Number(v.hours) === Number(hours);

/** Xodimga avtomatik yozilgan oxirgi 31 kun olib tashlanadi (qo'lda o'zgartirilgani qoladi). personNo berilsa — faqat shu raqam o'tgan kunlar */
export async function clearFaceDays(factoryId, employeeId, personNo, c) {
  const list = await rows(
    `SELECT work_date::text AS date,hours FROM hr_face_days d WHERE factory_id=$1 AND employee_id=$2 AND work_date>=$4
       AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM hr_face_events e WHERE e.factory_id=$1 AND e.person_no=$3 AND (e.event_at AT TIME ZONE 'Asia/Tashkent')::date=d.work_date))`,
    [factoryId, employeeId, personNo, nextDate(today(), -32)], c
  );
  for (const x of list) {
    const month = x.date.slice(0, 7), day = String(+x.date.slice(8));
    const m = await one("SELECT attendance FROM hr_months WHERE factory_id=$1 AND month=$2 AND status='draft'", [factoryId, month], c);
    if (!m || !sameDay(m.attendance[employeeId]?.[day], x.hours)) continue;
    await c.query('UPDATE hr_months SET attendance=attendance #- $3::text[],version=version+1,updated_at=now() WHERE factory_id=$1 AND month=$2', [factoryId, month, [employeeId, day]]);
    await c.query('DELETE FROM hr_face_days WHERE factory_id=$1 AND employee_id=$2 AND work_date=$3', [factoryId, employeeId, x.date]);
  }
}

/**
 * Tugagan kunlarni tabelga yozadi: faqat qoralama oy va bo'sh kun.
 * Qo'lda kiritilgan yoki o'zgartirilgan kunga tegmaydi; kechikib kelgan yozuv faqat o'zi yozgan kunni yangilaydi.
 */
export async function fillTimesheet(factoryId) {
  const to = nextDate(today(), -1), from = nextDate(to, -31);
  return tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,8172))', [factoryId]); // hr.js bilan bitta qulf
    const employees = await rows('SELECT id,code,name,department,attendance_mode,work_start,hire_date,end_date FROM hr_employees WHERE factory_id=$1', [factoryId], c);
    const ready = (await faceDays(factoryId, from, to, employees, c)).filter((d) => d.employee && d.state === 'ok' && employment(d.employee, d.date));
    const written = new Map((await rows('SELECT employee_id,work_date::text AS date,hours FROM hr_face_days WHERE factory_id=$1 AND work_date>=$2', [factoryId, from], c)).map((x) => [`${x.employeeId} ${x.date}`, x.hours]));
    let filled = 0;
    for (const month of new Set(ready.map((d) => d.date.slice(0, 7)))) {
      const m = await one("SELECT attendance FROM hr_months WHERE factory_id=$1 AND month=$2 AND status='draft'", [factoryId, month], c);
      if (!m) continue;
      const changed = [];
      for (const d of ready.filter((x) => x.date.startsWith(month))) {
        const id = d.employee.id, day = String(+d.date.slice(8)), old = m.attendance[id]?.[day], mine = written.get(`${id} ${d.date}`);
        if (mine === undefined ? old?.status : !sameDay(old, mine) || Number(mine) === d.hours) continue;
        (m.attendance[id] ||= {})[day] = { status: 'work', hours: d.hours, shift: 'day' };
        await c.query('INSERT INTO hr_face_days(factory_id,employee_id,work_date,hours) VALUES($1,$2,$3,$4) ON CONFLICT(factory_id,employee_id,work_date) DO UPDATE SET hours=EXCLUDED.hours,updated_at=now()', [factoryId, id, d.date, d.hours]);
        changed.push({ employeeId: id, date: d.date, hours: d.hours });
      }
      if (!changed.length) continue;
      await c.query('UPDATE hr_months SET attendance=$3,version=version+1,updated_at=now() WHERE factory_id=$1 AND month=$2', [factoryId, month, JSON.stringify(m.attendance)]);
      await q('INSERT INTO hr_events(factory_id,actor,action,entity_id,detail) VALUES($1,$2,$3,$4,$5)', [factoryId, JSON.stringify({ id: null, name: 'Face ID' }), 'attendance.face', month, JSON.stringify({ days: changed })], c);
      filled += changed.length;
    }
    return filled;
  });
}
