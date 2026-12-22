import { test, expect, request, type Page } from '@playwright/test';

async function login(page: Page, account: string) {
  await page.goto('/#/auth');
  await page.getByLabel('邮箱 *', { exact: true }).fill(account + '@example.test');
  await page.getByLabel('密码 *', { exact: true }).fill('CampusCrew-Dev-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '全部招募', exact: true })).toBeVisible();
}

/** 让匹配的请求晚一点返回，制造可观察的“请求进行中”窗口。 */
async function slowDown(page: Page, pattern: string, delay = 400) {
  await page.route(pattern, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    await route.continue();
  });
}

function postPayload(title: string, category = '课程项目') {
  return {
    title,
    description: '页面刷新稳定性测试',
    category,
    deadline: new Date(Date.now() + 86400000 * 3).toISOString(),
    roles: [{ name: '测试岗位', capacity: 2 }],
  };
}

test('post detail keeps its content while refreshing after an action', async ({ page, baseURL }) => {
  // 由另一个账号发布招募，管理员在详情页下架它，触发详情数据刷新。
  const owner = await request.newContext({ baseURL });
  await owner.post('/api/auth/login', { data: { email: 'chen@example.test', password: 'CampusCrew-Dev-2026' } });
  const created = await owner.post('/api/posts', { data: postPayload('闪烁测试详情：' + Date.now()) });
  expect(created.status()).toBe(201);
  const post = await created.json();
  await owner.dispose();

  await login(page, 'lin');
  await page.goto('/#/detail/' + post.id);
  await expect(page.getByRole('heading', { name: post.title, exact: true })).toBeVisible();
  await slowDown(page, '**/api/posts/' + post.id);
  await page.getByLabel('下架理由 *').fill('刷新稳定性测试');
  await page.getByRole('button', { name: '下架招募', exact: true }).click();
  // 刷新请求进行中：详情内容仍在，不出现加载占位。
  await page.waitForTimeout(120);
  await expect(page.getByRole('heading', { name: post.title, exact: true })).toBeVisible();
  await expect(page.locator('main .crumb')).toHaveCount(1);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  // 刷新完成后展示已下架状态。
  await expect(page.getByRole('button', { name: '恢复上架', exact: true })).toBeVisible();
  // 清理：恢复上架，避免影响其它用例。
  const restored = await page.request.post('/api/admin/posts/' + post.id + '/restore', { data: {} });
  expect(restored.ok()).toBeTruthy();
});

test('manage posts keeps the list while refreshing after ending a post', async ({ page }) => {
  await login(page, 'lin');
  const title = '闪烁测试管理发布：' + Date.now();
  const created = await page.request.post('/api/posts', { data: postPayload(title) });
  expect(created.status()).toBe(201);
  await page.goto('/#/posts');
  const row = page.locator('main .row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await slowDown(page, '**/api/me/posts');
  await row.getByRole('button', { name: '提前结束', exact: true }).click();
  await page.getByRole('button', { name: '确认提前结束', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(row).toBeVisible();
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.locator('main .empty')).toHaveCount(0);
  await expect(row).toContainText('已结束');
});

test('people search keeps previous results and only shows empty after an empty response', async ({ page }) => {
  await login(page, 'chen');
  await page.goto('/#/people');
  const cards = page.locator('main .person-card');
  await expect(cards.first()).toBeVisible();
  const initial = await cards.count();
  await slowDown(page, '**/api/people?**');
  const search = page.getByRole('search', { name: '搜索同学' });
  await search.getByLabel('搜索同学昵称').fill('这是一条没有结果的搜索');
  await search.getByRole('button', { name: '搜索同学', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(cards).toHaveCount(initial);
  await expect(page.locator('main .empty')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '没有符合条件的同学' })).toBeVisible();
  // 清空搜索重新加载时，上一条空态保留到新数据到达后再替换，中间不闪现空白。
  await search.getByRole('button', { name: '清空', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(page.locator('main .empty')).toBeVisible();
  await expect(cards.first()).toBeVisible();
});

test('zone sort keeps previous recruitments while loading', async ({ page }) => {
  await login(page, 'chen');
  const created = await page.request.post('/api/posts', { data: postPayload('闪烁测试专区：' + Date.now(), '学科竞赛') });
  expect(created.status()).toBe(201);
  await page.goto('/#/zone/competitions');
  const cards = page.locator('main .post-card');
  await expect(cards.first()).toBeVisible();
  const initial = await cards.count();
  await slowDown(page, '**/api/posts?**');
  await page.getByLabel('招募排序').selectOption('deadline');
  await page.waitForTimeout(120);
  await expect(cards).toHaveCount(initial);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.locator('main .empty')).toHaveCount(0);
});

test('home renders at once when data is ready and shows a skeleton only when slow', async ({ page }) => {
  await login(page, 'chen');
  await slowDown(page, '**/api/posts?sort=latest&limit=9', 800);
  await page.goto('/#/');
  // 加载阈值内不渲染半成品首页（标题/搜索区先出现，招募列表随后弹入）。
  await page.waitForTimeout(120);
  await expect(page.locator('#home-title')).toHaveCount(0);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.locator('main .loadstate')).toBeVisible();
  await expect(page.locator('#home-title')).toBeVisible();
  await expect(page.locator('main .post-card').first()).toBeVisible();
});
