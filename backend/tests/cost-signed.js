// Kalkulyatsiya: imzo maydonlari (sozlama) va imzolangan nusxalar arxivi
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
const source = process.env.DATABASE_URL || process.env.POSTGRES_URL, schema = `costsign_${crypto.randomBytes(8).toString("hex")}`;
const management = new pg.Pool({ connectionString: source });
await management.query(`CREATE SCHEMA ${schema}`);
const url = new URL(source);
url.searchParams.set("options", `-c search_path=${schema},public`);
process.env.DATABASE_URL = url.toString();
process.env.AUTH_SECRET = crypto.randomBytes(32).toString("hex");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cost-signed-"));
process.env.FILES_DIR = path.join(dir, "fayllar");
const { one, migrate, getPool } = await import("../src/db.js"), { issueToken, hashPassword } = await import("../src/auth.js"), { default: app, BACKUP_TABLES } = await import("../src/app.js"), { FILE_COLUMNS, isRef } = await import("../src/file-store.js");
let server;
try {
  await migrate();
  assert.ok(BACKUP_TABLES.includes("cost_signed_files") && FILE_COLUMNS.cost_signed_files);
  const f = await one("INSERT INTO factories(code,name) VALUES('a','A') RETURNING *"), other = await one("INSERT INTO factories(code,name) VALUES('b','B') RETURNING *");
  const hash = await hashPassword("Test123!"), users = {};
  for (const [name, role, fid] of [["pto", "pto", f.id], ["buxgalter", "buxgalter", f.id], ["usta", "usta", f.id], ["alien", "pto", other.id]])
    users[name] = await one("INSERT INTO users(username,role,factory_id,password_hash) VALUES($1,$2,$3,$4) RETURNING *", [name, role, fid, hash]);
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const req = (p, user = users.pto, o = {}) => fetch(base + p, { ...o, headers: { Authorization: `Bearer ${issueToken(user)}`, "Content-Type": "application/json", ...o.headers } });
  const upload = (q, body, user) => req("/cost-signed?" + new URLSearchParams(q), user, { method: "POST", body, headers: { "Content-Type": "application/octet-stream" } });
  const list = async (user) => (await req("/cost-signed", user)).json();

  // imzo maydonlari
  let r = await req("/settings", users.pto, { method: "PUT", body: JSON.stringify({ costSign: { director: " Ф. Махмудов ", pto: "", x: "1" } }) });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).costSign, { director: "Ф. Махмудов" });
  await req("/settings", users.pto, { method: "PUT", body: JSON.stringify({ electrodePct: 2 }) });
  assert.deepEqual((await (await req("/settings")).json()).costSign, { director: "Ф. Махмудов" }, "boshqa sozlama imzoni o'chirmaydi");
  assert.equal((await req("/settings", users.pto, { method: "PUT", body: JSON.stringify({ costSign: [] }) })).status, 400);

  // yuklash
  const pdf = Buffer.from("%PDF-1.4\nimzolangan\n%%EOF"), png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
  const now = new Date(Date.now() + 5 * 36e5), next = (n) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, 1)).toISOString().slice(0, 7);
  r = await upload({ month: "2025-03", name: "Калькуляция март.pdf", title: "Ф4-2" }, pdf);
  assert.equal(r.status, 201);
  const first = await r.json();
  assert.ok(first.mime === "application/pdf" && !("contentBase64" in first));
  assert.ok(isRef((await one("SELECT content_base64 FROM cost_signed_files WHERE id=$1", [first.id])).contentBase64), "fayl diskda");
  assert.equal((await (await upload({ month: next(1), name: "rasm.png" }, png)).json()).mime, "image/png");
  for (const [month, body] of [[next(2), pdf], ["2025-13", pdf], ["2025-04", Buffer.from("matn")], ["2025-04", Buffer.alloc(0)]]) assert.equal((await upload({ month, name: "x" }, body)).status, 400, month);
  assert.equal((await upload({ month: "2025-04", name: "katta.pdf" }, Buffer.concat([pdf, Buffer.alloc(10 * 1024 * 1024)]))).status, 413);
  for (const u of [users.buxgalter, users.usta]) assert.equal((await upload({ month: "2025-04", name: "x.pdf" }, pdf, u)).status, 403);

  // ko'rish, zavodlar ajratilgani, o'chirish
  assert.equal((await list()).length, 2);
  assert.equal((await list(users.buxgalter)).length, 2);
  assert.equal((await list(users.alien)).length, 0);
  r = await req("/cost-signed/" + first.id, users.buxgalter);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(pdf));
  assert.equal((await req("/cost-signed/" + first.id, users.alien)).status, 404);
  assert.equal((await req("/cost-signed/" + first.id, users.alien, { method: "DELETE" })).status, 404);
  assert.equal((await req("/cost-signed/" + first.id, users.buxgalter, { method: "DELETE" })).status, 403);
  assert.equal((await req("/cost-signed/" + first.id, users.pto, { method: "DELETE" })).status, 200);
  assert.equal((await list()).length, 1);
  console.log("PASS cost-signed: imzo sozlamasi, oylik arxiv (yuklash, ko'rish, o'chirish, rollar, zavodlar)");
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  await getPool().end();
  await management.query(`DROP SCHEMA ${schema} CASCADE`);
  await management.end();
  await fs.rm(dir, { recursive: true, force: true });
}
