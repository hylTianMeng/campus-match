import { test, expect, type Page, type WebSocketRoute } from '@playwright/test';

const message = (id: number, body: string) => ({
  id,
  body,
  sender_id: 2,
  sender_name: '联系人2',
  created_at: '2026-12-01T12:00:00',
  attachment_filename: null,
});

async function setup(page: Page) {
  const model = {
    user: 1,
    delay: new Map<string, number>(),
    status: new Map<string, number>(),
    rows: new Map<string, ReturnType<typeof message>[]>([
      ['dm:2', [message(1, 'A历史')]],
      ['dm:3', [message(2, 'B历史')]],
      ['dm:4', []],
      ['group:2', [message(3, '群聊历史')]],
    ]),
    groups: [2],
    reads: [] as string[],
    requests: [] as string[],
    sockets: [] as WebSocketRoute[],
  };
  await page.routeWebSocket('**/api/ws', (socket) => {
    model.sockets.push(socket);
  });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(4);
    let json: unknown = {};
    let status = 200;
    if (path === '/auth/me')
      json = {
        id: model.user,
        name: '当前用户',
        email: 'test@example.test',
        profile_complete: true,
        verified: true,
        banned: false,
        is_admin: false,
      };
    else if (path === '/conversations')
      json = [2, 3, 4].map((id) => ({ peer: { id, name: '联系人' + id }, unread_count: 0 }));
    else if (/^\/conversations\/\d+$/.test(path))
      json = {
        id: Number(path.split('/')[2]),
        name: '联系人' + path.split('/')[2],
        can_message: true,
        blocked_by_me: false,
      };
    else if (path === '/chats')
      json = model.groups.map((id) => ({ id, title: '测试群' + id, unread_count: 0 }));
    else if (path.endsWith('/info'))
      json = { id: 2, title: '测试群2', owner: { id: 1 }, members: [], can_send: true };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path.includes('/read')) model.reads.push(path);
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path)) {
      const key = (path.startsWith('/messages') ? 'dm:' : 'group:') + path.split('/')[2];
      model.requests.push(key + ':' + url.searchParams.get('after'));
      // Capture response at request start to exercise late, obsolete results.
      json = (model.rows.get(key) ?? [])
        .filter((row) => row.id > Number(url.searchParams.get('after')))
        .slice(0, 200);
      status = model.status.get(key) ?? 200;
      if (status !== 200) json = { detail: status === 403 ? '无权访问' : '测试请求失败' };
      await new Promise((resolve) => setTimeout(resolve, model.delay.get(key) ?? 50));
    } else if (path === '/me/posts' || path.startsWith('/notices')) json = [];
    await route.fulfill({ status, json }).catch(() => {});
  });
  // Record every DOM commit, including transitory loading/empty states and mixed conversations.
  await page.addInitScript(() => {
    (window as any).chatFrames = [];
    new MutationObserver(() => {
      (window as any).chatFrames.push({
        hash: location.hash,
        text: document.querySelector('.chat-body')?.textContent ?? '',
        skeleton: !!document.querySelector('.chat-skeleton'),
        draft: (document.querySelector('.composer textarea') as HTMLTextAreaElement)?.value ?? '',
      });
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
  return model;
}

const open = async (page: Page, id: number) => {
  await page.getByRole('button', { name: '联系人', exact: true }).click();
  await page.locator(`.conversations a[href="#/chats?peer=${id}"]`).click();
};
const group = async (page: Page) => {
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
};

test('fast response never flashes loading or false empty; slow response shows only body skeleton', async ({
  page,
}) => {
  const model = await setup(page);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).chatFrames.some((f: any) => f.skeleton || f.text.includes('还没有消息')),
    ),
  ).toBe(false);
  model.delay.set('dm:3', 800);
  await open(page, 3);
  await expect(page.locator('.chat-skeleton')).toBeHidden();
  await expect(page.locator('.chat-skeleton')).toBeVisible();
  await expect(page.getByRole('heading', { name: '联系人3', exact: true }).last()).toBeVisible();
  await expect(page.getByText('B历史', { exact: true })).toBeVisible();
  await expect(page.locator('.chat-skeleton')).toBeHidden();
});

test('cached A-B-A and confirmed empty render immediately; DM/group equal IDs are isolated', async ({
  page,
}) => {
  const model = await setup(page);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  await open(page, 4);
  await expect(page.getByRole('heading', { name: '还没有消息' })).toBeVisible();
  model.delay.set('dm:2', 800);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible({ timeout: 300 });
  await group(page);
  await expect(page.locator('.message').filter({ hasText: '群聊历史' })).toBeVisible();
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
  model.delay.set('dm:4', 800);
  await open(page, 4);
  await expect(page.getByRole('heading', { name: '还没有消息' })).toBeVisible({ timeout: 300 });
  await page.waitForTimeout(300);
  await expect(page.locator('.chat-skeleton')).toBeHidden();
  model.delay.set('group:2', 800);
  await group(page);
  await expect(page.locator('.message').filter({ hasText: '群聊历史' })).toBeVisible({
    timeout: 300,
  });
});

test('rapid switches cancel obsolete responses, errors, drafts and read receipts', async ({
  page,
}) => {
  const model = await setup(page);
  model.delay.set('dm:2', 800);
  model.delay.set('dm:3', 800);
  model.status.set('dm:3', 500);
  await open(page, 2);
  await page.getByLabel('私信内容').fill('A草稿');
  await open(page, 3);
  await expect(page.getByLabel('私信内容')).toHaveAttribute('data-value', '');
  await open(page, 4);
  await expect(page.getByRole('heading', { name: '还没有消息' })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByText('测试请求失败')).toBeHidden();
  expect(model.reads.some((path) => /messages\/(2|3)\/read/.test(path))).toBe(false);
  expect(
    await page.evaluate(() =>
      (window as any).chatFrames.some(
        (f: any) =>
          f.hash.includes('peer=4') &&
          (f.text.includes('A历史') || f.text.includes('B历史') || f.draft === 'A草稿'),
      ),
    ),
  ).toBe(false);
  model.delay.set('dm:2', 50);
  await open(page, 2);
  await expect(page.getByLabel('私信内容')).toHaveAttribute('data-value', 'A草稿');
});

test('background events reconcile deletions, retain snapshots on network failure and drop forbidden data', async ({
  page,
}) => {
  const model = await setup(page);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  model.rows.set('dm:2', [message(1, 'A历史'), message(5, '实时新消息')]);
  model.sockets[0].send(JSON.stringify({ type: 'dm.changed', peer_id: 2 }));
  await expect(page.getByText('实时新消息', { exact: true })).toBeVisible();
  await open(page, 3);
  await expect(page.getByText('B历史', { exact: true })).toBeVisible();
  model.status.set('dm:2', 500);
  await open(page, 2);
  await expect(page.getByText('测试请求失败')).toBeVisible();
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  model.status.delete('dm:2');
  model.rows.set('dm:2', [message(5, '实时新消息')]);
  model.sockets[0].send(JSON.stringify({ type: 'dm.info_changed', peer_id: 2 }));
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
  await expect(page.getByText('实时新消息', { exact: true })).toBeVisible();
  model.status.set('dm:2', 403);
  model.sockets[0].send(JSON.stringify({ type: 'sync' }));
  await expect(page.getByText('无权访问')).toBeVisible();
  await expect(page.getByText('实时新消息', { exact: true })).toBeHidden();
});

test('inactive deletion and authorized group removal invalidate snapshots', async ({ page }) => {
  const model = await setup(page);
  await group(page);
  await expect(page.locator('.message').filter({ hasText: '群聊历史' })).toBeVisible();
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  await open(page, 3);
  model.rows.set('dm:2', []);
  model.sockets[0].send(JSON.stringify({ type: 'dm.info_changed', peer_id: 2 }));
  await page.waitForTimeout(100);
  model.delay.set('dm:2', 800);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
  await group(page);
  model.groups = [];
  model.sockets[0].send(JSON.stringify({ type: 'inbox.changed' }));
  await expect(page.getByText('当前群聊已不可访问')).toBeVisible();
  await expect(page.locator('.message').filter({ hasText: '群聊历史' })).toBeHidden();
});

test('account changes discard cache and late requests cannot repopulate it', async ({ page }) => {
  const model = await setup(page);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  await open(page, 3);
  await expect(page.getByText('B历史', { exact: true })).toBeVisible();
  model.delay.set('dm:2', 800);
  await open(page, 2);
  model.user = 10;
  model.rows.set('dm:2', [message(10, '新账号记录')]);
  await page.evaluate(() =>
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'campus_session_version', newValue: 'new' }),
    ),
  );
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
  await expect(page.getByText('新账号记录', { exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
});

test('cached snapshots are bounded but full pagination remains available on reopen', async ({
  page,
}) => {
  const model = await setup(page);
  model.rows.set(
    'dm:2',
    Array.from({ length: 550 }, (_, i) => message(i + 1, `历史${i + 1}`)),
  );
  await open(page, 2);
  await expect(page.locator('.chat-message')).toHaveCount(550);
  await open(page, 3);
  await expect(page.getByText('B历史', { exact: true })).toBeVisible();
  model.delay.set('dm:2', 350);
  await open(page, 2);
  await expect(page.locator('.chat-message')).toHaveCount(500, { timeout: 300 });
  await expect(page.locator('.chat-message')).toHaveCount(550);
  expect(model.requests.filter((key) => key === 'dm:2:0').length).toBeGreaterThanOrEqual(2);
});

test('failed initial load ends skeleton and retry works; events during a request are not lost', async ({
  page,
}) => {
  const model = await setup(page);
  model.delay.set('dm:2', 800);
  model.status.set('dm:2', 500);
  await open(page, 2);
  await expect(page.locator('.chat-skeleton')).toBeVisible();
  await expect(page.getByText('测试请求失败')).toBeVisible();
  await expect(page.locator('.chat-skeleton')).toBeHidden();
  await expect(page.getByRole('heading', { name: '还没有消息' })).toBeHidden();
  model.status.delete('dm:2');
  await page.getByRole('button', { name: '刷新会话' }).click();
  await expect
    .poll(() => model.requests.filter((key) => key === 'dm:2:0').length)
    .toBeGreaterThan(1);
  model.rows.set('dm:2', [message(1, 'A历史'), message(9, '请求期间到达')]);
  model.sockets[0].send(JSON.stringify({ type: 'dm.changed', peer_id: 2 }));
  await expect(page.getByText('请求期间到达', { exact: true })).toHaveCount(1);
  await expect(page.getByText('A历史', { exact: true })).toHaveCount(1);
});

test('group slow load, quiet sync and forbidden response follow the same policy', async ({
  page,
}) => {
  const model = await setup(page);
  model.delay.set('group:2', 800);
  await group(page);
  await expect(page.locator('.chat-skeleton')).toBeVisible();
  await expect(page.locator('.message').filter({ hasText: '群聊历史' })).toBeVisible();
  await page.evaluate(() => {
    (window as any).chatFrames = [];
  });
  model.rows.set('group:2', [message(3, '群聊历史'), message(10, '群聊新增')]);
  model.sockets[0].send(JSON.stringify({ type: 'sync' }));
  await expect(page.locator('.message').filter({ hasText: '群聊新增' })).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).chatFrames.some((f: any) => f.skeleton || !f.text.includes('群聊历史')),
    ),
  ).toBe(false);
  model.status.set('group:2', 403);
  model.sockets[0].send(JSON.stringify({ type: 'group.changed', chat_id: 2 }));
  await expect(page.getByText('无权访问')).toBeVisible();
  await expect(page.locator('.chat-message')).toHaveCount(0);
});

test('same-account new login generation cannot reuse the previous session snapshot', async ({
  page,
}) => {
  const model = await setup(page);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  model.delay.set('dm:2', 800);
  model.rows.set('dm:2', []);
  await page.evaluate(() =>
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'campus_session_version', newValue: 'relogin' }),
    ),
  );
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
  await expect(page.getByRole('heading', { name: '还没有消息' })).toBeVisible();
});

test('expired snapshots are not shown when reopening a conversation', async ({ page }) => {
  const model = await setup(page);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeVisible();
  await open(page, 3);
  await expect(page.getByText('B历史', { exact: true })).toBeVisible();
  // Advance cache age without running polling timers or changing response timing.
  await page.clock.setFixedTime(new Date(Date.now() + 6 * 60 * 1000));
  model.delay.set('dm:2', 800);
  model.rows.set('dm:2', []);
  await open(page, 2);
  await expect(page.getByText('A历史', { exact: true })).toBeHidden();
  await expect(page.locator('.chat-skeleton')).toBeVisible();
  await expect(page.getByRole('heading', { name: '还没有消息' })).toBeVisible();
});
