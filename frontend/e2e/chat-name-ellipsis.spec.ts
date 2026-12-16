import { test, expect, type Page } from '@playwright/test';

const LONG_GROUP = '用机器学习读懂城市的呼吸';
const LONG_PEER = '信息科学技术学院智能系统实验室联系同学';

const pad2 = (value: number) => String(value).padStart(2, '0');
/** 生成「今天」的固定时刻，避免测试依赖具体日期。 */
const todayAt = (hour: number, minute: number) => {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T${pad2(hour)}:${pad2(minute)}:00`;
};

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
      json = { id: 2, name: LONG_PEER, can_message: true, blocked_by_me: false };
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

test('长会话名单行省略，不增高行、也不挤压时间与角标', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(
    page,
    [
      {
        peer: { id: 2, name: LONG_PEER },
        unread_count: 5,
        last: { body: '你好', created_at: todayAt(9, 5), sender_id: 2 },
      },
      {
        peer: { id: 3, name: '短名' },
        unread_count: 0,
        last: { body: '你好', created_at: todayAt(9, 6), sender_id: 2 },
      },
    ],
    [
      {
        id: 2,
        title: LONG_GROUP,
        unread_count: 2,
        last_body: '你好',
        last_at: todayAt(9, 7),
      },
    ],
  );

  const row = (href: string) => page.locator(`.conversations a[href="${href}"]`);
  const groupTitle = row('#/chats?chat=2').locator('h3');
  const peerTitle = row('#/chats?peer=2').locator('h3');

  // 联系人列表：私信名称单行省略，完整名称通过 title 查看。
  await expect(peerTitle).toHaveCSS('white-space', 'nowrap');
  await expect(peerTitle).toHaveCSS('overflow', 'hidden');
  await expect(peerTitle).toHaveCSS('text-overflow', 'ellipsis');
  await expect(peerTitle).toHaveAttribute('title', LONG_PEER);
  const peopleHeights = await page.locator('.conversations a.row').evaluateAll((elements) =>
    elements.map((element) => Math.round(element.getBoundingClientRect().height)),
  );

  // 切到组队群聊列表检查群名。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await expect(groupTitle).toHaveCSS('white-space', 'nowrap');
  await expect(groupTitle).toHaveCSS('overflow', 'hidden');
  await expect(groupTitle).toHaveCSS('text-overflow', 'ellipsis');
  await expect(groupTitle).toHaveAttribute('title', LONG_GROUP);

  // 长名称不会撑高会话行：两个列表内的行高基本一致。
  const groupHeights = await page.locator('.conversations a.row').evaluateAll((elements) =>
    elements.map((element) => Math.round(element.getBoundingClientRect().height)),
  );
  const heights = [...peopleHeights, ...groupHeights];
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(4);
  // 长名称被截断，实际渲染宽度小于文字完整宽度。
  expect(
    await groupTitle.evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);

  // 时间与未读角标仍完整显示，未被名称挤掉。
  await expect(row('#/chats?chat=2').locator('.conversation-time')).toHaveText('09:07');
  await expect(row('#/chats?chat=2').locator('.conversation-unread')).toHaveText('2');
  const groupRows = await page.locator('.conversations a.row').evaluateAll((elements) =>
    elements.map((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    })),
  );
  for (const item of groupRows) expect(item.scrollWidth).toBeLessThanOrEqual(item.clientWidth + 1);

  await page.getByRole('button', { name: '联系人', exact: true }).click();
  await expect(row('#/chats?peer=2').locator('.conversation-unread')).toHaveText('5');
  const peopleRows = await page.locator('.conversations a.row').evaluateAll((elements) =>
    elements.map((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    })),
  );
  for (const item of peopleRows) expect(item.scrollWidth).toBeLessThanOrEqual(item.clientWidth + 1);
});
