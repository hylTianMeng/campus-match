import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { ChatCache } from './chatCache';
import { connectInbox } from './realtime';
import { api, ApiError, clearStaleData, write, useData, MESSAGE_POLL_MS } from './api';
import type { Person, User } from './types';

/** localStorage 键：登录/退出/切换账号时写入版本号，用于跨标签页同步登录态。 */
const SESSION_VERSION_KEY = 'campus_session_version';

interface AdminPending {
  identity: number;
  claim: number;
  merge: number;
  organizers: number;
  reports: number;
  total: number;
}
interface Session {
  adminPending?: AdminPending;
  chatCache: ChatCache;
  user: User | null;
  loading: boolean;
  sessionError: string;
  setUser: (user: User | null) => void;
  toast: (text: string, duration?: number) => void;
  logout: () => Promise<void>;
  openedPeers: Person[];
  setOpenedPeers: Dispatch<SetStateAction<Person[]>>;
}
const Context = createContext<Session>(null!);
export const useSession = () => useContext(Context);
export function SessionProvider({ children }: { children: ReactNode }) {
  const cacheRef = useRef(new ChatCache(null));
  const [user, updateUser] = useState<User | null>(null);
  const adminPending = useData<AdminPending>(user?.is_admin && !user.banned ? '/admin/pending' : null, MESSAGE_POLL_MS, true);
  const [openedPeers, setOpenedPeers] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [message, setMessage] = useState('');
  const [leaving, setLeaving] = useState(false);
  const fadeTimer = useRef<number | undefined>(undefined);
  const hideTimer = useRef<number | undefined>(undefined);
  // toast(text, duration)：duration 后开始渐隐（0.3s 过渡），随后卸载。
  const toast = (text: string, duration = 4000) => {
    window.clearTimeout(fadeTimer.current);
    window.clearTimeout(hideTimer.current);
    setLeaving(false);
    setMessage(text);
    hideTimer.current = window.setTimeout(() => {
      setLeaving(true);
      fadeTimer.current = window.setTimeout(() => {
        setMessage('');
        setLeaving(false);
      }, 300);
    }, duration);
  };
  // 用 ref 记录最近一次登录身份，用于判断是否真的发生了登录/退出/切换账号，
  // 从而只在身份变化时写版本标记，避免两个标签页互相触发 storage 造成请求循环。
  const userIdRef = useRef<number | null>(null);
  function setUser(value: User | null, newSession = false) {
    if (newSession || cacheRef.current.userId !== (value?.id ?? null)) {
      cacheRef.current.dispose();
      cacheRef.current = new ChatCache(value?.id ?? null);
    }
    updateUser(value);
    setSessionError('');
    const nextId = value?.id ?? null;
    if (userIdRef.current !== nextId) {
      setOpenedPeers([]);
      clearStaleData();
      try {
        // storage 事件只在“其他标签页”触发，当前标签页不会收到，正好实现跨标签页同步。
        localStorage.setItem(SESSION_VERSION_KEY, String(Date.now()));
      } catch {
        // localStorage 不可用（如极端隐私模式）时静默降级，不影响登录态本身。
      }
      userIdRef.current = nextId;
    }
  }
  useEffect(() => {
    api<User>('/auth/me')
      .then(setUser)
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 401)) setSessionError(e.message);
      })
      .finally(() => setLoading(false));
  }, []);
  // 跨标签页登录态同步：同源 Cookie（campus_session）在所有标签页共享，其他标签页
  // 登录/退出后本标签页的 user 状态不会自动变化，因此监听 storage 事件并重新拉取
  // /auth/me，保证各标签页展示一致，不出现“串号/过期昵称”。
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== SESSION_VERSION_KEY) return;
      api<User>('/auth/me')
        .then((value) => setUser(value, true))
        .catch((err) => {
          if (err instanceof ApiError && err.status === 401) setUser(null);
          else setSessionError(err.message);
        });
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(fadeTimer.current);
      window.clearTimeout(hideTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!user?.id || !user.profile_complete) return;
    let active = true;
    const disconnect = connectInbox(async () => {
      try {
        const current = await api<User>('/auth/me');
        if (active && (current.id !== user.id || !current.profile_complete)) setUser(current);
        return current.id === user.id && !!current.profile_complete;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          if (active) setUser(null);
          return false;
        }
        return true;
      }
    });
    return () => {
      active = false;
      disconnect();
    };
  }, [user?.id, user?.profile_complete]);

  const chatCache = cacheRef.current;
  useEffect(() => chatCache.connect(), [chatCache]);

  async function logout() {
    await write('/auth/logout');
    setUser(null);
  }
  return (
    <Context.Provider
      value={{
        adminPending: user?.is_admin && !user.banned ? adminPending.data : undefined,
        chatCache: cacheRef.current,
        user,
        loading,
        sessionError,
        setUser,
        toast,
        logout,
        openedPeers,
        setOpenedPeers,
      }}
    >
      <Fragment key={user?.id ?? 'guest'}>{children}</Fragment>
      {message && (
        <div id="toast" style={{ display: 'block', opacity: leaving ? 0 : 1 }} role="status">
          {message}
        </div>
      )}
    </Context.Provider>
  );
}
