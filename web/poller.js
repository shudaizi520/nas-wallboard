function browserEnvironment() {
  return {
    setTimeout: (callback, delay) => window.setTimeout(callback, delay),
    clearTimeout: (id) => window.clearTimeout(id),
    isVisible: () => document.visibilityState !== 'hidden',
    onVisibilityChange(handler) {
      const listener = () => handler(document.visibilityState !== 'hidden');
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
  };
}

export function createPoller({
  fetchStatus,
  onData,
  onError,
  visibleEvery = 5_000,
  hiddenEvery = 60_000,
  environment = browserEnvironment(),
}) {
  let started = false;
  let stopped = false;
  let inFlight = false;
  let paused = false;
  let failures = 0;
  let refreshAfterFlight = false;
  let timer = null;
  let unsubscribe = () => {};
  let wasVisible = environment.isVisible();

  const clearTimer = () => {
    if (timer !== null) {
      environment.clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    if (stopped || paused) return;
    clearTimer();
    const backoff = Math.min(hiddenEvery, visibleEvery * (2 ** Math.max(0, failures - 1)));
    const delay = environment.isVisible() ? backoff : hiddenEvery;
    timer = environment.setTimeout(run, delay);
  };

  const run = async () => {
    if (stopped || paused || inFlight) return;
    clearTimer();
    inFlight = true;
    try {
      const data = await fetchStatus();
      failures = 0;
      if (!stopped && !paused) onData(data);
    } catch (error) {
      failures = Math.min(failures + 1, 8);
      if (!stopped && !paused) onError(error);
    } finally {
      inFlight = false;
      if (stopped) return;
      if (refreshAfterFlight) {
        refreshAfterFlight = false;
        void run();
      } else {
        schedule();
      }
    }
  };

  const visibilityChanged = (visible) => {
    const restored = visible && !wasVisible;
    wasVisible = visible;
    if (!restored || stopped) return;
    clearTimer();
    if (inFlight) {
      refreshAfterFlight = true;
    } else {
      void run();
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      stopped = false;
      wasVisible = environment.isVisible();
      unsubscribe = environment.onVisibilityChange(visibilityChanged);
      void run();
    },
    stop() {
      if (!started || stopped) return;
      stopped = true;
      clearTimer();
      unsubscribe();
    },
    setPaused(value) {
      if (paused === value || stopped) return;
      paused = value;
      clearTimer();
      refreshAfterFlight = false;
      if (!paused) {
        failures = 0;
        if (inFlight) refreshAfterFlight = true;
        else if (started) void run();
      }
    },
    refresh() {
      if (stopped || inFlight) return;
      void run();
    },
  };
}
