import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { useSession } from '../context';
import { ReportButton } from './SafetyActions';

/** 右键（或触屏长按、键盘 Shift+F10）消息时弹出的操作菜单目标。 */
type MenuTarget<T> = { x: number; y: number; message: T; own: boolean; recallable: boolean };

export const RECALL_WINDOW_MS = 2 * 60 * 1000;

export function canRecall(createdAt: string): boolean {
  const sentAt = new Date(createdAt).getTime();
  return Number.isFinite(sentAt) && Date.now() - sentAt <= RECALL_WINDOW_MS;
}

export function useMessageContextMenu<T extends { id: number; created_at: string }>() {
  const [target, setTarget] = useState<MenuTarget<T>>();
  const timer = useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => cancel, []);
  const close = () => setTarget(undefined);
  // 撤回资格在右键那一刻确定：菜单保持打开期间即使超过时限仍按可撤回处理。
  const open = (x: number, y: number, message: T, own: boolean) =>
    setTarget({ x, y, message, own, recallable: own && canRecall(message.created_at) });
  const bind = (message: T, own: boolean) => ({
    tabIndex: 0,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      cancel();
      open(event.clientX, event.clientY, message, own);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      open(box.left + 24, box.top + 16, message, own);
    },
    // 触屏没有右键，长按 480ms 视为同一操作。
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse') return;
      cancel();
      const { clientX, clientY } = event;
      timer.current = window.setTimeout(() => open(clientX, clientY, message, own), 480);
    },
    onPointerUp: cancel,
    onPointerMove: cancel,
    onPointerCancel: cancel,
  });
  return { target, bind, close };
}

export function MessageContextMenu<T extends { id: number; created_at: string }>({
  target,
  onClose,
  onDelete,
  onRecall,
  reportType,
  reportTarget,
}: {
  target?: MenuTarget<T>;
  onClose: () => void;
  onDelete: (message: T) => void;
  onRecall?: (message: T) => Promise<void> | void;
  reportType?: 'message' | 'chat_message';
  reportTarget?: (message: T) => {
    targetId: number;
    subjectUserId?: number;
    subjectMessageId: number;
  };
}) {
  const { toast } = useSession();
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  // 举报弹窗挂在菜单内部，弹窗打开期间菜单必须保持挂载，否则弹窗会随菜单一起被卸载。
  const [reporting, setReporting] = useState(false);
  const openedAt = useRef(0);

  useEffect(() => {
    if (target) openedAt.current = Date.now();
    else setReporting(false);
  }, [target]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !target || reporting) return;
    const box = element.getBoundingClientRect();
    element.style.left = Math.max(8, Math.min(target.x, window.innerWidth - box.width - 8)) + 'px';
    element.style.top = Math.max(8, Math.min(target.y, window.innerHeight - box.height - 8)) + 'px';
  }, [target, reporting]);

  useEffect(() => {
    if (!target) return;
    setBusy(false);
    function onPointer(event: Event) {
      if (reporting) return;
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    }
    function onEsc(event: globalThis.KeyboardEvent) {
      if (reporting) return;
      if (event.key === 'Escape') onClose();
    }
    // 右键聚焦消息时浏览器会补一次滚动事件，短暂忽略，避免菜单刚打开就被关掉。
    function onScroll() {
      if (reporting) return;
      if (Date.now() - openedAt.current < 350) return;
      onClose();
    }
    function onResize() {
      if (reporting) return;
      onClose();
    }
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onEsc);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [target, onClose, reporting]);

  if (!target) return null;
  // 仍可撤回时只给撤回；已超时或已撤回则只给删除，避免误删。
  const showRecall = target.own && target.recallable && !!onRecall;
  const showDelete = !showRecall;

  return (
    <div className="msg-context-menu" role="menu" aria-label="消息操作" ref={ref}>
      {showDelete && (
        <button
          type="button"
          role="menuitem"
          className="msg-dot-item"
          onClick={() => {
            onClose();
            onDelete(target.message);
          }}
        >
          删除
        </button>
      )}
      {!target.own && reportType && reportTarget && (
        <ReportButton
          type={reportType}
          {...reportTarget(target.message)}
          triggerClassName="msg-dot-item"
          onOpen={() => setReporting(true)}
          onClosed={() => {
            setReporting(false);
            onClose();
          }}
        />
      )}
      {showRecall && (
        <button
          type="button"
          role="menuitem"
          className="msg-dot-item"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onRecall!(target.message);
            } catch (error) {
              toast((error as Error).message);
            } finally {
              setBusy(false);
              onClose();
            }
          }}
        >
          撤回
        </button>
      )}
    </div>
  );
}
