import { subscribe } from './realtime';

export const CHAT_LOADING_DELAY_MS = 200;
export const CHAT_CACHE_LIMIT = 20;
export const CHAT_CACHE_MESSAGES = 500;
export const CHAT_CACHE_TTL_MS = 5 * 60 * 1000;
export type ChatKind = 'dm' | 'group';
export type ChatSnapshot<T> = { messages: T[]; cursor: number; fetchedAt: number };

/** Owned by one login generation. No message content is written to browser storage. */
export class ChatCache {
  private entries = new Map<string, ChatSnapshot<{ id: number }>>();
  private revisions = new Map<string, number>();
  private listeners = new Set<() => void>();
  private version = 0;
  alive = true;
  constructor(readonly userId: number | null) {}
  key(kind: ChatKind, id: number) {
    return `${this.userId}:${kind}:${id}`;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getVersion = () => this.version;
  revision(key: string) {
    return this.revisions.get(key) ?? 0;
  }
  get<T extends { id: number }>(key: string): ChatSnapshot<T> | undefined {
    const value = this.entries.get(key);
    if (!this.alive || !value || Date.now() - value.fetchedAt >= CHAT_CACHE_TTL_MS) return;
    return value as ChatSnapshot<T>;
  }
  discard(key: string) {
    this.entries.delete(key);
  }
  touch(key: string) {
    const value = this.entries.get(key);
    if (value) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
  }
  put<T extends { id: number }>(key: string, value: ChatSnapshot<T>, revision: number) {
    if (!this.alive || this.revision(key) !== revision) return;
    this.entries.delete(key);
    this.entries.set(key, { ...value, messages: value.messages.slice(-CHAT_CACHE_MESSAGES) });
    while (this.entries.size > CHAT_CACHE_LIMIT)
      this.entries.delete(this.entries.keys().next().value!);
  }
  invalidate(kind: ChatKind, id: number) {
    const key = this.key(kind, id);
    this.entries.delete(key);
    this.revisions.set(key, this.revision(key) + 1);
    this.version++;
    this.listeners.forEach((listener) => listener());
  }
  retainGroups(ids: number[]) {
    for (const key of this.entries.keys()) {
      const [, kind, id] = key.split(':');
      if (kind === 'group' && !ids.includes(Number(id))) this.invalidate('group', Number(id));
    }
  }
  connect() {
    return subscribe((events) => {
      for (const event of events) {
        if (event.type === 'dm.info_changed' && event.peer_id) this.invalidate('dm', event.peer_id);
        if (event.type === 'group.info_changed' && event.chat_id)
          this.invalidate('group', event.chat_id);
      }
    });
  }
  dispose() {
    this.alive = false;
    this.entries.clear();
    this.revisions.clear();
    this.version++;
    this.listeners.forEach((listener) => listener());
  }
}
