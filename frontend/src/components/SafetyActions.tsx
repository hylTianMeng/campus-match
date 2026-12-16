import { useEffect, useState } from 'react';
import { useData, write } from '../api';
import { useSession } from '../context';
import { ErrorNote, Field, Modal } from './ui';

type BlockInfo = { blocked_by_me: boolean; can_block: boolean };
/** 按用户缓存的拉黑权限，切换会话时直接复用，避免按钮闪现。 */
const blockInfoCache = new Map<number, BlockInfo>();

export function ReportButton({
  type,
  targetId,
  triggerClassName,
  onOpen,
  onClosed,
}: {
  type: 'post' | 'user' | 'message' | 'chat_message';
  targetId: number;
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
                await write('/reports', 'POST', { target_type: type, target_id: targetId, reason });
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
            <Field label="举报理由">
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
