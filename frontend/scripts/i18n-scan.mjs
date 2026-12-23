// Dasturdagi hamma matnni yig'ib, bo'lim bo'yicha tarjima holatini beradi (i18n-excel.mjs shuni ishlatadi).
// Uch manba:
//   ekran  — t("…") / tt("…") / tr("…") ichidagi matnlar, shu jumladan tt(a ? "x" : "y")
//   ro'yxat — kodda ro'yxat yoki maydon nomi bo'lib turgan matnlar ({ label: "…" }, [["name", "Nom"]])
//   server — backend qaytaradigan xabarlar (error: '…', ValidationError('…'))
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "../backend/src");
// Next ichidagi parser: yangi kutubxona o'rnatilmaydi
const { parse } = createRequire(import.meta.url)("next/dist/compiled/babel/parser");

export const normApos = (s) => String(s).replace(/[ʻʼ‘’`´]/g, "'");

/* ---------- bo'limlar: fayl nomi → menyudagi bo'lim ---------- */
const SECTIONS = [
  [/^server/, "Server xabarlari"],
  [/Hr[A-Z]|\/hr-|attendance/, "Kadrlar bo'limi"],
  [/Logistics|Shipment|Nakladnoy|nakladnoy|logistics|dispatch-attach/, "Logistika"],
  [/Finance|finance|Acct|acct|ActUpload|Reconciliation|SupplierSettlements|MaterialInvoices|PriceHistory|price-month|money|SalesMonthly/, "Moliya"],
  [/Orders|Offer|offer|Contract|Cost|cost|Plan|plan/, "Buyurtmalar"],
  [/Warehouse|Stock|Materials|MaterialSheet|Move|Inventory|Suppliers|SupplierMaterials/, "Ombor"],
  [/Day|Finished|Quality|Catalog|Product|Schemes|metal/, "Ishlab chiqarish"],
  [/Admin|Factory|Fleet|Glossary|Targets|Telegram|Observer|Notification|ErrorIncidents|Password|ReportSigners/, "Boshqaruv"],
];
export const sectionOf = (file) => SECTIONS.find(([re]) => re.test(file))?.[1] || "Ish stoli va umumiy";

/* ---------- lug'at ---------- */
// uch tilda ham bir xil yoziladigan nomlar
const KEEP = /^(Excel|Word|PDF|JSON|CSV|APK|Telegram|Safari|Chrome|Edge|Face ID|IP|URL|Didox|GPS|OK|Amount|General|Sheet|Roboto|Calibri|Arial|Times)$/;
export async function loadDict() {
  const read = (f) => readFileSync(join(root, "lib", f), "utf8");
  const code = [read("hr-dict.js"), read("dict-ru-extra.js"), read("dict-import.js"), read("dict.js").replace(/^import .*$/gm, "")].join("\n");
  const { DICT } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  const ru = new Map(Object.entries(DICT.ru).map(([k, v]) => [normApos(k), v]));
  // lib/i18n.js dagi toRu bilan bir xil tartib, faqat topilmasa — undefined
  const ruOf = (key) => {
    if (key.includes("\n")) return key; // blank namunasi, tarjima qilinmaydi
    const n = normApos(key);
    if (KEEP.test(n)) return key;
    if (ru.has(n)) return ru.get(n);
    const sample = n.replace(/\{\d\}/g, "5");
    for (const [re, to] of DICT.ruPatterns) if (re.test(key) || re.test(sample)) return sample.replace(re, to);
    if (key.includes(" · ")) {
      const parts = key.split(" · ").map((p) => (/[A-Za-z]{2}/.test(p) ? ruOf(p) : p));
      if (!parts.includes(undefined)) return parts.join(" · ");
    }
    return undefined;
  };
  return { DICT, ruOf };
}

// lug'at fayllari va faqat o'zbekcha chiqadigan rasmiy hujjat matnlari (shartnoma, buyruq, ma'lumotnoma)
const SKIP = /^(dict|hr-dict|i18n|script|hr-document-definitions|hr-center-pdf)/;

/* ---------- matnlarni yig'ish ---------- */
const TR = new Set(["t", "tt", "tr"]);
const text = (n) => (n?.type === "StringLiteral" ? n.value : n?.type === "TemplateLiteral" && !n.expressions.length ? n.quasis[0].value.cooked : null);
/** tt(...) argumenti qaytarishi mumkin bo'lgan hamma tayyor matn */
function results(n, out = []) {
  if (!n) return out;
  if (text(n) !== null) out.push(n);
  else if (n.type === "ConditionalExpression") results(n.consequent, out), results(n.alternate, out);
  else if (n.type === "LogicalExpression") results(n.left, out), results(n.right, out);
  return out;
}
function walk(n, visit, parents = []) {
  if (!n || typeof n.type !== "string") return;
  visit(n, parents);
  const next = [...parents, n];
  for (const [k, v] of Object.entries(n)) {
    if (k === "loc" || k === "leadingComments" || k === "trailingComments" || k === "innerComments") continue;
    if (Array.isArray(v)) v.forEach((c) => walk(c, visit, next));
    else if (v && typeof v === "object") walk(v, visit, next);
  }
}
// tarjima qilinadigan so'z: kod, klass nomi, URL emas
const letters = (s, re) => (s.match(re) || []).length;
// «накладная yozish» ham tekshiriladi, faqat ruscha yoki kirillcha matn — yo'q
const isText = (s) => !/^\S+\.(xlsx|pdf|docx|json)$/.test(s) && /[A-Za-z]{2}/.test(s) && letters(s, /[A-Za-z]/g) > letters(s, /[А-Яа-яЁё]/g);
const looksUz = (s) =>
  isText(s) && !/^(https?:|\/|#|\.|@|var\(|data:|--)/.test(s) && !/[<>{}=\\]|;\s*\w+:|\$\d/.test(s.replace(/\{\w+\}/g, "")) &&
  (/[a-z]['’‘ʻ`][a-z]/i.test(s) || /^(\d+ [a-z]{3}|[A-ZА-Я][a-zа-я]+([ ,.:;!?…]|$))/.test(s));

export function scan() {
  const found = new Map(); // norm(matn) -> { key, kind, files }
  const hard = []; // tarjimaga ulanmagan matn: JSX ichida yoki `...${}...` da tt() siz yozilgan
  const add = (key, kind, file, line) => {
    key = key.match(/^[\s·]*([\s\S]*?)[\s·*:]*$/)[1]; // lib/i18n.js dagi EDGES bilan bir xil
    if (!key) return;
    const n = normApos(key);
    const e = found.get(n) || { key, kind, files: [] };
    if (kind === "ekran") e.kind = kind;
    e.files.push(`${file}:${line}`);
    found.set(n, e);
  };
  const files = [];
  for (const dir of ["app", "components", "lib"]) for (const f of readdirSync(join(root, dir))) if (f.endsWith(".js") && !SKIP.test(f)) files.push([`${dir}/${f}`, join(root, dir, f)]);
  for (const dir of ["", "routes"]) for (const f of readdirSync(join(backend, dir))) if (f.endsWith(".js")) files.push([`server/${dir ? dir + "/" : ""}${f}`, join(backend, dir, f)]);

  for (const [file, path] of files) {
    const ast = parse(readFileSync(path, "utf8"), { sourceType: "module", plugins: ["jsx"] });
    const server = file.startsWith("server");
    const used = new Set();
    walk(ast.program, (n, parents) => {
      const up = parents.at(-1);
      if (server) {
        const src = n.type === "NewExpression" && /Error$/.test(n.callee.name || "") ? n.arguments[0]
          : n.type === "CallExpression" && n.callee.name === "add" && file.endsWith("/pulse.js") ? n.arguments[2] // bosh sahifa signallari
          : n.type === "ObjectProperty" && /^(error|title|detail)$/.test(n.key.name) ? n.value : null;
        // o'zgaruvchili xabar: `${n} ta …` → «{1} ta …» (lib/dict.js undan qolip yasaydi)
        const tpl = (x) => x?.type === "TemplateLiteral" && x.expressions.length ? add(x.quasis.map((q, i) => (i ? `{${i}}` : "") + q.value.cooked).join(""), "server", file, x.loc.start.line)
          : x?.type === "ConditionalExpression" ? (tpl(x.consequent), tpl(x.alternate)) : null;
        tpl(src);
        for (const s of results(src)) if (isText(text(s))) add(text(s), "server", file, s.loc.start.line);
        return;
      }
      if (n.type === "CallExpression" && (TR.has(n.callee.name) || TR.has(n.callee.property?.name))) {
        for (const s of results(n.arguments[0])) {
          used.add(s);
          if (isText(text(s))) add(text(s), "ekran", file, s.loc.start.line);
        }
        return;
      }
      if (n.type === "JSXText" && looksUz(n.value.trim())) return hard.push([`${file}:${n.loc.start.line}`, n.value.trim()]);
      if (n.type === "TemplateLiteral" && n.expressions.length && file.startsWith("components") && /[a-z]['’‘ʻ`][a-z]|[a-z]{3,} [a-z]{2,}/i.test(n.quasis.map((q) => q.value.cooked).join("|")))
        return hard.push([`${file}:${n.loc.start.line}`, n.quasis.map((q) => q.value.cooked).join("{…}")]);
      const s = text(n);
      if (s === null || used.has(n) || !looksUz(s)) return;
      if (up?.type === "JSXAttribute") {
        if (/^(label|title|placeholder|aria-label|alt|hint|sub|empty)$/.test(up.name.name)) add(s, "ro'yxat", file, n.loc.start.line);
      } else if (up?.type === "ArrayExpression" || (up?.type === "ObjectProperty" && up.value === n)) add(s, "ro'yxat", file, n.loc.start.line);
      else if (up?.type === "ConditionalExpression" || up?.type === "LogicalExpression" || up?.type === "ReturnStatement" || up?.type === "CallExpression" || up?.type === "NewExpression") add(s, "ro'yxat", file, n.loc.start.line);
    });
  }
  return { items: [...found.values()].map((e) => ({ ...e, section: sectionOf(e.files[0]) })), hard };
}
