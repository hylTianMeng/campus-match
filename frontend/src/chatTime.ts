const pad2 = (value: number) => String(value).padStart(2, '0');

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** 消息时间分隔标签：当天只显示时分，昨天及更早日期补充日期，跨年保留年份。 */
export function chatTimeLabel(value: string, now = new Date()): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  const time = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
  if (sameDay(at, now)) return time;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(at, yesterday)) return `昨天 ${time}`;
  const monthDay = `${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
  return at.getFullYear() === now.getFullYear()
    ? `${monthDay} ${time}`
    : `${at.getFullYear()}-${monthDay} ${time}`;
}

/** 会话列表最近消息时间：当天 HH:mm，昨天「昨天」，同一年 MM-DD，跨年 YYYY-MM-DD。 */
export function chatListTimeLabel(value: string, now = new Date()): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return '';
  if (sameDay(at, now)) return `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(at, yesterday)) return '昨天';
  const monthDay = `${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
  return at.getFullYear() === now.getFullYear() ? monthDay : `${at.getFullYear()}-${monthDay}`;
}

const TIME_SEPARATOR_GAP_MS = 5 * 60 * 1000;
/** 首条消息、与上一条间隔达到 5 分钟或跨自然日时展示时间分隔。 */
export function needsTimeSeparator(value: string, previous?: string): boolean {
  if (!previous) return true;
  const at = new Date(value);
  const before = new Date(previous);
  if (Number.isNaN(at.getTime()) || Number.isNaN(before.getTime())) return true;
  return at.getTime() - before.getTime() >= TIME_SEPARATOR_GAP_MS || !sameDay(at, before);
}
