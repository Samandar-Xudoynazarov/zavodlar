"use client";
import { show } from "@/lib/i18n";
import { matches } from "@/lib/script";
import { tr } from "@/lib/i18n";
import ExportMenu from "./ExportMenu";
import { exportSheets, fileDate } from "@/lib/xlsx-export";
import { useUser } from "@/lib/role";
import { useEffect, useMemo, useRef, useState } from "react";
import { ROW_TYPES, concreteCards, costCard, fmt, fmtDate, fmtN, lsGet, lsSet, today } from "@/lib/calc";
import SchemesEditor from "./SchemesEditor";
import OfferDialog from "./OfferDialog";
import Icon from "./Icon";
import { useNoMoney, stripMoneySheets } from "@/lib/money";
import { newWorkbook, deliver } from "@/lib/excel";
import { buildCostWorkbook } from "@/lib/cost-excel";
import { downloadCostPdf } from "@/lib/cost-pdf";
import { costSign, costSignDate, signLines } from "@/lib/cost-sign";
import CostSignDialog from "./CostSignDialog";
import CostSignedArchive from "./CostSignedArchive";

const typeHint = (r, card) => {
  if (r.type === "m3") return `${fmt(r.value)} × ${fmtN(card.V, 3)} m³`;
  if (r.type === "kg") return `${fmt(r.value)} × ${fmtN(card.kg, 2)} kg`;
  if (r.type === "pctPrev" || r.type === "pctSS") return `${fmtN(r.value, 2)} %`;
  return "";
};

export function CostCard({ product, mats }) {
  const c = costCard(product, mats);
  return (
    <div className="tbl-wrap">
      <table className="card-tbl no-rt">
        <thead>
          <tr>
            <th>{tr("Nomi")}</th>
            <th className="hide-s">{tr("Birlik")}</th>
            <th className="n">{tr("Norma")}</th>
            <th className="n hide-s">{tr("Narx")}</th>
            <th className="n">{tr("Summa, so'm")}</th>
          </tr>
        </thead>
        <tbody>
          {c.items.map((it, i) => (
            <tr key={i}>
              <td>{it.m?.name || tr("— o'chirilgan —")}</td>
              <td className="hide-s">{it.m?.unit}</td>
              <td className="n">{fmtN(it.norm, 3)}</td>
              <td className="n hide-s">{fmt(it.price, it.price % 1 ? 1 : 0)}</td>
              <td className="n">{fmt(it.sum)}</td>
            </tr>
          ))}
          <tr className={product.concrete ? "total" : "sum"}>
            <td colSpan={4}>{product.concrete ? "Итого СС. материалов, 1 м³" : "Итого СС. материалов"}</td>
            <td className="n">{fmt(c.materials)}</td>
          </tr>
          {!product.concrete && (
          <>
          {c.prodRows.map((r, i) => (
            <tr key={`p${i}`}>
              <td>{show(r.name)}</td>
              <td colSpan={3} className="muted">
                {typeHint(r, c)}
              </td>
              <td className="n">{fmt(r.amount)}</td>
            </tr>
          ))}
          <tr className="sum">
            <td colSpan={4}>Производственная СС.</td>
            <td className="n">{fmt(c.prodSS)}</td>
          </tr>
          {c.otherRows.map((r, i) => (
            <tr key={`o${i}`}>
              <td>{show(r.name)}</td>
              <td colSpan={3} className="muted">
                {typeHint(r, c)}
              </td>
              <td className="n">{fmt(r.amount)}</td>
            </tr>
          ))}
          <tr className="sum">
            <td colSpan={4}>{tr("Другие затраты, jami")}</td>
            <td className="n">{fmt(c.other)}</td>
          </tr>
          <tr className="sum">
            <td colSpan={4}>{tr("Итого (tannarx)")}</td>
            <td className="n">{fmt(c.itogo)}</td>
          </tr>
          <tr>
            <td>Маржа</td>
            <td colSpan={3} className="muted">
              {fmtN(c.margin, 2)} %
            </td>
            <td className="n">{fmt(c.marginAmt)}</td>
          </tr>
          <tr className="sum">
            <td colSpan={4}>Цена без НДС</td>
            <td className="n">{fmt(c.noVat)}</td>
          </tr>
          <tr>
            <td>НДС</td>
            <td colSpan={3} className="muted">
              {fmtN(c.vat, 2)} %
            </td>
            <td className="n">{fmt(c.vatAmt)}</td>
          </tr>
          <tr className="total">
            <td colSpan={4}>Цена с НДС</td>
            <td className="n">{fmt(c.final)}</td>
          </tr>
          </>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Kalkulyatsiya bo'limi: hisob-kitob va imzolangan nusxalar arxivi */
export default function CostTab(props) {
  const noMoney = useNoMoney();
  const [view, setView] = useState("calc");
  if (noMoney) return <CostWork {...props} />;
  const tabs = (
    <div className="chips no-print" role="group" aria-label={tr("Kalkulyatsiya")}>
      {[["calc", "Kalkulyatsiya"], ["signed", "Imzolangan nusxalar"]].map(([k, l]) => (
        <button key={k} type="button" className="chip" aria-pressed={view === k} onClick={() => setView(k)}>{tr(l)}</button>
      ))}
    </div>
  );
  if (view === "calc") return <CostWork {...props} tabs={tabs} />;
  return (
    <section className="sheet">
      {tabs}
      <h2>{tr("Imzolangan kalkulyatsiyalar")}</h2>
      <CostSignedArchive notify={props.notify} />
    </section>
  );
}

function CostWork({ data, onEdit, notify, onSchemesSaved, tabs }) {
  const { canEdit } = useUser();
  const [schemesOpen, setSchemesOpen] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [signOpen, setSignOpen] = useState(false);
  const sign = costSign(data.settings);
  // hujjat tepasidagi sana: bo'sh — bugun. Saqlanmaydi, sahifa qayta ochilsa yana bugungi sana turadi
  const [docDate, setDocDate] = useState("");
  const signDate = docDate || today();
  const { mats } = data;
  // betonlar ro'yxat oxirida alohida guruh bo'lib turadi
  const products = useMemo(() => [...data.products, ...concreteCards(mats)], [data.products, mats]);
  const [sel, setSel] = useState(() => lsGet("pto.costSel", products[0]?.id));
  const [q, setQ] = useState("");
  // guruhlar — «Katalog»dagi kabi (mahsulotning «Guruh» maydoni bo'yicha)
  const [group, setGroupRaw] = useState(() => lsGet("pto.costGroup", "all"));
  const setGroup = (g) => {
    setGroupRaw(g);
    lsSet("pto.costGroup", g);
  };
  const groups = useMemo(() => [...new Set(products.map((p) => p.group).filter(Boolean))], [products]);
  const activeGroup = group === "all" || groups.includes(group) ? group : "all"; // guruh o'chirilgan bo'lsa — hammasi
  const rows = useMemo(
    () =>
      products.map((p) => {
        const c = costCard(p, mats);
        return { p, c, has: Boolean(p.calc?.items?.length) };
      }),
    [products, mats]
  );
  const shown = rows.filter(
    (r) => (activeGroup === "all" || r.p.group === activeGroup) && matches(`${r.p.code} ${r.p.name} ${r.p.group}`, q)
  );
  // «Hammasi»da ro'yxat guruhlarga bo'lib ko'rsatiladi (guruhsizlar — oxirida)
  const sections = useMemo(() => {
    if (activeGroup !== "all") return [[activeGroup, shown]];
    const order = [...groups, ""];
    return order.map((g) => [g, shown.filter((r) => (r.p.group || "") === g)]).filter(([, l]) => l.length);
  }, [shown, groups, activeGroup]);
  const cur = rows.find((r) => r.p.id === sel) || rows[0];

  // tanlangan mahsulotlar (belgilash katakchalari): Excel va chop etish faqat shular uchun
  const [picked, setPicked] = useState(() => new Set());
  const togglePick = (id) =>
    setPicked((s0) => {
      const s1 = new Set(s0);
      if (s1.has(id)) s1.delete(id);
      else s1.add(id);
      return s1;
    });
  const allShownPicked = shown.length > 0 && shown.every((r) => picked.has(r.p.id));
  const toggleAllShown = () =>
    setPicked((s0) => {
      const s1 = new Set(s0);
      if (allShownPicked) shown.forEach((r) => s1.delete(r.p.id));
      else shown.forEach((r) => s1.add(r.p.id));
      return s1;
    });
  // tanlangan bo'lsa — faqat ular (ro'yxat tartibida), bo'lmasa — ro'yxatda ko'ringanlarning hammasi
  const target = picked.size ? rows.filter((r) => picked.has(r.p.id)) : sections.flatMap(([, l]) => l); // guruhlar tartibida
  // kartalar: tanlanganlar, bo'lmasa — ochiq turgan karta
  const cardTarget = picked.size ? target.filter((r) => r.has) : cur?.has ? [cur] : [];

  // Excel kalkulyatsiya (namunaviy shakl) va PDF — pulni ko'rmaydigan rollarga berilmaydi
  const noMoney = useNoMoney();
  const [busy, setBusy] = useState("");
  const pricesSpec = () => (
{
              filename: `Narxlar_${fileDate()}.xlsx`,
              sheets: [
                {
                  name: tr("Narxlar ro'yxati"),
                  title: tr("Mahsulotlar narxlari (kalkulyatsiya bo'yicha)"),
                  subtitle: picked.size ? tr("{n} ta tanlangan mahsulot", { n: target.length }) : activeGroup !== "all" ? `${tr("Guruh")}: ${activeGroup}` : undefined,
                  columns: [
                    { header: tr("Marka"), key: "code", width: 18 },
                    { header: tr("Nomi"), key: "name", width: 30 },
                    { header: tr("Guruh"), key: "group", width: 18 },
                    { header: tr("Beton, m³"), key: "v", type: "num", width: 11 },
                    { header: tr("Materiallar"), key: "mat", type: "money", width: 15 },
                    { header: tr("Tannarx"), key: "ss", type: "money", width: 15 },
                    { header: tr("Narx QQSsiz"), key: "novat", type: "money", width: 15 },
                    { header: tr("Narx QQS bilan"), key: "final", type: "money", width: 16 },
                  ],
                  rows: target.map(({ p, c, has }) => ({
                    code: p.code, name: p.name, group: p.group,
                    v: has && !p.concrete ? Math.round(c.V * 1000) / 1000 : null,
                    mat: has ? Math.round(c.materials) : null, ss: has ? Math.round(c.itogo) : null,
                    novat: has && !p.concrete ? Math.round(c.noVat) : null, final: has && !p.concrete ? Math.round(c.final) : null,
                    _cell: has ? { final: "bold" } : { name: "warn" },
                  })),
                  notes: [tr("Narx bo'sh bo'lsa — kalkulyatsiya kiritilmagan.")],
                },
              ],
            });
  async function runPrices(share) {
    setBusy("prices");
    try {
      const built = pricesSpec();
      const r = await exportSheets({ ...(noMoney ? stripMoneySheets(built) : built), company: data.settings?.company, share });
      if (r === "downloaded-fallback") notify?.("Bu qurilmada ulashish yo'q — fayl yuklab olindi");
    } catch (e) {
      notify?.(e.message || "Excel faylni tayyorlab bo'lmadi");
    } finally {
      setBusy("");
    }
  }
  async function runExport(kind, list, share = false) {
    if (noMoney || !list.length) return;
    setBusy(kind);
    try {
      let r;
      if (kind === "pdf") {
        r = await downloadCostPdf(list, { mats, settings: data.settings, date: signDate }, { share });
      } else {
        const wb = await newWorkbook();
        buildCostWorkbook(wb, list, { mats, company: data.settings?.company });
        const name = list.length === 1 ? `Kalkulyatsiya_${String(list[0].p.code || "").replace(/[\\/:*?"<>|\s]+/g, "_")}_${fileDate()}.xlsx` : `Kalkulyatsiya_${fileDate()}.xlsx`;
        r = await deliver(wb, name, { share });
      }
      if (r === "downloaded-fallback") notify?.("Bu qurilmada ulashish yo'q — fayl yuklab olindi");
    } catch (e) {
      notify?.(e.message || (kind === "pdf" ? "PDF faylni tayyorlab bo'lmadi" : "Excel faylni tayyorlab bo'lmadi"));
    } finally {
      setBusy("");
    }
  }

  // chop etish: "list" — narxlar jadvali, "cards" — kalkulyatsiya kartalari
  const [printMode, setPrintMode] = useState(null);
  useEffect(() => {
    if (!printMode) return;
    const done = () => setPrintMode(null);
    window.addEventListener("afterprint", done);
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
  }, [printMode]);
  const [sheet, setSheet] = useState(false);
  const sheetRef = useRef(null);
  const choose = (id) => {
    setSel(id);
    lsSet("pto.costSel", id);
    // telefonda karta pastdan chiqadigan oynada ochiladi
    if (window.matchMedia("(max-width: 980px)").matches) setSheet(true);
  };
  useEffect(() => {
    const d = sheetRef.current;
    if (sheet && d && !d.open) d.showModal();
    if (!sheet && d?.open) d.close();
  }, [sheet]);
  const side = cur && (
          <div>
            <div className="bar">
              <div>
                <h3 style={{ margin: 0 }}>
                  {show(cur.p.name)} {cur.p.code}
                </h3>
                <p className="hint">
                  {show(cur.p.group)}
                  {cur.p.concrete ? ` · ${tr("retsept Materiallar bo'limida tahrirlanadi")}` : ""}
                </p>
              </div>
              {canEdit && !cur.p.concrete && (
                <button className="btn no-print" onClick={() => { setSheet(false); onEdit(cur.p); }}>{tr("Tahrirlash")}</button>
              )}
            </div>
            {!cur.has ? (
              <div className="empty tbl-wrap">{tr("Kalkulyatsiya kiritilmagan. «Tahrirlash» orqali materiallarni qo'shing.")}</div>
            ) : (
              <>
                <CostCard product={cur.p} mats={mats} />
                {cur.p.excelPrice ? (
                  <p className={`hint ${Math.abs(cur.c.final - cur.p.excelPrice) > 1 ? "warn-text" : ""}`} style={{ marginTop: 8 }}>{Math.abs(cur.c.final - cur.p.excelPrice) > 1
                    ? tr("Excel faylidagi narx: {p} so'm — farq {d} so'm", { p: fmt(cur.p.excelPrice), d: `${cur.c.final > cur.p.excelPrice ? "+" : ""}${fmt(cur.c.final - cur.p.excelPrice)}` })
                    : tr("Excel faylidagi narx: {p} so'm — mos.", { p: fmt(cur.p.excelPrice) })}
                  </p>
                ) : null}
                {cur.p.notes?.length ? <p className="hint">{cur.p.notes.join(". ")}</p> : null}
              </>
            )}
          </div>
  );

  return (
    <section className={`sheet${printMode ? ` cost-printing cost-print-${printMode}` : ""}`}>
      {printMode && (
        <div className="print-only cost-print">
          {printMode === "list" && (
            <div className="print-head">
              {data.settings?.company && <div className="strong">{data.settings.company}</div>}
              <div className="strong">{tr("Mahsulotlar narxlari (kalkulyatsiya bo'yicha)")}</div>
              <div className="hint">{fmtDate(today())}</div>
            </div>
          )}
          {printMode === "list" ? (
            <table>
              <thead>
                <tr>
                  <th>№</th>
                  <th>{tr("Marka")}</th>
                  <th>{tr("Nomi")}</th>
                  <th className="n">{tr("Beton, m³")}</th>
                  <th className="n">{tr("Tannarx")}</th>
                  <th className="n">{tr("Narx QQSsiz")}</th>
                  <th className="n">{tr("Narx QQS bilan")}</th>
                </tr>
              </thead>
              <tbody>
                {target.map(({ p, c, has }, i) => (
                  <tr key={p.id}>
                    <td>{i + 1}</td>
                    <td>{p.code}</td>
                    <td>{show(p.name)}</td>
                    <td className="n">{has && !p.concrete ? fmtN(c.V, 3) : ""}</td>
                    <td className="n">{has ? fmt(c.itogo) : "—"}</td>
                    <td className="n">{has && !p.concrete ? fmt(c.noVat) : "—"}</td>
                    <td className="n strong">{has && !p.concrete ? fmt(c.final) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            cardTarget.map(({ p, c }) => (
              <div key={p.id} className={`print-card${c.items.length + c.prodRows.length + c.otherRows.length > 14 ? " dense" : ""}`}>
                <div className="cost-company">{sign.company}</div>
                <div className="cost-date">{costSignDate(signDate)}</div>
                <div className="cost-title">КАЛЬКУЛЯЦИЯ</div>
                <h3>
                  {show(p.name)} {p.code}
                </h3>
                <CostCard product={p} mats={mats} />
                <div className="cost-signs">
                  <b>Тасдиқлайди:</b>
                  {signLines(sign).map(([title, name], i) => (
                    <div key={i}><span>{title}</span><span>{name}</span><i /></div>
                  ))}
                  <div className="stamp">М.Ў.</div>
                </div>
              </div>
            ))
          )}
        </div>
      )}
      <SchemesEditor open={schemesOpen} onClose={() => setSchemesOpen(false)} data={data} notify={notify} onSaved={onSchemesSaved} />
      <CostSignDialog open={signOpen} onClose={() => setSignOpen(false)} settings={data.settings} notify={notify} onSaved={onSchemesSaved} />
      {tabs}
      <OfferDialog open={offerOpen} onClose={() => setOfferOpen(false)} data={data} notify={notify} />
      <div className="bar">
        <div className="l">
          <h2>{tr("Kalkulyatsiya")}</h2>
          <input id="cost-q" type="search" placeholder={tr("Qidirish: Ф5, лоток…")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Qidirish")} />
        </div>
        <div className="r">
          {canEdit && (
            <button className="btn" onClick={() => setSchemesOpen(true)}>
              {tr("Xarajat andozalari")}
            </button>
          )}
          {canEdit && !noMoney && (
            <button className="btn" onClick={() => setSignOpen(true)}>
              {tr("Imzolar")}
            </button>
          )}
          <button className="btn primary" onClick={() => setOfferOpen(true)}>{tr("Tijorat taklifi (Word)")}</button>
          <ExportMenu label={busy ? "Tayyorlanmoqda…" : "Yuklab olish"} disabled={Boolean(busy)}>
            {!noMoney && (
              <button type="button" className="btn" onClick={() => runExport("xlsx", cardTarget)} disabled={!cardTarget.length}>
                <Icon name="download" /> {tr("Excel kalkulyatsiya")}
              </button>
            )}
            {!noMoney && (
              <button type="button" className="btn" onClick={() => runExport("pdf", cardTarget)} disabled={!cardTarget.length}>
                <Icon name="download" /> {tr("Kalkulyatsiya PDF")}
              </button>
            )}
            <button type="button" className="btn" onClick={() => runPrices(false)} disabled={!target.length}>
              <Icon name="download" /> {tr(picked.size ? "Tanlanganlar narxi (Excel)" : "Narxlar ro'yxati (Excel)")}
            </button>
            <button type="button" className="btn" onClick={() => setPrintMode("cards")} disabled={!cardTarget.length}>
              <Icon name="print" /> {tr("Kartalarni chop etish")}
            </button>
            <button type="button" className="btn" onClick={() => setPrintMode("list")} disabled={!target.length}>
              <Icon name="print" /> {tr("Narxlarni chop etish")}
            </button>
            <button type="button" className="btn" onClick={() => (noMoney ? runPrices(true) : runExport("xlsx", cardTarget, true))} disabled={noMoney ? !target.length : !cardTarget.length}>
              <Icon name="share" /> {tr("Ulashish")}
            </button>
          </ExportMenu>
        </div>
      </div>
      {groups.length > 0 && (
        <div className="chips no-print">
          {[["all", tr("Hammasi")], ...groups.map((g) => [g, g])].map(([k, l]) => (
            <button key={k} type="button" className="chip" aria-pressed={activeGroup === k} onClick={() => setGroup(k)}>
              {l} · {k === "all" ? products.length : products.filter((p) => p.group === k).length}
            </button>
          ))}
        </div>
      )}
      <div className="bar pick-bar no-print">
        <span className="hint">
          {picked.size
            ? tr("{n} ta mahsulot tanlandi — Excel va chop etish faqat shular uchun", { n: picked.size })
            : tr("Katakchalar bilan mahsulotlarni belgilang — Excel va chop etish faqat tanlanganlar uchun bo'ladi. Belgilanmasa: narxlar — ro'yxatdagi hammasi, kartalar — ochiq karta.")}
        </span>
        {picked.size > 0 && (
          <button className="btn sm" onClick={() => setPicked(new Set())}>
            {tr("Tanlovni tozalash")}
          </button>
        )}
        {!noMoney && (
          <label className="cost-doc-date">
            {tr("Hujjat sanasi")}
            <input type="date" value={signDate} onChange={(e) => setDocDate(e.target.value)} />
          </label>
        )}
      </div>
      <div className="split">
        <div className="tbl-wrap list-pane no-print">
          <table>
            <thead>
              <tr>
                <th className="pick">
                  <input type="checkbox" checked={allShownPicked} onChange={toggleAllShown} aria-label={tr("Hammasini tanlash")} title={tr("Hammasini tanlash")} />
                </th>
                <th>{tr("Mahsulot")}</th>
                <th className="n">{tr("Beton, m³")}</th>
                <th className="n">{tr("Tannarx")}</th>
                <th className="n">{tr("Narx QQS bilan")}</th>
              </tr>
            </thead>
            {sections.map(([g, list]) => (
              <tbody key={g || "-"}>
                {activeGroup === "all" && sections.length > 1 && (
                  <tr className="grp-row">
                    <td colSpan={5}>
                      {g || tr("Guruhsiz")} <span className="muted">· {list.length}</span>
                    </td>
                  </tr>
                )}
                {list.map(({ p, c, has }) => (
                  <tr key={p.id} className={`clickable ${cur?.p.id === p.id ? "selected" : ""}`} onClick={() => choose(p.id)}>
                    <td className="pick" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={picked.has(p.id)} onChange={() => togglePick(p.id)} aria-label={tr("Tanlash: {c}", { c: p.code })} />
                    </td>
                    <td>
                      <span className="code">{p.code}</span>
                      <span className="sub">{show(p.name)}</span>
                    </td>
                    <td className="n">{has && !p.concrete ? fmtN(c.V, 3) : ""}</td>
                    <td className="n">{has ? fmt(c.itogo) : "—"}</td>
                    <td className="n strong">{has && !p.concrete ? fmt(c.final) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          {!shown.length && <div className="empty">{tr("Hech narsa topilmadi")}</div>}
        </div>
        {cur && <div className="cost-side">{side}</div>}
      </div>
      <dialog ref={sheetRef} className="bsheet cost-sheet" onClose={() => setSheet(false)}>
        {sheet && cur && (
          <div className="bsheet-body">
            <div className="bsheet-grip" aria-hidden="true" />
            <div className="bsheet-head">
              <span />
              <button type="button" className="icon-btn" onClick={() => setSheet(false)} aria-label={tr("Yopish")}>
                ✕
              </button>
            </div>
            {side}
          </div>
        )}
      </dialog>
      <p className="hint">{tr("Qator turlari:")} {ROW_TYPES.map(([, l]) => tr(l)).join(" · ")}.</p>
    </section>
  );
}
