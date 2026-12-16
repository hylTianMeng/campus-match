import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useSession } from '../context';
import { LOADING_DELAY_MS, useDelayedFlag } from '../loading';
import { Modal, ErrorNote, Skeleton } from './ui';

const allowed = new Set(['/profile', '/auth', '/register', '/forgot', '/terms', '/privacy']);

/** 会话加载超过阈值后才显示的页面框架骨架，避免整页白屏，又不在快速加载时闪一下。 */
function LoadingShell() {
  return (
    <div aria-hidden="true">
      <header className="topbar">
        <span className="skeleton-line w20" />
        <span className="skeleton-line w30" />
        <span className="skeleton-dot" />
      </header>
      <main className="wrap">
        <Skeleton variant="text" count={4} />
      </main>
    </div>
  );
}

export function ProfileGate({ children }: { children: ReactNode }) {
  const { user, loading, sessionError } = useSession();
  const showShell = useDelayedFlag(loading, LOADING_DELAY_MS);
  const location = useLocation();
  const { pathname } = location;
  const incompleteId = user && !user.profile_complete ? user.id : null;
  const [prompt, setPrompt] = useState(false);
  const restricted = incompleteId !== null && !allowed.has(pathname);
  useEffect(() => {
    if (incompleteId === null || pathname !== '/profile') {
      setPrompt(false);
      return;
    }
    const key = 'profile-reminder-seen-' + incompleteId;
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, '1');
      setPrompt(true);
    }
  }, [incompleteId, pathname, location.key]);
  function dismiss() {
    setPrompt(false);
  }
  if (loading) return showShell ? <LoadingShell /> : null;
  if (sessionError) return <ErrorNote error={sessionError} />;
  if (restricted) return <Navigate replace to="/profile" />;
  function intercept(e: MouseEvent) {
    if (!user || user.profile_complete || !(e.target instanceof Element)) return;
    const link = e.target.closest<HTMLAnchorElement>('a[href]');
    if (!link || link.target === '_blank' || link.origin !== window.location.origin ||
        link.pathname !== window.location.pathname || !link.hash.startsWith('#/')) return;
    const target = link.hash.slice(1);
    if (allowed.has(target.split('?')[0])) return;
    e.preventDefault();
    e.stopPropagation();
  }
  return <div style={{ display: 'contents' }} onClickCapture={intercept}>
    {children}
    {prompt && user && !user.profile_complete && <Modal title="请先完善个人资料" onClose={dismiss}>
      <p className="profile-reminder-body">年级和院系为必填信息，请完善后再使用平台的其他功能。</p>
      <button className="btn" onClick={dismiss}>继续填写</button>
    </Modal>}
  </div>;
}
