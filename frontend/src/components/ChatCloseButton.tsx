/** 关闭当前会话的图标按钮，行为与原「关闭会话」文字按钮一致。 */
export function CloseChatButton({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="chat-close-btn" aria-label="关闭会话" title="关闭会话" onClick={onClose}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  );
}
