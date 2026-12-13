import { expect, test, type Page } from '@playwright/test';

async function login(page: Page, account: string) {
  const result = await page.request.post('/api/auth/login', {
    data: { email: account + '@example.test', password: 'CampusCrew-Dev-2026' },
  });
  expect(result.ok()).toBeTruthy();
}

test('long topic names and tablet admin navigation stay inside the viewport', async ({ page }) => {
  await login(page, 'lin');
  await page.setViewportSize({ width: 741, height: 850 });
  await page.goto('/#/admin');
  await expect(page.getByRole('navigation', { name: '管理功能' })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: '后台', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(741);

  const name = 'InterdisciplinaryCampusAccessibility'.repeat(2) + Date.now();
  const response = await page.request.post('/api/topics', { data: { name, category: '公益实践' } });
  expect(response.ok()).toBeTruthy();
  const topic = await response.json();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/#/topic/' + topic.id);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: '公益实践专区', exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('mobile navigation, notices and form errors remain reachable', async ({ page }) => {
  await login(page, 'chen');
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/#/reports');
  const personalNav = page.getByRole('navigation', { name: '个人中心' });
  const currentPage = personalNav.getByRole('link', { name: '我的举报', exact: true });
  await expect(currentPage).toHaveAttribute('aria-current', 'page');
  await expect(currentPage).toBeInViewport({ ratio: 1 });

  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: '跳到主要内容' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page).toHaveURL(/#\/reports$/);

  await page.goto('/#/chats?view=notices');
  await expect(page.getByRole('heading', { name: '系统通知' })).toBeVisible();
  await expect(page.getByLabel('会话列表')).toBeHidden();
  await page.getByRole('link', { name: '返回会话' }).click();
  await expect(page.getByLabel('会话列表')).toBeVisible();

  await page.goto('/#/publish');
  await page.getByRole('button', { name: '正式发布招募' }).click();
  const title = page.getByRole('textbox', { name: '招募标题 *', exact: true });
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(title).toHaveAccessibleDescription('请填写招募标题');
  await expect(title).toBeInViewport({ ratio: 1 });
  expect(await title.evaluate((input) => {
    const bounds = input.getBoundingClientRect();
    const header = document.querySelector('.topbar')!.getBoundingClientRect();
    const nav = document.querySelector('.topbar .nav')!.getBoundingClientRect();
    return bounds.top >= header.bottom && bounds.bottom <= nav.top;
  })).toBeTruthy();

  const logout = page.getByRole('button', { name: '退出登录', exact: true });
  await logout.click();
  await expect(page.getByRole('dialog', { name: '退出登录' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(logout).toBeFocused();
});
