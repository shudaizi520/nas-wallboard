import {
  normalizeDashboard,
  weatherTemperatureRanges,
  setWeatherReminders,
  stopWeatherReminders,
  METRIC_LABELS,
} from './view.js?v=32';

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
    if (item.icon === 'weather-storm') return 'lightMiniStorm';
    if (item.icon === 'weather-cloudy' && item.lightPhase) return night ? 'lightMiniNight' : 'lightMiniDay';
    return '';
  }
  switch (item.icon) {
    case 'weather-sunny':
      return {dawn: 'lightDawn', dusk: 'lightDusk', night: 'lightNight'}[item.lightPhase] || 'lightDay';
    case 'weather-moon': return 'lightNight';
    case 'weather-cloudy': return !item.lightPhase ? '' : night ? 'lightCloudyNight' : 'lightCloudy';
    case 'weather-overcast': return night ? 'lightOvercastNight' : 'lightOvercast';
    case 'weather-rain': return night ? 'lightRainNight' : 'lightRain';
    case 'weather-storm': return 'lightStorm';
    default: return '';
  }
}

function weatherSymbol(item, big = false) {
  const scene = artwork(item, big);
  if (scene) {
    return `<svg class="${big ? 'cloud light' : 'wx'}" aria-hidden="true" viewBox="${big ? '0 0 120 84' : '0 0 24 24'}"><use href="#${scene}"/></svg>`;
  }
  const special = {
    'weather-cloudy': 'smallCloud',
    'weather-rain': 'smallRain',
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
const precipitationLabels = {
  'weather-rain': '雨', 'weather-heavy-rain': '雨', 'weather-storm': '雨',
  'weather-freezing-rain': '雨', 'weather-snow': '雪', 'weather-heavy-snow': '雪',
  'weather-hail': '冰雹', 'weather-sleet': '雨雪',
};
function chance({rain, icon, nightRain}) {
  const probability = nightRain || rain;
  if (!probability) return '';
  let label = precipitationLabels[icon] || '';
  if (nightRain) label = label.length > 1 ? '夜间' : '夜' + (label || '雨');
  const drop = '<svg class="probability-drop" aria-hidden="true" viewBox="0 0 10 14"><path fill="currentColor" d="M5 0C4 2 0 6 0 9a5 5 0 0 0 10 0C10 6 6 2 5 0Z"/></svg>';
  return `<span class="rain" aria-label="${label || '降水概率'}${esc(probability)}">${label || drop}${esc(probability)}</span>`;
}

function hoursBlock(input, isB) {
  if (!input?.length) return '';
  const hours = [...input].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const stamps = hours.map((h) => Date.parse(h.at)),
    temps = hours.map((h) => parseFloat(h.temperature));
  const first = stamps[0],
    span = stamps.at(-1) - first,
    low = Math.min(...temps);
  const count = hours.length;
  // Keep neighbouring labels readable when the six chosen timestamps are uneven.
  let xs = stamps.map((t) => (span ? 21 + (284 * (t - first)) / span : 163));
  if (xs.some((x, i) => i && x - xs[i - 1] < 42)) xs = hours.map((_, i) => 21 + (284 * i) / (count - 1));
  const pts = temps.map((v, i) => [xs[i], 94 - (24 * (v - low)) / Math.max(2, Math.max(...temps) - low)]);
  let plot = '';
  if (isB) {
    let line = 'M' + pts[0].join(' ');
    for (let i = 1; i < count; i++) {
      const [x, y] = pts[i - 1],
        [x2, y2] = pts[i],
        m = (x + x2) / 2;
      line += ' C' + m + ' ' + y + ' ' + m + ' ' + y2 + ' ' + x2 + ' ' + y2;
    }
    plot = `<svg class="trend" viewBox="0 0 326 104" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="skyTint" x2="0" y2="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 67) scale(1 37)"><stop stop-opacity=".25"/><stop offset="1" stop-opacity="0"/></linearGradient></defs><path fill="url(#skyTint)" d="${line}L${xs.at(-1)} 104H${xs[0]}Z"/><path fill="none" stroke="var(--sky)" stroke-width="1.9" d="${line}"/>${pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="#101729" stroke="var(--sky)" stroke-width="1.65"/>`).join('')}</svg>`;
  }
  return (
    `<div class="${isB ? 'forecast' : 'hrs'}">${plot}` +
    hours
      .map(
        (h, i) =>
          `<div class="slot" aria-label="${esc(h.label)}，${esc(h.condition)}，${esc(h.temperature)}${h.rain ? '，降水概率' + esc(h.rain) : ''}" data-vars="--x:${xs[i] / 3.26}%;--y:${pts[i][1] - 24}px"><small>${esc(h.label.replace(/^次日/, ''))}</small>${weatherSymbol(h)}<span class="temp">${esc(h.temperature)}</span>${chance(h)}</div>`,
      )
      .join('') +
    '</div>'
  );
}
function daysBlock(w, isB) {
  if (!w.forecastDays?.length) return '';
  const ranges = weatherTemperatureRanges(w.forecastDays, w.value);
  const wide = isB && w.forecastDays.some(d => d.low.length + d.high.length > 8 || d.high.endsWith('°F'));
  return (
    `<div class="week tile${wide ? ' wide-ranges' : ''}">` +
    w.forecastDays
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
        <circle cx="44" cy="44" r="40" pathLength="125" stroke="#c7defb42" stroke-width="4" stroke-dasharray="100 125"/>
        <circle cx="44" cy="44" r="40" pathLength="125" stroke="url(#load-spectrum)" stroke-width="4" ${bind(arc + ' 125')}/>
        <circle cx="44" cy="44" r="34" pathLength="125" stroke="#cde7ff99" stroke-width="3" stroke-dasharray=".45 2.05" clip-path="url(#dial-scale)"/>
      </g>
    </svg>
    <strong ${bind(load)}></strong><small>CPU</small>
  </div>`;
}

function hardwareBlock(cpu, temperature, disk, bind) {
  function reading(icon, label, value, tone) {
    return `<div class="thermal"><small>${glyph(icon)}${label}</small><strong data-tone="${tone}" ${bind(value)}></strong></div>`;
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
          setWeatherReminders(reminder, weather);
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
