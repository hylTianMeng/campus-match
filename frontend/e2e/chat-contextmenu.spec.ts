import { test, expect, type Page } from '@playwright/test';

type Row = {
  id: number;
  body: string;
  sender_id: number;
  sender_name: string;
  created_at: string;
  attachment_filename: null;
  recalled_at?: string | null;
};

const pad2 = (value: number) => String(value).padStart(2, '0');
const at = (minutesAgo: number) => {
  const at = new Date(Date.now() - minutesAgo * 60000);
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}T${pad2(at.getHours())}:${pad2(at.getMinutes())}:00`;
};
const row = (
  id: number,
  body: string,
  senderId: number,
  senderName: string,
  minutesAgo: number,
): Row => ({
  id,
  body,
  sender_id: senderId,
  sender_name: senderName,
  created_at: at(minutesAgo),
  attachment_filename: null,
});

type Calls = string[];

async function mockChats(page: Page, rows: Row[]): Promise<Calls> {
  const calls: Calls = [];
  await page.routeWebSocket('**/api/ws', () => {});
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice(4);
    let json: unknown = {};
    let status = 200;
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
        owner: { id: 2 },
        members: [
          { id: 2, name: '联系人2', is_owner: true, left: false },
          { id: 1, name: '林知夏', is_owner: false, left: false },
        ],
        can_send: true,
        can_delete: true,
        history_after_id: 0,
      };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path.endsWith('/recall') && request.method() === 'POST') {
      calls.push(request.method() + ' ' + path);
      const target = rows.find((item) => path.includes(`/${item.id}/recall`));
      if (target && Date.now() - new Date(target.created_at).getTime() > 120000) {
        status = 400;
        json = { detail: '已超过 2 分钟，无法撤回' };
      } else {
        if (target) target.recalled_at = new Date().toISOString();
        json = { ok: true };
      }
    } else if (/^\/messages\/\d+$/.test(path) && request.method() === 'DELETE') {
      calls.push(request.method() + ' ' + path);
      json = { ok: true };
    } else if (/^\/chats\/\d+\/messages\/\d+$/.test(path) && request.method() === 'DELETE') {
      calls.push(request.method() + ' ' + path);
      json = { ok: true };
    } else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path))
      json = rows.filter((item) => item.id > Number(url.searchParams.get('after') ?? 0));
    else if (path === '/me/posts' || path.startsWith('/notices')) json = [];
    await route.fulfill({ status, json }).catch(() => {});
  });
  return calls;
}

async function openDm(page: Page, data: Row[], expected = '对方十分钟前') {
  const calls = await mockChats(page, data);
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(page.getByText(expected, { exact: true })).toBeVisible();
  return calls;
}

const dmRows = () => [
  row(1, '对方十分钟前', 2, '联系人2', 10),
  row(2, '我刚发的一条', 1, '林知夏', 0),
];

test('右键可撤回的消息只显示撤回，不显示删除，且不弹确认框', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const calls = await openDm(page, dmRows());
  await expect(page.locator('.chat-message .msg-dot-btn')).toHaveCount(0);

  const own = page.locator('.chat-message.own').first();
  await own.click({ button: 'right' });
  const menu = page.locator('.msg-context-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(['撤回']);

  await menu.getByRole('menuitem', { name: '撤回' }).click();
  await expect(page.getByText('你撤回了一条消息', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls).toEqual(['POST /messages/2/recall']);

  // 撤回后再次右键其他消息，菜单项必须可用（不能残留 busy 状态）。
  await page.locator('.chat-message').first().click({ button: 'right' });
  const deleteItem = page.locator('.msg-context-menu').getByRole('menuitem', { name: '删除' });
  await expect(deleteItem).toBeEnabled();
  await deleteItem.click();
  await expect(page.locator('.chat-message')).toHaveCount(1);
  expect(calls).toEqual(['POST /messages/2/recall', 'DELETE /messages/1']);
});

test('超过 2 分钟的消息只显示删除，删除后不跳转、列表不重新加载', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const data = [
    row(1, '很久以前的一条', 1, '林知夏', 5),
    row(2, '对方十分钟前', 2, '联系人2', 10),
    row(3, '我刚发的一条', 1, '林知夏', 0),
  ];
  const calls = await openDm(page, data, '很久以前的一条');
  const target = page.locator('.chat-message').filter({ hasText: '很久以前的一条' });
  const messagesBefore = await page.locator('.chat-message').count();

  await target.click({ button: 'right' });
  const menu = page.locator('.msg-context-menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['删除']);
  await menu.getByRole('menuitem', { name: '删除' }).click();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.chat-message').filter({ hasText: '很久以前的一条' })).toHaveCount(0);
  await expect(page.locator('.chat-message')).toHaveCount(messagesBefore - 1);
  await expect(page.locator('.chat-skeleton')).toHaveCount(0);
  expect(calls).toEqual(['DELETE /messages/1']);
});

test('右键他人的消息显示删除与举报', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDm(page, dmRows());
  await page.locator('.chat-message').first().click({ button: 'right' });
  const menu = page.locator('.msg-context-menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['删除', '举报']);
  await expect(menu.getByRole('menuitem', { name: '撤回' })).toHaveCount(0);
});

test('撤回提示居中、无头像，重新编辑把原文填回输入框', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDm(page, dmRows(), '我刚发的一条');
  const own = page.locator('.chat-message.own').first();
  await own.click({ button: 'right' });
  await page.locator('.msg-context-menu').getByRole('menuitem', { name: '撤回' }).click();

  const notice = page.locator('.chat-recalled');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/你撤回了一条消息\s*重新编辑/);
  await expect(page.locator('.chat-message .chat-message-content')).toHaveCount(1);
  // 提示位于消息行居中，且不是斜体。
  const style = await notice.evaluate((element) => {
    const computed = getComputedStyle(element);
    return { align: computed.justifyContent, italic: computed.fontStyle };
  });
  expect(style.align).toBe('center');
  expect(style.italic).toBe('normal');
  const edit = page.locator('.chat-recalled-edit');
  await expect(edit).toHaveText('重新编辑');
  expect(await edit.evaluate((element) => getComputedStyle(element).color)).toBe(
    'rgb(37, 99, 235)',
  );

  await edit.click();
  await expect(page.getByRole('textbox', { name: '私信内容' })).toHaveAttribute('data-value', '我刚发的一条');
});

test('只有最新的一条撤回消息提供重新编辑', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // 三条自己的消息：先撤回前两条，再撤回最后一条。
  const rows = [
    row(1, '第一条', 1, '林知夏', 0),
    row(2, '第二条', 1, '林知夏', 0),
    row(3, '第三条', 1, '林知夏', 0),
  ];
  await openDm(page, rows, '第一条');
  const messages = page.locator('.chat-message');

  // 撤回非最新的一条：提示出现，但没有重新编辑入口。
  const first = messages.nth(0);
  await first.click({ button: 'right' });
  await page.locator('.msg-context-menu').getByRole('menuitem', { name: '撤回' }).click();
  await expect(page.locator('.chat-recalled')).toHaveCount(1);
  await expect(page.locator('.chat-recalled').first()).toHaveText('你撤回了一条消息');
  await expect(page.locator('.chat-recalled-edit')).toHaveCount(0);

  // 撤回最新的一条：此时才有且只有一处重新编辑。
  const last = messages.last();
  await last.click({ button: 'right' });
  await page.locator('.msg-context-menu').getByRole('menuitem', { name: '撤回' }).click();
  await expect(page.locator('.chat-recalled')).toHaveCount(2);
  await expect(page.locator('.chat-recalled-edit')).toHaveCount(1);
  await expect(messages.last().locator('.chat-recalled-edit')).toHaveText('重新编辑');
  await messages.last().locator('.chat-recalled-edit').click();
  await expect(page.getByRole('textbox', { name: '私信内容' })).toHaveAttribute('data-value', '第三条');
});

test('聊天区滚动到底部时右键仍能打开菜单', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 640 });
  const data = Array.from({ length: 30 }, (_, index) =>
    row(
      index + 1,
      '历史消息 ' + (index + 1),
      index % 2 ? 1 : 2,
      index % 2 ? '林知夏' : '联系人2',
      60,
    ),
  );
  await openDm(page, data, '历史消息 30');
  await page.locator('.chat-body').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(300);

  const last = page.locator('.chat-message').last();
  await last.click({ button: 'right' });
  await expect(page.locator('.msg-context-menu')).toBeVisible();
  await expect(page.locator('.msg-context-menu').getByRole('menuitem')).toHaveText(['删除']);
});

test('群聊消息删除不受招募状态限制，删除后本地移除', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  const rows = [row(1, '别人的旧消息', 2, '联系人2', 30), row(2, '别人的新消息', 2, '联系人2', 20)];
  const calls = await mockChats(page, rows);
  await page.goto('/#/chats');
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('别人的新消息');

  const target = page.locator('.chat-message').first();
  await target.click({ button: 'right' });
  const menu = page.locator('.msg-context-menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['删除', '举报']);
  await menu.getByRole('menuitem', { name: '删除' }).click();

  await expect(page.locator('.chat-body')).not.toContainText('别人的旧消息');
  expect(calls).toEqual(['DELETE /chats/2/messages/1']);
});

test('键盘 Shift+F10 与触屏长按同样打开菜单，群聊使用自己的撤回路径', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const rows = [row(1, '群里的消息', 1, '林知夏', 0)];
  const calls = await mockChats(page, rows);
  await page.goto('/#/chats');
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  await expect(page.locator('.chat-body')).toContainText('群里的消息');

  const message = page.locator('.chat-message').first();
  await message.focus();
  await page.keyboard.press('Shift+F10');
  const menu = page.locator('.msg-context-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(['撤回']);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await message.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 200, clientY: 300 });
  await page.waitForTimeout(600);
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: '撤回' }).click();
  await expect(page.getByText('你撤回了一条消息', { exact: true })).toBeVisible();
  expect(calls).toEqual(['POST /chats/2/messages/1/recall']);
});
