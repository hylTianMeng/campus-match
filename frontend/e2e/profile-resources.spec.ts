import { expect, test } from '@playwright/test';

test('profile uses shared resource cards and saves links and files', async ({ page }) => {
  const login = await page.request.post('/api/auth/login', { data: { email: 'chen@example.test', password: 'CampusCrew-Dev-2026' } });
  expect(login.ok()).toBeTruthy();
  await page.goto('/#/profile');
  const resources = page.locator('.profile-edit-resources');
  await expect(resources.locator('.resource-add-grid')).toBeVisible();
  await expect(resources.getByRole('tab')).toHaveCount(0);
  await resources.getByRole('button', { name: /网页链接/ }).click();
  await expect(resources.getByLabel('资料标题 *', { exact: true })).toBeFocused();
  await resources.getByLabel('资料标题 *', { exact: true }).fill('个人作品集');
  await resources.getByLabel('网页地址 *', { exact: true }).fill('https://example.com/portfolio');
  await resources.getByLabel('添加文档资料', { exact: true }).setInputFiles({ name: '个人介绍.txt', mimeType: 'text/plain', buffer: Buffer.from('介绍内容') });
  await expect(resources.getByLabel('资料标题 *', { exact: true }).last()).toBeFocused();
  await expect(resources.getByRole('button', { name: /文档资料/ })).toContainText('1/3');
  await resources.getByRole('button', { name: '预览：个人介绍.txt', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('介绍内容', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '关闭弹窗' }).click();
  expect(await resources.evaluate((element) => {
    const list = element.querySelector('.resource-unified-list')!.getBoundingClientRect();
    const add = element.querySelector('.resource-add-grid')!.getBoundingClientRect();
    return list.bottom <= add.top;
  })).toBe(true);
  await page.getByRole('button', { name: '保存资料', exact: true }).click();
  await expect(page.getByRole('button', { name: '保存资料', exact: true })).toBeDisabled();
  await page.reload();
  await expect(resources.getByLabel('资料标题 *', { exact: true }).first()).toHaveValue('个人作品集');
  await expect(resources.getByRole('link', { name: '下载附件：个人介绍.txt', exact: true })).toBeVisible();
  await resources.getByRole('button', { name: '移除', exact: true }).last().click();
  await expect(resources.getByRole('button', { name: /文档资料/ })).toContainText('0/3');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
