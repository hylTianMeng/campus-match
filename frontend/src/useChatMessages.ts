import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, ApiError, MESSAGE_POLL_MS, refreshInbox } from './api';
import { useSession } from './context';
import { CHAT_LOADING_DELAY_MS, type ChatKind, type ChatCache } from './chatCache';
import { mergeMessages, pollWhileOffline, subscribe } from './realtime';

type State<T> = {
  owner: ChatCache;
  key: string;
  revision: number;
  messages: T[];
  confirmed: boolean;
  pending: boolean;
  error: string;
  attempt: number;
  quiet: boolean;
};

export function useChatMessages<T extends { id: number }>(
  kind: ChatKind,
  id: number,
  onRefresh?: () => void,
  denied = false,
) {
  const { chatCache: cache, setUser } = useSession();
  useSyncExternalStore(cache.subscribe, cache.getVersion);
  const key = cache.key(kind, id);
  const revision = cache.revision(key);
  // 本地删除/撤回记录：进行中的刷新完成合并后仍要保留这些改动。
  const edits = useMemo(
    () => ({ removed: new Set<number>(), patched: new Map<number, Partial<T>>() }),
    [key],
  );
  const applyEdits = (rows: T[]) =>
    rows
      .filter((row) => !edits.removed.has(row.id))
      .map((row) => {
        const patch = edits.patched.get(row.id);
        return patch ? { ...row, ...patch } : row;
      });
  const [state, setState] = useState<State<T>>();
  const snapshot = cache.get<T>(key);
  const visible =
    state?.owner === cache && state.key === key && state.revision === revision ? state : undefined;
  const messages = denied ? [] : (visible?.messages ?? snapshot?.messages ?? []);
  const confirmed = !denied && (visible?.confirmed ?? !!snapshot);
  const pending = !denied && !!id && (visible?.pending ?? true);
  const [loadingAttempt, setLoadingAttempt] = useState<string>();
  const attemptKey = `${key}:${revision}:${visible?.attempt ?? 0}`;
  // Invalidations are background reconciliation, not a new initial loading screen.
  const initial =
    pending &&
    !confirmed &&
    !visible?.quiet &&
    !(state?.owner === cache && state.key === key && state.confirmed);
  useEffect(() => {
    if (!initial) return;
    const timer = window.setTimeout(() => setLoadingAttempt(attemptKey), CHAT_LOADING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [attemptKey, initial]);
  const currentKey = useRef(key);
  const access = useRef(!denied);
  useLayoutEffect(() => {
    currentKey.current = key;
    access.current = !denied;
  }, [key, denied]);
  const notify = useRef(onRefresh);
  notify.current = onRefresh;
  const loadMessages = useRef<(reset?: boolean) => Promise<void>>(async () => {});
  const requestGeneration = useRef(0);
  useEffect(() => {
    if (denied) {
      cache.discard(key);
      return;
    }
    if (!id || !cache.alive) return;
    const quiet =
      (state?.owner === cache && state.key === key && (state.confirmed || state.quiet)) || false;
    let active = true;
    const controller = new AbortController();
    const valid = () =>
      active &&
      access.current &&
      cache.alive &&
      currentKey.current === key &&
      cache.revision(key) === revision;
    const cached = cache.get<T>(key);
    cache.touch(key);
    let current = cached?.messages ?? [];
    let hasData = !!cached;
    let cursor = 0;
    let attempt = requestGeneration.current;
    let inFlight: Promise<void> | undefined;
    let dirty = false;
    let needsReset = false;
    const path = kind === 'dm' ? '/messages/' + id : '/chats/' + id + '/messages';
    const publish = (pending: boolean, error = '') => {
      if (valid())
        setState({
          owner: cache,
          key,
          revision,
          messages: current,
          confirmed: hasData,
          pending,
          error,
          attempt,
          quiet,
        });
    };
    async function load(reset = false): Promise<void> {
      if (!valid()) return;
      if (inFlight) {
        dirty = true;
        needsReset ||= reset;
        return inFlight;
      }
      attempt = ++requestGeneration.current;
      publish(true);
      inFlight = (async () => {
        do {
          dirty = false;
          const full = reset || needsReset;
          reset = false;
          needsReset = false;
          try {
            let next = full ? 0 : cursor;
            const received: T[] = [];
            let rows: T[];
            do {
              rows = await api<T[]>(path + '?after=' + next, { signal: controller.signal });
              if (!valid()) return;
              received.push(...rows);
              if (rows.length) next = rows[rows.length - 1].id;
            } while (rows.length === 200);
            cursor = next;
            // 合并后套用本地删除/撤回改动，避免进行中的刷新把它们覆盖回去。
            current = applyEdits(mergeMessages(full ? [] : current, received));
            hasData = true;
            cache.put(key, { messages: current, cursor, fetchedAt: Date.now() }, revision);
            publish(false);
            const readPath =
              kind === 'dm'
                ? '/messages/' + id + '/read'
                : '/chats/' + id + '/read?through_id=' + cursor;
            await api(readPath, {
              method: 'POST',
              body: JSON.stringify({ through_id: cursor }),
              signal: controller.signal,
            });
            if (!valid()) return;
            if (full || received.length) {
              notify.current?.();
              refreshInbox();
            }
          } catch (error) {
            if (!valid()) return;
            needsReset ||= full;
            if (error instanceof ApiError && error.status === 401) {
              setUser(null);
              return;
            }
            if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
              // Drop the snapshot immediately; the terminal error must not cause a retry loop.
              current = [];
              hasData = false;
              cache.discard(key);
            }
            publish(false, (error as Error).message);
          }
        } while (valid() && dirty);
      })();
      await inFlight;
      inFlight = undefined;
    }
    loadMessages.current = load;
    void load(true);
    const unsubscribe = subscribe((events) => {
      const reset = events.some((event) => event.type === 'sync');
      if (
        reset ||
        events.some(
          (event) =>
            event.type === `${kind === 'dm' ? 'dm' : 'group'}.changed` &&
            (kind === 'dm' ? event.peer_id : event.chat_id) === id,
        )
      )
        void load(reset);
    });
    const stop = pollWhileOffline(() => {
      if (!inFlight) void load();
    }, MESSAGE_POLL_MS);
    return () => {
      active = false;
      controller.abort();
      stop();
      unsubscribe();
      loadMessages.current = async () => {};
    };
  }, [cache, key, revision, kind, id, denied]);
  return {
    messages,
    confirmed,
    loading: pending && !confirmed,
    showLoading: initial && loadingAttempt === attemptKey,
    error: visible?.error ?? '',
    loadMessages,
    removeLocal(messageId: number) {
      edits.removed.add(messageId);
      edits.patched.delete(messageId);
      cache.removeMessage(key, messageId);
      setState((previous) =>
        previous && previous.owner === cache && previous.key === key
          ? { ...previous, messages: previous.messages.filter((row) => row.id !== messageId) }
          : previous,
      );
    },
    patchLocal(messageId: number, patch: Partial<T>) {
      if (!edits.removed.has(messageId)) edits.patched.set(messageId, patch);
      cache.patchMessage<T>(key, messageId, patch);
      setState((previous) =>
        previous && previous.owner === cache && previous.key === key
          ? {
              ...previous,
              messages: previous.messages.map((row) =>
                row.id === messageId ? { ...row, ...patch } : row,
              ),
            }
          : previous,
      );
    },
  };
}
