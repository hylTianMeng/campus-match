import { useId, useState } from 'react';
import type { RoleInput } from '../types';

type Options = { grades: string[]; schools: string[] };

export function RestrictionEditor({ role, options, disabled, update }: {
  role: RoleInput; options: Options; disabled: boolean; update: (patch: Partial<RoleInput>) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const grades = role.grades ?? [];
  const schools = role.schools ?? [];
  function toggle(field: keyof Options, value: string) {
    const selected = role[field] ?? [];
    if (field === 'schools') {
      update({ schools: selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value] });
      return;
    }
    update({ [field]: options[field].filter(item => item === value ? !selected.includes(item) : selected.includes(item)) });
  }
  const matches = options.schools.filter(school => school.includes(query.trim()));
  return <fieldset aria-label="申请限制" disabled={disabled} className="role-restrictions">
    <div className="between"><strong>☷　申请限制</strong><small>选填 · 默认不限</small></div>
    <p>年级限制</p>
    <div className="restriction-chips">
      <button type="button" aria-pressed={!grades.length} onClick={() => update({grades: []})}>不限</button>
      {options.grades.map(grade => <button type="button" key={grade} aria-pressed={grades.includes(grade)} onClick={() => toggle('grades', grade)}>{grade}</button>)}
    </div>
    <div className="between school-heading"><span>学院限制</span><small>已选 {schools.length} 个学院或书院</small></div>
    <div className="school-picker">
      <div className="school-selection">
        {schools.map(school => <button key={school} type="button" aria-label={'移除' + school} onClick={() => toggle('schools', school)}>{school}　×</button>)}
        <button type="button" className="school-toggle" aria-label="选择学院或书院" aria-expanded={open} onClick={() => setOpen(!open)}>
          {!schools.length && <span>不限学院</span>}<span aria-hidden="true">{open ? '⌃' : '⌄'}</span>
        </button>
      </div>
      {open && <div className="school-panel">
        <input aria-label="搜索学院或书院" placeholder="搜索学院或书院…" value={query} onChange={e => setQuery(e.target.value)} />
        <div className="school-options">{matches.map(school => <label key={school}>
          <input type="checkbox" checked={schools.includes(school)} onChange={() => toggle('schools', school)} />{school}
        </label>)}
          {!matches.length && <p>没有匹配的学院或书院</p>}
        </div>
        <div className="between school-footer"><small>已选择 {schools.length} / {options.schools.length}</small>
          <button type="button" className="btn" onClick={() => { setOpen(false); setQuery(''); }}>完成</button>
        </div>
      </div>}
    </div>
  </fieldset>;
}

export function SchoolBadges({ schools }: { schools: string[] }) {
  const id = useId();
  const anchor = '--school-list-' + id.replace(/[^a-zA-Z0-9_-]/g, '');
  return <div className="restriction-chips school-badges">
    <span>{schools.length ? '限招学院' : '不限学院'}</span>
    {schools.slice(0, 2).map(school => <span className="badge" key={school}>{school}</span>)}
    {schools.length > 2 && <>
      <button type="button" className="school-list-trigger" popoverTarget={id} style={{ anchorName: anchor }}>
        等{schools.length}个学院
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none">
          <path d="m2 4 4 4 4-4" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div id={id} popover="auto" className="school-list-popover" style={{ positionAnchor: anchor }} aria-label="完整限招学院名单">
        {schools.map(school => <span className="badge" key={school}>{school}</span>)}
      </div>
    </>}
  </div>;
}
