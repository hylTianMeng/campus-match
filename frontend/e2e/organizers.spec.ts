import { expect, test, type Page } from '@playwright/test';

async function login(page: Page, name: string) {
  await page.goto('/#/auth');
  await page.getByLabel('邮箱', { exact: true }).fill(name + '@example.test');
  await page.getByLabel('密码', { exact: true }).fill('CampusCrew-Dev-2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/#\/discover$/);
}

test('organizer identity, direct theme publishing, information editing and reviewed merging', async ({
  browser,
}) => {
  test.setTimeout(60000);
  const ownerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:5174' });
  const adminContext = await browser.newContext({ baseURL: 'http://127.0.0.1:5174' });
  const owner = await ownerContext.newPage();
  const admin = await adminContext.newPage();
  const errors: string[] = [];
  owner.on('pageerror', (e) => errors.push(e.message));
  admin.on('pageerror', (e) => errors.push(e.message));
  try {
    await login(owner, 'chen');
    await owner.goto('/#/organizer');
    await owner.getByLabel('组织名称', { exact: true }).fill('端到端测试课程团队');
    await owner.getByLabel('职务 / 身份', { exact: true }).fill('助教');
    await owner.getByLabel('申请说明', { exact: true }).fill('组织本学期课程项目');
    await owner.getByLabel('证明链接（链接或附件至少提供一项）').fill('https://example.test/team');
    await owner.getByRole('button', { name: '提交身份申请' }).click();
    await expect(owner.getByText(/端到端测试课程团队 · 助教 · 待审核/)).toBeVisible();
    await login(admin, 'lin');
    await admin.goto('/#/admin/organizers');
    await admin.getByRole('button', { name: '通过', exact: true }).click();
    let dialog = admin.getByRole('dialog');
    await dialog.getByLabel('身份有效天数（从本次操作起）').fill('30');
    await dialog.getByLabel('审核 / 操作原因').fill('已核实官方团队身份');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await admin.getByRole('button', { name: '调整有效期', exact: true }).click();
    dialog = admin.getByRole('dialog');
    await dialog.getByLabel('身份有效天数（从本次操作起）').fill('90');
    await dialog.getByLabel('审核 / 操作原因').fill('调整本学期身份有效期');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await owner.reload();
    await expect(owner.getByText(/有效期至 /).first()).toBeVisible();
    await owner.getByRole('button', { name: '创建官方主题' }).click();
    dialog = owner.getByRole('dialog');
    await dialog.getByRole('combobox', { name: '分类', exact: true }).selectOption('课程项目');
    await dialog.getByLabel('主题名称', { exact: true }).fill('端到端官方课程');
    await dialog.getByLabel('学期 / 届次', { exact: true }).fill('2026年秋季学期');
    await dialog.getByRole('button', { name: '发布主题', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await owner.getByRole('link', { name: '端到端官方课程 · 2026年秋季学期' }).click();
    await expect(owner.getByText('✓ 组织方认证 · 端到端测试课程团队', { exact: true })).toBeVisible();
    await owner.getByRole('button', { name: '编辑主题资料' }).click();
    dialog = owner.getByRole('dialog');
    await dialog
      .getByLabel('主题介绍', { exact: true })
      .fill('课程背景与参与条件\n每周讨论一次，欢迎跨学科伙伴。');
    await dialog.getByLabel('官方链接', { exact: true }).fill('https://example.test/course');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(owner.getByText(/每周讨论一次/)).toBeVisible();
    const targetId = Number(owner.url().split('/').pop());
    await admin.goto('/#/admin/topics');
    await admin.getByRole('button', { name: '创建主题', exact: true }).click();
    dialog = admin.getByRole('dialog', { name: '创建主题', exact: true });
    await dialog.getByRole('combobox', { name: '分类', exact: true }).selectOption('课程项目');
    await dialog.getByLabel('主题名称', { exact: true }).fill('端到端同课程别称');
    await dialog.getByLabel('学期 / 届次', { exact: true }).fill('2026年秋季学期');
    await dialog.getByRole('button', { name: '发布主题', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const allTopics = await adminContext.request.get('/api/admin/topics');
    const source = (await allTopics.json()).find(
      (t: { name: string }) => t.name === '端到端同课程别称',
    );
    expect(source.organization).toBe('');
    const post = await adminContext.request.post('/api/posts', {
      data: {
        category: '课程项目',
        title: '待迁移的课程招募',
        description: '保留原招募及岗位',
        topic_id: source.id,
        deadline: new Date(Date.now() + 7 * 86400000).toISOString(),
        roles: [{ name: '成员', capacity: 2 }],
      },
    });
    expect(post.status()).toBe(201);
    await owner.getByRole('button', { name: '申请合并相似主题' }).click();
    dialog = owner.getByRole('dialog');
    await dialog
      .getByRole('combobox', { name: '来源主题', exact: true })
      .selectOption(String(source.id));
    await dialog.getByLabel('合并理由', { exact: true }).fill('同一课程，统一主题资料');
    await dialog.getByRole('button', { name: '提交审核', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await admin.goto('/#/admin/organizers');
    await admin.getByRole('button', { name: '通过并合并', exact: true }).click();
    dialog = admin.getByRole('dialog');
    await dialog.getByLabel('审核 / 操作原因').fill('确认同一课程');
    await dialog.getByRole('button', { name: '确认', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await owner.goto('/#/topic/' + source.id);
    await expect(owner).toHaveURL(new RegExp('#/topic/' + targetId + '$'));
    await expect(owner.getByText('待迁移的课程招募')).toBeVisible();
    await expect(owner.getByRole('status').filter({ hasText: '合并申请已提交' })).toHaveCount(0, {
      timeout: 10000,
    });
    await owner.screenshot({ path: 'test-results/organizer-topic-desktop.png', fullPage: true });
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.screenshot({ path: 'test-results/organizer-topic-mobile.png', fullPage: true });
    expect(
      await owner.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBeTruthy();
    expect(errors).toEqual([]);
  } finally {
    await ownerContext.close();
    await adminContext.close();
  }
});
