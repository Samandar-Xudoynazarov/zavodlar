"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { tr } from "@/lib/i18n";
import { costSign, costSignDefaults } from "@/lib/cost-sign";

const FIELDS = [
  ["company", "Korxona nomi"],
  ["ptoTitle", "Birinchi imzo: lavozim"],
  ["pto", "Birinchi imzo: ism-familiya"],
  ["accTitle", "Ikkinchi imzo: lavozim"],
  ["acc", "Ikkinchi imzo: ism-familiya"],
  ["directorTitle", "Uchinchi imzo (muhr bilan): lavozim"],
  ["director", "Uchinchi imzo (muhr bilan): ism-familiya"],
];

/** Kalkulyatsiya PDF tepasidagi va tagidagi imzolar */
export default function CostSignDialog({ open, onClose, settings, notify, onSaved }) {
  const ref = useRef(null);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) {
      setForm(costSign(settings));
      d.showModal();
    }
    if (!open && d?.open) d.close();
  }, [open, settings]);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      // rekvizitlardagi bilan bir xil bo'lsa saqlanmaydi: rekvizit o'zgarsa, PDF ham yangilanadi
      const base = costSignDefaults(settings);
      const body = Object.fromEntries(FIELDS.map(([k]) => [k, (form[k] || "").trim()]).filter(([k, v]) => v && v !== base[k]));
      await api("/settings", { method: "PUT", body: { costSign: body } });
      await onSaved?.();
      notify?.("Saqlandi");
      onClose();
    } catch (err) {
      notify?.(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={ref} onClose={onClose}>
      <form onSubmit={save}>
        <h3>{tr("Kalkulyatsiya imzolari")}</h3>
        <p className="hint">{tr("PDF va chop etishda tepada korxona nomi, tagida imzolar va direktor muhri uchun joy chiqadi. Bo'sh qoldirilsa, zavod rekvizitlaridan olinadi.")}</p>
        <div className="form-grid">
        {FIELDS.map(([k, label]) => (
          <label className="field" key={k} style={k === "company" ? { gridColumn: "1/-1" } : undefined}>
            {tr(label)}
            <input maxLength={120} value={form[k] || ""} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
          </label>
        ))}
        </div>
        <div className="dlg-actions">
          <button type="button" className="btn" onClick={onClose}>{tr("Bekor qilish")}</button>
          <button className="btn primary" disabled={busy}>{tr(busy ? "Saqlanmoqda…" : "Saqlash")}</button>
        </div>
      </form>
    </dialog>
  );
}
