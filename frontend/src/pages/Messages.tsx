import { useChatMessages } from '../useChatMessages';
import { chatListTimeLabel, chatTimeLabel, needsTimeSeparator } from '../chatTime';
import { ChatSkeleton } from '../components/ChatSkeleton';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, useData, useStaleData, write, MESSAGE_POLL_MS, refreshInbox } from '../api';
import { useSession } from '../context';
import type { Message, Notice, Person, Post, ChatSummary } from '../types';
import { BlockButton } from '../components/SafetyActions';
import { Avatar, Header, LoadState, ErrorNote, Modal, Skeleton, date } from '../components/ui';
import { useDelayedFlag } from '../loading';
import { GroupChatView } from '../components/GroupChat';
import { MessageBody } from '../components/MessageBody';
import { MessageContextMenu, useMessageContextMenu } from '../components/MessageContextMenu';
import { ChatEmojiPicker } from '../components/ChatEmojiPicker';
import { AttachmentFile } from '../components/AttachmentFile';
import { ChatFilePicker, SelectedChatFile, readChatAttachment } from '../components/ChatFilePicker';
import { CloseChatButton } from '../components/ChatCloseButton';
import { ChatComposerInput, type ChatComposerHandle } from '../components/ChatComposerInput';

function NoticeLink({ notice, onRead }: { notice: Notice; onRead: () => void }) {
  if (
    notice.kind === 'moderation' &&
    notice.actor_id &&
    (notice.body.includes('封禁') || notice.body.includes('已被下架'))
  ) {
    return (
      <Link className="link" to={'/chats?peer=' + notice.actor_id} onClick={onRead}>
        向管理员申诉
      </Link>
    );
  }
  // 治理类通知（封禁/解封等）不提供"查看相关记录"跳转，避免无意义的跳转。
  if (notice.kind === 'moderation') {
    return null;
  }
  const path = notice.target_path || (notice.post_id ? '/detail/' + notice.post_id : '/settings');
  return path.startsWith('/') && !path.startsWith('//') ? (
    <Link className="link" to={path} onClick={onRead}>
      查看相关记录
    </Link>
  ) : null;
}

function Notices() {
  const [page, setPage] = useState(0);
  const data = useData<Notice[]>('/notices?limit=50&offset=' + page * 50, MESSAGE_POLL_MS, true, true);
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const { toast } = useSession();
  const displayedUnread = useRef(new Set<number>());
  const notify = useRef(toast);
  useLayoutEffect(() => {
    notify.current = toast;
    for (const notice of data.data ?? []) {
      if (!notice.is_read) displayedUnread.current.add(notice.id);
    }
  }, [data.data, toast]);
  useEffect(() => {
    const ids = displayedUnread.current;
    return () => {
      if (!ids.size) return;
      void write('/notices/read-displayed', 'POST', [...ids])
        .then(refreshInbox)
        .catch((error: Error) => notify.current(error.message));
      ids.clear();
    };
  }, []);
  const hasUnread = !!data.data?.some((n) => !n.is_read);
  async function mark(id: number) {
    setBusy(true);
    try {
      await write('/notices/' + id + '/read');
      data.refresh();
      refreshInbox();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function markAll() {
    setBusy(true);
    try {
      await write('/notices/read');
      setConfirmAll(false);
      data.refresh();
      refreshInbox();
      toast('已全部标为已读');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="chathead notice-head between">
        <div className="notice-heading">
          <Link className="btn secondary notice-back" to="/chats">返回会话</Link>
          <h3>系统通知</h3>
        </div>
        {hasUnread && (
          <div className="actions">
            <button className="link" disabled={busy} onClick={() => setConfirmAll(true)}>
              一键已读
            </button>
          </div>
        )}
      </div>
      {/* 加载中不插入整块占位，避免通知列表随占位消失而上移。 */}
      {data.error && <LoadState loading={false} error={data.error} retry={data.refresh} />}
      {confirmAll && (
        <Modal title="一键已读" onClose={() => !busy && setConfirmAll(false)}>
          <p style={{ margin: '18px 0' }}>
            将把你的全部系统通知标为已读，此操作不可撤销。确认继续吗？
          </p>
          <button className="btn danger" disabled={busy} onClick={() => void markAll()}>
            确认全部已读
          </button>
        </Modal>
      )}
      <div className={'notice-list' + (data.data?.length === 0 ? ' chat-placeholder' : '')}>
        {data.data?.length === 0 && <h2>暂无系统通知</h2>}
        {data.data?.map((n) => (
          <div className={n.is_read ? 'row' : 'row unread'} key={n.id}>
            <div className="grow">
              <h3>
                {!n.is_read && <span className="num">未读</span>} {n.body}
              </h3>
              <p><time dateTime={n.created_at}>{date(n.created_at)}</time></p>
            </div>
            <div className="actions">
              <NoticeLink notice={n} onRead={() => void mark(n.id)} />
              {!n.is_read && (
                <button className="link" disabled={busy} onClick={() => void mark(n.id)}>
                  标为已读
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {(page > 0 || (data.data?.length ?? 0) >= 50) && (
        <div className="actions notice-pagination">
          <button
            className="btn secondary"
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </button>
          <span>第 {page + 1} 页</span>
          <button
            className="btn secondary"
            disabled={!data.data || data.data.length < 50}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </button>
        </div>
      )}
    </>
  );
}

export { MessageBody } from '../components/MessageBody';
interface Conversation {
  peer: Person;
  unread_count: number;
  last?: {
    body: string;
    created_at: string;
    sender_id?: number;
    recalled_at?: string | null;
  } | null;
}

/** 会话列表摘要：折叠换行与连续空白，只保留单行纯文本。 */
function messageSummary(body?: string | null): string | undefined {
  const text = body
    ?.replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text || undefined;
}

/** 最后一条是撤回消息时，摘要显示撤回提示而不是原文。 */
function recallSummary(senderName: string | undefined | null, own: boolean): string {
  return own ? '你撤回了一条消息' : `${senderName || '对方'} 撤回了一条消息`;
}
/** 未读角标文本：超过 99 显示 99+，真实数量保留在可访问描述中。 */
function unreadBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}
interface ConversationInfo extends Person {
  blocked_by_me: boolean;
  can_message: boolean;
  can_block?: boolean;
}

export function Chats() {
  const [params, setParams] = useSearchParams();
  const showNotices = params.get('view') === 'notices';
  const peerId = showNotices ? 0 : Number(params.get('peer')) || 0;
  const chatId = showNotices ? 0 : Number(params.get('chat')) || 0;
  const shareId = Number(params.get('share')) || 0;
  const { user, toast, openedPeers, setOpenedPeers, chatCache } = useSession();
  const conversations = useStaleData<Conversation[]>(
    '/conversations',
    user!.id + ':/conversations',
    MESSAGE_POLL_MS,
  );
  const groups = useStaleData<ChatSummary[]>('/chats', user!.id + ':/chats', MESSAGE_POLL_MS);
  const unread = useStaleData<{ messages: number; notices: number; chats: number }>(
    '/unread',
    user!.id + ':/unread',
    MESSAGE_POLL_MS,
  );
  const latestNotice = useStaleData<Notice[]>(
    '/notices?limit=1',
    user!.id + ':/notices?limit=1',
    MESSAGE_POLL_MS,
  );
  const lastNoticeAt = latestNotice.data?.[0]?.created_at;
  useEffect(() => {
    const listener = () => {
      unread.refresh();
      latestNotice.refresh();
    };
    window.addEventListener('inbox-changed', listener);
    return () => window.removeEventListener('inbox-changed', listener);
  }, [unread.refresh, latestNotice.refresh]);
  const peer = useStaleData<ConversationInfo>(
    peerId ? '/conversations/' + peerId : null,
    user!.id + ':/conversations/' + peerId,
    MESSAGE_POLL_MS,
  );
  const denied = peer.error instanceof ApiError && [401, 403, 404].includes(peer.error.status);
  const selectedPeer = !denied && peer.data?.id === peerId ? peer.data : undefined;
  const savedConversation = conversations.data?.find((c) => c.peer.id === peerId);
  useEffect(() => {
    if (!selectedPeer || selectedPeer.id === user?.id || savedConversation) return;
    setOpenedPeers((previous) =>
      previous.some((person) => person.id === selectedPeer.id)
        ? previous
        : [...previous, selectedPeer],
    );
  }, [selectedPeer, savedConversation, setOpenedPeers, user?.id]);
  const canMessage = selectedPeer?.can_message === true;
  // 会话列表（联系人 + 组队群聊 + 未读汇总 + 系统通知时间）属于同一功能区域，就绪后统一展示。
  const listPending =
    (!conversations.data && !conversations.error) ||
    (!groups.data && !groups.error) ||
    (!unread.data && !unread.error) ||
    (!latestNotice.data && !latestNotice.error);
  const showListSkeleton = useDelayedFlag(listPending);
  // 当前会话的名称：优先会话详情，其次会话列表 / 草稿联系人；都未取到时先用骨架占位。
  const peerName =
    selectedPeer?.name ??
    savedConversation?.peer.name ??
    openedPeers.find((person) => person.id === peerId)?.name;
  const peerSettled = !peerId || !!selectedPeer || denied || Boolean(peer.error);
  // 会话详情已包含拉黑权限，直接传给按钮复用，避免同一接口被重复请求。
  const blockInfo = selectedPeer
    ? { blocked_by_me: selectedPeer.blocked_by_me, can_block: selectedPeer.can_block === true }
    : undefined;
  const draftPeers = openedPeers.filter(
    (person) => !conversations.data?.some((conversation) => conversation.peer.id === person.id),
  );
  // 会话搜索只过滤已加载的会话名称，不额外请求，也不改变会话权限。
  const [search, setSearch] = useState('');
  const keyword = search.trim().toLowerCase();
  const matchKeyword = (text: string) => text.toLowerCase().includes(keyword);
  const visibleNotices = !keyword || matchKeyword('系统通知');
  const visibleConversations = keyword
    ? (conversations.data ?? []).filter((conversation) => matchKeyword(conversation.peer.name))
    : (conversations.data ?? []);
  const visibleDraftPeers = keyword
    ? draftPeers.filter((person) => matchKeyword(person.name))
    : draftPeers;
  const visibleGroups = keyword
    ? (groups.data ?? []).filter((group) => matchKeyword(group.title))
    : (groups.data ?? []);
  const recentCount =
    (visibleNotices ? 1 : 0) + visibleConversations.length + visibleDraftPeers.length;
  const noMatch = !!keyword && !recentCount && !visibleGroups.length;
  // 「联系人 / 组队群聊」两个列表切换；搜索时同时展示两组结果。
  const [tab, setTab] = useState<'people' | 'groups'>('people');
  useEffect(() => {
    if (chatId) setTab('groups');
    else if (peerId) setTab('people');
  }, [chatId, peerId]);
  const showPeople = !!keyword || tab === 'people';
  const showGroups = !!keyword || tab === 'groups';
  const share = useData<Post>(canMessage && shareId ? '/posts/' + shareId : null);
  const myPosts = useData<Post[]>(canMessage ? '/me/posts' : null);
  const {
    messages,
    confirmed,
    loading,
    showLoading,
    error,
    loadMessages,
    removeLocal,
    patchLocal,
  } = useChatMessages<Message>('dm', peerId, conversations.refresh, denied);
  useEffect(() => {
    if (groups.data) chatCache.retainGroups(groups.data.map((group) => group.id));
  }, [groups.data, chatCache]);
  const [body, setBody] = useState('');
  const [attachmentDrafts, setAttachmentDrafts] = useState<Record<string, File>>({});
  const [composerMenu, setComposerMenu] = useState<'share' | 'emoji'>();
  const composerToolsRef = useRef<HTMLDivElement>(null);
  // 分享菜单点击按钮以外的位置时自动收起，不再提供「关闭菜单」按钮。
  useEffect(() => {
    if (!composerMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (composerToolsRef.current?.contains(event.target as Node)) return;
      setComposerMenu(undefined);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [composerMenu]);
  const composerRef = useRef<ChatComposerHandle>(null);
  const [busyKey, setBusyKey] = useState<string>();
  const [sendError, setSendError] = useState('');
  const chatBodyRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [confirm, setConfirm] = useState<{
    title: string;
    message?: string;
    path: string;
    method: string;
  }>();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const messageMenu = useMessageContextMenu<Message>();
  const drafts = useRef<Record<string, string>>({});
  const attachmentDraftsRef = useRef(attachmentDrafts);
  attachmentDraftsRef.current = attachmentDrafts;
  // 发送期间是否又有编辑，用于决定发送成功后是否清空草稿。
  const editSeq = useRef(0);
  const requests = useRef<Record<string, { body: string; attachment?: File; id: string }>>({});
  const userId = user!.id;
  const draftKey = userId + ':' + peerId;
  const busy = busyKey === draftKey;
  const setBusy = (value: boolean) =>
    setBusyKey((previous) => (value ? draftKey : previous === draftKey ? undefined : previous));
  const attachment = attachmentDrafts[draftKey];
  // 对方信息加载中、发送请求进行中都不禁用输入，方便连续输入；仅不可发送时禁用。
  const composerDisabled = !!selectedPeer && !canMessage;
  const currentKey = useRef(draftKey);
  currentKey.current = draftKey;
  const currentUserId = useRef<number | undefined>(userId);
  useLayoutEffect(() => {
    currentUserId.current = userId;
    return () => {
      currentUserId.current = undefined;
    };
  }, [userId]);
  useLayoutEffect(() => {
    setBody(drafts.current[draftKey] ?? '');
    setSendError('');
    setComposerMenu(undefined);
    setConfirm(undefined);
    setActionError('');
  }, [draftKey]);
  function editBody(value: string) {
    editSeq.current++;
    drafts.current[draftKey] = value;
    setBody(value);
  }
  function removeAttachment(key: string) {
    setAttachmentDrafts((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }
  useLayoutEffect(() => {
    const container = chatBodyRef.current;
    if (container && followLatest.current && !loading) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, loading]);
  useLayoutEffect(() => {
    const container = chatBodyRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      if (followLatest.current) container.scrollTop = container.scrollHeight;
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [peerId, chatId, showNotices]);
  useLayoutEffect(() => {
    followLatest.current = true;
    const container = chatBodyRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [peerId]);
  function insertText(text: string) {
    if (!canMessage) return;
    if (!composerRef.current?.insertText(text)) {
      toast('消息最多 4000 字，请缩短后再插入');
      return;
    }
    setComposerMenu(undefined);
  }
  async function recallMessage(id: number) {
    await write('/messages/' + id + '/recall', 'POST');
    patchLocal(id, { recalled_at: new Date().toISOString() });
    refreshInbox();
    toast('消息已撤回');
  }
  async function removeMessage(id: number) {
    try {
      await write('/messages/' + id, 'DELETE');
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    // 本地移除并忽略自身触发的会话失效事件，避免整段会话重新加载导致位置跳动。
    chatCache.markSelfUpdate('dm', peerId);
    removeLocal(id);
    conversations.refresh();
    refreshInbox();
    toast('消息已删除');
  }
  async function send() {
    if (!canMessage || busy || (!body.trim() && !attachment)) return;
    const key = draftKey,
      text = body,
      seq = editSeq.current;
    const pending = requests.current[key];
    if (!pending || pending.body !== text || pending.attachment !== attachment) {
      const requestBytes = crypto.getRandomValues(new Uint8Array(16));
      const requestId = Array.from(requestBytes, (byte) => byte.toString(16).padStart(2, '0')).join(
        '',
      );
      requests.current[key] = { body: text, attachment, id: requestId };
    }
    setBusy(true);
    setSendError('');
    setComposerMenu(undefined);
    // 点击发送后立即清空输入框，便于连续输入下一句；发送失败时再恢复原文。
    drafts.current[key] = '';
    if (currentKey.current === key) setBody('');
    try {
      const filePayload = attachment ? await readChatAttachment(attachment) : undefined;
      if (currentUserId.current !== userId) return;
      await write('/messages/' + peerId, 'POST', {
        body: text,
        client_id: requests.current[key].id,
        attachment: filePayload,
      });
      delete requests.current[key];
      if (attachment) {
        if (attachmentDraftsRef.current[key] === attachment) removeAttachment(key);
      }
      if (currentKey.current === key) {
        followLatest.current = true;
        void loadMessages.current().then(() => {
          if (currentKey.current === key && followLatest.current && chatBodyRef.current) {
            chatBodyRef.current.scrollTop = chatBodyRef.current.scrollHeight;
          }
        });
      }
      conversations.refresh();
      refreshInbox();
    } catch (e) {
      // 发送期间没有新的输入时才把原文放回输入框，避免覆盖用户已写的新内容。
      if (editSeq.current === seq) {
        drafts.current[key] = text;
        if (currentKey.current === key) setBody(text);
      }
      if (currentKey.current === key) {
        setSendError((e as Error).message);
        if (e instanceof ApiError && e.status === 403) peer.refresh();
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Header title="消息中心" />
      {/* 加载中不再插入整块占位，避免面板出现后被挤下的布局跳动；只在出错时提示。 */}
      {conversations.error && (
        <LoadState loading={false} error={conversations.error} retry={conversations.refresh} />
      )}
      <div
        className={
          'panel chat ' +
          (showNotices ? 'notice-view' : peerId || chatId ? 'mobile-thread' : 'mobile-list')
        }
      >
        <aside className="conversations" aria-label="会话列表">
          <div className="conversation-search">
            <input
              type="search"
              aria-label="搜索会话"
              placeholder="搜索会话"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type="button"
                className="conversation-search-clear"
                aria-label="清空搜索"
                title="清空搜索"
                onClick={() => setSearch('')}
              >
                ×
              </button>
            )}
          </div>
          {listPending ? (
            showListSkeleton ? <Skeleton variant="rows" count={5} /> : null
          ) : (
            <>
          {visibleNotices && (
          <Link
            className={
              'row pinned' + (showNotices ? ' active' : '') + (unread.data?.notices ? ' unread' : '')
            }
            to="/chats?view=notices"
            aria-current={showNotices ? 'page' : undefined}
          >
            <span className="avatar" aria-hidden="true">
              通
            </span>
            <div className="grow">
              <div className="conversation-head">
                <h3>系统通知</h3>
                {lastNoticeAt && (
                  <time className="conversation-time" dateTime={lastNoticeAt}>
                    {chatListTimeLabel(lastNoticeAt)}
                  </time>
                )}
              </div>
              <div className="conversation-foot">
                <p className="conversation-summary">
                  {unread.data?.notices ? `${unread.data.notices} 条未读通知` : '暂无新通知'}
                </p>
                {!!unread.data?.notices && (
                  <span
                    className="conversation-unread"
                    aria-label={unread.data.notices + ' 条未读通知'}
                    title={unread.data.notices + ' 条未读通知'}
                  >
                    {unreadBadge(unread.data.notices)}
                  </span>
                )}
              </div>
            </div>
          </Link>
          )}
          {!keyword && (
            <div className="conversation-tabs" role="group" aria-label="会话分组">
              <button
                type="button"
                className="conversation-tab"
                aria-pressed={tab === 'people'}
                onClick={() => setTab('people')}
              >
                联系人
              </button>
              <button
                type="button"
                className="conversation-tab"
                aria-pressed={tab === 'groups'}
                onClick={() => setTab('groups')}
              >
                组队群聊
              </button>
            </div>
          )}
          {showPeople && (
            <>
              <h2
                id="conversation-list-title"
                className={'conversation-list-title' + (keyword && recentCount ? '' : ' sr-only')}
              >
                联系人
              </h2>
              {visibleConversations.map((c) => {
            const summary = c.last
              ? c.last.recalled_at
                ? recallSummary(c.peer.name, c.last.sender_id === user!.id)
                : messageSummary(c.last.body)
              : undefined;
            return (
              <Link
                className={
                  'row' + (peerId === c.peer.id ? ' active' : '') + (c.unread_count > 0 ? ' unread' : '')
                }
                aria-current={peerId === c.peer.id ? 'page' : undefined}
                key={c.peer.id}
                to={'/chats?peer=' + c.peer.id}
              >
                <span className="avatar">{c.peer.name[0]}</span>
                <div className="grow">
                  <div className="conversation-head">
                    <h3 title={c.peer.name}>{c.peer.name}</h3>
                    {c.last?.created_at && (
                      <time className="conversation-time" dateTime={c.last.created_at}>
                        {chatListTimeLabel(c.last.created_at)}
                      </time>
                    )}
                  </div>
                  <div className="conversation-foot">
                    {summary && <p className="conversation-summary">{summary}</p>}
                    {c.unread_count > 0 && (
                      <span
                        className="conversation-unread"
                        aria-label={c.unread_count + ' 条未读消息'}
                        title={c.unread_count + ' 条未读消息'}
                      >
                        {unreadBadge(c.unread_count)}
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            );
          })}
          {visibleDraftPeers.map((person) => (
            <Link
              key={person.id}
              className={'row' + (peerId === person.id ? ' active' : '')}
              to={'/chats?peer=' + person.id}
              aria-current={peerId === person.id ? 'page' : undefined}
            >
              <Avatar name={person.name} url={person.avatar_url} />
              <div className="grow">
                <h3 title={person.name}>{person.name}</h3>
              </div>
            </Link>
          ))}
              {!recentCount && !keyword && conversations.data && (
                <p className="conversation-empty">还没有联系人</p>
              )}
            </>
          )}
          {showGroups && (visibleGroups.length > 0 || !keyword) && (
            <>
              <h2 className={'conversation-list-title' + (keyword ? '' : ' sr-only')}>
                组队群聊
              </h2>
              {visibleGroups.map((g) => {
                const summary = g.last_recalled_at
                  ? recallSummary(g.last_sender_name, g.last_sender_id === user!.id)
                  : messageSummary(g.last_body);
                return (
                  <Link
                    key={'chat-' + g.id}
                    className={
                      'row' + (chatId === g.id ? ' active' : '') + (g.unread_count > 0 ? ' unread' : '')
                    }
                    to={'/chats?chat=' + g.id}
                    aria-current={chatId === g.id ? 'page' : undefined}
                  >
                    <span className="avatar" aria-hidden="true">
                      群
                    </span>
                    <div className="grow">
                      <div className="conversation-head">
                        <h3 title={g.title}>{g.title}</h3>
                        {g.last_at || g.created_at ? (
                          <time
                            className="conversation-time"
                            dateTime={g.last_at ?? g.created_at ?? undefined}
                            title={g.last_at ? undefined : '建群时间'}
                          >
                            {chatListTimeLabel(g.last_at ?? g.created_at ?? '')}
                          </time>
                        ) : null}
                      </div>
                      <div className="conversation-foot">
                        {summary && <p className="conversation-summary">{summary}</p>}
                        {g.unread_count > 0 && (
                          <span
                            className="conversation-unread"
                            aria-label={g.unread_count + ' 条未读群聊消息'}
                            title={g.unread_count + ' 条未读群聊消息'}
                          >
                            {unreadBadge(g.unread_count)}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })}
              {!visibleGroups.length && groups.data && (
                <p className="conversation-empty">还没有组队群聊</p>
              )}
            </>
          )}
          {noMatch && <p className="conversation-empty">没有匹配的会话</p>}
            </>
          )}
        </aside>
        <section className="chatmain">
          {showNotices ? (
            <Notices />
          ) : chatId ? (
            <GroupChatView
              key={`${user!.id}:${chatId}`}
              chatId={chatId}
              title={groups.data?.find((g) => g.id === chatId)?.title}
              unavailable={!!groups.data && !groups.data.some((g) => g.id === chatId)}
              onClose={() => setParams({})}
            />
          ) : !peerId ? (
            <div className="chat-placeholder">
              <h2>暂无私信消息</h2>
              {Boolean(conversations.data?.length) && <p>从联系人列表选择一个会话</p>}
            </div>
          ) : (
            <>
              <div className="chathead between">
                <h3>
                  {peerName ??
                    (peerSettled ? (
                      '私信'
                    ) : (
                      <span className="chat-title-skeleton" aria-hidden="true" />
                    ))}
                </h3>
                <div className="actions">
                  {!user!.banned && (
                    <BlockButton personId={peerId} onChange={peer.refresh} initial={blockInfo} />
                  )}
                  <CloseChatButton onClose={() => setParams({})} />
                </div>
              </div>
              <ErrorNote error={peer.error} />
              {selectedPeer && !canMessage && (
                <div className="notice warn chat-restriction">当前无法向该同学发送消息。</div>
              )}
              {canMessage && shareId > 0 && (
                <div className="notice">
                  <ErrorNote error={share.error} />
                  {share.data && (
                    <>
                      <b>{share.data.title}</b>
                      <button
                        className="link"
                        onClick={() =>
                          editBody(
                            (body ? body + '\n' : '') +
                              window.location.origin +
                              window.location.pathname +
                              '#/detail/' +
                              shareId,
                          )
                        }
                      >
                        插入招募链接
                      </button>
                    </>
                  )}
                </div>
              )}
              <div
                className="chat-body"
                aria-label="私信记录"
                ref={chatBodyRef}
                onScroll={(event) => {
                  const container = event.currentTarget;
                  followLatest.current =
                    container.scrollHeight - container.scrollTop - container.clientHeight < 80;
                }}
              >
                <ChatSkeleton visible={showLoading} />
                {messages.map((m, index) => {
                  const isOwn = m.sender_id === user!.id;
                  const sender = isOwn
                    ? user!
                    : (selectedPeer ??
                      savedConversation?.peer ??
                      openedPeers.find((person) => person.id === peerId));
                  const showTime = needsTimeSeparator(
                    m.created_at,
                    messages[index - 1]?.created_at,
                  );
                  return (
                    <article
                      key={m.id}
                      {...(!user!.banned && user!.verified
                        ? messageMenu.bind(m, isOwn)
                        : undefined)}
                      className={'chat-message' + (isOwn ? ' own' : '')}
                    >
                      <time
                        className={showTime ? undefined : 'sr-only'}
                        dateTime={m.created_at}
                        title={date(m.created_at)}
                      >
                        {chatTimeLabel(m.created_at)}
                      </time>
                      {m.recalled_at ? (
                        <div className="chat-recalled">
                          <span>{isOwn ? '你撤回了一条消息' : '对方撤回了一条消息'}</span>
                          {/* 只有最新的一条撤回消息可以重新编辑。 */}
                          {isOwn && m.body && index === messages.length - 1 && (
                            <button
                              type="button"
                              className="chat-recalled-edit"
                              onClick={() => {
                                editBody(m.body);
                                composerRef.current?.focus();
                              }}
                            >
                              重新编辑
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="chat-message-content">
                          <Avatar name={sender?.name ?? '同学'} url={sender?.avatar_url} />
                          <div className="message">
                            <MessageBody body={m.body} />
                            {m.attachment_filename && (
                              <AttachmentFile
                                filename={m.attachment_filename}
                                url={`/api/messages/${m.id}/attachment`}
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
                {selectedPeer && confirmed && !messages.length && !error && (
                  <div className="chat-placeholder">
                    <div className="chat-empty-art" aria-hidden="true">
                      <span>•••</span>
                      <span>•••</span>
                    </div>
                    <h2>{canMessage ? '还没有消息' : '暂无私信消息'}</h2>
                    {canMessage && <p>发送一条消息，开始聊天吧</p>}
                  </div>
                )}
              </div>
              <ErrorNote error={error} />
              {error && (
                <button className="link" onClick={() => void loadMessages.current(true)}>
                  刷新会话
                </button>
              )}
              {/* 输入区始终挂载，信息加载中仅禁用，避免文字与按钮闪烁。 */}
              {!denied && user!.verified && (!user!.banned || canMessage) && (
                <form
                  className="composer"
                  aria-busy={busy}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <ChatComposerInput
                    ref={composerRef}
                    ariaLabel="私信内容"
                    maxLength={4000}
                    placeholder="Enter 发送，Shift + Enter 换行"
                    value={body}
                    disabled={composerDisabled}
                    onChange={editBody}
                    onSubmit={() => void send()}
                  />
                  <SelectedChatFile
                    file={attachment}
                    disabled={busy}
                    onRemove={() => {
                      removeAttachment(draftKey);
                      setSendError('');
                    }}
                  />
                  <ErrorNote error={sendError} />
                  <div className="composer-footer">
                    <div
                      className="composer-tools"
                      ref={composerToolsRef}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setComposerMenu(undefined);
                          composerRef.current?.focus();
                        }
                      }}
                    >
                      <ChatFilePicker
                        key={draftKey}
                        disabled={composerDisabled}
                        onOpen={() => setComposerMenu(undefined)}
                        onSelect={(file) => {
                          setAttachmentDrafts((previous) => ({ ...previous, [draftKey]: file }));
                          setSendError('');
                        }}
                        onError={setSendError}
                      />
                      <button
                        type="button"
                        className="composer-icon"
                        aria-label="分享招募链接"
                        aria-expanded={composerMenu === 'share'}
                        aria-controls="composer-share-menu"
                        disabled={composerDisabled}
                        onClick={() =>
                          setComposerMenu(composerMenu === 'share' ? undefined : 'share')
                        }
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M10 13a4 4 0 0 0 6 0l3.5-3.5a4 4 0 0 0-5.7-5.7l-2 2m2.2 5.2a4 4 0 0 0-6 0l-3.5 3.5a4 4 0 0 0 5.7 5.7l2-2" />
                        </svg>
                      </button>
                      <ChatEmojiPicker
                        open={composerMenu === 'emoji'}
                        disabled={composerDisabled}
                        onToggle={() =>
                          setComposerMenu(composerMenu === 'emoji' ? undefined : 'emoji')
                        }
                        onClose={() => setComposerMenu(undefined)}
                        onSelect={insertText}
                      />
                      {composerMenu === 'share' && (
                        <div className="composer-popover" id="composer-share-menu">
                          <label htmlFor="share-post">分享我的招募</label>
                          <LoadState {...myPosts} retry={myPosts.refresh} />
                          <select
                            id="share-post"
                            aria-label="分享我的招募"
                            disabled={composerDisabled}
                            value=""
                            onChange={(e) => {
                              const post = myPosts.data?.find(
                                (item) => String(item.id) === e.target.value,
                              );
                              if (!post) return;
                              // 插入以招募名称显示的超链接，不再先换行；插入后收起浮窗。
                              const url =
                                window.location.origin + window.location.pathname + '#/detail/' + post.id;
                              if (!composerRef.current?.insertLink(post.title, url)) {
                                toast('消息最多 4000 字，请缩短后再插入');
                                return;
                              }
                              setComposerMenu(undefined);
                            }}
                          >
                            <option value="">选择招募并插入链接</option>
                            {myPosts.data
                              ?.filter((p) => !p.unavailable && !p.interaction_paused)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.title}
                                </option>
                              ))}
                          </select>
                          {myPosts.data &&
                            !myPosts.data.some((p) => !p.unavailable && !p.interaction_paused) && (
                              <p>暂无可分享的招募</p>
                            )}
                        </div>
                      )}
                    </div>
                    <button
                      className="btn composer-send"
                      disabled={busy || !canMessage || (!body.trim() && !attachment)}
                    >
                      <span aria-hidden="true">➤</span> 发送
                    </button>
                  </div>
                </form>
              )}
            </>
          )}
        </section>
      </div>
      <MessageContextMenu
        target={messageMenu.target}
        onClose={messageMenu.close}
        reportType="message"
        reportTarget={(m) => ({ targetId: peerId, subjectMessageId: m.id })}
        onDelete={(message) => void removeMessage(message.id)}
        onRecall={(message) => recallMessage(message.id)}
      />
      {confirm && (
        <Modal title={confirm.title} onClose={() => !actionBusy && setConfirm(undefined)}>
          <p style={{ margin: '18px 0' }}>
            {confirm.message ??
              '本操作仅影响你的界面，对方仍可查看记录。隐藏的会话在收到新消息后重新出现。'}
          </p>
          <ErrorNote error={actionError} />
          <button
            className="btn danger"
            disabled={actionBusy}
            onClick={async () => {
              setActionBusy(true);
              try {
                await write(confirm.path, confirm.method);
                chatCache.invalidate('dm', peerId);
                if (confirm.method === 'POST') {
                  setOpenedPeers((previous) => previous.filter((person) => person.id !== peerId));
                  setParams({});
                }
                setConfirm(undefined);
                if (confirm.method === 'DELETE') await loadMessages.current(true);
                conversations.refresh();
                refreshInbox();
                toast('操作已完成');
              } catch (e) {
                setActionError((e as Error).message);
              } finally {
                setActionBusy(false);
              }
            }}
          >
            确认{confirm.title}
          </button>
        </Modal>
      )}
    </>
  );
}
