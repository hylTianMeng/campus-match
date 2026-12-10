import { useEffect, useId, useRef } from 'react';

export function insertComposerText(
  input: HTMLTextAreaElement | null,
  body: string,
  text: string,
  updateBody: (body: string) => void,
) {
  const start = input?.selectionStart ?? body.length;
  const end = input?.selectionEnd ?? body.length;
  const nextBody = body.slice(0, start) + text + body.slice(end);
  if (nextBody.length > 4000) return false;
  updateBody(nextBody);
  requestAnimationFrame(() => {
    input?.focus();
    input?.setSelectionRange(start + text.length, start + text.length);
  });
  return true;
}

export function ChatEmojiPicker({
  open,
  disabled,
  onToggle,
  onClose,
  onSelect,
}: {
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelect: (emoji: string) => void;
}) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // 点击面板与按钮以外的位置时自动收起，不再提供「关闭菜单」按钮。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, onClose]);
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="composer-icon"
        aria-label="插入表情"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={onToggle}
      >
        <span aria-hidden="true">☺</span>
      </button>
      {open && !disabled && (
        <div
          className="composer-popover emoji-picker"
          id={id}
          aria-label="选择表情"
          ref={panelRef}
        >
          {['😀', '😊', '👍', '🎉', '🙏', '🤝', '❤️', '👋'].map((emoji) => (
            <button
              type="button"
              key={emoji}
              aria-label={'插入 ' + emoji}
              onClick={() => onSelect(emoji)}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
