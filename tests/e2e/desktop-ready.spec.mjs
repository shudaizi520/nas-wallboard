import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const root = new URL('../..', import.meta.url).pathname;
const fixture = JSON.parse(await readFile(join(root, 'tests/e2e/fixture.json'), 'utf8'));

async function mockDesktop(page, readDashboard) {
  await page.addInitScript(() => {
    window.hostSizes = [];
    window.chrome ||= {};
    window.chrome.webview = new EventTarget();
    window.chrome.webview.postMessage = message => window.hostSizes.push(message);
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

test('free desktop glass keeps an even tint behind the outer readings and transparent corners', async ({page}) => {
  await mockDesktop(page, () => ({...fixture, theme: 'free'}));
  await page.goto('http://wallboard.test/?desktop=1');
  const surface = page.locator('.glass-panel[data-ready=true] .free section');
  await expect(surface).toBeVisible();
  // Keep the actual layout but sample the glass without text or weather artwork.
  await page.addStyleTag({content: '.free section > * { visibility: hidden }'});
  const png = await surface.screenshot({omitBackground: true});
  const [corner, center, ...edges] = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], {type: 'image/png'}));
    const canvas = document.createElement('canvas');
    const w = canvas.width = bitmap.width;
    const h = canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
    return [alpha(0, 0), alpha(w / 2, h / 2), alpha(20, 20), alpha(w - 20, 20),
      alpha(20, h - 20), alpha(w - 20, h - 20)];
  }, [...png]);
  expect(corner).toBe(0);
  expect(center).toBeGreaterThan(170);
  expect(center).toBeLessThan(255);
  for (const edge of edges) expect(Math.abs(edge - center)).toBeLessThanOrEqual(3);
});

test('desktop glass leaves all four outer corners transparent even in move mode', async ({page}) => {
  await mockDesktop(page, () => ({...fixture, width: 300, theme: 'free'}));
  await page.goto('http://wallboard.test/?desktop=1');
  const panel = page.locator('.glass-panel[data-ready=true]');
  await expect(panel.locator('.free section')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const movable of [false, true]) {
    await page.evaluate(enabled => {
      const send = data => window.chrome.webview.dispatchEvent(new MessageEvent('message', {data}));
      send({type: 'wallpaper', colors: Array(180).fill(enabled ? 0xffffff : 0x23547e)});
      send({type: 'movable', enabled});
    }, movable);
    await expect(panel.locator('.wallpaper-glass')).toBeVisible();
    const png = await panel.screenshot({omitBackground: true, scale: 'css'});
    const corners = await page.evaluate(async bytes => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], {type:'image/png'}));
      const canvas = document.createElement('canvas');
      const w = canvas.width = image.width, h = canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0,0,w,h).data;
      const alpha = (x,y) => pixels[4*(y*w+x)+3];
      const outside = [0,0,0,0];
      for (let y=0; y<30; y++) for (let x=0; x<30; x++) {
        // Stay one pixel clear of the antialiased curve.
        if (Math.hypot(29.5-x, 29.5-y) <= 31) continue;
        [alpha(x,y), alpha(w-1-x,y), alpha(x,h-1-y), alpha(w-1-x,h-1-y)]
          .forEach((a,i) => { outside[i] = Math.max(outside[i],a); });
      }
      return {outside, inside:alpha(14,14)};
    }, [...png]);
    expect(corners.outside).toEqual([0,0,0,0]);
    expect(corners.inside).toBe(255);
  }
});

test('glass reflects at opposite corners without a white line across straight edges', async ({page}) => {
  await mockDesktop(page, () => ({...fixture, theme:'free', width:300}));
  await page.goto('http://wallboard.test/?desktop=1');
  await page.waitForSelector('.glass-panel[data-ready=true] .free section');
  const highlights = async color => page.evaluate(color => {
    window.chrome.webview.dispatchEvent(new MessageEvent('message', {
      data:{type:'wallpaper', colors:Array(180).fill(color), detail:Array(2880).fill(color)}
    }));
    const c = document.querySelector('.wallpaper-glass');
    const ctx = c.getContext('2d');
    const green = (x,y) => ctx.getImageData(x,y,1,1).data[1];
    const w = c.width, h = c.height;
    // Probe the inner arc of the 30px radius and compare it to the nearby glass.
    const corner = (right,bottom) => {
      const sample = n => green(right ? w-1-n : n,bottom ? h-1-n : n);
      return Math.max(sample(9),sample(10)) - sample(17);
    };
    const sides = [n=>green(n,h/2),n=>green(w-1-n,h/2),n=>green(w/2,n),n=>green(w/2,h-1-n)];
    return {
      straight:Math.max(...sides.map(sample => Math.max(sample(0),sample(1),sample(2))-sample(14))),
      tl:corner(false,false), br:corner(true,true), tr:corner(true,false), bl:corner(false,true)
    };
  },color);
  const dark = await highlights(0x18344c);
  const light = await highlights(0xcde2f2);
  for (const sample of [dark, light]) {
    expect(sample.straight).toBeLessThanOrEqual(2);
    expect(Math.max(sample.tr,sample.bl)).toBeLessThanOrEqual(2);
  }
  expect(dark.tl).toBeGreaterThan(dark.br);
  expect(dark.br).toBeGreaterThan(12);
  expect(dark.tl).toBeLessThan(85);
  expect(light.tl).toBeLessThan(10);
});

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

test('desktop glass follows host colours, survives weather refresh and clears on fallback', async ({page}) => {
  const data = {...fixture, theme: 'free', width: 300};
  await page.setViewportSize({width:300,height:950});
  await mockDesktop(page, () => data);
  await page.goto('http://wallboard.test/?desktop=1');
  const panel = page.locator('.glass-panel[data-ready=true]');
  await expect(panel.locator('.free .degree')).toBeVisible();
  const send = value => page.evaluate(color => {
    window.chrome.webview.dispatchEvent(new MessageEvent('message', {
      data:{type:'wallpaper', colors:color === null || Array.isArray(color) ? color : Array(180).fill(color)}
    }));
  }, value);
  await send(0xffffff);
  await expect(panel).toHaveAttribute('data-glass', 'light');
  await expect(panel.locator('.degree')).toHaveCSS('color','rgb(20, 33, 55)');
  const glass = panel.locator('.wallpaper-glass');
  await expect(glass).toBeVisible();
  await expect(glass).toHaveCSS('opacity','1');
  const brightness = () => glass.evaluate(canvas => canvas.getContext('2d').getImageData(30,30,1,1).data[1]);
  expect(await brightness()).toBeGreaterThan(225);
  await send(0);
  await expect(panel).toHaveAttribute('data-glass', 'dark');
  expect(await brightness()).toBeLessThan(60);
  const geometry = await panel.boundingBox();
  await page.evaluate(() => {
    const detail = Array.from({length:2880}, (_,i) => i % 40 < 20 ? 0x060606 : 0x676767);
    window.chrome.webview.dispatchEvent(new MessageEvent('message', {
      data:{type:'wallpaper', colors:Array(180).fill(0x363636), detail}
    }));
  });
  const profile = () => glass.evaluate(c => {
    const ctx = c.getContext('2d');
    return [0, .25, .5, .75].map(x=>ctx.getImageData(Math.floor(c.width*x), Math.floor(c.height/2),1,1).data[1]);
  });
  const [rim, left, middle, right] = await profile();
  expect(Math.abs(rim - left)).toBeLessThan(14);
  expect(left).toBeLessThan(middle);
  expect(middle).toBeLessThan(right);
  expect(await panel.boundingBox()).toEqual(geometry);
  await page.evaluate(async raw => {
    const {createThemeRenderer} = await import('/themes.js?v=13');
    window.renderer = createThemeRenderer(document.querySelector('.glass-panel'));
    window.renderer.render(raw, 'free');
  }, data);
  await expect(glass).toHaveCount(1);
  await page.evaluate(raw => window.renderer.render(raw, 'tiles'), data);
  await expect(glass).toHaveCount(0);
  await page.evaluate(raw => window.renderer.render(raw, 'free'), data);
  await expect(glass).toHaveCount(1);
  expect(await profile()).toEqual([rim, left, middle, right]);
  await send(null);
  await expect(panel).not.toHaveAttribute('data-glass-transmission', /.+/);
  await expect(glass).toHaveCount(0);
  await expect(panel).not.toHaveAttribute('data-glass', /.+/);
});

for (const width of [300, 360, 560]) test(`adaptive forecast aligns daily ranges and night rain at ${width}px`, async ({page}) => {
  const weather = {...fixture.activities[0], value:'12° · 晴', forecast_days:
    ['今天','周一','周二','周三','周四','周五'].map((label,i) => ({
      date:'2026-12-'+(20+i), label, low:(8+i)+'°', high:(13+i)+'°',
      condition:'晴', icon:'weather-sunny', night_rain:i%2?'100%':'',
    }))};
  await mockDesktop(page, () => ({...fixture, theme:'free', width, activities:[weather]}));
  await page.setViewportSize({width,height:900});
  await page.goto('http://wallboard.test/?desktop=1');
  const panel = page.locator('.glass-panel[data-ready=true]');
  await expect(panel.locator('.day')).toHaveCount(5);
  await expect(panel.locator('.day small')).toHaveText(['今天','周一','周二','周三','周四']);
  expect(await panel.locator('.day').last().evaluate(el=>el.style.getPropertyValue('--end'))).toBe('100%');
  for (const color of [0xffffff, 0x12131f]) {
    await page.evaluate(c => window.chrome.webview.dispatchEvent(new MessageEvent('message', {
      data:{type:'wallpaper', colors:Array(180).fill(c)}
    })), color);
    const rows = await panel.locator('.day').evaluateAll(items => items.map(day => {
      const low = day.querySelector('.temps span').getBoundingClientRect();
      const rain = day.querySelector('.rain')?.getBoundingClientRect();
      const bar = day.querySelector('.temps i');
      return {top:day.offsetTop, left:bar.offsetLeft, width:bar.offsetWidth,
        marker:getComputedStyle(bar,'::after').display, fits:day.scrollWidth<=day.clientWidth+1 && (!rain || rain.right<=low.left)};
    }));
    expect(new Set(rows.map(d=>d.top)).size).toBe(5);
    expect(rows.every(d=>d.fits && d.width>0 && d.left===rows[0].left && d.width===rows[0].width)).toBe(true);
    expect(rows.map(d=>d.marker)).toEqual(['block','none','none','none','none']);
  }
});
