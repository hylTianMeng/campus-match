export function ChatSkeleton({ visible }: { visible: boolean }) {
  return visible ? (
    <div className="chat-skeleton" role="status" aria-label="正在加载聊天记录">
      <span />
      <span />
      <span />
    </div>
  ) : null;
}
