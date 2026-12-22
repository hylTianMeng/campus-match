import { expect, test, type WebSocketRoute } from '@playwright/test';
const user = { id: 1, name: '管理员', email: 'admin@example.test', is_admin: true, verified: true, profile_complete: true, banned: false };

test('topic dialogs keep close buttons fixed and hide inactive topics', async ({ page }) => {
  const topics = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, name: '测试主题' + i, category: '课程项目', period: '2026 秋季', certification: '', status: 'active', description: '介绍', post_count: 0, active_post_count: 0, aliases: [] }));
  topics.push({ ...topics[0], id: 100, name: '已归档的主题', status: 'archived' }, { ...topics[0], id: 101, name: '已合并的主题', status: 'merged' });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') return route.fulfill({ json: user });
    if (path === '/api/admin/topics') return route.fulfill({ json: topics });
    if (path === '/api/admin/topics/51' && route.request().method() === 'PATCH') { topics[50].status = 'archived'; return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: [] });
  });
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto('/#/admin/topics');
  await expect(page.locator('.topic-admin-card')).toHaveCount(50);
  await expect(page.getByText('已归档的主题')).toHaveCount(0);
  await expect(page.getByText('已合并的主题')).toHaveCount(0);
  for (const action of ['编辑主题', '合并其它主题']) {
    await page.getByRole('button', { name: action, exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    if (action === '合并其它主题') {
      await dialog.locator('summary').click();
      await expect(dialog.getByText('已归档的主题', { exact: false })).toHaveCount(0);
      await expect(dialog.getByText('已合并的主题', { exact: false })).toHaveCount(0);
    }
    const close = dialog.getByRole('button', { name: '关闭弹窗' });
    const before = await close.boundingBox();
    await dialog.locator('.modal-scroll-body').evaluate(el => { el.scrollTop = el.scrollHeight; });
    expect(await dialog.locator('.modal-scroll-body').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    const after = await close.boundingBox();
    expect(after!.y).toBeCloseTo(before!.y, 0);
    expect(after!.x).toBeCloseTo(before!.x, 0);
    await expect(close).toBeInViewport();
    await close.click();
    await expect(dialog).toHaveCount(0);
  }
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(page.locator('.topic-admin-card')).toHaveCount(1);
  await page.getByRole('button', { name: '归档主题', exact: true }).click();
  await page.getByRole('button', { name: '确认归档', exact: true }).click();
  await expect(page.locator('.topic-admin-card')).toHaveCount(50);
  await expect(page.locator('.admin-pager-page')).toContainText('第 1 页');
});

test('application review list refreshes without showing pending counts', async ({ page }) => {
  let socket: WebSocketRoute | undefined;
  let pending = 0;
  let status = 'pending';
  await page.routeWebSocket('**/api/ws', ws => { socket = ws; });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = [];
    if (path === '/api/auth/me') json = user;
    if (path === '/api/me/posts') json = [{ id: 1, title: '测试招募', status: 'open', category: '课程项目', pending_count: pending }];
    if (path === '/api/posts/1/applications') json = pending || status === 'rejected' ? [{ id: 1, post_id: 1, user_id: 2, applicant_name: '测试申请人', title: '测试招募', role_name: '成员', status, post_status: 'open', resources: [], attachments: [], events: [] }] : [];
    await route.fulfill({ json });
  });
  await page.goto('/#/posts');
  const badge = page.getByRole('link', { name: /^管理申请/ }).locator('.admin-pending-count');
  await expect(page.getByText('测试招募', { exact: true })).toBeVisible();
  await expect(badge).toHaveCount(0);
  await expect.poll(() => !!socket).toBeTruthy();
  pending = 1;
  socket!.send(JSON.stringify({ type: 'application.changed' }));
  await expect(badge).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('人待审核');
  await page.getByRole('link', { name: /^管理申请/ }).click();
  await expect(page.getByText('测试申请人', { exact: true }).first()).toBeVisible();
  pending = 0; status = 'rejected';
  socket!.send(JSON.stringify({ type: 'application.changed' }));
  await expect(page.locator('.badge').filter({ hasText: '未通过' })).toBeVisible();
  await page.goto('/#/posts');
  await expect(page.getByText('测试招募', { exact: true })).toBeVisible();
  await expect(badge).toHaveCount(0);
});
