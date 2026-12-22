import { useEffect, useState } from 'react';
import { useData, write } from '../api';
import { useSession } from '../context';
import type { CommonChat, Person, Post } from '../types';
import { ErrorNote, Field, Modal } from './ui';

type BlockInfo = { blocked_by_me: boolean; can_block: boolean };
/** 按用户缓存的拉黑权限，切换会话时直接复用，避免按钮闪现。 */
const blockInfoCache = new Map<number, BlockInfo>();

export function ReportButton({
  type,
  targetId,
  subjectUserId,
  subjectMessageId,
  triggerClassName,
  onOpen,
  onClosed,
}: {
  type: 'post' | 'message' | 'chat_message';
  targetId: number;
  subjectUserId?: number;
  subjectMessageId?: number;
  triggerClassName?: string;
  onOpen?: () => void;
  onClosed?: () => void;
}) {
  const { user, toast } = useSession();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // 关闭时必须通知外部：右键菜单里的举报按钮依赖它把自己一并收起。
  const close = () => {
    setOpen(false);
    onClosed?.();
  };
  if (!user?.verified || user.banned) return null;
  return (
    <>
      <button
        type="button"
        role={triggerClassName ? 'menuitem' : undefined}
        className={'link' + (triggerClassName ? ' ' + triggerClassName : '')}
        onClick={() => {
          setOpen(true);
          setError('');
          onOpen?.();
        }}
      >
        举报
      </button>
      {open && (
        <Modal title="提交举报" onClose={() => !busy && close()}>
          <p style={{ margin: '16px 0' }}>举报将交由管理员人工核实。请说明具体问题。</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              try {
                await write('/reports', 'POST', {
                  target_type: type,
                  target_id: targetId,
                  subject_user_id: subjectUserId,
                  subject_message_id: subjectMessageId,
                  reason,
                });
                setReason('');
                toast('举报已提交，可在我的举报查看进展');
                close();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="举报理由 *">
              <textarea
                required
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>
              提交举报
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}

/** 主页举报三步向导：先选类型，再选具体目标，最后填写理由。 */
export function PersonReportButton({
  person,
  posts,
  commonChats,
}: {
  person: Person;
  posts: Post[];
  commonChats: CommonChat[];
}) {
  const { user, toast } = useSession();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<'type' | 'form'>('type');
  const [type, setType] = useState<'post' | 'message' | 'chat_message'>('post');
  const [postId, setPostId] = useState<number>();
  const [chatId, setChatId] = useState<number>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user?.verified || user.banned || person.id === user.id) return null;

  const canProceed =
    type === 'message' || (type === 'post' && !!postId) || (type === 'chat_message' && !!chatId);

  const payload = () => {
    if (type === 'post') {
      return { target_type: 'post', target_id: postId!, reason };
    }
    if (type === 'message') {
      return { target_type: 'message', target_id: person.id, reason };
    }
    return {
      target_type: 'chat_message',
      target_id: chatId!,
      subject_user_id: person.id,
      reason,
    };
  };

  const openWizard = () => {
    setOpen(true);
    setStep('type');
    setType('post');
    setPostId(undefined);
    setChatId(undefined);
    setReason('');
    setError('');
  };

  return (
    <>
      <button type="button" className="link" onClick={openWizard}>
        举报
      </button>
      {open && (
        <Modal title="举报" onClose={() => !busy && setOpen(false)}>
          {step === 'type' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!canProceed) return;
                setStep('form');
              }}
            >
              <Field label="举报类型 *">
                <select
                  value={type}
                  onChange={(e) =>
                    setType(e.target.value as 'post' | 'message' | 'chat_message')
                  }
                >
                  <option value="post" disabled={!posts.length}>
                    招募
                  </option>
                  <option value="message">消息（私信）</option>
                  <option value="chat_message" disabled={!commonChats.length}>
                    群聊
                  </option>
                </select>
              </Field>
              {type === 'post' && (
                <Field label="选择招募 *">
                  <select
                    value={postId ?? ''}
                    onChange={(e) => setPostId(Number(e.target.value))}
                    required
                  >
                    <option value="" disabled>
                      选择对方发布的招募
                    </option>
                    {posts.map((post) => (
                      <option key={post.id} value={post.id}>
                        {post.title}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {type === 'message' && (
                <p style={{ margin: '16px 0' }}>举报你与「{person.name}」的整个私信会话。</p>
              )}
              {type === 'chat_message' && (
                <Field label="选择群聊 *">
                  <select
                    value={chatId ?? ''}
                    onChange={(e) => setChatId(Number(e.target.value))}
                    required
                  >
                    <option value="" disabled>
                      选择共同所在群聊
                    </option>
                    {commonChats.map((chat) => (
                      <option key={chat.chat_id} value={chat.chat_id}>
                        {chat.title}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <div className="actions" style={{ marginTop: 16 }}>
                <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                  取消
                </button>
                <button className="btn" disabled={!canProceed}>
                  下一步
                </button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError('');
                try {
                  await write('/reports', 'POST', payload());
                  toast('举报已提交，可在我的举报查看进展');
                  setOpen(false);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <p style={{ margin: '16px 0' }}>举报将交由管理员人工核实。请说明具体问题。</p>
              <Field label="举报理由 *">
                <textarea
                  required
                  maxLength={1000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              <ErrorNote error={error} />
              <div className="actions" style={{ marginTop: 16 }}>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setStep('type')}
                  disabled={busy}
                >
                  返回
                </button>
                <button className="btn" disabled={busy}>
                  提交举报
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </>
  );
}

export function BlockButton({
  personId,
  onChange,
  initial,
}: {
  personId: number;
  onChange?: () => void;
  /** 父级已经取到的会话权限信息；传了就复用，不再重复请求同一接口。 */
  initial?: BlockInfo;
}) {
  const { user, toast } = useSession();
  const info = useData<BlockInfo>(
    user && !user.is_admin && personId !== user.id && !initial
      ? '/conversations/' + personId
      : null,
  );
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 切换会话时先用上次结果占位，避免按钮先隐藏再出现的闪烁。
  const cached = blockInfoCache.get(personId);
  useEffect(() => {
    const value = info.data ?? initial;
    if (value) blockInfoCache.set(personId, value);
  }, [personId, info.data, initial]);
  const known = info.data ?? initial ?? cached;
  if (!user?.verified || user.banned || user.is_admin || personId === user.id) return null;
  // 权限信息返回前先用与按钮完全一致的占位文本，切换会话时不会出现按钮隐藏再出现的闪烁。
  if (!known && !info.error) {
    return (
      <span className="link" aria-hidden="true">
        拉黑
      </span>
    );
  }
  if (!known?.can_block) return <ErrorNote error={info.error} />;
  const blocked = !!known.blocked_by_me;
  return (
    <>
      <button
        className="link"
        onClick={() => {
          setError('');
          setOpen(true);
        }}
      >
        {blocked ? '解除拉黑' : '拉黑'}
      </button>
      <ErrorNote error={info.error} />
      {open && (
        <Modal title={blocked ? '解除拉黑' : '拉黑用户'} onClose={() => !busy && setOpen(false)}>
          <p style={{ margin: '18px 0' }}>
            {blocked
              ? '解除后可恢复符合条件的新申请和私信，旧申请保持原结果。'
              : '拉黑后双方将无法互发私信，对方也无法申请你的招募。现有待审申请将被拒绝，已录取结果保留。'}
          </p>
          <ErrorNote error={error} />
          <button
            className="btn danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await write('/blocks/' + personId, blocked ? 'DELETE' : 'PUT');
                setOpen(false);
                info.refresh();
                onChange?.();
                toast(blocked ? '已解除拉黑' : '已拉黑');
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            确认{blocked ? '解除拉黑' : '拉黑'}
          </button>
        </Modal>
      )}
    </>
  );
}
