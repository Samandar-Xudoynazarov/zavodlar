"use client";
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';

// Ismi topilmagan Face ID odamlarini xodimlarga bir marta bog'lash. Keyin raqami bo'yicha o'zi taniladi.
export default function HrFaceLinks({ version, onSaved }) {
  const t = useT(), [data, setData] = useState(null), [picked, setPicked] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api('/hr/face-links').then((d) => { if (live) { setData(d); setPicked({}); setError(''); } }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [version]);
  if (error && !data) return <p role="alert" className="err">{t(error)}</p>;
  if (!data || !(data.unknown.length + data.links.length)) return null;
  const value = (p) => picked[p.personNo] ?? p.employeeId ?? p.suggestedId ?? '';
  const changed = [...data.unknown, ...data.links].filter((p) => value(p) !== (p.employeeId || ''));
  const save = async () => {
    setBusy(true); setError('');
    try { await api('/hr/face-links', { method: 'PUT', body: { links: changed.map((p) => ({ personNo: p.personNo, employeeId: value(p) || null })) } }); onSaved(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const table = (list) => <div className="tbl-wrap"><table>
    <thead><tr><th>{t('Face ID’dagi ism')}</th><th>{t('Face ID raqami')}</th><th>{t('Xodim')}</th></tr></thead>
    <tbody>{list.map((p) => <tr key={p.personNo}><td>{p.name || '—'}</td><td>{p.personNo}</td><td>
      <select aria-label={`${t('Xodim')}: ${p.name || p.personNo}`} value={value(p)} disabled={busy} onChange={(e) => setPicked({ ...picked, [p.personNo]: e.target.value })}>
        <option value="">{t('Tanlanmagan')}</option>{data.employees.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.code}</option>)}
      </select>
      {p.suggestedId && value(p) === p.suggestedId && <span className="hrx-pill warn">{t('Taxmin, tekshiring')}</span>}
    </td></tr>)}</tbody></table></div>;
  return <section className="hr-card" aria-label={t('Face ID odamlarini xodimlarga bog‘lash')}>
    {data.unknown.length > 0 && <><h3>{t('Xodimga bog‘lanmagan')}: {data.unknown.length}</h3>
      <p className="hint">{t('Har bir odamga xodimni bir marta tanlang. Keyin u Face ID raqami bo‘yicha taniladi, ismi boshqacha yozilgan bo‘lsa ham.')}</p>{table(data.unknown)}</>}
    {data.links.length > 0 && <details><summary>{t('Bog‘langanlar')}: {data.links.length}</summary>{table(data.links)}</details>}
    {error && <p role="alert" className="err">{t(error)}</p>}
    {changed.length > 0 && <button className="btn primary" disabled={busy} onClick={save}>{t('Bog‘lanishni saqlash')}: {changed.length}</button>}
  </section>;
}
