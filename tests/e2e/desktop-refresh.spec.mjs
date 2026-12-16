import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const root = new URL('../..', import.meta.url).pathname;

for (const theme of ['free', 'tiles']) test(`${theme} desktop refreshes readings in place and adapts to activity changes`, async ({page}) => {
  const dashboard = JSON.parse(await readFile(join(root, 'tests/e2e/fixture.json'), 'utf8'));
  dashboard.theme = theme;
  dashboard.activities.push({id:'downloads', title:'下载', value:'1 项', progress:[0]});
  let requests = 0;
  await page.clock.install();
  await page.route('http://wallboard.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/dashboard') {
      requests++;
      return route.fulfill({json:dashboard});
    }
    if (path === '/api/setup/status') return route.fulfill({json:{setup_required:false}});
    return route.fulfill({path:join(root, 'web', path === '/' ? 'index.html' : path.slice(1))});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  const panel = page.locator('.glass-panel[data-ready=true]');
  await expect(panel.locator('.power')).toHaveText('38W');
  expect(requests).toBe(1);
  await panel.evaluate(el => {
    window.observer = new MutationObserver(records => window.changes.push(...records.map(r => r.type)));
    window.changes = [];
    window.observer.observe(el, {childList:true, subtree:true, characterData:true, attributes:true});
  });
  const refresh = async () => {
    const response = page.waitForResponse('**/api/dashboard', {timeout:3000});
    await page.clock.fastForward(5000);
    await response;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  };
  await refresh();
  expect(requests).toBe(2);
  expect(await page.evaluate(() => window.changes)).toEqual([]);
  dashboard.nas_power = '42W';
  dashboard.metrics[0].value = '36%';
  dashboard.metrics[1].value = '41°';
  dashboard.metrics[2].value = '32°';
  dashboard.metrics[3].value = '↓ 98 KB/s ↑ 123 KB/s';
  dashboard.activities.find(a => a.id === 'plex').value = '<新片>';
  dashboard.activities.at(-1).progress = [52];
  await refresh();
  await expect(panel.locator('.power')).toHaveText('42W');
  await expect(panel.locator('.flow span')).toHaveText(['98 KB/s', '123 KB/s']);
  await expect(panel.locator('.nas')).toContainText('<新片>');
  await expect(panel.locator('.nas > progress')).toHaveAttribute('value', '52');
  await expect(panel.locator('.fan-row progress')).toHaveAttribute('value', '66');
  const cpu = panel.locator(theme === 'free' ? '.processor-dial strong' : '.cpu .ring span').first();
  await expect(cpu).toHaveText('36%');
  if (theme === 'free') {
    await expect(panel.locator('.thermal strong')).toHaveText(['41°', '32°']);
    await expect(panel.locator('.processor-dial circle').nth(1)).toHaveAttribute('stroke-dasharray', '36 125');
  }
  if (theme === 'tiles') await expect(panel.locator('.ring circle').last()).toHaveAttribute('stroke-dasharray','36 100');
  const changes = await page.evaluate(() => window.changes);
  expect(changes).toContain('characterData');
  expect(changes).not.toContain('childList');
  const fan = dashboard.activities.find(a => a.id === 'fan');
  const fanRow = panel.locator('.nas > .fan-row:last-child');
  const layout = () => panel.locator('.nas').evaluate(nas => {
    const items = nas.querySelectorAll('.syshead, .nasgrid, .chips, .flow, .extra:not(.fan-row), .detail');
    return Array.from(items, node => node.getBoundingClientRect().toJSON());
  });
  const positions = await layout();
  const height = await panel.evaluate(el => el.offsetHeight);
  await expect(fanRow).toContainText('直吹风');
  dashboard.activities = dashboard.activities.filter(a => a !== fan);
  await refresh();
  await expect(panel.locator('.fan-row')).toHaveCount(0);
  expect(await layout()).toEqual(positions);
  expect(await panel.evaluate(el => el.offsetHeight)).toBeLessThan(height);

  dashboard.activities.push(fan);
  await refresh();
  await expect(fanRow).toContainText('直吹风');
  expect(await layout()).toEqual(positions);
  expect(await panel.evaluate(el => el.offsetHeight)).toBe(height);
  fan.value = '不可用';
  fan.tone = 'bad';
  dashboard.metrics[0].value = '7%';
  await refresh();
  await expect(fanRow).toContainText('不可用');
  await expect(fanRow.locator('progress')).toHaveCount(0);
  await expect(cpu).toHaveText('7%');
  await expect(panel.locator('.power')).toHaveText('42W');
  if (theme === 'free') {
    dashboard.metrics[0].value = '—';
    dashboard.metrics[0].tone = 'bad';
    await refresh();
    await expect(cpu).toHaveText('—');
    await expect(panel.locator('.processor-dial circle').nth(1)).toHaveAttribute('stroke-dasharray', '0 125');
    await expect(panel.locator('.thermal strong')).toHaveText(['41°', '32°']);
    dashboard.metrics = dashboard.metrics.filter(m => m.id !== 'cpu');
    await refresh();
    await expect(panel.locator('.processor-dial')).toHaveCount(0);
    await expect(panel.locator('.thermal strong')).toHaveText(['41°', '32°']);
  }
});
