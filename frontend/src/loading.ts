import { useEffect, useState } from 'react';

/**
 * 全局加载体验的时间阈值集中在这里配置，避免散落在各组件内。
 * - LOADING_DELAY_MS：请求短于该时间不展示任何加载提示，避免闪烁。
 * - SLOW_LOADING_MS：超过该时间仍未就绪，提示加载较久。
 */
export const LOADING_DELAY_MS = 200;
export const SLOW_LOADING_MS = 5000;

/**
 * active 为 true 且持续超过 delay 后才返回 true；active 变 false 立即取消计时器并复位。
 * 用于“延迟展示加载提示”：快速请求直接跳过加载态，慢请求才出现骨架。
 */
export function useDelayedFlag(active: boolean, delay = LOADING_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    if (shown) return;
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [active, delay, shown]);
  return active && shown;
}

export type LoadingPhase = 'idle' | 'delayed' | 'slow' | 'ready';

/** 把一次请求划分为：未到阈值 / 展示骨架 / 加载过久 / 已完成。 */
export function useLoadingPhase(pending: boolean): LoadingPhase {
  const delayed = useDelayedFlag(pending, LOADING_DELAY_MS);
  const slow = useDelayedFlag(pending, SLOW_LOADING_MS);
  if (!pending) return 'ready';
  if (slow) return 'slow';
  return delayed ? 'delayed' : 'idle';
}
