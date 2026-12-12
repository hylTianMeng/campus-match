import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, useData, write } from '../api';
import { useSession } from '../context';
import type { TopicPageData, TopicSummary } from '../types';
import { sameTopicPeriod, TopicPeriodInput } from '../components/TopicPeriodInput';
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
  name?: string;
  organization: string;
  title: string;
  expires_at: string;
  active: boolean;
  revoked_at: string | null;
}
interface ClaimRequest {
  id: number;
  topic_id: number;
  topic_name: string;
  period: string;
  organization: string;
  user_name: string;
  statement: string;
  status: string;
  reason: string;
}
interface OrganizerHome {
  active: boolean;
  identities: Organizer[];
  requests: IdentityRequest[];
  topics: TopicSummary[];
  merges: MergeRequest[];
  claims: ClaimRequest[];
}
interface OrganizerAdminData {
  requests: IdentityRequest[];
  organizers: Organizer[];
  merges: MergeRequest[];
  claims: ClaimRequest[];
  events: { id: number; actor_name: string; action: string; detail: string; created_at: string }[];
}
const statusText: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '未通过',
};

export function TopicBadge({ topic }: { topic: TopicSummary }) {
  const label = topic.certification === 'platform' ? '✓ 平台认证'
    : topic.certification === 'organizer' ? '✓ 组织方认证' : '';
  const text = [label, topic.organization].filter(Boolean).join(' · ');
  return text ? <span className="tag">{text}</span> : null;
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
      <Header title="组织者与主题" sub="申请组织者身份，创建或管理所属组织的官方主题。" />
      <LoadState {...home} retry={home.refresh} />
      <ErrorNote error={error} />
      {home.data && (
        <>
          <section className="panel">
            <h2>组织者身份</h2>
            {home.data.identities.map((identity) => (
              <p key={identity.id}>
                {identity.organization} · {identity.title} · {identity.revoked_at ? '已撤销' : identity.active ? '有效' : '已到期'}
                <br />
                有效期至 {new Date(identity.expires_at).toLocaleString('zh-CN')}
              </p>
            ))}
            <p className="muted">可分别申请多个组织的身份。证明链接和附件仅本人及管理员可查看。</p>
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
              <h2>所属组织的主题</h2>
              <button className="btn" disabled={!home.data.active} onClick={() => setCreate(true)}>
                创建官方主题
              </button>
            </div>
            {!home.data.topics.length && (
              <p className="muted">
                所属组织暂时没有主题。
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
            <h2>我的主题接管申请</h2>
            {!home.data.claims.length && <p className="muted">可在尚无负责组织的主题详情中申请接管。</p>}
            {home.data.claims.map((claim) => (
              <p key={claim.id}>
                <Link to={'/topic/' + claim.topic_id}>{claim.topic_name} · {claim.period}</Link>
                {' · '}{claim.organization} · {statusText[claim.status]}
                {claim.reason && '：' + claim.reason}
              </p>
            ))}
          </section>
          <section className="panel">
            <h2>我的合并申请</h2>
            {!home.data.merges.length && (
              <p className="muted">可在所属组织的主题详情申请合并同届次的相似主题。</p>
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
      {create && home.data && (
        <CreateTopic
          identities={home.data.identities.filter((identity) => identity.active)}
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
  identities,
}: {
  onClose: () => void;
  onSaved: () => void;
  identities?: Organizer[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [existingTopic, setExistingTopic] = useState<number>();
  const [category, setCategory] = useState('学科竞赛');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setExistingTopic(undefined);
    try {
      const { identity_id, ...fields } = Object.fromEntries(new FormData(e.currentTarget));
      await write('/topics', 'POST', { ...fields, identity_id: identity_id ? Number(identity_id) : null });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status === 409) {
        const topicId = (e.detail as { topic_id?: number } | undefined)?.topic_id;
        if (topicId) setExistingTopic(topicId);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={identities ? '创建官方主题' : '创建主题'} onClose={onClose}>
      <form className="topic-info-form" onSubmit={submit}>
        {identities && <OrganizationField identities={identities} />}
        <Field label="分类">
          <select name="category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option>学科竞赛</option>
            <option>课程项目</option>
            <option>学术科研</option>
            <option>兴趣活动</option>
            <option>公益实践</option>
          </select>
        </Field>
        <Field label="主题名称">
          <input name="name" required maxLength={100} />
        </Field>
        {(category === '课程项目' || category === '学科竞赛') && (
          <Field label="学期 / 届次"><TopicPeriodInput name="period" /></Field>
        )}
        <Field label="主题介绍（选填）">
          <textarea name="description" maxLength={10000} rows={6} />
        </Field>
        <Field label="官方链接（选填）">
          <input name="official_url" type="url" maxLength={1000} />
        </Field>
        <ErrorNote error={error} />
        {existingTopic && <Link to={'/topic/' + existingTopic} onClick={onClose}>打开已有主题</Link>}
        <button className="btn" disabled={busy}>
          {busy ? '发布中…' : '发布主题'}
        </button>
      </form>
    </Modal>
  );
}

function OrganizationField({ identities }: { identities: TopicPageData['claim_identities'] }) {
  return (
    <Field label="代表组织">
      <select name="identity_id" required defaultValue={identities.length === 1 ? identities[0].id : ''}>
        <option value="" disabled>请选择组织</option>
        {identities.map((identity) => (
          <option key={identity.id} value={identity.id}>{identity.organization} · {identity.title}</option>
        ))}
      </select>
    </Field>
  );
}

export function TopicInfo({ detail, refresh }: { detail: TopicPageData; refresh: () => void }) {
  const { user, toast } = useSession();
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const t = detail.topic;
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
      <div className="actions">
        {detail.can_edit && <button className="btn secondary" onClick={() => setEditing(true)}>编辑主题资料</button>}
        {detail.can_request_merge && <button className="btn secondary" onClick={() => setMerging(true)}>申请合并相似主题</button>}
        {!!detail.claim_identities.length && <button className="btn secondary" onClick={() => setClaiming(true)}>申请接管主题</button>}
      </div>
      {user?.is_admin && <CertificationEditor topic={t} refresh={refresh} />}
      {claiming && <ClaimForm detail={detail} onClose={() => setClaiming(false)} />}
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
      <summary>管理员：主题认证设置</summary>
      <form
        onSubmit={submit}
        className="topic-info-form"
        key={topic.certification}
      >
        <p className="small muted">平台认证前请在主题资料中补充官方来源链接。</p>
        <Field label="认证操作">
          <select name="certification" defaultValue="platform">
            <option value="platform">设置平台认证</option>
            <option value="">撤销主题认证</option>
          </select>
        </Field>
        <Field label="操作原因">
          <input name="reason" required maxLength={1000} />
        </Field>
        <ErrorNote error={error} />
        <button className="btn secondary" disabled={busy}>
          确认更新
        </button>
      </form>
    </details>
  );
}

function ClaimForm({ detail, onClose }: { detail: TopicPageData; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useSession();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await write('/topics/' + detail.topic.id + '/claim-requests', 'POST', {
        identity_id: Number(fields.get('identity_id')),
        statement: fields.get('statement'),
      });
      toast('接管申请已提交');
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="申请接管主题" onClose={onClose}>
      <form onSubmit={submit} className="topic-info-form">
        <p>{detail.topic.name} · {detail.topic.period}</p>
        <OrganizationField identities={detail.claim_identities} />
        <Field label="接管理由"><textarea name="statement" required maxLength={2000} /></Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>提交审核</button>
      </form>
    </Modal>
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
              ?.filter((t) => t.id !== topic.id && sameTopicPeriod(t.period, topic.period)
                && (!t.organization || t.organization === topic.organization))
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
        title="组织者与主题审核"
        sub="审核组织者身份、主题接管及合并申请。"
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
              {o.name} · {o.organization} · {o.title}
              <br />
              {o.active ? '有效' : '已到期'} ·
              有效期至：{new Date(o.expires_at).toLocaleString('zh-CN')}
            </p>
            <button
              className="btn secondary"
              onClick={() =>
                choose('/admin/organizer-identities/' + o.id + '/validity', '调整组织者身份有效期')
              }
            >
              调整有效期
            </button>
            <button
              className="btn secondary"
              onClick={() =>
                choose('/admin/organizer-identities/' + o.id + '/revoke', '撤销组织者身份')
              }
            >
              撤销身份
            </button>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>主题接管申请</h2>
        {!data.data?.claims.length && <p className="muted">暂无接管申请。</p>}
        {data.data?.claims.map((claim) => (
          <article className="notice" key={claim.id}>
            <h3>{claim.user_name} · {claim.organization} · {statusText[claim.status]}</h3>
            <Link to={'/topic/' + claim.topic_id}>{claim.topic_name} · {claim.period}</Link>
            <p>{claim.statement}</p>
            {claim.reason && <p>审核说明：{claim.reason}</p>}
            {claim.status === 'pending' && (
              <div className="actions">
                <button className="btn" onClick={() => choose('/admin/topic-claim-requests/' + claim.id + '/review', '通过主题接管申请', true)}>通过</button>
                <button className="btn secondary" onClick={() => choose('/admin/topic-claim-requests/' + claim.id + '/review', '驳回主题接管申请', false)}>驳回</button>
              </div>
            )}
          </article>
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
