import { test, expect, type Page } from '@playwright/test';

const rows = Array.from({ length: 24 }, (_, index) => ({
  id: index + 1,
  body: '历史消息 ' + (index + 1),
  sender_id: index % 2 ? 1 : 2,
  sender_name: index % 2 ? '林知夏' : '联系人2',
  created_at: '2026-12-10T09:00:00',
  attachment_filename: null,
}));

async function openDm(page: Page) {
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
    else if (path === '/conversations')
      json = [
        {
          peer: { id: 2, name: '联系人2' },
          unread_count: 1,
          last: { body: '历史消息 24', created_at: '2026-12-10T09:00:00', sender_id: 2 },
        },
      ];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: 2, name: '联系人2', can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [];
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (/^\/messages\/\d+$/.test(path)) json = rows;
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats?peer=2');
  await expect(page.locator('.chat-body')).toContainText('历史消息 24');
}

test('聊天面板边框与圆角更克制，且只作用于消息中心', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openDm(page);

  const panel = page.locator('.panel.chat');
  await expect(panel).toHaveCSS('border-top-color', 'rgb(236, 230, 242)');
  await expect(panel).toHaveCSS('border-radius', '12px');
  await expect(panel).toHaveCSS('box-shadow', 'rgba(65, 40, 90, 0.04) 0px 2px 10px 0px');

  // 侧栏分割线、标题栏下边线、输入框边框都降为更浅的紫色。
  await expect(page.locator('.conversations')).toHaveCSS(
    'border-right-color',
    'rgb(240, 236, 245)',
  );
  await expect(page.locator('.chathead')).toHaveCSS('border-bottom-color', 'rgb(240, 236, 245)');
  await expect(page.locator('.composer')).toHaveCSS('border-top-color', 'rgb(231, 221, 240)');

  // 聊天背景为低饱和浅灰紫。
  await expect(page.locator('.chat-body')).toHaveCSS('background-color', 'rgb(248, 246, 251)');

  // 公共 .panel 仍保持原来的 16px 圆角，说明改动没有外溢。
  expect(
    await page.evaluate(() => {
      const element = document.createElement('div');
      element.className = 'panel';
      document.body.appendChild(element);
      const radius = getComputedStyle(element).borderRadius;
      element.remove();
      return radius;
    }),
  ).toBe('16px');
});

test('聊天区滚动条弱化但仍可用', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await openDm(page);

  for (const selector of ['.chat-body', '.conversations']) {
    await expect(page.locator(selector)).toHaveCSS('scrollbar-width', 'thin');
    await expect(page.locator(selector)).toHaveCSS('scrollbar-color', 'rgb(222, 213, 232) rgba(0, 0, 0, 0)');
  }

  // 滚动仍然可用，且没有被完全隐藏（出现滚动条后可视宽度小于内容宽度）。
  const body = page.locator('.chat-body');
  await body.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBe(0);
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

  // 侧栏在内容溢出时同样可以滚动。
  const sidebar = page.locator('.conversations');
  expect(
    await sidebar.evaluate((element) => getComputedStyle(element).overflowY),
  ).toBe('auto');
});

test('键盘焦点轮廓仍然保留', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openDm(page);

  const input = page.getByLabel('私信内容');
  await input.focus();
  // 输入框聚焦时整框描边变为品牌紫，仍能看出焦点位置。
  await expect(page.locator('.composer')).toHaveCSS('border-top-color', 'rgb(163, 113, 184)');

  const message = page.locator('.chat-message').first();
  await message.focus();
  await expect(message).toHaveCSS('outline-style', 'solid');
  await expect(message).toHaveCSS('outline-width', '2px');
});
