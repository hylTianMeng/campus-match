import { test, expect, type Page } from '@playwright/test';

type Row = {
  id: number;
  body: string;
  sender_id: number;
  sender_name: string;
  created_at: string;
  attachment_filename: null;
};

const pad2 = (value: number) => String(value).padStart(2, '0');
const at = (minutes: number) => {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}T09:${pad2(minutes)}:00`;
};
const row = (
  id: number,
  body: string,
  senderId: number,
  senderName: string,
  minutes: number,
): Row => ({
  id,
  body,
  sender_id: senderId,
  sender_name: senderName,
  created_at: at(minutes),
  attachment_filename: null,
});

const longUrl =
  'https://www.tsinghua.edu.cn/very/long/path/with/many/segments/2026/recruitment-detail?keyword=machinelearning&source=campusmatch';
const longText =
  '这是一段比较长的中文消息，用来检查气泡在达到最大宽度后是否能自然换行，同时保持行距、字重与原有多行文本的展示效果一致。';
const longWord =
  'SupercalifragilisticexpialidociousAndAnotherVeryLongUnbrokenEnglishTokenHereToTestWrapping';

async function mockChats(page: Page, rows: Row[]) {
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
        history_after_id: 0,
      };
    else if (path === '/unread') json = { messages: 0, chats: 0, notices: 0 };
    else if (path.includes('/read')) json = {};
    else if (/^\/messages\/\d+$/.test(path) || /^\/chats\/\d+\/messages$/.test(path))
      json = rows.filter((item) => item.id > Number(url.searchParams.get('after') ?? 0));
    else if (path === '/me/posts' || path.startsWith('/notices')) json = [];
    await route.fulfill({ status: 200, json }).catch(() => {});
  });
  await page.goto('/#/chats');
  await expect(page.getByRole('heading', { name: '联系人', exact: true })).toBeVisible();
}

const rows = [
  row(1, 'test', 2, '联系人2', 0),
  row(2, '你好', 1, '林知夏', 1),
  row(3, longText, 2, '联系人2', 2),
  row(4, longUrl, 1, '林知夏', 3),
  row(5, longWord, 2, '联系人2', 4),
];

async function measure(page: Page) {
  return page.evaluate(() => {
    const rowWidth = document.querySelector('.chat-message-content')!.getBoundingClientRect().width;
    const body = document.querySelector('.chat-body') as HTMLElement;
    return {
      rowWidth,
      horizontalOverflow: body.scrollWidth > body.clientWidth + 1,
      bubbles: Array.from(document.querySelectorAll('.chat-message .message')).map((el) => {
        const box = el.getBoundingClientRect();
        return {
          text: (el.textContent ?? '').slice(0, 10),
          width: box.width,
          ratio: box.width / rowWidth,
          overflow: (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1,
        };
      }),
    };
  });
}

test('短消息按正文收缩，长消息不超过可用宽度的 70% 且不横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockChats(page, rows);
  await page.locator('.conversations a[href="#/chats?peer=2"]').click();
  await expect(page.getByText(longText, { exact: true })).toBeVisible();

  const desktop = await measure(page);
  expect(desktop.bubbles[0].width).toBeLessThan(80);
  expect(desktop.bubbles[1].width).toBeLessThan(80);
  for (const bubble of desktop.bubbles.slice(2)) {
    expect(bubble.ratio).toBeGreaterThan(0.6);
    expect(bubble.ratio).toBeLessThanOrEqual(0.72);
    expect(bubble.overflow).toBe(false);
  }
  expect(desktop.horizontalOverflow).toBe(false);

  // 群聊同样受 70% 上限约束，昵称不参与气泡宽度计算。
  await page.getByRole('button', { name: '组队群聊', exact: true }).click();
  await page.locator('.conversations a[href="#/chats?chat=2"]').click();
  // 等群聊视图真正渲染出来（私信里也有同样的文本，不能只看聊天区文本）。
  await expect(page.locator('.chathead h3')).toHaveText('测试群');
  await expect(page.locator('.chat-message .message-sender').first()).toBeVisible();
  await expect(page.locator('.chat-body')).toContainText(longText);
  const group = await measure(page);
  for (const bubble of group.bubbles.slice(2)) {
    expect(bubble.ratio).toBeLessThanOrEqual(0.72);
    expect(bubble.overflow).toBe(false);
  }
  expect(group.horizontalOverflow).toBe(false);

  // 移动端放宽到约 82%，长内容依旧换行不溢出。
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/#/chats?peer=2');
  await expect(page.getByText(longText, { exact: true })).toBeVisible();
  const mobile = await measure(page);
  for (const bubble of mobile.bubbles.slice(2)) {
    expect(bubble.ratio).toBeLessThanOrEqual(0.85);
    expect(bubble.overflow).toBe(false);
  }
  expect(mobile.horizontalOverflow).toBe(false);
});
