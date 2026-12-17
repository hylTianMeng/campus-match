import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, account: string) {
  await page.goto('/#/auth');
  await page.getByLabel('邮箱', { exact: true }).fill(account + '@example.test');
  await page.getByLabel('密码', { exact: true }).fill('CampusCrew-Dev-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '全部招募', exact: true })).toBeVisible();
}

/** 让匹配的后台请求晚一点返回，制造可观察的“请求进行中”窗口。 */
async function slowDown(page: Page, pattern: string, delay = 400) {
  await page.route(pattern, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, delay));
    await route.continue();
  });
}

test('admin user search and filter keep the previous table until new data arrives', async ({ page }) => {
  await login(page, 'lin');
  await page.goto('/#/admin');
  const rows = page.locator('main table tbody tr');
  await expect(rows).toHaveCount(4);
  await slowDown(page, '**/api/admin/users?**');

  // 搜索：请求进行中继续显示旧表格，不显示空态或整页加载提示，新结果返回后替换。
  await page.getByLabel('搜索用户').fill('lin');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(rows).toHaveCount(4);
  await expect(page.locator('main .empty')).toHaveCount(0);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('lin@example.test');

  // 无结果搜索：请求进行中仍显示上一条结果，真正的空态只在空结果返回后出现。
  await page.getByLabel('搜索用户').fill('不存在的用户-闪烁测试');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(rows).toHaveCount(1);
  await expect(page.locator('main .empty')).toHaveCount(0);
  await expect(page.locator('main .empty')).toContainText('没有符合条件的用户');

  // 从空态发起新搜索：请求期间保留上一条结果（包括空态），新数据到达后替换，中间不闪现空白。
  await page.getByLabel('搜索用户').fill('');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(page.locator('main .empty')).toContainText('没有符合条件的用户');
  await expect(rows).toHaveCount(4);

  // 筛选：切换封禁状态时旧表格保留到新结果返回，空结果才显示空态。
  await page.getByLabel('封禁筛选').selectOption('1');
  await page.waitForTimeout(120);
  await expect(rows).toHaveCount(4);
  await expect(page.locator('main .empty')).toHaveCount(0);
  await expect(page.locator('main .empty')).toContainText('没有符合条件的用户');
  await page.getByLabel('封禁筛选').selectOption('');
  await page.waitForTimeout(120);
  await expect(page.locator('main .empty')).toContainText('没有符合条件的用户');
  await expect(rows).toHaveCount(4);
});

test('admin action refresh keeps the list in place', async ({ page }) => {
  await login(page, 'lin');
  await page.goto('/#/admin');
  const rows = page.locator('main table tbody tr');
  await expect(rows).toHaveCount(4);
  await slowDown(page, '**/api/admin/users?**');

  // 封禁后刷新列表：旧表格在刷新期间保持显示，不会被清空后重新加载。
  await page.locator('main table tbody tr button:not([disabled])', { hasText: '封禁' }).first().click();
  await page.getByLabel('封禁原因（必填）').fill('刷新稳定性测试');
  await page.getByRole('button', { name: '确认封禁' }).click();
  await page.waitForTimeout(120);
  await expect(rows).toHaveCount(4);
  await expect(page.locator('main table')).toBeVisible();
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.locator('main table')).toContainText('已封禁');

  // 清理：恢复被封禁用户，避免影响其他用例。
  const bannedId = (await page.locator('main table tbody tr', { hasText: '已封禁' }).first().locator('td[data-label="ID"]').innerText()).trim();
  const restored = await page.request.post('/api/admin/users/' + bannedId + '/unban', { data: { reason: '测试清理' } });
  expect(restored.ok()).toBeTruthy();

  // 组织者审核的手动「刷新列表」同样保留当前内容，不整块清空。
  await page.goto('/#/admin/organizers');
  await expect(page.locator('main .empty')).toContainText('全部申请已处理');
  await slowDown(page, '**/api/admin/organizers');
  await page.getByRole('button', { name: '刷新列表' }).click();
  await expect(page.getByRole('button', { name: '刷新列表' })).toBeDisabled();
  await page.waitForTimeout(120);
  await expect(page.locator('main .empty')).toContainText('全部申请已处理');
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '刷新列表' })).toBeEnabled();
  await expect(page.locator('main .empty')).toContainText('全部申请已处理');
});

test('switching admin pages renders the whole page at once and only shows a skeleton when slow', async ({ page }) => {
  await login(page, 'lin');
  await page.goto('/#/admin');
  await expect(page.locator('main table tbody tr')).toHaveCount(4);
  await slowDown(page, '**/api/admin/posts?**', 800);

  await page.locator('.admin-nav').getByRole('link', { name: '招募管理', exact: true }).click();
  // 加载阈值内不渲染半成品页面（标题/搜索栏先出现、内容后弹入）。
  await page.waitForTimeout(120);
  await expect(page.getByRole('heading', { name: '招募管理', exact: true })).toHaveCount(0);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  // 超过阈值仍未就绪时才出现骨架。
  await expect(page.locator('main .loadstate')).toBeVisible();
  await expect(page.getByRole('heading', { name: '招募管理', exact: true })).toHaveCount(0);
  // 数据到达后标题、搜索栏与列表在同一次渲染中出现。
  await expect(page.getByRole('heading', { name: '招募管理', exact: true })).toBeVisible();
  const paint = await page.evaluate(() => ({
    heading: Boolean(document.querySelector('main h1')),
    search: Boolean(document.querySelector('main form.search')),
    list: Boolean(document.querySelector('main .panel')),
    skeleton: Boolean(document.querySelector('main .loadstate')),
  }));
  expect(paint).toEqual({ heading: true, search: true, list: true, skeleton: false });
});

test('admin page shows the error state and recovers on retry', async ({ page }) => {
  await login(page, 'lin');
  let failing = true;
  await page.route('**/api/admin/reports?**', async (route) => {
    if (failing) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: '服务暂不可用，请重试' }) });
      return;
    }
    await route.continue();
  });
  await page.goto('/#/admin/reports');
  await expect(page.getByRole('heading', { name: '举报管理', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('服务暂不可用，请重试');
  await expect(page.locator('main .empty')).toHaveCount(0);
  failing = false;
  await page.getByRole('button', { name: '重新加载' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '举报管理', exact: true })).toBeVisible();
  // 重试成功后没有举报才是真正的空态。
  await expect(page.locator('main .empty')).toBeVisible();
});

test('non admin users cannot open admin pages', async ({ page }) => {
  await login(page, 'chen');
  for (const path of ['/#/admin', '/#/admin/reports', '/#/admin/organizers']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: '需要正常管理员权限', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: '管理功能' })).toHaveCount(0);
    await expect(page.locator('main table')).toHaveCount(0);
  }
});

function reportRows(count: number, offset: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: offset + i + 1,
    target_type: 'post',
    target_id: 1,
    target_summary: 'summary-' + (offset + i),
    status: 'pending',
    action: '',
    created_at: new Date().toISOString(),
    reason: '分页测试',
    subject_name: '测试用户',
  }));
}

test('admin report pagination keeps the current page, shows a delayed loading hint and returns to top', async ({ page }) => {
  await login(page, 'lin');
  await page.route('**/api/admin/reports?**', async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 900));
    await route.fulfill({ json: offset === 0 ? reportRows(50, 0) : reportRows(12, 50) });
  });
  await page.goto('/#/admin/reports');
  await expect(page.locator('main .panel')).toHaveCount(50);

  await page.getByRole('button', { name: '下一页', exact: true }).click();
  // 翻页请求进行中：旧列表保留，不出现空态或整页加载提示；分页提示延迟出现并禁用按钮。
  await page.waitForTimeout(120);
  await expect(page.locator('main .panel')).toHaveCount(50);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.locator('main .empty')).toHaveCount(0);
  await expect(page.locator('.admin-pager-page')).toContainText('正在加载…');
  await expect(page.getByRole('button', { name: '下一页', exact: true })).toBeDisabled();

  // 新一页到达后显示第二页内容，并回到页面顶部（不因新页变短被滚动夹取“上移”）。
  await expect(page.locator('main .panel')).toHaveCount(12);
  await expect(page.locator('main .panel').first()).toContainText('summary-50');
  await expect(page.locator('.admin-pager-page')).toContainText('第 2 页');
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(0);
});

test('private message admin pagination keeps the list and returns to top', async ({ page }) => {
  await login(page, 'lin');
  await page.route('**/api/admin/conversations?**', async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 900));
    const count = offset === 0 ? 50 : 8;
    await route.fulfill({
      json: Array.from({ length: count }, (_, i) => ({
        first_user_id: offset + i + 1,
        second_user_id: 1000 + offset + i,
        first_name: '用户甲' + (offset + i),
        second_name: '用户乙' + (offset + i),
        message_count: 1,
        updated_at: new Date().toISOString(),
      })),
    });
  });
  await page.goto('/#/admin/messages');
  await expect(page.locator('main .row')).toHaveCount(50);

  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await page.waitForTimeout(120);
  await expect(page.locator('main .row')).toHaveCount(50);
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.locator('.admin-pager-page')).toContainText('正在加载…');

  await expect(page.locator('main .row')).toHaveCount(8);
  await expect(page.locator('main .row').first()).toContainText('用户甲50');
  await expect(page.locator('.admin-pager-page')).toContainText('第 2 页');
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(0);
});

test('admin report status filter keeps the empty state stable while switching', async ({ page }) => {
  await login(page, 'lin');
  await page.route('**/api/admin/reports?**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fulfill({ json: [] });
  });
  await page.goto('/#/admin/reports');
  await expect(page.locator('main .empty')).toContainText('这里还没有记录');

  // 逐帧记录空态是否持续显示：切换状态筛选期间不能出现「空态消失 → 再出现」的闪烁。
  await page.evaluate(() => {
    const w = window as unknown as { __emptyFrames: boolean[] };
    w.__emptyFrames = [];
    const tick = () => {
      w.__emptyFrames.push(Boolean(document.querySelector('main .empty')));
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByLabel('举报状态').selectOption('resolved');
  await page.waitForTimeout(150);
  await expect(page.locator('main .empty')).toContainText('这里还没有记录');
  await expect(page.locator('main .loadstate')).toHaveCount(0);
  await expect(page.getByLabel('举报状态')).toHaveValue('resolved');
  await page.waitForTimeout(600);
  await expect(page.locator('main .empty')).toContainText('这里还没有记录');

  const frames = await page.evaluate(() => (window as unknown as { __emptyFrames: boolean[] }).__emptyFrames);
  expect(frames.length).toBeGreaterThan(5);
  expect(frames.every(Boolean)).toBeTruthy();
});
