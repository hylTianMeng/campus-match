import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { write } from '../api';
import { useSession } from '../context';
import type { User } from '../types';
import { Header, Field, ErrorNote } from '../components/ui';
export function Auth() {
  const { setUser, user, toast } = useSession(),
    navigate = useNavigate(),
    [params] = useSearchParams();
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const gitlabError = params.get('gitlab_error'),
    gitlabOk = params.get('gitlab'),
    gitlabCreated = params.get('created') === '1';
  // GitLab OAuth 回调结果：后端 302 回 #/auth?gitlab=1[&created=1] 或
  // #/auth?gitlab_error=…。成功时后端已种 campus_session，页面重载后
  // SessionProvider 拉取 /auth/me 得到 user，此处等 user 就绪后跳转；失败则显示
  // 后端回传的中文提示。created=1 表示本次为 GitLab 自动建号，需提示初始密码。
  useEffect(() => {
    if (gitlabError) {
      setError(gitlabError);
      return;
    }
    if (gitlabOk && user) {
      if (gitlabCreated) {
        toast('你的初始密码是 TsingMate123，请前往账号设置中修改密码', 8000);
      }
      navigate(user.profile_complete ? '/discover' : '/profile', { replace: true });
    }
  }, [gitlabError, gitlabOk, gitlabCreated, user, navigate, toast]);
  return (
    <div className="panel auth-panel">
      <Header title="欢迎回到 TsingMate" sub="用校园身份，找到同行伙伴。" />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const account = await write<User>('/auth/login', 'POST', { email, password });
            localStorage.removeItem('profile-reminder-seen-' + account.id);
            setUser(account);
            const target = params.get('return');
            const destination = target?.startsWith('/') && !target.startsWith('//') ? target : '/discover';
            navigate(account.profile_complete ? destination : '/profile', {
              replace: true,
            });
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="邮箱 *">
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="密码 *">
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorNote error={error} />
        <button className="btn" style={{ width: '100%' }} disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
      <div className="auth-divider">
        <span>或</span>
      </div>
      <button
        type="button"
        className="btn secondary"
        style={{ width: '100%' }}
        onClick={() => window.location.assign('/api/auth/gitlab/login')}
      >
        使用 GitLab 账号登录
      </button>
      <p className="small muted" style={{ marginTop: 20 }}>
        还没有账号？<Link className="link" to="/register">注册账号</Link>
        {' · '}
        <Link className="link" to="/forgot">忘记密码</Link>
      </p>
    </div>
  );
}
