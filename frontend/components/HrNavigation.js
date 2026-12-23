"use client";
import { useEffect, useRef } from 'react';
import { useT } from '@/lib/i18n';
import Icon from './Icon';
import './hr-redesign.css';

// Kadrlar menyusi: hech bir bo'lim ochiladigan ro'yxatda yashirinmaydi — hammasi ko'rinadi. Guruhlar oraliq bilan ajraladi;
// telefonda menyu bitta qatorda yonga suriladi.
// Guruhga kirmay qolgan bo'lim (yangi qo'shilsa) oxirgi guruhga tushadi.
const GROUPS = [
  ['Odamlar', ['overview', 'employees', 'staff']],
  ['Vaqt', ['time', 'leaves', 'shifts']],
  ['Hujjatlar', ['orders', 'reminders', 'documents', 'equipment', 'archive']],
  ['Oylik va hisobot', ['payroll', 'payments', 'reports']],
];
const SHORT = { overview: 'Nazorat', archive: 'Hujjatlar markazi', reminders: 'Muddatlar', documents: 'Hujjat muddatlari' };

export default function HrNavigation({ view, onChange, tabs, onRefresh, busy }) {
  const t = useT(), known = new Set(GROUPS.flatMap(([, ids]) => ids)), nav = useRef(null);
  const groups = GROUPS.map(([title, ids], i) => [title, [...ids.map((id) => tabs.find(([k]) => k === id)), ...(i === GROUPS.length - 1 ? tabs.filter(([k]) => !known.has(k)) : [])].filter(Boolean)]).filter(([, list]) => list.length);
  useEffect(() => { // telefonda tanlangan bo'lim ko'rinib tursin
    const box = nav.current, on = box?.querySelector('[aria-current=page]');
    if (on) box.scrollLeft += on.getBoundingClientRect().left - box.getBoundingClientRect().left - 24;
  }, [view]);
  return <div className="hrx-navbar hr-no-print">
    <nav className="hrx-nav" ref={nav} aria-label={t('Kadrlar bo‘limi')}>
      {groups.map(([title, list]) => <div className="hrx-group" role="group" aria-label={t(title)} key={title}>
        {list.map(([id, label]) => <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => view !== id && onChange(id)}>{t(SHORT[id] || label)}</button>)}
      </div>)}
    </nav>
    <div className="hrx-navtools">
      <a className="btn" href="/help/kadrlar-qollanma.pdf" target="_blank" rel="noreferrer" title={t('PDF qo‘llanma')}><Icon name="acct" /><span>{t('PDF qo‘llanma')}</span></a>
      {onRefresh && <button className="btn" disabled={busy} onClick={onRefresh} aria-label={t('Qayta yuklash')} title={t('Qayta yuklash')}><Icon name="moves" /></button>}
    </div>
  </div>;
}
