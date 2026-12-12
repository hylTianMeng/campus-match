import { test, expect, type Page } from '@playwright/test';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 延迟列表与群聊信息接口，模拟真实加载顺序。 */
async function mockSlowChats(page: Page) {
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname.slice(4);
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
      await wait(500);
      json = [
        {
          peer: { id: 2, name: '张伟' },
          unread_count: 1,
          last: { body: '你好', created_at: '2026-12-10T09:00:00', sender_id: 2 },
        },
        {
          peer: { id: 3, name: '李娜' },
          unread_count: 0,
          last: { body: '收到', created_at: '2026-12-10T09:05:00', sender_id: 3 },
        },
      ];
    } else if (path === '/chats') {
      await wait(600);
      json = [
        {
          id: 2,
          title: '机器学习小组',
          unread_count: 0,
          last_body: '开会',
          last_at: '2026-12-10T09:10:00',
        },
      ];
    } else if (path.endsWith('/info')) {
      await wait(900);
      json = {
        id: 2,
        title: '机器学习小组',
        owner: { id: 2 },
        members: [
          { id: 2, name: '张伟', is_owner: true, left: false },
          { id: 3, name: '李娜', is_owner: false, left: false },
        ],
        can_send: true,
        is_owner: false,
        history_after_id: 0,
      };
    } else if (path === '/unread') {
      await wait(400);
      json = { messages: 1, chats: 0, notices: 0 };
    } else if (path === '/notices') {
      await wait(700);
      json = [
        {
          id: 1,
          body: '你的帖子已通过审核。',
          post_id: null,
          is_read: false,
          created_at: '2026-12-10T09:00:00',
        },
      ];
    } else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) json = [];
    else if (/^\/conversations\/\d+$/.test(path)) {
      await wait(900);
      json = { id: 2, name: '张伟', can_message: true, blocked_by_me: false };
    }
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
}

/** 记录页面加载期间的布局偏移（含用户操作引发的偏移，用于观察视觉跳动）。 */
const trackVisualShifts = () => {
  (window as unknown as { __visual: number }).__visual = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as (PerformanceEntry & { value: number })[]) {
      (window as unknown as { __visual: number }).__visual += entry.value;
    }
  }).observe({ type: 'layout-shift', buffered: true } as PerformanceObserverInit);
};

const resetVisual = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { __visual: number }).__visual = 0;
  });

const readVisual = (page: Page) =>
  page.evaluate(() => (window as unknown as { __visual: number }).__visual as number);

test('切换到系统通知不会闪现加载块，也不会移动通知列表', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.addInitScript(trackVisualShifts);
  await mockSlowChats(page);
  await page.goto('/#/chats');
  await expect(page.getByRole('button', { name: '联系人', exact: true })).toBeVisible();
  await resetVisual(page);

  await page.locator('.conversations a[href="#/chats?view=notices"]').click();
  // 通知还在加载时也不出现整块「正在加载…」占位。
  await expect(page.locator('.empty.plain')).toHaveCount(0);
  await expect(page.getByText('你的帖子已通过审核。')).toBeVisible();
  await page.waitForTimeout(600);
  expect(await readVisual(page)).toBeLessThan(0.01);
});

test('私信与群聊标题栏等高，切换会话时消息区不上下移动', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await mockSlowChats(page);

  const headHeight = async (url: string) => {
    await page.goto(url);
    await expect(page.locator('.chathead')).toBeVisible();
    if (url.includes('chat=')) await expect(page.locator('.chat-members')).toHaveText('2 位成员');
    return (await page.locator('.chathead').boundingBox())!.height;
  };
  const dm = await headHeight('/#/chats?peer=2');
  const group = await headHeight('/#/chats?chat=2');
  expect(Math.abs(dm - group)).toBeLessThanOrEqual(1);
});

test('会话信息返回前后输入区保持挂载，聊天区高度不变', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await mockSlowChats(page);
  await page.goto('/#/chats');
  await expect(page.getByRole('button', { name: '联系人', exact: true })).toBeVisible();

  const bodyHeight = async () => (await page.locator('.chat-body').boundingBox())!.height;
  const input = page.getByLabel('私信内容');

  // 私信：对方信息未返回时输入区已挂载且可编辑，工具按钮也不会先变灰再恢复。
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(input).toBeVisible();
  await expect(input).toBeEnabled();
  // 加载完成前发送按钮不可用（避免提前点击）。
  await expect(page.locator('.composer-send')).toBeDisabled();
  const dmBefore = await bodyHeight();
  await expect(page.locator('.composer-send')).toBeDisabled();
  expect(await input.evaluate((el) => el.isConnected)).toBe(true);
  expect(Math.abs((await bodyHeight()) - dmBefore)).toBeLessThanOrEqual(1);
  // 输入区始终是同一个 DOM 节点，文字与按钮不会闪烁。
  const dmHandle = await input.elementHandle();
  await input.fill('草稿');
  expect(await dmHandle!.evaluate((el) => el.isConnected)).toBe(true);
  await expect(page.locator('.composer-send')).toBeEnabled();

  // 群聊：同样常驻，输入与工具可用，发送按钮等信息返回后才可用。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  const groupInput = page.getByLabel('群聊内容');
  await expect(groupInput).toBeVisible();
  await expect(groupInput).toBeEnabled();
  const groupBefore = await bodyHeight();
  await expect(page.locator('.composer-send')).toBeDisabled();
  expect(Math.abs((await bodyHeight()) - groupBefore)).toBeLessThanOrEqual(1);
});

test('切换私信时输入区不重建，文字与按钮不会闪烁', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await mockSlowChats(page);
  await page.goto('/#/chats?peer=2');
  const input = page.getByLabel('私信内容');
  await expect(input).toBeEnabled();
  await input.fill('未发送的草稿');

  const handle = await input.elementHandle();
  await page.locator('.conversations a[href="#/chats?peer=3"]').click();
  // 输入框与发送按钮始终是同一批 DOM 节点，草稿随会话切换。
  await expect(input).toHaveAttribute('data-value', '');
  expect(await handle!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page.locator('.composer-send')).toHaveCount(1);
});

/** 记录页面加载期间的布局偏移。 */
const trackCls = () => {
  (window as unknown as { __cls: number }).__cls = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as (PerformanceEntry & {
      hadRecentInput: boolean;
      value: number;
    })[])
      if (!entry.hadRecentInput) {
        (window as unknown as { __cls: number }).__cls += entry.value;
      }
  }).observe({ type: 'layout-shift', buffered: true } as PerformanceObserverInit);
};

const readCls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __cls: number }).__cls as number);

test('首屏加载不插入整块加载占位，群聊标题栏高度提前占位', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.addInitScript(trackCls);
  await mockSlowChats(page);
  await page.goto('/#/chats?chat=2');

  // 列表加载中不再出现会把面板挤下去的整块「正在加载…」占位。
  await expect(page.locator('.empty.plain')).toHaveCount(0);
  const panelTopBefore = (await page.locator('.panel.chat').boundingBox())!.y;

  // 群聊信息返回前后，标题栏与面板位置保持不变。
  await expect(page.locator('.chathead')).toBeVisible();
  const headHeightBefore = (await page.locator('.chathead').boundingBox())!.height;
  await expect(page.locator('.chat-members')).toHaveText('2 位成员');
  const headHeightAfter = (await page.locator('.chathead').boundingBox())!.height;
  expect(Math.abs(headHeightAfter - headHeightBefore)).toBeLessThanOrEqual(1);
  expect(Math.abs((await page.locator('.panel.chat').boundingBox())!.y - panelTopBefore)).toBeLessThanOrEqual(1);

  await page.waitForTimeout(1200);
  // 累计布局偏移应远低于「需要改进」的 0.1 阈值。
  expect(await readCls(page)).toBeLessThan(0.02);
});

test('私信列表加载完成后页面不发生明显跳动', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.addInitScript(trackCls);
  await mockSlowChats(page);
  await page.goto('/#/chats');
  await expect(page.getByRole('button', { name: '联系人', exact: true })).toBeVisible();
  await expect(page.locator('.conversations a[href="#/chats?peer=2"]')).toBeVisible();
  await page.waitForTimeout(1200);
  expect(await readCls(page)).toBeLessThan(0.02);
});
