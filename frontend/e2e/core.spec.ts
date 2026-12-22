import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, name: string) {
  await page.goto('/#/auth');
  await page.getByLabel('邮箱 *', { exact: true }).fill(name + '@example.test');
  await page.getByLabel('密码 *', { exact: true }).fill('CampusCrew-Dev-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/#\/discover$/);
}

test('public discovery, search, mobile navigation and no overflow', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/discover');
  await expect(page.locator('article.card')).toHaveCount(7);
  await page.screenshot({ path: 'test-results/discover-desktop.png', fullPage: true });
  await page.getByLabel('招募关键词').fill('碳足迹');
  await page.getByRole('button', { name: '搜索招募', exact: true }).click();
  await expect(page).toHaveURL(/q=%E7%A2%B3%E8%B6%B3%E8%BF%B9/);
  const matchingPost = page.locator('article.card').filter({
    has: page.getByRole('heading', { name: /校园碳足迹地图/ }),
  });
  await matchingPost.getByRole('link', { name: '查看招募 ↗' }).click();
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

test('leaving the publish page saves the latest draft through links and browser back', async ({ page }) => {
  await login(page, 'chen');
  const nav = page.getByRole('navigation', { name: '主导航' });
  const openPublish = () => nav.getByRole('link', { name: '发布招募', exact: true }).click();
  await openPublish();
  await page.route('**/api/drafts', async (route) => {
    if (route.request().method() === 'POST')
      await new Promise((resolve) => setTimeout(resolve, 250));
    await route.continue();
  });
  const title = page.getByLabel('招募标题 *', { exact: true });
  const verifyDraft = async (draftTitle: string) => {
    const drafts = await (await page.request.get('/api/drafts')).json();
    expect(drafts.some((draft: { payload: { title: string } }) => draft.payload.title === draftTitle)).toBe(true);
  };
  const linkDraft = '站内链接离开时保存';
  await title.fill(linkDraft);
  await nav.getByRole('link', { name: '找同学' }).click();
  await expect(page).toHaveURL(/#\/people$/);
  await verifyDraft(linkDraft);
  await openPublish();
  const backDraft = '浏览器后退时保存';
  await title.fill(backDraft);
  await page.goBack({ waitUntil: 'commit' });
  await expect(page).toHaveURL(/#\/people$/);
  await verifyDraft(backDraft);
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
  await owner.getByRole('tab', { name: /文档资料/ }).click();
  await owner.getByRole('button', { name: /添加文档资料/ }).click();
  await owner.getByLabel('资料标题 *').fill('项目说明');
  await owner.getByLabel('文档文件 *').setInputFiles({
    name: '项目说明.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('项目讨论安排'),
  });
  const preview = owner.getByRole('button', { name: '预览：项目说明.txt' });
  await preview.click();
  const attachmentDialog = owner.getByRole('dialog', { name: '项目说明.txt' });
  await expect(attachmentDialog.getByText('项目讨论安排')).toBeVisible();
  await attachmentDialog.getByRole('button', { name: '关闭弹窗' }).click();
  await owner.getByRole('button', { name: '手动保存草稿' }).click();
  await expect(owner.getByRole('status').filter({ hasText: '草稿已保存' })).toHaveText('草稿已保存');
  await owner.getByRole('link', { name: '草稿箱', exact: true }).click();
  await owner.locator('.row').filter({ hasText: title }).getByRole('link', { name: '继续编辑' }).click();
  await expect(owner.getByLabel('招募标题 *', { exact: true })).toHaveValue(title);
  await owner.getByRole('tab', { name: /文档资料/ }).click();
  await preview.click();
  await expect(attachmentDialog.getByText('项目讨论安排')).toBeVisible();
  await attachmentDialog.getByRole('button', { name: '关闭弹窗' }).click();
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
  await owner.getByLabel('招募者联系方式').fill('contact@example.test');
  await owner.getByRole('button', { name: /添加文字说明/ }).click();
  await owner.getByLabel('说明标题 *').fill('预期成果');
  await owner.getByLabel('文字内容 *').fill('一份可以演示的作品');
  await owner.getByRole('button', { name: '正式发布招募' }).click();
  await expect(owner.getByRole('heading', { name: title, exact: true })).toBeVisible();
  const detail = owner.url();
  await expect(owner.getByText('一份可以演示的作品', { exact: true })).toBeVisible();
  await expect(owner.getByRole('link', { name: /项目说明.txt/ })).toBeVisible();
  await owner.getByRole('link', { name: '编辑招募' }).click();
  await owner.getByRole('tab', { name: /文档资料/ }).click();
  await preview.click();
  await expect(attachmentDialog.getByText('项目讨论安排')).toBeVisible();
  await owner.goto(detail);
  await login(applicant, 'lin');
  await applicant.goto(detail);
  await applicant.getByRole('button', { name: '☆ 收藏招募' }).click();
  await expect(applicant.getByRole('button', { name: '★ 已收藏' })).toBeVisible();
  await applicant.getByRole('button', { name: '申请此岗位', exact: true }).click();
  await applicant.getByRole('button', { name: '提交申请' }).click();
  await expect(applicant.getByRole('button', { name: '取消申请', exact: true })).toBeEnabled();
  await applicant.reload();
  await expect(applicant.getByRole('button', { name: '取消申请', exact: true })).toBeEnabled();
  await applicant.getByRole('button', { name: '一键参与', exact: true }).click();
  const quickJoin = applicant.getByRole('dialog', { name: /一键参与/ });
  await quickJoin.getByRole('button', { name: '取消申请', exact: true }).click();
  const withdrawal = applicant.getByRole('dialog', { name: '取消申请' });
  await withdrawal.getByRole('button', { name: '保留申请' }).click();
  await quickJoin.getByRole('button', { name: '取消申请', exact: true }).click();
  await withdrawal.getByRole('button', { name: '确认取消申请' }).click();
  await expect(quickJoin.getByRole('button', { name: '申请此岗位', exact: true })).toBeEnabled();
  await applicant.goto('/#/applications');
  await expect(applicant.getByText('已撤回', { exact: true })).toBeVisible();
  await applicant.goto(detail);
  await applicant.getByRole('button', { name: '一键参与', exact: true }).click();
  await applicant.getByRole('dialog').getByRole('button', { name: '申请此岗位', exact: true }).click();
  await applicant.getByLabel('申请留言').fill('我有 React 项目经验。');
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
  await expect(applicant.getByRole('button', { name: '已录取', exact: true })).toBeDisabled();
  await expect(applicant.getByRole('button', { name: '招募已结束', exact: true })).toBeDisabled();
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

test('profile offers configured schools and saves undergraduate and graduate grades', async ({ page }) => {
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
  await expect(page.getByRole('option')).toHaveText(['大一', '大二', '大三', '大四', '研究生']);
  await page.getByRole('option', { name: '大二' }).click();
  await grade.click();
  await grade.press('ArrowDown');
  await grade.press('Enter');
  await page.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByRole('main').getByText('资料已保存', { exact: true })).toBeVisible();
  await page.reload();
  await expect(school).toHaveText('环境学院');
  await expect(grade).toHaveText('大三');

  await grade.click();
  await page.getByRole('option', { name: '研究生', exact: true }).click();
  await page.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByRole('main').getByText('资料已保存', { exact: true })).toBeVisible();
  await page.reload();
  await expect(grade).toHaveText('研究生');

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

test('incomplete profile gates registration, login, navigation and business APIs', async ({ page }) => {
  const email = 'profile' + Date.now() + '@mails.tsinghua.edu.cn';
  const password = 'profile-check-23';
  await page.goto('/#/register');
  await page.getByLabel('校园邮箱').fill(email);
  await page.getByLabel('昵称').fill('待完善');
  await page.getByLabel('密码（至少 8 位）').fill(password);
  await page.getByLabel('确认密码').fill(password);
  await page.getByRole('button', { name: '发送验证码' }).click();
  const notice = page.getByText(/开发态验证码/);
  await expect(notice).toBeVisible();
  await page.getByLabel('验证码 *', { exact: true }).fill((await notice.innerText()).match(/\d{6}/)![0]);
  await page.getByRole('button', { name: '完成注册并登录' }).click();
  await expect(page).toHaveURL(/#\/profile$/);
  await page.getByRole('button', { name: '继续填写' }).click();
  await expect(page.getByText('请完善年级和院系信息，以继续使用平台功能。')).toBeVisible();
  await page.request.post('/api/auth/logout', { data: {} });
  await page.goto('/#/auth');
  await page.getByLabel('邮箱 *', { exact: true }).fill(email);
  await page.getByLabel('密码 *', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/#\/profile$/);
  await page.getByRole('button', { name: '继续填写' }).click();
  await page.goto('/#/auth');
  await page.goto('/#/people');
  await expect(page).toHaveURL(/#\/profile$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/auth$/);
  await page.goForward();
  await expect(page).toHaveURL(/#\/profile$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/#/chats');
  await expect(page).toHaveURL(/#\/profile$/);
  await page.reload();
  await expect(page.getByText('请完善年级和院系信息，以继续使用平台功能。')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const save = page.getByRole('button', { name: '保存资料' });
  await expect(save).toBeDisabled();
  await page.getByLabel('昵称 *').fill('草稿昵称');
  await page.getByRole('link', { name: '找同学' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('昵称 *')).toHaveValue('草稿昵称');
  await page.getByRole('combobox', { name: '院系', exact: true }).click();
  await page.getByRole('option', { name: '环境学院', exact: true }).click();
  await page.getByRole('combobox', { name: '年级' }).click();
  await page.getByRole('option', { name: '大二' }).click();
  expect((await page.request.get('/api/people')).status()).toBe(403);
  await save.click();
  await expect(page.getByRole('main').getByText('资料已保存', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/#\/profile$/);
  await expect(page.getByText('请完善年级和院系信息，以继续使用平台功能。')).toHaveCount(0);
  expect((await page.request.get('/api/people')).status()).toBe(200);
});
