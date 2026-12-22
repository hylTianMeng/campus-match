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
  if (path === '/admin/pending' || path === '/admin/organizers' || path.startsWith('/admin/reports?')) return change.type === 'admin.changed';
  if (path === '/me/posts' || path === '/me/applications' || /^\/posts\/\d+\/applications$/.test(path)) return change.type === 'application.changed';
  if (path.startsWith('/notices?')) return change.type === 'notice.changed';
  if (path === '/conversations')
    return change.type.startsWith('dm.') || change.type === 'inbox.changed';
  if (path === '/chats') return change.type.startsWith('group.') || change.type === 'inbox.changed';
  return (
    (change.type === 'dm.info_changed' && path === '/conversations/' + change.peer_id) ||
    (change.type === 'group.info_changed' && path === '/chats/' + change.chat_id + '/info')
  );
}

export function useData<T>(
  path: string | null,
  poll = 0,
  preserveDataOnRefresh = false,
  keepPreviousData = false,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);
  const generation = useRef(0);
  const previousPath = useRef<string | null | undefined>(undefined);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    const current = ++generation.current;
    const pathChanged = previousPath.current !== path;
    // keepPreviousData：切换查询条件（如翻页）时先保留旧数据，直到新数据返回。
    const resetData = !path || (pathChanged ? !keepPreviousData : !preserveDataOnRefresh);
    previousPath.current = path;
    if (resetData) setData(undefined);
    setError(undefined);
    setLoading(Boolean(path) && (resetData || data === undefined));
    setPending(Boolean(path));
    if (!path) return;
    // 取消已过期的请求，避免离开页面或切换筛选后旧响应继续占用连接。
    const controller = new AbortController();
    let dirty = false;
    let inFlight = false;
    async function load() {
      if (inFlight) {
        dirty = true;
        return;
      }
      inFlight = true;
      try {
        const value = await api<T>(path!, { signal: controller.signal });
        if (current === generation.current) {
          setData(value);
          setError(undefined);
        }
      } catch (e) {
        if (current === generation.current && !controller.signal.aborted) setError(e as Error);
      } finally {
        inFlight = false;
        if (dirty && current === generation.current) {
          dirty = false;
          void load();
        }
        if (current === generation.current) {
          setLoading(false);
          setPending(false);
        }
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
      controller.abort();
      stopTimer?.();
      unsubscribe?.();
    };
  }, [path, poll, version, preserveDataOnRefresh, keepPreviousData]);
  const matchesPath = previousPath.current === path;
  // 保留旧数据时，切换查询条件后仍返回上一次的结果，避免列表先清空再出现。
  const keep = keepPreviousData && Boolean(path) && data !== undefined;
  return {
    data: matchesPath || keep ? data : undefined,
    error: matchesPath || keep ? error : undefined,
    loading: matchesPath ? loading : keep ? false : Boolean(path),
    // 是否仍有请求在途：保留旧数据时 loading 为 false，据此避免空态误现。
    pending: Boolean(path) && pending,
    refresh,
  };
}

export const MESSAGE_POLL_MS = 10000;
export const refreshInbox = () => window.dispatchEvent(new Event('inbox-changed'));

const staleData = new Map<string, unknown>();
const STALE_CACHE_LIMIT = 40;

function rememberStale(key: string, value: unknown) {
  staleData.delete(key);
  staleData.set(key, value);
  while (staleData.size > STALE_CACHE_LIMIT) staleData.delete(staleData.keys().next().value!);
}

/** 退出登录 / 切换账号时清空上一身份的界面缓存，避免残留到下一个用户。 */
export function clearStaleData() {
  staleData.clear();
}

/**
 * 与 useData 相同，但先用上次成功加载的数据渲染，
 * 用于离开再回到列表页时避免「空状态 → 列表」的闪烁。缓存按用户区分。
 */
export function useStaleData<T>(path: string | null, cacheKey: string, poll = 0) {
  const result = useData<T>(path, poll, true);
  useEffect(() => {
    if (result.data !== undefined) rememberStale(cacheKey, result.data);
  }, [cacheKey, result.data]);
  const cached = staleData.get(cacheKey) as T | undefined;
  return { ...result, data: result.data ?? cached };
}
