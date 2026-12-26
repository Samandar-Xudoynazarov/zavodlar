"use client";
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { show, useT } from '@/lib/i18n';
import { ATTENDANCE_MODES } from '@/lib/attendance';

// Har bir xodimning davomat rejimi. Lavozim qatoridagi tanlov shu lavozimdagi hammaga qo'llanadi.
export default function HrFaceModes({ onSaved, onEmployees }) {
  const t = useT();
  const [open, setOpen] = useState(false), [list, setList] = useState(null), [picked, setPicked] = useState({}), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const load = () => api('/hr/employees').then((d) => { onEmployees(d); setList(d.filter((e) => !e.endDate)); setPicked({}); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => { if (open && !list) load(); }, [open, list]);
  const mode = (e) => picked[e.id]?.mode ?? e.attendanceMode, start = (e) => picked[e.id]?.workStart ?? e.workStart;
  const set = (group, v) => setPicked((p) => ({ ...p, ...Object.fromEntries(group.map((e) => [e.id, { ...p[e.id], ...v }])) }));
  const changed = (list || []).filter((e) => mode(e) !== e.attendanceMode || start(e) !== e.workStart);
  const time = (group, label) => { const v = start(group[0]), on = group.some((e) => mode(e) === 'hours'); return on && <input type="time" aria-label={`${t('Ish boshlanishi')}: ${label}`} value={group.every((e) => start(e) === v) ? v : ''} disabled={busy} onChange={(e) => set(group, { workStart: e.target.value })} />; };
  const groups = Object.entries((list || []).reduce((o, e) => { (o[e.position || ''] ||= []).push(e); return o; }, {})).sort(([a], [b]) => a.localeCompare(b));
  const options = Object.entries(ATTENDANCE_MODES).map(([k, [label]]) => <option key={k} value={k}>{t(label)}</option>);
  const save = async () => {
    setBusy(true); setError('');
    try { await api('/hr/attendance-modes', { method: 'PUT', body: { changes: changed.map((e) => ({ employeeId: e.id, mode: mode(e), workStart: start(e) })) } }); await load(); onSaved(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return <details className="hr-card" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{t('Xodimlarning davomat rejimi')}</summary>
    {Object.values(ATTENDANCE_MODES).map(([label, hint]) => <p className="hint" key={label}><b>{t(label)}</b>: {t(hint)}</p>)}
    <p className="hint">{t('Rejim o‘zgarsa, tasdiqlanmagan oydagi oxirgi 31 kun Face ID bo‘yicha qayta hisoblanadi. Qo‘lda kiritilgan kunlar o‘zgarmaydi.')}</p>
    <p className="hint">{t('Ish boshlanishi yozilsa, undan oldin kelgani soatga kirmaydi. Bo‘sh bo‘lsa, kelgan vaqtidan hisoblanadi.')}</p>
    {list && <div className="tbl-wrap"><table><thead><tr><th>{t('Xodim')}</th><th>{t('Davomat rejimi')}</th><th>{t('Ish boshlanishi')}</th></tr></thead>
      {groups.map(([position, group]) => { const same = group.every((e) => mode(e) === mode(group[0])), name = position ? show(position) : t('Lavozimi yozilmagan'); return <tbody key={position}>
        {group.length > 1 && <tr><td><b>{name}</b> · {group.length}</td><td><select aria-label={name} value={same ? mode(group[0]) : ''} disabled={busy} onChange={(e) => e.target.value && set(group, { mode: e.target.value })}>{!same && <option value="">{t('Har xil')}</option>}{options}</select></td><td>{time(group, name)}</td></tr>}
        {group.map((e) => <tr key={e.id}><td>{show(e.name)}{group.length === 1 && <div className="hint">{name}</div>}</td><td><select aria-label={e.name} value={mode(e)} disabled={busy} onChange={(x) => set([e], { mode: x.target.value })}>{options}</select></td><td>{time([e], e.name)}</td></tr>)}
      </tbody>; })}</table></div>}
    {error && <p role="alert" className="err">{t(error)}</p>}
    {changed.length > 0 && <button className="btn primary" disabled={busy} onClick={save}>{t('Rejimni saqlash')}: {changed.length}</button>}
  </details>;
}
