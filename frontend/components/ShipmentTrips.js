"use client";
import { useMemo } from "react";
import { show, tr } from "@/lib/i18n";
import { fmtN } from "@/lib/calc";
import { openPdf } from "@/lib/finance-files";
import { groupShipments, NEW_TRIP } from "@/lib/nakladnoy-ship";
import Icon from "./Icon";
import "./shipments.css";

const num = (v) => (v === "" || v === null || v === undefined ? 0 : +v || 0);

/**
 * Kunlik hisobotdagi jo'natish: har bir mashina — alohida karta (bitta накладная).
 * Накладная bilan yozilgan qatorlar faqat ko'rinadi (o'zgartirish — накладнаяni qayta tayyorlash orqali),
 * qo'lda yozilganlari kartaning ichida tahrirlanadi.
 */
export default function ShipmentTrips({ ships, orders, activeOrders, products, canEdit, ready, notify, setShipRow, updateShips, onNakladnoy, emptyShip }) {
  const trips = useMemo(() => groupShipments(ships, orders, { all: true }), [ships, orders]);
  const prodCode = useMemo(() => new Map(products.map((p) => [p.id, p.code])), [products]);
  const total = ships.reduce((s, r) => s + (r.productId ? num(r.qty) : 0), 0);

  // kartadagi barcha qatorlarga bir xil maydon (mashina / qayerga)
  const setTrip = (t, patch) => {
    const ids = new Set(t.lines.map((l) => l.idx));
    updateShips((rows) => rows.map((r, j) => (ids.has(j) ? { ...r, ...patch, dispatchId: null, dispatchNo: "" } : r)));
  };
  // «Prixod» belgisi PDF'da chiqmaydi — накладнаяsi bor mashinada ham накладнаяni buzmasdan o'zgartiriladi
  const setResale = (t, on) => {
    const ids = new Set(t.lines.map((l) => l.idx));
    updateShips((rows) => rows.map((r, j) => (ids.has(j) ? { ...r, resale: on } : r)));
  };
  const removeTrip = (t) => {
    const msg = t.dispatchId
      ? tr("{c} mashinasi (накладная № {n}) jo'natishdan o'chirilsinmi? Kunni saqlashni unutmang.", { c: t.vehicle || "—", n: t.dispatchNo })
      : tr("{c} mashinasi jo'natishdan o'chirilsinmi?", { c: t.vehicle || "—" });
    if (!window.confirm(msg)) return;
    const ids = new Set(t.lines.map((l) => l.idx));
    updateShips((rows) => rows.filter((_, j) => !ids.has(j)));
  };
  const addLine = (t) => updateShips((rows) => [...rows, { ...emptyShip(), vehicle: t.vehicle, customer: t.customer, resale: !!t.resale }]);
  const orderLabel = (o, pid) => {
    if (!o) return "—";
    const it = o.items?.find((x) => x.productId === pid);
    return `№${o.no} ${show(o.customer)}${it ? " — " + tr("qoldi {n}", { n: fmtN(it.left) }) : ""}`;
  };

  return (
    <div className="trips">
      {trips.length > 0 && (
        <div className="trips-sum">
          <span className="pill">{tr("Mashina")}: <b>{trips.length}</b></span>
          <span className="pill">{tr("Jami")}: <b>{fmtN(total)} {tr("dona")}</b></span>
        </div>
      )}
      {!trips.length && <p className="trips-empty">{tr("Bu kunda jo'natish yo'q.")}</p>}

      {trips.map((t, n) => {
        const done = !!t.dispatchId;
        const editHead = canEdit && !done;
        const orderNames = [...new Set(t.lines.map((l) => l.order).filter(Boolean).map((o) => `№${o.no} ${show(o.customer)}`))].join(", ");
        const sum = t.lines.reduce((s, l) => s + num(l.qty), 0);
        return (
          <section className={`trip${done ? " done" : ""}${t.resale ? " resale" : ""}`} key={t.lines[0].idx}>
            <header className="trip-h">
              <span className="trip-no" aria-hidden="true">{n + 1}</span>
              {editHead ? (
                <input className="trip-plate in" value={t.vehicle} onChange={(e) => setTrip(t, { vehicle: e.target.value })} placeholder="75 X 023 RA" aria-label={tr("Mashina raqami")} />
              ) : (
                <span className="trip-plate">{t.vehicle || tr("raqamsiz")}</span>
              )}
              <div className="trip-to">
                {editHead ? (
                  <input value={t.customer} onChange={(e) => setTrip(t, { customer: e.target.value })} placeholder={tr("Qayerga (ob'ekt)")} aria-label={tr("Qayerga")} />
                ) : (
                  <strong>{t.customer || t.order?.customer || "—"}</strong>
                )}
                {orderNames && <small>{orderNames}</small>}
              </div>
              {!canEdit && t.resale && <span className="trip-badge rs" title={tr("Boshqa zavoddan olingan: buyurtmadan ayiriladi, omborimizga tegmaydi")}>{tr("Prixod")}</span>}
              {canEdit && (
                <label className={`trip-rs no-print${t.resale ? " on" : ""}`} title={tr("Boshqa zavoddan olingan: buyurtmadan ayiriladi, omborimizga tegmaydi")}>
                  <input type="checkbox" checked={!!t.resale} onChange={(e) => setResale(t, e.target.checked)} /> {tr("Prixod")}
                </label>
              )}
              <span className={`trip-badge ${done ? "ok" : "w"}`}>
                {done ? <>✓ {tr("Накладная")} № {t.dispatchNo}</> : tr("Накладная yo'q")}
              </span>
              <div className="trip-acts no-print">
                {done && (
                  <button type="button" className="btn sm" onClick={() => openPdf(`/dispatch-documents/${t.dispatchId}/pdf`).catch((e) => notify(e.message))}>
                    PDF
                  </button>
                )}
                {canEdit && (
                  <button type="button" className={`btn sm${done ? "" : " primary"}`} disabled={!ready || !t.lines.some((l) => l.productId && num(l.qty) > 0)} onClick={() => onNakladnoy(t.key)}>
                    <Icon name={done ? "edit" : "print"} size={14} /> {done ? tr("Qayta tayyorlash") : tr("Накладная tayyorlash")}
                  </button>
                )}
                {canEdit && (
                  <button type="button" className="mp-x" title={tr("Mashinani o'chirish")} aria-label={tr("Mashinani o'chirish")} onClick={() => removeTrip(t)}>
                    ×
                  </button>
                )}
              </div>
            </header>

            <div className="trip-lines">
              {t.lines.map((l) =>
                canEdit && !l.dispatchId ? (
                  <div className="trip-ln edit" key={l.idx}>
                    <select value={l.productId} aria-label={tr("Mahsulot")} onChange={(e) => {
                      const pid = e.target.value;
                      const o = orders.find((x) => x.id === l.orderId);
                      setShipRow(l.idx, { productId: pid, ...(o && !o.items.some((it) => it.productId === pid) && { orderId: "" }) });
                    }}>
                      <option value="">{tr("— mahsulot —")}</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.code}</option>
                      ))}
                    </select>
                    <input className="q" type="number" min="1" step="1" inputMode="numeric" value={l.qty} onChange={(e) => setShipRow(l.idx, { qty: e.target.value })} aria-label={tr("Soni")} placeholder={tr("Soni")} />
                    <select className="o" value={l.orderId || ""} onChange={(e) => setShipRow(l.idx, { orderId: e.target.value })} aria-label={tr("Buyurtma")}>
                      <option value="">{tr("— buyurtmasiz —")}</option>
                      {activeOrders
                        .filter((o) => o.id === l.orderId || !l.productId || o.items.some((it) => it.productId === l.productId))
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {orderLabel(o, l.productId)}
                            {o.contractNo ? ` (${o.contractNo})` : ""}
                          </option>
                        ))}
                    </select>
                    <button type="button" className="mp-x" title={tr("Qatorni o'chirish")} aria-label={tr("Qatorni o'chirish")} onClick={() => updateShips((rows) => rows.filter((_, j) => j !== l.idx))}>
                      ×
                    </button>
                  </div>
                ) : (
                  <div className="trip-ln" key={l.idx}>
                    <span className="code">{prodCode.get(l.productId) || "—"}</span>
                    <span className="q">{fmtN(num(l.qty))}</span>
                    <span className="o">{orderLabel(l.order, l.productId)}</span>
                  </div>
                )
              )}
            </div>
            <footer className="trip-f">
              {canEdit && !done ? (
                <button type="button" className="btn sm ghost no-print" onClick={() => addLine(t)}>
                  <Icon name="plus" size={14} /> {tr("Mahsulot")}
                </button>
              ) : (
                <span>{tr("{n} mahsulot", { n: t.lines.length })}</span>
              )}
              <b>{fmtN(sum)} {tr("dona")}</b>
            </footer>
          </section>
        );
      })}

      {canEdit && (
        <div className="no-print">
          <button type="button" className="trips-add" disabled={!ready} onClick={() => onNakladnoy(NEW_TRIP)}>
            <Icon name="plus" size={16} /> {tr("Yangi mashina — накладная yozish")}
            <small>{tr("mahsulotlar jo'natishga o'zi qo'shiladi")}</small>
          </button>
          <p className="trips-foot">
            {tr("Накладнаясиз yozish kerakmi?")}{" "}
            <button type="button" className="linkbtn" onClick={() => updateShips((rows) => [...rows, emptyShip()])}>
              {tr("Qo'lda mashina qo'shish")}
            </button>
          </p>
        </div>
      )}
    </div>
  );
}
