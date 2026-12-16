import { test, expect, type Page } from '@playwright/test';

async function mockChats(page: Page, conversations: unknown[], chats: unknown[]) {
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(4);
    let json: unknown = {};
    if (path === '/auth/me')
      json = {
        id: 1,
        name: '林知夏',
        email: 'test@example.test',
        profile_complete: true,
        verified: true,
        banned: false,
        is_admin: false,
      };
    else if (path === '/conversations') json = conversations;
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: 2, name: '联系人2', can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = chats;
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
}

test('未读角标位于会话行右侧并与时间对齐，无未读时不显示', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(
    page,
    [
      {
        peer: { id: 2, name: '联系人2' },
        unread_count: 120,
        last: { body: '很多未读消息', created_at: '2026-12-08T09:05:00', sender_id: 2 },
      },
      {
        peer: { id: 3, name: '联系人3' },
        unread_count: 0,
        last: { body: '都已读完', created_at: '2026-12-08T09:06:00', sender_id: 1 },
      },
    ],
    [{ id: 2, title: '测试群', unread_count: 3, last_body: '群消息', last_at: '2026-12-08T09:07:00' }],
  );

  const row = (href: string) => page.locator(`.conversations a[href="${href}"]`);
  const badge = (href: string) => row(href).locator('.conversation-unread');

  // 大数字显示 99+，真实数量保留在可访问描述中。
  await expect(badge('#/chats?peer=2')).toHaveText('99+');
  await expect(badge('#/chats?peer=2')).toHaveAttribute('aria-label', '120 条未读消息');
  // 没有未读时不显示角标。
  await expect(badge('#/chats?peer=3')).toHaveCount(0);
  // 群聊在另一个分组列表里，切换后可见。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await expect(badge('#/chats?chat=2')).toHaveText('3');
  await expect(badge('#/chats?chat=2')).toHaveAttribute('aria-label', '3 条未读群聊消息');
  // 系统通知没有未读通知时不显示角标。
  await expect(badge('#/chats?view=notices')).toHaveCount(0);
  await page.getByRole('button', { name: '联系人', exact: true }).click();

  // 角标与摘要同一行，右侧与上方时间右对齐。
  const boxes = await row('#/chats?peer=2').evaluate((element) => {
    const time = element.querySelector('.conversation-time')!.getBoundingClientRect();
    const pill = element.querySelector('.conversation-unread')!.getBoundingClientRect();
    const summary = element.querySelector('.conversation-summary')!.getBoundingClientRect();
    return {
      timeRight: time.right,
      pillRight: pill.right,
      timeBottom: time.bottom,
      pillTop: pill.top,
      summaryTop: summary.top,
    };
  });
  expect(Math.abs(boxes.pillRight - boxes.timeRight)).toBeLessThanOrEqual(1);
  expect(boxes.pillTop).toBeGreaterThanOrEqual(boxes.timeBottom - 1);
  expect(Math.abs(boxes.pillTop - boxes.summaryTop)).toBeLessThanOrEqual(4);

  // 角标不压缩名称区域，会话行也不横向溢出。
  const rows = await page.locator('.conversations a.row').evaluateAll((elements) =>
    elements.map((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    })),
  );
  for (const item of rows) expect(item.scrollWidth).toBeLessThanOrEqual(item.clientWidth + 1);
});
