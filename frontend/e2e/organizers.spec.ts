import { expect, test, type Page } from '@playwright/test';

async function login(page: Page, name: string) {
  await page.goto('/#/auth');
  await page.getByLabel('邮箱', { exact: true }).fill(name + '@example.test');
  await page.getByLabel('密码', { exact: true }).fill('CampusCrew-Dev-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/#\/discover$/);
}

test('organizer workbench, topic editing, merging and competing claims', async ({
  browser,
}) => {
  test.setTimeout(90000);
  const ownerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:5174' });
  const adminContext = await browser.newContext({ baseURL: 'http://127.0.0.1:5174' });
  const owner = await ownerContext.newPage();
  const admin = await adminContext.newPage();
  const errors: string[] = [];
  owner.on('pageerror', (e) => errors.push(e.message));
  admin.on('pageerror', (e) => errors.push(e.message));
  try {
    await login(owner, 'chen');
    const mainNav = owner.getByRole('navigation', { name: '主导航' });
    const workbenchLink = mainNav.getByRole('link', { name: '组织者工作台', exact: true });
    await expect(mainNav.getByRole('link')).toHaveCount(4);
    await expect(workbenchLink).toHaveCount(0);
    expect(await mainNav.evaluate((nav) => {
      const box = nav.getBoundingClientRect();
      return Math.abs(box.left + box.width / 2 - window.innerWidth / 2);
    })).toBeLessThan(2);
    await owner.goto('/#/organizer');
    await owner.getByRole('button', { name: '申请组织者身份', exact: true }).click();
    let dialog = owner.getByRole('dialog');
    await dialog.getByLabel('组织名称', { exact: true }).fill('端到端测试课程团队');
    await dialog.getByLabel('申请说明', { exact: true }).fill('组织本学期课程项目');
    await dialog.getByLabel('证明链接', { exact: true }).fill('https://example.test/team');
    await dialog.getByRole('button', { name: '提交申请', exact: true }).click();
    const identityApplication = owner.getByRole('article').filter({ hasText: '端到端测试课程团队' });
    await expect(identityApplication.getByText('待审核', { exact: true })).toBeVisible();
    await login(admin, 'lin');
    await admin.setViewportSize({ width: 320, height: 800 });
    await admin.getByRole('link', { name: '后台', exact: true }).click();
    const adminNav = admin.getByRole('navigation', { name: '管理功能' });
    const reviewLink = adminNav.getByRole('link', { name: '组织者审核', exact: true });
    await expect(reviewLink).toBeInViewport({ ratio: 1 });
    await reviewLink.click();
    await expect(reviewLink).toHaveAttribute('aria-current', 'page');
    await expect(admin.getByRole('link', { name: '待审核（1）', exact: true })).toBeVisible();
    await admin.getByRole('button', { name: '通过', exact: true }).click();
    dialog = admin.getByRole('dialog');
    await dialog.getByLabel('身份有效天数（从本次操作起）').fill('30');
    await dialog.getByLabel('审核 / 操作原因').fill('已核实官方团队身份');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await admin.getByRole('link', { name: '身份有效期', exact: true }).click();
    await expect(admin).toHaveURL(/#\/admin\/organizers\?view=identities$/);
    await admin.reload();
    const identity = admin.getByRole('listitem').filter({ hasText: '端到端测试课程团队' });
    await expect(identity.getByText('有效', { exact: true })).toBeVisible();
    const identityStatus = admin.getByRole('combobox', { name: '筛选身份状态' });
    await identityStatus.click();
    await admin.getByRole('option', { name: '已到期', exact: true }).click();
    await expect(identity).toHaveCount(0);
    await identityStatus.click();
    await admin.getByRole('option', { name: '有效', exact: true }).click();
    await expect(identity).toBeVisible();
    expect(await admin.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await admin.getByRole('button', { name: '调整有效期', exact: true }).click();
    dialog = admin.getByRole('dialog');
    await expect(dialog.getByText(/端到端测试课程团队/)).toBeVisible();
    await dialog.getByLabel('身份有效天数（从本次操作起）').fill('90');
    await dialog.getByLabel('审核 / 操作原因').fill('调整本学期身份有效期');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await admin.setViewportSize({ width: 1280, height: 800 });
    await owner.reload();
    await expect(mainNav.getByRole('link')).toHaveCount(5);
    await expect(workbenchLink).toHaveAttribute('aria-current', 'page');
    await expect(owner.getByText(/有效期至 /).first()).toBeVisible();
    await owner.getByRole('button', { name: '创建官方主题' }).click();
    dialog = owner.getByRole('dialog');
    await dialog.getByRole('combobox', { name: '分类', exact: true }).selectOption('课程项目');
    await dialog.getByLabel('主题名称', { exact: true }).fill('端到端官方课程');
    await dialog.getByRole('combobox', { name: '年份', exact: true }).selectOption('2026');
    await dialog.getByRole('combobox', { name: '学期', exact: true }).selectOption('秋季学期');
    await expect(dialog.getByText('主题发布后，名称和分类无法修改。')).toBeVisible();
    await dialog.getByRole('tab', { name: /文档资料/ }).click();
    await dialog.getByRole('button', { name: /添加文档资料/ }).click();
    await dialog.getByLabel('资料标题 *').fill('课程资料');
    await dialog.getByLabel('文档文件 *').setInputFiles({
      name: 'course.txt', mimeType: 'text/plain', buffer: Buffer.from('主题资料'),
    });
    await expect(dialog.getByRole('button', { name: '预览：course.txt' })).toBeVisible();
    await dialog.getByRole('button', { name: '发布主题', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const courseCard = owner.getByRole('article').filter({ has: owner.getByRole('heading', { name: '端到端测试课程团队', exact: true }) });
    await courseCard.getByRole('button', { name: '编辑资料', exact: true }).click();
    dialog = owner.getByRole('dialog');
    await expect(dialog.getByRole('combobox', { name: '分类' })).toHaveCount(0);
    await expect(dialog.getByLabel('主题名称')).toHaveCount(0);
    await dialog.getByLabel('主题介绍', { exact: true }).fill('课程背景与参与条件，每周讨论一次。');
    await dialog.getByRole('button', { name: /添加网页链接/ }).click();
    await dialog.getByLabel('资料标题 *').fill('课程官方链接');
    await dialog.getByLabel('网页地址 *').fill('https://example.test/course');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await courseCard.getByRole('link', { name: '端到端官方课程', exact: true }).click();
    await expect(owner.getByRole('definition').filter({ hasText: '端到端测试课程团队' })).toBeVisible();
    await expect(owner.getByText('官方认证', { exact: true })).toBeVisible();
    await expect(owner.getByRole('link', { name: /查看个人主页/ })).toHaveAttribute('href', /#\/person\/\d+/);
    await expect(owner.getByText(/每周讨论一次/)).toBeVisible();
    await expect(owner.getByRole('link', { name: /课程官方链接/ })).toHaveAttribute('href', 'https://example.test/course');
    await expect(owner.getByRole('link', { name: '下载附件：course.txt' })).toBeVisible();
    const targetId = Number(owner.url().split('/').pop());
    const sourceNames = ['端到端同课程别称', '端到端同课程补充'];
    const sourceIds = [];
    for (const name of sourceNames) {
      const post = await adminContext.request.post('/api/posts', {
        data: {
          category: '课程项目', title: '待迁移的课程招募 ' + name, description: '保留原招募及岗位',
          topic_name: name, topic_period: '2026年秋季学期',
          deadline: new Date(Date.now() + 7 * 86400000).toISOString(),
          roles: [{ name: '成员', capacity: 2 }],
        },
      });
      expect(post.status()).toBe(201);
      sourceIds.push((await post.json()).topic_id);
    }
    await owner.getByRole('link', { name: '前往组织者工作台' }).click();
    await courseCard.getByRole('button', { name: '申请合并', exact: true }).click();
    dialog = owner.getByRole('dialog');
    await dialog.getByText('下拉勾选来源主题').click();
    for (const name of sourceNames) await dialog.getByRole('checkbox', { name: new RegExp(name) }).check();
    await expect(dialog.getByText('已勾选 2 个来源主题')).toBeVisible();
    await dialog.getByLabel('合并理由', { exact: true }).fill('同一课程，统一主题资料');
    await dialog.getByRole('button', { name: '提交审核', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await admin.goto('/#/admin/organizers');
    await admin.getByRole('button', { name: '刷新列表', exact: true }).click();
    await admin.getByRole('button', { name: '通过并合并', exact: true }).click();
    dialog = admin.getByRole('dialog');
    await dialog.getByLabel('审核 / 操作原因').fill('确认同一课程');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    for (const sourceId of sourceIds) {
      await owner.goto('/#/topic/' + sourceId);
      await expect(owner).toHaveURL(new RegExp('#/topic/' + targetId + '$'));
    }
    for (const name of sourceNames) {
      await expect(owner.getByText('待迁移的课程招募 ' + name, { exact: true })).toBeVisible();
    }
    await expect(owner.getByRole('status').filter({ hasText: '合并申请已提交' })).toHaveCount(0, {
      timeout: 10000,
    });
    await owner.screenshot({ path: 'test-results/organizer-topic-desktop.png', fullPage: true });
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.screenshot({ path: 'test-results/organizer-topic-mobile.png', fullPage: true });
    expect(
      await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBeTruthy();

    const otherApplication = await ownerContext.request.post('/api/organizer/requests', {
      data: {
        organization: '端到端开放数据组',
        statement: '协助数据主题管理',
        proof_url: 'https://example.test/data-team',
      },
    });
    expect(otherApplication.status()).toBe(201);
    const otherApproval = await adminContext.request.post(
      '/api/admin/organizer-requests/' + (await otherApplication.json()).id + '/review',
      { data: { approve: true, reason: '已核对授权', valid_days: 30 } },
    );
    expect(otherApproval.ok()).toBeTruthy();
    const thirdApplication = await ownerContext.request.post('/api/organizer/requests', {
      data: { organization: '端到端公益团队', statement: '负责组织公益项目', proof_url: 'https://example.test/volunteer' },
    });
    expect(thirdApplication.status()).toBe(201);
    const thirdApproval = await adminContext.request.post(
      '/api/admin/organizer-requests/' + (await thirdApplication.json()).id + '/review',
      { data: { approve: true, reason: '已核实组织', valid_days: 30 } },
    );
    expect(thirdApproval.ok()).toBeTruthy();
    const workbench = await (await ownerContext.request.get('/api/organizer')).json();
    const secondIdentity = workbench.identities.find((item: { organization: string }) =>
      item.organization === '端到端开放数据组');
    const ordinary = await adminContext.request.post('/api/posts', {
      data: {
        category: '公益实践', topic_name: '端到端竞争接管主题', title: '实践招募',
        description: '实践项目', deadline: new Date(Date.now() + 7 * 86400000).toISOString(), roles: [],
      },
    });
    expect(ordinary.status()).toBe(201);
    const ordinaryId = (await ordinary.json()).topic_id;
    const claimPath = '/api/topics/' + ordinaryId + '/claim-requests';
    const denied = await ownerContext.request.post(claimPath, { data: { identity_id: secondIdentity.id, statement: '尝试接管普通主题' } });
    expect(denied.status()).toBe(409);
    const info = await adminContext.request.patch('/api/topics/' + ordinaryId + '/info', {
      data: { official_url: 'https://example.test/project' },
    });
    expect(info.ok()).toBeTruthy();
    const certified = await adminContext.request.post('/api/admin/topics/' + ordinaryId + '/certification', {
      data: { certification: 'platform', reason: '已核对项目来源' },
    });
    expect(certified.ok()).toBeTruthy();
    const firstClaim = await ownerContext.request.post('/api/topics/' + ordinaryId + '/claim-requests', {
      data: { identity_id: secondIdentity.id, statement: '维护数据和更新频率' },
    });
    expect(firstClaim.status()).toBe(201);

    await expect(workbenchLink.getByText('工作台', { exact: true })).toBeVisible();
    expect(await mainNav.getByRole('link').evaluateAll((links) =>
      new Set(links.map((link) => link.getBoundingClientRect().top)).size,
    )).toBe(1);
    await workbenchLink.click();
    const dataCard = owner.getByRole('article').filter({ has: owner.getByRole('heading', { name: '端到端开放数据组', exact: true }) });
    await expect(courseCard.getByRole('link', { name: '端到端官方课程' })).toBeVisible();
    await expect(dataCard.getByText('该组织暂时没有主题。')).toBeVisible();
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await owner.setViewportSize({ width: 1280, height: 800 });
    const cards = owner.locator('.organizer-card');
    await expect(cards).toHaveCount(3);
    const tops = await cards.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().top));
    expect(tops[0]).toBe(tops[1]);
    expect(tops[2]).toBeGreaterThan(tops[1]);
    await dataCard.getByRole('button', { name: '接管平台认证主题' }).click();
    dialog = owner.getByRole('dialog');
    await expect(dialog.getByText('暂无可申请接管的平台认证主题。')).toBeVisible();
    await dialog.getByRole('button', { name: '关闭弹窗' }).click();
    await courseCard.getByRole('button', { name: '接管平台认证主题' }).click();
    dialog = owner.getByRole('dialog');
    await dialog.getByRole('combobox', { name: '平台认证主题', exact: true }).selectOption(String(ordinaryId));
    await dialog.getByLabel('接管理由', { exact: true }).fill('负责组织线下招募');
    await dialog.getByRole('button', { name: '提交审核', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const myClaims = owner.getByRole('region', { name: '我的申请' });
    await expect(myClaims.getByText('待审核', { exact: true })).toHaveCount(2);

    await admin.goto('/#/admin/organizers');
    await expect(admin.getByRole('link', { name: /待审核/ })).toHaveAttribute('aria-current', 'page');
    await admin.getByRole('button', { name: '刷新列表', exact: true }).click();
    const chosenClaim = admin.getByRole('article').filter({ hasText: '负责组织线下招募' });
    await expect(admin.getByText('2 条待审核申请')).toBeVisible();
    await chosenClaim.getByRole('button', { name: '通过', exact: true }).click();
    dialog = admin.getByRole('dialog');
    await expect(dialog.getByText('端到端开放数据组 · 陈书宁', { exact: true })).toBeVisible();
    await dialog.getByLabel('审核 / 操作原因').fill('确认线下招募由该组织负责');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(admin.getByText('全部申请已处理')).toBeVisible();
    await admin.getByRole('link', { name: '审核历史' }).click();
    await expect(admin.getByText('审核说明：该主题已由另一申请接管', { exact: true })).toBeVisible();

    for (const identity of workbench.identities) {
      const revoked = await adminContext.request.post('/api/admin/organizer-identities/' + identity.id + '/revoke', {
        data: { reason: '测试撤销身份' },
      });
      expect(revoked.ok()).toBeTruthy();
    }
    await owner.reload();
    await expect(owner.getByRole('button', { name: '退出登录' })).toBeVisible();
    await expect(workbenchLink).toHaveCount(0);
    await expect(mainNav.getByRole('link')).toHaveCount(4);
    expect(errors).toEqual([]);
  } finally {
    await ownerContext.close();
    await adminContext.close();
  }
});
