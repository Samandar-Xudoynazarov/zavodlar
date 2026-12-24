"use client";
import "./hr-redesign.css"; // oy kartochkalari ko'rinishi tabellar arxivi bilan bir xil
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, apiUrl, getFactory, getToken } from "@/lib/api";
import { today } from "@/lib/calc";
import { tr } from "@/lib/i18n";
import { useUser } from "@/lib/role";
import { deliverBlob } from "@/lib/share";
import Icon from "./Icon";

const MONTHS = ["Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun", "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr"];
const MAX = 10 * 1024 * 1024;
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const okFile = (f) => !!f && f.size > 0 && f.size <= MAX && (/^(application\/pdf|image\/(jpeg|png))$/.test(f.type) || (!f.type && /\.(pdf|jpe?g|png)$/i.test(f.name)));
const nextMonth = (m) => (m.slice(5) === "12" ? `${+m.slice(0, 4) + 1}-01` : `${m.slice(0, 5)}${String(+m.slice(5) + 1).padStart(2, "0")}`);
const about = (f) => `${size(f.sizeBytes)} · ${String(f.uploadedAt).slice(0, 10)}${f.uploadedBy?.name ? ` · ${f.uploadedBy.name}` : ""}`;

/** Imzolangan kalkulyatsiyalar: yil → 12 oy, har oyga bir nechta skaner */
export default function CostSignedArchive({ notify }) {
  const { canEdit, user } = useUser();
  const current = today().slice(0, 7);
  const last = nextMonth(current); // yangi oy kalkulyatsiyasi oldindan yuklanishi mumkin
  const [files, setFiles] = useState(null);
  const [error, setError] = useState("");
  const [year, setYear] = useState(current.slice(0, 4));
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState(null); // { month, file, title }
  const [preview, setPreview] = useState(null); // { file, blob, url }
  const [over, setOver] = useState("");
  const gen = useRef(0);

  const load = useCallback(async () => {
    const id = ++gen.current;
    try {
      const list = await api("/cost-signed");
      if (id === gen.current) {
        setFiles(list);
        setError("");
      }
    } catch (e) {
      if (id === gen.current) setError(e.message);
    }
  }, []);
  useEffect(() => {
    setFiles(null);
    load();
    return () => {
      gen.current++;
    };
  }, [load, user?.factory?.id]);
  useEffect(() => () => preview && URL.revokeObjectURL(preview.url), [preview]);
  useEffect(() => {
    if (!preview && !upload) return;
    const key = (e) => {
      if (e.key !== "Escape") return;
      setPreview(null);
      setUpload(null);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [preview, upload]);

  async function run(fn) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify?.(e.message);
    } finally {
      setBusy(false);
    }
  }
  const open = (f) =>
    run(async () => {
      const blob = new Blob([await (await api(`/cost-signed/${f.id}`, { raw: true })).blob()], { type: f.mime });
      setPreview({ file: f, blob, url: URL.createObjectURL(blob) });
    });
  const remove = (f) =>
    run(async () => {
      if (!window.confirm(`${tr("Faylni o'chirasizmi?")}\n${f.title || f.name}`)) return;
      await api(`/cost-signed/${f.id}`, { method: "DELETE" });
      setPreview(null);
      await load();
      notify?.("O'chirildi");
    });
  function start(month, file = null) {
    if (!canEdit || month > last) return;
    if (file && !okFile(file)) return notify?.("PDF, JPG yoki PNG fayl yuklang (10 MB gacha)");
    setUpload({ month, file, title: "" });
  }
  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const { month, file, title } = upload;
      if (!okFile(file)) throw new Error("PDF, JPG yoki PNG fayl yuklang (10 MB gacha)");
      const res = await fetch(apiUrl("/cost-signed?" + new URLSearchParams({ month, title, name: file.name })), {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", Authorization: `Bearer ${getToken()}`, ...(getFactory() && { "X-Factory": getFactory() }) },
        body: file,
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Fayl yuklanmadi");
      setUpload(null);
      setYear(month.slice(0, 4));
      await load();
      notify?.("Saqlandi");
    });
  };

  const monthLabel = (m) => `${tr(MONTHS[+m.slice(5) - 1])} ${m.slice(0, 4)}`;
  const years = [...new Set([last.slice(0, 4), current.slice(0, 4), String(+current.slice(0, 4) - 1), ...(files || []).map((f) => f.month.slice(0, 4))])].sort().reverse();
  return (
    <div aria-busy={busy}>
      <p className="hint">{tr("Kalkulyatsiyani PDF qilib chiqaring, direktor va PTO imzolagach, skanerini shu oyga yuklang. Har oyning nusxasi alohida saqlanadi.")}</p>
      {error && (
        <p className="err">
          {tr(error)} <button type="button" className="btn sm" onClick={load}>{tr("Qayta yuklash")}</button>
        </p>
      )}
      {!files && !error && <p>{tr("Yuklanmoqda…")}</p>}
      {files && (
        <>
          <div className="hrx-chips" role="group" aria-label={tr("Yil")} style={{ margin: "10px 0 12px" }}>
            {years.map((y) => (
              <button key={y} type="button" className="hrx-chip" aria-pressed={year === y} onClick={() => setYear(y)}>
                {y} · {files.filter((f) => f.month.startsWith(y)).length}
              </button>
            ))}
          </div>
          <div className="hrx-months">
            {MONTHS.map((label, i) => {
              const month = `${year}-${String(i + 1).padStart(2, "0")}`;
              const list = files.filter((f) => f.month === month);
              const future = month > last;
              const can = canEdit && !future;
              return (
                <article
                  key={month}
                  className={`hrx-card hrx-month ${future ? "fut" : list.length ? "app" : ""}`}
                  onDragOver={(e) => { if (can) { e.preventDefault(); setOver(month); } }}
                  onDragLeave={() => setOver((o) => (o === month ? "" : o))}
                  onDrop={(e) => { if (can) { e.preventDefault(); setOver(""); start(month, e.dataTransfer.files?.[0] || null); } }}
                >
                  <div className="mh">
                    <b>{tr(label)}</b>
                    {future ? <span className="hrx-pill">{tr("Hali kelmagan")}</span> : list.length ? <span className="hrx-pill ok">{tr("Imzolangan")} · {list.length}</span> : <span className="hrx-pill">{tr("Yuklanmagan")}</span>}
                  </div>
                  {list.map((f) => (
                    <button key={f.id} type="button" className="hrx-file" disabled={busy} onClick={() => open(f)} title={tr("Ko'rish")}>
                      <i className="hrx-pdf" aria-hidden="true">{f.mime === "application/pdf" ? "PDF" : "IMG"}</i>
                      <span>{f.title || f.name}<small>{about(f)}</small></span>
                    </button>
                  ))}
                  {can && (
                    <button type="button" className={`hrx-drop${over === month ? " over" : ""}`} disabled={busy} onClick={() => start(month)}>
                      <Icon name="upload" size={15} /> {tr("Fayl yuklash yoki shu yerga tashlang")}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
      {preview && createPortal(
        <div className="hrx-modal" role="dialog" aria-modal="true" aria-label={preview.file.title || preview.file.name} onClick={(e) => e.target === e.currentTarget && setPreview(null)}>
          <div className="hrx-card">
            <div className="mh">
              <div><b>{monthLabel(preview.file.month)}</b> · {preview.file.title || preview.file.name}<div className="hint">{about(preview.file)}</div></div>
              <div className="acts">
                <button type="button" className="btn primary" onClick={() => run(() => deliverBlob(preview.blob, preview.file.name, preview.file.mime))}><Icon name="download" /> {tr("Yuklab olish")}</button>
                {canEdit && <button type="button" className="btn" disabled={busy} onClick={() => remove(preview.file)}><Icon name="trash" /> {tr("O'chirish")}</button>}
                <button type="button" className="btn" autoFocus onClick={() => setPreview(null)}>{tr("Yopish")}</button>
              </div>
            </div>
            {preview.file.mime === "application/pdf"
              ? <iframe src={preview.url} title={preview.file.title || preview.file.name} />
              : <div style={{ flex: 1, minHeight: 0, overflow: "auto", textAlign: "center" }}><img src={preview.url} alt={preview.file.title || preview.file.name} style={{ maxWidth: "100%" }} /></div>}
          </div>
        </div>, document.body)}
      {upload && createPortal(
        <div className="hrx-modal" role="dialog" aria-modal="true" aria-label={tr("Imzolangan kalkulyatsiyani yuklash")} onClick={(e) => e.target === e.currentTarget && setUpload(null)}>
          <form className="hrx-card hrx-upload" style={{ width: "min(520px,100%)" }} onSubmit={save}>
            <b>{tr("Imzolangan kalkulyatsiyani yuklash")} · {monthLabel(upload.month)}</b>
            <label>
              {tr("Fayl (PDF, JPG, PNG — 10 MB gacha)")}
              <input type="file" accept="application/pdf,image/jpeg,image/png,.pdf" required={!upload.file} onChange={(e) => { const file = e.target.files?.[0] || null; setUpload((u) => ({ ...u, file })); }} />
              {upload.file && <small>{upload.file.name} · {size(upload.file.size)}</small>}
            </label>
            <label>
              {tr("Izoh (ixtiyoriy)")}
              <input value={upload.title} maxLength={200} placeholder={tr("Masalan: Fundament Ф4-2")} onChange={(e) => { const title = e.target.value; setUpload((u) => ({ ...u, title })); }} />
            </label>
            <div className="acts">
              <button className="btn primary" disabled={busy || !upload.file}><Icon name="upload" /> {tr("Saqlash")}</button>
              <button type="button" className="btn" onClick={() => setUpload(null)}>{tr("Bekor qilish")}</button>
            </div>
          </form>
        </div>, document.body)}
    </div>
  );
}
