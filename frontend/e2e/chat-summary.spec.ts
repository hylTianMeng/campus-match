import { test, expect, type Page, type WebSocketRoute } from '@playwright/test';

const pad2 = (value: number) => String(value).padStart(2, '0');
const at = (minutesAgo: number) => {
  const at = new Date(Date.now() - minutesAgo * 60000);
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}T${pad2(at.getHours())}:${pad2(at.getMinutes())}:00`;
};

const longBody =
  '这是一条特别长的消息摘要，用来检查会话列表在窄侧栏里是否会正确省略，而不是把整个侧栏撑开或者换行成多行显示。';

async function mockChats(page: Page, conversations: unknown[], chats: unknown[], notices = 0) {
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket('**/api/ws', (socket) => {
    sockets.push(socket);
  });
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
    else if (path === '/unread') json = { messages: 2, chats: 1, notices };
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) json = [];
    else if (path === '/me/posts' || path.startsWith('/notices')) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
  return sockets;
}

test('会话列表展示最新消息摘要，长内容单行省略', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(
    page,
    [
      {
        peer: { id: 2, name: '联系人2' },
        unread_count: 2,
        last: { body: '好呀，几点集合\n第二行也要折叠', created_at: at(3) },
      },
      {
        peer: { id: 3, name: '联系人3' },
        unread_count: 0,
        last: { body: longBody, created_at: at(30) },
      },
      { peer: { id: 4, name: '联系人4' }, unread_count: 0, last: null },
      {
        peer: { id: 5, name: '联系人5' },
        unread_count: 0,
        last: {
          body: '[已撤回]',
          created_at: at(8),
          sender_id: 5,
          recalled_at: at(8),
        },
      },
      {
        peer: { id: 6, name: '联系人6' },
        unread_count: 0,
        last: {
          body: '[已撤回]',
          created_at: at(9),
          sender_id: 1,
          recalled_at: at(9),
        },
      },
    ],
    [
      {
        id: 2,
        title: '测试群',
        unread_count: 1,
        last_body: '[已撤回]',
        last_at: at(5),
        last_sender_id: 2,
        last_sender_name: '联系人2',
        last_recalled_at: at(5),
      },
      { id: 3, title: '另一个群', unread_count: 0, last_body: null, last_at: null },
      {
        id: 4,
        title: '我撤回的群',
        unread_count: 0,
        last_body: '[已撤回]',
        last_at: at(6),
        last_sender_id: 1,
        last_sender_name: '林知夏',
        last_recalled_at: at(6),
      },
    ],
    3,
  );

  const dmRow = page.locator('.conversations a[href="#/chats?peer=2"]');
  await expect(dmRow.locator('.conversation-summary')).toHaveText('好呀，几点集合 第二行也要折叠');
  await expect(dmRow.locator('h3')).toHaveText('联系人2');

  const summary = page.locator('.conversations a[href="#/chats?peer=3"] .conversation-summary');
  await expect(summary).toHaveText(longBody);
  const metrics = await summary.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      whiteSpace: style.whiteSpace,
      overflow: style.overflow,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      lines: Math.round(
        element.getBoundingClientRect().height / parseFloat(style.lineHeight || '16'),
      ),
    };
  });
  expect(metrics.whiteSpace).toBe('nowrap');
  expect(metrics.overflow).toBe('hidden');
  expect(metrics.lines).toBe(1);
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);

  // 没有消息的会话不伪造摘要。
  await expect(
    page.locator('.conversations a[href="#/chats?peer=4"] .conversation-summary'),
  ).toHaveCount(0);
  // 群聊摘要使用已有 last_body，撤回消息显示撤回提示；空群聊不显示摘要。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await expect(
    page.locator('.conversations a[href="#/chats?chat=2"] .conversation-summary'),
  ).toHaveText('联系人2 撤回了一条消息');
  await expect(
    page.locator('.conversations a[href="#/chats?chat=4"] .conversation-summary'),
  ).toHaveText('你撤回了一条消息');
  await expect(
    page.locator('.conversations a[href="#/chats?chat=3"] .conversation-summary'),
  ).toHaveCount(0);
  // 私信撤回摘要同样区分自己与他人。
  await page.getByRole('button', { name: '联系人', exact: true }).click();
  await expect(
    page.locator('.conversations a[href="#/chats?peer=5"] .conversation-summary'),
  ).toHaveText('联系人5 撤回了一条消息');
  await expect(
    page.locator('.conversations a[href="#/chats?peer=6"] .conversation-summary'),
  ).toHaveText('你撤回了一条消息');
  // 系统通知使用已有未读数据，不额外请求通知列表。
  await expect(
    page.locator('.conversations a[href="#/chats?view=notices"] .conversation-summary'),
  ).toHaveText('3 条未读通知');
});

test('收到新消息事件后摘要同步刷新，侧栏不被长文本撑宽', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const conversations = [
    {
      peer: { id: 2, name: '联系人2' },
      unread_count: 0,
      last: { body: '旧摘要', created_at: at(10) },
    },
  ];
  const sockets = await mockChats(page, conversations, []);
  const summary = page.locator('.conversations a[href="#/chats?peer=2"] .conversation-summary');
  await expect(summary).toHaveText('旧摘要');

  conversations[0].last = { body: '新到的消息', created_at: at(0) };
  sockets[0].send(JSON.stringify({ type: 'dm.changed', peer_id: 2 }));
  await expect(summary).toHaveText('新到的消息');

  const metrics = await page.locator('.conversations').evaluate((element) => ({
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
});
