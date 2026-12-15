import { createPoller, visibleRefreshInterval } from './poller.js';
import { renderDashboard, renderFetchError } from './view.js?v=30';
import { createThemeRenderer } from './themes.js?v=4';

const root = document;
const themes = createThemeRenderer(root.querySelector('.glass-panel'));
const params = new URLSearchParams(location.search);
const previewTheme = params.has('preview') ? params.get('theme') : null;

function showDashboard(view) {
  // Only older dashboard APIs omit the theme field. All current responses include it.
  const theme = previewTheme || view.theme;
  if (theme === undefined) return renderDashboard(root, view);
  themes.render(view, theme === 'tiles' ? 'tiles' : 'free');
}

async function showSetupState() {
  try {
    const response = await fetch('/api/setup/status', {cache: 'no-store', headers: {Accept: 'application/json'}});
    if (!response.ok) return;
    const status = await response.json();
    if (!status.setup_required || status.migration) return;
    const panel = root.querySelector('.glass-panel');
    panel.classList.add('setup-pending');
    root.querySelector('[data-bind="setup-required"]').hidden = false;
  } catch {
    // Older installations do not expose setup state; keep the dashboard unchanged.
  }
}

async function fetchDashboard() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4_000);
  try {
    const response = await fetch('/api/dashboard', {
      cache: 'no-store',
      headers: {Accept: 'application/json'},
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`dashboard ${response.status}`);
    const view = await response.json();
    const panel = root.querySelector('.glass-panel');
    if (panel) panel.dataset.serverVersion = response.headers.get('X-Wallboard-Version') || '';
    return view;
  } finally {
    window.clearTimeout(timeout);
  }
}

const poller = createPoller({
  fetchStatus: fetchDashboard,
  onData: showDashboard,
  onError: () => { if (!themes.failed()) renderFetchError(root); },
  visibleEvery: visibleRefreshInterval(window.location.search),
  hiddenEvery: 60_000,
});

poller.start();
showSetupState();
window.addEventListener('pagehide', () => poller.stop(), {once: true});
