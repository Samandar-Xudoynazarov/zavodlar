// Ruxsatlar qoidasi (bitta joyda):
//  1) Zavodga biriktirilgan foydalanuvchi FAQAT o'z zavodini ko'radi va o'zgartiradi (app.js «zavod tanlash»:
//     X-Factory sarlavhasi yoki ?factory= e'tiborga olinmaydi, har doim o'z zavodi).
//  2) Ko'rish va yuklab olish (GET) — hamma rol uchun ochiq: o'z zavodining barcha bo'limlari, jumladan Moliya va maoshlar.
//  3) O'zgartirish — faqat rolga tegishli joyda (har bir bo'limning o'z tekshiruvi).
//  4) Kuzatuvchi va kurator — hamma zavodni (yoki biriktirilgan bitta zavodni) ko'radi va yuklab oladi, hech narsani o'zgartirmaydi.
export const OBSERVER_ROLES = ["kuzatuvchi", "kurator"];
export const isObserver = (user) => OBSERVER_ROLES.includes(user?.role);
export const isRead = (req) => req.method === "GET" || req.method === "HEAD";

/** Ko'rish hammaga; o'zgartirish faqat roles ro'yxatidagilarga */
export const writeRoles = (roles, error = "Sizda bu amal uchun ruxsat yo'q") => (req, res, next) =>
  isRead(req) || roles.includes(req.user?.role) ? next() : res.status(403).json({ error });

// Kuzatuvchi bajarishi mumkin bo'lgan, ma'lumotni o'zgartirmaydigan amallar
const OBSERVER_ALLOWED = [
  ["PUT", /^\/me\/password$/],
  ["POST", /^\/plan\/check$/],
  ["PUT", /^\/notifications\/(read-all|[^/]+\/read)$/],
  ["POST", /^\/notifications\/telegram\/link$/],
  ["DELETE", /^\/notifications\/telegram$/],
];

/** Kuzatuvchi va kurator: faqat ko'rish va yuklab olish. Barcha bo'limlardan oldin ishlaydi. */
export function observerReadOnly(req, res, next) {
  if (!isObserver(req.user) || isRead(req) || req.method === "OPTIONS") return next();
  if (OBSERVER_ALLOWED.some(([m, re]) => m === req.method && re.test(req.path))) return next();
  return res.status(403).json({ error: "Kuzatuvchi faqat ko'radi va yuklab oladi — o'zgartirish mumkin emas" });
}
