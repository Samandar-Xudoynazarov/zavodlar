// Bazadagi fayllarni (PDF, rasm) server diskiga ko'chirish.
//
//   npm run files:to-disk                 — nima ko'chirilishini ko'rsatadi, hech narsa o'zgarmaydi
//   npm run files:to-disk -- --yes        — ko'chiradi
//   npm run files:to-disk -- --yes --vacuum   — ko'chiradi va bazani siqadi (VACUUM FULL, bo'shagan joy qaytadi)
//   npm run files:to-disk -- --check      — bazadagi har bir havola uchun disk faylini tekshiradi
//
// Har bir fayl avval diskka yoziladi, qayta o'qib tekshiriladi, shundan keyingina bazadagi qiymat
// "disk:<sha256>" havolasiga almashtiriladi. Yarmida to'xtab qolsa, qayta ishga tushirish xavfsiz:
// ko'chirilganlari o'tkazib yuboriladi.
import { getPool, q } from "../src/db.js";
import { FILE_COLUMNS, SIGNED_PDF_TABLE, filesDir, isRef, saveBase64, readContent, hasFile } from "../src/file-store.js";

const args = process.argv.slice(2);
const yes = args.includes("--yes");
const vacuum = args.includes("--vacuum");
const check = args.includes("--check");
const mb = (n) => (n / 1048576).toFixed(1) + " MB";

console.log("Fayllar papkasi: " + filesDir());

async function tableSize(t) {
  return Number((await q("SELECT pg_total_relation_size($1::regclass) AS s", [t])).rows[0].s);
}

let failed = 0;
try {
  if (check) {
    let missing = 0, total = 0;
    for (const [t, col] of Object.entries(FILE_COLUMNS)) {
      const list = (await q(`SELECT id, ${col} AS v FROM ${t} WHERE ${col} LIKE 'disk:%'`)).rows;
      for (const r of list) { total++; if (!(await hasFile(r.v))) { missing++; console.log(`  yo'q: ${t} ${r.id}`); } }
    }
    const docs = (await q(`SELECT id, signed_pdf->>'contentBase64' AS v FROM ${SIGNED_PDF_TABLE} WHERE signed_pdf->>'contentBase64' LIKE 'disk:%'`)).rows;
    for (const r of docs) { total++; if (!(await hasFile(r.v))) { missing++; console.log(`  yo'q: ${SIGNED_PDF_TABLE} ${r.id}`); } }
    console.log(`Tekshirildi: ${total} ta havola, diskda yo'q: ${missing}`);
    if (missing) process.exitCode = 1;
  } else {
    const before = {};
    let grand = 0;
    console.log("\nBazada hali turgan fayllar:");
    for (const [t, col] of Object.entries(FILE_COLUMNS)) {
      const r = (await q(`SELECT count(*) AS n, coalesce(sum(length(${col})),0) AS bytes FROM ${t} WHERE ${col} <> '' AND ${col} NOT LIKE 'disk:%'`)).rows[0];
      before[t] = await tableSize(t);
      grand += Number(r.bytes);
      console.log(`  ${t.padEnd(30)} ${String(r.n).padStart(5)} ta   ${mb(Number(r.bytes)).padStart(9)}   (jadval: ${mb(before[t])})`);
    }
    const sp = (await q(`SELECT count(*) AS n, coalesce(sum(length(signed_pdf->>'contentBase64')),0) AS bytes FROM ${SIGNED_PDF_TABLE} WHERE signed_pdf->>'contentBase64' <> '' AND signed_pdf->>'contentBase64' NOT LIKE 'disk:%'`)).rows[0];
    before[SIGNED_PDF_TABLE] = await tableSize(SIGNED_PDF_TABLE);
    grand += Number(sp.bytes);
    console.log(`  ${(SIGNED_PDF_TABLE + " (imzolangan)").padEnd(30)} ${String(sp.n).padStart(5)} ta   ${mb(Number(sp.bytes)).padStart(9)}`);
    console.log(`  Jami: ${mb(grand)}`);

    if (!yes) {
      console.log("\nKo'chirish uchun oxiriga --yes qo'shing:  npm run files:to-disk -- --yes");
    } else {
      let moved = 0;
      for (const [t, col] of Object.entries(FILE_COLUMNS)) {
        // bittadan: katta fayllarni xotiraga birdaniga yuklamaslik uchun
        let skip = 0;
        for (;;) {
          const r = (await q(`SELECT id, ${col} AS v FROM ${t} WHERE ${col} <> '' AND ${col} NOT LIKE 'disk:%' ORDER BY id LIMIT 1 OFFSET $1`, [skip])).rows[0];
          if (!r) break;
          try {
            const ref = await saveBase64(r.v);
            const back = await readContent(ref);
            if (!back.equals(Buffer.from(r.v, "base64"))) throw new Error("diskdan o'qilgan fayl mos kelmadi");
            const u = await q(`UPDATE ${t} SET ${col}=$2 WHERE id=$1 AND ${col}=$3`, [r.id, ref, r.v]);
            if (u.rowCount) moved++;
          } catch (e) {
            failed++;
            skip++;
            console.log(`  ✗ ${t} ${r.id}: ${e.message}`);
          }
        }
        console.log(`  ✓ ${t}`);
      }
      let skipDocs = 0;
      for (;;) {
        const r = (await q(`SELECT id, signed_pdf FROM ${SIGNED_PDF_TABLE} WHERE signed_pdf->>'contentBase64' <> '' AND signed_pdf->>'contentBase64' NOT LIKE 'disk:%' ORDER BY id LIMIT 1 OFFSET $1`, [skipDocs])).rows[0];
        if (!r) break;
        try {
          const old = r.signed_pdf.contentBase64;
          const ref = await saveBase64(old);
          if (!(await readContent(ref)).equals(Buffer.from(old, "base64"))) throw new Error("diskdan o'qilgan fayl mos kelmadi");
          const u = await q(`UPDATE ${SIGNED_PDF_TABLE} SET signed_pdf = jsonb_set(signed_pdf,'{contentBase64}',to_jsonb($2::text)) WHERE id=$1 AND signed_pdf->>'contentBase64'=$3`, [r.id, ref, old]);
          if (u.rowCount) moved++;
        } catch (e) {
          failed++;
          skipDocs++;
          console.log(`  ✗ ${SIGNED_PDF_TABLE} ${r.id}: ${e.message}`);
        }
      }
      console.log(`  ✓ ${SIGNED_PDF_TABLE}`);
      console.log(`\nKo'chirildi: ${moved} ta fayl. Xato: ${failed}`);

      if (vacuum) {
        console.log("\nBazani siqish (VACUUM FULL)...");
        for (const t of [...Object.keys(FILE_COLUMNS), SIGNED_PDF_TABLE]) {
          await q(`VACUUM FULL ${t}`);
          console.log(`  ${t.padEnd(30)} ${mb(before[t]).padStart(9)} → ${mb(await tableSize(t))}`);
        }
      } else {
        console.log("Baza hajmi darhol kichraymaydi. Joyni qaytarish uchun:  npm run files:to-disk -- --yes --vacuum");
      }
      if (failed) process.exitCode = 1;
    }
  }
} catch (e) {
  console.log("✗ " + e.message);
  process.exitCode = 1;
} finally {
  await getPool().end();
}
