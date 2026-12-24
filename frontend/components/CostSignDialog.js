"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { tr } from "@/lib/i18n";
import { costSign, costSignDefaults } from "@/lib/cost-sign";

const FIELDS = [
  ["company", "Korxona nomi"],
  ["directorTitle", "Tasdiqlovchi lavozimi"],
  ["director", "Direktor (ism-familiya)"],
  ["ptoTitle", "Pastdagi imzo lavozimi"],
  ["pto", "Pastda imzo qo'yuvchi (ism-familiya)"],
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
        <p className="hint">{tr("PDF va chop etishda tepada direktor tasdig'i, tagida PTO imzosi uchun joy chiqadi. Bo'sh qoldirilsa, zavod rekvizitlaridan olinadi.")}</p>
        {FIELDS.map(([k, label]) => (
          <label className="field" key={k} style={{ marginBottom: 8 }}>
            {tr(label)}
            <input maxLength={120} value={form[k] || ""} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
          </label>
        ))}
        <div className="dlg-actions">
          <button type="button" className="btn" onClick={onClose}>{tr("Bekor qilish")}</button>
          <button className="btn primary" disabled={busy}>{tr(busy ? "Saqlanmoqda…" : "Saqlash")}</button>
        </div>
      </form>
    </dialog>
  );
}
