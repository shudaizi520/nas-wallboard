import {collectionNames, createOverviewPoller} from './overview.js?v=3';

const labels = {
  realtime: 'CPU · 温度 · 网速', system: '系统信息', memory: '内存', pools: '存储池',
  disks: '硬盘', smart: '硬盘健康', replication: '复制任务', apps: '应用', alerts: '系统告警',
  current: '实时天气', rain: '分钟降水', warnings: '天气预警', daily: '六天预报', hourly: '逐小时预报',
  'home_assistant:power': '功率', 'home_assistant:fan': '风扇',
};
const clock = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',hourCycle:'h23', hour:'2-digit',minute:'2-digit',second:'2-digit'});
const interval = n => n >= 3600 && n%3600===0 ? n/3600+' 小时' : n >= 60 && n%60===0 ? n/60+' 分钟' : n+' 秒';

export function diagnosticRows(data) {
  const now = Date.parse(data.sampled_at) || Date.now();
  return (data.integrations || []).flatMap(item => {
    const provider = collectionNames[item.type] || '其他集成';
    if (!item.sources?.length) return [{name:provider, provider, state:item.message || '等待采集', tone:item.healthy?'neutral':'bad'}];
    return item.sources.map(source => {
      const last = Date.parse(source.last_success);
      const every = source.interval_seconds;
      const stale = last > 0 && now-last > Math.max(180, 3*every)*1000;
      const reason = source.reason || (stale ? '更新延迟' : '');
      const age = Math.max(0,Math.floor((now-last)/1000));
      const ago = age<60 ? age+' 秒前' : age<3600 ? Math.floor(age/60)+' 分钟前' : Math.floor(age/3600)+' 小时前';
      return {
        name:labels[source.name] || provider, provider, every,
        state:reason || (last>0?'正常':'等待采集'), tone:reason?'bad':last>0?'good':'neutral',
        last:last>0?ago:'尚未成功', time:last>0?clock.format(last):'',
        duration:Date.parse(source.attempted_at)>0 ? (source.duration_ms || '<1')+' ms' : '—',
        failures:source.failures ?? 0, weather:item.type==='qweather',
      };
    });
  });
}

// Scheduled volume only. Retries, probes and downtime are not billable counters.
export function monthlyEstimate(rows, now = Date.now()) {
  const date = new Date(now + 8 * 3600000);
  const days = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
  return Math.round(rows.reduce((sum,r) => sum+(r.weather && r.every>0 ? days*86400/r.every : 0),0));
}

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function readings(rows) {
  const table = element('table',null,'diagnostic-table');
  table.setAttribute('aria-label','采集明细');
  const head = table.createTHead().insertRow();
  const titles = ['数据来源','状态','最近成功','最近耗时','计划间隔','连续失败'];
  titles.forEach(t => head.append(element('th',t)));
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    const name = tr.insertCell();
    name.append(element('strong',row.name));
    if (row.provider !== row.name) name.append(element('small',row.provider));
    const state = tr.insertCell();
    state.textContent = row.state;
    state.dataset.tone = row.tone;
    const cells = [row.last,row.duration,row.every ? interval(row.every) : null,row.failures];
    cells.forEach((value,i) => {
      const td = tr.insertCell();
      td.dataset.label=titles[i+2];
      td.textContent=value ?? '—';
      if (i===0 && row.time) td.title='北京时间 '+row.time;
    });
  }
  return table;
}

export function createDiagnosticsPage(root, api) {
  const content=root.querySelector('#diagnostic-content');
  const status=root.querySelector('#diagnostic-time');
  const button=root.querySelector('#diagnostic-refresh');
  let issuesOnly=false;
  const render = data => {
    const rows=diagnosticRows(data);
    const failures=rows.filter(r=>r.tone==='bad');
    const summary=element('div',null,'diagnostic-summary');
    const filter=element('button', '只看异常 · '+failures.length);
    filter.type='button';
    filter.setAttribute('aria-pressed', String(issuesOnly));
    filter.addEventListener('click',()=>{issuesOnly=!issuesOnly;render(data);content.querySelector('button').focus();});
    summary.append(element('strong','采集明细'),element('span',rows.length+' 项'),filter);
    const estimate=monthlyEstimate(rows,Date.parse(data.sampled_at)||Date.now());
    const info=element('aside',null,'weather-estimate');
    info.append(element('strong','和风天气'),element('span','本月预计 '+estimate.toLocaleString('zh-CN')+' 次'),
      element('small','按当前间隔连续运行整月估算，未计重试、连接测试和停机时间。'));
    content.replaceChildren(summary);
    if(estimate) content.append(info);
    const selected=issuesOnly?failures:rows;
    content.append(selected.length?readings(selected):element('p',rows.length?'目前没有异常采集项':'尚无采集记录'));
  };
  const poller=createOverviewPoller(document,async()=>{
    button.disabled=true;
    try {
      const data=await api.overview();
      render(data);
      status.textContent=clock.format(Date.parse(data.sampled_at)||Date.now())+' 更新';
    } catch { status.textContent='刷新失败，显示上次结果'; }
    finally { button.disabled=false; }
  },setTimeout,clearTimeout,30000);
  button.addEventListener('click',()=>poller.refresh());
  return poller;
}
