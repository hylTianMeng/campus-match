import { test, expect, type Page } from '@playwright/test';

const MIN = 96;
const MAX = 160;

async function mockDm(page: Page) {
  const posts: string[] = [];
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(4);
    const method = route.request().method();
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
          peer: { id: 2, name: '联系人2' },
          unread_count: 0,
          last: { body: '你好', created_at: '2026-12-08T09:05:00', sender_id: 2 },
        },
        { peer: { id: 3, name: '联系人3' }, unread_count: 0, last: null },
      ];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: Number(path.split('/')[2]), can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [];
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (method === 'POST' && /^\/messages\/\d+$/.test(path)) {
      posts.push((JSON.parse(route.request().postData() ?? '{}') as { body: string }).body);
      json = { id: 99 };
    } else if (/^\/messages\/\d+$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  return posts;
}

test('输入框空态紧凑、随内容增高、超过上限内部滚动', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDm(page);
  await page.goto('/#/chats?peer=2');
  const box = page.getByLabel('私信内容');
  await expect(box).toBeVisible();

  const height = async () => (await box.boundingBox())!.height;
  await expect.poll(height).toBeCloseTo(MIN, 0);

  // 单行不增高。
  await box.fill('你好');
  await expect.poll(height).toBeCloseTo(MIN, 0);

  // 多行按内容增长，但不超过上限。
  await box.fill(Array.from({ length: 6 }, (_, i) => `第 ${i + 1} 行`).join('\n'));
  const grown = await height();
  expect(grown).toBeGreaterThan(MIN);
  await expect(box).toHaveCSS('overflow-y', 'hidden');

  // 超过上限后固定为最大高度并出现内部滚动。
  await box.fill(Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 行`).join('\n'));
  await expect.poll(height).toBeCloseTo(MAX, 0);
  await expect(box).toHaveCSS('overflow-y', 'auto');
  expect(await box.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

  // 清空后回到初始高度。
  await box.fill('');
  await expect.poll(height).toBeCloseTo(MIN, 0);
});

test('发送清空后恢复高度，切换会话按各自草稿重新测量', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const posts = await mockDm(page);
  await page.goto('/#/chats?peer=2');
  const box = page.getByLabel('私信内容');
  const height = async () => (await box.boundingBox())!.height;

  // Shift+Enter 只换行不发送。
  await box.click();
  await box.type('第一行');
  for (const line of ['第二行', '第三行', '第四行', '第五行', '第六行']) {
    await page.keyboard.press('Shift+Enter');
    await box.type(line);
  }
  expect(posts).toEqual([]);
  expect(await box.getAttribute('data-value')).toBe('第一行\n第二行\n第三行\n第四行\n第五行\n第六行');
  const multiline = await height();
  expect(multiline).toBeGreaterThan(MIN);

  // Enter 发送后清空并恢复初始高度。
  await page.keyboard.press('Enter');
  await expect.poll(() => posts.length).toBe(1);
  await expect(box).toHaveAttribute('data-value', '');
  await expect.poll(height).toBeCloseTo(MIN, 0);

  // 草稿在会话间各自保留，切换后按目标草稿高度重新测量。
  const draft = '第二会话的草稿\n第二行\n第三行\n第四行\n第五行';
  await box.fill(draft);
  const draftHeight = await height();
  expect(draftHeight).toBeGreaterThan(MIN);
  await page.locator('.conversations a[href="#/chats?peer=3"]').click();
  await expect(box).toHaveAttribute('data-value', '');
  await expect.poll(height).toBeCloseTo(MIN, 0);
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(box).toHaveAttribute('data-value', draft);
  await expect.poll(height).toBeCloseTo(draftHeight, 0);
});
