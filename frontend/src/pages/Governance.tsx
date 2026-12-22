import { AdminPendingBadge } from '../components/AdminPendingBadge';
import { AdminFilter } from '../components/AdminFilter';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { api, useData, write, refreshInbox, MESSAGE_POLL_MS } from '../api';
import { useSession } from '../context';
import { LOADING_DELAY_MS, useDelayedFlag } from '../loading';
import type { Person, ChatMessage } from '../types';
import { Header, LoadState, Empty, ErrorNote, Modal, Field, Badge, date, LoadingGate } from '../components/ui';
import { BlockButton } from '../components/SafetyActions';
import { MessageBody } from './Messages';
import { AttachmentFile } from '../components/AttachmentFile';

export function AdminNav() {
  const { adminPending } = useSession();
  return (
    <nav className="tabs admin-nav" aria-label="管理功能">
      {[
        ['/admin', '用户管理'],
        ['/admin/posts', '招募管理'],
        ['/admin/topics', '主题管理'],
        ['/admin/organizers', '组织者审核'],
        ['/admin/reports', '举报管理'],
        ['/admin/history', '处罚历史'],
      ].map(([path, label]) => (
        <NavLink end key={path} to={path}>
          {label}<AdminPendingBadge count={path === '/admin/organizers' ? adminPending?.organizers : path === '/admin/reports' ? adminPending?.reports : 0} />
        </NavLink>
      ))}
    </nav>
  );
}
export function AdminGuard({ children }: { children: React.ReactNode }) {
  const { user } = useSession();
  return user?.is_admin && !user.banned ? (
    <>
      <AdminNav />
      {children}
    </>
  ) : (
    <Empty title="需要正常管理员权限" />
  );
}
function Pager({
  page,
  setPage,
  count,
  pending = false,
}: {
  page: number;
  setPage: (value: number) => void;
  count?: number;
  pending?: boolean;
}) {
  // 翻页请求超过阈值才提示“正在加载…”，快请求不闪提示。
  const showLoading = useDelayedFlag(pending, LOADING_DELAY_MS);
  const [target, setTarget] = useState<number>();
  const sawPending = useRef(false);
  // 新一页数据就绪后再回到页面顶部：避免停在旧页底部时，新页变短导致视口被滚动夹取而“上移”。
  useEffect(() => {
    if (target === undefined || target !== page) {
      sawPending.current = false;
      return;
    }
    if (pending) {
      sawPending.current = true;
      return;
    }
    if (sawPending.current) {
      sawPending.current = false;
      setTarget(undefined);
      window.scrollTo({ top: 0 });
    }
  }, [target, page, pending]);
  function go(next: number) {
    if (pending) return;
    setTarget(next);
    setPage(next);
  }
  return (
    <div className="actions admin-pager" style={{ marginTop: 16 }}>
      <button className="btn secondary" disabled={page === 0 || pending} onClick={() => go(page - 1)}>
        上一页
      </button>
      <span className="admin-pager-page" role="status" aria-live="polite">
        {showLoading ? '正在加载…' : `第 ${page + 1} 页`}
      </span>
      <button
        className="btn secondary"
        disabled={pending || count === undefined || count < 50}
        onClick={() => go(page + 1)}
      >
        下一页
      </button>
    </div>
  );
}

export function BlockList() {
  const data = useData<Person[]>('/blocks', 0, true, true);
  const ready = data.data !== undefined || Boolean(data.error);
  return (
    <LoadingGate ready={ready}>
      <Header title="黑名单" sub="对方无法向你私信或申请你的招募，解除后旧申请保持原结果。" />
      <LoadState {...data} retry={data.refresh} />
      {data.data?.length === 0 && <Empty />}
      {!!data.data?.length && <div className="panel">
        {data.data?.map((p) => (
          <div className="row" key={p.id}>
            <div className="grow">
              <h3>{p.name}</h3>
            </div>
            <BlockButton personId={p.id} onChange={data.refresh} />
          </div>
        ))}
      </div>}
    </LoadingGate>
  );
}
interface Report {
  id: number;
  target_type: 'post' | 'message' | 'chat_message';
  target_id: number;
  target_summary: string;
  status: string;
  action: string;
  created_at: string;
  reason?: string;
  resolution?: string;
  subject_name?: string;
  reporter_id?: number;
  reporter_name?: string;
  admin_id?: number;
  resolved_at?: string;
  subject_message_id?: number | null;
  conversation?: {
    first_user_id: number;
    second_user_id: number;
    first_name?: string | null;
    second_name?: string | null;
  };
  chat?: { chat_id: number; post_id: number; title: string };
}
const statusName: Record<string, string> = {
  pending: '待处理',
  resolved: '已处理',
  dismissed: '已驳回',
};
export function OwnReports() {
  const [page, setPage] = useState(0),
    data = useData<Report[]>('/me/reports?limit=50&offset=' + page * 50, 0, true, true);
  const ready = data.data !== undefined || Boolean(data.error);
  return (
    <LoadingGate ready={ready}>
      <Header title="我的举报" sub="管理员人工核实后会发送处理结果。" />
      <LoadState {...data} retry={data.refresh} />
      {data.data?.length === 0 && <Empty />}
      {data.data?.map((r) => (
        <div className="panel panel-stack" key={r.id}>
          <div className="between personal-report-heading">
            <h3>
              举报 #{r.id} · {r.target_summary}
            </h3>
            <Badge>{statusName[r.status]}</Badge>
          </div>
          <p>{date(r.created_at)}</p>
        </div>
      ))}
      {(page > 0 || !!data.data?.length) && <Pager page={page} setPage={setPage} count={data.data?.length} pending={data.pending} />}
    </LoadingGate>
  );
}

export function ReportAdmin() {
  const [status, setStatus] = useState('pending'),
    [type, setType] = useState(''),
    [page, setPage] = useState(0);
  const data = useData<Report[]>(
    '/admin/reports?' +
      new URLSearchParams({ status, target_type: type, limit: '50', offset: String(page * 50) }),
    MESSAGE_POLL_MS,
    true,
    true,
  );
  const [selected, setSelected] = useState<Report>(),
    [action, setAction] = useState('dismiss'),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { toast } = useSession();
  return (
    <LoadingGate ready={data.data !== undefined || Boolean(data.error)}>
      <Header title="举报管理" />
      <div className="actions" style={{ marginBottom: 16 }}>
        <AdminFilter label="举报状态" value={status} onChange={value => { setStatus(value); setPage(0); }}
          options={[["", "全部状态"], ["pending", "待处理"], ["resolved", "已处理"], ["dismissed", "已驳回"]]} />
        <AdminFilter label="举报类型" value={type} onChange={value => { setType(value); setPage(0); }}
          options={[["", "全部类型"], ["post", "招募"], ["message", "私信会话"], ["chat_message", "群聊"]]} />
      </div>
      <LoadState {...data} retry={data.refresh} />
      {data.data?.length === 0 && <Empty />}
      {data.data?.map((r) => (
        <div className="panel panel-stack" key={r.id}>
          <div className="between">
            <h3>
              举报 #{r.id} · {r.target_summary}
            </h3>
            <Badge>{statusName[r.status]}</Badge>
          </div>
          <p>
            举报人：{r.reporter_name ?? '#' + r.reporter_id} · {date(r.created_at)}
          </p>
          <p className="bodycopy">举报说明：{r.reason}</p>
          <div className="actions">
            {r.target_type === 'post' && (
              <Link className="link" to={'/detail/' + r.target_id}>
                查看招募
              </Link>
            )}
            {r.conversation && (
              <Link className="link" to={'/admin/report-view?type=message&report=' + r.id}>
                查看会话
              </Link>
            )}
            {r.chat && (
              <Link className="link" to={'/admin/report-view?type=chat_message&report=' + r.id}>
                查看群聊
              </Link>
            )}
            {r.status === 'pending' && (
              <button
                className="btn"
                onClick={() => {
                  setSelected(r);
                  setReason('');
                  setError('');
                  setAction('dismiss');
                }}
              >
                核实并处理
              </button>
            )}
          </div>
          {r.resolution && (
            <p>
              处理记录：{r.resolution} · 管理员 #{r.admin_id} · {date(r.resolved_at ?? '')}
            </p>
          )}
        </div>
      ))}
      <Pager page={page} setPage={setPage} count={data.data?.length} pending={data.pending} />
      {selected && (
        <Modal title={'处理举报 #' + selected.id} onClose={() => !busy && setSelected(undefined)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              try {
                await write('/admin/reports/' + selected.id + '/resolve', 'POST', {
                  action,
                  reason,
                });
                setSelected(undefined);
                data.refresh();
                refreshInbox();
                toast('举报处理已完成');
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="处理方式">
              <select value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="dismiss">驳回举报</option>
                <option value="resolve">核实并记录处理</option>
                <option value="ban">核实并封禁用户</option>
                {selected.target_type === 'post' && (
                  <option value="take-down">核实并下架招募</option>
                )}
              </select>
            </Field>
            <Field label="核实结论与内部原因">
              <textarea
                required
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <p className="small muted">
              受处罚者仅收到安全摘要，举报者身份和内部说明保留在管理记录中。
            </p>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>
              确认处理
            </button>
          </form>
        </Modal>
      )}
    </LoadingGate>
  );
}

interface ModerationPost {
  id: number;
  title: string;
  owner_id: number;
  owner_name: string;
  status: string;
  end_reason: string;
  taken_down: boolean;
  banned: boolean;
  deleted_at: string | null;
  deadline: string;
}
export function PostAdmin() {
  const [takenDown, setTakenDown] = useState('');
  const [q, setQ] = useState(''),
    [query, setQuery] = useState(''),
    [page, setPage] = useState(0),
    data = useData<ModerationPost[]>(
      '/admin/posts?' + new URLSearchParams({ q: query, taken_down: takenDown, limit: '50', offset: String(page * 50) }),
      0,
      true,
      true,
    );
  const [selected, setSelected] = useState<ModerationPost>(),
    [reason, setReason] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const { toast } = useSession();
  return (
    <LoadingGate ready={data.data !== undefined || Boolean(data.error)}>
      <Header title="招募管理" />
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q);
          setPage(0);
        }}
      >
        <input aria-label="招募标题" placeholder="搜索招募标题" value={q} onChange={(e) => setQ(e.target.value)} />
        <AdminFilter label="下架状态" value={takenDown} onChange={value => { setTakenDown(value); setPage(0); }}
          options={[["", "全部状态"], ["0", "未下架"], ["1", "已下架"]]} />
        <button className="btn">搜索</button>
      </form>
      <LoadState {...data} retry={data.refresh} />
      {data.data?.length === 0 && <Empty title="没有符合条件的招募" />}
      {data.data?.map((p) => (
        <div className="panel panel-stack" key={p.id}>
          <h3>
            <Link to={'/detail/' + p.id}>{p.title}</Link>
          </h3>
          <p>
            {p.owner_name} · {p.status === 'open' ? '招募中' : '已结束'} · 截止 {date(p.deadline)}
          </p>
          <div className="actions">
            {!!p.taken_down && <Badge color="red">独立下架</Badge>}
            {!!p.banned && <Badge color="red">账号封禁</Badge>}
            {p.deleted_at && <Badge>已注销</Badge>}
            <button
              className="btn secondary"
              disabled={p.status !== 'open' || !!p.deleted_at}
              onClick={() => {
                setSelected(p);
                setReason('');
                setError('');
              }}
            >
              {p.taken_down ? '恢复招募' : '下架招募'}
            </button>
          </div>
        </div>
      ))}
      <Pager page={page} setPage={setPage} count={data.data?.length} pending={data.pending} />
      {selected && (
        <Modal
          title={selected.taken_down ? '恢复招募' : '下架招募'}
          onClose={() => !busy && setSelected(undefined)}
        >
          <p style={{ margin: '18px 0' }}>
            下架暂停申请与审核，原截止时间保持。恢复时其他账号限制仍然适用，已结束的招募保持结束。
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              try {
                await write(
                  '/admin/posts/' +
                    selected.id +
                    '/' +
                    (selected.taken_down ? 'restore' : 'take-down'),
                  'POST',
                  { reason },
                );
                setSelected(undefined);
                data.refresh();
                toast('操作已完成');
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="操作原因">
              <textarea
                required
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>
              确认{selected.taken_down ? '恢复' : '下架'}
            </button>
          </form>
        </Modal>
      )}
    </LoadingGate>
  );
}



interface Action {
  id: number;
  target_type: string;
  target_id: number;
  admin_id: number;
  admin_name?: string;
  target_name?: string;
  action: string;
  reason: string;
  created_at: string;
}
const ACTION_LABELS: Record<string, string> = {
  ban: '封禁',
  unban: '解封',
  'take-down': '下架',
  takedown: '下架',
  restore: '恢复上架',
};
export function ActionHistory() {
  const [page, setPage] = useState(0),
    data = useData<Action[]>('/admin/actions?limit=50&offset=' + page * 50, 0, false, true);
  return (
    <LoadingGate ready={data.data !== undefined || Boolean(data.error)}>
      <Header title="处罚历史" />
      <LoadState {...data} retry={data.refresh} />
      {data.data?.length === 0 && <Empty />}
      {data.data?.map((a, i) => (
        <div className="panel panel-stack" key={i}>
          <h3>
            {`${a.target_type === 'post' ? '招募' : '用户'}「${a.target_name ?? ('#' + a.target_id)}」 · ${ACTION_LABELS[a.action] ?? a.action}`}
          </h3>
          <p>
            {`管理员「${a.admin_name ?? ('#' + a.admin_id)}」 · ${date(a.created_at)}`}
          </p>
          <div className="bodycopy">{a.reason}</div>
        </div>
      ))}
      <Pager page={page} setPage={setPage} count={data.data?.length} pending={data.pending} />
    </LoadingGate>
  );
}

interface ReportConversation {
  first_user_id: number;
  second_user_id: number;
  first_name?: string | null;
  second_name?: string | null;
}
interface ReportDirectMessage {
  id: number;
  sender_id: number;
  recipient_id: number;
  body: string;
  created_at: string;
  sender_name?: string;
  recipient_name?: string;
  attachment_filename?: string | null;
}
interface ReportChat {
  chat_id: number;
  post_id: number;
  title: string;
  owner_id?: number;
  dissolved_at?: string | null;
  read_only?: boolean;
}

function ReportDirectView({ reportId }: { reportId: number }) {
  const [conversation, setConversation] = useState<ReportConversation>();
  const [messages, setMessages] = useState<ReportDirectMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  async function load(after = 0) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{
        conversation: ReportConversation;
        messages: ReportDirectMessage[];
        subject_message_id?: number | null;
      }>(
        '/admin/reports/' + reportId + '/messages' + (after ? '?after=' + after : ''),
      );
      setConversation(result.conversation);
      if (after) setMessages((prev) => [...prev, ...result.messages]);
      else setMessages(result.messages);
      setHasMore(result.messages.length === 200);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setReady(true);
    }
  }

  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  return (
    <LoadingGate ready={ready || Boolean(error)}>
      <Header title={'举报证据 · 私信会话（#' + reportId + '）'} sub="该举报对应的私信会话完整记录。" />
      <ErrorNote error={error} />
      {conversation && (
        <p>
          会话双方：{conversation.first_name ?? '用户 #' + conversation.first_user_id} ↔{' '}
          {conversation.second_name ?? '用户 #' + conversation.second_user_id}
        </p>
      )}
      {messages.map((m) => (
        <div className="role" key={m.id}>
          <p>
            消息 #{m.id} · {m.sender_name ?? '用户 #' + m.sender_id} →{' '}
            {m.recipient_name ?? '用户 #' + m.recipient_id} · {date(m.created_at)}
          </p>
          <div className="bodycopy">
            <MessageBody body={m.body} />
            {m.attachment_filename && (
              <AttachmentFile
                filename={m.attachment_filename}
                url={`/api/admin/reports/${reportId}/message-attachment/${m.id}`}
              />
            )}
          </div>
        </div>
      ))}
      {!messages.length && ready && !error && <Empty title="该会话暂无消息" />}
      {hasMore && (
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => void load(messages[messages.length - 1].id)}
        >
          加载后续消息
        </button>
      )}
    </LoadingGate>
  );
}

function ReportChatView({ reportId }: { reportId: number }) {
  const [chat, setChat] = useState<ReportChat>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [dissolve, setDissolve] = useState(false);
  const [dissolveBusy, setDissolveBusy] = useState(false);
  const [dissolveError, setDissolveError] = useState('');
  const { toast } = useSession();

  async function load(after = 0) {
    setBusy(true);
    setError('');
    try {
      const result = await api<{
        chat: ReportChat;
        messages: ChatMessage[];
        subject_message_id?: number | null;
      }>(
        '/admin/reports/' + reportId + '/chat-messages' + (after ? '?after=' + after : ''),
      );
      setChat(result.chat);
      if (after) setMessages((prev) => [...prev, ...result.messages]);
      else setMessages(result.messages);
      setHasMore(result.messages.length === 200);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setReady(true);
    }
  }

  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportId]);

  return (
    <LoadingGate ready={ready || Boolean(error)}>
      <Header title={'举报证据 · 群聊（#' + reportId + '）'} sub="该举报对应的群聊完整记录。" />
      <ErrorNote error={error} />
      {chat && (
        <div className="actions" style={{ display: 'flex', gap: 12 }}>
          <Link className="link" to={'/detail/' + chat.post_id}>
            查看招募
          </Link>
          {chat.dissolved_at ? (
            <Badge>已解散</Badge>
          ) : (
            <button
              className="link"
              style={{ color: '#b3261e' }}
              onClick={() => {
                setDissolveError('');
                setDissolve(true);
              }}
            >
              强制解散群聊
            </button>
          )}
        </div>
      )}
      {chat && <p>群聊「{chat.title}」</p>}
      {messages.map((m) => (
        <div className="role" key={m.id}>
          <p>
            消息 #{m.id} · {m.sender_name}（#{m.sender_id}） · {date(m.created_at)}
          </p>
          <div className="bodycopy">
            <MessageBody body={m.body} />
            {m.attachment_filename && (
              <AttachmentFile
                filename={m.attachment_filename}
                url={`/api/admin/reports/${reportId}/chat-message-attachment/${m.id}`}
              />
            )}
          </div>
        </div>
      ))}
      {!messages.length && ready && !error && <Empty title="该群聊暂无消息" />}
      {hasMore && (
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => void load(messages[messages.length - 1].id)}
        >
          加载后续消息
        </button>
      )}
      {dissolve && chat && (
        <Modal title="强制解散群聊" onClose={() => !dissolveBusy && setDissolve(false)}>
          <p style={{ margin: '18px 0' }}>
            将强制解散「{chat.title}」：群聊立即转为只读，所有成员将收到通知。此操作不可撤销。
          </p>
          <ErrorNote error={dissolveError} />
          <button
            className="btn danger"
            disabled={dissolveBusy}
            onClick={async () => {
              setDissolveBusy(true);
              setDissolveError('');
              try {
                await write('/admin/chats/' + chat.chat_id + '/dissolve', 'POST', {});
                setDissolve(false);
                toast('群聊已强制解散');
                void load(0);
              } catch (e) {
                setDissolveError((e as Error).message);
              } finally {
                setDissolveBusy(false);
              }
            }}
          >
            确认强制解散
          </button>
        </Modal>
      )}
    </LoadingGate>
  );
}

export function ReportEvidenceView() {
  const [params] = useSearchParams();
  const reportId = Number(params.get('report'));
  const kind = params.get('type');
  if (!reportId || (kind !== 'message' && kind !== 'chat_message')) {
    return <Empty title="举报证据不存在或类型无效" />;
  }
  return kind === 'message' ? (
    <ReportDirectView reportId={reportId} />
  ) : (
    <ReportChatView reportId={reportId} />
  );
}
