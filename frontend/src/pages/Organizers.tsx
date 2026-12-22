import { AdminFilter } from '../components/AdminFilter';
import { ADMIN_PAGE_SIZE, Pager } from '../components/Pager';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, useData, write, MESSAGE_POLL_MS } from '../api';
import { useSession } from '../context';
import type { ResourceItem, TopicPageData, TopicSummary } from '../types';
import { sameTopicPeriod, TopicPeriodInput } from '../components/TopicPeriodInput';
import { mergeDetails, TopicMergePicker } from '../components/TopicMergePicker';
import { ResourceEditor, resourceError, resourceInput } from '../components/ResourceEditor';
import { AttachmentFile } from '../components/AttachmentFile';
import { Badge, Header, Field, ErrorNote, LoadState, LoadingGate, Modal, Empty, date } from '../components/ui';

interface IdentityRequest {
  id: number;
  user_id: number;
  user_name?: string;
  organization: string;
  organization_id?: number | null;
  new_organization?: number;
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
  target_id: number;
  target_category: TopicSummary['category'];
  target_period: string;
  sources: { id: number; name: string; category: TopicSummary['category']; period: string; post_count?: number; has_information?: number }[];
  target_name: string;
  user_name?: string;
  statement: string;
  status: string;
  reason: string;
  created_at: string;
}
interface Organizer {
  id: number;
  name?: string;
  organization: string;
  organization_id: number;
  expires_at: string;
  active: boolean;
  banned?: number;
  revoked_at: string | null;
}
interface ClaimRequest {
  id: number;
  topic_id: number;
  identity_id: number;
  topic_name: string;
  period: string;
  organization: string;
  user_name: string;
  statement: string;
  status: string;
  reason: string;
  created_at: string;
}
interface OrganizerHome {
  identities: Organizer[];
  requests: IdentityRequest[];
  topics: TopicSummary[];
  merges: MergeRequest[];
  claims: ClaimRequest[];
}
interface OrganizerAdminData {
  requests: IdentityRequest[];
  organizers: Organizer[];
  organizations: { id: number; name: string }[];
  merges: MergeRequest[];
  claims: ClaimRequest[];
  events: { id: number; actor_name: string; action: string; detail: string; created_at: string; organization_id?: number | null }[];
}
const statusText: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '未通过',
};

const certificationText = { platform: '平台认证', organizer: '官方认证', '': '普通主题' };

export function TopicBadge({ topic, showOrganization = true }: { topic: TopicSummary; showOrganization?: boolean }) {
  return (
    <span className="topic-badges">
      <span className="tag">{topic.certification && '✓ '}{certificationText[topic.certification]}</span>
      {showOrganization && topic.organization && <span className="tag">{topic.organization}</span>}
    </span>
  );
}

function mergeTarget(request: MergeRequest) {
  return { category: request.target_category, period: request.target_period };
}

function MergeLinks({ request }: { request: MergeRequest }) {
  return (
    <>
      合并到：<Link to={'/topic/' + request.target_id}>{request.target_name}</Link>{mergeDetails(mergeTarget(request))}
      {request.sources.map((source) => (
        <span key={source.id}><br />来源：<Link to={'/topic/' + source.id}>{source.name}</Link>{mergeDetails(source, mergeTarget(request))}</span>
      ))}
    </>
  );
}

function RequestStatus({ status }: { status: string }) {
  return (
    <Badge color={status === 'pending' ? 'amber' : status === 'approved' ? 'green' : 'gray'}>
      {statusText[status]}
    </Badge>
  );
}

function IdentityEvidence({ request }: { request: IdentityRequest }) {
  return (
    <div className="actions">
      {request.proof_url && <a href={request.proof_url} target="_blank" rel="noreferrer">查看证明链接</a>}
      {request.filename && (
        <a href={'/api/organizer/requests/' + request.id + '/proof'}>下载证明：{request.filename}</a>
      )}
    </div>
  );
}

async function encodeFile(file: File) {
  if (file.size > 5 * 1024 * 1024 || file.size === 0) throw new Error('附件大小需在 5 MB 以内');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { filename: file.name, content_base64: btoa(binary) };
}

function ApplyIdentity({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proof, setProof] = useState<File>();
  const [newOrganization, setNewOrganization] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      await write('/organizer/requests', 'POST', {
        organization: fields.organization,
        statement: fields.statement,
        proof_url: fields.proof_url,
        organization_id: fields.organization_id ? Number(fields.organization_id) : null,
        new_organization: newOrganization,
        proof: proof ? await encodeFile(proof) : null,
      });
      toast('身份申请已提交');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="申请组织者身份" onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="topic-info-form">
        <Field label="组织名称"><input name="organization" required maxLength={100} /></Field>
        <Field label="已有组织编号（同名组织须填写）">
          <input name="organization_id" type="number" min={1} step={1} disabled={newOrganization} />
        </Field>
        <label className="small">
          <input type="checkbox" checked={newOrganization} onChange={(event) => setNewOrganization(event.target.checked)} />
          登记独立的同名组织
        </label>
        <Field label="申请说明"><textarea name="statement" required maxLength={3000} /></Field>
        <p className="small muted">请至少提供一项证明。证明仅本人和管理员可查看。</p>
        <Field label="证明链接"><input name="proof_url" type="url" maxLength={1000} /></Field>
        <Field label="证明附件（PDF、DOCX、图片或 TXT，最多 5 MB）">
          <input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
            onChange={(e) => setProof(e.target.files?.[0])} />
        </Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>{busy ? '提交中…' : '提交申请'}</button>
      </form>
    </Modal>
  );
}

export function Organizers() {
  const { toast } = useSession();
  const home = useData<OrganizerHome>('/organizer', 0, true, true);
  const data = home.data;
  const ready = data !== undefined || Boolean(home.error);
  const [applying, setApplying] = useState(false);
  const [creatingFor, setCreatingFor] = useState<Organizer>();
  const [claimingFor, setClaimingFor] = useState<Organizer>();
  const [editing, setEditing] = useState<TopicSummary>();
  const [merging, setMerging] = useState<TopicSummary>();
  const identities = [...(data?.identities ?? [])].sort((a, b) => Number(b.active) - Number(a.active));
  const applications = data ? [
    ...data.requests.map((request) => ({ kind: 'identity' as const, request })),
    ...data.claims.map((request) => ({ kind: 'claim' as const, request })),
    ...data.merges.map((request) => ({ kind: 'merge' as const, request })),
  ].sort((a, b) => (
    Number(b.request.status === 'pending') - Number(a.request.status === 'pending')
    || b.request.created_at.localeCompare(a.request.created_at)
  )) : [];

  return (
    <LoadingGate ready={ready}>
      <Header title="组织者工作台">
        <button className="btn" onClick={() => setApplying(true)}>申请组织者身份</button>
      </Header>
      <LoadState {...home} retry={home.refresh} />
      {data && (
        <div className="panel-stack">
          <section aria-labelledby="my-organizations">
            <h2 id="my-organizations">我的组织</h2>
            {!identities.length && <p className="notice">身份审核通过后，可在这里创建和管理该组织的主题。</p>}
            <div className="organizer-grid">
              {identities.map((identity) => {
                const topics = data.topics.filter((topic) => topic.organization_id === identity.organization_id);
                topics.sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
                return (
                  <article className="panel organizer-card" key={identity.id}>
                    <div className="between organizer-card-heading">
                      <h3>{identity.organization}</h3>
                      <Badge color={identity.active ? 'green' : 'gray'}>
                        {identity.revoked_at ? '已撤销' : identity.active ? '有效' : '已到期'}
                      </Badge>
                    </div>
                    <p className="small muted">组织编号 #{identity.organization_id}</p>
                    <p className="small muted">有效期至 {new Date(identity.expires_at).toLocaleDateString('zh-CN')}</p>
                    {identity.active && (
                      <>
                        {topics.length ? (
                          <ul className="organizer-topic-list">
                            {topics.map((topic) => (
                              <li key={topic.id}>
                                <Link to={'/topic/' + topic.id}>{topic.name}</Link>
                                <span className="small muted">{[topic.category, topic.period, topic.status === 'archived' && '已归档'].filter(Boolean).join(' · ')}</span>
                                <TopicBadge topic={topic} showOrganization={false} />
                                {topic.status === 'active' && (
                                  <div className="actions">
                                    <button className="link" onClick={() => setEditing(topic)}>编辑资料</button>
                                    <button className="link" onClick={() => setMerging(topic)}>申请合并</button>
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        ) : <p className="muted">该组织暂时没有主题。</p>}
                        <div className="actions">
                          <button className="btn secondary" onClick={() => setCreatingFor(identity)}>创建官方主题</button>
                          <button className="btn secondary" onClick={() => setClaimingFor(identity)}>接管平台认证主题</button>
                        </div>
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
          <section className="panel my-organizer-requests" aria-labelledby="my-organizer-requests">
            <h2 id="my-organizer-requests">我的申请</h2>
            {!applications.length && <p className="muted">暂无身份、接管或合并申请。</p>}
            {applications.map(({ kind, request }) => {
              const type = kind === 'identity' ? '身份申请' : kind === 'claim' ? '主题接管' : '主题合并';
              return (
                <article className="organizer-request" key={kind + request.id}>
                  <div className="organizer-request-header">
                    <div className="organizer-request-meta">
                      <span>{type}</span>
                      <time dateTime={request.created_at}>{new Date(request.created_at).toLocaleDateString('zh-CN')}</time>
                    </div>
                    <RequestStatus status={request.status} />
                  </div>
                  <h3 className="organizer-request-title">
                    {kind === 'claim'
                      ? <Link to={'/topic/' + request.topic_id}>{request.topic_name}</Link>
                      : kind === 'merge'
                        ? <><span className="organizer-request-label">合并至：</span><Link to={'/topic/' + request.target_id}>{request.target_name}</Link></>
                        : request.organization}
                  </h3>
                  {kind === 'claim' && <p className="organizer-request-context">{[request.period, `组织：${request.organization}`].filter(Boolean).join(' · ')}</p>}
                  {kind === 'merge' && <p className="organizer-request-context">{request.target_category} · {request.target_period || '学期 / 届次未填写'}</p>}
                  {request.reason && <p className="organizer-request-reason"><span className="organizer-request-label">审核说明：</span>{request.reason}</p>}
                  <details className="organizer-request-details">
                    <summary>申请详情{kind === 'merge' && ` · ${request.sources.length} 个来源主题`}</summary>
                    <div className="organizer-request-detail-body">
                      {kind === 'merge' && (
                        <div>
                          <h4>来源主题</h4>
                          <ul className="organizer-request-sources">
                            {request.sources.map((source) => {
                              const differences = [
                                source.category !== request.target_category && '跨分类',
                                !sameTopicPeriod(source.period, request.target_period) && '跨学期或届次',
                              ].filter(Boolean);
                              return (
                                <li key={source.id}>
                                  <Link to={'/topic/' + source.id}>{source.name}</Link>
                                  <p className="organizer-request-context">{source.category} · {source.period || '学期 / 届次未填写'}{differences.length > 0 && <span className="organizer-request-difference"> · {differences.join('、')}</span>}</p>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                      <div>
                        <h4>申请说明</h4>
                        <p className="organizer-request-statement">{request.statement}</p>
                      </div>
                      {kind === 'identity' && <IdentityEvidence request={request} />}
                    </div>
                  </details>
                </article>
              );
            })}
          </section>
        </div>
      )}
      {applying && <ApplyIdentity onClose={() => setApplying(false)} onSaved={() => {
        setApplying(false);
        home.refresh();
      }} />}
      {creatingFor && <CreateTopic identity={creatingFor} onClose={() => setCreatingFor(undefined)} onSaved={() => {
        setCreatingFor(undefined);
        home.refresh();
      }} />}
      {claimingFor && <ClaimForm identity={claimingFor} claims={data?.claims ?? []} onClose={() => setClaimingFor(undefined)} onSaved={() => {
        setClaimingFor(undefined);
        home.refresh();
      }} />}
      {editing && <EditInfo topic={editing} onClose={() => setEditing(undefined)} onSaved={() => {
        setEditing(undefined);
        home.refresh();
        toast('主题资料已保存');
      }} />}
      {merging && <MergeForm topic={merging} onClose={() => setMerging(undefined)} onSaved={() => {
        setMerging(undefined);
        home.refresh();
      }} />}
    </LoadingGate>
  );
}

function CreateTopic({
  onClose,
  onSaved,
  identity,
}: {
  onClose: () => void;
  onSaved: () => void;
  identity: Organizer;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [existingTopic, setExistingTopic] = useState<number>();
  const [category, setCategory] = useState('学科竞赛');
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [uploading, setUploading] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || uploading) return;
    const invalid = resourceError(resources);
    if (invalid) return setError(invalid);
    setBusy(true);
    setError('');
    setExistingTopic(undefined);
    try {
      const fields = Object.fromEntries(new FormData(e.currentTarget));
      await write('/topics', 'POST', { ...fields, identity_id: identity.id, resources: resourceInput(resources) });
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
    <Modal title="创建官方主题" onClose={() => !busy && !uploading && onClose()}>
      <form className="topic-info-form" onSubmit={submit}>
        <p>代表组织：{identity.organization}</p>
        <p className="notice">主题发布后，名称和分类默认锁定；如需更正请联系管理员。</p>
        <Field label="分类 *">
          <select name="category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option>学科竞赛</option>
            <option>课程项目</option>
            <option>学术科研</option>
            <option>兴趣活动</option>
            <option>公益实践</option>
          </select>
        </Field>
        <Field label="主题名称 *">
          <input name="name" required maxLength={100} />
        </Field>
        {(category === '课程项目' || category === '学科竞赛') && (
          <Field label={category === '学科竞赛' ? '届次 / 年份 *' : '学期 *'}><TopicPeriodInput key={category} category={category} name="period" /></Field>
        )}
        <Field label="主题介绍">
          <textarea name="description" maxLength={10000} rows={6} />
        </Field>
        <ResourceEditor purpose="topic" value={resources} onChange={setResources} busy={busy} onUploading={setUploading} />
        <ErrorNote error={error} />
        {existingTopic && <Link to={'/topic/' + existingTopic} onClick={onClose}>打开已有主题</Link>}
        <button className="btn" disabled={busy || uploading}>
          {busy ? '发布中…' : '发布主题'}
        </button>
      </form>
    </Modal>
  );
}

function TopicResources({ topic }: { topic: TopicSummary }) {
  const resources = topic.resources ?? [];
  return (
    <>
      {topic.official_url && <p><a href={topic.official_url} target="_blank" rel="noreferrer">官方链接 ↗</a></p>}
      {!!resources.length && (
        <ul className="organizer-topic-list">
          {resources.map((item, index) => (
            <li key={item.attachment_id ?? 'link-' + index}>
              {item.type === 'link'
                ? <a href={item.content} target="_blank" rel="noreferrer">{item.title} ↗</a>
                : <><span>{item.title}</span><AttachmentFile filename={item.filename || '附件'} url={'/api/topic-attachments/' + item.attachment_id} /></>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function TopicInfo({ detail, refresh }: { detail: TopicPageData; refresh: () => void }) {
  const { user, toast } = useSession();
  const [editing, setEditing] = useState(false);
  const topic = detail.topic;
  return (
    <section className="panel topic-information">
      <h2>主题介绍</h2>
      <dl className="topic-facts">
        <div><dt>负责组织</dt><dd>{topic.organization || '暂无'}{topic.organization_id && <small> · #{topic.organization_id}</small>}</dd></div>
        <div>
          <dt>组织者</dt>
          <dd>{detail.organizer
            ? <Link to={'/person/' + detail.organizer.id}>{detail.organizer.name} · 查看个人主页</Link>
            : '暂无'}</dd>
        </div>
        <div>
          <dt>主题认证</dt>
          <dd>{certificationText[topic.certification]}</dd>
        </div>
      </dl>
      <p className="topic-description">{topic.description || '暂未补充主题介绍。'}</p>
      <TopicResources topic={topic} />
      {detail.merged_sources?.map((source) => (
        <details key={source.id}>
          <summary>合并来源资料 · {source.name}</summary>
          {source.description && <p className="topic-description">{source.description}</p>}
          <TopicResources topic={source} />
        </details>
      ))}
      {(detail.can_request_merge || detail.can_claim) && <Link to="/organizer">前往组织者工作台</Link>}
      {user?.is_admin && detail.can_edit && (
        <div className="actions">
          <button className="btn secondary" onClick={() => setEditing(true)}>编辑主题资料</button>
        </div>
      )}
      {user?.is_admin && topic.certification !== 'organizer' && <CertificationEditor topic={topic} refresh={refresh} />}
      {editing && (
        <EditInfo topic={topic} onClose={() => setEditing(false)} onSaved={() => {
          setEditing(false);
          refresh();
          toast('主题资料已保存');
        }} />
      )}
    </section>
  );
}

function EditInfo({ topic, onClose, onSaved }: {
  topic: TopicSummary;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [resources, setResources] = useState<ResourceItem[]>(() => [
    ...(topic.official_url ? [{ title: '官方链接', type: 'link' as const, content: topic.official_url, attachment_id: null }] : []),
    ...(topic.resources ?? []),
  ]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || uploading) return;
    const invalid = resourceError(resources);
    if (invalid) return setError(invalid);
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try {
      await write('/topics/' + topic.id + '/info', 'PATCH', {
        ...fields, official_url: '', resources: resourceInput(resources),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="编辑主题资料" onClose={() => !busy && !uploading && onClose()}>
      <form onSubmit={submit} className="topic-info-form">
        <p>{topic.name} · {topic.category}</p>
        <Field label="主题介绍">
          <textarea name="description" defaultValue={topic.description} maxLength={10000} rows={8} />
        </Field>
        <ResourceEditor purpose="topic" value={resources} onChange={setResources} busy={busy} onUploading={setUploading} />
        <ErrorNote error={error} />
        <button className="btn" disabled={busy || uploading}>{busy ? '保存中…' : '保存'}</button>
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

function ClaimForm({ identity, claims, onClose, onSaved }: {
  identity: Organizer;
  claims: ClaimRequest[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const data = useData<TopicSummary[]>('/organizer/topic-options');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useSession();
  const pendingTopics = new Set(claims
    .filter((claim) => claim.identity_id === identity.id && claim.status === 'pending')
    .map((claim) => claim.topic_id));
  const options = data.data?.filter((topic) => topic.status === 'active' && topic.certification === 'platform'
    && !topic.organization && !pendingTopics.has(topic.id)) ?? [];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await write('/topics/' + fields.get('topic_id') + '/claim-requests', 'POST', {
        identity_id: identity.id,
        statement: fields.get('statement'),
      });
      toast('接管申请已提交');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="接管平台认证主题" onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="topic-info-form">
        <p>代表组织：{identity.organization}</p>
        <LoadState {...data} retry={data.refresh} />
        {data.data && !options.length && <p className="muted">暂无可申请接管的平台认证主题。</p>}
        {!!options.length && <>
          <Field label="平台认证主题">
            <select name="topic_id" aria-label="平台认证主题" required defaultValue="">
              <option value="" disabled>请选择主题</option>
              {options.map((topic) => (
                <option key={topic.id} value={topic.id}>{[topic.name, topic.category, topic.period].filter(Boolean).join(' · ')}</option>
              ))}
            </select>
          </Field>
          <Field label="接管理由"><textarea name="statement" required maxLength={2000} /></Field>
          <ErrorNote error={error} />
          <button className="btn" disabled={busy}>提交审核</button>
        </>}
      </form>
    </Modal>
  );
}

function MergeForm({ topic, onClose, onSaved }: { topic: TopicSummary; onClose: () => void; onSaved: () => void }) {
  const data = useData<TopicSummary[]>('/organizer/topic-options');
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { toast } = useSession();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !selected.length) return;
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await write('/topic-merge-requests', 'POST', {
        source_ids: selected,
        target_id: topic.id,
        statement: fields.get('statement'),
      });
      toast('合并申请已提交');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="申请合并主题" onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="topic-info-form">
        <p className="small muted">审核通过后，招募和别名会迁移至目标主题，原链接会跳转。来源介绍和资料会在目标页保留。</p>
        <LoadState {...data} retry={data.refresh} />
        {data.data && <TopicMergePicker target={topic} topics={data.data} selected={selected} onChange={setSelected} busy={busy} />}
        {data.data && selected.length > 0 && <ul>
          {data.data.filter((source) => selected.includes(source.id)).map((source) => (
            <li key={source.id}>{source.name}{mergeDetails(source, topic)}</li>
          ))}
        </ul>}
        <Field label="合并理由"><textarea name="statement" required maxLength={2000} /></Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy || !selected.length}>提交审核</button>
      </form>
    </Modal>
  );
}

type ClaimImpact = { approved: ClaimRequest; competing: ClaimRequest[] };

export function OrganizerAdmin() {
  const data = useData<OrganizerAdminData>('/admin/organizers', MESSAGE_POLL_MS, true, true);
  const ready = data.data !== undefined || Boolean(data.error);
  const [params] = useSearchParams();
  const requestedView = params.get('view');
  const view = requestedView && ['identity', 'merge', 'claim', 'history', 'identities'].includes(requestedView)
    ? requestedView : 'identity';
  const [identityStatus, setIdentityStatus] = useState('all');
  const [page, setPage] = useState(0);
  const { toast } = useSession();
  const [operation, setOperation] = useState<{
    path: string;
    label: string;
    approve?: boolean;
    claimImpact?: ClaimImpact;
    identity?: Organizer;
    mergeImpact?: MergeRequest;
  }>();
  const [reason, setReason] = useState('');
  const [validDays, setValidDays] = useState(365);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState<{ id: number; name: string }>();
  const isHistory = view === 'history';
  const requests = (view === 'identity' || isHistory)
    ? (data.data?.requests ?? []).filter((r) => isHistory ? r.status !== 'pending' : r.status === 'pending') : [];
  const merges = (view === 'merge' || isHistory)
    ? (data.data?.merges ?? []).filter((m) => isHistory ? m.status !== 'pending' : m.status === 'pending') : [];
  const claims = (view === 'claim' || isHistory)
    ? (data.data?.claims ?? []).filter((c) => isHistory ? c.status !== 'pending' : c.status === 'pending') : [];
  const requestPendingCount = data.data?.requests.filter((r) => r.status === 'pending').length;
  const mergePendingCount = data.data?.merges.filter((m) => m.status === 'pending').length;
  const claimPendingCount = data.data?.claims.filter((c) => c.status === 'pending').length;
  const emptyTitle = view === 'identity' ? '暂无待审核身份申请'
    : view === 'merge' ? '暂无待审核主题合并申请'
    : view === 'claim' ? '暂无待审核主题接管申请'
    : '暂无审核历史';
  const emptyView = view !== 'identities' && (
    view === 'history'
      ? !requests.length && !claims.length && !merges.length
      : view === 'identity' ? !requests.length
      : view === 'merge' ? !merges.length
      : !claims.length
  );
  const identities = view === 'identities' ? (data.data?.organizers ?? [])
    .filter((identity) => identityStatus === 'all'
      || (identityStatus === 'active' && identity.active)
      || (identityStatus === 'banned' && identity.banned)
      || (identityStatus === 'expired' && !identity.active && !identity.banned))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.expires_at.localeCompare(b.expires_at))
    : [];
  const claimsByTopic = new Map<number, ClaimRequest[]>();
  for (const claim of claims) {
    const group = claimsByTopic.get(claim.topic_id);
    if (group) group.push(claim);
    else claimsByTopic.set(claim.topic_id, [claim]);
  }
  // 后台列表翻页：各栏目按每页 50 条分页，历史栏目三类记录同步翻页。
  const claimGroups = [...claimsByTopic];
  const listTotal = view === 'identity' ? requests.length
    : view === 'merge' ? merges.length
    : view === 'claim' ? claimGroups.length
    : view === 'identities' ? identities.length
    : Math.max(requests.length, merges.length, claimGroups.length);
  const maxPage = Math.max(0, Math.ceil(listTotal / ADMIN_PAGE_SIZE) - 1);
  const currentPage = Math.min(page, maxPage);
  const pageRequests = requests.slice(currentPage * ADMIN_PAGE_SIZE, (currentPage + 1) * ADMIN_PAGE_SIZE);
  const pageMerges = merges.slice(currentPage * ADMIN_PAGE_SIZE, (currentPage + 1) * ADMIN_PAGE_SIZE);
  const pageClaims = claimGroups.slice(currentPage * ADMIN_PAGE_SIZE, (currentPage + 1) * ADMIN_PAGE_SIZE);
  const pageIdentities = identities.slice(currentPage * ADMIN_PAGE_SIZE, (currentPage + 1) * ADMIN_PAGE_SIZE);
  const hasNextPage = listTotal > (currentPage + 1) * ADMIN_PAGE_SIZE;
  useEffect(() => {
    setPage(0);
  }, [view]);

  function choose(path: string, label: string, approve?: boolean, details?: {
    claimImpact?: ClaimImpact;
    identity?: Organizer;
    mergeImpact?: MergeRequest;
  }) {
    setReason('');
    setValidDays(365);
    setError('');
    setOperation({ path, label, approve, ...details });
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
        ...(operation.claimImpact
          ? { competing_request_ids: operation.claimImpact.competing.map((claim) => claim.id) }
          : {}),
        ...((operation.path.includes('/organizer-requests/') && operation.approve) ||
        operation.path.endsWith('/validity')
          ? { valid_days: validDays }
          : {}),
      });
      if (operation.identity) toast(operation.path.endsWith('/revoke') ? '已撤销组织者身份' : '已更新身份有效期');
      setOperation(undefined);
      data.refresh();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.status === 409) {
        setOperation(undefined);
        data.refresh();
      }
    } finally {
      setBusy(false);
    }
  }
  async function rename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!renaming || busy) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError('');
    try {
      await write('/admin/organizations/' + renaming.id + '/rename', 'POST', fields);
      setRenaming(undefined);
      toast('组织名称已更新');
      data.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <LoadingGate ready={ready}>
      <Header
        title="组织者审核"
      >
        <button className="btn secondary" disabled={data.pending} onClick={data.refresh}>刷新列表</button>
      </Header>
      <nav className="tabs organizer-admin-views" aria-label="审核视图">
        <Link to="?view=identity" className={view === 'identity' ? 'active' : ''}
          aria-current={view === 'identity' ? 'page' : undefined}>
          身份申请审核{requestPendingCount !== undefined && '（' + requestPendingCount + '）'}
        </Link>
        <Link to="?view=merge" className={view === 'merge' ? 'active' : ''}
          aria-current={view === 'merge' ? 'page' : undefined}>
          主题合并申请审核{mergePendingCount !== undefined && '（' + mergePendingCount + '）'}
        </Link>
        <Link to="?view=claim" className={view === 'claim' ? 'active' : ''}
          aria-current={view === 'claim' ? 'page' : undefined}>
          主题接管申请审核{claimPendingCount !== undefined && '（' + claimPendingCount + '）'}
        </Link>
        <Link to="?view=history" className={view === 'history' ? 'active' : ''}
          aria-current={view === 'history' ? 'page' : undefined}>审核历史</Link>
        <Link to="?view=identities" className={view === 'identities' ? 'active' : ''}
          aria-current={view === 'identities' ? 'page' : undefined}>身份有效期</Link>
      </nav>
      <LoadState {...data} retry={data.refresh} />
      <ErrorNote error={operation ? undefined : error} />
      {data.data && emptyView && <Empty title={emptyTitle} />}
      {(view === 'identity' || isHistory) && !!pageRequests.length && <section className="panel">
        <h2>身份申请</h2>
        {pageRequests.map((r) => (
          <article key={r.id} className="notice">
            <h3>
              {r.user_name} · {r.organization} · {statusText[r.status]}
            </h3>
            {!!r.new_organization && <p className="small muted">申请登记独立的同名组织</p>}
            {r.organization_id && <p className="small muted">组织编号 #{r.organization_id}</p>}
            <p>{r.statement}</p>
            <IdentityEvidence request={r} />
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
      </section>}
      {view === 'identities' && data.data && <section className="panel identity-panel" aria-labelledby="identity-heading">
        <div className="identity-panel-heading">
          <h2 id="identity-heading">组织者身份</h2>
          {!!data.data.organizers.length && (
            <AdminFilter label="筛选身份状态" value={identityStatus} onChange={value => { setIdentityStatus(value); setPage(0); }}
              options={[["all", "全部状态"], ["active", "有效"], ["expired", "已到期"], ["banned", "账号已封禁"]]} />
          )}
        </div>
        {pageIdentities.length ? (
          <ul className="identity-list">
            {pageIdentities.map((identity) => (
              <li key={identity.id} className="identity-row">
                <div>
                  <div className="identity-name">
                    <h3>{identity.name}</h3>
                    <Badge color={identity.active ? 'green' : 'gray'}>{identity.banned ? '账号已封禁' : identity.active ? '有效' : '已到期'}</Badge>
                  </div>
                  <p className="muted">{identity.organization} · #{identity.organization_id}</p>
                </div>
                <div className="identity-expiry">
                  <span className="muted small">到期时间</span>
                  <time dateTime={identity.expires_at}>{date(identity.expires_at)}</time>
                </div>
                <div className="identity-actions">
                  <button className="btn secondary" disabled={Boolean(identity.banned)} onClick={() => choose(
                    '/admin/organizer-identities/' + identity.id + '/validity',
                    '调整组织者身份有效期', undefined, { identity },
                  )}>调整有效期</button>
                  <button className="btn danger" onClick={() => choose(
                    '/admin/organizer-identities/' + identity.id + '/revoke',
                    '撤销组织者身份', undefined, { identity },
                  )}>撤销身份</button>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="muted">{data.data.organizers.length ? '当前筛选下没有组织者身份。' : '暂无可调整的组织者身份。'}</p>}
      </section>}
      {view === 'identities' && <Pager page={currentPage} setPage={setPage} hasNext={hasNextPage} />}
      {view === 'identities' && !!data.data?.organizations.length && (
        <section className="panel">
          <h2>组织</h2>
          <div className="identity-list">
            {data.data.organizations.map((organization) => (
              <article key={organization.id} className="identity-row">
                <span>{organization.name} · #{organization.id}</span>
                <button className="btn secondary" onClick={() => { setError(''); setRenaming(organization); }}>修改名称</button>
              </article>
            ))}
          </div>
        </section>
      )}
      {(view === 'claim' || isHistory) && !!pageClaims.length && <section className="panel">
        <h2>主题接管申请</h2>
        {pageClaims.map(([topicId, group]) => (
          <div className="organizer-request" key={topicId}>
            <div className="between organizer-card-heading">
              <h3><Link to={'/topic/' + topicId}>{group[0].topic_name}{group[0].period && ' · ' + group[0].period}</Link></h3>
              <span className="small muted">{group.length} 条{view === 'claim' ? '待审核' : ''}申请</span>
            </div>
            <div className="organizer-grid">
              {group.map((claim) => (
                <article className="notice organizer-claim-card" key={claim.id}>
                  <div className="between organizer-card-heading">
                    <h4>{claim.organization}</h4>
                    <RequestStatus status={claim.status} />
                  </div>
                  <p className="small muted">申请人：{claim.user_name}</p>
                  <p>{claim.statement}</p>
                  {claim.reason && <p>审核说明：{claim.reason}</p>}
                  {claim.status === 'pending' && (
                    <div className="actions">
                      <button className="btn" onClick={() => choose(
                        '/admin/topic-claim-requests/' + claim.id + '/review', '通过主题接管申请', true,
                        { claimImpact: { approved: claim, competing: group.filter((other) => other.id !== claim.id) } },
                      )}>通过</button>
                      <button className="btn secondary" onClick={() => choose(
                        '/admin/topic-claim-requests/' + claim.id + '/review', '驳回主题接管申请', false,
                      )}>驳回</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </div>
        ))}
      </section>}
      {(view === 'merge' || isHistory) && !!pageMerges.length && <section className="panel">
        <h2>主题合并申请</h2>
        {pageMerges.map((r) => (
          <article className="notice" key={r.id}>
            <h3>
              {r.user_name} · {statusText[r.status]}
            </h3>
            <p>
              <MergeLinks request={r} />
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
                      { mergeImpact: r },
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
      </section>}
      {view === 'history' && !!data.data?.events.length && <details className="panel">
        <summary>最近操作记录</summary>
        {data.data?.events.map((e) => (
          <p key={e.id}>
            {new Date(e.created_at).toLocaleString('zh-CN')} · {e.actor_name} · {e.action} ·{' '}
            {e.organization_id && <>组织 #{e.organization_id} · </>}{e.detail}
          </p>
        ))}
      </details>}
      {view !== 'identities' && <Pager page={currentPage} setPage={setPage} hasNext={hasNextPage} />}
      {renaming && (
        <Modal title="修改组织名称" onClose={() => !busy && setRenaming(undefined)}>
          <form className="topic-info-form" onSubmit={rename}>
            <p>组织编号 #{renaming.id}，现有主题与组织者身份会更新显示名称。</p>
            <Field label="新名称"><input name="name" defaultValue={renaming.name} required maxLength={100} /></Field>
            <Field label="操作原因"><textarea name="reason" required maxLength={1000} /></Field>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>{busy ? '保存中…' : '保存名称'}</button>
          </form>
        </Modal>
      )}
      {operation && (
        <Modal title={operation.label} onClose={() => !busy && setOperation(undefined)}>
          <form className="topic-info-form" onSubmit={submit}>
            {operation.identity && (
              <div className="notice">
                <strong>{operation.identity.name} · {operation.identity.organization}</strong>
                <p>当前到期时间 <time dateTime={operation.identity.expires_at}>{date(operation.identity.expires_at)}</time></p>
              </div>
            )}
            {operation.claimImpact && (
              <div className="notice">
                <p>通过后，「{operation.claimImpact.approved.organization}」将成为「{operation.claimImpact.approved.topic_name}」的负责组织。</p>
                {!!operation.claimImpact.competing.length && (
                  <>
                    <p>以下待审申请将同时被驳回。</p>
                    <ul>
                      {operation.claimImpact.competing.map((claim) => (
                        <li key={claim.id}>{claim.organization} · {claim.user_name}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            {operation.mergeImpact && (
              <div className="notice">
                <p>合并到：{operation.mergeImpact.target_name}{mergeDetails(mergeTarget(operation.mergeImpact))}</p>
                <p>迁移的招募将同步改为目标分类。</p>
                <ul>
                  {operation.mergeImpact.sources.map((source) => (
                    <li key={source.id}>{source.name}{mergeDetails(source, mergeTarget(operation.mergeImpact!))} · 迁移 {source.post_count ?? 0} 条招募
                      {!!source.has_information && ' · 介绍和资料保留在目标主题'}</li>
                  ))}
                </ul>
              </div>
            )}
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
            <button className={operation.path.endsWith('/revoke') ? 'btn danger' : 'btn'} disabled={busy}>
              确认
            </button>
          </form>
        </Modal>
      )}
    </LoadingGate>
  );
}
