import { expect, test, type WebSocketRoute } from '@playwright/test';

test('admin badges and review lists update on incoming and resolved requests', async ({ page }) => {
  let socket: WebSocketRoute | undefined;
  let reports = 0;
  let organizers = 0;
  let notices = 0;
  let reportLoads = 0;
  const user = { id: 1, name: '管理员', email: 'admin@example.test', is_admin: true, verified: true, profile_complete: true, banned: false };
  await page.routeWebSocket('**/api/ws', ws => { socket = ws; });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = [];
    if (path === '/api/auth/me') json = user;
    if (path === '/api/unread') json = { total: notices, notices, messages: 0, chats: 0 };
    if (path === '/api/admin/pending') json = { identity: organizers, claim: 0, merge: 0, organizers, reports, total: reports + organizers };
    if (path === '/api/admin/reports') {
      reportLoads++;
      json = reports ? [{ id: 1, target_type: 'post', target_id: 1, target_summary: '新的招募举报', status: 'pending', created_at: '2026-12-22', reason: '举报原因' }] : [];
    }
    if (path === '/api/admin/organizers') json = { requests: organizers ? [{ id: 1, user_name: '申请人', organization: '新的组织', status: 'pending' }] : [], claims: [], merges: [], organizations: [], organizers: [] };
    await route.fulfill({ json });
  });
  await page.goto('/#/admin/reports');
  const entry = page.locator('.account a[href="#/admin"]');
  const nav = page.getByRole('navigation', { name: '管理功能' });
  await expect(page.getByRole('heading', { name: '举报管理', exact: true })).toBeVisible();
  await expect(entry.locator('.admin-pending-count')).toHaveCount(0);
  await expect.poll(() => !!socket).toBeTruthy();
  reports = 1; organizers = 1; notices = 2;
  socket!.send(JSON.stringify({ type: 'admin.changed' }));
  socket!.send(JSON.stringify({ type: 'notice.changed' }));
  await expect(entry.locator('.admin-pending-count')).toHaveText('2');
  await expect(nav.getByRole('link', { name: /^组织者审核/ }).locator('.admin-pending-count')).toHaveText('1');
  await expect(nav.getByRole('link', { name: /^举报管理/ }).locator('.admin-pending-count')).toHaveText('1');
  await expect(page.locator('.bell .num')).toHaveText('2');
  await expect(page.getByText('新的招募举报', { exact: false })).toBeVisible();
  // Reading notifications leaves unresolved review badges unchanged.
  notices = 0;
  socket!.send(JSON.stringify({ type: 'notice.changed' }));
  await expect(page.locator('.bell .num')).toHaveCount(0);
  await expect(entry.locator('.admin-pending-count')).toHaveText('2');
  const before = reportLoads;
  reports = 0;
  socket!.send(JSON.stringify({ type: 'admin.changed' }));
  await expect(entry.locator('.admin-pending-count')).toHaveText('1');
  await expect(page.getByText('新的招募举报', { exact: false })).toHaveCount(0);
  expect(reportLoads).toBeGreaterThan(before);
  await page.goto('/#/admin/organizers');
  await expect(page.locator('main')).toContainText('新的组织');
  await expect(page.locator('main')).toContainText('申请人');
  organizers = 0;
  socket!.send(JSON.stringify({ type: 'admin.changed' }));
  await expect(entry.locator('.admin-pending-count')).toHaveCount(0);
  await expect(page.getByText('暂无待审核身份申请')).toBeVisible();
  await page.goto('/#/admin/history');
  await expect(page.getByRole('heading', { name: '处罚历史' })).toBeVisible();
  await expect(page.getByText('记录按时间保留，管理员可查看。')).toHaveCount(0);
});
