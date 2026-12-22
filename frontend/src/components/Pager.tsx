import { useEffect, useState } from 'react';
import { LOADING_DELAY_MS, useDelayedFlag } from '../loading';

/** 后台列表每页条数，与后端默认分页大小保持一致。 */
export const ADMIN_PAGE_SIZE = 50;

/**
 * 后台列表通用翻页条：上一页 / 第 N 页 / 下一页。
 * count 为本页条目数（服务端分页时用于判断是否还有下一页：不足一页即最后一页）；
 * hasNext 用于已知总页数的客户端分页，显式告知是否还有下一页。
 */
export function Pager({
  page,
  setPage,
  count,
  pending = false,
  hasNext,
}: {
  page: number;
  setPage: (value: number) => void;
  count?: number;
  pending?: boolean;
  hasNext?: boolean;
}) {
  // 翻页请求超过阈值才提示“正在加载…”，快请求不闪提示。
  const showLoading = useDelayedFlag(pending, LOADING_DELAY_MS);
  const [target, setTarget] = useState<number>();
  // 新一页数据就绪后再回到页面顶部：避免停在旧页底部时，新页变短导致视口被滚动夹取而“上移”。
  // 客户端分页没有 pending 阶段，目标页生效后同样回到顶部。
  useEffect(() => {
    if (target === undefined) return;
    if (pending) return;
    if (target === page) {
      setTarget(undefined);
      window.scrollTo({ top: 0 });
    }
  }, [target, page, pending]);
  function go(next: number) {
    if (pending) return;
    setTarget(next);
    setPage(next);
  }
  const nextDisabled =
    pending || (hasNext !== undefined ? !hasNext : count === undefined || count < ADMIN_PAGE_SIZE);
  return (
    <div className="actions admin-pager" style={{ marginTop: 16 }}>
      <button className="btn secondary" disabled={page === 0 || pending} onClick={() => go(page - 1)}>
        上一页
      </button>
      <span className="admin-pager-page" role="status" aria-live="polite">
        {showLoading ? '正在加载…' : `第 ${page + 1} 页`}
      </span>
      <button className="btn secondary" disabled={nextDisabled} onClick={() => go(page + 1)}>
        下一页
      </button>
    </div>
  );
}
