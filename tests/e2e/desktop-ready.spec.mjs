import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const root = new URL('../..', import.meta.url).pathname;
const fixture = JSON.parse(await readFile(join(root, 'tests/e2e/fixture.json'), 'utf8'));

async function mockDesktop(page, readDashboard) {
  await page.addInitScript(() => {
    window.hostSizes = [];
    window.chrome = {webview: {postMessage(message) { window.hostSizes.push(message); }, addEventListener() {}}};
  });
  await page.route('http://wallboard.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/dashboard') {
      await route.fulfill({json: await readDashboard()});
    } else if (path === '/api/setup/status') {
      await route.fulfill({json: {setup_required: false}});
    } else {
      const file = path === '/' ? 'index.html' : path.slice(1);
      const body = await readFile(join(root, 'web', file));
      const contentType = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({body, contentType});
    }
  });
}

test('desktop marks loading dimensions provisional until configured render', async ({page}) => {
  let releaseDashboard;
  const dashboardGate = new Promise((resolve) => { releaseDashboard = resolve; });
  await mockDesktop(page, async () => {
    await dashboardGate;
    return {...fixture, width: 360};
  });
  await page.goto('http://wallboard.test/?desktop=1');
  await expect.poll(() => page.evaluate(() => window.hostSizes.length)).toBeGreaterThan(0);
  const provisional = await page.evaluate(() => window.hostSizes);
  expect(provisional.every((message) => message.ready === false)).toBe(true);
  expect(provisional.at(-1).width).toBe(560);
  releaseDashboard();
  await expect.poll(() => page.evaluate(() => window.hostSizes.findLast((message) => message.ready)?.width)).toBe(360);
  const sizes = await page.evaluate(() => window.hostSizes);
  expect(sizes.find((message) => message.ready).width).toBe(360);
});

test('tall desktop content fits a large screen and reports clipping on a smaller one', async ({page}) => {
  const viewport = {width: 360, height: 1440};
  await page.setViewportSize(viewport);
  const sessions = Array.from({length: 25}, (_, i) => ({
    id: `plex:${i}`, icon: 'play', tone: 'active', title: 'Plex', value: '沙丘', detail: `播放 · 终端 ${i + 1}`,
  }));
  await mockDesktop(page, () => ({...fixture, width: 360, activities: [...fixture.activities, ...sessions]}));
  const panel = page.locator('.glass-panel');
  const notice = page.getByText('部分内容未显示，可在浏览器查看');
  const reportedHeight = () => page.evaluate(() => window.hostSizes.findLast((m) => m.type === 'resize' && m.ready)?.height);

  await page.goto('http://wallboard.test/?desktop=1&desktop_max_height=8192');
  await expect.poll(reportedHeight).toBeGreaterThan(1000);
  expect(await reportedHeight()).toBe(Math.ceil((await panel.boundingBox()).height));
  await expect(notice).toBeHidden();

  await page.setViewportSize({...viewport, height: 720});
  await expect(notice).toBeVisible();
  await expect(notice).toBeInViewport();
  await page.setViewportSize(viewport);
  await expect(notice).toBeHidden();

  await page.setViewportSize({...viewport, height: 1000});
  await page.goto('http://wallboard.test/?desktop=1');
  await expect.poll(reportedHeight).toBe(1000);
  await expect(notice).toBeVisible();
});
