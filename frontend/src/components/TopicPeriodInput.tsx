import { useState } from 'react';

export const topicPeriodPattern = '[0-9]{4}年(秋季学期|春季学期|暑假|夏季学期|寒假)';

export function sameTopicPeriod(first: string, second: string) {
  const key = (period: string) => period.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^([0-9]{4})\s*年?\s*([秋春夏])季?$/, '$1年$2季学期')
    .replace(/^([0-9]{4})\s*年?\s*(秋季学期|春季学期|暑假|夏季学期|寒假)$/, '$1年$2');
  return key(first) === key(second);
}

const terms = ['春季学期', '夏季学期', '暑假', '秋季学期', '寒假'];
const finalYear = new Date().getFullYear() + 5;
const years = Array.from({ length: finalYear - 1999 }, (_, index) => String(finalYear - index));

export function TopicPeriodInput({ category, name, value, defaultValue = '', onChange, 'aria-invalid': invalid }: {
  category: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (period: string) => void;
  'aria-invalid'?: boolean;
}) {
  const [draft, setDraft] = useState(defaultValue);
  const period = value ?? draft;
  if (category === '学科竞赛') {
    return (
      <input type="text" name={name} required maxLength={60} value={period}
        aria-label="届次或年份" aria-invalid={invalid} placeholder="例如第十五届、第15届或2026年"
        onChange={(event) => {
          setDraft(event.target.value);
          onChange?.(event.target.value);
        }} />
    );
  }
  const [, year = '', rawTerm = ''] = period.normalize('NFKC').match(/^([0-9]{4})?\s*年?\s*(.*)$/) ?? [];
  const term = rawTerm.replace(/^([秋春夏])季?$/, '$1季学期');
  function update(nextYear: string, nextTerm: string) {
    const next = nextYear || nextTerm ? `${nextYear}年${nextTerm}` : '';
    setDraft(next);
    onChange?.(next);
  }
  return (
    <span className="topic-period-selects">
      <select aria-label="年份" aria-invalid={invalid} value={year} required onChange={(event) => update(event.target.value, term)}>
        <option value="">选择年份</option>
        {year && !years.includes(year) && <option value={year}>{year}年</option>}
        {years.map((item) => <option key={item} value={item}>{item}年</option>)}
      </select>
      <select aria-label="学期" aria-invalid={invalid} value={terms.includes(term) ? term : ''} required onChange={(event) => update(year, event.target.value)}>
        <option value="">选择学期</option>
        {terms.map((item) => <option key={item}>{item}</option>)}
      </select>
      {name && <input type="hidden" name={name} value={year && terms.includes(term) ? `${year}年${term}` : ''} />}
    </span>
  );
}
