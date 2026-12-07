export function mergeMessages<T extends { id: number }>(previous: T[], received: T[]): T[] {
  const byId = new Map(previous.map(row => [row.id, row]));
  for (const row of received) byId.set(row.id, row);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

type Change = { type: string; peer_id?: number; chat_id?: number };
const listeners = new Set<(changes: Change[]) => void>();
let connected = false;
export const isInboxConnected = () => connected;
export function subscribe(listener: (changes: Change[]) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function pollWhileOffline(callback: () => void, fallback: number, online = 60000) {
  let last = Date.now();
  const timer = window.setInterval(() => {
    if (Date.now() - last >= (connected ? online : fallback)) {
      last = Date.now();
      callback();
    }
  }, fallback);
  return () => clearInterval(timer);
}

export function connectInbox(checkSession: () => Promise<boolean>) {
  let active = true;
  let failures = 0;
  let retry: number;
  let flush: number | undefined;
  let socket: WebSocket | undefined;
  const pending = new Map<string, Change>();
  function enqueue(change: Change) {
    pending.set([change.type, change.peer_id, change.chat_id].join('/'), change);
    if (flush !== undefined) return;
    flush = window.setTimeout(() => {
      flush = undefined;
      const changes = [...pending.values()];
      pending.clear();
      for (const listener of listeners) listener(changes);
    }, 35);
  }
  function open() {
    const url = new URL('/api/ws', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const started = Date.now();
    try {
      socket = new WebSocket(url);
    } catch {
      // A browser policy can reject construction synchronously. HTTP remains usable.
      return;
    }
    socket.onopen = () => {
      if (!active) return;
      connected = true;
      enqueue({ type: 'sync' });
    };
    socket.onmessage = event => {
      if (!active) return;
      enqueue(JSON.parse(event.data) as Change);
    };
    socket.onclose = async () => {
      if (!active) return;
      connected = false;
      if (!(await checkSession()) || !active) return;
      if (Date.now() - started > 30000) failures = 0;
      retry = window.setTimeout(open, Math.min(30000, 1000 * 2 ** failures++) * (0.8 + Math.random() * 0.4));
    };
  }
  open();
  return () => {
    active = false;
    connected = false;
    clearTimeout(retry);
    clearTimeout(flush);
    socket?.close();
  };
}
