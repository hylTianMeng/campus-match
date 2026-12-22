import { expect, test } from '@playwright/test';

// 使用非覆盖式滚动条，覆盖 Windows 与 macOS 默认滚动条行为的差异。
test.use({ launchOptions: { args: ['--disable-features=OverlayScrollbar,FluentOverlayScrollbar'] } });

for (const [width, height] of [[2560, 1600], [2048, 1280], [1707, 1067], [1280, 800]]) {
  test(`navigation stays in place when document overflow changes at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/#/auth');
    const nav = page.getByRole('navigation', { name: '主导航' });
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    // 自定义宽度确保 Chromium 为传统滚动条预留实际空间。
    await page.addStyleTag({ content: '::-webkit-scrollbar { width: 17px; }' });
    const measurements = await page.evaluate(async () => {
      const main = document.querySelector('main')!;
      const header = document.querySelector('.topbar')!;
      const nav = header.querySelector('.nav')!;
      const samples = [];
      for (const height of [120, 2400, 120, 2400, 120]) {
        main.style.cssText = `height:${height}px; min-height:0; overflow:hidden`;
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const box = nav.getBoundingClientRect();
        samples.push({ x: box.x, width: box.width, headerHeight: header.getBoundingClientRect().height,
          overflow: document.documentElement.scrollHeight > innerHeight,
          gutter: innerWidth - document.body.getBoundingClientRect().width });
      }
      return samples;
    });
    expect(measurements.some((sample) => sample.overflow)).toBe(true);
    expect(measurements.some((sample) => !sample.overflow)).toBe(true);
    for (const sample of measurements) {
      expect(sample.x).toBeCloseTo(measurements[0].x, 1);
      expect(sample.width).toBeCloseTo(measurements[0].width, 1);
      expect(sample.headerHeight).toBe(measurements[0].headerHeight);
    }
    expect(measurements[0].gutter).toBeGreaterThan(0);
  });
}
