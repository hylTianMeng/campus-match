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
  minutes: number,
): Row => {
  const now = new Date();
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, minutes);
  return {
    id,
    body,
    sender_id: senderId,
    sender_name: senderName,
    created_at: localTime(at),
    attachment_filename: null,
  };
};

async function mockChats(page: Page, rows: Row[], ownerId = 2) {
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
      json = [{ peer: { id: 2, name: '联系人2' }, unread_count: 0 }];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: 2, name: '联系人2', can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [{ id: 2, title: '测试群', unread_count: 0 }];
    else if (path.endsWith('/info'))
      json = {
        id: 2,
        title: '测试群',
        owner: { id: ownerId },
        members: [
          { id: 2, name: '联系人2', is_owner: ownerId === 2, left: false },
          { id: 3, name: '联系人3', is_owner: false, left: false },
          { id: 1, name: '林知夏', is_owner: ownerId === 1, left: false },
        ],
        can_send: true,
        history_after_id: 0,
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

test('私信每条消息各自显示头像，不做聚合', async ({ page }) => {
  const rows = [
    message(1, '消息一', 2, '联系人2', 0),
    message(2, '消息二', 2, '联系人2', 2),
    message(3, '消息三', 1, '林知夏', 3),
    message(4, '消息四', 2, '联系人2', 4),
  ];
  await mockChats(page, rows);
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(page.getByText('消息四', { exact: true })).toBeVisible();

  await expect(page.locator('.chat-message')).toHaveCount(4);
  await expect(page.locator('.chat-message-content > .avatar')).toHaveCount(4);
  await expect(page.locator('.chat-message.own .chat-message-content > .avatar')).toHaveCount(1);
  await expect(page.locator('.chat-message.grouped')).toHaveCount(0);
  await expect(page.locator('.chat-message[tabindex="0"]')).toHaveCount(4);
});

test('群聊每条消息都显示头像与昵称，群主标签只标注群主', async ({ page }) => {
  const rows = [
    message(1, '群消息一', 2, '联系人2', 0),
    message(2, '群消息二', 2, '联系人2', 1),
    message(3, '群消息三', 3, '联系人3', 2),
    message(4, '我的消息', 1, '林知夏', 3),
  ];
  await mockChats(page, rows);
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('我的消息');

  await expect(page.locator('.chat-message')).toHaveCount(4);
  await expect(page.locator('.chat-message-content > .avatar')).toHaveCount(4);
  await expect(page.locator('.message-sender')).toHaveCount(4);
  await expect(page.locator('.message-sender')).toHaveText([
    /联系人2/,
    /联系人2/,
    '联系人3',
    '林知夏',
  ]);
  await expect(page.locator('.message-sender-owner')).toHaveCount(2);
  await expect(page.locator('.chat-message.grouped')).toHaveCount(0);
});

test('长群昵称放在气泡上方，不再撑宽消息气泡', async ({ page }) => {
  const longName = '用机器学习读懂城市的呼吸的同学';
  const rows = [message(1, '你好', 2, longName, 0), message(2, '世界', 3, '联系人3', 1)];
  await mockChats(page, rows);
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('世界');

  const sender = page.locator('.chat-message .message-sender').first();
  await expect(sender).toContainText(longName);
  await expect(sender.locator('.message-sender-owner')).toBeVisible();
  // 每条消息都有昵称，但气泡宽度只由正文决定。
  await expect(page.locator('.message-sender')).toHaveCount(2);
  await expect(page.locator('.chat-message .message').first()).toHaveText('你好');
  const senderBox = await sender.boundingBox();
  const bubbleBox = await page.locator('.chat-message .message').first().boundingBox();
  expect(bubbleBox!.width).toBeLessThan(senderBox!.width);
});
