import {
  normalizeDashboard,
  weatherTemperatureRanges,
  setWeatherReminders,
  stopWeatherReminders,
  METRIC_LABELS,
} from './view.js?v=34';

const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const glyph = (id) => `<svg class="ico" aria-hidden="true"><use href="#icon-${esc(id)}"/></svg>`;
// Phase changes only the light. Never substitute ordinary rain for other
// phenomena, or show a sun behind clouds when the solar data is unavailable.
function artwork(item, big) {
  const night = item.lightPhase === 'night';
  if (!big) {
    if (item.icon === 'weather-overcast') return 'lightMiniOvercast';
    if (item.icon === 'weather-cloudy' && item.lightPhase) return night ? 'lightMiniNight' : 'lightMiniDay';
    return '';
  }
  switch (item.icon) {
    case 'weather-sunny':
      return {dawn: 'lightDawn', dusk: 'lightDusk', night: 'lightNight'}[item.lightPhase] || 'lightDay';
    case 'weather-moon': return 'lightNight';
    case 'weather-cloudy': return !item.lightPhase ? '' : night ? 'lightCloudyNight' : 'lightCloudy';
    case 'weather-overcast': return night ? 'lightOvercastNight' : 'lightOvercast';
    default: return '';
  }
}

// The same 24-unit drawings are used in the header and both forecast strips.
const colorIcons = new Set([
  'weather-rain', 'weather-heavy-rain', 'weather-storm', 'weather-sleet',
  'weather-snow', 'weather-heavy-snow', 'weather-hail', 'weather-freezing-rain',
  'weather-fog', 'weather-haze', 'weather-dust', 'weather-hot', 'weather-cold',
]);

function weatherSymbol(item, big = false) {
  if (colorIcons.has(item.icon)) {
    const ref = item.icon.replace('weather-', 'wx-');
    return `<svg class="${big ? 'cloud light' : 'wx'}" aria-hidden="true" viewBox="0 0 24 24"><use href="#${ref}"/></svg>`;
  }
  const scene = artwork(item, big);
  if (scene) {
    return `<svg class="${big ? 'cloud light' : 'wx'}" aria-hidden="true" viewBox="${big ? '0 0 120 84' : '0 0 24 24'}"><use href="#${scene}"/></svg>`;
  }
  const special = {
    'weather-cloudy': 'smallCloud',
    'weather-moon': 'smallMoon',
    'weather-sunny': 'smallSun',
  };
  let id = special[item.icon] || 'icon-' + item.icon;
  if (big && item.icon === 'weather-cloudy') id = 'pearlCloud';
  if (item.icon === 'weather-unknown' || item.icon === 'app')
    return big ? '' : `<small class="unknown">${esc(item.condition)}</small>`;
  const cls = big ? 'cloud' : 'wx';
  return `<svg class="${cls} ${special[item.icon] ? '' : 'line-icon'}" aria-label="${esc(item.condition)}" viewBox="${id === 'pearlCloud' ? '0 0 120 80' : '0 0 24 24'}"><use href="#${esc(id)}"/></svg>`;
}

const drop = '<svg class="probability-drop" aria-hidden="true" viewBox="0 0 10 14"><path fill="currentColor" d="M5 0C4 2 0 6 0 9a5 5 0 0 0 10 0C10 6 6 2 5 0Z"/></svg>';
const snowMark = '<svg class="probability-flake" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 1v14M2 4.5l12 7M2 11.5l12-7M6 2.3l2 1.8 2-1.8M6 13.7l2-1.8 2 1.8M2.3 7.1l2.6-1-.5-2.7m7.2 9.2-.5-2.7 2.6-1m-11.4 0 2.6 1-.5 2.7m7.2-9.2-.5 2.7 2.6 1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function chance({rain, nightRain, icon}) {
  const probability = nightRain || rain;
  if (!probability) return '';
  const mark = icon === 'weather-snow' || icon === 'weather-heavy-snow' ? snowMark : drop;
  const label = nightRain ? '夜间降水概率' : '降水概率';
  return `<span class="rain${nightRain ? ' night-rain' : ''}" role="img" aria-label="${label}${esc(probability)}">${nightRain ? '夜' : ''}${mark}${esc(probability)}</span>`;
}

function hoursBlock(input, isB) {
  if (!input?.length) return '';
  const hours = [...input].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const wide = isB && hours.some(h => h.temperature.length > 4);
  const dense = isB && hours.some((h, i) => h.rain && hours[i + 1]?.rain && hours[i + 2]?.rain);
  return (
    `<div class="${isB ? 'forecast' : 'hrs'}${wide ? ' wide-hours' : ''}${dense ? ' dense-rain' : ''}">` +
    hours
      .map(
        (h) =>
          `<div class="slot" aria-label="${esc(h.label)}，${esc(h.condition)}，${esc(h.temperature)}${h.rain ? '，降水概率' + esc(h.rain) : ''}"><small>${esc(h.label.replace(/^次日/, ''))}</small>${weatherSymbol(h)}<span class="temp">${esc(h.temperature)}</span>${chance(h)}</div>`,
      )
      .join('') +
    '</div>'
  );
}
function daysBlock(w, isB) {
  if (!w.forecastDays?.length) return '';
  // The compact desktop scale must only span the days on screen.
  const days = isB ? w.forecastDays.slice(0, 5) : w.forecastDays;
  const ranges = weatherTemperatureRanges(days, w.value);
  const signed = isB && days.some(d => d.low.length >= 4 || d.high.length >= 4);
  const wide = isB && days.some(d => d.low.length + d.high.length > 8 || d.high.endsWith('°F'));
  return (
    `<div class="week tile${wide ? ' wide-ranges' : signed ? ' signed-ranges' : ''}">` +
    days
      .map((d, i) => {
        const r = ranges[i];
        const style = r
          ? `--start:${r.start}%;--end:${r.width + r.start}%;--marker:${r.current == null ? 'none' : 'block'};--now:${r.current ?? 0}%`
          : '--marker:none;--start:0%;--end:0%';
        return `<div class="day" title="${esc(d.detail || d.condition)}" data-vars="${style}"><small>${esc(d.label)}</small>${weatherSymbol({...d, lightPhase: 'day'})}${chance(d)}<div class="temps"><span>${esc(d.low)}</span><i></i><strong>${esc(d.high)}</strong></div></div>`;
      })
      .join('') +
    '</div>'
  );
}
// Format the narrow desktop header only. Keep the alert colours and the
// existing pinned/rotating groups, including older single-detail responses.
function desktopReminders(weather) {
  if (!/风[^\n·]*预警|暂不可用|更新失败/.test(weather.detail)) return weather;
  function format(text, parts) {
    const detailParts = [];
    const source = parts || [{text}];
    for (const [i, part] of source.entries()) {
      const lines = part.text === ' · ' && /^[^·\n]*(?:暂不可用|更新失败)/.test(source[i + 1]?.text)
        ? '\n' : part.text.replace(/ · (?=[^·\n]*(?:暂不可用|更新失败))/g, '\n');
      for (const piece of lines.split(/(\n)/)) {
        if (piece) detailParts.push({...part, text: piece, wind: /风[^·\n]*预警/.test(piece)});
      }
    }
    return detailParts;
  }
  if (weather.weatherReminders) {
    return {...weather, weatherReminders: weather.weatherReminders.map(m =>
      ({...m, detailParts: format(m.text, m.detailParts)}))};
  }
  return {...weather, detailParts: format(weather.detail, weather.detailParts)};
}

function weatherBlock(w, isB) {
  if (!w) return '';
  const match = w.value.match(/^(-?\d+(?:\.\d+)?)°(F?)\s*(?:·\s*)?(.*)$/);
  // Fit long readings in the space left of the artwork.
  const size = match && (match[1].length > 2 || match[2])
    ? ` data-vars="--reading-width:${match[1].length * 0.6 + (match[2] ? 0.6 : 0.32)}"` : '';
  const current = match
    ? `<span class="degree ${match[1].length > 2 || match[2] ? 'long' : ''}"${size}>${esc(match[1])}<sup>°${match[2]}</sup></span><span class="now-word">${esc(match[3])}</span>`
    : `<span class="now-word">${esc(w.value || '天气暂不可用')}</span>`;
  return `<div class="current tile">${weatherSymbol(w, true)}${current}<div data-reminder></div></div>${hoursBlock(w.forecastHours, isB)}`;
}

function processorDial(load, tone, bind) {
  const valid = /^\d+(?:\.\d+)?%$/.test(load) && parseFloat(load) <= 100 && tone !== 'bad';
  // Leave the lower fifth of the circle open for the CPU label.
  const arc = valid ? parseFloat(load) : 0;
  return `<div class="processor-dial"${valid ? '' : ' data-tone="bad"'}>
    <svg viewBox="0 0 88 88" fill="none" aria-hidden="true">
      <g transform="rotate(126 44 44)">
        <circle cx="44" cy="44" r="40" pathLength="125" stroke="var(--line)" stroke-width="5" stroke-linecap="round" stroke-dasharray="100 125"/>
        <circle cx="44" cy="44" r="40" pathLength="125" stroke="var(--mint)" stroke-width="5" stroke-linecap="round" ${bind(arc + ' 125')}/>
      </g>
    </svg>
    <strong ${bind(load)}></strong><small>CPU</small>
  </div>`;
}

function hardwareBlock(cpu, temperature, disk, bind) {
  function reading(icon, label, value, tone) {
    return `<div class="thermal"><small title="${label}温度"><svg class="device" aria-hidden="true" viewBox="0 0 24 24"><use href="#device-${icon}"/></svg>${icon === 'disk' ? '硬盘' : label}</small><strong data-tone="${tone}" ${bind(value)}></strong></div>`;
  }
  const [load, heat] = cpu?.value.split(/\s*·\s*/) ?? [];
  const temp = temperature?.value ?? heat;
  const parts = [
    cpu && processorDial(load, cpu.tone, bind),
    temp && reading('cpu', '处理器', temp, temperature?.tone ?? cpu.tone),
    disk && reading('disk', '机械硬盘', disk.value, disk.tone),
  ].filter(Boolean);
  return parts.length ? `<div class="nasgrid">${parts.join('')}</div>` : '';
}

function fanBlock(fan, bind) {
  if (!fan) return '';
  const percent = /^(\d{1,3})%(?:$|\s*·)/.exec(fan.value);
  const scale = percent && Number(percent[1]) <= 100 && fan.tone !== 'bad'
    ? `<progress aria-hidden="true" max="100" ${bind(percent[1])}></progress>` : '';
  return `<div class="extra fan-row" data-tone="${fan.tone}">
    <span>${glyph('fan')}${esc(fan.title || '风扇')}</span>${scale}<span ${bind(fan.value)}></span>
  </div>`;
}

function playTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const pad = n => String(n).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ':' + pad(Math.floor(seconds / 60) % 60) : Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
}

function plexCard(p, bind) {
  const music = p.kind === 'music';
  const state = p.paused ? '暂停' : '播放';
  const subtitle = [p.creator, p.device].filter(Boolean).join(' · ') || 'Plex';
  const progress = p.duration ? `<div class="play-line">
    <progress aria-label="播放进度" max="${p.duration}" ${bind(p.position)}></progress>
    <span ${bind(playTime(p.position) + ' / ' + playTime(p.duration))}></span>
  </div>` : '';
  const glyph = music
    ? '<path d="M9 16.5V5l12-2v12M9 9l12-2"/><ellipse cx="6" cy="17" rx="3" ry="2.5"/><ellipse cx="18" cy="15" rx="3" ry="2.5"/>'
    : '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m10 9 5 3-5 3Z"/>';
  const cover = p.cover ? `<img src="/api/plex/cover/${p.cover}" alt="" decoding="async">` : '';
  return `<div class="plex-card ${p.kind}" role="group" aria-label="Plex · ${state}">
    <div class="sleeve" aria-hidden="true"><svg viewBox="0 0 24 24">${glyph}</svg>${cover}</div>
    <div class="play-info">
      ${music ? '' : '<small class="cinema">PLEX · 影视</small>'}
      <div class="play-title"><svg aria-hidden="true" viewBox="0 0 12 12"><path d="${p.paused ? 'M2 1h3v10H2zm5 0h3v10H7z' : 'M2 1v10l9-5z'}"/></svg><b title="${esc(p.title)}" ${bind(p.title)}></b></div>
      <small class="play-sub" title="${esc(subtitle)}" ${bind(subtitle)}></small>
      ${progress}
    </div>
  </div>`;
}

function systemBlock(data, isB, bind) {
  function row(item, label, value) {
    return `<div class="extra" data-tone="${item.valueTone || item.tone}"><span>${glyph(item.icon)} ${esc(label)}</span><span ${bind(value)}></span></div>`;
  }
  const find = (id) => data.metrics.find((m) => m.id === id);
  const cpu = find('cpu'),
    temperature = find('cpu_temperature'),
    disk = find('disk_temperature'),
    net = find('network');
  const fan = data.activities.find((a) => a.id === 'fan');
  const rates = net?.value.match(/^↓\s*(.*?)\s+↑\s*(.*)$/);
  const flow = rates
    ? `<div class="flow" data-tone="${net.tone}"><span ${bind(rates[1])}>${glyph('arrow')}</span><span ${bind(rates[2])}>${glyph('arrow')}</span></div>`
    : net
      ? row(net, '实时网速', net.value)
      : '';
  const title = `<div class="syshead"><span class="name" data-tone="${data.connectionTone}">NAS</span><small ${bind(data.uptime)}></small>${data.nasPower ? `<span class="power" ${bind(data.nasPower)}>${glyph('power')}</span>` : ''}</div>`;
  const more = data.metrics
    .filter((m) => !['cpu', 'disk_temperature', 'network'].includes(m.id) && !(isB && m === temperature))
    .map((m) => row(m, METRIC_LABELS.get(m.id) || m.id, m.value))
    .join('');
  const inside = isB
    ? hardwareBlock(cpu, temperature, disk, bind)
    : disk ? `<div class="chips"><span class="metric" data-tone="${disk.tone}" ${bind('机械硬盘　' + disk.value)}>${glyph('disk')}</span></div>` : '';
  const extra = data.activities
    .filter((a) => a.id !== 'weather' && a.id !== 'fan')
    .map((a) => {
      if (isB && a.playback) return plexCard(a.playback, bind);
      const progress = a.progress
        .map((p) => `<progress max="100" ${bind(p)}></progress>`)
        .join('');
      return (
        row(a, a.title || a.value, a.title ? a.value : '') +
        (a.detail ? `<small class="detail" ${bind(a.detail)}></small>` : '') +
        progress
      );
    })
    .join('');
  return `<div class="nas tile">${title}${inside}${flow}${more}${extra}${fanBlock(fan, bind)}</div>`;
}
function cpuBlock(cpu, isB, bind) {
  if (isB || !cpu) return '';
  const [load, heat] = cpu.value.split(/\s*·\s*/);
  const percent = load.match(/^([\d.]+)%$/);
  if (!percent) return `<div class="tile cpu" data-tone="${cpu.tone}">处理器　${esc(cpu.value)}</div>`;
  return `<div class="cpu tile" data-tone="${cpu.tone}"><div class="ring"><svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="26" fill="none" stroke="#bbdaef22" stroke-width="4"/><circle cx="30" cy="30" r="26" pathLength="100" transform="rotate(-90 30 30)" fill="none" stroke="#89edcf" stroke-linecap="round" stroke-width="4" ${bind(Math.min(100, parseFloat(load)) + ' 100')}/></svg><span ${bind(load)}></span></div><div><small>处理器</small><strong ${bind(heat)}></strong></div></div>`;
}

// Numeric updates reuse the text nodes next to icons, the CPU ring and progress
// bars. Bind again only when the template changes (e.g. a fan appears).
function readingUpdates(section) {
  return Array.from(section.querySelectorAll('[data-reading]'), (node) => {
    const index = Number(node.dataset.reading);
    const attr = node.localName === 'circle' ? 'stroke-dasharray' : node.localName === 'progress' ? 'value' : '';
    if (attr) {
      return (values) => {
        if (node.getAttribute(attr) !== values[index]) node.setAttribute(attr, values[index]);
      };
    }
    const text = node.lastChild?.nodeType === Node.TEXT_NODE
      ? node.lastChild : node.appendChild(document.createTextNode(''));
    return (values) => {
      if (text.data !== values[index]) text.data = values[index];
    };
  });
}

export function createThemeRenderer(panel) {
  const content = panel.querySelector('.theme-content');
  const section = content.querySelector('section');
  const status = content.querySelector('.status');
  section.addEventListener('error', event => {
    if (event.target.matches?.('.sleeve img')) event.target.hidden = true;
  }, true);
  const reminder = document.createElement('div');
  reminder.className = 'reminders';
  let previousWeather = '', previousCPU = '', previousNAS = '';
  let updates = [];
  function render(raw, theme) {
    const isB = theme === 'free';
    if (!isB && theme !== 'tiles') {
      if (!content.hidden) {
        stopWeatherReminders(reminder);
        section.replaceChildren();
        panel.classList.remove('themed');
        content.hidden = true;
        previousWeather = '';
        updates = [];
      }
      return false;
    }
    if (content.hidden) {
      stopWeatherReminders(panel.querySelector('[data-key="weather"] .activity-copy p'));
      panel.classList.add('themed');
      content.hidden = false;
    }
    const data = normalizeDashboard(raw, {combineCPU: !isB});
    const weather = data.activities.find((a) => a.id === 'weather');
    const width = data.width + 'px';
    const widthChanged = panel.style.getPropertyValue('--panel-width') !== width;
    if (widthChanged) panel.style.setProperty('--panel-width', width);
    const message = data.dataStatus || (!data.metrics.length && !data.activities.length ? '等待 NAS 数据' : '');
    const statusChanged = status.textContent !== message;
    if (statusChanged) status.textContent = message;
    if (status.hidden !== !message) status.hidden = !message;

    const values = [];
    const bind = (value) => `data-reading="${values.push(String(value ?? '')) - 1}"`;
    const cpu = cpuBlock(data.metrics.find((m) => m.id === 'cpu'), isB, bind);
    const nas = systemBlock(data, isB, bind);
    const weatherKey = JSON.stringify([theme, weather]);
    const layoutChanged = previousWeather !== weatherKey || previousCPU !== cpu || previousNAS !== nas;
    if (layoutChanged) {
      if (previousWeather !== weatherKey) {
        content.className = 'theme-content ' + theme;
        section.dataset.sky = weather?.icon || '';
        section.dataset.light = weather?.lightPhase || '';
        section.innerHTML = weatherBlock(weather, isB) + cpu + (weather ? daysBlock(weather, isB) : '') + nas;
        if (weather) {
          section.querySelector('[data-reminder]').replaceWith(reminder);
          setWeatherReminders(reminder, isB ? desktopReminders(weather) : weather);
          reminder.hidden = !weather.detail;
        } else stopWeatherReminders(reminder);
      } else {
        if (previousCPU !== cpu) {
          const currentCPU = section.querySelector('.cpu');
          if (currentCPU) currentCPU.outerHTML = cpu;
          else if (cpu) section.insertAdjacentHTML('afterbegin', cpu);
        }
        if (previousNAS !== nas) section.querySelector('.nas').outerHTML = nas;
      }
      updates = readingUpdates(section);
      previousWeather = weatherKey;
      previousCPU = cpu;
      previousNAS = nas;
      // The dashboard CSP disallows inline style attributes. Apply only calculated chart values.
      for (const node of section.querySelectorAll('[data-vars]')) {
        for (const pair of node.dataset.vars.split(';')) {
          const [name, value] = pair.split(':');
          node.style.setProperty(name, value);
        }
        node.removeAttribute('data-vars');
      }
    }
    for (const update of updates) update(values);
    if (panel.dataset.ready !== 'true') panel.dataset.ready = 'true';
    const readingsOnly = !layoutChanged && !widthChanged && !statusChanged;
    panel.dispatchEvent(new CustomEvent('wallboard:rendered', {detail: {readingsOnly}}));
    return true;
  }
  function failed() {
    if (content.hidden) return false;
    status.textContent = '连接中断，以下为上次数据';
    status.hidden = false;
    stopWeatherReminders(reminder);
    reminder.querySelector('.weather-reminder-carousel')?.remove();
    section.querySelectorAll('.name').forEach((n) => (n.dataset.tone = 'bad'));
    previousWeather = '';
    return true;
  }
  function setPaused(paused) {
    if (paused) {
      stopWeatherReminders(reminder);
      previousWeather = '';
    }
  }
  return { render, failed, setPaused };
}
