"use client";
import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { readFaceExcel } from '@/lib/face-excel';

// Face ID bazasidan olingan Excel: avval tekshiruv, keyin qo'shish. Shu fayl qayta yuklansa, yozuvlar takrorlanmaydi.
export default function HrFaceImport({ onDone }) {
  const t = useT(), input = useRef(null);
  const [rows, setRows] = useState(null), [info, setInfo] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const send = (list, commit) => api('/hr/face-events/import', { method: 'POST', body: { rows: list, commit } });
  const run = async (fn) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setInfo(null); setError(e.message); } finally { setBusy(false); } };
  const pick = (file) => file && run(async () => {
    setInfo(null);
    if (file.size > 5 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.xlsx')) throw new Error('XLSX fayl tanlang (5 MB gacha)');
    const list = await readFaceExcel(await file.arrayBuffer());
    setRows(list);
    setInfo(await send(list, false));
  }).then(() => { if (input.current) input.current.value = ''; });
  const commit = () => run(async () => { const d = await send(rows, true); setInfo({ ...d, done: true }); onDone(d.to); });
  return <>
    <label className="btn">{t(busy ? 'Tayyorlanmoqda…' : 'Excel’dan qo‘shish')}<input ref={input} type="file" accept=".xlsx" hidden disabled={busy} onChange={(e) => pick(e.target.files?.[0])} /></label>
    {error && <p role="alert" className="err">{t(error)}</p>}
    {info && <div className="hr-card" role="status" style={{ flexBasis: '100%' }}>
      <p>{info.from === info.to ? info.from : `${info.from} – ${info.to}`} · {t('Xodimlar')}: {info.people} · {t('Yangi yozuvlar')}: {info.added} · {t('Oldin qo‘shilgan')}: {info.existing}{info.done && <> · {t('Tabelga yozilgan kunlar')}: {info.filled}</>}</p>
      {info.unknown.length > 0 && <p className="hint">{t('Bunday ismli xodim topilmadi')}: {info.unknown.join(', ')}</p>}
      {info.done ? <p><b>{t('Yozuvlar qo‘shildi')}</b></p> : info.added ? <button className="btn primary" disabled={busy} onClick={commit}>{t('Yozuvlarni qo‘shish')}</button> : <p>{t('Bu fayldagi yozuvlar allaqachon bor')}</p>}
    </div>}
  </>;
}
