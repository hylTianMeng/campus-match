import { test, expect, type Page } from '@playwright/test';

async function mockChats(page: Page) {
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
          peer: { id: 2, name: '有未读的同学' },
          unread_count: 2,
          last: { body: '未读消息', created_at: '2026-12-08T09:05:00', sender_id: 2 },
        },
        {
          peer: { id: 3, name: '已读的同学' },
          unread_count: 0,
          last: { body: '已读消息', created_at: '2026-12-08T09:06:00', sender_id: 2 },
        },
      ];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: Number(path.split('/')[2]), can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [];
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
}

test('选中会话用浅紫填充而非整圈描边，普通会话悬停才出现底色', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(page);
  await page.goto('/#/chats?peer=3');
  const active = page.locator('.conversations a[href="#/chats?peer=3"]');
  const idle = page.locator('.conversations a[href="#/chats?peer=2"]');
  await expect(active).toHaveClass(/\bactive\b/);

  // 选中态：浅紫填充、无描边、圆角 8px，语义保留。
  await expect(active).toHaveCSS('background-color', 'rgb(242, 234, 248)');
  await expect(active).toHaveCSS('outline-style', 'none');
  await expect(active).toHaveCSS('border-radius', '8px');
  await expect(active).toHaveAttribute('aria-current', 'page');

  // 普通会话背景透明，分割线为浅色。
  await expect(idle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(idle).toHaveCSS('border-bottom-color', 'rgb(241, 237, 245)');

  // 悬停时出现低对比度浅色背景。
  await idle.hover();
  await expect(idle).toHaveCSS('background-color', 'rgb(248, 244, 251)');
  // 选中行悬停不改变填充。
  await active.hover();
  await expect(active).toHaveCSS('background-color', 'rgb(242, 234, 248)');

  // 键盘焦点仍有可见轮廓（全局 :focus-visible）。
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const el = document.activeElement;
      return el instanceof HTMLAnchorElement ? el.getAttribute('href') : null;
    });
    if (focused === '#/chats?peer=3') break;
  }
  await expect(active).toBeFocused();
  await expect(active).toHaveCSS('outline-style', 'solid');
  await expect(active).toHaveCSS('outline-width', '2px');

  // 切换选中不会引起尺寸变化（无边框参与布局）。
  const height = await active.evaluate((element) => element.getBoundingClientRect().height);
  await page.goto('/#/chats?peer=2');
  await expect(active).not.toHaveClass(/\bactive\b/);
  expect(await active.evaluate((element) => element.getBoundingClientRect().height)).toBe(height);
});
