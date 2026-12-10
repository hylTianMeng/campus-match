import { useChatMessages } from '../useChatMessages';
import { useAutoGrowTextarea } from '../useAutoGrowTextarea';
import { chatTimeLabel, needsTimeSeparator } from '../chatTime';
import { ChatSkeleton } from './ChatSkeleton';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, useData, write, MESSAGE_POLL_MS, refreshInbox } from '../api';
import { useSession } from '../context';
import type { ChatInfo, ChatMessage } from '../types';
import { Avatar, ErrorNote, Modal, date } from './ui';
import { MessageBody } from './MessageBody';
import { ChatEmojiPicker, insertComposerText } from './ChatEmojiPicker';
import { MessageContextMenu, useMessageContextMenu } from './MessageContextMenu';
import { AttachmentFile } from './AttachmentFile';
import { ChatFilePicker, SelectedChatFile, readChatAttachment } from './ChatFilePicker';
import { CloseChatButton } from './ChatCloseButton';

/** 满员（招募结束）后距自动遣散的剩余时间，格式 XdXh / XhXm。 */
function countdownText(scatterAt: string, nowMs: number): string | null {
  const ms = Date.parse(scatterAt) - nowMs;
  if (!(ms > 0)) return null;
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}天${hours}时`;
  if (hours > 0) return `${hours}时${minutes}分`;
  return `${minutes}分钟`;
}

export function GroupChatView({
  chatId,
  title,
  unavailable = false,
  onClose,
}: {
  chatId: number;
  title?: string;
  unavailable?: boolean;
  onClose: () => void;
}) {
  const { user, toast, chatCache } = useSession();
  const info = useData<ChatInfo>(
    chatId ? '/chats/' + chatId + '/info' : null,
    MESSAGE_POLL_MS,
    true,
  );
  const denied =
    unavailable || (info.error instanceof ApiError && [401, 403, 404].includes(info.error.status));
  const {
    messages,
    confirmed,
    loading,
    showLoading,
    error,
    loadMessages,
    removeLocal,
    patchLocal,
  } = useChatMessages<ChatMessage>('group', chatId, undefined, denied);
  const [body, setBody] = useState('');
  const [attachment, setAttachment] = useState<File>();
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrowTextarea(inputRef, body, chatId);
  const pending = useRef<{ body: string; attachment?: File; id: string }>(undefined);
  const chatBodyRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [confirm, setConfirm] = useState<'delete' | 'dissolve'>();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const messageMenu = useMessageContextMenu<ChatMessage>();
  // 侧栏：closed 关闭 / open 展开 / closing 向右划回动画中
  const [drawer, setDrawer] = useState<'closed' | 'open' | 'closing'>('closed');
  const [countdown, setCountdown] = useState('');
  useEffect(() => {
    const tick = () => {
      const scatterAt = info.data?.scatter_at;
      setCountdown(scatterAt ? (countdownText(scatterAt, Date.now()) ?? '') : '');
    };
    tick();
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  }, [info.data?.scatter_at]);

  useLayoutEffect(() => {
    const container = chatBodyRef.current;
    if (container && followLatest.current && !loading) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, loading]);

  async function send() {
    if (!info.data?.can_send || busy || (!body.trim() && !attachment)) return;
    if (
      !pending.current ||
      pending.current.body !== body ||
      pending.current.attachment !== attachment
    ) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      pending.current = { body, attachment, id };
    }
    const client_id = pending.current.id;
    setBusy(true);
    setEmojiOpen(false);
    setSendError('');
    try {
      const filePayload = attachment ? await readChatAttachment(attachment) : undefined;
      await write('/chats/' + chatId, 'POST', { body, client_id, attachment: filePayload });
      pending.current = undefined;
      setBody('');
      setAttachment(undefined);
      followLatest.current = true;
      await loadMessages.current();
      refreshInbox();
    } catch (e) {
      setSendError((e as Error).message);
      if (e instanceof Error && /遣散|禁言|暂停/.test(e.message)) info.refresh();
    } finally {
      setBusy(false);
    }
  }

  function requestDelete() {
    setActionError('');
    if (!info.data) return;
    if (!info.data.can_delete) {
      toast('由于该群聊对应招募还未结束，无法删除');
      return;
    }
    setConfirm('delete');
  }

  async function recallMessage(message: ChatMessage) {
    await write('/chats/' + chatId + '/messages/' + message.id + '/recall', 'POST');
    patchLocal(message.id, { recalled_at: new Date().toISOString() });
    refreshInbox();
    toast('消息已撤回');
  }

  async function deleteMessage(message: ChatMessage) {
    try {
      await write('/chats/' + chatId + '/messages/' + message.id, 'DELETE');
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    // 本地移除并忽略自身触发的会话失效事件，保持当前滚动位置。
    chatCache.markSelfUpdate('group', chatId);
    removeLocal(message.id);
    refreshInbox();
    toast('消息已删除');
  }

  function restrictionNotice(data: ChatInfo): string {
    if (data.dissolved) return `群聊已由${data.dissolved_by_name ?? '发布者'}解散，转为只读。`;
    if (data.read_only) return '群聊已遣散，转为只读。';
    if (data.muted) return '你在当前群聊中被禁言，暂不能发言。';
    if (data.post_status === 'ended') return '招募已结束，群聊将在遣散倒计时后转为只读。';
    return '';
  }

  const data = denied ? undefined : info.data;
  const visibleMessages = messages.filter((m) => m.id > (data?.history_after_id ?? 0));
  const composerDisabled = busy || !data?.can_send;
  const activeMembers = data?.members.filter((m) => !m.left) ?? [];
  const showCountdown = Boolean(
    data && data.scatter_at && !data.dissolved && !data.read_only && countdown,
  );
  const drawerVisible = drawer !== 'closed';
  function closeDrawer() {
    setDrawer('closing');
    setTimeout(() => setDrawer('closed'), 220);
  }

  return (
    <>
      <div className="chathead between">
        <div className="chathead-title">
          <h3 title={data ? data.title : (title ?? '群聊')}>
            {data ? data.title : (title ?? '群聊')}
          </h3>
          {data && (
            <span className="chat-members">{activeMembers.length} 位成员</span>
          )}
        </div>
        <div className="actions">
          {showCountdown && (
            <span className="chat-countdown" title="招募结束满 7 天后群聊自动解散转为只读">
              ⏳ {countdown}后自动解散
            </span>
          )}
          <button
            className="msg-dot-btn head-dots"
            aria-label="群聊信息与操作"
            aria-expanded={drawerVisible}
            onClick={() => setDrawer('open')}
          >
            ⋯
          </button>
          <CloseChatButton onClose={onClose} />
        </div>
      </div>
      <ErrorNote error={unavailable ? new Error('当前群聊已不可访问') : info.error} />
      {data?.dissolved && (
        <div className="notice warn chat-restriction">{restrictionNotice(data)}</div>
      )}
      {data && !data.dissolved && data.read_only && (
        <div className="notice warn chat-restriction">{restrictionNotice(data)}</div>
      )}
      {data && data.muted && !data.read_only && !data.dissolved && (
        <div className="notice warn chat-restriction">{restrictionNotice(data)}</div>
      )}
      <div
        className="chat-body"
        aria-label="群聊记录"
        ref={chatBodyRef}
        onScroll={(event) => {
          const container = event.currentTarget;
          followLatest.current =
            container.scrollHeight - container.scrollTop - container.clientHeight < 80;
        }}
      >
        <ChatSkeleton visible={showLoading} />
        {visibleMessages.map((m, index) => {
          const isOwn = m.sender_id === user!.id;
          const showTime = needsTimeSeparator(m.created_at, visibleMessages[index - 1]?.created_at);
          return (
            <article
              key={m.id}
              {...(user!.verified && !user!.banned ? messageMenu.bind(m, isOwn) : undefined)}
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
                  <span>{isOwn ? '你撤回了一条消息' : `${m.sender_name} 撤回了一条消息`}</span>
                  {/* 只有最新的一条撤回消息可以重新编辑。 */}
                  {isOwn && m.body && index === visibleMessages.length - 1 && (
                    <button
                      type="button"
                      className="chat-recalled-edit"
                      onClick={() => {
                        setBody(m.body);
                        inputRef.current?.focus();
                      }}
                    >
                      重新编辑
                    </button>
                  )}
                </div>
              ) : (
                <div className="chat-message-content">
                  <Avatar
                    name={m.sender_name}
                    url={data?.members.find((member) => member.id === m.sender_id)?.avatar_url}
                  />
                  <div className="message-main">
                    <div className="message-sender">
                      <span>{m.sender_name}</span>
                      {data && m.sender_id === data.owner.id && (
                        <span className="message-sender-owner">群主</span>
                      )}
                    </div>
                    <div className="message">
                      <MessageBody body={m.body} />
                      {m.attachment_filename && (
                        <AttachmentFile
                          filename={m.attachment_filename}
                          url={`/api/chats/${chatId}/messages/${m.id}/attachment`}
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </article>
          );
        })}
        {data && confirmed && !messages.length && !error && (
          <div className="chat-placeholder">
            <h2>还没有消息</h2>
            <p>发送一条消息，开始群聊吧</p>
          </div>
        )}
      </div>
      <ErrorNote error={error} />
      {error && (
        <button className="link" onClick={() => void loadMessages.current(true)}>
          刷新会话
        </button>
      )}
      {data && user!.verified && !user!.banned && (
        <form
          className="composer"
          aria-busy={busy}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={inputRef}
            aria-label="群聊内容"
            maxLength={4000}
            placeholder={data.can_send ? 'Enter 发送，Shift + Enter 换行' : '群聊当前转为只读'}
            value={body}
            disabled={composerDisabled}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <SelectedChatFile
            file={attachment}
            disabled={busy}
            onRemove={() => {
              setAttachment(undefined);
              setSendError('');
            }}
          />
          <ErrorNote error={sendError} />
          <div className="composer-footer">
            <div
              className="composer-tools"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && emojiOpen) {
                  setEmojiOpen(false);
                  inputRef.current?.focus();
                }
              }}
            >
              <ChatFilePicker
                disabled={composerDisabled}
                onOpen={() => setEmojiOpen(false)}
                onSelect={(file) => {
                  setAttachment(file);
                  setSendError('');
                }}
                onError={setSendError}
              />
              <ChatEmojiPicker
                open={emojiOpen}
                disabled={composerDisabled}
                onToggle={() => setEmojiOpen(!emojiOpen)}
                onClose={() => setEmojiOpen(false)}
                onSelect={(emoji) => {
                  if (insertComposerText(inputRef.current, body, emoji, setBody)) {
                    setEmojiOpen(false);
                  } else {
                    toast('消息最多 4000 字，请缩短后再插入');
                  }
                }}
              />
            </div>
            <button
              className="btn composer-send"
              disabled={composerDisabled || (!body.trim() && !attachment)}
            >
              <span aria-hidden="true">➤</span> 发送
            </button>
          </div>
        </form>
      )}
      {drawerVisible && data && (
        <div className="chat-drawer-mask" onClick={() => drawer === 'open' && closeDrawer()}>
          <aside
            className={'chat-drawer' + (drawer === 'closing' ? ' closing' : '')}
            role="dialog"
            aria-label="群聊信息与操作"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="chat-drawer-head">
              <h3>群聊信息</h3>
              <button
                className="chat-drawer-close"
                aria-label="关闭侧栏"
                title="关闭侧栏"
                onClick={closeDrawer}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14" />
                  <path d="m13 6 6 6-6 6" />
                </svg>
              </button>
            </div>
            <div className="chat-drawer-body">
              <p className="drawer-meta">
                创立时间：{data.created_at ? date(data.created_at) : '--'}
              </p>
              <p className="drawer-meta">
                {data.full_at ? '满员时间：' + date(data.full_at) : '满员时间：--（招募尚未结束）'}
              </p>
              {data.full_at && !data.dissolved && countdown && (
                <p className="drawer-meta">自动解散倒计时：{countdown}</p>
              )}
              <h4>群聊成员（{activeMembers.length}）</h4>
              <ul className="chat-drawer-members">
                {activeMembers.map((m) => (
                  <li key={m.id}>
                    <Avatar name={m.name} url={m.avatar_url} />
                    <div className="grow">
                      <b>{m.name}</b>
                      <span className={'member-role' + (m.is_owner ? ' owner' : '')}>
                        {m.is_owner ? '群主' : m.role_name || '成员'}
                      </span>
                    </div>
                    {m.muted && <span className="member-muted">已禁言</span>}
                  </li>
                ))}
              </ul>
            </div>
            <div className="chat-drawer-actions">
              {data.is_owner && !data.dissolved && !data.read_only && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    setActionError('');
                    setConfirm('dissolve');
                  }}
                >
                  解散群聊
                </button>
              )}
              {!data.is_owner && (
                <button className="btn danger" onClick={requestDelete}>
                  删除群聊
                </button>
              )}
            </div>
          </aside>
        </div>
      )}
      <MessageContextMenu
        target={messageMenu.target}
        onClose={messageMenu.close}
        reportType="chat_message"
        onDelete={(message) => void deleteMessage(message)}
        onRecall={(message) => recallMessage(message)}
      />
      {confirm && (
        <Modal
          title={confirm === 'delete' ? '删除群聊' : '解散群聊'}
          onClose={() => !actionBusy && setConfirm(undefined)}
        >
          <p style={{ margin: '18px 0' }}>
            {confirm === 'delete'
              ? '删除后该群聊将从你的消息中心移除。当所有成员都删除后，群聊记录将在服务器保留 7 天供管理员核查，之后彻底清除。'
              : '解散后群聊立即转为只读，并从你的消息中心移除（对发布者等效于删除）；其他成员将收到通知，可各自删除该群聊。'}
          </p>
          <ErrorNote error={actionError} />
          <button
            className="btn danger"
            disabled={actionBusy}
            onClick={async () => {
              setActionBusy(true);
              try {
                if (confirm === 'delete') {
                  await write('/chats/' + chatId, 'DELETE');
                  chatCache.invalidate('group', chatId);
                  onClose();
                } else if (confirm === 'dissolve') {
                  await write('/chats/' + chatId + '/dissolve');
                  chatCache.invalidate('group', chatId);
                  info.refresh();
                }
                setConfirm(undefined);
                refreshInbox();
                toast(confirm === 'delete' ? '群聊已删除' : '群聊已解散');
              } catch (e) {
                setActionError((e as Error).message);
              } finally {
                setActionBusy(false);
              }
            }}
          >
            确认{confirm === 'delete' ? '删除' : '解散'}
          </button>
        </Modal>
      )}
    </>
  );
}
