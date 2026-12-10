import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useData, write } from '../api';
import { useSession } from '../context';
import type { TopicPageData, TopicSummary } from '../types';
import { Header, Field, ErrorNote, LoadState, Modal, Empty } from '../components/ui';

interface IdentityRequest {
  id: number;
  user_id: number;
  user_name?: string;
  organization: string;
  title: string;
  statement: string;
  proof_url: string;
  filename: string | null;
  status: string;
  reason: string;
  created_at: string;
  reviewed_at: string | null;
}
interface MergeRequest {
  id: number;
  source_id: number;
  target_id: number;
  source_name: string;
  target_name: string;
  user_name?: string;
  statement: string;
  status: string;
  reason: string;
}
interface Organizer {
  id: number;
  name: string;
  organization: string;
  organizer_title: string;
  organizer_expires_at: string;
}
interface OrganizerHome {
  expires_at: string | null;
  active: boolean;
  organization: string;
  title: string;
  requests: IdentityRequest[];
  topics: TopicSummary[];
  merges: MergeRequest[];
}
interface OrganizerAdminData {
  requests: IdentityRequest[];
  organizers: Organizer[];
  merges: MergeRequest[];
  events: { id: number; actor_name: string; action: string; detail: string; created_at: string }[];
}
const statusText: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '未通过',
};

export function TopicBadge({ topic }: { topic: TopicSummary }) {
  return topic.certification ? (
    <span className="tag">✓ {topic.certification === 'platform' ? '平台认证' : '组织方认证'}</span>
  ) : null;
}

async function encodeFile(file: File) {
  if (file.size > 5 * 1024 * 1024 || file.size === 0) throw new Error('附件大小需在 5 MB 以内');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { filename: file.name, content_base64: btoa(binary) };
}

export function Organizers() {
  const home = useData<OrganizerHome>('/organizer');
  const { toast } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proof, setProof] = useState<File>();
  const [create, setCreate] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      await write('/organizer/requests', 'POST', {
        ...fields,
        proof: proof ? await encodeFile(proof) : null,
      });
      toast('身份申请已提交');
      form.reset();
      setProof(undefined);
      home.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Header title="组织者与主题" sub="组织者身份通过审核后，可直接发布和维护自己的官方主题。" />
      <LoadState {...home} retry={home.refresh} />
      <ErrorNote error={error} />
      {home.data && (
        <>
          <section className="panel">
            <h2>{home.data.active ? '✓ 已认证组织者' : '组织者身份'}</h2>
            {home.data.active ? (
              <p>
                {home.data.organization} · {home.data.title}
                <br />
                有效期至：
                {home.data.expires_at && new Date(home.data.expires_at).toLocaleString('zh-CN')}
              </p>
            ) : (
              <>
                {home.data.expires_at && (
                  <p>
                    原身份已失效，有效期至：{new Date(home.data.expires_at).toLocaleString('zh-CN')}
                    。可重新申请或联系管理员续期。
                  </p>
                )}
                <p className="muted">
                  适用于赛事主办方、学生组织、课程助教和实验室等。证明链接和附件仅本人及管理员可查看。
                </p>
                {!home.data.requests.some((r) => r.status === 'pending') && (
                  <form onSubmit={submit} className="topic-info-form">
                    <Field label="组织名称">
                      <input name="organization" required maxLength={100} />
                    </Field>
                    <Field label="职务 / 身份">
                      <input name="title" required maxLength={100} />
                    </Field>
                    <Field label="申请说明">
                      <textarea name="statement" required maxLength={3000} />
                    </Field>
                    <Field label="证明链接（链接或附件至少提供一项）">
                      <input name="proof_url" type="url" maxLength={1000} />
                    </Field>
                    <Field label="证明附件（PDF、DOCX、图片或 TXT，最多 5 MB）">
                      <input
                        type="file"
                        accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
                        onChange={(e) => setProof(e.target.files?.[0])}
                      />
                    </Field>
                    <button className="btn" disabled={busy}>
                      {busy ? '提交中…' : '提交身份申请'}
                    </button>
                  </form>
                )}
              </>
            )}
            {home.data.requests.map((r) => (
              <div className="notice" key={r.id}>
                <b>
                  {r.organization} · {r.title} · {statusText[r.status]}
                </b>
                <p>{r.statement}</p>
                {r.reason && <p>审核说明：{r.reason}</p>}
                {r.proof_url && (
                  <a href={r.proof_url} target="_blank" rel="noreferrer">
                    查看证明链接
                  </a>
                )}{' '}
                {r.filename && (
                  <a href={'/api/organizer/requests/' + r.id + '/proof'}>下载证明：{r.filename}</a>
                )}
              </div>
            ))}
          </section>
          <section className="panel">
            <div className="between">
              <h2>我负责的主题</h2>
              <button className="btn" disabled={!home.data.active} onClick={() => setCreate(true)}>
                创建官方主题
              </button>
            </div>
            {!home.data.topics.length && (
              <p className="muted">
                暂无负责的主题。普通招募者创建主题不需要填写丰富介绍，也不要求设置负责人。
              </p>
            )}
            {home.data.topics.map((t) => (
              <p key={t.id}>
                <Link to={'/topic/' + t.id}>
                  {t.name} · {t.period}
                </Link>{' '}
                <TopicBadge topic={t} /> {t.status === 'archived' && '（已归档）'}
              </p>
            ))}
          </section>
          <section className="panel">
            <h2>我的合并申请</h2>
            {!home.data.merges.length && (
              <p className="muted">进入自己负责的主题，可申请合并相似主题。</p>
            )}
            {home.data.merges.map((r) => (
              <p key={r.id}>
                {r.source_name} → {r.target_name} · {statusText[r.status]}
                {r.reason && '：' + r.reason}
              </p>
            ))}
          </section>
        </>
      )}
      {create && (
        <CreateTopic
          onClose={() => setCreate(false)}
          onSaved={() => {
            setCreate(false);
            home.refresh();
          }}
        />
      )}
    </>
  );
}

export function CreateTopic({
  onClose,
  onSaved,
  official = true,
}: {
  onClose: () => void;
  onSaved: () => void;
  official?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await write('/topics', 'POST', Object.fromEntries(new FormData(e.currentTarget)));
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={official ? '创建官方主题' : '创建主题'} onClose={onClose}>
      <form className="topic-info-form" onSubmit={submit}>
        <Field label="分类">
          <select name="category">
            <option>学科竞赛</option>
            <option>课程项目</option>
          </select>
        </Field>
        <Field label="主题名称">
          <input name="name" required maxLength={100} />
        </Field>
        <Field label="学期 / 届次">
          <input name="period" required maxLength={60} />
        </Field>
        <Field label="主题介绍（选填）">
          <textarea name="description" maxLength={10000} rows={6} />
        </Field>
        <Field label="官方链接（选填）">
          <input name="official_url" type="url" maxLength={1000} />
        </Field>
        <p className="muted small">
          {official
            ? '发布后直接显示组织方认证。若同名同届主题已存在，请使用可区分的官方名称，再申请合并。'
            : '无需发布招募或指定负责人。创建后可在主题详情中编辑资料，并设置平台认证。'}
        </p>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>
          {busy ? '发布中…' : '发布主题'}
        </button>
      </form>
    </Modal>
  );
}

export function TopicInfo({ detail, refresh }: { detail: TopicPageData; refresh: () => void }) {
  const { user, toast } = useSession();
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const t = detail.topic;
  async function restore() {
    setBusy(true);
    setError('');
    try {
      await write('/topics/' + t.id + '/organizer-certification');
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel topic-information">
      <div className="between">
        <h2>主题介绍</h2>
        <TopicBadge topic={t} />
      </div>
      <p className="topic-description">{t.description || '暂未补充主题介绍。'}</p>
      {t.official_url && (
        <p>
          <a href={t.official_url} target="_blank" rel="noreferrer">
            查看官方链接 ↗
          </a>
        </p>
      )}
      {t.certified_at && (
        <p className="small muted">
          {t.certification === 'platform' ? '平台认证' : '组织方认证'} ·{' '}
          {new Date(t.certified_at).toLocaleDateString('zh-CN')}
        </p>
      )}
      {t.manager && (
        <p>
          认证负责人：<Link to={'/person/' + t.manager.id}>{t.manager.name}</Link> ·{' '}
          {t.manager.organization} · {t.manager.title}
        </p>
      )}
      {detail.can_edit && (
        <div className="actions">
          <button className="btn secondary" onClick={() => setEditing(true)}>
            编辑主题资料
          </button>
          {user &&
            t.manager?.id === user.id &&
            t.status === 'active' &&
            (t.certification ? (
              <button className="btn secondary" onClick={() => setMerging(true)}>
                申请合并相似主题
              </button>
            ) : (
              <button className="btn secondary" disabled={busy} onClick={restore}>
                恢复组织方认证
              </button>
            ))}
        </div>
      )}
      <ErrorNote error={error} />
      {user?.is_admin && <CertificationEditor topic={t} refresh={refresh} />}
      {editing && (
        <EditInfo
          topic={t}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            refresh();
            toast('主题资料已保存');
          }}
        />
      )}
      {merging && <MergeForm topic={t} onClose={() => setMerging(false)} />}
    </section>
  );
}

function EditInfo({
  topic,
  onClose,
  onSaved,
}: {
  topic: TopicSummary;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await write(
        '/topics/' + topic.id + '/info',
        'PATCH',
        Object.fromEntries(new FormData(e.currentTarget)),
      );
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="编辑主题资料" onClose={onClose}>
      <form onSubmit={submit} className="topic-info-form">
        <Field label="主题介绍">
          <textarea
            name="description"
            defaultValue={topic.description}
            maxLength={10000}
            rows={8}
          />
        </Field>
        <Field label="官方链接">
          <input
            name="official_url"
            type="url"
            defaultValue={topic.official_url}
            maxLength={1000}
          />
        </Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>
          保存
        </button>
      </form>
    </Modal>
  );
}

function CertificationEditor({ topic, refresh }: { topic: TopicSummary; refresh: () => void }) {
  const data = useData<OrganizerAdminData>('/admin/organizers');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + topic.id + '/certification', 'POST', {
        certification: fields.get('certification'),
        manager_id: fields.get('manager_id') ? Number(fields.get('manager_id')) : null,
        reason: fields.get('reason'),
      });
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>管理员：认证与负责人设置</summary>
      <form
        onSubmit={submit}
        className="topic-info-form"
        key={topic.certification + ':' + topic.manager?.id}
      >
        <p className="small muted">平台认证前请在主题资料中补充官方来源链接。可不指定负责人。</p>
        <Field label="认证操作">
          <select name="certification" defaultValue="platform">
            <option value="platform">设置平台认证</option>
            <option value="">撤销主题认证及负责人</option>
          </select>
        </Field>
        <Field label="负责人（可不选）">
          <select name="manager_id" defaultValue={topic.manager?.id ?? ''}>
            <option value="">无负责人</option>
            {data.data?.organizers.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} · {o.organization}
              </option>
            ))}
          </select>
        </Field>
        <Field label="操作原因">
          <input name="reason" required maxLength={1000} />
        </Field>
        <LoadState {...data} retry={data.refresh} />
        <ErrorNote error={error} />
        <button className="btn secondary" disabled={busy || data.loading || !!data.error}>
          确认更新
        </button>
      </form>
    </details>
  );
}

function MergeForm({ topic, onClose }: { topic: TopicSummary; onClose: () => void }) {
  const data = useData<TopicSummary[]>(
    '/topics?' + new URLSearchParams({ category: topic.category, for_posting: 'true' }),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useSession();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await write('/topic-merge-requests', 'POST', {
        source_id: Number(fields.get('source_id')),
        target_id: topic.id,
        statement: fields.get('statement'),
      });
      toast('合并申请已提交，审核通过前原主题保持不变');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="申请合并相似主题" onClose={onClose}>
      <form onSubmit={submit} className="topic-info-form">
        <p>
          合并到：{topic.name} · {topic.period}
          。管理员通过后，来源主题的招募将迁移至此，原链接保留跳转。
        </p>
        <LoadState {...data} retry={data.refresh} />
        <Field label="来源主题">
          <select name="source_id" required defaultValue="">
            <option value="" disabled>
              选择同分类主题
            </option>
            {data.data
              ?.filter((t) => t.id !== topic.id)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.period}
                  {t.certification ? '（已认证）' : ''}
                </option>
              ))}
          </select>
        </Field>
        <Field label="合并理由">
          <textarea name="statement" required maxLength={2000} />
        </Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy || data.loading || !!data.error}>
          提交审核
        </button>
      </form>
    </Modal>
  );
}

export function OrganizerAdmin() {
  const data = useData<OrganizerAdminData>('/admin/organizers');
  const [operation, setOperation] = useState<{ path: string; label: string; approve?: boolean }>();
  const [reason, setReason] = useState('');
  const [validDays, setValidDays] = useState(365);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function choose(path: string, label: string, approve?: boolean) {
    setReason('');
    setValidDays(365);
    setError('');
    setOperation({ path, label, approve });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!operation) return;
    setBusy(true);
    setError('');
    try {
      await write(operation.path, 'POST', {
        reason,
        ...(operation.approve !== undefined ? { approve: operation.approve } : {}),
        ...((operation.path.includes('/organizer-requests/') && operation.approve) ||
        operation.path.endsWith('/validity')
          ? { valid_days: validDays }
          : {}),
      });
      setOperation(undefined);
      data.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Header
        title="组织者与合并审核"
        sub="审核组织者身份及主题合并申请。组织者创建和编辑自己的主题无需审核。"
      >
        <Link className="btn secondary" to="/admin/topics">
          主题管理
        </Link>
      </Header>
      <LoadState {...data} retry={data.refresh} />
      <section className="panel">
        <h2>身份申请</h2>
        {data.data?.requests.length === 0 && <Empty title="暂无身份申请" />}
        {data.data?.requests.map((r) => (
          <article key={r.id} className="notice">
            <h3>
              {r.user_name} · {r.organization} · {r.title} · {statusText[r.status]}
            </h3>
            <p>{r.statement}</p>
            {r.proof_url && (
              <p>
                <a href={r.proof_url} target="_blank" rel="noreferrer">
                  查看证明链接
                </a>
              </p>
            )}
            {r.filename && (
              <p>
                <a href={'/api/organizer/requests/' + r.id + '/proof'}>下载证明：{r.filename}</a>
              </p>
            )}
            {r.reason && <p>审核说明：{r.reason}</p>}
            {r.status === 'pending' && (
              <div className="actions">
                <button
                  className="btn"
                  onClick={() =>
                    choose(
                      '/admin/organizer-requests/' + r.id + '/review',
                      '通过组织者身份申请',
                      true,
                    )
                  }
                >
                  通过
                </button>
                <button
                  className="btn secondary"
                  onClick={() =>
                    choose(
                      '/admin/organizer-requests/' + r.id + '/review',
                      '驳回组织者身份申请',
                      false,
                    )
                  }
                >
                  驳回
                </button>
              </div>
            )}
          </article>
        ))}
      </section>
      <section className="panel">
        <h2>组织者有效期管理</h2>
        {data.data?.organizers.map((o) => (
          <div className="between" key={o.id}>
            <p>
              {o.name} · {o.organization} · {o.organizer_title}
              <br />
              {new Date(o.organizer_expires_at).getTime() <= Date.now() ? '已到期' : '有效'} ·
              有效期至：{new Date(o.organizer_expires_at).toLocaleString('zh-CN')}
            </p>
            <button
              className="btn secondary"
              onClick={() =>
                choose('/admin/organizers/' + o.id + '/validity', '调整组织者身份有效期')
              }
            >
              调整有效期
            </button>
            <button
              className="btn secondary"
              onClick={() =>
                choose('/admin/organizers/' + o.id + '/revoke', '撤销组织者身份及其组织方主题认证')
              }
            >
              撤销身份
            </button>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>主题合并申请</h2>
        {!data.data?.merges.length && <p className="muted">暂无合并申请。</p>}
        {data.data?.merges.map((r) => (
          <article className="notice" key={r.id}>
            <h3>
              {r.user_name} · {statusText[r.status]}
            </h3>
            <p>
              <Link to={'/topic/' + r.source_id}>{r.source_name}</Link> →{' '}
              <Link to={'/topic/' + r.target_id}>{r.target_name}</Link>
            </p>
            <p>{r.statement}</p>
            {r.reason && <p>审核说明：{r.reason}</p>}
            {r.status === 'pending' && (
              <div className="actions">
                <button
                  className="btn"
                  onClick={() =>
                    choose(
                      '/admin/topic-merge-requests/' + r.id + '/review',
                      '通过合并申请并迁移来源主题招募',
                      true,
                    )
                  }
                >
                  通过并合并
                </button>
                <button
                  className="btn secondary"
                  onClick={() =>
                    choose('/admin/topic-merge-requests/' + r.id + '/review', '驳回合并申请', false)
                  }
                >
                  驳回
                </button>
              </div>
            )}
          </article>
        ))}
      </section>
      <details className="panel">
        <summary>最近操作记录</summary>
        {data.data?.events.map((e) => (
          <p key={e.id}>
            {new Date(e.created_at).toLocaleString('zh-CN')} · {e.actor_name} · {e.action} ·{' '}
            {e.detail}
          </p>
        ))}
      </details>
      {operation && (
        <Modal title={operation.label} onClose={() => !busy && setOperation(undefined)}>
          <form onSubmit={submit}>
            {((operation.path.includes('/organizer-requests/') && operation.approve) ||
              operation.path.endsWith('/validity')) && (
              <Field label="身份有效天数（从本次操作起）">
                <input
                  type="number"
                  required
                  min={1}
                  max={3650}
                  step={1}
                  value={validDays}
                  onChange={(e) => setValidDays(Number(e.target.value))}
                />
                <span className="muted">可设置 1–3650 天，到期自动失效。</span>
              </Field>
            )}
            <Field label="审核 / 操作原因">
              <textarea
                required
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>
              确认
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
