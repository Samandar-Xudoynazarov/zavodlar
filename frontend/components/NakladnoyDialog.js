"use client";
import { show } from "@/lib/i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { tr, useT } from "@/lib/i18n";
import { fmtDate, lsGet, lsSet } from "@/lib/calc";
import { getFactory } from "@/lib/api";
import { deliverPdf } from "@/lib/plan-pdf";
import { cyr, money, buildNakladnoyPdf, nextNo } from "@/lib/nakladnoy-pdf";
import Icon from "./Icon";
import { fileBase64 } from "@/lib/finance-files";
import { groupShipments, defaultTripKey, rowsToReplace, NEW_TRIP } from "@/lib/nakladnoy-ship";

const KEY = () => `pto.nakl:${getFactory()}`; // har zavod uchun alohida — { lastNo, sentBy, signature, drivers: { mashina: FIO }, copies, showSum }
const num = (v) => +String(v ?? "").replace(/\s/g, "").replace(",", ".") || 0;

/**
 * Накладная: kunlik hisobotdagi jo'natishlardan (bitta mashina + bitta qabul qiluvchi = bitta накладная).
 * ships — joriy jadvaldagi jo'natish qatorlari (saqlanmagan bo'lsa ham), date — hisobot sanasi.
 */
export default function NakladnoyDialog({ ships, date, data, notify, onClose, onApply, initialKey }) {
  const t = useT();
  const { prods, mats, orders } = data;
  const ref = useRef(null);
  const saved = useMemo(() => lsGet(KEY(), {}), []);

  // jo'natishlarni guruhlash: mashina + qayerga/buyurtmachi
  const groups = useMemo(() => groupShipments(ships, orders), [ships, orders]);
  // накладнаяsi yo'q birinchi mashina, hammasida bo'lsa — «Yangi mashina» (avval doim 1-mashina ochilardi)
  const [gk, setGk] = useState(() => (initialKey === NEW_TRIP || groups.some((x) => x.key === initialKey) ? initialKey : defaultTripKey(groups)));
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sigOpen, setSigOpen] = useState(false);

  // накладнаяda mahsulot faqat markasi (kodi) bilan; summa — qo'lda
  const line = (productId, qty) => ({ productId, name: prods.get(productId)?.code || "", unit: "шт", qty: String(num(qty)), sum: "" });
  const blank = () => ({ productId: "", name: "", unit: "шт", qty: "", sum: "" });
  // shartnomali buyurtmalar (faollari birinchi) — «Договор №» ro'yxati
  const contracts = useMemo(
    () =>
      orders
        .filter((o) => o.contractNo)
        .sort((a, b) => (a.status === "bekor") - (b.status === "bekor") || (a.status === "topshirildi" || a.status === "tayyor") - (b.status === "topshirildi" || b.status === "tayyor") || b.no - a.no),
    [orders]
  );

  // tanlangan guruhdan shaklni to'ldirish
  useEffect(() => {
    const g = groups.find((x) => x.key === gk);
    const items = (g?.lines || []).map((l) => line(l.productId, l.qty));
    const receiver = g?.customer || ""; // ob'ekt nomi — jo'natishdagi «Qayerga» (qo'lda o'zgartiriladi)
    setF({
      num: nextNo(saved.lastNo, date),
      sender: data.settings?.company || '',
      receiver,
      date,
      contract: g?.order?.contractNo || "",
      orderId: g?.order?.id || "",
      place: g?.customer || "",
      items: items.length ? items : [blank(), blank(), blank()],
      sentBy: saved.sentBy || "",
      driver: (saved.drivers || {})[(g?.vehicle || "").replace(/\s+/g, "").toUpperCase()] || "",
      receivedBy: "",
      car: g?.vehicle || "",
      copies: saved.copies === 1 ? 1 : 2,
      showSum: saved.showSum !== false,
      signature: saved.signature || "",
      toShip: saved.toShip !== false, // PDF tayyorlanganda mahsulotlarni jo'natishga yozish
      resale: !!g?.resale, // prixod tovar: boshqa zavoddan olingan — buyurtmadan ayiriladi, bizning omborga tegmaydi
    });
  }, [gk, groups, date, prods, saved, data.settings?.company]);

  // shakl to'lgandan keyin (birinchi renderda dialog hali yo'q) ochiladi
  useEffect(() => {
    const d = ref.current;
    if (f && d && !d.open) d.showModal();
  }, [f]);

  if (!f) return null;
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  // «Договор №» tanlansa — faqat shartnoma eslab qolinadi: «Наименование» katagida shu shartnomadagi
  // mahsulot kodlari taklif qilinadi. Soni, summa va ob'ekt — qo'lda
  const onContract = (e) => {
    const v = e.target.value;
    const o = contracts.find((x) => x.contractNo.trim().toLowerCase() === v.trim().toLowerCase());
    setF((x) => ({ ...x, contract: v, orderId: o?.id || "" }));
  };
  const order = orders.find((o) => o.id === f.orderId);
  const codes = (order ? order.items.map((it) => prods.get(it.productId)).filter(Boolean) : [...prods.values()]).map((p) => ({
    id: p.id,
    code: p.code,
    left: order?.items.find((it) => it.productId === p.id)?.left,
  }));
  const setItem = (i, k, v) => setF((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const totalQty = f.items.reduce((s, it) => s + num(it.qty), 0);
  // qatordagi mahsulot: ro'yxatdan tanlangan yoki qo'lda yozilgan marka katalogdagiga mos kelsa
  const normCode = (s) => String(s || "").toLowerCase().replace(/\s+/g, "").replace(/,/g, ".");
  const pidOf = (it) => it.productId || [...prods.values()].find((p) => normCode(p.code) === normCode(it.name))?.id || "";
  const total = f.items.reduce((s, it) => s + num(it.sum), 0);

  async function make(share) {
    if (!f.items.some((it) => it.name.trim() && num(it.qty) > 0)) return notify("Kamida bitta mahsulot va sonini kiriting");
    setBusy(true);
    try {
      const items = f.items.filter((it) => it.name.trim() || num(it.qty)).map((it) => ({ name: cyr(it.name), unit: cyr(it.unit), qty: it.qty, sum: f.showSum ? (num(it.sum) && /^[\d\s.,]+$/.test(String(it.sum).trim()) ? money(num(it.sum)) : cyr(it.sum)) : "" }));
      const blob = await buildNakladnoyPdf({ ...f, items, total: f.showSum && total ? money(total) : "", totalQty });
      const st = lsGet(KEY(), {});
      const plate = (f.car || "").replace(/\s+/g, "").toUpperCase();
      lsSet(KEY(), { ...st, lastNo: f.num, sentBy: f.sentBy, copies: f.copies, showSum: f.showSum, signature: f.signature, drivers: { ...(st.drivers || {}), ...(plate && f.driver ? { [plate]: f.driver } : {}) } });
      const r = await deliverPdf(blob, `Nakladnaya_${(f.num || "").replace(/[^\w-]+/g, "_")}_${fmtDate(f.date)}.pdf`, { share });
      if (r === "downloaded-fallback") notify("Bu qurilmada ulashish yo'q — fayl yuklab olindi");
      lsSet(KEY(), { ...lsGet(KEY(), {}), toShip: f.toShip });
      // ulashish bekor qilinsa (накладная yuborilmadi) — jo'natishga ham yozilmaydi
      if (onApply && f.toShip && r !== "cancelled") await addToShipments(blob);
    } catch (e) {
      notify(e.message || "PDF tayyorlab bo'lmadi");
    } finally {
      setBusy(false);
    }
  }

  // накладнаяdagi mahsulotlarni kunlik hisobotdagi jo'natishga yozish
  async function addToShipments(blob) {
    const dispatchId = crypto.randomUUID();
    if (f.date !== date) return notify(tr("Накладная sanasi ({a}) hisobot kunidan ({b}) farq qiladi — jo'natishga qo'shilmadi. O'sha kunning hisobotidan oching.", { a: fmtDate(f.date), b: fmtDate(date) }));
    const rows = [];
    const skipped = [];
    for (const it of f.items) {
      if (!(num(it.qty) > 0)) continue;
      const pid = pidOf(it);
      if (!pid) {
        if (it.name.trim()) skipped.push(it.name.trim());
        continue;
      }
      // buyurtma — shartnomada shu mahsulot bo'lsa
      const orderId = order && order.items.some((x) => x.productId === pid) ? order.id : "";
      rows.push({ productId: pid, qty: String(num(it.qty)), customer: f.receiver || f.place || "", vehicle: f.car || "", orderId, dispatchId, dispatchNo: f.num, resale: !!f.resale });
    }
    if (!rows.length) return notify("Jo'natishga qo'shiladigan mahsulot yo'q (katalogdagi marka tanlanmagan)");
    const g = groups.find((x) => x.key === gk);
    await onApply(rows, rowsToReplace(g, f.car, f.resale), { id: dispatchId, number: f.num, date: f.date, receiver: f.receiver || f.place || '', vehicle: f.car || '', name: 'Nakladnaya_' + f.num.replace(/[^\w-]+/g,'_') + '.pdf', contentBase64: await fileBase64(blob) });
    if (skipped.length) notify(tr("Katalogda topilmadi, jo'natishga qo'shilmadi: {l}", { l: skipped.join(", ") }));
    ref.current?.close();
  }

  const g = groups.find((x) => x.key === gk);
  return (
    <dialog ref={ref} className="wide-dlg nk-dlg" onClose={onClose} onCancel={onClose}>
      <form method="dialog" onSubmit={(e) => e.preventDefault()}>
        <div className="nk-h">
          <h2>{t("Накладная")} № {f.num || "—"}</h2>
          <span className="muted">{fmtDate(f.date)}</span>
          <button type="button" className="mp-x" aria-label={t("Yopish")} onClick={() => ref.current?.close()}>
            ×
          </button>
        </div>

        <div className="nk-body">
          <section className="nk-step">
            <h3><i>1</i>{t("Mashina")}</h3>
            {groups.length > 0 ? (
              <div className="chips" role="group" aria-label={t("Qaysi jo'natish (mashina)")}>
                {groups.map((x) => (
                  <button key={x.key} type="button" className="chip" aria-pressed={x.key === gk} onClick={() => setGk(x.key)}>
                    {x.resale ? t("Prixod") + " · " : ""}{x.vehicle || t("mashinasiz")} · {x.customer || x.order?.customer || "—"}
                    {x.dispatchNo ? ` ✓ № ${x.dispatchNo}` : ` · ${x.lines.length} ${t("mahsulot")}`}
                  </button>
                ))}
                <button type="button" className="chip" aria-pressed={gk === NEW_TRIP} onClick={() => setGk(NEW_TRIP)}>
                  + {t("Yangi mashina")}
                </button>
              </div>
            ) : (
              <p className="notice">{t("Bu kunda jo'natish yozilmagan. «Договор №» ni tanlang, keyin «Наименование» katagini bosing — shu shartnomadagi mahsulot kodlari chiqadi. Soni, summa va ob'ektni o'zingiz yozasiz.")}</p>
            )}
            <label className={`check nk-resale${f.resale ? " on" : ""}`}>
              <input type="checkbox" checked={f.resale} onChange={(e) => setF((x) => ({ ...x, resale: e.target.checked }))} />
              <span>
                <b>{t("Prixod tovar (boshqa zavoddan olingan)")}</b>
                <small>{t("Buyurtma qoldig'idan ayiriladi, lekin bizning ombor va ishlab chiqarish hisobiga kirmaydi. Raqam umumiy ketma-ketlikda davom etadi.")}</small>
              </span>
            </label>
            {g && g.dispatchNo && <p className="hint">{t("Bu mashinaning накладнаяsi bor — PDF qayta tayyorlansa, shu mashina qatorlari yangilanadi.")}</p>}
            <div className="form-grid nk-grid">
              <div className="field">
                <label htmlFor="nk-car">{t("Автомобиль")}</label>
                <input id="nk-car" value={f.car} onChange={set("car")} placeholder="75 X 023 RA" />
              </div>
              <div className="field">
                <label htmlFor="nk-drv">{t("Водитель (ФИО)")}</label>
                <input id="nk-drv" value={f.driver} onChange={set("driver")} />
              </div>
            </div>
          </section>

          <section className="nk-step">
            <h3><i>2</i>{t("Qayerga")}</h3>
            <div className="form-grid nk-grid">
              <div className="field">
                <label htmlFor="nk-contract">{t("Договор №")}</label>
                <input id="nk-contract" list="nk-contracts" value={f.contract} onChange={onContract} placeholder={t("tanlang yoki yozing")} autoComplete="off" />
                <datalist id="nk-contracts">
                  {contracts.map((o) => (
                    <option key={o.id} value={o.contractNo}>
                      №{o.no} {show(o.customer)}
                    </option>
                  ))}
                </datalist>
              </div>
              <div className="field span2">
                <label htmlFor="nk-recv">{t("Получатель / Объект")}</label>
                <input id="nk-recv" value={f.receiver} onChange={set("receiver")} />
              </div>
            </div>
          </section>

          <section className="nk-step">
            <h3><i>3</i>{t("Mahsulotlar")}</h3>
            <div className="nk-rows">
              <div className="nk-row h" aria-hidden="true">
                <span className="i">№</span>
                <span>{t("Наименование")}</span>
                <span>{t("Ед.изм")}</span>
                <span className="n">{t("Кол-во")}</span>
                <span className="n">{t("Сумма")}</span>
                <span />
              </div>
              {f.items.map((it, i) => (
                <div className="nk-row" key={i}>
                  <span className="i">{i + 1}</span>
                  <CodePicker
                    value={it.name}
                    codes={codes}
                    hint={order ? t("«{c}» shartnomasidagi mahsulotlar", { c: order.contractNo }) : t("Katalogdagi mahsulotlar")}
                    onChange={(v, id) => setF((x) => ({ ...x, items: x.items.map((r, j) => (j === i ? { ...r, name: v, productId: id ?? "" } : r)) }))}
                  />
                  <input className="u" value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} aria-label={t("Ед.изм")} />
                  <input className="n" inputMode="decimal" value={it.qty} onChange={(e) => setItem(i, "qty", e.target.value)} aria-label={t("Кол-во")} placeholder={t("Soni")} />
                  <span className="s">
                    <input className="n" value={it.sum} onChange={(e) => setItem(i, "sum", e.target.value)} aria-label={t("Сумма")} placeholder={t("Сумма")} disabled={!f.showSum} />
                  </span>
                  <button type="button" className="mp-x x" title={t("Qatorni o'chirish")} onClick={() => setF((x) => ({ ...x, items: x.items.filter((_, j) => j !== i) }))}>
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="nk-tot">
              <button type="button" className="btn sm" onClick={() => setF((x) => ({ ...x, items: [...x.items, blank()] }))}>
                <Icon name="plus" size={14} /> {t("Mahsulot")}
              </button>
              <b>
                {t("Jami")}: {totalQty || 0}
                {f.showSum && total ? ` · ${money(total)}` : ""}
              </b>
            </div>
          </section>

          <section className="nk-step">
            <h3><i>4</i>{t("Imzo va sozlamalar")}</h3>
            <div className="nk-opts">
              <label className="check">
                <input type="checkbox" checked={f.showSum} onChange={(e) => setF((x) => ({ ...x, showSum: e.target.checked }))} />
                {t("Summa ustunini PDF'ga chiqarish")}
              </label>
              {onApply && (
                <label className="check">
                  <input type="checkbox" checked={f.toShip} onChange={(e) => setF((x) => ({ ...x, toShip: e.target.checked }))} />
                  {g && rowsToReplace(g, f.car, f.resale).length
                    ? t("PDF tayyorlanganda shu mashina qatorlarini накладнаяdagidek yangilash va kunni saqlash")
                    : t("PDF tayyorlanganda yangi mashina sifatida jo'natishga qo'shish va kunni saqlash")}
                </label>
              )}
            </div>
            <details className="nk-more">
              <summary>{t("Qo'shimcha: raqam, sana, Отправитель, imzo, Получил, nusxalar")}</summary>
              <div className="form-grid nk-grid">
                <div className="field">
                  <label htmlFor="nk-num">{t("Накладная №")}</label>
                  <input id="nk-num" value={f.num} onChange={set("num")} />
                </div>
                <div className="field">
                  <label htmlFor="nk-date">{t("Дата отправки")}</label>
                  <input id="nk-date" type="date" value={f.date} onChange={set("date")} />
                </div>
                <div className="field">
                  <label htmlFor="nk-sender">{t("Отправитель")}</label>
                  <input id="nk-sender" value={f.sender} onChange={set("sender")} />
                </div>
                <div className="field">
                  <label htmlFor="nk-sent">{t("Отправил (ФИО)")}</label>
                  <input id="nk-sent" value={f.sentBy} onChange={set("sentBy")} />
                </div>
                <div className="field">
                  <span className="lbl">{t("Imzo")}</span>
                  <div className="nk-sig">
                    {f.signature ? <img src={f.signature} alt={t("Imzo")} /> : <span className="muted">{t("imzosiz")}</span>}
                    <button type="button" className="btn sm" onClick={() => setSigOpen(true)}>
                      <Icon name="edit" size={14} /> {t(f.signature ? "Qayta chizish" : "Imzo chizish")}
                    </button>
                    {f.signature && (
                      <button type="button" className="mp-x" title={t("Imzoni olib tashlash")} onClick={() => setF((x) => ({ ...x, signature: "" }))}>
                        ×
                      </button>
                    )}
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="nk-recb">{t("Получил (ФИО)")}</label>
                  <input id="nk-recb" value={f.receivedBy} onChange={set("receivedBy")} />
                </div>
                <div className="field">
                  <span className="lbl">{t("Nusxalar")}</span>
                  <div className="unit-seg">
                    <button type="button" aria-pressed={f.copies === 2} onClick={() => setF((x) => ({ ...x, copies: 2 }))}>
                      {t("Ikkita (albom)")}
                    </button>
                    <button type="button" aria-pressed={f.copies === 1} onClick={() => setF((x) => ({ ...x, copies: 1 }))}>
                      {t("Bitta (A4)")}
                    </button>
                  </div>
                </div>
              </div>
            </details>
          </section>
        </div>

        <div className="dlg-actions">
          <button type="button" className="btn" onClick={() => ref.current?.close()}>
            {t("Yopish")}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => make(true)}>
            <Icon name="share" /> {t("Ulashish")}
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => make(false)}>
            <Icon name="download" /> {busy ? t("Tayyorlanmoqda…") : onApply && f.toShip ? t("PDF va saqlash") : t("PDF yuklab olish")}
          </button>
        </div>
      </form>
      {sigOpen && (
        <SignaturePad
          onCancel={() => setSigOpen(false)}
          onSave={(url) => {
            setF((x) => ({ ...x, signature: url }));
            setSigOpen(false);
          }}
        />
      )}
    </dialog>
  );
}

/** Mahsulot kodi: katakni bosganda ro'yxat (shartnomadagi yoki katalogdagi kodlar), yozib qidirish ham mumkin */
function CodePicker({ value, codes, hint, onChange }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, "");
  const list = codes.filter((c) => !q || norm(c.code).includes(norm(q)));
  return (
    <div className="nk-pick" ref={box}>
      <input
        value={value}
        onFocus={() => {
          setQ("");
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          onChange(e.target.value, null);
        }}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        aria-label={t("Наименование")}
        autoComplete="off"
      />
      {open && (
        <div className="nk-pick-list" role="listbox">
          <div className="nk-pick-h">{hint}</div>
          {list.map((c) => (
            <button
              key={c.id}
              type="button"
              role="option"
              aria-selected={c.code === value}
              onClick={() => {
                onChange(c.code, c.id);
                setOpen(false);
              }}
            >
              <span className="code">{c.code}</span>
              {c.left != null && <span className="muted">{t("qoldi {n}", { n: c.left })}</span>}
            </button>
          ))}
          {!list.length && <div className="nk-pick-h">{t("Topilmadi")}</div>}
        </div>
      )}
    </div>
  );
}

/** Barmoq / sichqoncha bilan imzo chizish */
function SignaturePad({ onSave, onCancel }) {
  const t = useT();
  const cv = useRef(null);
  const st = useRef({ draw: false, x: 0, y: 0, used: false });
  useEffect(() => {
    const c = cv.current;
    const r = c.getBoundingClientRect();
    const k = window.devicePixelRatio || 1;
    c.width = r.width * k;
    c.height = r.height * k;
    const ctx = c.getContext("2d");
    ctx.scale(k, k);
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1a3fa0";
  }, []);
  const pos = (e) => {
    const r = cv.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e) => {
    const p = pos(e);
    st.current = { ...st.current, draw: true, ...p };
    cv.current.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (!st.current.draw) return;
    const p = pos(e);
    const ctx = cv.current.getContext("2d");
    ctx.beginPath();
    ctx.moveTo(st.current.x, st.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    st.current = { ...st.current, ...p, used: true };
  };
  const up = () => (st.current.draw = false);
  const clear = () => {
    const c = cv.current;
    c.getContext("2d").clearRect(0, 0, c.width, c.height);
    st.current.used = false;
  };
  return (
    <div className="nk-pad">
      <p className="nk-pad-t">{t("Shu yerga imzo chizing")}</p>
      <canvas ref={cv} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <div className="dlg-actions">
        <button type="button" className="btn" onClick={clear}>
          {t("Tozalash")}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {t("Bekor qilish")}
        </button>
        <button type="button" className="btn primary" onClick={() => (st.current.used ? onSave(cv.current.toDataURL("image/png")) : onCancel())}>
          {t("Saqlash")}
        </button>
      </div>
    </div>
  );
}

