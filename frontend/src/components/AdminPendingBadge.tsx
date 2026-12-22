export function AdminPendingBadge({ count }: { count?: number }) {
  if (!count) return null;
  return <span className="admin-pending-count" aria-label={`${count} 条待处理`}>
    {count > 99 ? '99+' : count}
  </span>;
}
