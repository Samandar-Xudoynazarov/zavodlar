"use client";
import { show } from "@/lib/i18n";
import { matches } from "@/lib/script";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { tr, useT } from "@/lib/i18n";
import { useUser } from "@/lib/role";
import { fmt, fmtDate, fmtN, lsGet, lsSet, productLabel, today } from "@/lib/calc";
import ExportButtons from "./ExportButtons";
import Icon from "./Icon";
import { buildPlanPdf, deliverPdf, planPdfDefinition } from "@/lib/plan-pdf";
import { fileDate } from "@/lib/xlsx-export";
import MonthPlan from "./MonthPlan";
import "./plan-program.css";
import { confirmLeave } from "@/lib/dirty";

const WEEK = ["Ya", "Du", "Se", "Ch", "Pa", "Ju", "Sh"]; // getUTCDay() tartibida
const wd = (s) => WEEK[new Date(s + "T00:00:00Z").getUTCDay()];
const dmy = (s) => (s ? `${fmtDate(s).slice(0, 5)} ${tr(wd(s))}` : "—");

const STATUS = {
  ok: ["Ulguradi", "st-tayyor"],
  risk: ["Xavfli", "st-jarayonda"],
  late: ["Kechikadi", "st-bad"],
  stock: ["Omborda bor", "st-tayyor"],
  nocap: ["Quvvat noma'lum", "st-bad"],
  far: ["2 yildan uzoq", "st-bad"],
};
const statusText = (o) => (o.status === "late" ? tr("Kechikadi · {n} kun", { n: o.lateDays }) : tr(STATUS[o.status]?.[0] || o.status));
const basisText = (b, lid) =>
  b === "qopqoq" && lid ? tr("{h} qolibida, {n} tadan", { h: lid.hostCode, n: lid.batch }) : b === "qolip" ? tr("qoliplardan") : b === "tarix" ? tr("o'rtachadan") : tr("noma'lum");

/**
 * Buyurtmalar rejasi — ikki ko'rinish:
 *  «Dastur rejasi» — avtomatik prognoz (qancha kunda tugatamiz, yangi buyurtmani olsak ulguramizmi);
 *  «Tasdiqlangan reja» — rahbar tuzgan oylik reja (Excel'dan yuklanadi yoki qo'lda tuziladi), fakt bilan solishtiriladi.
 */
export default function PlanTab(props) {
  const t = useT();
  const [view, setView] = useState(() => lsGet("pto.planView", "dastur"));
  const choose = (v) => {
    if (v === view || !confirmLeave()) return;
    setView(v);
    lsSet("pto.planView", v);
  };
  const VIEWS = [
    ["dastur", "auto", "Dastur rejasi", "Buyurtmalar bo'yicha avtomatik prognoz"],
    ["rahbar", "boss", "Tasdiqlangan reja", "Oylik reja: Excel'dan yoki qo'lda"],
  ];
  return (
    <>
      <div className="plan-switch" role="tablist" aria-label={t("Reja turi")}>
        {VIEWS.map(([k, ic, title, sub]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => choose(k)}>
            <span className="ps-ic">
              <Icon name={ic} size={20} />
            </span>
            <span className="ps-t">
              <strong>{t(title)}</strong>
              <small>{t(sub)}</small>
            </span>
          </button>
        ))}
      </div>
      {view === "rahbar" ? (
        <section className="sheet plan">
          <MonthPlan data={props.data} notify={props.notify} />
        </section>
      ) : (
        <ProgramPlan {...props} />
      )}
    </>
  );
}

/** Dastur rejasi: qancha kunda tugatamiz, yangi buyurtmani olsak ulguramizmi */
function ProgramPlan({ data, notify, reloadOrders, reloadSettings }) {
  const t = useT();
  const { canEdit } = useUser();
  const { products, prods } = data;
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState("");
  const [allDays, setAllDays] = useState(false);
  // «Hamma buyurtmalar» yoki «Tanlangan buyurtmalar»; alone — faqat tanlanganlarni rejalashtirish (boshqalari quvvatni band qilmaydi)
  const [mode, setMode] = useState(() => lsGet("pto.planMode", "all"));
  const [sel, setSel] = useState(() => new Set(lsGet("pto.planSel", [])));
  const [alone, setAlone] = useState(() => lsGet("pto.planAlone", false));
  const [pickQ, setPickQ] = useState("");

  // rejaga kiradigan (faol, jo'natilmagan qismi bor) buyurtmalar
  const active = useMemo(
    () => data.orders.filter((o) => o.status !== "tayyor" && o.status !== "topshirildi" && o.status !== "bekor" && (o.left ?? 1) > 0).sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999") || a.no - b.no),
    [data.orders]
  );
  const selIds = useMemo(() => active.filter((o) => sel.has(o.id)).map((o) => o.id), [active, sel]);
  const filtered = mode === "sel";
  const selKey = selIds.join(",");
  const remember = (k, v) => lsSet(k, v);
  const chooseMode = (m) => {
    setMode(m);
    remember("pto.planMode", m);
  };
  const toggleSel = (id) =>
    setSel((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      remember("pto.planSel", [...n]);
      return n;
    });

  const load = useCallback(async () => {
    try {
      setPlan(await api(filtered && alone && selKey ? `/plan?orders=${selKey}` : "/plan"));
      setErr("");
    } catch (e) {
      setErr(t(e.message));
    }
  }, [t, filtered, alone, selKey]);
  useEffect(() => {
    load();
  }, [load, data.orders, data.products, data.settings]);

  // ekranda ko'rinadigan reja: tanlangan buyurtmalar bo'yicha
  const view = useMemo(() => {
    if (!plan || !filtered) return plan;
    const ids = new Set(selIds);
    return {
      ...plan,
      orders: plan.orders.filter((o) => ids.has(o.orderId)),
      days: plan.days.map((d) => ({ ...d, items: d.items.filter((it) => ids.has(it.orderId)) })),
    };
  }, [plan, filtered, selIds]);
  // tanlanganlar boshqalar bilan birga rejalashtirilgan bo'lsa — kunlik beton jami hamma buyurtmalar bo'yicha
  const concreteIsTotal = filtered && !alone;

  // PDF: kunlik reja (A4, chop etish uchun)
  const [pdfDays, setPdfDays] = useState(() => lsGet("pto.planPdfDays", 12));
  const [pdfBusy, setPdfBusy] = useState(false);
  async function makePdf(share) {
    if (!view) return;
    setPdfBusy(true);
    try {
      const chosen = active.filter((o) => selIds.includes(o.id));
      const scope = filtered
        ? `${t("Tanlangan buyurtmalar")}: ${chosen.map((o) => `№${o.no}`).join(", ") || "—"}${alone ? ` (${t("faqat shular rejalashtirilgan")})` : ""}`
        : t("Hamma buyurtmalar");
      const def = planPdfDefinition(view, { company: data.settings?.company, scope, filtered, prods, mats: data.mats, limit, concreteIsTotal }, { days: +pdfDays || 12 });
      const blob = await buildPlanPdf(def);
      const r = await deliverPdf(blob, `Kunlik_reja_${today().split("-").reverse().join(".")}.pdf`, { share });
      if (r === "downloaded-fallback") notify("Bu qurilmada ulashish yo'q — fayl yuklab olindi");
    } catch (e) {
      notify(e.message || "PDF tayyorlab bo'lmadi");
    } finally {
      setPdfBusy(false);
    }
  }

  // buyurtma bo'yicha: bir nechta mahsulotli buyurtmaning holati — eng yomon qatori
  const counts = useMemo(() => {
    const rank = (s) => (s === "ok" || s === "stock" ? 0 : s === "risk" ? 1 : 2);
    const worst = new Map();
    for (const o of view?.orders || []) {
      const k = o.orderId || o.id;
      worst.set(k, Math.max(worst.get(k) ?? 0, rank(o.status)));
    }
    const c = { all: worst.size, ok: 0, risk: 0, bad: 0 };
    for (const r of worst.values()) c[["ok", "risk", "bad"][r]]++;
    return c;
  }, [view]);

  const code = (id) => prods.get(id)?.code || t("— o'chirilgan —");
  const groups = useMemo(() => groupOrders(view?.orders), [view]);
  const [stFilter, setStFilter] = useState("all");
  const [openDays, setOpenDays] = useState(() => new Set());
  const noCap = products.filter((p) => !plan?.capacity?.[p.id]?.perDay);
  const limit = plan?.settings?.concretePerDay || 0;

  return (
    <section className="sheet plan">
      <div className="plan-scope">
        <div className="seg" role="tablist" aria-label={t("Qaysi buyurtmalar")}>
          <button type="button" role="tab" aria-selected={!filtered} onClick={() => chooseMode("all")}>
            {t("Hamma buyurtmalar")} · {active.length}
          </button>
          <button type="button" role="tab" aria-selected={filtered} onClick={() => chooseMode("sel")}>
            {t("Kerakli buyurtmalar")}{selIds.length ? ` · ${selIds.length}` : ""}
          </button>
        </div>
        {filtered && (
          <div className="plan-pick">
            <div className="plan-pick-bar">
              <input type="search" placeholder={t("Qidirish: buyurtmachi, shartnoma, №")} value={pickQ} onChange={(e) => setPickQ(e.target.value)} aria-label={t("Qidirish")} />
              {selIds.length > 0 && (
                <button type="button" className="btn sm" onClick={() => { setSel(new Set()); remember("pto.planSel", []); }}>
                  {t("Tozalash")}
                </button>
              )}
              <label className="check">
                <input type="checkbox" checked={alone} onChange={(e) => { setAlone(e.target.checked); remember("pto.planAlone", e.target.checked); }} />
                {t("Faqat shularni rejalashtirish (boshqa buyurtmalarni hisobga olmasdan)")}
              </label>
            </div>
            <div className="chips plan-pick-list">
              {active
                .filter((o) => {
                  const s = pickQ.trim().toLowerCase();
                  return !s || sel.has(o.id) || String(o.no) === s || matches([o.customer, o.contractNo], s);
                })
                .map((o) => (
                  <button type="button" key={o.id} className="chip" aria-pressed={sel.has(o.id)} onClick={() => toggleSel(o.id)}>
                    №{o.no} {show(o.customer)}
                    {o.contractNo ? ` · ${o.contractNo}` : ""}
                    {o.deadline ? <span className="muted"> · {fmtDate(o.deadline).slice(0, 5)}</span> : null}
                  </button>
                ))}
              {!active.length && <span className="muted">{t("Faol buyurtma yo'q.")}</span>}
            </div>
            {!selIds.length && <p className="hint">{t("Rejasini ko'rmoqchi bo'lgan buyurtmalarni belgilang.")}</p>}
            {selIds.length > 0 && (
              <p className="hint">
                {alone
                  ? t("Faqat tanlangan buyurtmalar rejalashtirildi — boshqa buyurtmalar qoliplarni band qilmaydi deb hisoblandi (shularga ustuvorlik bersak nima bo'ladi).")
                  : t("Reja hamma buyurtmalar bilan birga hisoblandi (navbat va quvvat umumiy) — ekranda faqat tanlanganlari ko'rsatilgan.")}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="kpis pp-kpis">
        {[
          ["all", filtered ? "Tanlangan buyurtmalar" : "Faol buyurtmalar", counts.all, "pp-k-all"],
          ["ok", "Muddatida tugaydi", counts.ok, "kpi-in"],
          ["risk", "Xavfli", counts.risk, counts.risk ? "kpi-risk" : ""],
          ["bad", "Kechikadi", counts.bad, counts.bad ? "kpi-warn" : ""],
        ].map(([k, label, v, cls]) => (
          <button key={k} type="button" className={`kpi pp-kbtn ${cls}`} aria-pressed={stFilter === k} onClick={() => setStFilter(stFilter === k || k === "all" ? "all" : k)} title={k === "all" ? undefined : t("Ro'yxatni shu holat bo'yicha filtrlash")}>
            <div className="k">{t(label)}</div>
            <div className="v">{v}</div>
          </button>
        ))}
      </div>

      {err && <p className="err">{err}</p>}

      {!plan ? (
        <div className="empty">{t("Hisoblanmoqda…")}</div>
      ) : !groups.length ? (
        <div className="empty">{t(filtered ? (selIds.length ? "Tanlangan buyurtmalarda ishlab chiqarish kerak bo'lgan mahsulot yo'q." : "Buyurtma tanlanmagan.") : "Faol buyurtma yo'q.")}</div>
      ) : (
        <Timeline groups={groups} today={plan.today} code={code} />
      )}

      <div className="pp-two">
        <div className="pp-days-col">
          <div className="pp-h">
            <h2>{t("Kunlik ishlab chiqarish taklifi")}</h2>
            <span className="muted">{t("Eng qistovdagi buyurtma birinchi")}</span>
          </div>
          <div className="pp-days">
            {(view?.days || []).filter((d) => d.items.length).slice(0, allDays ? undefined : 6).map((d) => {
              const used = d.concrete;
              const items = Object.values(
                d.items.reduce((acc, it) => {
                  const a = (acc[it.productId] ||= { productId: it.productId, qty: 0, nos: [], spare: 0 });
                  a.qty += it.qty;
                  if (it.spare) a.spare += it.qty;
                  else if (!a.nos.includes(it.no)) a.nos.push(it.no);
                  return acc;
                }, {})
              ).sort((a, b) => b.qty - a.qty);
              const total = items.reduce((s, a) => s + a.qty, 0);
              const open = openDays.has(d.date);
              const shown = open ? items : items.slice(0, 6);
              const full = limit && used > limit - 1e-9;
              return (
                <div key={d.date} className={`pp-day${d.date === plan?.today ? " today" : ""}`}>
                  <div className="pp-day-h">
                    <strong>
                      {d.date === plan?.today ? `${t("Bugun")} · ` : ""}
                      {dmy(d.date)}
                    </strong>
                    <span className="muted">
                      {fmt(total)} {t("dona")}
                    </span>
                  </div>
                  {used > 0 && (
                    <>
                      <div className="pp-meter">
                        <i className={full ? "full" : ""} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} />
                      </div>
                      <div className={`pp-sub${full ? " warn-text" : ""}`}>
                        {fmtN(used, 1)}
                        {limit ? ` / ${fmtN(limit, 1)}` : ""} {t("m³ beton")}
                        {concreteIsTotal ? ` · ${t("jami")}` : ""}
                      </div>
                    </>
                  )}
                  {shown.map((a) => (
                    <div key={a.productId} className="pp-item">
                      <span>
                        <span className="code">{code(a.productId)}</span>{" "}
                        <small className="muted">
                          {a.nos.length ? `№${a.nos.join(", №")}` : ""}
                          {a.spare ? `${a.nos.length ? " + " : ""}${t("{n} omborga", { n: a.spare })}` : ""}
                        </small>
                      </span>
                      <strong>{fmt(a.qty)}</strong>
                    </div>
                  ))}
                  {items.length > 6 && (
                    <button type="button" className="pp-more" onClick={() => setOpenDays((s) => { const n = new Set(s); n.has(d.date) ? n.delete(d.date) : n.add(d.date); return n; })}>
                      {open ? t("Kamroq") : t("+ yana {n} ta mahsulot", { n: items.length - 6 })}
                    </button>
                  )}
                </div>
              );
            })}
            {view && !view.days.some((d) => d.items.length) && <div className="empty">{t("Ishlab chiqarish kerak bo'lgan buyurtma yo'q.")}</div>}
          </div>
          {(view?.days || []).filter((d) => d.items.length).length > 6 && (
            <button type="button" className="btn sm more-days" onClick={() => setAllDays(!allDays)}>
              {allDays ? t("Kamroq ko'rsatish") : t("Yana {n} kunni ko'rsatish", { n: view.days.filter((d) => d.items.length).length - 6 })}
            </button>
          )}
        </div>

        <WhatIf products={products} prods={prods} notify={notify} canEdit={canEdit} onCreated={async () => {
          await reloadOrders();
          await load();
        }} />
      </div>

      <div className="bar pp-bar-h">
        <div className="l">
          <h2>{t("Buyurtmalar bo'yicha prognoz")}</h2>
          {stFilter !== "all" && (
            <button type="button" className="chip" aria-pressed="true" onClick={() => setStFilter("all")}>
              {t({ ok: "Muddatida tugaydi", risk: "Xavfli", bad: "Kechikadi" }[stFilter])} ×
            </button>
          )}
        </div>
        <div className="r">
          <ExportButtons
            company={data.settings?.company}
            notify={notify}
            disabled={!view?.orders?.length}
            build={() => planExcel(view, code)}
          />
          <div className="pdf-ctl">
            <select aria-label={t("PDF: nechta ish kuni")} value={pdfDays} onChange={(e) => { setPdfDays(+e.target.value); lsSet("pto.planPdfDays", +e.target.value); }}>
              {[6, 12, 24].map((n) => (
                <option key={n} value={n}>
                  {t("{n} kun", { n })}
                </option>
              ))}
            </select>
            <button type="button" className="btn" disabled={pdfBusy || !view?.days?.some((d) => d.items.length)} onClick={() => makePdf(false)}>
              <Icon name="download" /> {pdfBusy ? t("Tayyorlanmoqda…") : t("Kunlik reja (PDF)")}
            </button>
            <button type="button" className="btn" disabled={pdfBusy || !view?.days?.some((d) => d.items.length)} onClick={() => makePdf(true)} aria-label={t("PDF ni ulashish")}>
              <Icon name="share" />
            </button>
          </div>
        </div>
      </div>
      {plan && (
        <div className="pp-orders">
          {groups.filter((g) => stFilter === "all" || g.rank === { ok: 0, risk: 1, bad: 2 }[stFilter]).map((g) => (
            <OrderCard key={g.key} g={g} code={code} />
          ))}
          {groups.length > 0 && !groups.some((g) => stFilter === "all" || g.rank === { ok: 0, risk: 1, bad: 2 }[stFilter]) && <div className="empty">{t("Bu holatda buyurtma yo'q.")}</div>}
        </div>
      )}
      {noCap.length > 0 && (
        <p className="hint warn-text">
          {t("Quvvati noma'lum mahsulotlar (qolip soni kiritilmagan va 60 kunlik tarix yo'q): {list}. «Katalog»da qoliplar sonini kiriting.", {
            list: noCap.map((p) => p.code).slice(0, 12).join(", ") + (noCap.length > 12 ? "…" : ""),
          })}
        </p>
      )}

      {canEdit && plan && <PlanSettings plan={plan} notify={notify} onSaved={async () => {
        await reloadSettings();
        await load();
      }} />}

      <p className="hint">
        {t(
          "Quvvat: qoliplar soni ÷ aylanish muddati (kun) — «Katalog»da har mahsulotga kiritiladi. Kiritilmagan bo'lsa, oxirgi 60 kundagi o'rtacha fakt olinadi. Omborda tayyor turgan mahsulot avval buyurtmalarga taqsimlanadi. Dam olish kunlari va kunlik beton cheklovi hisobga olinadi."
        )}
      </p>
    </section>
  );
}

/* ================= dastur rejasi: vaqt chizig'i va buyurtma kartochkalari ================= */
const RANK = (s) => (s === "ok" || s === "stock" ? 0 : s === "risk" ? 1 : 2);
const MONTHS = ["yan", "fev", "mar", "apr", "may", "iyun", "iyul", "avg", "sen", "okt", "noy", "dek"];
const tms = (s) => Date.parse(`${s}T00:00:00Z`);
const DAY_MS = 864e5;

/** Prognoz qatorlarini buyurtmalarga yig'ish: holat — eng yomon qatori, tugash — eng kech qatori */
function groupOrders(orders) {
  const map = new Map();
  for (const o of orders || []) {
    const k = o.orderId || o.id;
    if (!map.has(k)) map.set(k, { key: k, no: o.no, customer: o.customer, contractNo: o.contractNo, deadline: o.deadline, lines: [] });
    map.get(k).lines.push(o);
  }
  return [...map.values()].map((g) => {
    const worst = g.lines.reduce((w, o) => (RANK(o.status) > RANK(w.status) || (RANK(o.status) === RANK(w.status) && (o.lateDays || 0) > (w.lateDays || 0)) ? o : w), g.lines[0]);
    const unknown = g.lines.some((o) => o.toProduce > 0 && !o.finish);
    const finish = unknown ? null : g.lines.reduce((m, o) => (o.finish && o.finish > m ? o.finish : m), "");
    const deadline = g.lines.reduce((m, o) => (o.deadline && (!m || o.deadline < m) ? o.deadline : m), "");
    const allStock = g.lines.every((o) => o.status === "stock");
    return {
      ...g,
      deadline,
      finish: finish || null,
      status: allStock ? "stock" : worst.status === "stock" ? "ok" : worst.status,
      lateDays: Math.max(0, ...g.lines.map((o) => o.lateDays || 0)),
      slack: g.lines.some((o) => o.slack != null) ? Math.min(...g.lines.filter((o) => o.slack != null).map((o) => o.slack)) : null,
      bottleneck: (g.lines.find((o) => RANK(o.status) > 0 && o.bottleneck) || {}).bottleneck || null,
      rank: RANK(allStock ? "stock" : worst.status),
    };
  });
}
const tone = (s) => (s === "ok" || s === "stock" ? "ok" : s === "risk" ? "risk" : "bad");

/** «Buyurtmalar qachon tugaydi?» — bugundan tugash sanasigacha chiziq, muddat belgisi, kechikish qismi */
function Timeline({ groups, today, code }) {
  const t = useT();
  const [open, setOpen] = useState(() => new Set());
  const t0 = tms(today);
  const ends = groups.flatMap((g) => [g.finish, g.deadline].filter(Boolean).map(tms));
  const end = Math.min(t0 + 400 * DAY_MS, Math.max(t0 + 30 * DAY_MS, ...ends) + 10 * DAY_MS);
  const start = t0 - 3 * DAY_MS;
  const X = (ms) => Math.max(0, Math.min(100, ((ms - start) / (end - start)) * 100));
  const ticks = [];
  for (let d = new Date(start), m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); m.getTime() < end; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1)))
    ticks.push([X(m.getTime()), `${t(MONTHS[m.getUTCMonth()])}${m.getUTCMonth() === 0 ? ` ${String(m.getUTCFullYear()).slice(2)}` : ""}`]);
  const list = [...groups].sort((a, b) => b.rank - a.rank || (a.finish || "9999").localeCompare(b.finish || "9999"));
  const bar = (finish, deadline, status, thin) => {
    const f = finish ? tms(finish) : end;
    const d = deadline ? tms(deadline) : null;
    const solidEnd = d && f > d ? d : f;
    return (
      <>
        <div className={`pp-gbar ${finish ? tone(status) : "unknown"}`} style={{ left: `${X(t0)}%`, width: `${Math.max(thin ? 0.6 : 1, X(solidEnd) - X(t0))}%` }}>
          {!thin && (finish ? t("{d} tugaydi", { d: fmtDate(finish).slice(0, 5) }) : t("tugash noma'lum"))}
        </div>
        {d && f > d && <div className="pp-glate" style={{ left: `${X(d)}%`, width: `${X(f) - X(d)}%` }} />}
        {d && <div className="pp-gdl" style={{ left: `${X(d)}%` }} title={t("Muddat {d}", { d: fmtDate(deadline) })} />}
      </>
    );
  };
  return (
    <div className="pp-gantt">
      <div className="pp-h">
        <h2>{t("Buyurtmalar qachon tugaydi?")}</h2>
        <span className="muted">{t("Qatorni bosing — mahsulotlar bo'yicha ochiladi")}</span>
      </div>
      <div className="pp-gaxis">
        {ticks.map(([x, l]) => (
          <span key={l} style={{ left: `${x}%` }}>{l}</span>
        ))}
      </div>
      <div className="pp-grows">
        <div className="pp-gtoday" style={{ "--x": X(t0) / 100 }}>
          <b>{t("bugun")}</b>
        </div>
        {list.map((g) => {
          const isOpen = open.has(g.key);
          return (
            <div key={g.key} className={`pp-gitem${isOpen ? " open" : ""}`}>
              <button type="button" className="pp-grow" aria-expanded={isOpen} onClick={() => setOpen((s) => { const n = new Set(s); n.has(g.key) ? n.delete(g.key) : n.add(g.key); return n; })}>
                <span className="pp-glab">
                  <strong>{g.no != null ? `№${g.no} ` : ""}{show(g.customer)}</strong>
                  <small>
                    {g.deadline ? t("muddat {d}", { d: fmtDate(g.deadline).slice(0, 5) }) : t("muddatsiz")} · <span className={`pp-t-${tone(g.status)}`}>{statusText(g)}</span>
                  </small>
                </span>
                <span className="pp-gtrack">{bar(g.finish, g.deadline, g.status)}</span>
              </button>
              {isOpen && (
                <div className="pp-gsub">
                  {g.lines.map((o) => (
                    <div key={o.id} className="pp-gline">
                      <span className="code">{code(o.productId)}</span>
                      <span className="pp-gtrack">{o.toProduce > 0 ? bar(o.finish, o.deadline, o.status, true) : <small className="muted">{t("omborda tayyor")}</small>}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="pp-glegend">
        <span><i className="ok" />{t("Muddatida tugaydi")}</span>
        <span><i className="risk" />{t("Xavfli (zaxira 3 kundan kam)")}</span>
        <span><i className="bad" />{t("Kechikadi")}</span>
        <span><i className="dl" />{t("Muddat")}</span>
      </div>
    </div>
  );
}

/** Bitta buyurtma: mahsulotlar bo'yicha qoldiq, kerakli sur'at va quvvat, tugash sanasi */
function OrderCard({ g, code }) {
  const t = useT();
  const late = g.rank > 0;
  return (
    <article className="pp-ocard">
      <div className="pp-ocard-h">
        <div>
          <strong>{g.no != null ? `№${g.no} ` : ""}{show(g.customer)}</strong>
          <small>
            {g.contractNo ? `${t("Shartnoma № {n}", { n: g.contractNo })} · ` : ""}
            {g.deadline ? t("muddat {d}", { d: fmtDate(g.deadline) }) : t("muddatsiz")}
            {g.finish ? ` · ${t("hammasi {d} tayyor", { d: dmy(g.finish) })}` : ""}
          </small>
        </div>
        <span className={`pill ${STATUS[g.status]?.[1] || ""}`}>{statusText(g)}</span>
      </div>
      <div className="pp-otbl">
        <div className="pp-orow pp-ohead">
          <span>{t("Mahsulot")}</span>
          <span className="n">{t("Qoldi")}</span>
          <span className="pp-ocap">{t("Kerakli sur'at va quvvat, dona/kun")}</span>
          <span>{t("Tugaydi")}</span>
        </div>
        {g.lines.map((o) => {
          const over = o.needPerDay && o.perDay && o.needPerDay > o.perDay;
          const w = o.needPerDay && o.perDay ? Math.min(100, (o.needPerDay / Math.max(o.perDay, o.needPerDay)) * 100) : 0;
          return (
            <div key={o.id} className="pp-orow">
              <span>
                <span className="code">{code(o.productId)}</span>
                <small className="muted">{basisText(o.basis, o.lid)}</small>
              </span>
              <span className="n">
                {fmt(o.remaining)}
                {o.fromStock > 0 && <small className="muted">{t("{n} omborda", { n: fmt(o.fromStock) })}</small>}
              </span>
              <span className="pp-ocap">
                {o.toProduce > 0 ? (
                  <>
                    <span className="pp-need"><i className={over ? "over" : ""} style={{ width: `${o.needPerDay ? w : 0}%` }} /></span>
                    <small className={over ? "late" : "muted"}>
                      {o.needPerDay ? `${t("kerak")} ${fmt(o.needPerDay)}/${t("kun")} · ` : ""}
                      {t("quvvat")} {o.perDay ? fmtN(o.perDay, 2) : "—"}/{t("kun")}
                      {over ? ` — ${t("{n} barobar ko'p", { n: fmtN(o.needPerDay / o.perDay, 1) })}` : ""}
                    </small>
                  </>
                ) : (
                  <small className="muted">{t("Omborda tayyor bor — darhol jo'natish mumkin.")}</small>
                )}
              </span>
              <span>
                <strong className={o.status === "late" ? "late" : ""}>{o.finish ? dmy(o.finish) : "—"}</strong>
                {o.bottleneck && RANK(o.status) > 0 && <small className="muted">{t(o.bottleneck === "beton" ? "Cheklov: beton" : "Cheklov: qoliplar")}</small>}
              </span>
            </div>
          );
        })}
      </div>
      {late && g.bottleneck && (
        <p className="pp-why">
          {t(g.bottleneck === "beton" ? "Asosiy cheklov — kunlik beton hajmi. Beton qorishni ko'paytirish yoki smena qo'shish tezlashtiradi." : "Asosiy cheklov — qoliplar soni. Qo'shimcha qolip yoki aylanishni tezlashtirish (bug'lash) yordam beradi.")}
        </p>
      )}
    </article>
  );
}

/** «Shu buyurtmani olsak — ulguramizmi?» — bitta buyurtmada bir nechta mahsulot */
const emptyLine = () => ({ productId: "", qty: "" });
function WhatIf({ products, prods, notify, canEdit, onCreated }) {
  const t = useT();
  const [f, setF] = useState({ deadline: "", customer: "", lines: [emptyLine()] });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const change = (patch) => {
    setF((x) => ({ ...x, ...patch }));
    setRes(null);
  };
  const setLine = (i, patch) => change({ lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const used = new Set(f.lines.map((l) => l.productId).filter(Boolean));
  const filled = f.lines.filter((l) => l.productId && +l.qty > 0);

  async function check(e) {
    e.preventDefault();
    if (!filled.length) return notify("Mahsulot va sonini kiriting");
    setBusy(true);
    try {
      setRes(await api("/plan/check", { method: "POST", body: { deadline: f.deadline, customer: f.customer, lines: filled.map((l) => ({ productId: l.productId, qty: +l.qty })) } }));
    } catch (e2) {
      notify(e2.message);
    } finally {
      setBusy(false);
    }
  }
  async function create() {
    if (!f.customer.trim()) return notify("Buyurtmachi kiritilmagan");
    setBusy(true);
    try {
      await api("/orders", { method: "POST", body: { customer: f.customer.trim(), deadline: f.deadline, date: today(), items: filled.map((l) => ({ productId: l.productId, qty: +l.qty, price: 0 })) } });
      notify("Buyurtma qo'shildi");
      setRes(null);
      setF({ deadline: "", customer: "", lines: [emptyLine()] });
      await onCreated();
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }

  const o = res?.order;
  const code = (id) => prods.get(id)?.code || "—";
  const many = (res?.lines?.length || 0) > 1;
  const verdict = !o
    ? null
    : o.status === "nocap"
      ? ["bad", many ? t("Ba'zi mahsulotlarning quvvati noma'lum — «Katalog»da qoliplar sonini kiriting.") : t("Bu mahsulotning quvvati noma'lum — «Katalog»da qoliplar sonini kiriting.")]
      : o.status === "far"
        ? ["bad", t("2 yil ichida tugatib bo'lmaydi — quvvat juda kam.")]
        : o.status === "late"
          ? ["bad", t("Muddatga ulgurmaymiz — {n} kun kechikadi.", { n: o.lateDays })]
          : o.status === "risk"
            ? ["risk", t("Ulguramiz, lekin zaxira yo'q — bir kun to'xtab qolsa kechikadi.")]
            : o.status === "stock"
              ? ["ok", t("Omborda tayyor bor — darhol jo'natish mumkin.")]
              : ["ok", o.deadline && o.slack != null ? t("Ulguramiz — muddatdan {n} ish kuni oldin tugaydi.", { n: o.slack }) : t("Tugash sanasi hisoblandi.")];

  return (
    <form className="whatif" onSubmit={check}>
      <h2>{t("Yangi buyurtma olsak — ulguramizmi?")}</h2>
      <div className="tbl-wrap">
        <table className="edit order-lines">
          <thead>
            <tr>
              <th>{t("Mahsulot")}</th>
              <th className="n">{t("Soni, dona")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {f.lines.map((l, i) => (
              <tr key={i}>
                <td className="wide">
                  <select id={`wi-p-${i}`} value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value })} aria-label={t("Mahsulot")}>
                    <option value="">{t("— tanlang —")}</option>
                    {products
                      .filter((p) => p.id === l.productId || !used.has(p.id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {productLabel(p)}
                        </option>
                      ))}
                  </select>
                </td>
                <td className="n">
                  <input id={`wi-q-${i}`} type="number" inputMode="numeric" min="1" step="1" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} aria-label={t("Soni")} />
                </td>
                <td>
                  <button type="button" className="btn sm danger" aria-label={t("Qatorni o'chirish")} disabled={f.lines.length === 1} onClick={() => change({ lines: f.lines.filter((_, j) => j !== i) })}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="whatif-grid2">
        <button type="button" className="btn sm" onClick={() => change({ lines: [...f.lines, emptyLine()] })}>
          {t("+ Mahsulot qo'shish")}
        </button>
        <div className="field">
          <label htmlFor="wi-d">{t("Muddat")}</label>
          <input id="wi-d" type="date" min={today()} value={f.deadline} onChange={(e) => change({ deadline: e.target.value })} />
        </div>
        <button className="btn primary" disabled={busy || !filled.length}>
          {busy ? t("Hisoblanmoqda…") : t("Hisoblash")}
        </button>
      </div>

      {o && (
        <div className={`verdict v-${verdict[0]}`}>
          <p className="verdict-h">{verdict[1]}</p>
          <div className="verdict-facts">
            {o.finish && (
              <div>
                <span className="muted">{many ? t("Hammasi tayyor bo'ladi") : t("Tugash sanasi")}</span>
                <strong>{dmy(o.finish)}</strong>
              </div>
            )}
            {o.deadline && (
              <div>
                <span className="muted">{t("Muddat")}</span>
                <strong>{dmy(o.deadline)}</strong>
              </div>
            )}
            {o.fromStock > 0 && (
              <div>
                <span className="muted">{t("Omborda tayyor")}</span>
                <strong>
                  {fmt(o.fromStock)} {t("dona")}
                </strong>
              </div>
            )}
            {!many && (
              <div>
                <span className="muted">{t("Quvvat")}</span>
                <strong>{o.perDay ? `${fmtN(o.perDay, 2)} ${t("dona/kun")}` : "—"}</strong>
                <span className="muted sm">{basisText(o.basis, o.lid)}</span>
              </div>
            )}
            {!many && o.needPerDay && (
              <div>
                <span className="muted">{t("Muddatga ulgurish uchun")}</span>
                <strong className={o.perDay && o.needPerDay > o.perDay ? "late" : ""}>
                  {fmt(o.needPerDay)} {t("dona/kun")}
                </strong>
                <span className="muted sm">{t("{n} ish kuni", { n: o.daysLeft })}</span>
              </div>
            )}
          </div>

          {many && (
            <div className="tbl-wrap" style={{ marginTop: 10 }}>
              <table>
                <thead>
                  <tr>
                    <th>{t("Mahsulot")}</th>
                    <th className="n">{t("Soni")}</th>
                    <th className="n">{t("Omborda tayyor")}</th>
                    <th className="n">{t("Quvvat, dona/kun")}</th>
                    <th className="n">{t("Kerak, dona/kun")}</th>
                    <th>{t("Tugash sanasi")}</th>
                    <th>{t("Holat")}</th>
                  </tr>
                </thead>
                <tbody>
                  {res.lines.map((x) => (
                    <tr key={x.id}>
                      <td>
                        <span className="code">{code(x.productId)}</span>
                      </td>
                      <td className="n">{fmt(x.qty)}</td>
                      <td className="n">{x.fromStock ? fmt(x.fromStock) : "—"}</td>
                      <td className="n">
                        {x.perDay ? fmtN(x.perDay, 2) : "—"}
                        <span className="sub">{basisText(x.basis)}</span>
                      </td>
                      <td className={`n ${x.perDay && x.needPerDay > x.perDay ? "late" : ""}`}>{x.needPerDay ? fmt(x.needPerDay) : "—"}</td>
                      <td>{dmy(x.finish)}</td>
                      <td>
                        <span className={`pill ${STATUS[x.status]?.[1] || ""}`}>{statusText(x)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {o.bottleneck && o.status !== "ok" && o.status !== "stock" && (
            <p className="hint">
              {t(o.bottleneck === "beton" ? "Asosiy cheklov — kunlik beton hajmi. Beton qorishni ko'paytirish yoki smena qo'shish tezlashtiradi." : "Asosiy cheklov — qoliplar soni. Qo'shimcha qolip yoki aylanishni tezlashtirish (bug'lash) yordam beradi.")}
            </p>
          )}
          {res.affected.length > 0 && (
            <div className="affected">
              <strong>{t("Boshqa buyurtmalarga ta'siri:")}</strong>
              <ul>
                {res.affected.map((a) => (
                  <li key={a.id} className={a.becomesLate ? "late" : ""}>
                    №{a.no} {show(a.customer)} ({code(a.productId)}): {dmy(a.finishBefore)} → {dmy(a.finishAfter)}
                    {a.becomesLate && ` — ${t("muddatdan kechikadi")}`}
                  </li>
                ))}
              </ul>
              {res.finishWithoutDelay && (
                <p className="hint">
                  {t("Boshqa buyurtmalarni kechiktirmasdan (navbatning oxirida) bu buyurtma {d} kuni tugaydi.", { d: dmy(res.finishWithoutDelay) })}
                </p>
              )}
            </div>
          )}
          {canEdit && (
            <div className="whatif-save">
              <input id="wi-c" placeholder={t("Buyurtmachi")} value={f.customer} onChange={(e) => setF((x) => ({ ...x, customer: e.target.value }))} aria-label={t("Buyurtmachi")} />
              <button type="button" className="btn" disabled={busy} onClick={create}>
                {t("Buyurtma sifatida saqlash")}
              </button>
            </div>
          )}
        </div>
      )}
    </form>
  );
}

/** Ish kunlari, bayramlar va kunlik beton cheklovi (ПТО / admin) */
function PlanSettings({ plan, notify, onSaved }) {
  const t = useT();
  const [s, setS] = useState(() => ({ ...plan.settings, concretePerDay: plan.settings.concretePerDay || "" }));
  const [hday, setHday] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (d) => setS((x) => ({ ...x, workDays: x.workDays.includes(d) ? x.workDays.filter((y) => y !== d) : [...x.workDays, d].sort() }));

  async function save() {
    if (!s.workDays.length) return notify("Kamida bitta ish kuni tanlang");
    setBusy(true);
    try {
      await api("/settings", { method: "PUT", body: { plan: { concretePerDay: +s.concretePerDay || 0, workDays: s.workDays, holidays: s.holidays } } });
      notify("Saqlandi");
      await onSaved();
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  }
  const future = s.holidays.filter((d) => d >= today());

  return (
    <details className="plan-set">
      <summary>{t("Rejalashtirish sozlamalari")}</summary>
      <div className="form-grid two">
        <div className="field">
          <label htmlFor="ps-c">
            {t("Kuniga beton, m³")} <span className="u">({t("0 — cheklanmagan")})</span>
          </label>
          <input id="ps-c" type="number" min="0" step="any" value={s.concretePerDay} onChange={(e) => setS((x) => ({ ...x, concretePerDay: e.target.value }))} />
        </div>
        <div className="field">
          <span className="lbl">{t("Ish kunlari")}</span>
          <div className="chips">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button type="button" key={d} className="chip" aria-pressed={s.workDays.includes(d)} onClick={() => toggle(d)}>
                {t(WEEK[d])}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label htmlFor="ps-h">{t("Dam olish / bayram kunlari")}</label>
          <div className="hday-row">
            <input id="ps-h" type="date" min={today()} value={hday} onChange={(e) => setHday(e.target.value)} />
            <button type="button" className="btn" disabled={!hday} onClick={() => {
              setS((x) => ({ ...x, holidays: [...new Set([...x.holidays, hday])].sort() }));
              setHday("");
            }}>
              {t("Qo'shish")}
            </button>
          </div>
          <div className="chips">
            {future.map((d) => (
              <button type="button" key={d} className="chip" title={t("O'chirish")} onClick={() => setS((x) => ({ ...x, holidays: x.holidays.filter((y) => y !== d) }))}>
                {dmy(d)} ×
              </button>
            ))}
          </div>
        </div>
      </div>
      <button type="button" className="btn primary" disabled={busy} onClick={save}>
        {busy ? t("Saqlanmoqda…") : t("Saqlash")}
      </button>
    </details>
  );
}

function planExcel(plan, code) {
  const rows = plan.orders.map((o) => ({
    no: o.no, customer: o.customer, contract: o.contractNo || "", product: code(o.productId), qty: o.qty, shipped: o.shipped, remaining: o.remaining, fromStock: o.fromStock,
    toProduce: o.toProduce, perDay: o.perDay || null, basis: basisText(o.basis, o.lid), need: o.needPerDay, start: o.start ? fmtDate(o.start) : "",
    finish: o.finish ? fmtDate(o.finish) : "", deadline: o.deadline ? fmtDate(o.deadline) : "", status: statusText(o),
    _cell: o.status === "late" || o.status === "nocap" || o.status === "far" ? { status: "bad", finish: "bad" } : o.status === "risk" ? { status: "warn" } : { status: "ok" },
  }));
  const days = [];
  for (const d of plan.days)
    for (const it of d.items) days.push({ date: fmtDate(d.date), wd: tr(wd(d.date)), product: code(it.productId), qty: it.qty, no: it.no || null, concrete: d.concrete || null });
  return {
    filename: `Buyurtmalar_rejasi_${fileDate()}.xlsx`,
    sheets: [
      {
        name: tr("Prognoz"),
        title: tr("Buyurtmalar bo'yicha prognoz"),
        subtitle: tr("Hisoblangan sana: {d}", { d: fmtDate(plan.today) }),
        columns: [
          { header: "№", key: "no", type: "int", width: 6 },
          { header: tr("Buyurtmachi"), key: "customer", width: 26 },
          { header: tr("Shartnoma №"), key: "contract", width: 12 },
          { header: tr("Mahsulot"), key: "product", width: 16 },
          { header: tr("Soni"), key: "qty", type: "int", total: "sum", width: 9 },
          { header: tr("Jo'natildi"), key: "shipped", type: "int", total: "sum", width: 11 },
          { header: tr("Qoldi"), key: "remaining", type: "int", total: "sum", width: 9 },
          { header: tr("Omborda tayyor"), key: "fromStock", type: "int", total: "sum", width: 11 },
          { header: tr("Ishlab chiqarish kerak"), key: "toProduce", type: "int", total: "sum", width: 13 },
          { header: tr("Quvvat, dona/kun"), key: "perDay", type: "num", width: 11 },
          { header: tr("Quvvat asosi"), key: "basis", width: 13 },
          { header: tr("Kerak, dona/kun"), key: "need", type: "int", width: 11 },
          { header: tr("Boshlanadi"), key: "start", type: "date", width: 12 },
          { header: tr("Tugaydi"), key: "finish", type: "date", width: 12 },
          { header: tr("Muddat"), key: "deadline", type: "date", width: 12 },
          { header: tr("Holat"), key: "status", width: 20 },
        ],
        rows,
      },
      {
        name: tr("Kunlik taklif"),
        title: tr("Kunlik ishlab chiqarish taklifi"),
        columns: [
          { header: tr("Sana"), key: "date", type: "date", width: 12 },
          { header: tr("Kun"), key: "wd", width: 6 },
          { header: tr("Mahsulot"), key: "product", width: 16 },
          { header: tr("Soni"), key: "qty", type: "int", total: "sum", width: 9 },
          { header: tr("Buyurtma №"), key: "no", type: "int", width: 11 },
          { header: tr("Beton kuniga, m³"), key: "concrete", type: "num", width: 14 },
        ],
        rows: days,
      },
    ],
  };
}
