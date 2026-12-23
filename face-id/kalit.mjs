// Face ID kalitini (FACE_ID_TOKEN) yaratib, face-id/.env ga yozadi va buferga nusxalaydi. Kalit ekranga chiqarilmaydi.
// Ishga tushirish: node face-id/kalit.mjs      Kalit bor bo'lsa, o'shani qayta nusxalaydi.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const file = new URL('./.env', import.meta.url);
let text = fs.readFileSync(file, 'utf8');
let token = /^FACE_ID_TOKEN=[ \t]*(\S+)/m.exec(text)?.[1];
if (!token) {
  token = randomBytes(32).toString('hex');
  text = /^FACE_ID_TOKEN=/m.test(text) ? text.replace(/^FACE_ID_TOKEN=.*$/m, 'FACE_ID_TOKEN=' + token) : text.trimEnd() + '\nFACE_ID_TOKEN=' + token + '\n';
  fs.writeFileSync(file, text);
}
execFileSync('clip', { input: token });
console.log("Tayyor: kalit buferga nusxalandi. Uni serverdagi FACE_ID_TOKEN qiymatiga qo'ying (Ctrl+V).");
