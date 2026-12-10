import { test, expect, type Page } from '@playwright/test';

type Calls = string[];

async function mockChats(page: Page): Promise<Calls> {
  const calls: Calls = [];
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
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
    else if (path === '/conversations') {
      calls.push(request.method() + ' /conversations');
      json = [
        {
          peer: { id: 2, name: '张伟' },
          unread_count: 0,
          last: { body: '你好', created_at: '2026-12-10T09:00:00', sender_id: 2 },
        },
        {
          peer: { id: 3, name: '李娜' },
          unread_count: 0,
          last: { body: '收到', created_at: '2026-12-10T09:05:00', sender_id: 3 },
        },
      ];
    } else if (/^\/conversations\/\d+$/.test(path))
      json = {
        id: Number(path.split('/')[2]),
        name: path.endsWith('2') ? '张伟' : '李娜',
        can_message: true,
        blocked_by_me: false,
      };
    else if (path === '/chats') {
      calls.push(request.method() + ' /chats');
      json = [
        { id: 2, title: '机器学习小组', unread_count: 0, last_body: '开会', last_at: '2026-12-10T09:10:00' },
        { id: 3, title: '前端组', unread_count: 0, last_body: '排期', last_at: '2026-12-10T09:12:00' },
      ];
    } else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (path === '/me/posts') json = [];
    else if (/\/messages\b/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) {
      calls.push(request.method() + ' ' + path);
      json = [];
    } else if (path.endsWith('/info'))
      json = {
        id: Number(path.split('/')[2]),
        title: '机器学习小组',
        owner: { id: 1 },
        members: [{ id: 1, name: '林知夏', is_owner: true, left: false }],
        can_send: true,
        history_after_id: 0,
      };
    else if (path.includes('/read')) calls.push(request.method() + ' ' + path);
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  return calls;
}

const rows = (page: Page) => page.locator('.conversations a.row');
/** 统计会话列表相关请求，用于确认搜索不会额外拉取数据。 */
const listRequests = (calls: Calls) =>
  calls.filter((call) => call.endsWith(' /conversations') || call.endsWith(' /chats')).length;

test('按会话名称过滤私信与群聊，保留分组并隐藏空分组', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const calls = await mockChats(page);
  await page.goto('/#/chats?peer=2');
  const chatHead = page.locator('.chathead h3');
  await expect(chatHead).toHaveText('张伟');
  // 默认「联系人」列表：系统通知 + 两个私信，群聊不在其中。
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole('button', { name: '联系人', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.conversations a[href="#/chats?chat=2"]')).toHaveCount(0);

  // 切到「组队群聊」只显示群聊。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('.conversations a[href="#/chats?chat=3"]')).toBeVisible();
  await expect(page.locator('.conversations a[href="#/chats?peer=2"]')).toHaveCount(0);
  // 切换列表不影响右侧聊天窗口。
  await expect(chatHead).toHaveText('张伟');

  const search = page.getByLabel('搜索会话');
  // 等待首次加载的多轮请求结束，再取基准值。
  await page.waitForTimeout(800);
  const requestsBefore = listRequests(calls);
  await search.fill('机');
  await page.waitForTimeout(400);
  // 搜索复用已加载的列表数据，不额外请求会话数据。
  expect(listRequests(calls)).toBe(requestsBefore);
  // 搜索时两个分组同时参与匹配，只保留有结果的分组标题。
  await expect(page.getByRole('heading', { name: '组队群聊' })).toBeVisible();
  await expect(page.locator('.conversations .conversation-list-title').first()).toHaveClass(/sr-only/);
  await expect(page.locator('.conversations a[href="#/chats?chat=2"]')).toBeVisible();
  await expect(page.locator('.conversations a[href="#/chats?chat=3"]')).toHaveCount(0);
  await expect(page.locator('.conversations a[href="#/chats?peer=3"]')).toHaveCount(0);
  // 系统通知名称不含关键词，也被过滤掉。
  await expect(page.locator('.conversations a[href="#/chats?view=notices"]')).toHaveCount(0);

  // 右侧聊天窗口保持不变，不会被搜索打开或关闭。
  await expect(chatHead).toHaveText('张伟');
  await expect(page).toHaveURL(/peer=2/);

  // 中文姓名同样可匹配，此时群聊分组整体隐藏。
  await search.fill('李');
  await expect(page.locator('.conversations a[href="#/chats?peer=3"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: '组队群聊' })).toHaveCount(0);
  await expect(page.locator('.conversations .conversation-list-title').first()).not.toHaveClass(
    /sr-only/,
  );

  // 无匹配时给出明确提示。
  await search.fill('不存在的会话');
  await expect(page.getByText('没有匹配的会话')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);

  // 清空搜索恢复完整列表，并回到之前选中的分组。
  await page.getByRole('button', { name: '清空搜索' }).click();
  await expect(search).toHaveValue('');
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByRole('button', { name: '组队群聊', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // 点击「联系人」切回私信列表。
  await page.getByRole('button', { name: '联系人', exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('.conversations a[href="#/chats?peer=2"]')).toHaveClass(/active/);
});

test('搜索不改变草稿，当前会话不在结果中仍保留右侧窗口', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(page);
  await page.goto('/#/chats?peer=2');
  const input = page.getByLabel('私信内容');
  await input.fill('尚未发送的草稿');

  await page.getByLabel('搜索会话').fill('前端');
  await expect(page.locator('.conversations a[href="#/chats?peer=2"]')).toHaveCount(0);
  // 当前会话不在筛选结果里，右侧聊天窗口与草稿保持不变。
  await expect(page.locator('.chathead h3')).toHaveText('张伟');
  await expect(input).toHaveAttribute('data-value', '尚未发送的草稿');
  await expect(input).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  await page.getByLabel('搜索会话').fill('');
  await expect(page.locator('.conversations a[href="#/chats?peer=2"]')).toHaveClass(/active/);
  await expect(input).toHaveAttribute('data-value', '尚未发送的草稿');
});
