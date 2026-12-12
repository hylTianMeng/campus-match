import { subscribe, pollWhileOffline } from './realtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from './types';
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: unknown,
  ) {
    super(message);
  }
}
function toApiError(response: Response, data: unknown): ApiError {
  const detail = (data as { detail?: unknown } | null)?.detail;
  return new ApiError(
    typeof detail === 'string'
      ? detail
      : Array.isArray(detail)
        ? detail
            .map((e: { loc: string[]; msg: string }) => `${e.loc.slice(1).join('.')}: ${e.msg}`)
            .join('；')
        : typeof (detail as { message?: unknown } | undefined)?.message === 'string'
          ? (detail as { message: string }).message
          : '服务暂不可用，请重试',
    response.status,
    detail,
  );
}
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    credentials: 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw toApiError(response, data);
  return data as T;
}
export const write = <T>(path: string, method = 'POST', data: unknown = {}) =>
  api<T>(path, { method, body: JSON.stringify(data) });
export async function uploadAvatar(file: File): Promise<User> {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/auth/avatar', {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw toApiError(response, data);
  return data as User;
}
export async function removeAvatar(): Promise<User> {
  const response = await fetch('/api/auth/avatar', {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw toApiError(response, data);
  return data as User;
}
function needsRefresh(path: string, change: { type: string; peer_id?: number; chat_id?: number }) {
  if (change.type === 'sync' || path === '/unread') return true;
  if (path.startsWith('/notices?')) return change.type === 'notice.changed';
  if (path === '/conversations')
    return change.type.startsWith('dm.') || change.type === 'inbox.changed';
  if (path === '/chats') return change.type.startsWith('group.') || change.type === 'inbox.changed';
  return (
    (change.type === 'dm.info_changed' && path === '/conversations/' + change.peer_id) ||
    (change.type === 'group.info_changed' && path === '/chats/' + change.chat_id + '/info')
  );
}

export function useData<T>(path: string | null, poll = 0, preserveDataOnRefresh = false) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const generation = useRef(0);
  const previousPath = useRef<string | null | undefined>(undefined);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    const current = ++generation.current;
    const resetData = !preserveDataOnRefresh || previousPath.current !== path;
    previousPath.current = path;
    if (resetData) setData(undefined);
    setError(undefined);
    setLoading(Boolean(path) && resetData);
    if (!path) return;
    let dirty = false;
    let inFlight = false;
    async function load() {
      if (inFlight) {
        dirty = true;
        return;
      }
      inFlight = true;
      try {
        const value = await api<T>(path!);
        if (current === generation.current) {
          setData(value);
          setError(undefined);
        }
      } catch (e) {
        if (current === generation.current) setError(e as Error);
      } finally {
        inFlight = false;
        if (dirty && current === generation.current) {
          dirty = false;
          void load();
        }
        if (current === generation.current) setLoading(false);
      }
    }
    void load();
    // Profile edits and moderation can affect an open peer or group without a message.
    const checkPermissions = path.startsWith('/conversations/') || path.endsWith('/info');
    const stopTimer = poll
      ? pollWhileOffline(load, poll, checkPermissions ? poll : 60000)
      : undefined;
    const unsubscribe = poll
      ? subscribe((events) => {
          if (events.some((event) => needsRefresh(path, event))) void load();
        })
      : undefined;
    return () => {
      generation.current++;
      stopTimer?.();
      unsubscribe?.();
    };
  }, [path, poll, version, preserveDataOnRefresh]);
  const matchesPath = previousPath.current === path;
  return {
    data: matchesPath ? data : undefined,
    error: matchesPath ? error : undefined,
    loading: matchesPath ? loading : Boolean(path),
    refresh,
  };
}

export const MESSAGE_POLL_MS = 10000;
export const refreshInbox = () => window.dispatchEvent(new Event('inbox-changed'));

const staleData = new Map<string, unknown>();

/**
 * 与 useData 相同，但先用上次成功加载的数据渲染，
 * 用于离开再回到列表页时避免「空状态 → 列表」的闪烁。缓存按用户区分。
 */
export function useStaleData<T>(path: string | null, cacheKey: string, poll = 0) {
  const result = useData<T>(path, poll, true);
  useEffect(() => {
    if (result.data !== undefined) staleData.set(cacheKey, result.data);
  }, [cacheKey, result.data]);
  const cached = staleData.get(cacheKey) as T | undefined;
  return { ...result, data: result.data ?? cached };
}
