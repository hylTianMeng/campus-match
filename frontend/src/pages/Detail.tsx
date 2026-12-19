import { SchoolBadges } from '../components/RoleRestrictions';
import { ReportButton, BlockButton } from '../components/SafetyActions';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useData, write } from '../api';
import { useSession } from '../context';
import type { Post, Role, ResourceItem } from '../types';
import { ResourceEditor } from '../components/ResourceEditor';
import {
  Badge,
  Tags,
  LoadState,
  LoadingGate,
  Modal,
  Field,
  ErrorNote,
  SafeLink,
  date,
  Avatar,
  LoginPromptModal,
} from '../components/ui';
const extras = [
  ['contact', '招募者联系方式'],
  ['eventIntro', '赛事 / 活动介绍'],
  ['mentor', '导师介绍'],
  ['outcome', '预期成果'],
  ['attachmentInfo', '参考资料 / 附件说明'],
] as const;
export function Detail() {
  const { id } = useParams(),
    // 收藏/申请/处理操作后的刷新保留当前详情，不清空页面。
    data = useData<Post>('/posts/' + id, 0, true),
    { user, toast } = useSession(),
    navigate = useNavigate();
  const [join, setJoin] = useState(false),
    [role, setRole] = useState<Role>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [message, setMessage] = useState(''),
    [experience, setExperience] = useState('');
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [withdrawal, setWithdrawal] = useState<{ id: number; roleName: string }>();
  useEffect(() => {
    setJoin(false);
    setRole(undefined);
    setWithdrawal(undefined);
    setMessage('');
    setExperience('');
    setResources([]);
    setUploading(false);
    setError('');
  }, [user?.id, id]);
  const [loginAsk, setLoginAsk] = useState(false),
    [favState, setFavState] = useState<boolean | null>(null),
    [adminReason, setAdminReason] = useState('');
  const post = data.data;
  if (!post)
    return (
      <LoadingGate ready={Boolean(data.error)}>
        <div className="crumb">
          <Link className="link" to="/discover">
            全部招募
          </Link>{' '}
          / 招募详情
        </div>
        <LoadState
          {...data}
          retry={data.refresh}
          minHeight={320}
          label="正在加载招募详情…"
        />
      </LoadingGate>
    );
  const ended = post.status === 'ended',
    own = user?.id === post.owner_id,
    isFav = favState ?? post.is_favorite,
    takenDown = !!post.taken_down || post.end_reason === 'taken_down';
  const applications = post.my_applications ?? [];
  const alreadyAccepted = applications.some((application) => application.status === 'accepted');
  const interactionClosed = ended || post.interaction_paused;
  function authAction(action: () => void) {
    if (!user) setLoginAsk(true);
    else action();
  }
  function roleAction(r: Role) {
    const application = applications.find((entry) => entry.role_id === r.id);
    if (application?.status === 'pending') {
      return (
        <button
          type="button"
          className="btn secondary"
          disabled={busy || interactionClosed || !user?.verified || user.banned}
          onClick={() => setWithdrawal({ id: application.id, roleName: r.name })}
        >
          取消申请
        </button>
      );
    }
    if (alreadyAccepted) {
      return <button type="button" className="btn" disabled>
        {application?.status === 'accepted' ? '已录取' : '已被本招募录取'}
      </button>;
    }
    return (
      <button
        type="button"
        className={r.academic_mismatch ? 'btn role-ineligible' : 'btn'}
        disabled={
          busy || !!r.academic_mismatch || interactionClosed ||
          r.accepting === false || r.accepted >= r.capacity
        }
        onClick={() => authAction(() => {
          setRole(r);
          setJoin(true);
        })}
      >
        {r.academic_mismatch ? '不符合要求' : ended ? '招募已结束' : '申请此岗位'}
      </button>
    );
  }
  async function withdrawApplication(applicationId: number) {
    setBusy(true);
    try {
      await write('/applications/' + applicationId + '/decision', 'POST', { action: 'withdraw' });
      toast('申请已取消');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setWithdrawal(undefined);
      data.refresh();
      setBusy(false);
    }
  }
  async function favorite() {
    setBusy(true);
    try {
      const next = !isFav;
      await write('/posts/' + id + '/favorite', next ? 'PUT' : 'DELETE');
      setFavState(next);
      if (next) toast('可以在个人中心查看收藏记录！', 1000);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function adminTakedown() {
    setBusy(true);
    try {
      await write(`/admin/posts/${id}/takedown`, 'POST', { reason: adminReason.trim() });
      setAdminReason('');
      toast('招募已下架，可在本页撤回下架');
      data.refresh();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function adminRestore() {
    setBusy(true);
    try {
      await write(`/admin/posts/${id}/restore`, 'POST');
      toast('招募的独立下架限制已解除');
      data.refresh();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="crumb">
        <Link className="link" to="/discover">
          全部招募
        </Link>{' '}
        / {post.category} / 招募详情
      </div>
      <div className="columns">
        <section>
          <div className="panel detail-intro" data-category={post.category}>
            <div className="detail-status">
              <span className="post-category">{post.category}</span>
              <Badge color={takenDown ? 'red' : ended ? 'gray' : 'green'}>
                {takenDown ? '已下架' : ended
                  ? '已结束 · ' +
                    ({ filled: '已招满', expired: '已截止', manual: '提前结束', taken_down: '已下架' }[
                      post.end_reason ?? ''
                    ] ?? '')
                  : '招募中'}
              </Badge>
            </div>
            <h1 className="title">{post.title}</h1>
            {post.interaction_paused && <div className="notice warn">该招募当前暂停申请与审核，历史记录保留。</div>}
            {post.topic_id && post.topic_name && (
              <Link className="link detail-topic" to={'/topic/' + post.topic_id}>{post.topic_name}{post.topic_period ? ` · ${post.topic_period}` : ''}</Link>
            )}
            <dl className="detail-facts">
              <div><dt>截止时间</dt><dd>{date(post.deadline)}</dd></div>
              <div><dt>发布时间</dt><dd>{date(post.created_at)}</dd></div>
              {post.updated_at !== post.created_at && (
                <div><dt>更新时间</dt><dd>{date(post.updated_at)}</dd></div>
              )}
              <div><dt>活动安排</dt><dd>{post.event_time ? date(post.event_time) : '时间待定'} · {post.place || '地点待定'}</dd></div>
            </dl>
            {!!post.tags.length && <Tags values={post.tags} />}
            {ended && (
              <div className="notice warn">
                {takenDown ? '该招募已被管理员下架。' : '招募已结束，录取结果已锁定。'}
              </div>
            )}
            <section className="detail-description">
              <h2>关于这次合作</h2>
              <div className="bodycopy">{post.description}</div>
            </section>
          </div>
          {post.roles.length > 0 && (
            <div className="panel">
              <h2>招募岗位</h2>
              {post.roles.map((r) => (
                <div className="role" key={r.id}>
                  <div className="between">
                    <h3>{r.name}</h3>
                    <Badge>
                      {r.accepting === false ? '已停止接收申请' : r.accepted >= r.capacity
                        ? '岗位已满'
                        : '剩余 ' + (r.capacity - r.accepted) + ' 名'}
                    </Badge>
                  </div>
                  <p>{r.description}</p>
                  <Tags values={r.tags} />
                  <SchoolBadges schools={r.schools ?? []} />
                  <div className="progress">
                    <span style={{ width: `${(r.accepted / r.capacity) * 100}%` }} />
                  </div>
                  <div className="between">
                    <span className="small muted">
                      {r.grades?.join('、') || '不限年级'}　|　已录取 {r.accepted} / {r.capacity} 人
                    </span>
                    {!own && roleAction(r)}
                  </div>
                </div>
              ))}
            </div>
          )}
          {(Object.entries(post.extras).some(([key, value]) => key === 'items' ? post.extras.items?.length : Boolean(value)) || post.attachment) && (
            <div className="panel">
              <h2>更多信息</h2>
              <div className="extra-grid">
                {post.extras.items?.map((item, index) => (
                  <div className="extra-item" key={index}>
                    <strong>{item.title}</strong>
                    {item.type === 'text' ? <p className="bodycopy">{item.content}</p> : item.type === 'link' ? (
                      <SafeLink url={item.content}>{item.content}</SafeLink>
                    ) : (
                      <a href={`/api/posts/${post.id}/attachments/${item.attachment_id}`} download>
                        {post.attachments?.find((a) => a.id === item.attachment_id)?.filename || '下载附件'}
                      </a>
                    )}
                  </div>
                ))}
                {extras.map(
                  ([key, label]) =>
                    post.extras[key] && (
                      <div className="extra-item" key={key}>
                        <strong>{label}</strong>
                        <p>{post.extras[key]}</p>
                      </div>
                    ),
                )}
                {post.extras.activityLink && (
                  <div className="extra-item">
                    <strong>活动链接</strong>
                    <SafeLink url={post.extras.activityLink}>打开活动页面</SafeLink>
                  </div>
                )}
                {post.extras.attachmentLink && (
                  <div className="extra-item">
                    <strong>参考附件</strong>
                    <SafeLink url={post.extras.attachmentLink}>查看附件</SafeLink>
                  </div>
                )}
                {post.attachment && (
                  <div className="extra-item">
                    <strong>上传的附件</strong>
                    <a href={'/api/posts/' + post.id + '/attachment'} download>
                      {post.attachment.filename}（{(post.attachment.size / 1024 / 1024).toFixed(2)}{' '}
                      MB）
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
        <aside>
          <div className="panel detail-author">
            <div className="detail-author-heading">
              <Avatar name={post.owner.name} url={post.owner.avatar_url} />
              <div>
                <h3>{post.owner.name}</h3>
                <p className="small">
                  {[post.owner.dept, post.owner.year].filter(Boolean).join(' · ') || '发布者'}
                </p>
              </div>
            </div>
            {post.owner.bio && <p>{post.owner.bio}</p>}
            <div className="actions">
              <Link className="btn secondary" to={'/person/' + post.owner_id}>
                查看主页
              </Link>
              {!own && (
                <Link className="btn" to={'/chats?peer=' + post.owner_id + '&share=' + post.id}>
                  私信
                </Link>
              )}
            </div>
          </div>
          <div className="panel">
            <h3>参与招募</h3>
            <p className="small" style={{ margin: '12px 0' }}>
              点击「一键参与」后在弹窗中选择岗位并提交申请。
            </p>
            {own ? (
              <Link className="btn" to={'/posts/' + id + '/applications'}>
                管理申请
              </Link>
            ) : (
              <button
                className="btn"
                disabled={ended || post.interaction_paused}
                onClick={() => authAction(() => setJoin(true))}
              >
                {ended ? '招募已结束' : post.interaction_paused ? '暂不可参与' : '一键参与'}
              </button>
            )}
            {!own && (
              <div style={{ marginTop: 12 }}>
                <button
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => authAction(() => void favorite())}
                >
                  {isFav ? '★ 已收藏' : '☆ 收藏招募'}
                </button>
              </div>
            )}
          </div>
          {user?.is_admin && !own && (
            <div className="panel">
              <h3>管理操作</h3>
              {takenDown ? (
                <>
                  <div className="notice warn" style={{ margin: '12px 0' }}>
                    该招募已被下架，可恢复上架。
                  </div>
                  <button className="btn secondary" disabled={busy} onClick={() => void adminRestore()}>
                    恢复上架
                  </button>
                </>
              ) : post.status === 'open' ? (
                <>
                  <Field label="下架理由（必填）">
                    <textarea
                      value={adminReason}
                      maxLength={1000}
                      onChange={(e) => setAdminReason(e.target.value)}
                    />
                  </Field>
                  <button
                    className="btn danger"
                    disabled={busy || !adminReason.trim()}
                    onClick={() => void adminTakedown()}
                  >
                    下架招募
                  </button>
                </>
              ) : (
                <p className="small muted">仅招募中的招募可以下架。</p>
              )}
            </div>
          )}
          <div className="panel">
            <h3>申请情况</h3>
            <p className="small" style={{ marginTop: 12 }}>
              目前有 {post.pending_count} 人申请中。申请资料仅发布者可查看。
            </p>
          </div>
          {!own && user?.verified && !user.banned && (
            <div className="panel">
              <h3>安全操作</h3>
              <div className="actions">
                <ReportButton type="post" targetId={post.id} />
                <BlockButton personId={post.owner_id} />
              </div>
            </div>
          )}
          {own && (
            <div className="panel">
              <h3>发布者工具</h3>
              <div className="actions">
                  <Link className="btn secondary" to={'/edit/' + id}>
                    编辑招募
                  </Link>
                <button className="btn secondary" disabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    const draft = await write<{ id: number }>(`/posts/${id}/copy-draft`, 'POST');
                    navigate('/publish?draft=' + draft.id);
                  } catch (error) { toast((error as Error).message); }
                  finally { setBusy(false); }
                }}>复制为新招募</button>
                <Link className="btn secondary" to={'/posts/' + id + '/applications'}>
                  管理申请
                </Link>
              </div>
            </div>
          )}
        </aside>
      </div>
      {join && (
        <Modal
          title={'一键参与 · ' + post.title}
          onClose={() => {
            setUploading(false);
            setJoin(false);
            setRole(undefined);
            setError('');
          }}
        >
          {post.roles.length === 0 ? (
            <div className="notice">
              该招募未设置岗位（通知 / 问卷类内容），暂不接受申请，可通过私信与发布者沟通。
            </div>
          ) : !role ? (
            <>
              <div className="notice">选择一个岗位提交申请；不同岗位可分别申请。</div>
              {post.roles.map((r) => (
                <div className="role" key={r.id}>
                  <div className="between">
                    <h3>{r.name}</h3>
                    <Badge>
                      {r.accepting === false
                        ? '已停止接收申请'
                        : r.accepted >= r.capacity
                          ? '岗位已满'
                          : '剩余 ' + (r.capacity - r.accepted) + ' 名'}
                    </Badge>
                  </div>
                  <p>{r.description}</p>
                  <Tags values={r.tags} />
                  <SchoolBadges schools={r.schools ?? []} />
                  <div className="progress">
                    <span style={{ width: `${(r.accepted / r.capacity) * 100}%` }} />
                  </div>
                  <div className="between">
                    <span className="small muted">
                      {r.grades?.join('、') || '不限年级'}　|　已录取 {r.accepted} / {r.capacity} 人
                    </span>
                    {roleAction(r)}
                  </div>
                </div>
              ))}
            </>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (uploading || busy) return;
                setBusy(true);
                setError('');
                try {
                  await write('/posts/' + id + '/applications', 'POST', {
                    role_id: role.id,
                    message,
                    experience,
                    resources: resources.map(({ filename: _filename, ...item }) => item),
                  });
                  setJoin(false);
                  setRole(undefined);
                  setMessage('');
                  setExperience('');
                  setResources([]);
                  toast('申请已提交，等待审核');
                  data.refresh();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <h3 style={{ margin: '18px 0' }}>申请岗位：{role.name}</h3>
              <Field label="申请留言（选填）">
                <textarea
                  value={message}
                  maxLength={2000}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </Field>
              <Field label="相关经历（选填）">
                <textarea
                  value={experience}
                  maxLength={3000}
                  onChange={(e) => setExperience(e.target.value)}
                />
              </Field>
              <p className="small muted">补充资料仅本人和招募发布者可见。</p>
              <ResourceEditor
                key={`${user?.id}:${id}`}
                purpose="application"
                value={resources}
                onChange={setResources}
                busy={busy}
                onUploading={setUploading}
              />
              <ErrorNote error={error} />
              <div className="actions" style={{ marginTop: 20 }}>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy || uploading}
                  onClick={() => setRole(undefined)}
                >
                  返回岗位
                </button>
                <button className="btn" disabled={busy || uploading}>
                  {busy ? '提交中…' : '提交申请'}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
      {withdrawal && (
        <Modal title="取消申请" onClose={() => setWithdrawal(undefined)}>
          <p style={{ margin: '18px 0' }}>确认取消「{withdrawal.roleName}」的申请？</p>
          <div className="actions">
            <button type="button" className="btn secondary" onClick={() => setWithdrawal(undefined)}>
              保留申请
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void withdrawApplication(withdrawal.id)}
            >
              确认取消申请
            </button>
          </div>
        </Modal>
      )}
      <LoginPromptModal
        open={loginAsk}
        onClose={() => setLoginAsk(false)}
        returnTo={'/detail/' + id}
      />
    </>
  );
}
