import type { ComponentProps } from 'react';

export const topicPeriodPattern = '[0-9]{4}年(秋季学期|春季学期|暑假|夏季学期|寒假)';

export function sameTopicPeriod(first: string, second: string) {
  const key = (period: string) => period.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^([0-9]{4})\s*年?\s*([秋春夏])季?$/, '$1年$2季学期')
    .replace(/^([0-9]{4})\s*年?\s*(秋季学期|春季学期|暑假|夏季学期|寒假)$/, '$1年$2');
  return key(first) === key(second);
}

export function TopicPeriodInput(props: ComponentProps<'input'>) {
  return (
    <input
      required
      maxLength={10}
      pattern={topicPeriodPattern}
      placeholder="例如 2026年秋季学期"
      title="填写四位年份和时段，例如 2026年秋季学期；可用时段为秋季学期、春季学期、暑假、夏季学期、寒假"
      {...props}
    />
  );
}
