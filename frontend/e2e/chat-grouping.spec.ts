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
  await expect(page.getByRole('heading', { name: '最近联系' })).toBeVisible();
}

test('私信连续同人消息只显示一次头像，发送者或时间分隔变化时恢复', async ({ page }) => {
  const rows = [
    message(1, '消息一', 2, '联系人2', 0),
    message(2, '消息二', 2, '联系人2', 2),
    message(3, '消息三', 1, '当前用户', 3),
    message(4, '消息四', 2, '联系人2', 4),
    message(5, '消息五', 2, '联系人2', 10),
  ];
  await mockChats(page, rows);
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(page.getByText('消息五', { exact: true })).toBeVisible();

  await expect(page.locator('.chat-message')).toHaveCount(5);
  await expect(
    page.locator('.chat-message-content > .avatar:not(.avatar-placeholder)'),
  ).toHaveCount(4);
  await expect(page.locator('.chat-message-content > .avatar-placeholder')).toHaveCount(1);
  await expect(page.locator('.chat-message').nth(1)).toHaveClass(/grouped/);
  await expect(page.locator('.chat-message').nth(3)).not.toHaveClass(/grouped/);
  await expect(page.locator('.chat-message').nth(4)).not.toHaveClass(/grouped/);
  // 聚合只影响头像与昵称，每条消息仍可独立操作。
  await expect(page.locator('.chat-message .msg-dot-btn')).toHaveCount(5);
});

test('群聊连续同人消息隐藏重复昵称，换人或时间分隔时恢复', async ({ page }) => {
  const rows = [
    message(1, '群消息一', 2, '联系人2', 0),
    message(2, '群消息二', 2, '联系人2', 1),
    message(3, '群消息三', 3, '联系人3', 2),
    message(4, '群消息四', 3, '联系人3', 3),
    message(5, '群消息五', 3, '联系人3', 20),
  ];
  await mockChats(page, rows);
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('群消息五');

  await expect(page.locator('.chat-message')).toHaveCount(5);
  await expect(page.locator('.chat-message .message-sender')).toHaveCount(3);
  const firstSender = page.locator('.chat-message .message-sender').first();
  await expect(firstSender).toContainText('联系人2');
  await expect(firstSender.locator('.message-sender-owner')).toHaveText('群主');
  await expect(page.locator('.chat-message .message-sender-owner')).toHaveCount(1);
  await expect(page.locator('.chat-message .message')).toHaveText([
    '群消息一',
    '群消息二',
    '群消息三',
    '群消息四',
    '群消息五',
  ]);
  await expect(page.locator('.chat-message-content > .avatar-placeholder')).toHaveCount(2);
  await expect(page.locator('.chat-message').nth(1)).toHaveClass(/grouped/);
  await expect(page.locator('.chat-message').nth(3)).toHaveClass(/grouped/);
  await expect(page.locator('.chat-message').nth(4)).not.toHaveClass(/grouped/);
  await expect(page.locator('.chat-message .msg-dot-btn')).toHaveCount(5);
});

test('群聊中自己的消息显示真实昵称，群主标签保留', async ({ page }) => {
  const rows = [
    message(1, '对方消息一', 2, '联系人2', 0),
    message(2, '我的消息一', 1, '林知夏', 1),
    message(3, '我的消息二', 1, '林知夏', 2),
    message(4, '对方消息二', 3, '联系人3', 3),
  ];
  await mockChats(page, rows, 1);
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('对方消息二');

  const own = page.locator('.chat-message.own');
  await expect(own).toHaveCount(2);
  // 自己的首条消息展示真实昵称与群主标签，连续消息不重复昵称。
  await expect(own.first().locator('.message-sender')).toHaveText([/林知夏/]);
  await expect(own.first().locator('.message-sender-owner')).toHaveText('群主');
  await expect(own.nth(1).locator('.message-sender')).toHaveCount(0);
  // 其他发送者与自己的首条消息按真实昵称展示。
  await expect(page.locator('.message-sender')).toHaveText([/联系人2/, /林知夏/, '联系人3']);
  // 头像、右对齐与操作权限保持不变。
  await expect(own.locator('.chat-message-content > .avatar')).toHaveCount(2);
  await expect(own.locator('.msg-dot-btn')).toHaveCount(2);
  const ownBubble = await own.first().locator('.message').boundingBox();
  const otherBubble = await page.locator('.chat-message').first().locator('.message').boundingBox();
  expect(ownBubble!.x).toBeGreaterThan(otherBubble!.x);
});

test('长群昵称放在气泡上方，不再撑宽消息气泡', async ({ page }) => {
  const longName = '用机器学习读懂城市的呼吸的同学';
  const rows = [message(1, '你好', 2, longName, 0), message(2, '世界', 2, longName, 1)];
  await mockChats(page, rows);
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('世界');

  const sender = page.locator('.chat-message .message-sender').first();
  await expect(sender).toContainText(longName);
  await expect(sender.locator('.message-sender-owner')).toBeVisible();
  await expect(page.locator('.message-sender')).toHaveCount(1);
  await expect(page.locator('.chat-message .message').first()).toHaveText('你好');
  const senderBox = await sender.boundingBox();
  const bubbleBox = await page.locator('.chat-message .message').first().boundingBox();
  expect(bubbleBox!.width).toBeLessThan(senderBox!.width);
});
