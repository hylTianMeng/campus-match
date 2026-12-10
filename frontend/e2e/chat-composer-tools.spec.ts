import { test, expect, type Page } from '@playwright/test';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const HOVER = 'rgb(242, 234, 248)';

async function mockDm(page: Page) {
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
      json = [
        {
          peer: { id: 2, name: '联系人2' },
          unread_count: 0,
          last: { body: '你好', created_at: '2026-12-08T09:05:00', sender_id: 2 },
        },
      ];
    else if (/^\/conversations\/\d+$/.test(path))
      json = { id: 2, can_message: true, blocked_by_me: false };
    else if (path === '/chats') json = [];
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (path === '/me/posts') json = [];
    else if (/^\/messages\/\d+$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats?peer=2');
  await expect(page.getByLabel('私信内容')).toBeVisible();
}

async function mockReadOnlyGroup(page: Page) {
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
      json = [{ id: 2, title: '只读群', unread_count: 0, last_body: null, last_at: null }];
    else if (path.endsWith('/info'))
      json = {
        id: 2,
        title: '只读群',
        owner: { id: 2 },
        members: [{ id: 2, name: '联系人2', is_owner: true, left: false }],
        can_send: false,
        history_after_id: 0,
      };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path === '/notices') json = [];
    else if (/^\/chats\/\d+\/messages$/.test(path)) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats?chat=2');
  await expect(page.getByLabel('群聊内容')).toBeVisible();
}

test('附件与表情按钮默认无边框无填充，悬停或展开才出现浅紫底色', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDm(page);

  const tools = page.locator('.composer-footer .composer-tools .composer-icon');
  await expect(tools).toHaveCount(3);
  for (const name of ['添加附件', '分享招募链接', '插入表情']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toHaveCSS('background-color', TRANSPARENT);
    await expect(button).toHaveCSS('border-top-width', '0px');
    await expect(button).toHaveCSS('border-radius', '8px');
    // 点击热区不缩小，仍与发送按钮同一行。
    const size = await button.boundingBox();
    expect(Math.round(size!.width)).toBeGreaterThanOrEqual(36);
    expect(Math.round(size!.height)).toBeGreaterThanOrEqual(36);
  }

  // 悬停出现浅紫底色，移开后恢复透明。
  const attach = page.getByRole('button', { name: '添加附件', exact: true });
  await attach.hover();
  await expect(attach).toHaveCSS('background-color', HOVER);
  await page.mouse.move(0, 0);
  await expect(attach).toHaveCSS('background-color', TRANSPARENT);

  // 展开表情面板时按钮保持浅紫底色，选择表情仍能插入输入框。
  const emoji = page.getByRole('button', { name: '插入表情', exact: true });
  await emoji.click();
  await expect(emoji).toHaveAttribute('aria-expanded', 'true');
  await expect(emoji).toHaveCSS('background-color', HOVER);
  await page.getByRole('button', { name: '插入 😀', exact: true }).click();
  await expect(page.getByLabel('私信内容')).toHaveAttribute('data-value', '😀');
  await expect(emoji).toHaveAttribute('aria-expanded', 'false');
  await expect(emoji).toHaveCSS('background-color', TRANSPARENT);

  // 发送按钮保留品牌主色。
  const send = page.locator('.composer-send');
  await expect(send).toHaveCSS('background-color', 'rgb(113, 61, 153)');
  const box = (await send.boundingBox())!;
  const toolsBox = (await page.locator('.composer-tools').boundingBox())!;
  expect(Math.abs(box.y + box.height / 2 - (toolsBox.y + toolsBox.height / 2))).toBeLessThan(4);
});

test('表情与分享菜单点击外部或再次点按钮时关闭，且没有关闭菜单按钮', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDm(page);

  const emoji = page.getByRole('button', { name: '插入表情', exact: true });
  const emojiCell = page.getByRole('button', { name: '插入 😀', exact: true });
  await emoji.click();
  await expect(emojiCell).toBeVisible();
  await expect(page.getByRole('button', { name: '关闭菜单' })).toHaveCount(0);
  // 点击页面其他位置自动关闭。
  await page.locator('.chat-body').click();
  await expect(emojiCell).toHaveCount(0);
  // 再次点击表情按钮同样关闭。
  await emoji.click();
  await expect(emojiCell).toBeVisible();
  await emoji.click();
  await expect(emojiCell).toHaveCount(0);

  const share = page.getByRole('button', { name: '分享招募链接', exact: true });
  await share.click();
  await expect(page.getByLabel('分享我的招募')).toBeVisible();
  await expect(page.getByRole('button', { name: '关闭菜单' })).toHaveCount(0);
  await page.locator('.chat-body').click();
  await expect(page.getByLabel('分享我的招募')).toHaveCount(0);
  await share.click();
  await expect(page.getByLabel('分享我的招募')).toBeVisible();
  await share.click();
  await expect(page.getByLabel('分享我的招募')).toHaveCount(0);
});

test('已选附件显示为浅紫胶囊，用叉号移除', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDm(page);

  await page.locator('input[type="file"]').setInputFiles({
    name: '第十一次作业 (1).pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 test'),
  });
  const chip = page.locator('.composer-attachment');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveCSS('background-color', 'rgb(248, 242, 252)');
  await expect(chip).toHaveCSS('border-top-color', 'rgb(221, 201, 236)');
  await expect(chip).toHaveCSS('border-radius', '8px');
  await expect(chip.locator('.composer-attachment-name')).toHaveText('第十一次作业 (1).pdf');

  // 移除用叉号图标，不再显示「移除附件」文字。
  const remove = page.getByRole('button', { name: '移除附件', exact: true });
  await expect(remove).toHaveAttribute('title', '移除附件');
  await expect(remove).toHaveText('');
  await expect(remove.locator('svg')).toHaveCount(1);

  await remove.click();
  await expect(chip).toHaveCount(0);
});

test('只读群聊保留工具按钮的禁用状态', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockReadOnlyGroup(page);

  for (const name of ['添加附件', '插入表情']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeDisabled();
    await expect(button).toHaveCSS('background-color', TRANSPARENT);
  }
});

test('发送按钮：无内容灰色、有内容紫色，尺寸与图标更匀称', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDm(page);

  const input = page.getByLabel('私信内容');
  const send = page.locator('.composer-send');

  // 空输入：不可点击并保持灰色。
  await expect(send).toBeDisabled();
  await expect(send).toHaveCSS('background-color', 'rgb(229, 231, 235)');
  await input.fill('   ');
  await expect(send).toBeDisabled();

  // 有内容：变为紫色可点击。
  await input.fill('有内容了');
  await expect(send).toBeEnabled();
  await expect(send).toHaveCSS('background-color', 'rgb(113, 61, 153)');

  // 发送按钮比左侧工具按钮更紧凑，不再高出一截。
  const sendBox = (await send.boundingBox())!;
  const toolBox = (await page.getByRole('button', { name: '添加附件', exact: true }).boundingBox())!;
  expect(sendBox.height).toBeLessThanOrEqual(toolBox.height);
  expect(sendBox.height).toBeLessThanOrEqual(34);

  // 文件夹图标比普通图标更大，视觉上与表情图标接近。
  const fileIcon = (await page.locator('.composer-file-icon').boundingBox())!;
  const linkIcon = (
    await page.getByRole('button', { name: '分享招募链接', exact: true }).locator('svg').boundingBox()
  )!;
  expect(fileIcon.width).toBeGreaterThan(linkIcon.width);
  expect(Math.abs(fileIcon.height - 23)).toBeLessThanOrEqual(2);
});

test('输入区是一个整框：文字与工具栏同框，占位文字就是发送提示', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockDm(page);

  const composer = page.locator('.composer');
  await expect(composer).toHaveCSS('border-top-width', '1px');
  await expect(composer).toHaveCSS('border-radius', '12px');

  // 文字框本身无边框、透明，靠外层整框表达边界。
  const input = page.getByLabel('私信内容');
  await expect(input).toHaveCSS('border-top-width', '0px');
  await expect(input).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(input).toHaveAttribute('data-placeholder', 'Enter 发送，Shift + Enter 换行');
  await expect(page.locator('.composer-hint')).toHaveCount(0);

  // 整框覆盖工具栏：发送按钮与工具按钮都落在同一个框内。
  const frame = (await composer.boundingBox())!;
  for (const target of [input, page.locator('.composer-tools'), page.locator('.composer-send')]) {
    const box = (await target.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(frame.y);
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height + 1);
    expect(box.x).toBeGreaterThanOrEqual(frame.x);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
  }

  // 附件按钮改为「文件」图标（文件夹），不再是回形针。
  const attach = page.getByRole('button', { name: '添加附件', exact: true });
  await expect(attach).toHaveAttribute('title', '添加文件（最大 5 MB）');
  await expect(attach.locator('svg path')).toHaveCount(1);
  const path = await attach.locator('svg path').getAttribute('d');
  expect(path).toContain('M2.5 7');
});
