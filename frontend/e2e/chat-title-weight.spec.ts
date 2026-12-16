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
      json = { id: Number(path.split('/')[2]), can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = chats;
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
}

const conversations = [
  {
    peer: { id: 2, name: '有未读的同学' },
    unread_count: 3,
    last: { body: '未读消息', created_at: '2026-12-08T09:05:00', sender_id: 2 },
  },
  {
    peer: { id: 3, name: '已读的同学' },
    unread_count: 0,
    last: { body: '已读消息', created_at: '2026-12-08T09:06:00', sender_id: 2 },
  },
  {
    peer: { id: 4, name: '选中的同学' },
    unread_count: 0,
    last: { body: '选中消息', created_at: '2026-12-08T09:07:00', sender_id: 2 },
  },
];

const chats = [
  {
    id: 2,
    title: '有未读的群',
    unread_count: 4,
    last_body: '群消息',
    last_at: '2026-12-08T09:08:00',
  },
];

test('左栏标题字重：分组标题 600，已读 400，选中 500，未读 600', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(page, conversations, chats);
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();

  const row = (href: string) => page.locator(`.conversations a[href="${href}"]`);

  await expect(page.getByRole('heading', { name: '联系人' })).toHaveCSS('font-weight', '600');
  await expect(row('#/chats?peer=3').locator('h3')).toHaveCSS('font-weight', '400');
  await expect(row('#/chats?peer=2').locator('h3')).toHaveCSS('font-weight', '600');

  // 群聊在另一个分组列表里，分组标题与未读群聊同样为 600。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await expect(page.getByRole('heading', { name: '组队群聊' })).toHaveCSS('font-weight', '600');
  await expect(row('#/chats?chat=2').locator('h3')).toHaveCSS('font-weight', '600');
  await page.getByRole('button', { name: '联系人', exact: true }).click();

  // 选中但已读：500。
  await page.goto('/#/chats?peer=4');
  await expect(row('#/chats?peer=4')).toHaveClass(/\bactive\b/);
  await expect(row('#/chats?peer=4').locator('h3')).toHaveCSS('font-weight', '500');

  // 未读优先于选中：仍是 600。
  await page.goto('/#/chats?peer=2');
  await expect(row('#/chats?peer=2')).toHaveClass(/\bactive\b/);
  await expect(row('#/chats?peer=2').locator('h3')).toHaveCSS('font-weight', '600');

  // 只改字重：字号保持不变。
  await expect(row('#/chats?peer=3').locator('h3')).toHaveCSS('font-size', '16px');
});
