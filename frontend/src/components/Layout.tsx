import { AdminPendingBadge } from './AdminPendingBadge';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../context';
import { useData, MESSAGE_POLL_MS } from '../api';
import { Avatar, Modal } from './ui';
export function Layout() {
  const { user, logout, toast, adminPending } = useSession();
  const [loggingOut, setLoggingOut] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // 未读数刷新时保留旧值，避免收到新消息后铃铛角标先消失再出现。
  const { data, refresh } = useData<{ total: number }>(user?.profile_complete ? '/unread' : null, MESSAGE_POLL_MS, true);
  useEffect(() => {
    window.addEventListener('inbox-changed', refresh);
    return () => window.removeEventListener('inbox-changed', refresh);
  }, [refresh]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const root = document.documentElement;
    function updateHeaderHeight() {
      if (header) root.style.setProperty('--topbar-height', header.offsetHeight + 'px');
    }
    const observer = new ResizeObserver(updateHeaderHeight);
    updateHeaderHeight();
    observer.observe(header);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--topbar-height');
    };
  }, []);

  async function handleLogout() {
    setConfirmLogout(false);
    setLoggingOut(true);
    try {
      await logout();
      navigate('/discover', { replace: true });
    } catch (error) {
      toast(error instanceof Error ? error.message : '退出登录失败，请重试。');
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <>
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault();
        mainRef.current?.focus({ preventScroll: true });
        mainRef.current?.scrollIntoView({ block: 'start' });
      }}>跳到主要内容</a>
      <header ref={headerRef} className={user?.is_organizer ? 'topbar organizer-topbar' : 'topbar'}>
        <Link className="brand" to="/" aria-label="TsingMate 首页">
          <img className="brand-mark" src="/tsingmate-mark.svg" alt="" />
          <span>
            <strong>
              Tsing<span>Mate</span>
            </strong>
            <small>清华大学校园组队</small>
          </span>
        </Link>
        <nav className="nav" aria-label="主导航">
          <NavLink to="/" end>
            首页
          </NavLink>
          <NavLink
            className={pathname === '/discover' || pathname.startsWith('/detail') || pathname.startsWith('/zone/') || pathname.startsWith('/topic/') ? 'active' : ''}
            to="/discover"
          >
            全部招募
          </NavLink>
          <NavLink to="/publish">发布招募</NavLink>
          <NavLink to="/people">找同学</NavLink>
          {user?.is_organizer && (
            <NavLink to="/organizer" aria-label="组织者工作台">
              <span className="workbench-label">组织者工作台</span>
              <span className="workbench-label-short" aria-hidden="true">工作台</span>
            </NavLink>
          )}
        </nav>
        <div className="account">
          {user ? (
            <>
              <Link
                className={'bell ' + (['/chats', '/notices'].includes(pathname) ? 'active' : '')}
                to="/chats"
                aria-label="消息中心"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden="true"
                >
                  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.7 21a2 2 0 0 1-3.4 0" />
                </svg>
                {!!data?.total && <span className="num">{data.total}</span>}
              </Link>
              <Link to="/profile" aria-label="个人资料">
                <Avatar name={user.name} url={user.avatar_url} />
              </Link>
              <Link className="name" to="/profile">
                {user.name}
              </Link>
              <button
                type="button"
                className="btn secondary"
                disabled={loggingOut}
                onClick={() => setConfirmLogout(true)}
              >
                退出登录
              </button>
              {user.is_admin && (
                <Link className="btn secondary" to="/admin">
                  后台<AdminPendingBadge count={adminPending?.total} />
                </Link>
              )}
            </>
          ) : (
            <Link className="btn secondary" to="/auth">
              登录
            </Link>
          )}
        </div>
      </header>
      {user && confirmLogout && (
        <Modal title="退出登录" onClose={() => setConfirmLogout(false)}>
          <p>您确定要退出当前账号吗？</p>
          <div className="actions">
            <button className="btn secondary" onClick={() => setConfirmLogout(false)}>取消</button>
            <button className="btn danger" onClick={handleLogout}>确认退出</button>
          </div>
        </Modal>
      )}
      <main className="wrap" id="main-content" ref={mainRef} tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}
const links = [
  ['/profile', '个人资料'],
  ['/organizer', '组织者工作台'],
  ['/posts', '管理发布'],
  ['/applications', '当前申请'],
  ['/teams', '组队历史'],
  ['/favorites', '我的收藏'],
  ['/settings', '账号设置'],
  ['/blocks', '黑名单'],
  ['/reports', '我的举报'],
];
export function PersonalLayout() {
  const { user, adminPending } = useSession();
  return (
    <div className="side-layout">
      <nav className="sidemenu" aria-label="个人中心">
        <div className="profilemini">
          <Avatar name={user?.name ?? ''} url={user?.avatar_url} />
          <b>{user?.name}</b>
        </div>
        {links.map(([path, title]) => (
          <NavLink key={path} to={path}>
            {title}
          </NavLink>
        ))}
        {user?.is_admin && <NavLink to="/admin">后台管理<AdminPendingBadge count={adminPending?.total} /></NavLink>}
      </nav>
      <section>
        <Outlet />
      </section>
    </div>
  );
}
