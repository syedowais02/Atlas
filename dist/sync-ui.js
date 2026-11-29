// The server schedules collections independently of open tabs. Refresh the displayed snapshot quietly.
export function observeUpdates(accept, current, button, tick) {
  let busy = false;
  async function refresh() {
    if (document.hidden || busy) return;
    busy = true;
    try {
      const response = await fetch('./data.json',{cache:'no-store',signal:AbortSignal.timeout(8000)});
      if (!response.ok) return;
      const next = await response.json();
      if (Array.isArray(next.opportunities) && (!current() || next.generatedAt !== current().generatedAt)) accept(next);
    } catch { /* Keep the last readable snapshot while offline. */ }
    finally { busy = false; tick(); }
  }
  async function checkStatus() {
    try {
      const response = await fetch('./api/status',{cache:'no-store',signal:AbortSignal.timeout(4000)});
      if (!response.ok) throw Error('Unavailable');
      const {runtime} = await response.json();
      button.hidden = !runtime.enabled || runtime.manualRefresh===false;
      button.disabled = runtime.running;
      button.textContent = runtime.running ? 'Refreshing…' : 'Refresh events';
      if (runtime.running) setTimeout(checkStatus,5000);
      else if (!button.hidden) await refresh();
    } catch { button.hidden = true; }
  }
  button.onclick = async () => {
    button.disabled = true;
    try {
      const response = await fetch('./api/sync',{method:'POST',signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw Error('Refresh failed');
      await checkStatus();
    } catch { button.disabled = false; button.textContent = 'Retry refresh'; }
  };
  checkStatus();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', refresh);
}
