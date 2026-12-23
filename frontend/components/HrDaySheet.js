"use client";
import { useEffect, useRef } from 'react';
import { show, useT } from '@/lib/i18n';
import { fmtN, today } from '@/lib/calc';
import { emptyAttendance, updateAttendance } from '@/lib/attendance';
import { DAY_STATUS, daysIn, dateOf, employedOn } from '@/lib/hr-ui';
import HrAttendanceFields from './HrAttendanceFields';
import { FACE_STATUS, faceTime } from './HrFaceDay';
import Icon from './Icon';

const WEEK = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];

/** Kunlik tabel: tepada oy kunlari tasmasi, pastda bo'limlar bo'yicha xodimlar. O'zgarishlar HrTab'da saqlanadi. */
export default function HrDaySheet({ employees, doc, month, day, edits, shiftCount, editable, busy, dirty, face, onDay, onToday, onChange, onSave, onDiscard }) {
  const t = useT(), strip = useRef(null), now = today(), date = dateOf(month, day);
  const wd = (d) => new Date(dateOf(month, d) + 'T00:00:00Z').getUTCDay();
  const rest = (d) => !doc.workDays.includes(wd(d)) || doc.holidays.includes(dateOf(month, d));
  const state = (d) => {
    const list = employees.filter((e) => employedOn(e, dateOf(month, d))), marked = list.filter((e) => doc.attendance[e.id]?.[d]?.status).length;
    if (marked && marked === list.length) return 'full';
    if (rest(d) || dateOf(month, d) > now || !list.length) return marked ? 'part' : '';
    return marked ? 'part' : 'miss';
  };
  const STATE = { full: 'To‘liq belgilangan', part: 'Qisman belgilangan', miss: 'Belgilanmagan' };
  useEffect(() => { // tor ekranda tanlangan kun ko'rinib tursin
    const box = strip.current, on = box?.querySelector('[aria-pressed=true]');
    if (on) box.scrollLeft += on.getBoundingClientRect().left - box.getBoundingClientRect().left - box.clientWidth / 2;
  }, [day, month]);

  const present = employees.filter((e) => employedOn(e, date)), groups = [], counts = {};
  for (const e of present) {
    const name = e.department || '', v = edits[e.id] || doc.attendance[e.id]?.[day] || emptyAttendance(shiftCount);
    let g = groups.find((x) => x.name === name);
    if (!g) groups.push(g = { name, rows: [] });
    g.rows.push({ e, v });
    counts[v.status || 'none'] = (counts[v.status || 'none'] || 0) + 1;
  }
  const passes = new Map((face || []).filter((p) => p.employeeId).map((p) => [p.employeeId, p]));

  return <>
    <div className="hrt-strip" ref={strip} role="group" aria-label={t('Sana')} style={{ '--n': daysIn(month) }}>
      {Array.from({ length: daysIn(month) }, (_, i) => i + 1).map((d) => { const s = state(d), label = `${String(d).padStart(2, '0')}.${month.slice(5)}${s ? ' · ' + t(STATE[s]) : ''}`; return <button key={d} type="button" className={`${s}${rest(d) ? ' rest' : ''}${dateOf(month, d) === now ? ' today' : ''}`} aria-pressed={d === day} aria-label={label} title={label} disabled={busy} onClick={() => onDay(d)}>
        <small>{t(WEEK[wd(d)])}</small><b>{d}</b><i aria-hidden="true" />
      </button>; })}
    </div>
    <div className="hrt-dayhead">
      <h3>{String(day).padStart(2, '0')}.{month.slice(5)}.{month.slice(0, 4)}</h3>
      {date !== now && <button className="btn sm" disabled={busy} onClick={onToday}>{t('Bugun')}</button>}
      {['work', 'trip', 'leave', 'sick', 'absent', 'off'].filter((k) => counts[k]).map((k) => <span key={k}>{t(DAY_STATUS[k][0])} <b>{counts[k]}</b></span>)}
      {counts.none > 0 && <span className="miss">{t('Belgilanmagan')} <b>{counts.none}</b></span>}
    </div>
    {present.length > 0 ? <div className={`hrt-list${face ? ' face' : ''}`}>
      <div className="hrt-row head" aria-hidden="true"><span>{t('Xodim')}</span>{face && <span>Face ID</span>}<span className="hrt-fields"><span>{t('Holat')}</span><span>{t('Soat')}</span><span>{t('Smena vaqti')}</span></span></div>
      {groups.map((g) => <section key={'g' + g.name} aria-label={g.name ? show(g.name) : t('Bo‘limsiz')}>
        <h4 className="hrt-group">{g.name ? show(g.name) : t('Bo‘limsiz')}<span>{g.rows.length} {t('xodim')} · {fmtN(g.rows.reduce((a, r) => a + (+r.v.hours || 0), 0), 2)} {t('soat')}</span></h4>
        {g.rows.map(({ e, v }) => { const p = passes.get(e.id), st = p && FACE_STATUS[p.status]; return <div key={e.id} className={`hrt-row${edits[e.id] ? ' changed' : ''}`}>
          <div className="hrt-name"><b>{show(e.name)}</b><small>{[e.code, show(e.position)].filter(Boolean).join(' · ')}</small></div>
          {face && <div className="hrt-face" title={st ? t(st[0]) : undefined}>{p ? <>{faceTime(p.firstAt)} – {p.lastAt ? faceTime(p.lastAt) : ''}{st?.[1] === 'warn' && <small className="warn">{t(st[0])}</small>}</> : '—'}</div>}
          <HrAttendanceFields compact value={v} disabled={!editable} label={e.name} onChange={(key, value) => onChange(e.id, updateAttendance(v, key, value))} />
        </div>; })}
      </section>)}
    </div> : <p className="empty">{t('Xodimlar hali kiritilmagan')}</p>}
    {dirty && <div className="hrt-save hr-no-print" role="status"><span>{t('Saqlanmagan o‘zgarishlar')}: {Object.keys(edits).length}</span>
      <button className="btn" disabled={busy} onClick={onDiscard}>{t('Bekor qilish')}</button>
      <button className="btn primary" disabled={!editable} onClick={onSave}><Icon name="save" />{t('Tabelni saqlash')}</button></div>}
  </>;
}
