"use client";
// Moliya · Narx tarixi: material narxlari oyma-oy (kim, qachon, eski → yangi) va
// kalkulyatsiyaning eski oy narxlaridagi varianti. Yopilgan oy — muhrdan, ochiq oy — narx tarixidan.
import { tr } from "@/lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { costCard, fmt, fmtN, productLabel, today } from "@/lib/calc";
import { monthCost, pctChange } from "@/lib/price-month";
import { Tag, monthLabel, shiftMonth, useLoad } from "./FinanceUi";
import "./price-history.css";

const dmy = (d) => { if (!d) return "—"; const x = new Date(d); return isNaN(x) ? "—" : x.toLocaleDateString("ru-RU"); };
const who = (u) => u?.name || u?.username || "";

function Change({ a, b }) {
  const p = pctChange(a, b);
  if (p === null) return <span className="ph-mut">—</span>;
  if (Math.abs(p) < 0.05) return <Tag tone="mut">{tr("o‘zgarmadi")}</Tag>;
  return <span className={"ph-pct " + (p > 0 ? "up" : "down")}>{p > 0 ? "▲ +" : "▼ "}{fmtN(p, 1)}%</span>;
}

function Seal({ base }) {
  if (!base) return null;
  const snap = base.source === "snapshot";
  return <div className={"ph-seal" + (snap ? " on" : "")}>
    <span className="ph-seal-ico" aria-hidden="true">{snap ? "✓" : "…"}</span>
    <div><b>{monthLabel(base.month)} {tr("narxlari")} {snap ? tr("muhrlangan") : base.current ? tr("— joriy oy, hali ochiq") : tr("— oy hali yopilmagan")}</b>
      <small>{snap ? tr("Oy yopilganda saqlangan ({date}). Keyingi oy narxlari bu oyga tushmaydi.", { date: dmy(base.updatedAt || base.snapshotAt) }) : tr("Narxlar narx tarixidan olinadi. Oy yopilganda shu narxlar va kalkulyatsiyalar muhrlanadi.")}</small></div>
  </div>;
}

function MaterialsView({ base, current }) {
  const [sel, setSel] = useState("");
  const [q, setQ] = useState("");
  const list = useMemo(() => (base?.materials || []).filter((m) => !m.archived && m.group !== "beton" && (+m.price || +m.prevPrice || m.changes)), [base]);
  const shown = list.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()));
  const pick = sel && list.find((m) => m.id === sel) ? sel : shown[0]?.id || "";
  const mat = list.find((m) => m.id === pick);
  const hist = useLoad(pick ? `/finance/prices/material/${pick}/history` : null);
  const changed = list.filter((m) => m.changes).length;
  return <div className="ph-split">
    <section className="fl-card ph-card">
      <h3>{mat ? mat.name : tr("Material")}</h3>
      <p className="ph-sub">{mat ? tr("Narx o‘zgarishlari, yangisi tepada") + " · " + mat.unit : tr("Ro‘yxatdan material tanlang")}</p>
      {hist.error && <p className="err">{tr(hist.error)}</p>}
      {mat && !hist.data && !hist.error && <p role="status">{tr("Yuklanmoqda…")}</p>}
      {hist.data && !hist.data.length && <p className="ph-mut">{tr("Bu material narxi hali o‘zgartirilmagan. Hozirgi narx")}: {fmt(current.mats.get(pick)?.price || 0)} {tr("so‘m")}</p>}
      {hist.data && hist.data.length > 0 && <ul className="ph-tl">{hist.data.map((h) => <li key={h.id}>
        <span className="ph-d">{dmy(h.changedAt)}</span>
        <span><b className="ph-money">{h.oldPrice !== null ? fmt(h.oldPrice) + " → " : ""}{fmt(h.newPrice)} {tr("so‘m/")}{mat.unit}</b>
          <small>{h.month === "0000-00" ? tr("Boshlang‘ich narx") : monthLabel(h.month) + tr(" uchun")}{who(h.changedBy) ? " · " + who(h.changedBy) : ""}{h.source === "audit" ? tr(" · eski jurnaldan tiklangan") : ""}</small></span>
        <span>{h.oldPrice !== null ? <Change a={h.oldPrice} b={h.newPrice} /> : <Tag tone="acc">{tr("boshlang‘ich")}</Tag>}</span>
      </li>)}</ul>}
    </section>
    <section className="fl-card ph-card">
      <div className="ph-head"><div><h3>{monthLabel(base.month)} · {tr("barcha materiallar")}</h3><p className="ph-sub">{changed ? tr("Shu oyda {n} ta material narxi o‘zgargan", { n: changed }) : tr("Shu oyda narx o‘zgarmagan")} · {tr("narxlar QQSsiz")}</p></div>
        <input className="ph-search" type="search" placeholder={tr("Material qidirish")} aria-label={tr("Material qidirish")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="tbl-wrap ph-scroll"><table className="finance-table ph-table">
        <thead><tr><th>{tr("Material")}</th><th>{tr("Birlik")}</th><th className="n">{monthLabel(shiftMonth(base.month, -1))}</th><th className="n">{monthLabel(base.month)}</th><th className="n">{tr("O‘zgarish")}</th><th>{tr("Tahrir")}</th></tr></thead>
        <tbody>{shown.map((m) => <tr key={m.id} className={"ph-row" + (m.id === pick ? " sel" : "")} tabIndex={0} onClick={() => setSel(m.id)} onKeyDown={(e) => e.key === "Enter" && setSel(m.id)}>
          <td><b>{m.name}</b></td><td>{m.unit}</td>
          <td className="n">{m.prevPrice === null ? "—" : fmt(m.prevPrice)}</td><td className="n"><b>{fmt(m.price)}</b></td>
          <td className="n"><Change a={m.prevPrice} b={m.price} /></td>
          <td><small>{m.changedAt ? `${dmy(m.changedAt)} · ${who(m.changedBy)}` : "—"}</small></td>
        </tr>)}
          {!shown.length && <tr><td colSpan={6} className="ph-mut">{tr("Material topilmadi")}</td></tr>}</tbody>
      </table></div>
    </section>
  </div>;
}

function CalcView({ month, base, current }) {
  const [prodId, setProdId] = useState("");
  const [cmp, setCmp] = useState(() => shiftMonth(month, -1));
  const other = useLoad(`/finance/prices/${cmp}`);
  const products = current.products.filter((p) => (p.calc?.items || []).length);
  const pid = prodId || products[0]?.id || "";
  const changes = useLoad(pid ? `/finance/prices/product/${pid}/changes` : null);
  const B = useMemo(() => monthCost(base, current), [base, current]);
  const A = useMemo(() => (other.data ? monthCost(other.data, current) : null), [other.data, current]);
  const cb = pid && B.prods.get(pid) ? costCard(B.prods.get(pid), B.mats) : null;
  const ca = pid && A?.prods.get(pid) ? costCard(A.prods.get(pid), A.mats) : null;
  const cn = pid && current.prods.get(pid) ? costCard(current.prods.get(pid), current.mats) : null;
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(today().slice(0, 7), -i));
  const rowsA = new Map((ca?.items || []).map((it) => [it.materialId, it]));
  const r0 = (x) => Math.round(+x || 0);
  return <>
    <div className="ph-controls">
      <label>{tr("Mahsulot")}<select value={pid} onChange={(e) => setProdId(e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}</select></label>
      <label>{tr("Solishtirish oyi")}<select value={cmp} onChange={(e) => setCmp(e.target.value)}>{months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>
    </div>
    {!products.length && <p className="ph-mut">{tr("Kalkulyatsiyasi bor mahsulot yo‘q.")}</p>}
    {cb && <>
      <div className="fl-kpis ph-kpis">
        <div className="fl-kpi"><span>{tr("Material, 1 dona")} · {monthLabel(month)}</span><strong>{fmt(cb.materials)} {tr("so‘m")}</strong><small>{ca ? <><Change a={ca.materials} b={cb.materials} /> {monthLabel(cmp)} {tr("ga nisbatan")}</> : "…"}</small></div>
        <div className="fl-kpi"><span>{tr("Narx QQSsiz")} · {monthLabel(month)}</span><strong>{fmt(cb.noVat)} {tr("so‘m")}</strong><small>{ca ? <><Change a={ca.noVat} b={cb.noVat} /> {monthLabel(cmp)} {tr("ga nisbatan")}</> : "…"}</small></div>
        <div className="fl-kpi"><span>{tr("Hozirgi narxlarda")}</span><strong>{cn ? `${fmt(cn.materials)} / ${fmt(cn.noVat)}` : "—"}</strong><small>{tr("material / QQSsiz")}</small></div>
      </div>
      <section className="fl-card ph-card">
        <h3>{productLabel(B.prods.get(pid))} · {tr("materiallar bo‘yicha")}</h3>
        <p className="ph-sub">{base.source === "snapshot" ? monthLabel(month) + " — " + tr("muhrdagi kalkulyatsiya va narxlar") : monthLabel(month) + " — " + tr("narx tarixidagi narxlar, hozirgi kalkulyatsiya")}{A ? ` · ${monthLabel(cmp)} — ${A.source === "snapshot" ? tr("muhrdan") : tr("narx tarixidan")}` : ""}. {tr("Beton narxi retseptdan.")}</p>
        <div className="tbl-wrap ph-scroll"><table className="finance-table ph-table">
          <thead><tr><th>{tr("Material")}</th><th className="n">{tr("Norma")}</th><th className="n">{tr("Narx")} · {monthLabel(cmp)}</th><th className="n">{tr("Summa")}</th><th className="n">{tr("Narx")} · {monthLabel(month)}</th><th className="n">{tr("Summa")}</th><th className="n">{tr("Farq")}</th></tr></thead>
          <tbody>{cb.items.map((it, i) => { const a = rowsA.get(it.materialId); return <tr key={it.materialId + i}>
            <td>{it.m?.name || tr("— o‘chirilgan —")}</td><td className="n">{fmtN(it.norm, 4)} {it.m?.unit || ""}</td>
            <td className="n">{a ? fmt(a.price, it.m?.group === "beton" ? 1 : 0) : "—"}</td><td className="n">{a ? fmt(a.sum) : "—"}</td>
            <td className="n">{fmt(it.price, it.m?.group === "beton" ? 1 : 0)}</td><td className="n"><b>{fmt(it.sum)}</b></td><td className="n">{a ? <Change a={a.sum} b={it.sum} /> : ""}</td></tr>; })}</tbody>
          <tfoot>
            <tr><td>{tr("Jami material")}</td><td /><td /><td className="n">{ca ? fmt(ca.materials) : "—"}</td><td /><td className="n">{fmt(cb.materials)}</td><td className="n">{ca && <Change a={ca.materials} b={cb.materials} />}</td></tr>
            <tr><td>{tr("Ishlab chiqarish tannarxi")}</td><td /><td /><td className="n">{ca ? fmt(ca.prodSS) : "—"}</td><td /><td className="n">{fmt(cb.prodSS)}</td><td className="n">{ca && <Change a={ca.prodSS} b={cb.prodSS} />}</td></tr>
            <tr><td>{tr("Narx QQSsiz (marja")} {fmtN(cb.margin, 2)}%)</td><td /><td /><td className="n">{ca ? fmt(ca.noVat) : "—"}</td><td /><td className="n">{fmt(cb.noVat)}</td><td className="n">{ca && <Change a={ca.noVat} b={cb.noVat} />}</td></tr>
            <tr><td>{tr("Material hisobotidagi «Ish haqi va boshq.» (1 dona)")}</td><td /><td /><td className="n">{ca ? fmt(r0(ca.noVat) - r0(ca.materials)) : "—"}</td><td /><td className="n">{fmt(r0(cb.noVat) - r0(cb.materials))}</td><td /></tr>
          </tfoot>
        </table></div>
        {changes.data?.length > 0 && <div className="ph-changes"><b>{tr("Kalkulyatsiya o‘zgarishlari (norma, materiallar, xarajat qatorlari)")}:</b>
          <ul>{changes.data.slice(0, 6).map((c, i) => <li key={i}>{dmy(c.at)} · {who(c.user)} · {c.action === "create" ? tr("yaratilgan") : c.paths.join(", ")}</li>)}</ul></div>}
      </section>
    </>}
  </>;
}

export default function PriceHistory({ data }) {
  const current = today().slice(0, 7);
  const [month, setMonth] = useState(current);
  const [view, setView] = useState("materials");
  const periods = useLoad("/finance/periods");
  const base = useLoad(`/finance/prices/${month}`);
  const locked = new Set((periods.data?.locks || []).filter((l) => !l.reopenedAt).map((l) => l.month));
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(current, i - 5));
  useEffect(() => { if (!months.includes(month)) setMonth(current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const b = base.data && base.data.month === month ? base.data : null;
  return <section className="sheet finance-module fl ph">
    <div className="fl-top"><div><h2>{tr("Narx tarixi")}</h2><p>{tr("Material narxlari oyma-oy (QQSsiz) va kalkulyatsiyaning o‘sha oy narxlaridagi varianti.")}</p></div>
      <div className="fl-acts ph-tabs" role="tablist">
        <button role="tab" aria-selected={view === "materials"} className={"btn" + (view === "materials" ? " primary" : "")} onClick={() => setView("materials")}>{tr("Material narxlari")}</button>
        <button role="tab" aria-selected={view === "calc"} className={"btn" + (view === "calc" ? " primary" : "")} onClick={() => setView("calc")}>{tr("Kalkulyatsiya")}</button>
      </div></div>
    <div className="fl-months" role="group" aria-label={tr("Oy")}>{months.map((x) => <button key={x} className={"fl-month" + (x === month ? " open" : "")} aria-pressed={x === month} onClick={() => setMonth(x)}>
      <b>{monthLabel(x)}</b><Tag tone={locked.has(x) ? "mut" : "acc"}>{locked.has(x) ? tr("Muhrlangan") : tr("Ochiq")}</Tag></button>)}</div>
    {(base.error || periods.error) && <p className="err" role="alert">{tr(base.error) || tr(periods.error)} <button className="btn sm" onClick={() => { base.reload(); periods.reload(); }}>{tr("Qayta urinish")}</button></p>}
    {!b ? !base.error && <p role="status">{tr("Yuklanmoqda…")}</p> : <>
      <Seal base={b} />
      {view === "materials" ? <MaterialsView base={b} current={data} /> : <CalcView key={month} month={month} base={b} current={data} />}
    </>}
  </section>;
}
