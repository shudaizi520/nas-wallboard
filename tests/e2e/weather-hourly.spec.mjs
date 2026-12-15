import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const root=new URL('../..',import.meta.url).pathname;
const fixture=JSON.parse(await readFile(join(root,'tests/e2e/fixture.json'),'utf8'));
const hours=[14,16,17,18,19,20].map(hour=>({at:`2026-10-11T${hour}:00:00+08:00`,label:`${hour}时`,icon:hour===18||hour===19?'weather-rain':'weather-sunny',condition:hour===18||hour===19?'小雨':'晴',temperature:hour===18||hour===19?'28°':'30°',rain:hour===18||hour===19?'65%':''}));
const days=Array.from({length:5},(_,i)=>({date:`2026-10-${11+i}`,label:['今天','周一','周二','周三','周四'][i],icon:'weather-cloudy',condition:'多云',low:'24°',high:'32°',rain:'',detail:'白天多云'}));

for(const width of [300,360])test(`fixed hourly strip fits ${width}px and retains daily fonts and warning text`,async({page})=>{
  const dashboard={...fixture,width,activities:fixture.activities.map(a=>a.id==='weather'?{...a,detail:'18–19时可能有雨',forecast_hours:hours,forecast_days:days}:a)};
  await page.route('http://wallboard.test/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/dashboard')return route.fulfill({json:dashboard});
    if(path==='/api/setup/status')return route.fulfill({json:{setup_required:false}});
    const file=path==='/'?'index.html':path.slice(1);
    return route.fulfill({body:await readFile(join(root,'web',file)),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  const row=page.locator('[data-key="weather"]'),strip=row.locator('.weather-hourly');
  await expect(strip.locator('.weather-hour')).toHaveCount(6);
  const geometry=await strip.evaluate(n=>({height:n.getBoundingClientRect().height,display:getComputedStyle(n).display,overflow:n.scrollWidth>n.clientWidth+1,rows:[...n.children].map(h=>({box:h.getBoundingClientRect().toJSON(),icon:h.querySelector('svg').getBoundingClientRect().toJSON(),timeSize:getComputedStyle(h.querySelector('[data-field="hour"]')).fontSize,overflow:h.scrollWidth>h.clientWidth+1}))}));
  expect(geometry.display).toBe('grid'); expect(geometry.overflow).toBe(false); expect(geometry.height).toBeLessThanOrEqual(85);
  for(const [i,h] of geometry.rows.entries()) {expect(h.icon.width).toBeLessThanOrEqual(21);expect(h.timeSize).toBe('12px');expect(h.overflow).toBe(false);expect(h.box.top).toBeCloseTo(geometry.rows[0].box.top,1);if(i)expect(h.box.left).toBeGreaterThanOrEqual(geometry.rows[i-1].box.right);}
  await expect(strip.locator('button')).toHaveCount(0);
  await expect(strip.locator('[data-field="hour"]')).toHaveText(['14时','16时','17时','18时','19时','20时']);
  await expect(strip).not.toContainText('现在');
  await expect(strip.locator('[data-field="rain"]').nth(4)).toHaveText('雨65%');
  const daily=await row.locator('.weather-day').evaluateAll(nodes=>nodes.map(n=>({height:n.getBoundingClientRect().height,font:getComputedStyle(n.querySelector('[data-field="day"]')).fontSize})));
  for(const d of daily){expect(d.height).toBeLessThanOrEqual(42.5);expect(d.font).toBe('12px');}
  const warning={...dashboard,activities:dashboard.activities.map(a=>a.id==='weather'?{...a,detail:'暴雨橙色预警\n约半小时后可能有雨\n18–19时可能有雨',detail_parts:[{text:'暴雨橙色预警',color:'orange'},{text:'\n约半小时后可能有雨\n18–19时可能有雨'}]}:a)};
  await page.evaluate(async raw=>{const {renderDashboard}=await import('/view.js');renderDashboard(document,raw);},warning);
  await expect(row.locator('[data-warning-color="orange"]')).toBeVisible();
  await expect(row.locator('[data-field="detail"]').first()).toContainText('约半小时后可能有雨');
  const bounds=await row.evaluate(n=>({detail:n.querySelector('p').getBoundingClientRect().toJSON(),hourly:n.querySelector('.weather-hourly').getBoundingClientRect().toJSON(),daily:n.querySelector('.weather-strip').getBoundingClientRect().toJSON()}));
  expect(bounds.detail.bottom).toBeLessThanOrEqual(bounds.hourly.top);expect(bounds.hourly.bottom).toBeLessThanOrEqual(bounds.daily.top);
  await page.evaluate(async raw=>{const {renderDashboard}=await import('/view.js');renderDashboard(document,raw);},{...dashboard,activities:dashboard.activities.map(a=>a.id==='weather'?{...a,forecast_hours:[],detail:'小时预报暂不可用'}:a)});
  await expect(strip).toBeHidden();await expect(row.locator('.weather-day')).toHaveCount(5);
});

for(const width of [300,360])for(const hasRain of [false,true])test(`cross-midnight hours at ${width}px stay single-line ${hasRain?'with':'without'} probability`,async({page})=>{
  const midnight=hours.map((h,i)=>({...h,at:`2026-10-12T${String(i*2).padStart(2,'0')}:00:00+08:00`,label:`次日${i*2}时`,rain:hasRain?'100%':''}));
  const dashboard={...fixture,width,activities:fixture.activities.map(a=>a.id==='weather'?{...a,detail:'次日0时可能有雨',forecast_hours:midnight,forecast_days:days}:a)};
  await page.route('http://wallboard.test/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/dashboard')return route.fulfill({json:dashboard});
    if(path==='/api/setup/status')return route.fulfill({json:{setup_required:false}});
    const file=path==='/'?'index.html':path.slice(1);
    return route.fulfill({body:await readFile(join(root,'web',file)),contentType:file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html'});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  const strip=page.locator('[data-key="weather"] .weather-hourly');
  await expect(strip.locator('[data-field="hour"]')).toHaveText(['0时','2时','4时','6时','8时','10时']);
  await expect(strip).not.toContainText('次日');
  await expect(strip.locator('.weather-hour').first()).toHaveAttribute('aria-label',/^次日0时，/);
  await expect(strip.locator('.weather-hour').first()).toHaveAttribute('data-key','2026-10-12T00:00:00+08:00');
  await expect(page.locator('[data-key="weather"] [data-field="detail"]').first()).toHaveText('次日0时可能有雨');
  await expect(strip.locator('[data-field="rain"]:visible')).toHaveCount(hasRain?6:0);
  const geometry=await strip.evaluate(n=>({overflow:n.scrollWidth>n.clientWidth+1,height:n.getBoundingClientRect().height,slots:[...n.children].map(h=>({overflow:h.scrollWidth>h.clientWidth+1,font:getComputedStyle(h.querySelector('[data-field="hour"]')).fontSize,labelHeight:h.querySelector('[data-field="hour"]').getBoundingClientRect().height,iconWidth:h.querySelector('svg').getBoundingClientRect().width,top:h.querySelector('svg').getBoundingClientRect().top}))}));
  expect(geometry.overflow).toBe(false);expect(geometry.height).toBeLessThanOrEqual(hasRain?82:66);
  for(const slot of geometry.slots){expect(slot.overflow).toBe(false);expect(slot.font).toBe('12px');expect(slot.labelHeight).toBeLessThanOrEqual(14.5);expect(slot.iconWidth).toBe(20);expect(slot.top).toBeCloseTo(geometry.slots[0].top,1);}
  if(hasRain){
    await page.evaluate(async raw=>{const {renderDashboard}=await import('/view.js');renderDashboard(document,raw);},{...dashboard,activities:dashboard.activities.map(a=>a.id==='weather'?{...a,forecast_hours:midnight.map(h=>({...h,rain:''}))}:a)});
    await expect(strip.locator('[data-field="rain"]:visible')).toHaveCount(0);
    const height=await strip.evaluate(n=>n.getBoundingClientRect().height);
    expect(height).toBeLessThanOrEqual(66);
    expect(geometry.height-height).toBeGreaterThan(10);
  }
});

for (const theme of ['free', 'tiles']) test(`desktop theme ${theme} fits at 300px under the production CSP`, async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const weather = {...fixture.activities[0], detail:'暴雨橙色预警\n18时可能有雨',
    weather_reminders:[{pinned:true,text:'暴雨橙色预警'},{pinned:false,text:'18时可能有雨'}],
    forecast_hours:hours, forecast_days:days};
  const dashboard = {...fixture, theme, activities:[weather, ...fixture.activities.slice(1)]};
  await page.setViewportSize({width:300,height:900});
  await page.route('http://wallboard.test/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/dashboard')return route.fulfill({json:dashboard});
    if(path==='/api/setup/status')return route.fulfill({json:{setup_required:false}});
    const file=path==='/'?'index.html':path.slice(1);
    return route.fulfill({path:join(root,'web',file),headers:{'Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'"}});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  const panel=page.locator('.glass-panel[data-ready=true]');
  await expect(panel.locator('.slot')).toHaveCount(6);
  await expect(panel.locator('.day')).toHaveCount(5);
  await expect(panel.locator('.slot .rain')).toHaveText(['雨65%','雨65%']);
  await expect(panel.locator('.weather-reminder-fixed')).toHaveText('暴雨橙色预警');
  await expect(panel.locator('.health-strip')).toBeHidden();
  await expect(panel.locator(theme==='tiles'?'.cpu .ring':'.trend')).toBeVisible();
  const dot = await panel.locator('.syshead .name').evaluate(name => {
    const edge = name.closest('.glass-panel').getBoundingClientRect().left;
    const style = getComputedStyle(name, '::before');
    return {inset: name.getBoundingClientRect().left - edge, shadow: style.boxShadow};
  });
  expect(dot.shadow).not.toBe('none');
  expect(dot.inset).toBeGreaterThanOrEqual(12);
  expect(await panel.evaluate(n=>[n.offsetWidth,n.scrollWidth])).toEqual([300,300]);
  expect(errors).toEqual([]);
});
