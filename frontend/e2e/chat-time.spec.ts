import { test, expect, type Page } from '@playwright/test';

type Row = {
  id: number;
  body: string;
  sender_id: number;
  sender_name: string;
  created_at: string;
  attachment_filename: null;
};

const pad2 = (value: number) => String(value).padStart(2, '0');
const localTime = (date: Date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:00`;

const message = (
  id: number,
  body: string,
  senderId: number,
  senderName: string,
  createdAt: Date,
): Row => ({
  id,
  body,
  sender_id: senderId,
  sender_name: senderName,
  created_at: localTime(createdAt),
  attachment_filename: null,
});

async function mockChats(page: Page, rows: Row[], historyAfterId = 0) {
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(4);
    let json: unknown = {};
    if (path === '/auth/me')
      json = {
        id: 1,
        name: '当前用户',
        email: 'test@example.test',
        profile_complete: true,
        verified: true,
        banned: false,
        is_admin: false,
      };
    else if (path === '/conversations')
      json = [{ peer: { id: 2, name: '联系人2' }, unread_count: 0 }];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: 2, name: '联系人2', can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [{ id: 2, title: '测试群', unread_count: 0 }];
    else if (path.endsWith('/info'))
      json = {
        id: 2,
        title: '测试群',
        owner: { id: 2 },
        members: [{ id: 2, name: '联系人2', is_owner: true, left: false }],
        can_send: true,
        history_after_id: historyAfterId,
      };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path))
      json = rows.filter((row) => row.id > Number(url.searchParams.get('after') ?? 0));
    else if (path === '/me/posts' || path.startsWith('/notices')) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
}

test('连续消息只显示一个时间分隔，满 5 分钟或跨日时重新显示', async ({ page }) => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0);
  const plus = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60000);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 21, 0);
  const lastYear = new Date(now.getFullYear() - 1, 11, 31, 23, 50);
  const rows = [
    message(1, '去年的消息', 2, '联系人2', lastYear),
    message(2, '昨天的消息一', 2, '联系人2', yesterday),
    message(3, '昨天的消息二', 2, '联系人2', plus(yesterday, 2)),
    message(4, '今天的消息一', 2, '联系人2', today),
    message(5, '今天的消息二', 1, '当前用户', plus(today, 3)),
    message(6, '今天的消息三', 2, '联系人2', plus(today, 10)),
    message(7, '今天的消息四', 2, '联系人2', plus(today, 15)),
  ];
  await mockChats(page, rows);
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(page.getByText('今天的消息四', { exact: true })).toBeVisible();

  await expect(page.locator('.chat-message')).toHaveCount(7);
  const visibleTimes = page.locator('.chat-message > time:not(.sr-only)');
  await expect(visibleTimes).toHaveCount(5);
  await expect(visibleTimes).toHaveText([
    `${now.getFullYear() - 1}-12-31 23:50`,
    '昨天 21:00',
    '09:00',
    '09:10',
    '09:15',
  ]);

  // 未展示时间分隔的消息仍保留完整发送时间，便于悬停与读屏获取。
  const hiddenTimes = page.locator('.chat-message > time.sr-only');
  await expect(hiddenTimes).toHaveCount(2);
  await expect(hiddenTimes.nth(0)).toHaveAttribute('title', /21:02:00$/);
  await expect(hiddenTimes.nth(1)).toHaveAttribute('title', /09:03:00$/);
});

test('群聊按可见历史计算分隔，首条可见消息展示时间', async ({ page }) => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0);
  const plus = (minutes: number) => new Date(today.getTime() + minutes * 60000);
  const rows = [
    message(1, '更早的消息', 2, '联系人2', today),
    message(2, '历史消息', 2, '联系人2', plus(19)),
    message(3, '可见消息一', 2, '联系人2', plus(20)),
    message(4, '可见消息二', 1, '当前用户', plus(22)),
  ];
  await mockChats(page, rows, 2);
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('可见消息二');

  await expect(page.locator('.chat-message')).toHaveCount(2);
  const visibleTimes = page.locator('.chat-message > time:not(.sr-only)');
  await expect(visibleTimes).toHaveCount(1);
  await expect(visibleTimes).toHaveText(['09:20']);
  await expect(page.locator('.chat-message > time.sr-only')).toHaveCount(1);
});
