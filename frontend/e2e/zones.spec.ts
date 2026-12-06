import { expect, test } from '@playwright/test';

const categories = ['学术科研', '兴趣活动', '公益实践'];

function makePost(
  id: number,
  category: string,
  title: string,
  createdAt: string,
  deadline: string,
) {
  return {
    id,
    owner_id: 1,
    title,
    category,
    description: '寻找伙伴一起完成这项计划。',
    tags: ['协作'],
    place: '清华园',
    deadline,
    event_time: '',
    extras: {},
    attachment: null,
    attachments: [],
    created_at: createdAt,
    updated_at: createdAt,
    status: 'open',
    owner: { id: 1, name: '测试同学' },
    roles: [
      {
        id: id * 10,
        name: '项目成员',
        accepting: true,
        application_count: 1,
        capacity: id === 1 ? 4 : 2,
        accepted: id === 1 ? 1 : 2,
        description: '',
        tags: [],
      },
    ],
    pending_count: 0,
    is_favorite: false,
  };
}

test('topic zones show public recruitment without a topic', async ({ page }) => {
  await page.route('**/api/topics?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const category = params.get('category') ?? '';
    expect(params.get('public_only')).toBe('true');
    expect(params.get('unthemed_only')).toBe('true');
    return route.fulfill({ json: [
      makePost(1, category, `${category}无主题招募`, '2026-12-04T10:00:00Z', '2026-12-20T10:00:00Z'),
    ] });
  });

  await page.goto('/#/zone/course-projects');
  const list = page.getByRole('region', { name: '未关联主题的招募' });
  await expect(list.getByRole('heading', { name: '课程项目无主题招募' })).toBeVisible();
  await page.getByRole('navigation', { name: '五大分区导航' }).getByRole('link', { name: '学科竞赛' }).click();
  await expect(list.getByRole('heading', { name: '学科竞赛无主题招募' })).toBeVisible();
  await expect(list.getByRole('heading', { name: '课程项目无主题招募' })).toHaveCount(0);
  await expect(page.getByText('这个专区还没有正在招募的帖子')).toHaveCount(0);
});

test('three category zones browse public posts, summarize demand and share navigation', async ({
  page,
}) => {
  const requests: { category: string; publicOnly: string | null; includeTotal: boolean }[] = [];
  await page.route('**/api/posts?*', async (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category') ?? '';
    const sort = url.searchParams.get('sort') ?? 'latest';
    const includeTotal = url.searchParams.get('include_total') === 'true';
    requests.push({ category, publicOnly: url.searchParams.get('public_only'), includeTotal });
    const posts = [
      makePost(1, category, '最新发布招募', '2026-12-04T10:00:00Z', '2026-12-20T10:00:00Z'),
      makePost(2, category, '即将截止招募', '2026-12-03T10:00:00Z', '2026-12-10T10:00:00Z'),
    ];
    const items = category === '兴趣活动' ? [] : sort === 'deadline' ? posts.slice().reverse() : posts;
    await route.fulfill({ json: includeTotal ? { items, total: items.length } : items });
  });

  await page.goto('/#/zone/academic-research');
  await expect(page.getByRole('heading', { name: '学术科研专区' })).toBeVisible();
  await expect(page.locator('.zone-demand-item strong').nth(0)).toHaveText('2');
  await expect(page.locator('.zone-demand-item strong').nth(1)).toHaveText('3');
  const cards = page.locator('.grid article.card h3');
  await expect(cards.nth(0)).toContainText('最新发布招募');
  await page.getByLabel('招募排序').selectOption('deadline');
  await expect(cards.nth(0)).toContainText('即将截止招募');

  const navigation = page.getByRole('navigation', { name: '五大分区导航' });
  for (const [label, path] of [
    ['兴趣活动', 'interest-activities'],
    ['公益实践', 'public-service'],
  ]) {
    await navigation.getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`#\\/zone\\/${path}$`));
    await expect(page.getByRole('heading', { name: `${label}专区` })).toBeVisible();
    if (label === '兴趣活动') {
      await expect(page.locator('.zone-demand-item strong').nth(0)).toHaveText('0');
      await expect(page.getByText('暂时没有兴趣活动招募')).toBeVisible();
    } else {
      await expect(page.locator('.zone-demand-item strong').nth(0)).toHaveText('2');
    }
  }

  await navigation.getByRole('link', { name: '全部招募' }).click();
  await expect(page.getByRole('heading', { name: '全部招募' })).toBeVisible();
  await expect(page.getByRole('button', { name: '公益实践', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();

  const zoneRequests = requests.filter((request) => !request.includeTotal);
  expect(zoneRequests.length).toBeGreaterThanOrEqual(4);
  expect(zoneRequests.every((request) => categories.includes(request.category))).toBeTruthy();
  expect(zoneRequests.every((request) => request.publicOnly === 'true')).toBeTruthy();
  expect(
    requests.some((request) => request.category === '公益实践' && request.includeTotal && request.publicOnly === 'true'),
  ).toBeTruthy();
});
