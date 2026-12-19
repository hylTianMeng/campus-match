import type { TopicSummary } from '../types';
import { sameTopicPeriod } from './TopicPeriodInput';

function normalizedName(name: string) {
  return Array.from(name.normalize('NFKC').toLowerCase().replace(/\s+/g, ''));
}

function nameDistance(first: string[], second: string[]) {
  let previous = second.map((_, index) => index + 1);
  previous.unshift(0);
  first.forEach((character, row) => {
    const next = [row + 1];
    second.forEach((other, column) => {
      next.push(Math.min(previous[column + 1] + 1, next[column] + 1, previous[column] + Number(character !== other)));
    });
    previous = next;
  });
  return previous[second.length];
}

export function TopicMergePicker({ target, topics, selected, onChange, busy }: {
  target: TopicSummary;
  topics: TopicSummary[];
  selected: number[];
  onChange: (ids: number[]) => void;
  busy: boolean;
}) {
  const name = normalizedName(target.name);
  const options = topics.filter((topic) => topic.id !== target.id)
    .map((topic) => ({ topic, distance: nameDistance(name, normalizedName(topic.name)) }))
    .sort((a, b) => a.distance - b.distance || a.topic.name.localeCompare(b.topic.name, 'zh-CN'));
  return (
    <details className="topic-merge-picker">
      <summary>{selected.length ? `已勾选 ${selected.length} 个来源主题` : '下拉勾选来源主题'}</summary>
      <fieldset disabled={busy} aria-label="来源主题">
        {options.map(({ topic }) => {
          const reason = topic.status !== 'active' ? '主题已归档或合并'
            : topic.category !== target.category ? '分类不同'
              : !sameTopicPeriod(topic.period, target.period) ? '学期不同'
                : topic.organization && (topic.organization_key ?? topic.organization) !== (target.organization_key ?? target.organization)
                  ? '所属组织不同' : '';
          const checked = selected.includes(topic.id);
          return (
            <label key={topic.id} className={reason ? 'muted' : ''}>
              <input type="checkbox" checked={checked} disabled={Boolean(reason)}
                onChange={() => onChange(checked ? selected.filter((id) => id !== topic.id) : [...selected, topic.id])} />
              <span>{[topic.name, topic.period, topic.category, reason].filter(Boolean).join(' · ')}</span>
            </label>
          );
        })}
        {!options.length && <p className="small muted">暂无其他主题。</p>}
      </fieldset>
    </details>
  );
}
