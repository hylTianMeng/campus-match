import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

/** 单行起步，随文本及可用宽度变化自动调整高度。 */
export function AutoGrowTextarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = input.current!;
    function resize() {
      element.style.height = '0px';
      const border = element.offsetHeight - element.clientHeight;
      element.style.height = `${Math.min(240, Math.max(44, element.scrollHeight + border))}px`;
      element.style.overflowY = element.scrollHeight + border > 240 ? 'auto' : 'hidden';
    }
    let width = -1;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width !== width) {
        width = entry.contentRect.width;
        resize();
      }
    });
    resize();
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.value]);
  return <textarea {...props} ref={input} rows={1} className={'auto-grow-textarea ' + (props.className ?? '')} style={{ ...props.style, minHeight: 44, maxHeight: 240, resize: 'none' }} />;
}
