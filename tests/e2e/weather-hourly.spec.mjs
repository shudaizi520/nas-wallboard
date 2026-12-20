import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const root=new URL('../..',import.meta.url).pathname;
const fixture=JSON.parse(await readFile(join(root,'tests/e2e/fixture.json'),'utf8'));
const hours=[14,16,17,18,19,20].map(hour=>({at:`2026-10-11T${hour}:00:00+08:00`,label:`${hour}时`,icon:hour===18||hour===19?'weather-rain':'weather-sunny',condition:hour===18||hour===19?'小雨':'晴',temperature:hour===18||hour===19?'28°':'30°',rain:hour===18||hour===19?'65%':''}));
const days=Array.from({length:6},(_,i)=>({date:`2026-10-${11+i}`,label:['今天','周一','周二','周三','周四','周五'][i],icon:'weather-cloudy',condition:'多云',low:'24°',high:'32°',rain:'',detail:'白天多云'}));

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
  await expect(strip).toBeHidden();await expect(row.locator('.weather-day')).toHaveCount(6);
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
  await expect(panel.locator('.day')).toHaveCount(theme==='free'?5:6);
  await expect(panel.locator('.slot .rain')).toHaveText(['65%','65%']);
  await expect(panel.locator('.slot .rain .probability-drop')).toHaveCount(2);
  await expect(panel.locator('.weather-reminder-fixed')).toHaveText('暴雨橙色预警');
  await expect(panel.locator('.health-strip')).toBeHidden();
  await expect(panel.locator(theme==='tiles'?'.cpu .ring':'.forecast')).toBeVisible();
  const dot = await panel.locator('.syshead .name').evaluate(name => {
    const edge = name.closest('.glass-panel').getBoundingClientRect().left;
    const style = getComputedStyle(name, '::before');
    return {inset: name.getBoundingClientRect().left - edge, shadow: style.boxShadow};
  });
  expect(dot.shadow).not.toBe('none');
  expect(dot.inset).toBeGreaterThanOrEqual(12);
  if (theme === 'free') {
    await expect(panel.locator('.trend')).toHaveCount(0);
    await expect(panel.locator('.forecast .slot .temp')).toHaveCount(6);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => [...document.fonts].filter(f => f.status==='loaded').map(f => f.family).sort()))
      .toEqual(['BoardInter','BoardSC']);
    const gaps = await panel.evaluate(el => {
      const edge = el.getBoundingClientRect().right;
      return ['.power', '.flow span:last-child', '.extra span:last-child', '.detail'].map(selector => {
        const range = document.createRange();
        range.selectNodeContents(el.querySelector('.nas ' + selector));
        return edge - range.getBoundingClientRect().right;
      });
    });
    for (const gap of gaps) expect(gap).toBeCloseTo(dot.inset, 0);
  }
  expect(await panel.evaluate(n=>[n.offsetWidth,n.scrollWidth])).toEqual([300,300]);
  expect(errors).toEqual([]);
});

for (const theme of ['free','tiles']) test(`${theme} static light follows solar phases and survives NAS-only updates`, async ({page}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({width:300,height:850});
  await page.route('http://wallboard.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/dashboard') return route.fulfill({json:fixture});
    if (path === '/api/setup/status') return route.fulfill({json:{setup_required:false}});
    return route.fulfill({path:join(root,'web',path==='/'?'index.html':path.slice(1)),
      headers:{'Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'"}});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  const panel = page.locator('.glass-panel[data-ready=true]');
  await expect(panel).toBeVisible();
  await page.evaluate(async data => {
    const {createThemeRenderer} = await import('/themes.js?v=13');
    window.testRenderer = createThemeRenderer(document.querySelector('.glass-panel'));
    window.example = data;
  }, {...fixture,activities:[{...fixture.activities[0],forecast_days:days,
    forecast_hours:hours.map((h,i)=>({...h,icon:'weather-cloudy',condition:'多云',light_phase:i<3?'day':'night'})),
    detail:'暴雨橙色预警',detail_parts:[{text:'暴雨橙色预警',color:'orange'}]}]});
  for(const [icon,phase,art] of [
    ['sunny','dawn','lightDawn'],['sunny','day','lightDay'],['sunny','dusk','lightDusk'],
    ['moon','night','lightNight'],['cloudy','night','lightCloudyNight'],['cloudy','day','lightCloudy'],
    ['rain','day','wx-rain'],['rain','night','wx-rain'],['storm','night','wx-storm'],
    ['overcast','day','lightOvercast'],['overcast','night','lightOvercastNight'],
    ['cloudy',null,'pearlCloud'],['snow','night','wx-snow'],['heavy-rain','night','wx-heavy-rain'],
    ...['heavy-snow','sleet','hail','freezing-rain','fog','haze','dust','hot','cold'].map(id=>[id,'day','wx-'+id])
  ]) {
    await page.evaluate(([icon,phase,theme])=>{
      Object.assign(window.example.activities[0],{icon:'weather-'+icon,light_phase:phase});
      window.testRenderer.render(window.example,theme);
    },[icon,phase,theme]);
    await expect(panel.locator('.current .cloud use')).toHaveAttribute('href','#'+art);
    expect(await panel.locator('.current .cloud').evaluate(el=>el.getBBox().width)).toBeGreaterThan(0);
    await expect(panel.locator('.slot .wx use').first()).toHaveAttribute('href','#lightMiniDay');
    await expect(panel.locator('.slot .wx use').last()).toHaveAttribute('href','#lightMiniNight');
    await expect(panel.locator('[data-warning-color="orange"]')).toHaveCSS('color','rgb(255, 179, 87)');
    expect(await panel.evaluate(el => [el.scrollWidth,el.getAnimations({subtree:true}).length])).toEqual([300,0]);
  }
  const retained = await page.evaluate(theme=>{
    const renderer=window.testRenderer, raw=window.example;
    Object.assign(raw.activities[0],{icon:'weather-sunny',light_phase:'dawn'});
    renderer.render(raw,theme);
    const current=document.querySelector('.current'),hours=document.querySelector('.slot');
    raw.nas_power='42W';
    raw.metrics.find(m=>m.id==='cpu').value='61%';
    raw.metrics.find(m=>m.id==='cpu_temperature').value='40°';
    renderer.render(raw,theme);
    return current===document.querySelector('.current') && hours===document.querySelector('.slot');
  },theme);
  expect(retained).toBe(true);
  await expect(panel.locator('.power')).toHaveText('42W');
  if(theme==='tiles') await expect(panel.locator('.cpu .ring span')).toHaveText('61%');
  else {
    await expect(panel.locator('.thermal small')).toHaveText(['处理器', '硬盘']);
    const devices = panel.locator('.thermal .device use');
    await expect(devices.first()).toHaveAttribute('href', '#device-cpu');
    await expect(devices.last()).toHaveAttribute('href', '#device-disk');
    expect(await devices.evaluateAll(els=>els.every(el=>el.getBBox().width > 0))).toBe(true);
    await expect(panel.locator('.current .degree')).toHaveCSS('font-weight','350');
    await expect(panel.locator('.current .degree')).toHaveCSS('font-size','60px');
    await expect(panel.locator('.week .day').first()).toHaveCSS('min-height','28px');
  }
  await page.evaluate(theme=>{ window.testRenderer.failed();window.testRenderer.render(window.example,theme); },theme);
  await expect(panel.locator('[data-warning-color="orange"]')).toBeVisible();
  await page.evaluate(theme=>window.testRenderer.render(window.example,theme==='tiles'?'free':'tiles'),theme);
  await expect(panel.locator('.current .cloud use')).toHaveAttribute('href','#lightDawn');
  expect(errors).toEqual([]);
});

for (const width of [300, 360]) test(`borderless forecasts keep each range with its own icon at ${width}px`, async ({page}) => {
  const daily = days.map((d,i)=>({...d, icon:'weather-overcast', condition:'阴', rain:i%2?'32%':''}));
  const weather = {...fixture.activities[0], value:'20° · 阴', icon:'weather-overcast', light_phase:'night', forecast_days:daily};
  const data = {...fixture, width, theme:'free', activities:[weather]};
  await page.setViewportSize({width,height:850});
  await page.route('http://wallboard.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/dashboard') return route.fulfill({json:data});
    if (path === '/api/setup/status') return route.fulfill({json:{setup_required:false}});
    return route.fulfill({path:join(root,'web',path==='/'?'index.html':path.slice(1)),
      headers:{'Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'"}});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  const panel = page.locator('.glass-panel[data-ready=true]');
  await expect(panel.locator('.current .cloud use')).toHaveAttribute('href','#lightOvercastNight');
  await expect(panel.locator('.day .wx use[href="#lightMiniOvercast"]')).toHaveCount(5);
  const measure = () => panel.locator('.day').evaluateAll(nodes=>nodes.map(day=>{
    const box = selector => day.querySelector(selector).getBoundingClientRect();
    return {top:day.getBoundingClientRect().top, gap:box('.temps span').left-box('.wx').right,
      start:box('.temps i').left, width:box('.temps i').width, end:box('.temps strong').right,
      singleLine:Math.abs(box('.temps span').top+box('.temps span').height/2-box('.temps strong').top-box('.temps strong').height/2)<1};
  }));
  const normal=await measure();
  weather.value='-20.5°F · 阴';
  daily[1].low='-20.5°F';
  daily[1].high='100.5°F';
  await page.reload();
  await expect(panel.locator('.degree')).toHaveText('-20.5°F');
  for(const group of [normal,await measure()]) {
    for(const d of group) {
      expect(d.singleLine).toBe(true);
      expect(d.end).toBeLessThanOrEqual(width);
    }
    expect(new Set(group.map(day => day.top)).size).toBe(5);
    for(const d of group) {
      expect(d.gap).toBeGreaterThanOrEqual(48);
      expect(d.width).toBeGreaterThan(0);
      expect(d.start).toBe(group[0].start);
      expect(d.width).toBe(group[0].width);
    }
  }
  expect(await panel.evaluate(el=>el.querySelector('.degree sup').getBoundingClientRect().right
    <=el.querySelector('.current .cloud').getBoundingClientRect().left)).toBe(true);
});

for(const theme of ['free','tiles']) test('night rain and dry sky probability at 300px '+theme, async ({page},testInfo)=>{
  const rows=[
    ['overcast','阴',16,20,''],['overcast','阴',14,16,'','33%'],
    ['rain','中雨',15,22,'75%'],['rain','小雨',12,19,'90%'],
    ['sunny','少云',9,14,'67%'],['sunny','晴',7,15,'43%']
  ].map(([icon,condition,low,high,rain,night_rain],i)=>({
    icon:'weather-'+icon,condition,low:low+'°',high:high+'°',rain,night_rain,
    label:['今天','周四','周五','周六','周日','周一'][i],date:'2026-12-'+(16+i)
  }));
  const dashboard={...fixture,theme,width:300,activities:[{...fixture.activities.find(a=>a.id==='weather'),forecast_days:rows}]};
  await page.route('http://wallboard.test/**',async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p==='/api/dashboard') return route.fulfill({json:dashboard});
    if(p==='/api/setup/status')return route.fulfill({json:{setup_required:false}});
    return route.fulfill({path:join(root,'web',p==='/'?'index.html':p.slice(1))});
  });
  await page.setViewportSize({width:320,height:930});
  await page.goto('http://wallboard.test/?desktop=1');
  const strip=page.locator('.week');
  const count = theme==='free'?5:6;
  await expect(strip.locator('.day')).toHaveCount(count);
  const badges=strip.locator('.day .rain');
  await expect(badges).toHaveText(['夜33%','75%','90%','67%','43%'].slice(0,count-1));
  await expect(badges.locator('.probability-drop')).toHaveCount(count-1);
  await expect(badges.first()).toHaveAccessibleName('夜间降水概率33%');
  await expect(badges.nth(3)).toHaveAccessibleName('降水概率67%');
  await expect(strip.locator('.day .wx use')).toHaveCount(count);
  expect(await strip.locator('.day').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1))).toBe(true);
  await page.evaluate(()=>document.documentElement.style.setProperty('background','#142339','important'));
  await strip.screenshot({path:testInfo.outputPath('week-'+theme+'.png')});

  const height = (await strip.boundingBox()).height;
  Object.assign(rows[1], {icon:'weather-storm',condition:'雷阵雨',rain:'45%',night_rain:'100%'});
  Object.assign(rows[2], {icon:'weather-snow',condition:'小雪',rain:'100%'});
  await page.reload();
  await expect(badges).toHaveText(['夜100%','100%','90%','67%','43%'].slice(0,count-1));
  await expect(badges.locator('.probability-drop')).toHaveCount(count-2);
  await expect(badges.nth(1).locator('.probability-flake')).toBeVisible();
  await expect(badges.nth(1)).toHaveAccessibleName('降水概率100%');
  if (theme === 'free') {
    Object.assign(rows[2], {low:'-19°',high:'-11°'});
    await page.reload();
    await expect(strip.locator('.temps strong').nth(2)).toHaveText('-11°');
    expect(await strip.locator('.day').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1))).toBe(true);
  }
  expect((await strip.boundingBox()).height).toBe(height);
  expect(await badges.evaluateAll(nodes=>nodes.every(badge=>{
    const day=badge.closest('.day');
    const low=day.querySelector('.temps span').getBoundingClientRect();
    const box=badge.getBoundingClientRect();
    return box.right<=day.getBoundingClientRect().right+1 &&
      (box.top>=low.bottom || box.right<=low.left);
  }))).toBe(true);
});

test('desktop anchors wind to its warning, separates failures and spaces six rain or snow probabilities',async({page})=>{
  const parts=[{text:'暴雨橙色预警',color:'orange'},{text:'\n'},{text:'大风黄色预警',color:'yellow'},{text:' · 降雨数据暂不可用 · 预警更新失败'}];
  const detail=parts.map(p=>p.text).join('');
  const weather={...fixture.activities[0],icon:'weather-storm',value:'23° · 雷阵雨',detail,detail_parts:parts,
    weather_reminders:[{text:detail,pinned:true,detail_parts:parts}],forecast_days:days,
    forecast_hours:hours.map((h,i)=>({...h,icon:i%2?'weather-snow':'weather-rain',rain:'100%'}))};
  await page.route('http://wallboard.test/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/dashboard')return route.fulfill({json:{...fixture,width:300,theme:'free',activities:[weather]}});
    if(path==='/api/setup/status')return route.fulfill({json:{setup_required:false}});
    return route.fulfill({path:join(root,'web',path==='/'?'index.html':path.slice(1))});
  });
  await page.goto('http://wallboard.test/?desktop=1');
  await expect(page.locator('.wind-alert')).toHaveText('大风黄色预警');
  expect(await page.locator('.weather-reminder-fixed').textContent()).toBe('暴雨橙色预警\n大风黄色预警\n降雨数据暂不可用\n预警更新失败');
  const badges=page.locator('.forecast .rain');
  await expect(badges).toHaveCount(6);
  expect(await badges.evaluateAll(els=>els.every((el,i)=>!i||el.getBoundingClientRect().left-els[i-1].getBoundingClientRect().right>=6))).toBe(true);
});
