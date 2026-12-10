import { test, expect, type Page } from '@playwright/test';

type Info = Record<string, unknown>;

async function openGroup(page: Page, title: string, info: Partial<Info>) {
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
    else if (path === '/conversations') json = [];
    else if (path === '/chats')
      json = [{ id: 2, title, unread_count: 0, last_body: null, last_at: null }];
    else if (path.endsWith('/info'))
      json = {
        id: 2,
        title,
        owner: { id: 2 },
        members: [
          { id: 2, name: '林知夏', is_owner: true, left: false },
          { id: 3, name: '陈书宁', is_owner: false, left: false },
          { id: 4, name: '沈亦舟', is_owner: false, left: true },
        ],
        can_send: true,
        is_owner: true,
        history_after_id: 0,
        ...info,
      };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (/^\/chats\/\d+\/messages$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats?chat=2');
  await expect(page.locator('.chathead')).toBeVisible();
}

test('群聊成员数移到标题下方，用小号次要文字显示有效成员数', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGroup(page, '周末读书会', {});

  const members = page.locator('.chathead .chat-members');
  // 已退群的成员不计入。
  await expect(members).toHaveText('2 位成员');
  await expect(members).toHaveCSS('font-size', '12px');
  await expect(members).toHaveCSS('color', 'rgb(109, 99, 120)');

  // 头部的紫色成员徽标已移除，操作区只剩关闭会话与菜单。
  await expect(page.locator('.chathead .conversation-unread')).toHaveCount(0);
  const actions = page.locator('.chathead .actions > *');
  await expect(actions).toHaveCount(2);
  await expect(page.getByRole('button', { name: '群聊信息与操作' })).toBeVisible();
});

test('长群名单行截断且不挤占右侧操作区', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 800 });
  const longTitle = '用机器学习读懂城市的呼吸与交通脉络的跨学科长期合作研究小组';
  await openGroup(page, longTitle, {});

  const heading = page.locator('.chathead h3');
  await expect(heading).toHaveAttribute('title', longTitle);
  await expect(heading).toHaveCSS('white-space', 'nowrap');
  await expect(heading).toHaveCSS('text-overflow', 'ellipsis');
  expect(await heading.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  const height = await heading.evaluate((element) => element.getBoundingClientRect().height);
  expect(height).toBeLessThan(32);

  // 操作区仍然完整可见，没有被标题挤出可视范围。
  for (const name of ['群聊信息与操作', '关闭会话']) {
    const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(820);
    expect(box.width).toBeGreaterThan(0);
  }
});

test('只读等状态提示仍单独展示，成员数照常显示', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGroup(page, '已结束的组队群聊', { read_only: true, can_send: false });

  await expect(page.locator('.chat-restriction')).toBeVisible();
  await expect(page.locator('.chat-restriction')).toContainText('只读');
  await expect(page.locator('.chathead .chat-members')).toHaveText('2 位成员');
});

test('群聊侧栏不再提供解散入口，普通成员仍可自行删除群聊', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGroup(page, '周末读书会', { is_owner: false, can_delete: true });

  await page.getByRole('button', { name: '群聊信息与操作' }).click();
  await expect(page.getByRole('heading', { name: '群聊信息' })).toBeVisible();
  await expect(page.getByRole('button', { name: '解散群聊' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '删除群聊' })).toBeVisible();
});

test('群聊「⋯」默认无底色，悬停时与关闭按钮同样显示方正圆角底色', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGroup(page, '周末读书会', {});

  const menu = page.getByRole('button', { name: '群聊信息与操作' });
  const close = page.getByRole('button', { name: '关闭会话', exact: true });

  // 默认两者都是透明、8px 圆角、32×32。
  for (const button of [menu, close]) {
    await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(button).toHaveCSS('border-radius', '8px');
    const size = (await button.boundingBox())!;
    expect(Math.round(size.width)).toBe(32);
    expect(Math.round(size.height)).toBe(32);
    await expect(button).toHaveCSS('border-top-width', '0px');
  }

  // 悬停「⋯」出现与关闭按钮相同的浅紫底色。
  await menu.hover();
  await expect(menu).toHaveCSS('background-color', 'rgb(242, 234, 248)');
  await page.mouse.move(0, 0);
  await expect(menu).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await close.hover();
  await expect(close).toHaveCSS('background-color', 'rgb(242, 234, 248)');

  // 展开侧栏时保持底色，关闭后恢复。
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(menu).toHaveCSS('background-color', 'rgb(242, 234, 248)');
});

test('关闭会话是图标按钮，保留可访问名称与点击热区', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGroup(page, '周末读书会', {});

  const close = page.getByRole('button', { name: '关闭会话', exact: true });
  await expect(close).toHaveAttribute('title', '关闭会话');
  // 按钮只有图标，不再显示文字。
  await expect(close).toHaveText('');
  await expect(close.locator('svg')).toHaveCount(1);
  const size = (await close.boundingBox())!;
  expect(size.width).toBeGreaterThanOrEqual(32);
  expect(size.height).toBeGreaterThanOrEqual(32);

  // 与左侧菜单按钮保持间距，不重叠，且位于操作区最右侧。
  const menu = page.getByRole('button', { name: '群聊信息与操作' });
  const menuBox = (await menu.boundingBox())!;
  expect(size.x - (menuBox.x + menuBox.width)).toBeGreaterThanOrEqual(6);
  const actionsBox = (await page.locator('.chathead .actions').boundingBox())!;
  expect(actionsBox.x + actionsBox.width - (size.x + size.width)).toBeLessThanOrEqual(1);

  // 键盘可聚焦并显示焦点轮廓。
  await close.focus();
  await expect(close).toBeFocused();
  await expect(close).toHaveCSS('outline-style', 'solid');

  // 点击后关闭会话，回到没有选中会话的状态。
  await close.click();
  await expect(page.locator('.chathead')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/chats$/);
});
