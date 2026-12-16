import {createSettingsSection, setInlineStatus} from './manage-ui.js';
import {clientVersionFromSearch, clientVersionStatus, updateMessage} from './versions.js';

export const collectionNames = {truenas:'TrueNAS',plex:'Plex',jellyfin:'Jellyfin',qbittorrent:'qBittorrent',home_assistant:'Home Assistant',qweather:'和风天气',scrutiny:'Scrutiny',uptime_kuma:'Uptime Kuma'};
function isHealthy(item) {
  return item.running && item.healthy;
}

export function collectionRows(collectors = []) {
  return collectors.map((item) => {
    const date = new Date(item.last_success ?? '');
    const healthy = isHealthy(item);
    return {
      name: collectionNames[item.type] || item.type,
      status: item.message || (healthy ? '采集正常' : '等待采集'),
      tone: healthy ? 'good' : 'bad',
      lastSuccess: date.getUTCFullYear() > 1970
        ? date.toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false})
        : '尚无成功采集',
    };
  });
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Number(totalSeconds) || 0);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return `${days}天 ${hours}小时`;
  if (hours) return `${hours}小时 ${minutes}分`;
  return `${minutes}分`;
}

export function overviewSummary(data = {}) {
  const collectors = data.integrations ?? [];
  const healthy = collectors.filter(isHealthy).length;
  const failed = collectors.length - healthy;
  const allHealthy = Boolean(data.nas?.connected) && failed === 0;
  return [
    {label: '运行状态', value: allHealthy ? '运行正常' : '需要关注', tone: allHealthy ? 'good' : 'bad'},
    {label: '正常采集', value: String(healthy), tone: 'good'},
    {label: '异常采集', value: String(failed), tone: failed ? 'bad' : 'neutral'},
    {label: '运行时间', value: formatDuration(data.application_uptime_seconds), tone: 'neutral'},
  ];
}

export function overviewRows(data = {}, installedClient = null) {
  const nas = data.nas ?? {};
  return [
    {
      id: 'collectors', title: '采集器',
      collections: collectionRows(data.integrations ?? []),
      value: '暂无采集器', tone: 'neutral',
    },
    {
      id: 'application', title: 'NAS 服务端',
      value: data.version || '未知版本', tone: 'neutral', update: true,
      detail: buildLabel(data.version),
    },
    {
      id: 'truenas', title: 'TrueNAS',
      value: nas.version || '等待数据', detail: nas.connected ? '' : '连接中断',
      tone: nas.connected ? 'neutral' : 'bad',
    },
    {
      id: 'desktop-client', title: '桌面客户端',
      ...clientVersionStatus(data.desktop_client_version, installedClient),
    },
  ];
}

export function createOverviewPoller(documentRef, load, setTimer = setTimeout, clearTimer = clearTimeout, interval = 60_000) {
  let timer = 0;
  let stopped = true;
  let loading = false;
  const schedule = () => {
    if (stopped) return;
    timer = setTimer(async () => {
      if (!documentRef.hidden) await run();
      else schedule();
    }, interval);
  };
  const run = async () => {
    if (stopped || loading || documentRef.hidden) return;
    clearTimer(timer);
    loading = true;
    try { await load(); } finally { loading = false; schedule(); }
  };
  const visibility = async () => {
    clearTimer(timer);
    if (!documentRef.hidden) await run();
  };
  return {
    start() {
      if (!stopped) return Promise.resolve();
      stopped = false;
      documentRef.addEventListener('visibilitychange', visibility);
      return run();
    },
    stop() { stopped = true; clearTimer(timer); documentRef.removeEventListener?.('visibilitychange', visibility); },
    refresh: run,
  };
}

function statusBlock(documentRef, row) {
  const block = documentRef.createElement('div');
  block.className = 'overview-value';
  const value = documentRef.createElement('strong');
  value.textContent = row.value;
  value.dataset.tone = row.tone;
  block.append(value);
  if (row.detail) {
    const detail = documentRef.createElement('p');
    detail.className = row.tone === 'bad' ? 'exception-message' : 'help';
    detail.textContent = row.detail;
    block.append(detail);
  }
  return block;
}

function collectionTable(documentRef, rows) {
  const table = documentRef.createElement('table');
  table.className = 'collector-list';
  table.setAttribute('aria-label', '采集器状态');
  const header = table.createTHead().insertRow();
  for (const label of ['数据来源', '采集状态', '最后成功时间（北京时间）']) {
    const th = documentRef.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    header.append(th);
  }
  const body = table.createTBody();
  for (const item of rows) {
    const tr = body.insertRow();
    tr.insertCell().textContent = item.name;
    const status = tr.insertCell();
    status.textContent = item.status;
    status.dataset.tone = item.tone;
    tr.insertCell().textContent = item.lastSuccess;
  }
  return table;
}

function summaryBlock(documentRef, values) {
  const section = documentRef.createElement('section');
  section.className = 'overview-summary';
  section.setAttribute('aria-label', '运行摘要');
  for (const item of values) {
    const metric = documentRef.createElement('div');
    const label = documentRef.createElement('span');
    label.textContent = item.label;
    const value = documentRef.createElement('strong');
    value.textContent = item.value;
    value.dataset.tone = item.tone;
    metric.append(label, value);
    section.append(metric);
  }
  return section;
}

export function createOverviewPage(root, api, documentRef = document) {
  const list = root.querySelector('#overview-sections');
  const installedClient = clientVersionFromSearch(documentRef.defaultView?.location.search);
  const updateControls = () => {
    const group = documentRef.createElement('div');
    group.className = 'overview-update';
    const result = documentRef.createElement('span');
    const button = documentRef.createElement('button');
    button.type = 'button';
    button.className = 'secondary-button';
    button.textContent = '检查更新';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const update = await api.updateStatus();
        setInlineStatus(result, updateMessage(update), update.error ? 'bad' : update.disabled || !update.latest ? 'neutral' : update.available ? 'warn' : 'good');
        if (update.url) {
          const anchor = documentRef.createElement('a');
          anchor.href = update.url; anchor.target = '_blank'; anchor.rel = 'noopener'; anchor.textContent = result.textContent;
          result.replaceChildren(anchor);
        }
      } catch { setInlineStatus(result, '暂时无法检查更新', 'bad'); }
      finally { button.disabled = false; }
    });
    group.append(result, button);
    return group;
  };

  const render = async () => {
    const data = await api.overview();
    const sections = overviewRows(data, installedClient).map((row) => {
      const section = createSettingsSection(documentRef, {
        className: 'overview-row', title: row.title,
        main: row.collections?.length ? collectionTable(documentRef, row.collections) : statusBlock(documentRef, row),
        aside: row.update ? updateControls() : null,
      });
      section.dataset.section = row.id;
      return section;
    });
    list.replaceChildren(summaryBlock(documentRef, overviewSummary(data)), ...sections);
  };
  return createOverviewPoller(documentRef, render);
}

export function buildLabel(version = '') {
  if (!/^v?\d+\.\d+\.\d+/.test(version)) return '开发构建';
  const base = version.split('+')[0];
  if (base.includes('-')) return '预览版';
  if (/\+(sixdays|dial|patch)\./.test(version)) return '本地补丁';
  return version.includes('+') ? '自定义构建' : '正式版';
}
