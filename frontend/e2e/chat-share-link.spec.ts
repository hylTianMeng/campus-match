import { test, expect, type Page } from '@playwright/test';

const TITLE = '用机器学习读懂城市的呼吸';

async function mockShare(page: Page) {
  const posted: { body: string }[] = [];
  let rows: unknown[] = [
    {
      id: 1,
      body: '看看这个 https://example.test/notes',
      sender_id: 2,
      recipient_id: 1,
      sender_name: '张伟',
      created_at: '2026-12-10T09:00:00',
      attachment_filename: null,
      recalled_at: null,
    },
  ];
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(4);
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
    else if (path === '/conversations')
      json = [
        {
          peer: { id: 2, name: '张伟' },
          unread_count: 0,
          last: { body: '看看这个 https://example.test/notes', created_at: '2026-12-10T09:00:00', sender_id: 2 },
        },
      ];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: 2, name: '张伟', can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [];
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (path === '/me/posts')
      json = [{ id: 5, title: TITLE, unavailable: false, interaction_paused: false }];
    else if (request.method() === 'POST' && /^\/messages\/\d+$/.test(path)) {
      const body = (JSON.parse(request.postData() ?? '{}') as { body: string }).body;
      posted.push({ body });
      rows = [
        ...rows,
        {
          id: 99,
          body,
          sender_id: 1,
          recipient_id: 2,
          sender_name: '林知夏',
          created_at: new Date().toISOString(),
          attachment_filename: null,
          recalled_at: null,
        },
      ];
      json = { id: 99 };
    } else if (/^\/messages\/\d+$/.test(path)) json = rows;
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  return posted;
}

test('分享招募插入「名称 + 链接」超链接，且不额外换行', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 820 });
  const posted = await mockShare(page);
  await page.goto('/#/chats?peer=2');
  const input = page.getByLabel('私信内容');
  await expect(input).toBeEnabled();

  await input.fill('看这个：');
  await page.getByRole('button', { name: '分享招募链接', exact: true }).click();
  await page.getByLabel('分享我的招募').selectOption('5');

  const value = await input.getAttribute('data-value');
  expect(value.startsWith('看这个：[')).toBe(true);
  expect(value).not.toContain('看这个：\n');
  expect(value).toContain(`[${TITLE}](`);
  expect(value).toContain('#/detail/5');

  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => posted.length).toBe(1);

  // 气泡里显示的是招募名称，并且是站内可点击链接。
  const last = page.locator('.chat-message').last();
  await expect(last.locator('.message')).toHaveText(`看这个：${TITLE}`);
  const link = last.locator('.message a').first();
  await expect(link).toHaveText(TITLE);
  await expect(link).toHaveAttribute('href', '#/detail/5');
  await expect(link).toHaveCSS('color', 'rgb(113, 61, 153)');

  // 原来的裸链接仍然渲染为可点击链接。
  const first = page.locator('.chat-message').first();
  await expect(first.locator('.message a')).toHaveCount(1);
  await expect(first.locator('.message a')).toHaveAttribute('href', 'https://example.test/notes');
});
