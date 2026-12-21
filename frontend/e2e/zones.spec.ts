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

test('course zone shows public recruitment without a topic', async ({ page }) => {
  await page.route('**/api/topics?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const category = params.get('category') ?? '';
    expect(params.get('public_only')).toBe('true');
    expect(params.has('unthemed_only')).toBeFalsy();
    return route.fulfill({ json: { total: 1, open_positions: 3, items: [
      makePost(1, category, `${category}无主题招募`, '2026-12-04T10:00:00Z', '2026-12-20T10:00:00Z'),
    ] } });
  });

  await page.goto('/#/zone/course-projects');
  const list = page.getByRole('region', { name: /^正在招募/ });
  await expect(list.getByRole('heading', { name: '课程项目无主题招募' })).toBeVisible();
  await expect(page.getByText('这个专区还没有正在招募的帖子')).toHaveCount(0);
});

test('competition topics stay above a single recruitment list when sorting', async ({ page }) => {
  const topics = [
    { id: 11, name: '新工科创新赛', period: '2026年秋季学期', recruitment_count: 4, open_positions: 7 },
    { id: 12, name: '校园创意赛', period: '2026年寒假', recruitment_count: 2, open_positions: 3 },
    { id: 13, name: '下届数据挑战赛', period: '2027年春季学期', recruitment_count: 0, certification: 'platform' },
    { id: 14, name: '空白未认证主题', period: '2026年寒假', recruitment_count: 0 },
  ];
  await page.route('**/api/topics?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('public_only')).toBe('true');
    if (params.get('activity') === 'true') return route.fulfill({ json: topics });
    expect(params.get('period')).toBe('week');
    return route.fulfill({ json: [{ ...topics[1], recruitment_count: 1, open_positions: 1 }] });
  });
  await page.route('**/api/posts?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('public_only')).toBe('true');
    expect(params.has('unthemed_only')).toBeFalsy();
    const first = { ...makePost(1, '学科竞赛', '已关联赛事的招募', '2026-12-04', '2026-12-20'),
      topic_id: 11, topic_name: topics[0].name };
    const second = makePost(2, '学科竞赛', '独立竞赛招募', '2026-12-03', '2026-12-19');
    const items = params.get('offset') === '20'
      ? [makePost(21, '学科竞赛', '下一页的招募', '2026-12-01', '2026-12-30')]
      : params.get('sort') === 'deadline' ? [second, first] : [first, second];
    return route.fulfill({ json: { items, total: 21 } });
  });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/#/zone/competitions');
  const directory = page.getByRole('region', { name: '赛事主题' });
  const recruitment = page.getByRole('region', { name: /^正在招募/ });
  const cards = directory.getByRole('heading', { level: 3 });
  await expect(cards).toHaveText(['新工科创新赛', '校园创意赛', '下届数据挑战赛']);
  await expect(directory.getByText('暂无招募')).toBeVisible();
  await expect(recruitment.getByRole('heading', { level: 3 })).toHaveText(['已关联赛事的招募', '独立竞赛招募']);
  await expect(recruitment.getByRole('link', { name: '新工科创新赛', exact: true })).toHaveAttribute('href', '#/topic/11');
  expect(await directory.evaluate((element) =>
    Boolean(element.compareDocumentPosition(document.querySelector('#zone-recruitment')!) & Node.DOCUMENT_POSITION_FOLLOWING),
  )).toBeTruthy();
  await page.getByRole('combobox', { name: '主题排序' }).click();
  await page.getByRole('option', { name: '近 7 天热度' }).click();
  await expect(cards).toHaveText(['校园创意赛', '新工科创新赛', '下届数据挑战赛']);
  await expect(directory.getByText('2 条正在招募')).toBeVisible();
  await expect(directory.getByText('剩余 3 个名额')).toBeVisible();
  await page.getByRole('button', { name: '查看在招帖子' }).click();
  await expect(recruitment.getByRole('heading', { level: 2 })).toBeFocused();
  await recruitment.getByRole('button', { name: '下一页' }).click();
  await expect(recruitment.getByRole('heading', { name: '下一页的招募' })).toBeVisible();
  await page.getByRole('combobox', { name: '招募排序' }).click();
  await page.getByRole('option', { name: '即将截止' }).click();
  await expect(recruitment.getByRole('heading', { level: 3 })).toHaveText(['独立竞赛招募', '已关联赛事的招募']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('three category zones browse public posts, summarize demand and share navigation', async ({
  page,
}) => {
  const requests: { category: string; publicOnly: string | null; includeTotal: boolean; includeOpenPositions: boolean }[] = [];
  await page.route('**/api/topics?*', route => route.fulfill({ json: [] }));
  await page.route('**/api/categories', route => route.fulfill({ json: categories }));
  await page.route('**/api/post-tags', route => route.fulfill({ json: [] }));
  await page.route('**/api/posts?*', async (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category') ?? '';
    const sort = url.searchParams.get('sort') ?? 'latest';
    const includeTotal = url.searchParams.get('include_total') === 'true';
    requests.push({
      category, publicOnly: url.searchParams.get('public_only'), includeTotal,
      includeOpenPositions: url.searchParams.get('include_open_positions') === 'true',
    });
    const posts = [
      makePost(1, category, '最新发布招募', '2026-12-04T10:00:00Z', '2026-12-20T10:00:00Z'),
      makePost(2, category, '即将截止招募', '2026-12-03T10:00:00Z', '2026-12-10T10:00:00Z'),
    ];
    const items = category === '兴趣活动' ? [] : sort === 'deadline' ? posts.slice().reverse() : posts;
    const openPositions = items.reduce((total, post) => total + post.roles.reduce(
      (sum, role) => sum + (role.accepting ? Math.max(role.capacity - role.accepted, 0) : 0), 0,
    ), 0);
    await route.fulfill({ json: includeTotal ? { items, total: items.length, open_positions: openPositions } : items });
  });

  await page.goto('/#/zone/academic-research');
  await expect(page.getByRole('heading', { name: '学术科研专区' })).toBeVisible();
  await expect(page.locator('.zone-demand-item strong').nth(1)).toHaveText('2');
  await expect(page.locator('.zone-demand-item strong').nth(2)).toHaveText('3');
  const cards = page.locator('.grid article.card h3');
  await expect(cards.nth(0)).toContainText('最新发布招募');
  const sort = page.getByRole('combobox', { name: '招募排序' });
  await sort.click();
  await sort.press('ArrowDown');
  await sort.press('Enter');
  await expect(sort).toHaveText('即将截止');
  await expect(cards.nth(0)).toContainText('即将截止招募');

  const navigation = page.getByRole('navigation', { name: '五大分区导航' });
  for (const [label, path] of [
    ['兴趣活动', 'interest-activities'],
    ['公益实践', 'public-service'],
  ]) {
    await navigation.getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`#\\/zone\\/${path}$`));
    await expect(page.getByRole('heading', { name: `${label}专区` })).toBeVisible();
    await expect(sort).toBeVisible();
    if (label === '兴趣活动') {
      await expect(page.locator('.zone-demand-item strong').nth(1)).toHaveText('0');
      await expect(page.getByText('暂时没有兴趣活动招募')).toBeVisible();
    } else {
      await expect(page.locator('.zone-demand-item strong').nth(1)).toHaveText('2');
    }
  }

  await navigation.getByRole('link', { name: '全部招募' }).click();
  await expect(page).toHaveURL(/#\/discover$/);
  await expect(page.getByRole('heading', { name: '全部招募' })).toBeVisible();
  await page.getByRole('button', { name: /^筛选/ }).click();
  const categoriesFilter = page.getByRole('group', { name: '招募分区' });
  await expect(categoriesFilter.getByRole('button', { name: '全部', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();

  const zoneRequests = requests.filter((request) => request.includeOpenPositions);
  expect(zoneRequests.length).toBeGreaterThanOrEqual(4);
  expect(zoneRequests.every((request) => categories.includes(request.category))).toBeTruthy();
  expect(zoneRequests.every((request) => request.publicOnly === 'true')).toBeTruthy();
  expect(zoneRequests.every((request) => request.includeTotal)).toBeTruthy();
  expect(
    requests.some((request) => request.category === '' && request.includeTotal
      && !request.includeOpenPositions && request.publicOnly === 'true'),
  ).toBeTruthy();
});

test('zone expands six topics and keeps overall totals when filtering', async ({ page }) => {
  const topics = Array.from({ length: 7 }, (_, id) => ({
    id: id + 1, name: '研究方向' + id, recruitment_count: 1, open_positions: 1,
  }));
  await page.route('**/api/topics?*', route => route.fulfill({ json: topics }));
  await page.route('**/api/posts?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const themed = params.get('themed_only') === 'true';
    const plain = params.get('unthemed_only') === 'true';
    const total = themed ? 7 : plain ? 1 : 8;
    const items = [
      { ...makePost(1, '学术科研', '课题招募', '2026-12-04', '2026-12-20'), topic_id: 1 },
      makePost(2, '学术科研', '独立科研招募', '2026-12-03', '2026-12-19'),
    ].filter(item => themed ? item.id === 1 : plain ? item.id === 2 : true);
    return route.fulfill({ json: { items, total, open_positions: total } });
  });
  await page.goto('/#/zone/academic-research');
  const cards = page.locator('.topic-card');
  await expect(cards).toHaveCount(6);
  await page.getByRole('button', { name: /展开更多主题/ }).click();
  await expect(cards).toHaveCount(7);
  await page.getByRole('button', { name: /收起主题/ }).click();
  await expect(cards).toHaveCount(6);
  const list = page.getByRole('region', { name: /^正在招募/ });
  await list.getByRole('button', { name: '已关联主题' }).click();
  await expect(list.locator('h3')).toHaveText(['课题招募']);
  await list.getByRole('button', { name: '未关联主题' }).click();
  await expect(list.locator('h3')).toHaveText(['独立科研招募']);
  await expect(page.locator('.zone-demand-item strong')).toHaveText(['7', '8', '8']);
});
