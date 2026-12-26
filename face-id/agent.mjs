// Face ID terminalidan (Hikvision, ISAPI) o'tish yozuvlarini olib, Zavodlar serveriga yuboradi.
// Ishga tushirish: node --env-file=face-id/.env face-id/agent.mjs          (doimiy)
//                  node --env-file=face-id/.env face-id/agent.mjs --once   (bir marta, tekshirish uchun)
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env, here = path.dirname(fileURLToPath(import.meta.url));
const need = (k) => env[k]?.trim() || stop(`.env faylida ${k} yozilmagan`);
function stop(message) { console.error('XATO: ' + message); process.exit(2); }
const log = (m) => console.log(`${new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Tashkent' })}  ${m}`);

const DEVICE = need('FACE_DEVICE_URL').replace(/\/+$/, ''), USER = need('FACE_DEVICE_USER'), PASS = need('FACE_DEVICE_PASSWORD');
const SERVER = need('ZAVODLAR_URL').replace(/\/+$/, ''), TOKEN = need('FACE_ID_TOKEN'), FACTORY = need('FACE_FACTORY_CODE');
const NAME = env.FACE_DEVICE_NAME?.trim() || new URL(DEVICE).hostname;
const EVERY = Math.max(15, +env.FACE_INTERVAL_SECONDS || 60) * 1000;
const STATE = env.FACE_STATE_FILE || path.join(here, 'holat.json');
// Muvaffaqiyatli o'tish turlari: 1 — karta, 38 — barmoq izi, 75 — yuz
const METHODS = new Set((env.FACE_METHODS || '1,38,75').split(',').map(Number));
// Noutbuk uyqudan uyg'onganda qurilma to'g'ri parolni ham bir marta rad etishi mumkin, shuning uchun 5 va 30 daqiqadan keyin
// qayta uriniladi. Ketma-ket uchinchi raddan keyin to'xtaymiz: ko'p urinilsa, qurilma kirishni bloklaydi.
class LoginError extends Error {}
const LOGIN_WAITS = (env.FACE_LOGIN_WAITS || '300,1800').split(',').map((s) => +s * 1000);
const OVERLAP = 3600e3; // har safar oxirgi bir soat qayta o'qiladi, server takrorini tashlab yuboradi
const PAGE = 10; // ayrim modellar bir so'rovda 10 tadan ortiq yozuv bermaydi
const md5 = (s) => createHash('md5').update(s).digest('hex');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const iso = (ms) => new Date(ms + 5 * 3600e3).toISOString().slice(0, 19) + '+05:00';

function send(url, method, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), lib = u.protocol === 'https:' ? https : http;
    // Terminal sertifikati o'zi imzolagan, shuning uchun faqat unga tekshiruvsiz ulanamiz. Parol Digest bilan ochiq yuborilmaydi.
    const req = lib.request(u, { method, headers, timeout: 20000, ...(u.protocol === 'https:' ? { rejectUnauthorized: false } : {}) }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('javob kelmadi')));
    req.on('error', reject);
    req.end(body);
  });
}
function digest(header, method, uri) {
  const p = Object.fromEntries([...header.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3]]));
  const h = /sha-?256/i.test(p.algorithm || '') ? sha256 : md5, nc = '00000001', cnonce = randomBytes(8).toString('hex');
  const ha1 = h(`${USER}:${p.realm}:${PASS}`), ha2 = h(`${method}:${uri}`);
  const response = p.qop ? h(`${ha1}:${p.nonce}:${nc}:${cnonce}:auth:${ha2}`) : h(`${ha1}:${p.nonce}:${ha2}`);
  return `Digest username="${USER}", realm="${p.realm}", nonce="${p.nonce}", uri="${uri}", response="${response}"` +
    (p.algorithm ? `, algorithm=${p.algorithm}` : '') + (p.opaque !== undefined ? `, opaque="${p.opaque}"` : '') + (p.qop ? `, qop=auth, nc=${nc}, cnonce="${cnonce}"` : '');
}
async function device(method, uri, data) {
  const body = data ? JSON.stringify(data) : undefined;
  const head = body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {};
  let r = await send(DEVICE + uri, method, head, body);
  if (r.status === 401) {
    const challenge = [].concat(r.headers['www-authenticate'] || []).join(', ');
    if (!/digest/i.test(challenge)) throw new Error('qurilma Digest kirishni taklif qilmadi');
    r = await send(DEVICE + uri, method, { ...head, Authorization: digest(challenge, method, uri) }, body);
    if (r.status === 401) throw new LoginError('qurilma login yoki parolni qabul qilmadi');
  }
  if (r.status !== 200) throw new Error(`qurilma ${r.status} qaytardi: ${r.text.replace(/\s+/g, ' ').slice(0, 200)}`);
  return r.text;
}
async function readEvents(from, to) {
  const searchID = randomUUID(), found = [];
  let skipped = 0;
  for (let position = 0; ;) {
    const cond = { searchID, searchResultPosition: position, maxResults: PAGE, major: 5, minor: 0, startTime: iso(from), endTime: iso(to) };
    const a = JSON.parse(await device('POST', '/ISAPI/AccessControl/AcsEvent?format=json', { AcsEventCond: cond })).AcsEvent;
    if (!a) throw new Error("qurilma javobi kutilgan ko'rinishda emas");
    const list = a.InfoList || [];
    for (const e of list) {
      const personNo = String(e.employeeNoString || e.employeeNo || '').trim();
      if (!personNo || !METHODS.has(+e.minor)) { skipped++; continue; }
      const time = /(Z|[+-]\d\d:\d\d)$/.test(e.time) ? e.time : e.time + '+05:00';
      found.push({ serialNo: e.serialNo, time, personNo, personName: e.name || '', method: e.minor, mark: e.attendanceStatus || '' });
    }
    position += list.length;
    if (!list.length || a.responseStatusStrg !== 'MORE') return { found, skipped };
  }
}
async function upload(events) {
  let added = 0;
  for (let i = 0; i < events.length || i === 0; i += 200) {
    const r = await fetch(SERVER + '/api/face-events', {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN },
      body: JSON.stringify({ factory: FACTORY, device: NAME, events: events.slice(i, i + 200) }),
    });
    if (!r.ok) throw new Error(`server ${r.status} qaytardi: ${(await r.text()).slice(0, 200)}`);
    added += (await r.json()).added;
  }
  return added;
}
function lastSync() {
  try { return Date.parse(JSON.parse(fs.readFileSync(STATE, 'utf8')).through) || 0; } catch { return 0; }
}
async function sync() {
  const to = Date.now(), last = lastSync();
  const start = Date.parse(env.FACE_START_DATE ? env.FACE_START_DATE + 'T00:00:00+05:00' : iso(to).slice(0, 8) + '01T00:00:00+05:00');
  if (Number.isNaN(start)) stop("FACE_START_DATE noto'g'ri, namuna: 2026-12-01");
  const { found, skipped } = await readEvents(last ? last - OVERLAP : start, to);
  const added = await upload(found);
  // Holat faqat server qabul qilgandan keyin suriladi: aloqa uzilsa, yozuv yo'qolmaydi
  fs.writeFileSync(STATE + '.tmp', JSON.stringify({ through: new Date(to).toISOString() }));
  fs.renameSync(STATE + '.tmp', STATE);
  if (added || !last) log(`${found.length} ta yozuv o'qildi, ${added} tasi yangi, ${skipped} ta boshqa hodisa o'tkazib yuborildi`);
}

const once = process.argv.includes('--once');
for (let failing = false, refused = 0; ;) {
  let wait = EVERY;
  try {
    await sync();
    if (failing) log('aloqa tiklandi');
    failing = false;
    refused = 0;
  } catch (e) {
    if (!failing || once) log('XATO: ' + (e.cause?.message || e.message));
    failing = true;
    if (e instanceof LoginError) {
      if (once || refused >= LOGIN_WAITS.length) stop(".env dagi login va parolni tekshirib, dasturni qayta ishga tushiring");
      wait = LOGIN_WAITS[refused++];
      log(`kirish rad etildi, ${Math.round(wait / 60000)} daqiqadan keyin qayta uriniladi`);
    }
  }
  if (once) { process.exitCode = failing ? 1 : 0; break; }
  await new Promise((r) => setTimeout(r, wait));
}
