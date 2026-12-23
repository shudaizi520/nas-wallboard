import {desktopGlass} from './glass.js?v=6';
import {normalizeReleaseVersion} from './versions.js';

const MIN_WIDTH = 200;
const MAX_WIDTH = 800;
const MIN_HEIGHT = 80;
const LEGACY_MAX_HEIGHT = 1000;
const MAX_HEIGHT = 8192;

function clampRounded(value, minimum, maximum) {
  const rounded = Math.round(Number(value) || minimum);
  return Math.max(minimum, Math.min(maximum, rounded));
}

export function startDesktopMode({window, document, ResizeObserver}) {
  const params = new URLSearchParams(window.location.search);
  if (params.get('desktop') !== '1') return () => {};

  document.documentElement.classList.add('desktop-mode');
  const panel = document.querySelector('.glass-panel');
  if (!panel) return () => {};
  const glass = desktopGlass(panel);
  const overflowNotice = document.querySelector('.desktop-overflow-notice');
  // Older Windows clients reject taller resize messages.
  const requestedLimit = Number(params.get('desktop_max_height'));
  const maxHeight = Number.isInteger(requestedLimit) && requestedLimit >= LEGACY_MAX_HEIGHT
    ? Math.min(requestedLimit, MAX_HEIGHT) : LEGACY_MAX_HEIGHT;

  const post = (message) => window.chrome?.webview?.postMessage(message);
  let reportedSize;
  let reportedVersion = null;
  let failureReported = false;
  const renderFailed = () => {
    if (failureReported) return;
    failureReported = true;
    post({type:'render-failed'});
  };
  const reportOverflow = (height = panel.getBoundingClientRect().height) => {
    if (overflowNotice) {
      const hidden = panel.dataset?.ready !== 'true' || height <= window.innerHeight;
      if (overflowNotice.hidden !== hidden) overflowNotice.hidden = hidden;
    }
  };
  const viewportResized = () => reportOverflow();
  const reportSize = () => {
    const bounds = panel.getBoundingClientRect();
    reportOverflow(bounds.height);
    const size = {
      type: 'resize',
      width: clampRounded(bounds.width, MIN_WIDTH, MAX_WIDTH),
      height: clampRounded(Math.ceil(bounds.height), MIN_HEIGHT, maxHeight),
      ready: panel.dataset?.ready === 'true',
    };
    if (!reportedSize || size.ready !== reportedSize.ready || size.width !== reportedSize.width || size.height !== reportedSize.height) {
      post(size);
      reportedSize = size;
    }
    reportVersion();
  };
  const reportVersion = () => {
    const version = normalizeReleaseVersion(panel.dataset?.serverVersion);
    if (panel.dataset?.ready === 'true' && version && version !== reportedVersion) {
      reportedVersion = version;
      post({type:'version', version});
    }
  };
  // ResizeObserver handles later layout changes without forcing layout on every poll.
  const rendered = (event) => {
    if (reportedSize?.ready && event?.detail?.readingsOnly) reportVersion();
    else { reportSize(); glass.sync(); }
  };
  const hostMessage = (event) => {
    if (event.data?.type === "wallpaper") { glass.receive(event.data.colors, event.data.detail, event.data.fineDetail); return; }
    if (event.data?.type !== 'movable') return;
    document.documentElement.classList.toggle('desktop-movable', event.data.enabled === true);
  };

  const observer = new ResizeObserver(reportSize);
  observer.observe(panel);
  panel.addEventListener('wallboard:rendered', rendered);
  window.addEventListener?.('resize', viewportResized);
  window.chrome?.webview?.addEventListener?.('message', hostMessage);
  window.addEventListener?.('error', renderFailed);
  window.addEventListener?.('unhandledrejection', renderFailed);
  reportSize();

  return () => {
    observer.disconnect();
    panel.removeEventListener('wallboard:rendered', rendered);
    window.removeEventListener?.('resize', viewportResized);
    window.chrome?.webview?.removeEventListener?.('message', hostMessage);
    window.removeEventListener?.('error', renderFailed);
    window.removeEventListener?.('unhandledrejection', renderFailed);
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof ResizeObserver !== 'undefined') {
  startDesktopMode({window, document, ResizeObserver});
}
