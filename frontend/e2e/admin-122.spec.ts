import { expect, test, type Page } from '@playwright/test';
async function select(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
test('admin search, combined filters and responsive layout', async ({ page }) => {
  const user = { id: 1, name: '管理员', email: 'admin@example.test', is_admin: true, verified: true, profile_complete: true, banned: false };
  const topics = [
    { id: 1, name: '软件工程', category: '课程项目', period: '2026 秋季', certification: 'platform', status: 'active', post_count: 12, active_post_count: 3, aliases: [{ id: 1, name: '软工', period: '' }] },
    { id: 2, name: '算法竞赛', category: '学科竞赛', period: '2026', certification: '', status: 'active', post_count: 2, active_post_count: 2, aliases: [] },
  ];
  const requests: URL[] = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    requests.push(url);
    let json: unknown = [];
    if (url.pathname === '/api/auth/me') json = user;
    if (url.pathname === '/api/unread') json = { total: 0 };
    if (url.pathname === '/api/admin/users') json = [user];
    if (url.pathname === '/api/admin/topics') json = topics;
    if (url.pathname === '/api/admin/organizers') json = { requests: [], claims: [], merges: [], organizations: [], organizers: [{ id: 2, name: '组织者', organization: '测试组织', active: true, expires_at: '2027-12-01' }] };
    await route.fulfill({ json });
  });
  await page.goto('/#/admin');
  await select(page, '封禁筛选', '已封禁');
  await expect.poll(() => requests.some(u => u.pathname === '/api/admin/users' && u.searchParams.get('banned') === '1')).toBeTruthy();
  await page.goto('/#/admin/posts');
  await page.getByPlaceholder('搜索招募标题').fill('软件');
  await select(page, '下架状态', '已下架');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect.poll(() => requests.some(u => u.pathname === '/api/admin/posts' && u.searchParams.get('taken_down') === '1' && u.searchParams.get('q') === '软件')).toBeTruthy();
  await expect(page.getByText('没有符合条件的招募')).toBeVisible();
  await page.goto('/#/admin/topics');
  const cards = page.locator('.topic-admin-card');
  await expect(cards).toHaveCount(2);
  await page.getByPlaceholder('搜索主题名称或别名').fill('软工');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('软件工程');
  await select(page, '一级分类', '学科竞赛');
  await expect(page.getByText('没有符合条件的主题')).toBeVisible();
  await page.getByLabel('搜索主题', { exact: true }).fill('');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await select(page, '一级分类', '全部分类');
  await select(page, '按主题类型筛选', '普通主题');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('算法竞赛');
  await select(page, '按主题类型筛选', '全部类型');
  await expect(cards).toHaveCount(2);
  await page.setViewportSize({ width: 1280, height: 1000 });
  const create = await page.getByRole('button', { name: '创建平台主题' }).boundingBox();
  const search = await page.getByLabel('搜索主题', { exact: true }).boundingBox();
  expect(create!.y + create!.height).toBeLessThanOrEqual(search!.y);
  await page.screenshot({ path: '../.run/admin122-desktop.png' });
  await page.setViewportSize({ width: 375, height: 900 });
  await select(page, '一级分类', '课程项目');
  await expect(cards).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: '../.run/admin122-mobile.png', fullPage: true });
  await page.goto('/#/admin/reports');
  await select(page, '举报状态', '已处理');
  await select(page, '举报类型', '群聊');
  await expect.poll(() => requests.some(u => u.pathname === '/api/admin/reports' && u.searchParams.get('status') === 'resolved' && u.searchParams.get('target_type') === 'chat_message')).toBeTruthy();
  await page.goto('/#/admin/organizers?view=identities');
  await select(page, '筛选身份状态', '已到期');
  await expect(page.locator('.identity-row')).toHaveCount(0);
});
