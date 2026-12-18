import 'react';

// React 19 的 @types/react 尚未收录 Popover API 与 CSS Anchor Positioning 属性。
// RoleRestrictions.tsx 使用浏览器渐进增强能力，这里补齐类型声明以免 tsc -b 报错。
declare module 'react' {
  interface ButtonHTMLAttributes<T> {
    popoverTarget?: string;
  }
  interface HTMLAttributes<T> {
    popover?: 'auto' | 'manual' | '';
  }
  interface CSSProperties {
    anchorName?: string;
    positionAnchor?: string;
  }
}
