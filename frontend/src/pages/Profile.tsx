import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { uploadAvatar, removeAvatar, useData, write } from '../api';
import { useSession } from '../context';
import type { User, ResourceItem } from '../types';
import { Combobox } from '../components/Combobox';
import { ResourceEditor } from '../components/ResourceEditor';
import { Header, Field, ErrorNote, Modal, Avatar } from '../components/ui';

const PROFILE_GRADES = ['大一', '大二', '大三', '大四', '研究生'];
const MAX_PROFILE_TAGS = 20;
type ProfileForm = {
  name: string;
  dept: string;
  year: string;
  bio: string;
  resources: ResourceItem[];
  tags: string[];
  searchable: boolean;
  public_posts: boolean;
  public_teams: boolean;
};

function profileSnapshot(form: ProfileForm) {
  return JSON.stringify(form);
}

export function Profile({ settings = false }: { settings?: boolean }) {
  const { user, setUser, toast } = useSession();
  const options = useData<{ schools: string[]; profile_tags: string[] }>(settings ? null : '/role-options');
  const navigate = useNavigate();
  const [uploading, setUploading] = useState(false);
  const savedProfile = useRef<ProfileForm | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  // 初始值用空字段兜底，避免 user 为 null 时崩溃；真实数据由下方 useEffect 填充。
  const [form, setForm] = useState<ProfileForm>(() => ({
    name: '',
    dept: '',
    year: '',
    bio: '',
    resources: [] as ResourceItem[],
    tags: [] as string[],
    searchable: true,
    public_posts: true,
    public_teams: false,
  }));
  // user 就绪或切换账号（id 变化）时，用最新账号资料重置表单。这是修复“跨标签页登录
  // 态同步后，旧账号资料被 PATCH 到新账号”的核心：依赖 user?.id 而非 user，避免每次
  // 输入/保存(setUser)都重置表单，干扰用户正在编辑的内容。
  useEffect(() => {
    if (!user) return;
    const savedForm: ProfileForm = {
      name: user.name,
      dept: user.dept ?? '',
      year: user.year ?? '',
      bio: user.bio ?? '',
      resources: user.resources ?? [],
      tags: user.tags ?? [],
      searchable: !!user.searchable,
      public_posts: !!user.public_posts,
      public_teams: !!user.public_teams,
    };
    savedProfile.current = savedForm;
    setForm(savedForm);
    setProfileReady(true);
    setUploading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [delPassword, setDelPassword] = useState('');
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState('');
  const [changing, setChanging] = useState(false);
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState('');
  const isDirty =
    !settings && profileReady &&
    (!!avatarFile ||
      (savedProfile.current !== null &&
        profileSnapshot(form) !== profileSnapshot(savedProfile.current)));
  const valid = settings || (!!form.name.trim() && !!options.data?.schools.includes(form.dept) && PROFILE_GRADES.includes(form.year));
  const profileTags = options.data?.profile_tags ?? [];
  const availableTags = profileTags.filter((tag) => !form.tags.includes(tag));
  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const confirmInternalNavigation = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const next = new URL(anchor.href, window.location.href);
      const current = new URL(window.location.href);
      if (next.origin === current.origin && next.hash === current.hash) return;
      if (!window.confirm('个人资料有尚未保存的更改，确定离开吗？')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    document.addEventListener('click', confirmInternalNavigation, true);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      document.removeEventListener('click', confirmInternalNavigation, true);
    };
  }, [isDirty]);

  function discardChanges() {
    const saved = savedProfile.current;
    if (!saved) return;
    setForm(saved);
    setAvatarFile(null);
    setAvatarPreview('');
    setError('');
    setAvatarError('');
  }
  return (
    <>
      {!user!.profile_complete && <p className="notice" role="status">请完善年级和院系信息，以继续使用平台功能。</p>}
      <Header
        title={settings ? '账号设置' : '个人资料'}
        sub={settings ? '管理账号与资料公开范围。' : '完善你的介绍，让合作从了解开始。'}
      >
        <Link className="btn secondary" to={'/person/' + user!.id}>
          查看对外主页
        </Link>
      </Header>
      <div className={settings ? 'panel' : 'panel profile-edit-identity'}>
        <div className="actions">
          <Avatar name={form.name || user!.name} url={avatarPreview || user!.avatar_url} className="lg" />
          <div>
            <b>{form.name || user!.name}</b>
            <p className="small">主页名片预览</p>
          </div>
        </div>
        {!settings && (
          <div className="actions" style={{ marginTop: 16 }}>
            <label className="btn secondary" htmlFor="avatar-file" style={{ cursor: 'pointer' }}>
              选择头像
            </label>
            <input
              id="avatar-file"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setAvatarFile(file);
                setAvatarPreview(file ? URL.createObjectURL(file) : '');
                setAvatarError('');
              }}
            />
            {avatarFile && (
              <button
                type="button"
                className="btn"
                disabled={avatarBusy}
                onClick={async () => {
                  setAvatarBusy(true);
                  setAvatarError('');
                  try {
                    setUser(await uploadAvatar(avatarFile));
                    setAvatarFile(null);
                    setAvatarPreview('');
                    toast('头像已更新');
                  } catch (e) {
                    setAvatarError((e as Error).message);
                  } finally {
                    setAvatarBusy(false);
                  }
                }}
              >
                {avatarBusy ? '上传中…' : '上传头像'}
              </button>
            )}
            {user!.avatar_url && !avatarFile && (
              <button
                type="button"
                className="btn secondary"
                disabled={avatarBusy}
                onClick={async () => {
                  setAvatarBusy(true);
                  setAvatarError('');
                  try {
                    setUser(await removeAvatar());
                    toast('头像已移除');
                  } catch (e) {
                    setAvatarError((e as Error).message);
                  } finally {
                    setAvatarBusy(false);
                  }
                }}
              >
                {avatarBusy ? '移除中…' : '移除头像'}
              </button>
            )}
          </div>
        )}
        <ErrorNote error={avatarError} />
      </div>
      <form
        className={settings ? 'panel' : 'profile-editor-form'}
        onSubmit={async (e) => {
          e.preventDefault();
          if (uploading || !valid) return;
          if (!settings) {
            const incompleteResource = form.resources.some((resource) => {
              if (!resource.title.trim()) return true;
              if (resource.type === 'attachment') return !resource.attachment_id;
              try {
                const url = new URL(resource.content);
                return !['http:', 'https:'].includes(url.protocol) || !url.hostname;
              } catch {
                return true;
              }
            });
            if (incompleteResource) {
              setError('请补全所有资料项，或移除未填写的项目后再保存。');
              return;
            }
          }
          setBusy(true);
          setError('');
          try {
            const payload = {
              ...form,
              tags: settings ? undefined : form.tags,
              resources: settings
                ? undefined
                : form.resources.map((resource) => {
                    const { filename: _filename, draftCategory: _draftCategory, ...item } =
                      resource as ResourceItem & { draftCategory?: string };
                    return item;
                  }),
            };
            const saved = await write<User>('/auth/me', 'PATCH', payload);
            if (!settings) {
              const nextForm: ProfileForm = {
                name: saved.name,
                dept: saved.dept ?? '',
                year: saved.year ?? '',
                bio: saved.bio ?? '',
                resources: saved.resources ?? [],
                tags: saved.tags ?? [],
                searchable: !!saved.searchable,
                public_posts: !!saved.public_posts,
                public_teams: !!saved.public_teams,
              };
              savedProfile.current = nextForm;
              setForm(nextForm);
              setAvatarFile(null);
              setAvatarPreview('');
            }
            setUser(saved);
            toast('资料已保存');
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {settings ? (
          <>
            <h2>隐私设置</h2>
            {(
              [
                ['searchable', '允许通过昵称、技能或兴趣找到我'],
                ['public_posts', '公开我发布的招募'],
                ['public_teams', '公开我的组队历史'],
              ] as const
            ).map(([key, label]) => (
              <label className="row" key={key}>
                <input
                  type="checkbox"
                  checked={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                />
                {label}
              </label>
            ))}
            <p className="small muted" style={{ margin: '16px 0' }}>
              申请记录及申请补充资料始终保持私有。主动添加到个人主页的网页和附件会向同学展示。
            </p>
          </>
        ) : (
          <>
            <section className="panel profile-edit-section">
              <div className="profile-edit-section-heading">
                <div><span className="eyebrow">01 / PROFILE</span><h2>基本资料</h2></div>
                <span className="small muted">帮助同学快速认识你</span>
              </div>
              <div className="formgrid">
                <Field label="昵称 *">
                  <input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
                </Field>
                <Combobox required label="院系" value={form.dept} options={options.data?.schools ?? []}
                  searchPlaceholder="搜索院系名称" disabled={!options.data}
                  onChange={dept => setForm({ ...form, dept })} />
                <Combobox required label="年级" value={form.year} options={PROFILE_GRADES}
                  onChange={year => setForm({ ...form, year })} />
                {options.error && <ErrorNote error={options.error.message} />}
              </div>
            </section>
            <section className="panel profile-edit-section profile-edit-about">
              <div className="profile-edit-section-heading">
                <div><span className="eyebrow">02 / ABOUT</span><h2>个人介绍</h2></div>
                <span className="small muted">介绍你的方向与合作偏好</span>
              </div>
              <Field label="个人简介">
                <textarea rows={4} placeholder="例如：正在探索人机交互，希望和不同专业的伙伴一起完成有意思的项目。"
                  value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
              </Field>
              <Combobox
                key={user!.id}
                label="技能与兴趣标签"
                value=""
                options={availableTags}
                searchPlaceholder="搜索预设标签"
                disabled={!availableTags.length || form.tags.length >= MAX_PROFILE_TAGS}
                onChange={(tag) => setForm((current) => ({ ...current, tags: [...current.tags, tag] }))}
              />
              <p className="small muted">已选 {form.tags.length} / {MAX_PROFILE_TAGS}</p>
              {!!form.tags.length && (
                <div className="tags" role="group" aria-label="已选个人标签">
                  {form.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="tag tag-button"
                      aria-label={`移除个人标签：${tag}`}
                      onClick={() => setForm((current) => ({
                        ...current,
                        tags: current.tags.filter((value) => value !== tag),
                      }))}
                    >
                      {tag}{options.data && !profileTags.includes(tag) ? '（历史标签）' : ''}{' '}
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
            <section className="panel profile-edit-section profile-edit-resources">
              <div className="profile-edit-section-heading">
                <div><span className="eyebrow">03 / MATERIALS</span><h2>资料与连接</h2></div>
                <span className="small muted">仅展示你主动添加的内容</span>
              </div>
              <ResourceEditor purpose="profile" key={user!.id} value={form.resources}
                onChange={(resources) => setForm((current) => ({ ...current, resources }))}
                busy={busy} onUploading={setUploading} />
            </section>
          </>
        )}
        <ErrorNote error={error} />
        {settings ? (
          <button className="btn" disabled={busy || uploading || !valid}>
            {busy ? '保存中…' : '保存设置'}
          </button>
        ) : (
          <div className="stickyfoot profile-savebar">
            <div className={'profile-save-status ' + (isDirty ? 'dirty' : '')} role="status" aria-live="polite">
              <span className="profile-save-dot" />
              <div>
                <strong>{isDirty ? '有未保存的更改' : '资料已保存'}</strong>
                <p>{isDirty ? '保存后才会更新到你的对外主页。' : '你的对外主页与已保存资料保持一致。'}</p>
              </div>
            </div>
            <div className="actions">
              {isDirty && <button type="button" className="btn secondary" disabled={busy || uploading} onClick={discardChanges}>放弃更改</button>}
              <button className="btn" disabled={busy || uploading || !valid || !isDirty}>
                {busy ? '保存中…' : '保存资料'}
              </button>
            </div>
          </div>
        )}
      </form>
      {settings && (
        <>
          <div className="panel">
            <h2>登录账号</h2>
            <p style={{ marginBottom: 16 }}>
              你的校园邮箱 <b>{user!.email}</b> 可作为登录账号，配合密码直接登录。
            </p>
          </div>
          <div className="panel">
            <h2>修改密码</h2>
            <p style={{ marginBottom: 16 }}>修改后，其他已登录设备将自动退出，当前设备保持登录。</p>
            <button
              className="btn secondary"
              disabled={busy}
              onClick={() => {
                setCurPassword('');
                setNewPassword('');
                setConfirmPassword('');
                setPwdError('');
                setChanging(true);
              }}
            >
              修改密码
            </button>
          </div>
          <div className="panel">
            <h2>注销账号</h2>
            <p style={{ marginBottom: 16 }}>
              注销后将匿名化账号资料并使登录失效。已发送消息、申请历史和治理记录会继续保留，供相关参与者回看及必要核查。
            </p>
            <button
              className="btn danger"
              disabled={busy}
              onClick={() => {
                setDelPassword('');
                setDelError('');
                setDeleting(true);
              }}
            >
              注销账号
            </button>
          </div>
        </>
      )}
      {changing && (
        <Modal title="修改密码" onClose={() => !pwdBusy && setChanging(false)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (newPassword !== confirmPassword) {
                setPwdError('两次输入的新密码不一致');
                return;
              }
              setPwdBusy(true);
              setPwdError('');
              try {
                await write('/auth/password', 'POST', {
                  current_password: curPassword,
                  new_password: newPassword,
                });
                setChanging(false);
                toast('密码已修改');
              } catch (e) {
                setPwdError((e as Error).message);
              } finally {
                setPwdBusy(false);
              }
            }}
          >
            <p className="small muted" style={{ marginBottom: 16 }}>
              若使用 GitLab 账号登录，初始密码为 TsingMate123。
            </p>
            <Field label="当前密码">
              <input
                type="password"
                autoComplete="current-password"
                required
                value={curPassword}
                onChange={(e) => setCurPassword(e.target.value)}
              />
            </Field>
            <Field label="新密码（至少 8 位）">
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={200}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </Field>
            <Field label="确认新密码">
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={200}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </Field>
            <ErrorNote error={pwdError} />
            <div className="actions">
              <button
                type="button"
                className="btn secondary"
                disabled={pwdBusy}
                onClick={() => setChanging(false)}
              >
                取消
              </button>
              <button className="btn" disabled={pwdBusy}>
                {pwdBusy ? '修改中…' : '确认修改'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <Modal title="确认注销账号" onClose={() => !delBusy && setDeleting(false)}>
          <p style={{ margin: '18px 0' }}>
            输入登录密码以确认注销。此操作会匿名化你的账号并立即退出登录。
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setDelBusy(true);
              setDelError('');
              try {
                await write('/auth/delete', 'POST', { password: delPassword });
                setDeleting(false);
                setUser(null);
                navigate('/discover', { replace: true });
              } catch (e) {
                setDelError((e as Error).message);
              } finally {
                setDelBusy(false);
              }
            }}
          >
            <Field label="当前密码">
              <input
                type="password"
                required
                value={delPassword}
                onChange={(e) => setDelPassword(e.target.value)}
              />
            </Field>
            <ErrorNote error={delError} />
            <div className="actions">
              <button
                type="button"
                className="btn secondary"
                disabled={delBusy}
                onClick={() => setDeleting(false)}
              >
                取消
              </button>
              <button className="btn danger" disabled={delBusy}>
                {delBusy ? '注销中…' : '确认注销'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
