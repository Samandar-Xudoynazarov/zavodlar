// zavodlar.uz/api/* -> backend (BACKEND_URL, standart: https://api.zavodlar.uz).
// Nega: API alohida domenda bo'lganda hostingning bot-tekshiruvi (Imunify360) fetch so'rovlarini to'sib qo'yadi,
// chunki brauzer API domeni uchun tekshiruvdan o'tmagan. Bir domenda bo'lsa — saytni ochganda o'tilgan
// tekshiruv API so'rovlariga ham amal qiladi, CORS va OPTIONS so'rovlari ham kerak bo'lmaydi.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BACKEND = (process.env.BACKEND_URL || "https://api.zavodlar.uz").replace(/\/+$/, "");
const SECRET = process.env.PROXY_SECRET || "";
const PASS_REQ = ["content-type", "authorization", "x-factory", "accept", "user-agent"];
const PASS_RES = ["content-type", "content-disposition", "cache-control", "content-language"];

// Mijozning haqiqiy IP'si: login urinishlari cheklovi har bir foydalanuvchiga alohida ishlashi uchun.
// cPanel/Apache X-Forwarded-For'ning oxiriga haqiqiy IP'ni yozadi (birinchisini mijoz soxtalashtirishi mumkin).
function clientIp(req) {
  const list = String(req.headers.get("x-forwarded-for") || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list[list.length - 1] || req.headers.get("x-real-ip") || "";
}

async function proxy(req, { params }) {
  const { path = [] } = await params;
  const search = new URL(req.url).search;
  const target = `${BACKEND}/api/${path.map(encodeURIComponent).join("/")}${search}`;
  const headers = new Headers();
  for (const h of PASS_REQ) { const v = req.headers.get(h); if (v) headers.set(h, v); }
  const ip = clientIp(req);
  if (SECRET && ip) { headers.set("x-proxy-secret", SECRET); headers.set("x-client-ip", ip); }
  const hasBody = !["GET", "HEAD"].includes(req.method);
  let upstream;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      duplex: hasBody ? "half" : undefined,
      cache: "no-store",
      redirect: "manual",
      signal: req.signal,
    });
  } catch {
    return Response.json({ error: "Backend serverga ulanib bo'lmadi" }, { status: 502 });
  }
  const out = new Headers();
  for (const h of PASS_RES) { const v = upstream.headers.get(h); if (v) out.set(h, v); }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as DELETE, proxy as PATCH };
