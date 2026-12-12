export const CATEGORY_ORDER = [
  '课程项目',
  '学科竞赛',
  '学术科研',
  '兴趣活动',
  '公益实践',
] as const;

export function orderCategories(categories: readonly string[] = []): string[] {
  const order = new Map<string, number>(CATEGORY_ORDER.map((category, index) => [category, index]));
  return [...categories].sort((a, b) => {
    const indexA = order.get(a) ?? Number.MAX_SAFE_INTEGER;
    const indexB = order.get(b) ?? Number.MAX_SAFE_INTEGER;
    return indexA - indexB || a.localeCompare(b, 'zh-CN');
  });
}
