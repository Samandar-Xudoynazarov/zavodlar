// Yuklangan fayllar (PDF, rasm) bazada emas, server diskida saqlanadi.
// Bazadagi content_base64 ustunida faylning o'zi emas, faqat havola turadi: "disk:<sha256>".
// Fayl nomi — uning mazmunining sha256 xeshi, shuning uchun bir xil fayl ikki marta yozilmaydi
// va fayl buzilgan bo'lsa, o'qishda aniqlanadi. Eski yozuvlar (base64 bazada) ham o'qilaveradi.
//
// Papka: FILES_DIR muhit o'zgaruvchisi, bo'lmasa ~/zavodlar-fayllar (git papkasidan tashqarida,
// shuning uchun git pull / deploy unga tegmaydi).
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export const PREFIX = "disk:";

// Fayl ustunlari: jadval -> ustun. hr_employment_docs.signed_pdf (jsonb) ichidagi contentBase64 alohida.
export const FILE_COLUMNS = {
  dispatch_documents: "content_base64",
  finance_contracts: "content_base64",
  finance_invoices: "content_base64",
  finance_reconciliation_acts: "content_base64",
  material_invoices: "content_base64",
  legacy_shipments: "content_base64",
  hr_company_files: "content_base64",
  hr_timesheet_files: "content_base64",
  hr_employee_files: "content_base64",
  cost_signed_files: "content_base64",
};
export const SIGNED_PDF_TABLE = "hr_employment_docs";

export function filesDir() {
  const dir = path.resolve(process.env.FILES_DIR || path.join(os.homedir(), "zavodlar-fayllar"));
  if (/(?:^|[\\/])(public_html|public|www)(?:[\\/]|$)/i.test(dir)) throw new Error("Fayllar papkasi web katalogidan tashqarida bo‘lsin");
  return dir;
}

export const isRef = (v) => typeof v === "string" && v.startsWith(PREFIX);
export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
export function refHash(v) {
  const h = String(v).slice(PREFIX.length);
  if (!/^[a-f0-9]{64}$/.test(h)) throw new Error("Fayl havolasi noto‘g‘ri");
  return h;
}
export const pathOf = (hash) => path.join(filesDir(), hash.slice(0, 2), hash);

/** Faylni diskka yozadi (bor bo'lsa, qayta yozmaydi) va bazaga yoziladigan havolani qaytaradi */
export async function saveBuffer(buf) {
  const hash = sha256(buf);
  const file = pathOf(hash);
  try {
    const st = await fsp.stat(file);
    if (st.size === buf.length) return PREFIX + hash;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // avval vaqtinchalik faylga, keyin nomini almashtirish: yarim yozilgan fayl hech qachon ko'rinmaydi
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fsp.writeFile(tmp, buf, { mode: 0o600 });
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.unlink(tmp).catch(() => {});
    throw e;
  }
  return PREFIX + hash;
}

/** base64 ni diskka yozadi; bo'sh qiymat bo'sh qoladi; allaqachon havola bo'lsa, o'zi qaytadi */
export async function saveBase64(value) {
  if (!value) return "";
  if (isRef(value)) return value;
  return saveBuffer(Buffer.from(value, "base64"));
}

export class MissingFileError extends Error {
  constructor() {
    super("Fayl serverda topilmadi");
    this.status = 404;
  }
}

/** Bazadagi qiymatdan (havola yoki eski base64) faylning baytlarini oladi */
export async function readContent(value) {
  if (!value) return Buffer.alloc(0);
  if (!isRef(value)) return Buffer.from(value, "base64");
  const hash = refHash(value);
  let buf;
  try {
    buf = await fsp.readFile(pathOf(hash));
  } catch (e) {
    if (e.code === "ENOENT") throw new MissingFileError();
    throw e;
  }
  if (sha256(buf) !== hash) throw new Error("Fayl buzilgan: " + hash);
  return buf;
}

export async function hasFile(value) {
  if (!isRef(value)) return true;
  try {
    const hash = refHash(value);
    const st = await fsp.stat(pathOf(hash));
    return st.isFile();
  } catch {
    return false;
  }
}

/** Bazadagi qiymat va yangi kelgan base64 bir xil faylmi */
export function sameContent(stored, base64) {
  if (isRef(stored)) return refHash(stored) === sha256(Buffer.from(base64 || "", "base64"));
  return stored === base64;
}

/** signed_pdf jsonb: ichidagi contentBase64 ni diskka ko'chiradi */
export async function saveSignedPdf(pdf) {
  if (!pdf || typeof pdf !== "object" || !pdf.contentBase64) return pdf;
  return { ...pdf, contentBase64: await saveBase64(pdf.contentBase64) };
}

/* ---------- zaxira nusxalar uchun ---------- */
const signedRef = (v) => (typeof v === "string" ? (() => { try { return JSON.parse(v)?.contentBase64; } catch { return null; } })() : v?.contentBase64);

/** Zaxiradagi (jadval -> qatorlar) barcha disk havolalarini yig'adi */
export function collectRefs(data) {
  const refs = new Set();
  for (const [t, col] of Object.entries(FILE_COLUMNS)) for (const r of data[t] || []) if (isRef(r[col])) refs.add(r[col]);
  for (const r of data[SIGNED_PDF_TABLE] || []) { const v = signedRef(r.signed_pdf); if (isRef(v)) refs.add(v); }
  return refs;
}

/** Zaxiraga qo'shish uchun: { sha256: base64 } va diskda topilmaganlar ro'yxati */
export async function exportFiles(data) {
  const files = {}, missing = [];
  for (const ref of collectRefs(data)) {
    try { files[refHash(ref)] = (await readContent(ref)).toString("base64"); } catch { missing.push(refHash(ref)); }
  }
  return { files, missing };
}

/** Zaxiradagi { sha256: base64 } fayllarni diskka yozadi (xesh mos kelmasa — xato) */
export async function importFiles(files) {
  let n = 0;
  for (const [hash, b64] of Object.entries(files || {})) {
    const ref = await saveBuffer(Buffer.from(b64, "base64"));
    if (refHash(ref) !== hash) throw new Error("Zaxiradagi fayl buzilgan: " + hash);
    n++;
  }
  return n;
}

/** Tiklashda qatordagi eski (bazadagi base64) faylni diskka ko'chiradi */
export async function rowToDisk(table, row) {
  const col = FILE_COLUMNS[table];
  if (col && row[col] && !isRef(row[col])) return { ...row, [col]: await saveBase64(row[col]) };
  if (table === SIGNED_PDF_TABLE && row.signed_pdf) {
    const pdf = typeof row.signed_pdf === "string" ? JSON.parse(row.signed_pdf) : row.signed_pdf;
    if (pdf?.contentBase64 && !isRef(pdf.contentBase64)) return { ...row, signed_pdf: await saveSignedPdf(pdf) };
  }
  return row;
}
