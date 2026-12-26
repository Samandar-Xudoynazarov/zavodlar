"use client";
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { fmtN, today } from '@/lib/calc';
import HrFaceImport from './HrFaceImport';
import HrFaceLinks from './HrFaceLinks';
import HrFaceModes from './HrFaceModes';

// Face ID terminalidan kelgan keldi-ketdi: kim qachon o'tgani va tabelga yozilgan-yozilmagani
export const FACE_STATUS = {
  filled: ['Tabelga yozildi', 'ok'],
  manual: ['Tabel qo‘lda kiritilgan'],
  today: ['Kun tugagach hisoblanadi'],
  waiting: ['Tabelga hali yozilmagan'],
  one: ['Bir marta o‘tgan, soatni qo‘lda kiriting', 'warn'],
  night: ['Tungi smenaga o‘xshaydi, soatni qo‘lda kiriting', 'warn'],
  unknown: ['Bunday ismli xodim topilmadi', 'warn'],
};
export const faceTime = (v) => (v ? new Date(v).toLocaleTimeString('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit' }) : '—');

export default function HrFaceDay({ initialDate, canImport, canSetModes, onEmployees }) {
  const t = useT();
  const [date, setDate] = useState(() => initialDate || today()), [data, setData] = useState(null), [error, setError] = useState(''), [loads, setLoads] = useState(0);
  useEffect(() => {
    if (!date) return;
    let live = true;
    api(`/hr/face-events?date=${date}`).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [date, loads]);
  if (!error && !data?.enabled && !canImport) return null; // bu zavodda Face ID hali ishlatilmagan
  const people = data?.date === date ? data.people : [];
  return <section className="hr-no-print" aria-label={t('Face ID keldi-ketdi')}>
    <div className="hr-toolbar"><label>{t('Sana')}<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>{canImport && <HrFaceImport onDone={(to) => { setDate(to); setLoads((n) => n + 1); }} />}</div>
    {canImport && <HrFaceLinks version={loads} onSaved={() => setLoads((n) => n + 1)} />}
    {canSetModes && <HrFaceModes onEmployees={onEmployees} onSaved={() => setLoads((n) => n + 1)} />}
    {error ? <p role="alert" className="err">{error}</p> : !people.length ? <p className="hint">{t('Bu kunda yozuv yo‘q')}</p> : <div className="tbl-wrap"><table>
      <thead><tr><th>{t('Xodim')}</th><th>{t('Keldi')}</th><th>{t('Ketdi')}</th><th className="r">{t('Soat')}</th><th>{t('Holat')}</th></tr></thead>
      <tbody>{people.map((p) => { const [label, tone] = FACE_STATUS[p.status] || FACE_STATUS.waiting; return <tr key={p.employeeId || p.personNo}>
        <td>{p.name || p.personNo}</td><td>{faceTime(p.firstAt)}</td><td>{faceTime(p.lastAt)}</td><td className="r">{p.hours === null ? '—' : fmtN(p.hours)}</td>
        <td><span className={`hrx-pill ${tone || ''}`}>{t(label)}</span></td></tr>; })}</tbody>
    </table></div>}
    <p className="hint">{t('Soat birinchi va oxirgi o‘tishdan hisoblanadi, yarim soatgacha yaxlitlanadi. Tushlik ayriladi: ishlab chiqarish bo‘limida 11:30–12:30, qolganlarda 12:00–13:00.')}</p>
  </section>;
}
