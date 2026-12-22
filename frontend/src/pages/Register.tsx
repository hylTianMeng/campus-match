import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { write } from '../api';
import { useSession } from '../context';
import type { User } from '../types';
import { Header, Field, ErrorNote } from '../components/ui';
export function Register() {
  const { setUser } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sendCode = async () => {
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await write<{ ok: boolean; dev_code?: string }>('/auth/register/request', 'POST', {
        email,
        password,
        name,
      });
      setDevCode(res.dev_code ?? '');
      setCode('');
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const account = await write<User>('/auth/register/confirm', 'POST', { email, password, name, code });
      localStorage.removeItem('profile-reminder-seen-' + account.id);
      setUser(account);
      navigate('/profile', { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel auth-panel">
      <Header
        title="创建 CampusCrew 账号"
        sub={sent ? '验证码已发送，输入后即完成注册。' : '使用校园邮箱注册，注册即完成。'}
      />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (sent) await confirm();
          else await sendCode();
        }}
      >
        <Field label="校园邮箱 *">
          <input
            type="email"
            autoComplete="email"
            required
            disabled={sent}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@mails.tsinghua.edu.cn"
          />
        </Field>
        <Field label="昵称 *">
          <input
            required
            maxLength={40}
            disabled={sent}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="密码（至少 8 位） *">
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={200}
            disabled={sent}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="确认密码 *">
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={200}
            disabled={sent}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
        </Field>
        {sent && (
          <Field label="验证码 *">
            <input
              inputMode="numeric"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              placeholder="6 位数字"
            />
          </Field>
        )}
        {sent && devCode && <div className="notice success">开发态验证码：{devCode}</div>}
        <ErrorNote error={error} />
        <div className="actions">
          <button className="btn" disabled={busy || (sent && !code)}>
            {busy ? (sent ? '注册中…' : '发送中…') : sent ? '完成注册并登录' : '发送验证码'}
          </button>
          {sent && (
            <button type="button" className="btn secondary" disabled={busy} onClick={sendCode}>
              重新发送验证码
            </button>
          )}
        </div>
      </form>
      <p className="small muted" style={{ marginTop: 20 }}>
        已有账号？<Link className="link" to="/auth">返回登录</Link>
      </p>
    </div>
  );
}
