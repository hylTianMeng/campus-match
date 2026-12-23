import { expect, test } from '@playwright/test';

const suggestions = [
  { type: 'post', id: 71, label: '算法协作招募', description: '课程项目 · 思想道德与法治' },
  { type: 'topic', id: 9, label: '思想道德与法治', description: '课程项目 · 2026 秋' },
  { type: 'category', label: '学科竞赛', description: '进入分区' },
  { type: 'tag', label: '零基础友好', description: '小标签' },
];

function makePost() {
  return {
    id: 71,
    owner_id: 1,
    title: '算法协作招募',
    category: '课程项目',
    description: '一起完成课程项目。',
    tags: ['零基础友好'],
    place: '清华园',
    deadline: '2026-12-20T10:00:00Z',
    event_time: '',
    extras: {},
    attachment: null,
    attachments: [],
    created_at: '2026-12-04T10:00:00Z',
    updated_at: '2026-12-04T10:00:00Z',
    status: 'open',
    owner: { id: 1, name: '测试同学' },
    roles: [],
    pending_count: 0,
    is_favorite: false,
  };
}

test('homepage suggestions support mouse and keyboard destinations', async ({ page }) => {
  await page.route('**/api/search/suggestions?*', (route) => route.fulfill({ json: suggestions }));
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const items = [makePost()];
    return route.fulfill({ json: params.has('include_total') ? { items, total: items.length } : items });
  });

  await page.goto('/#/');
  const search = page.getByRole('combobox', { name: '站内搜索' });
  await search.fill('算法');
  const postOption = page.getByRole('option', { name: /算法协作招募/ });
  await expect(postOption.getByText('课程项目 · 思想道德与法治', { exact: true })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page).toHaveURL(/#\/detail\/71$/);

  await page.goto('/#/');
  await search.fill('思想道德');
  await page.getByRole('option', { name: /主题.*思想道德与法治/ }).click();
  await expect(page).toHaveURL(/#\/topic\/9$/);

  await page.goto('/#/');
  await search.fill('学科竞赛');
  await page.getByRole('option', { name: /学科竞赛/ }).click();
  await expect(page).toHaveURL(/#\/zone\/competitions$/);

  await page.goto('/#/');
  await search.fill('零基础');
  await page.getByRole('option', { name: /零基础友好/ }).click();
  await expect(page).toHaveURL(/#\/discover\?tag=/);
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('tag'))
    .toBe('零基础友好');
  await page.goto('/#/');
  await search.fill('没有建议的关键词');
  await search.press('Enter');
  await expect(page).toHaveURL(/#\/discover\?q=/);
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'))
    .toBe('没有建议的关键词');
});

test('homepage suggestions show loading, empty and error states', async ({ page }) => {
  await page.route('**/api/search/suggestions?*', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q');
    if (query === 'slow') await new Promise((resolve) => setTimeout(resolve, 450));
    if (query === 'error') {
      await route.fulfill({ status: 500, json: { detail: '测试错误' } });
      return;
    }
    await route.fulfill({ json: [] });
  });

  await page.goto('/#/');
  const search = page.getByRole('combobox', { name: '站内搜索' });
  await search.fill('slow');
  await expect(page.getByText('正在查找建议…')).toBeVisible();
  await expect(page.getByText('没有匹配建议，按回车搜索全部结果。')).toBeVisible();
  await search.fill('error');
  await expect(page.getByText('建议暂不可用，仍可按回车搜索。')).toBeVisible();
});

test('homepage shows translated post suggestions and navigates with a spelling suggestion', async ({ page }) => {
  await page.route('**/api/search/suggestions?*', (route) => {
    const query = new URL(route.request().url()).searchParams.get('q');
    const items = query === 'pythno'
      ? [{ type: 'query', label: 'Python' }]
      : [{ type: 'post', id: 71, label: '校园前端项目', description: '课程项目' }];
    return route.fulfill({ json: items });
  });
  await page.route('**/api/posts?*', (route) => {
    const totalRequested = new URL(route.request().url()).searchParams.has('include_total');
    return route.fulfill({ json: totalRequested ? { items: [], total: 0 } : [] });
  });

  await page.goto('/#/');
  const search = page.getByRole('combobox', { name: '站内搜索' });
  await search.fill('frontend');
  await expect(page.getByRole('option', { name: /校园前端项目/ }).locator('small')).toHaveText('课程项目');

  await search.fill('pythno');
  await expect(page.getByRole('option', { name: /拼写建议.*Python/ })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page).toHaveURL(/#\/discover\?q=Python$/);
  await expect(page.getByLabel('招募关键词')).toHaveValue('Python');
});

test('discover restores query filters from URL and preserves them through navigation', async ({ page }) => {
  const requests: URL[] = [];
  await page.route('**/api/categories', (route) => route.fulfill({
    json: ['课程项目', '学科竞赛', '学术科研', '兴趣活动', '公益实践'],
  }));
  await page.route('**/api/post-tags', (route) => route.fulfill({ json: ['零基础友好'] }));
  await page.route('**/api/posts?*', async (route) => {
    requests.push(new URL(route.request().url()));
    await route.fulfill({ json: { items: [makePost()], total: 1 } });
  });

  await page.goto('/#/discover?q=算法&category=课程项目&tag=零基础友好&sort=deadline');
  await expect(page.getByLabel('招募关键词')).toHaveValue('算法');
  const filters = page.getByRole('button', { name: '筛选（3）' });
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('combobox', { name: '排序方式' })).toBeHidden();
  await expect(page.getByRole('button', { name: '零基础友好', exact: true })).toBeHidden();
  await filters.click();
  await expect(page.getByRole('button', { name: '零基础友好', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '课程项目', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: '排序方式' })).toHaveText('即将截止');
  await expect(page.getByRole('link', { name: '算法协作招募' })).toBeVisible();

  const firstRequest = requests.at(-1);
  expect(firstRequest?.searchParams.get('q')).toBe('算法');
  expect(firstRequest?.searchParams.get('tag')).toBe('零基础友好');
  expect(firstRequest?.searchParams.get('category')).toBe('课程项目');
  expect(firstRequest?.searchParams.get('sort')).toBe('deadline');
  expect(firstRequest?.searchParams.get('public_only')).toBe('true');
  expect(firstRequest?.searchParams.get('fuzzy')).toBe('true');

  await page.getByRole('button', { name: '学科竞赛', exact: true }).click();
  await expect(page).toHaveURL(/category=%E5%AD%A6%E7%A7%91%E7%AB%9E%E8%B5%9B/);
  await expect(page).toHaveURL(/q=%E7%AE%97%E6%B3%95/);
  await expect(page).toHaveURL(/tag=%E9%9B%B6%E5%9F%BA%E7%A1%80%E5%8F%8B%E5%A5%BD/);
  await page.getByRole('combobox', { name: '排序方式' }).click();
  await page.getByRole('option', { name: '最新发布' }).click();
  await expect(page).toHaveURL(/sort=latest/);

  await page.goBack();
  await expect(page.getByRole('combobox', { name: '排序方式' })).toHaveText('即将截止');
  await expect(page.getByRole('button', { name: '学科竞赛', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(page.getByRole('button', { name: '课程项目', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await filters.click();
  await expect(page.getByRole('button', { name: '零基础友好', exact: true })).toBeHidden();
  await expect(page).toHaveURL(/sort=deadline/);
});

test('discover shares homepage suggestions and exposes tags through filters', async ({ page }) => {
  await page.route('**/api/search/suggestions?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('q')).toBe('算法');
    return route.fulfill({ json: suggestions });
  });
  await page.route('**/api/post-tags', (route) => route.fulfill({ json: ['零基础友好'] }));
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/#/discover');
  const search = page.getByRole('combobox', { name: '招募关键词' });
  await search.fill('算法');
  await expect(page.getByRole('option', { name: /算法协作招募/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /零基础友好/ })).toHaveCount(0);
  await search.press('Enter');
  await expect(page).toHaveURL(/#\/discover\?q=/);
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await page.getByRole('button', { name: '零基础友好', exact: true }).click();
  await expect(page).toHaveURL(/&tag=/);
  await expect(page.getByRole('button', { name: '筛选（1）' })).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('selected tags stay below the wrapped tags and open picker', async ({ page }) => {
  await page.route('**/api/categories', route => route.fulfill({ json: ['课程项目'] }));
  await page.route('**/api/posts?*', route => route.fulfill({ json: [] }));
  await page.route('**/api/post-tags', route => route.fulfill({
    json: ['零基础友好', '用户研究', '数据可视化', '无障碍', '信息设计', 'React', 'Python'],
  }));
  await page.goto('/#/discover');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  const tags = page.getByRole('group', { name: '相关标签筛选' });
  const selected = page.getByRole('group', { name: '已选标签' });
  await tags.getByRole('button', { name: '零基础友好' }).click();
  await expect(selected).toBeVisible();

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await tags.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const tagBox = await tags.boundingBox();
    expect((await selected.boundingBox())!.y).toBeGreaterThan(tagBox!.y + tagBox!.height);
    await tags.getByRole('button', { name: '+ 指定标签' }).click();
    await page.getByLabel('搜索要添加的小标签').fill('React');
    await expect(page.getByRole('option', { name: /React/ })).toBeVisible();
    const picker = await page.locator('#discover-tag-picker').boundingBox();
    expect((await selected.boundingBox())!.y).toBeGreaterThan(picker!.y + picker!.height);
    await tags.getByRole('button', { name: '收起' }).click();
  }
});

test('discover appends pages and resets them when the sort changes', async ({ page }) => {
  await page.route('**/api/categories', (route) => route.fulfill({ json: ['课程项目'] }));
  await page.route('**/api/post-tags', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const secondPage = params.get('offset') === '1';
    const post = secondPage ? { ...makePost(), id: 72, title: '第二页的招募' } : makePost();
    return route.fulfill({ json: { items: [post], total: 2 } });
  });

  await page.goto('/#/discover?q=算法');
  await page.getByRole('button', { name: '筛选', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '排序方式' })).toHaveText('相关度');
  await expect(page.getByText('已展示 1 条，共 2 条')).toBeVisible();
  await page.getByRole('button', { name: '加载更多' }).click();
  await expect(page.getByText('共 2 条', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '算法协作招募' })).toBeVisible();
  await expect(page.getByRole('link', { name: '第二页的招募' })).toBeVisible();
  await expect(page.getByRole('button', { name: '加载更多' })).toHaveCount(0);
  await page.getByRole('combobox', { name: '排序方式' }).click();
  await page.getByRole('option', { name: '最新发布' }).click();
  await expect(page.getByText('已展示 1 条，共 2 条')).toBeVisible();
  await expect(page.getByRole('link', { name: '第二页的招募' })).toHaveCount(0);
});

test('discover applies spelling correction only after the user chooses it', async ({ page }) => {
  await page.route('**/api/categories', (route) => route.fulfill({ json: ['课程项目'] }));
  await page.route('**/api/post-tags', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('q') === 'pythno') {
      return route.fulfill({ json: { items: [], total: 0, spelling_suggestion: 'Python' } });
    }
    const items = [makePost()];
    return route.fulfill({ json: { items, total: items.length } });
  });

  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/#/discover?q=pythno&category=课程项目&sort=deadline');
  const correction = page.getByRole('button', { name: '是否想搜 Python？' });
  await expect(correction).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.getByLabel('招募关键词')).toHaveValue('pythno');
  await correction.click();
  await expect(page.getByLabel('招募关键词')).toHaveValue('Python');
  await page.getByRole('button', { name: '筛选（2）' }).click();
  await expect(page.getByRole('button', { name: '课程项目', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('combobox', { name: '排序方式' })).toHaveText('即将截止');
  await expect(page.getByRole('link', { name: '算法协作招募' })).toBeVisible();
});
