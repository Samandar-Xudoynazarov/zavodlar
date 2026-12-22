// NEXT_PUBLIC_API_URL="/" — API sayt bilan bir domenda (zavodlar.uz/api), Next.js uni backendga uzatadi
// (app/api/[...path]/route.js). Shunda hostingning bot-tekshiruvi (Imunify360) API so'rovlarini to'smaydi.
const RAW_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
// Git Bash (Windows) "/" ni "C:/Program Files/Git/" ga aylantirib yuborishi mumkin — bunday qiymat ham "/" deb olinadi
const BASE = RAW_BASE.trim() === "/" || /^[A-Za-z]:[\\/]/.test(RAW_BASE.trim()) ? "" : RAW_BASE.replace(/\/+$/, "");
/** Backend manzili + yo'l: apiUrl("/hr/...") -> ".../api/hr/..." */
export const apiUrl = (path) => `${BASE}/api${path}`;
const KEY = "pto.token";
const FKEY = "zavod.factory"; // bosh ofis foydalanuvchisi tanlagan zavod

/** Tanlangan zavod (id). Zavodga bog'langan foydalanuvchi uchun server buni e'tiborsiz qoldiradi */
export function getFactory() {
  try {
    return localStorage.getItem(FKEY) || "";
  } catch {
    return "";
  }
}
export function setFactory(id) {
  try {
    if (id) localStorage.setItem(FKEY, id);
    else localStorage.removeItem(FKEY);
  } catch {}
}

export function getToken() {
  try {
    return localStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
}
export function setToken(t) {
  try {
    if (t) localStorage.setItem(KEY, t);
    else localStorage.removeItem(KEY);
    localStorage.removeItem("pto.password"); // eski versiyadan qolgan
  } catch {}
}

async function request(path, { method = "GET", body, raw = false, signal } = {}) {
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken()}`, ...(getFactory() && { "X-Factory": getFactory() }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal,
    });
  } catch {
    const e = new Error("Serverga ulanib bo'lmadi. Internet yoki NEXT_PUBLIC_API_URL ni tekshiring.");
    e.status = 0;
    throw e;
  }
  if (raw && res.ok) return res;
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const errorId=data?.errorId;
    const e = new Error((data?.error || `Xatolik (${res.status})`)+(errorId?` · Xato raqami: ${errorId}`:''));
    e.errorId=errorId;
    e.data=data;
    e.status = res.status;
    if (res.status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event("pto:unauthorized"));
    throw e;
  }
  return data;
}

export const api = (path, opts) => request(path, opts);

/** Faylni yuklab olish (masalan, zaxira nusxa) */
export async function download(path, fallbackName) {
  const res = await request(path, { raw: true });
  const cd = res.headers.get("content-disposition") || "";
  const name = /filename="?([^"]+)"?/.exec(cd)?.[1] || fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

export async function login(username, password) {
  let res;
  try {
    res = await fetch(apiUrl("/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
  } catch {
    throw new Error("Serverga ulanib bo'lmadi");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Kirishda xatolik");
  setToken(data.token);
  return data.user;
}

export function logout() {
  setToken("");
}
