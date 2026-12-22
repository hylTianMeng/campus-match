import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useSession } from '../context';
import { LOADING_DELAY_MS, SLOW_LOADING_MS, useDelayedFlag } from '../loading';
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
    const size = className.includes('lg') ? 76 : 37;
    return (
      <img
        className={'avatar ' + className}
        src={url}
        alt={name}
        width={size}
        height={size}
        decoding="async"
        referrerPolicy="no-referrer"
      />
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
export type SkeletonVariant = 'text' | 'rows' | 'cards';

/** 基础骨架块：形状尽量贴近真实内容，替换时高度变化最小。 */
export function Skeleton({
  variant = 'text',
  count,
}: {
  variant?: SkeletonVariant;
  count?: number;
}) {
  const lines = count ?? (variant === 'cards' ? 3 : variant === 'rows' ? 4 : 3);
  if (variant === 'cards')
    return (
      <div className="skeleton skeleton-cards" aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <div className="skeleton-card" key={index}>
            <span className="skeleton-line w40" />
            <span className="skeleton-line" />
            <span className="skeleton-line w70" />
          </div>
        ))}
      </div>
    );
  if (variant === 'rows')
    return (
      <div className="skeleton skeleton-rows" aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <div className="skeleton-row" key={index}>
            <span className="skeleton-dot" />
            <div className="skeleton-row-body">
              <span className="skeleton-line w40" />
              <span className="skeleton-line w20" />
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <div className="skeleton skeleton-text" aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span className="skeleton-line" key={index} />
      ))}
    </div>
  );
}

/**
 * 统一加载态：延迟 LOADING_DELAY_MS 后才展示骨架，超过 SLOW_LOADING_MS 给出提示；
 * 快速请求直接不渲染任何占位，错误态展示错误条 + 重试按钮。
 */
export function LoadState({
  loading,
  error,
  retry,
  variant = 'text',
  minHeight,
  label = '正在加载…',
}: {
  loading: boolean;
  error?: Error;
  retry?: () => void;
  variant?: SkeletonVariant;
  minHeight?: number | string;
  label?: string;
}) {
  const visible = useDelayedFlag(loading, LOADING_DELAY_MS);
  const slow = useDelayedFlag(loading, SLOW_LOADING_MS);
  if (error)
    return (
      <>
        <ErrorNote error={error} />
        {retry && (
          <button className="btn secondary" onClick={retry}>
            重新加载
          </button>
        )}
      </>
    );
  if (!visible) return null;
  return (
    <div
      className="loadstate"
      role="status"
      aria-live="polite"
      style={minHeight === undefined ? undefined : { minHeight }}
    >
      <Skeleton variant={variant} />
      <span className="sr-only">{slow ? label + '（加载时间较长，请稍候）' : label}</span>
    </div>
  );
}
/**
 * 整页首屏门：数据就绪前不渲染内容，避免标题、操作栏先出现而列表随后弹入；
 * 快速请求直接整页一次出现，超过延迟阈值仍未就绪时才显示列表骨架。
 */
export function LoadingGate({ ready, children }: { ready: boolean; children?: ReactNode }) {
  const show = useDelayedFlag(!ready, LOADING_DELAY_MS);
  if (ready) return <>{children}</>;
  if (!show) return null;
  return (
    <div className="loadstate" role="status" aria-live="polite">
      <Skeleton variant="rows" count={4} />
      <span className="sr-only">正在加载…</span>
    </div>
  );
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
      <span>{label.split(/(\*)/).map((part, index) => part === '*' ? <span className="required-marker" key={index}>*</span> : part)}</span>
      {children}
    </label>
  );
}
export function Modal({
  fixedHeader = false,
  closeOnBackdrop = false,
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  fixedHeader?: boolean;
  closeOnBackdrop?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPress = useRef(false);
  const { pathname } = useLocation();
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/');
  function outsideDialog(x: number, y: number) {
    const rect = ref.current!.getBoundingClientRect();
    return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
  }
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
    <dialog className={fixedHeader ? 'modal-fixed-header' : undefined} ref={ref} aria-labelledby={id}
      onPointerDown={event => {
        backdropPress.current = (isAdminPage || closeOnBackdrop) && event.target === event.currentTarget && outsideDialog(event.clientX, event.clientY);
      }}
      onClick={event => {
        const dismiss = backdropPress.current && event.target === event.currentTarget && outsideDialog(event.clientX, event.clientY);
        backdropPress.current = false;
        if (dismiss) onClose();
      }}
      onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}>
      <div className="modalhead">
        <h2 id={id}>{title}</h2>
        <button type="button" className="close" onClick={onClose} aria-label="关闭弹窗">
          ×
        </button>
      </div>
      {fixedHeader ? <div className="modal-scroll-body">{children}</div> : children}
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
