// Credentials live only in this controller's memory, never in URLs or browser storage.
export function createAttendanceFeed({ url, onEvents, onState, onLock, fetcher = fetch, intervalMs = 20000, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
  let credential = '', cursor = null, timer = null, generation = 0, request = null;
  const seen = new Set();
  function reset() {
    generation++;
    credential = '';
    cursor = null;
    seen.clear();
    if (timer !== null) clearIntervalFn(timer);
    timer = null;
    request?.abort();
    request = null;
    onLock?.();
  }
  function disconnect(error = '') {
    reset();
    onState({ status: 'locked', error });
  }
  async function poll(session) {
    if (session !== generation || !credential || request) return false;
    const active = new AbortController();
    request = active;
    try {
      const response = await fetcher(url, { method: 'POST', cache: 'no-store', signal: active.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: credential, ...(cursor ? { since: cursor } : {}) }) });
      if (session !== generation) return false;
      if ([401, 403, 429].includes(response.status)) {
        disconnect(response.status === 429 ? 'Demasiados intentos. Intenta más tarde.' : 'Código de gerente incorrecto o acceso vencido.');
        return false;
      }
      if (!response.ok) throw new Error('Feed unavailable');
      const data = await response.json();
      if (session !== generation) return false;
      if (!data.ok || !Array.isArray(data.events) || typeof data.since !== 'string' || !Number.isFinite(Date.parse(data.since))) throw new Error('Invalid feed response');
      cursor = data.since;
      const fresh = data.events.filter(event => {
        if (typeof event.name !== 'string' || !['clock_in', 'clock_out', 'extra_in', 'extra_out'].includes(event.action) || !Number.isFinite(Date.parse(event.time))) return false;
        const key = JSON.stringify([event.name, event.action, event.time]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      onState({ status: 'connected', error: '' });
      onEvents(fresh);
      return true;
    } catch {
      if (session !== generation) return false;
      if (timer === null) disconnect('No se pudo conectar. Intenta nuevamente.');
      else onState({ status: 'reconnecting', error: 'Conexión interrumpida. Reintentando…' });
      return false;
    } finally {
      if (request === active) request = null;
    }
  }
  async function connect(passcode) {
    reset();
    if (typeof passcode !== 'string' || !passcode) {
      onState({ status: 'locked', error: 'Ingresa el código de gerente.' });
      return false;
    }
    credential = passcode;
    const session = generation;
    onState({ status: 'connecting', error: '' });
    if (!await poll(session) || session !== generation) return false;
    timer = setIntervalFn(() => poll(session), intervalMs);
    return true;
  }
  return { connect, disconnect, dispose: reset };
}
