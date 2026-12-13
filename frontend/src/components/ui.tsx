import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useSession } from '../context';
export const date = (value: string) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未填写';
export const tagsFrom = (value: string) => [
  ...new Set(
    value
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean),
  ),
];
export const statusLabel: Record<string, string> = {
  pending: '待审核',
  accepted: '已通过',
  rejected: '未通过',
  withdrawn: '已撤回',
  expired: '已过期',
};
export function Header({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: ReactNode;
}) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}
export function Tags({ values = [] }: { values?: string[] }) {
  return (
    <div className="tags">
      {values.map((t) => (
        <span className="tag" key={t}>
          {t}
        </span>
      ))}
    </div>
  );
}
export function Badge({ children, color = '' }: { children: ReactNode; color?: string }) {
  return <span className={'badge ' + color}>{children}</span>;
}
export function Avatar({
  name,
  url,
  className = '',
}: {
  name: string;
  url?: string | null;
  className?: string;
}) {
  if (url) {
    return (
      <img className={'avatar ' + className} src={url} alt={name} referrerPolicy="no-referrer" />
    );
  }
  return <span className={'avatar ' + className}>{name[0]}</span>;
}
export function Empty({
  title = '这里还没有记录',
  children,
}: {
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty plain">
      <span className="empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 13 6.5 6h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
          <path d="M4 13h5l1 2h4l1-2h5" />
        </svg>
      </span>
      <h2>{title}</h2>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}
export function ErrorNote({ error }: { error?: Error | string }) {
  return error ? (
    <div className="notice error" role="alert">
      {typeof error === 'string' ? error : error.message}
    </div>
  ) : null;
}
export function LoadState({
  loading,
  error,
  retry,
}: {
  loading: boolean;
  error?: Error;
  retry?: () => void;
}) {
  return error ? (
    <>
      <ErrorNote error={error} />
      {retry && (
        <button className="btn secondary" onClick={retry}>
          重新加载
        </button>
      )}
    </>
  ) : loading ? (
    <div className="empty plain" role="status">
      <span className="loading-spinner" aria-hidden="true" />
      正在加载…
    </div>
  ) : null;
}
export function Guard({ children }: { children: ReactNode }) {
  const { user, loading, sessionError } = useSession();
  const location = useLocation();
  if (loading) return <LoadState loading />;
  if (sessionError) return <ErrorNote error={sessionError} />;
  return user ? (
    <>{children}</>
  ) : (
    <Empty title="请先登录">
      <Link
        className="btn"
        to={'/auth?return=' + encodeURIComponent(location.pathname + location.search)}
      >
        登录后继续
      </Link>
    </Empty>
  );
}
export function Field({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <label className="field react-field" id={id}>
      <span>{label}</span>
      {children}
    </label>
  );
}
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const el = ref.current!;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}>
      <div className="modalhead">
        <h2 id={id}>{title}</h2>
        <button type="button" className="close" onClick={onClose} aria-label="关闭弹窗">
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function SafeLink({ url, children }: { url?: string; children: ReactNode }) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return (
    <a className="link" href={url} target="_blank" rel="noopener noreferrer">
      {children} ↗
    </a>
  );
}

export function LoginPromptModal({
  open,
  onClose,
  returnTo,
}: {
  open: boolean;
  onClose: () => void;
  returnTo: string;
}) {
  if (!open) return null;
  return (
    <Modal title="需要登录" onClose={onClose}>
      <p style={{ margin: '18px 0' }}>该操作需要登录后才能进行。</p>
      <div className="actions" style={{ marginTop: 20 }}>
        <button type="button" className="btn secondary" onClick={onClose}>
          稍后再说
        </button>
        <Link className="btn" to={'/auth?return=' + encodeURIComponent(returnTo)}>
          前往登录
        </Link>
      </div>
    </Modal>
  );
}
