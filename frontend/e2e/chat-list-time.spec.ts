import { test, expect, type Page } from '@playwright/test';

const pad2 = (value: number) => String(value).padStart(2, '0');
const stamp = (date: Date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:00`;

const relative = (days: number, hour = 9, minute = 5) => {
  const now = new Date();
  return stamp(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, hour, minute));
};

async function mockChats(
  page: Page,
  conversations: unknown[],
  chats: unknown[],
  notices: unknown[] = [],
) {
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
    else if (path.endsWith('/info'))
      json = {
        id: 2,
        title: '测试群',
        owner: { id: 2 },
        members: [{ id: 2, name: '联系人2', is_owner: true, left: false }],
        can_send: true,
        history_after_id: 0,
      };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = notices;
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) json = [];
    else if (path === '/me/posts') json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
}

test('会话列表显示最近消息时间：今天时限时分，昨天显示昨天，更早显示日期', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const today = new Date();
  void today;
  const todayTime = '09:05';
  const lastYear = new Date(today.getFullYear() - 1, 11, 31, 12, 0);

  await mockChats(
    page,
    [
      {
        peer: { id: 2, name: '联系人2' },
        unread_count: 1,
        last: { body: '刚刚的消息', created_at: relative(0), sender_id: 2, recalled_at: null },
      },
      {
        peer: { id: 3, name: '联系人3' },
        unread_count: 0,
        last: { body: '昨天的消息', created_at: relative(1), sender_id: 1, recalled_at: null },
      },
      {
        peer: { id: 4, name: '联系人4' },
        unread_count: 0,
        last: { body: '前几天的消息', created_at: relative(5), sender_id: 2, recalled_at: null },
      },
      {
        peer: { id: 5, name: '联系人5' },
        unread_count: 0,
        last: { body: '去年的消息', created_at: stamp(lastYear), sender_id: 2, recalled_at: null },
      },
      { peer: { id: 6, name: '联系人6' }, unread_count: 0, last: null },
    ],
    [
      {
        id: 2,
        title: '测试群',
        unread_count: 2,
        last_body: '群消息',
        last_at: relative(1),
        created_at: relative(30),
      },
      {
        id: 3,
        title: '新建但还没聊过的群',
        unread_count: 0,
        last_body: null,
        last_at: null,
        created_at: relative(3, 11, 20),
      },
    ],
    [
      {
        id: 9,
        body: '你的帖子已通过审核。',
        post_id: null,
        is_read: false,
        created_at: relative(1, 20, 30),
      },
    ],
  );

  const timeOf = (selector: string) =>
    page.locator(`.conversations a[href="${selector}"] .conversation-time`);

  await expect(timeOf('#/chats?peer=2')).toHaveText(todayTime);
  await expect(timeOf('#/chats?peer=3')).toHaveText('昨天');
  const five = new Date();
  five.setDate(five.getDate() - 5);
  await expect(timeOf('#/chats?peer=4')).toHaveText(
    `${pad2(five.getMonth() + 1)}-${pad2(five.getDate())}`,
  );
  await expect(timeOf('#/chats?peer=5')).toHaveText(
    `${lastYear.getFullYear()}-${pad2(lastYear.getMonth() + 1)}-${pad2(lastYear.getDate())}`,
  );
  // 没有消息的会话不伪造时间，也不显示时间元素。
  await expect(timeOf('#/chats?peer=6')).toHaveCount(0);
  // 群聊在另一个分组列表里，切换后检查时间。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await expect(timeOf('#/chats?chat=2')).toHaveText('昨天');
  // 群聊还没有消息时，显示建群时间。
  const three = new Date();
  three.setDate(three.getDate() - 3);
  await expect(timeOf('#/chats?chat=3')).toHaveText(
    `${pad2(three.getMonth() + 1)}-${pad2(three.getDate())}`,
  );
  await expect(timeOf('#/chats?chat=3')).toHaveAttribute('title', '建群时间');
  await page.getByRole('button', { name: '联系人', exact: true }).click();
  // 系统通知显示最新一条通知的时间。
  await expect(timeOf('#/chats?view=notices')).toHaveText('昨天');

  // 时间列宽度稳定，且不挤压标题与摘要。
  const widths = await page
    .locator('.conversations .conversation-time')
    .evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().width)),
    );
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(30);
  const rows = await page.locator('.conversations a.row').evaluateAll((elements) =>
    elements.map((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    })),
  );
  for (const row of rows) expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);

  // 窗口变窄（侧栏 210px）时隐藏时间，优先保留名称与摘要。
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(page.locator('.conversations .conversation-time').first()).toBeHidden();
  const sidebar = await page.locator('.conversations').evaluate((element) => element.clientWidth);
  expect(sidebar).toBeLessThan(230);
  await expect(
    page.locator('.conversations a[href="#/chats?peer=2"] .conversation-summary'),
  ).toBeVisible();

  // 恢复宽窗口后时间重新出现。
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(timeOf('#/chats?peer=2')).toBeVisible();
});

test('系统通知没有通知时，不显示伪造的时间', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(page, [], []);
  await expect(
    page.locator('.conversations a[href="#/chats?view=notices"] .conversation-time'),
  ).toHaveCount(0);
});
