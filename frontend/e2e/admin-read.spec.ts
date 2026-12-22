import { expect, test } from '@playwright/test';

test('review pages mark only displayed notices read and keep purple corner counts', async ({ page }) => {
  const user = { id: 1, name: '管理员', email: 'admin@example.test', is_admin: true, profile_complete: true, verified: true, banned: false };
  const read = new Set<string>();
  const calls: { kind: string; ids: number[] }[] = [];
  const notices = [
    { kind: 'report', id: 1 }, { kind: 'report', id: 2 },
    { kind: 'organizer', id: 1 }, { kind: 'claim', id: 1 },
  ];
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let json: unknown = [];
    if (path === '/api/auth/me') json = user;
    if (path === '/api/admin/notices/read-reviewed') {
      const kind = url.searchParams.get('kind')!;
      const ids = route.request().postDataJSON() as number[];
      calls.push({ kind, ids });
      ids.forEach(id => read.add(`${kind}:${id}`));
      json = { ok: true };
    }
    if (path === '/api/unread') json = { total: notices.filter(n => !read.has(`${n.kind}:${n.id}`)).length };
    if (path === '/api/admin/pending') json = { total: 4, reports: 2, organizers: 2, identity: 1, claim: 1, merge: 0 };
    if (path === '/api/admin/reports') json = [{ id: 1, target_type: 'post', target_id: 1, target_summary: '可见举报', status: 'pending', reason: '请核实' }];
    if (path === '/api/admin/organizers') json = {
      requests: [{ id: 1, user_name: '申请人', organization: '测试组织', status: 'pending' }],
      claims: [{ id: 1, topic_id: 1, topic_name: '软件工程', organization: '测试组织', user_name: '申请人', status: 'pending' }],
      merges: [], organizations: [], organizers: [],
    };
    await route.fulfill({ json });
  });
  await page.goto('/#/admin/reports');
  await expect.poll(() => read.has('report:1')).toBeTruthy();
  await expect(page.locator('.bell .num')).toHaveText('3');
  expect([...read]).toEqual(['report:1']);
  const badge = page.locator('.account .admin-pending-count');
  await expect(badge).toHaveText('4');
  const purple = await page.locator('.bell .num').evaluate(el => getComputedStyle(el).backgroundColor);
  await expect(badge).toHaveCSS('background-color', purple);
  for (const selector of ['.account a:has(.admin-pending-count)', '.admin-nav a:has(.admin-pending-count)']) {
    const parent = page.locator(selector).first();
    const parentBox = (await parent.boundingBox())!;
    const badgeBox = (await parent.locator('.admin-pending-count').boundingBox())!;
    expect(Math.abs(badgeBox.y + badgeBox.height / 2 - (parentBox.y + parentBox.height / 2))).toBeLessThanOrEqual(2);
    expect(badgeBox.x).toBeGreaterThan(parentBox.x + parentBox.width / 2);
    expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(parentBox.x + parentBox.width + 1);
  }
  await page.goto('/#/admin/organizers');
  await expect.poll(() => read.has('organizer:1')).toBeTruthy();
  await expect(page.locator('.bell .num')).toHaveText('2');
  expect(read.has('claim:1')).toBeFalsy();
  await page.getByRole('link', { name: /主题接管申请审核/ }).click();
  await expect.poll(() => read.has('claim:1')).toBeTruthy();
  await expect(page.locator('.bell .num')).toHaveText('1');
  expect(read.has('report:2')).toBeFalsy();
  await expect(badge).toHaveText('4');
  expect(calls.some(call => call.kind === 'report' && call.ids.join() === '1')).toBeTruthy();
});
