import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, name: string) {
  await page.goto('/#/auth');
  await page.getByLabel('邮箱', { exact: true }).fill(name + '@example.test');
  await page.getByLabel('密码', { exact: true }).fill('CampusCrew-Dev-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '发现值得同行的事' })).toBeVisible();
}

test('public discovery, search, mobile navigation and no overflow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('article.card')).toHaveCount(7);
  await page.screenshot({ path: 'test-results/discover-desktop.png', fullPage: true });
  await page.getByLabel('招募关键词').fill('碳足迹');
  await page.getByRole('button', { name: '搜索招募', exact: true }).click();
  await expect(page.locator('article.card')).toHaveCount(1);
  await page.getByRole('link', { name: '查看招募 ↗' }).click();
  await expect(page.getByRole('heading', { name: '关于这次合作' })).toBeVisible();
  await page.getByRole('button', { name: '一键参与', exact: true }).click();
  await expect(page.getByRole('heading', { name: '需要登录' })).toBeVisible();
  await page.getByRole('link', { name: '前往登录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '欢迎回到 TsingMate' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/discover');
  await expect(page.locator('article.card')).toHaveCount(7);
  await page.screenshot({ path: 'test-results/discover-mobile.png', fullPage: true });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBeTruthy();
  await page.getByRole('navigation').getByRole('link', { name: '发布招募' }).click();
  await expect(page.getByRole('heading', { name: '请先登录' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('real draft → publish → apply → owner approval → notification', async ({ browser }) => {
  const ownerContext = await browser.newContext(),
    applicantContext = await browser.newContext();
  const owner = await ownerContext.newPage(),
    applicant = await applicantContext.newPage();
  await login(owner, 'chen');
  await owner.goto('/#/publish');
  const title = '端到端测试：校园协作';
  await owner.getByLabel('招募标题 *', { exact: true }).fill(title);
  await owner.getByRole('button', { name: '＋ 添加自定义信息' }).click();
  await owner.getByLabel('信息标题 *').fill('项目说明');
  await owner.getByLabel('信息属性 *').selectOption('attachment');
  await owner.getByLabel('附件内容 *').setInputFiles({
    name: '项目说明.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\nCampusCrew attachment\n'),
  });
  await expect(owner.getByText(/已上传：/)).toBeVisible();
  await owner.getByRole('button', { name: '手动保存草稿' }).click();
  await expect(owner.getByRole('status').filter({ hasText: '草稿已保存' })).toHaveText('草稿已保存');
  await owner.getByRole('link', { name: '草稿箱', exact: true }).click();
  await owner.getByRole('link', { name: '继续编辑' }).click();
  await expect(owner.getByLabel('招募标题 *', { exact: true })).toHaveValue(title);
  await expect(owner.getByText(/已上传：/)).toBeVisible();
  await owner.getByLabel('一级分类 *').selectOption('课程项目');
  await owner.getByLabel('招募说明 *').fill('共同完成可运行的校园协作项目。');
  await owner.getByRole('button', { name: '＋ 新增岗位' }).click();
  await owner.getByLabel('岗位名称 *').fill('React 开发');
  await owner.getByLabel('招募人数 *').fill('1');
  const future = new Date(Date.now() + 7 * 86400000);
  const local = new Date(future.getTime() - future.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  await owner.getByLabel('招募截止时间 *').fill(local);
  await owner.getByLabel('招募者联系方式（选填）').fill('contact@example.test');
  await owner.getByRole('button', { name: '＋ 添加自定义信息' }).click();
  await owner.getByLabel('信息标题 *').nth(1).fill('预期成果');
  await owner.getByLabel('文字内容 *').fill('一份可以演示的作品');
  await owner.getByRole('button', { name: '正式发布招募' }).click();
  await expect(owner.getByRole('heading', { name: title, exact: true })).toBeVisible();
  const detail = owner.url();
  await expect(owner.getByText('一份可以演示的作品', { exact: true })).toBeVisible();
  await expect(owner.getByRole('link', { name: /项目说明.pdf/ })).toBeVisible();
  await login(applicant, 'lin');
  await applicant.goto(detail);
  await applicant.getByRole('button', { name: '☆ 收藏招募' }).click();
  await expect(applicant.getByRole('button', { name: '★ 已收藏' })).toBeVisible();
  await applicant.getByRole('button', { name: '一键参与', exact: true }).click();
  await applicant.getByRole('dialog').getByRole('button', { name: '申请此岗位', exact: true }).click();
  await applicant.getByLabel('申请留言（选填）').fill('我有 React 项目经验。');
  await applicant.getByRole('button', { name: '添加网页或附件' }).click();
  await applicant.getByLabel('资料标题 *', { exact: true }).fill('作品链接');
  await applicant.getByLabel('网页地址 *', { exact: true }).fill('https://example.com/portfolio');
  await applicant.getByRole('button', { name: '提交申请' }).click();
  await expect(
    applicant.getByRole('status').filter({ hasText: '申请已提交，等待审核' }),
  ).toHaveText('申请已提交，等待审核');
  await owner.getByRole('link', { name: '管理申请', exact: true }).first().click();
  await expect(owner.getByText('留言：我有 React 项目经验。', { exact: true })).toBeVisible();
  await owner.getByRole('button', { name: '通过', exact: true }).click();
  await owner.getByRole('button', { name: '确认通过申请' }).click();
  await expect(owner.locator('.panel').filter({ has: owner.getByRole('link', { name: title, exact: true }) }).getByText('已通过', { exact: true })).toBeVisible();
  await applicant.goto('/#/applications');
  await expect(applicant.locator('.panel').filter({ has: applicant.getByRole('link', { name: title, exact: true }) }).getByText('已通过', { exact: true })).toBeVisible();
  await applicant.goto(detail);
  await expect(applicant.getByRole('button', { name: '招募已结束', exact: true }).last()).toBeDisabled();
  await applicant.goto('/#/notices');
  await expect(applicant.getByRole('heading', { name: /申请已通过/ })).toBeVisible();
  await ownerContext.close();
  await applicantContext.close();
});

test('profile privacy, real messages and empty results', async ({ browser }) => {
  const a = await browser.newContext(),
    b = await browser.newContext();
  const lin = await a.newPage(),
    chen = await b.newPage();
  await login(lin, 'lin');
  await lin.goto('/#/settings');
  await lin.getByLabel('允许通过昵称、技能或兴趣找到我').uncheck();
  await lin.getByRole('button', { name: '保存设置' }).click();
  await expect(lin.getByRole('status')).toHaveText('资料已保存');
  await login(chen, 'chen');
  await chen.goto('/#/people');
  await chen.getByLabel('搜索同学昵称').fill('林知夏');
  await chen.getByRole('button', { name: '搜索同学' }).click();
  await expect(chen.getByRole('heading', { name: '没有符合条件的同学' })).toBeVisible();
  await lin.goto('/#/chats?peer=2');
  await lin.getByLabel('私信内容').fill('你好，一起讨论项目吧。');
  await lin.getByRole('button', { name: '发送', exact: true }).click();
  await expect(lin.getByText('你好，一起讨论项目吧。', { exact: false }).last()).toBeVisible();
  await chen.goto('/#/chats?peer=1');
  await expect(chen.locator('.message')).toContainText('你好，一起讨论项目吧。');
  await lin.setViewportSize({ width: 390, height: 844 });
  for (const route of ['profile', 'settings', 'publish', 'applications', 'chats?peer=2']) {
    await lin.goto('/#/' + route);
    await expect(lin.locator('main h1')).toBeVisible();
    expect(
      await lin.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBeTruthy();
  }
  await expect(lin.getByLabel('私信内容')).toBeVisible();
  await lin.screenshot({ path: 'test-results/chat-mobile.png', fullPage: true });
  await a.close();
  await b.close();
});

test('profile offers configured schools and four undergraduate grades', async ({ page }) => {
  await login(page, 'zhou');
  await page.goto('/#/profile');
  const school = page.getByRole('combobox', { name: '院系', exact: true });
  const grade = page.getByRole('combobox', { name: '年级' });
  const options = await (await page.request.get('/api/role-options')).json();
  await school.click();
  const search = page.getByRole('combobox', { name: '搜索院系名称' });
  await expect(search).toBeFocused();
  await expect(page.getByRole('option')).toHaveText(options.schools);
  await search.fill('不存在的学院');
  await expect(page.getByText('未找到相关院系')).toBeVisible();
  await search.fill('环境');
  await search.press('Enter');
  await expect(school).toHaveText('环境学院');
  await grade.click();
  await expect(search).toHaveCount(0);
  await expect(page.getByRole('option')).toHaveText(['大一', '大二', '大三', '大四']);
  await page.getByRole('option', { name: '大二' }).click();
  await grade.click();
  await grade.press('ArrowDown');
  await grade.press('Enter');
  await page.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByText('资料已保存')).toBeVisible();
  await page.reload();
  await expect(school).toHaveText('环境学院');
  await expect(grade).toHaveText('大三');

  await page.setViewportSize({ width: 390, height: 660 });
  await school.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 80));
  const before = await grade.boundingBox();
  await school.click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('option', { selected: true })).toHaveText('环境学院');
  const panel = await page.locator('.combo-panel').boundingBox();
  const trigger = await school.boundingBox();
  expect(panel!.height).toBeLessThanOrEqual(320);
  expect(panel!.width).toBeCloseTo(trigger!.width);
  expect(panel!.y + panel!.height).toBeLessThan(trigger!.y);
  expect(await grade.boundingBox()).toEqual(before);
  await search.press('Escape');
  await expect(school).toBeFocused();
  await school.click();
  await page.getByText('昵称 *', { exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
});
