import { createPoller } from './poller.js';
import { renderDashboard, renderFetchError } from './view.js?v=34';
import { createThemeRenderer } from './themes.js?v=13';
import {clientVersionFromSearch, clientVersionStatus, normalizeReleaseVersion} from './versions.js';

const root = document;
let bundle = '', reportedClient = '';
function noticeUpdate(headers, version) {
  const current = headers.get('X-Wallboard-UI') || version;
  if (current && bundle && current !== bundle) {
    // The API and document must agree. Bound reloads even during a rolling deployment.
    const key = 'wallboard:last-ui-reload';
    try {
      if (Date.now() - Number(sessionStorage.getItem(key) || 0) > 60000) {
        sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
        return;
      }
      return; // Recheck a second deployment after the cooldown.
    } catch { /* Storage disabled: keep the live page usable. */ }
  }
  if (current) bundle = current;
  const client = normalizeReleaseVersion(headers.get('X-Wallboard-Client'));
  if (client && client !== reportedClient && window.chrome?.webview?.postMessage) {
    const installed = clientVersionFromSearch(location.search);
    const available = clientVersionStatus(client, installed).tone === 'warn';
    window.chrome.webview.postMessage({type:'client-update',version:client,available});
    reportedClient = client;
  }
}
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
    const version = response.headers.get('X-Wallboard-Version') || '';
    noticeUpdate(response.headers, version);
    if (panel && panel.dataset.serverVersion !== version) panel.dataset.serverVersion = version;
    return view;
  } finally {
    window.clearTimeout(timeout);
  }
}

const poller = createPoller({
  fetchStatus: fetchDashboard,
  onData: showDashboard,
  onError: () => { if (!themes.failed()) renderFetchError(root); },
});

window.addEventListener('online', () => poller.refresh());
if (params.get('desktop') === '1') {
  window.chrome?.webview?.addEventListener?.('message', ({data}) => {
    if (data?.type !== 'power' || typeof data.paused !== 'boolean') return;
    poller.setPaused(data.paused);
    themes.setPaused(data.paused);
  });
}
poller.start();
showSetupState();
window.addEventListener('pagehide', () => poller.stop(), {once: true});
