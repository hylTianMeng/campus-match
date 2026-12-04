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

test('three category zones browse public posts, summarize demand and share navigation', async ({
  page,
}) => {
  const requests: { category: string; sort: string; publicOnly: string | null }[] = [];
  await page.route('**/api/posts?*', async (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category') ?? '';
    const sort = url.searchParams.get('sort') ?? 'latest';
    requests.push({ category, sort, publicOnly: url.searchParams.get('public_only') });
    const posts = [
      makePost(1, category, '最新发布招募', '2026-12-04T10:00:00Z', '2026-12-20T10:00:00Z'),
      makePost(2, category, '即将截止招募', '2026-12-03T10:00:00Z', '2026-12-10T10:00:00Z'),
    ];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        category === '兴趣活动' ? [] : sort === 'deadline' ? posts.slice().reverse() : posts,
      ),
    });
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

  const zoneRequests = requests.filter((request) => request.publicOnly !== null);
  expect(zoneRequests.length).toBeGreaterThanOrEqual(4);
  expect(zoneRequests.every((request) => categories.includes(request.category))).toBeTruthy();
  expect(zoneRequests.every((request) => request.publicOnly === 'true')).toBeTruthy();
  expect(
    requests.some((request) => request.category === '公益实践' && request.publicOnly === null),
  ).toBeTruthy();
});
