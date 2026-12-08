import { useLayoutEffect, useRef, type RefObject } from 'react';

/** 输入框初始高度与最大高度（含内边距与边框）。 */
export const COMPOSER_MIN_HEIGHT = 96;
export const COMPOSER_MAX_HEIGHT = 160;

/**
 * 让聊天输入框随内容行数自适应高度：空输入回到初始高度，
 * 达到上限后保持最大高度并在内部滚动。resetKey 变化（如切换会话）时重新测量。
 */
export function useAutoGrowTextarea(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  resetKey?: string | number,
) {
  // 输入框会随会话切换重新挂载，因此按「元素 + 内容」判断是否重算，
  // 只靠依赖数组会在重新挂载后漏掉测量，高度停在 CSS 默认值。
  const applied = useRef<{ element: HTMLTextAreaElement; signature: string }>(undefined);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const signature = String(resetKey) + '\u0000' + value;
    if (
      applied.current?.element === element &&
      applied.current.signature === signature &&
      element.style.height
    )
      return;
    applied.current = { element, signature };
    // 先归零再量 scrollHeight：既不受默认 rows 行数影响，删除内容后也能正确收缩。
    element.style.height = '0px';
    const borders = element.offsetHeight - element.clientHeight;
    const needed = element.scrollHeight + borders;
    element.style.height =
      Math.min(COMPOSER_MAX_HEIGHT, Math.max(COMPOSER_MIN_HEIGHT, needed)) + 'px';
    element.style.overflowY = needed > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden';
  });
}
