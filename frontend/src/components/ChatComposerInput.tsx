import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

/** 输入框初始高度与最大高度（含内边距）。 */
export const COMPOSER_MIN_HEIGHT = 96;
export const COMPOSER_MAX_HEIGHT = 160;

export type ChatComposerHandle = {
  /** 在光标处插入纯文本，超过字数上限时返回 false。 */
  insertText: (text: string) => boolean;
  /** 在光标处插入以文字显示的超链接，超过字数上限时返回 false。 */
  insertLink: (label: string, href: string) => boolean;
  focus: () => void;
};

const LINK_PATTERN = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;

/** 把编辑器内容序列化为「[名称](链接)」形式的纯文本。 */
function serialize(root: HTMLElement): string {
  // 浏览器会为空行插入占位 <br>，此时不应算作内容。
  if (!root.textContent) return '';
  let out = '';
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.nodeValue ?? '';
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const element = child as HTMLElement;
      if (element.tagName === 'BR') {
        out += '\n';
        return;
      }
      if (element.tagName === 'A') {
        out += `[${element.textContent ?? ''}](${element.getAttribute('href') ?? ''})`;
        return;
      }
      const isBlock = element.tagName === 'DIV' || element.tagName === 'P';
      if (isBlock && out && !out.endsWith('\n')) out += '\n';
      walk(element);
    });
  };
  walk(root);
  return out;
}

function createLink(label: string, href: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.setAttribute('href', href);
  link.textContent = label;
  // 链接整体不可编辑，退格可一次删除。
  link.contentEditable = 'false';
  return link;
}

/** 把「[名称](链接)」文本还原成文本节点、换行与链接。 */
function buildContent(value: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const pushText = (text: string) => {
    text.split('\n').forEach((line, index) => {
      if (index > 0) fragment.appendChild(document.createElement('br'));
      if (line) fragment.appendChild(document.createTextNode(line));
    });
  };
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  LINK_PATTERN.lastIndex = 0;
  while ((match = LINK_PATTERN.exec(value))) {
    pushText(value.slice(lastIndex, match.index));
    fragment.appendChild(createLink(match[1], match[2]));
    lastIndex = match.index + match[0].length;
  }
  pushText(value.slice(lastIndex));
  return fragment;
}

/**
 * 聊天输入框：以富文本呈现，分享的招募显示为可点击样式的超链接，
 * 提交时序列化成「[名称](链接)」纯文本，保持与既有消息格式一致。
 */
export const ChatComposerInput = forwardRef<
  ChatComposerHandle,
  {
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    disabled: boolean;
    maxLength: number;
    ariaLabel: string;
    placeholder: string;
  }
>(function ChatComposerInput(
  { value, onChange, onSubmit, disabled, maxLength, ariaLabel, placeholder },
  ref,
) {
  const elementRef = useRef<HTMLDivElement>(null);
  const lastValue = useRef<string | null>(null);

  const autosize = () => {
    const element = elementRef.current;
    if (!element) return;
    element.style.height = '0px';
    const borders = element.offsetHeight - element.clientHeight;
    const needed = element.scrollHeight + borders;
    element.style.height =
      Math.min(COMPOSER_MAX_HEIGHT, Math.max(COMPOSER_MIN_HEIGHT, needed)) + 'px';
    element.style.overflowY = needed > COMPOSER_MAX_HEIGHT ? 'auto' : 'hidden';
  };

  const emit = () => {
    const element = elementRef.current;
    if (!element) return;
    const next = serialize(element);
    lastValue.current = next;
    element.setAttribute('data-value', next);
    autosize();
    onChange(next);
  };

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    if (lastValue.current !== value) {
      element.replaceChildren(buildContent(value));
      lastValue.current = value;
    }
    element.setAttribute('data-value', value);
    autosize();
  }, [value]);

  const caretRange = () => {
    const element = elementRef.current;
    if (!element) return undefined;
    const selection = window.getSelection();
    if (selection && selection.rangeCount) {
      const range = selection.getRangeAt(0);
      if (element.contains(range.commonAncestorContainer)) return range.cloneRange();
    }
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    return range;
  };

  const insertNodes = (nodes: Node[]) => {
    const element = elementRef.current;
    if (!element) return;
    element.focus();
    const range = caretRange();
    if (!range) return;
    range.deleteContents();
    const fragment = document.createDocumentFragment();
    nodes.forEach((node) => fragment.appendChild(node));
    const last = nodes[nodes.length - 1];
    range.insertNode(fragment);
    if (last) {
      const selection = window.getSelection();
      const after = document.createRange();
      after.setStartAfter(last);
      after.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(after);
    }
    emit();
    element.focus();
  };

  const insertPlain = (text: string) => {
    const nodes: Node[] = [];
    text.split('\n').forEach((line, index) => {
      if (index > 0) nodes.push(document.createElement('br'));
      if (line) nodes.push(document.createTextNode(line));
    });
    insertNodes(nodes);
  };

  useImperativeHandle(ref, () => ({
    insertText(text: string) {
      if (disabled) return false;
      const element = elementRef.current;
      const current = element ? serialize(element) : '';
      if (current.length + text.length > maxLength) return false;
      insertPlain(text);
      return true;
    },
    insertLink(label: string, href: string) {
      if (disabled) return false;
      const element = elementRef.current;
      const current = element ? serialize(element) : '';
      if (current.length + label.length + href.length + 4 > maxLength) return false;
      insertNodes([createLink(label, href)]);
      return true;
    },
    focus() {
      elementRef.current?.focus();
    },
  }));

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    onSubmit();
  };

  // 编辑器内的链接只作展示，点击时不跳转，避免丢失草稿，改为把光标放到链接后。
  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const element = elementRef.current;
    const link = (event.target as HTMLElement).closest?.('a');
    if (!element || !link || !element.contains(link)) return;
    event.preventDefault();
    const after = document.createRange();
    after.setStartAfter(link);
    after.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(after);
    element.focus();
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (!text) return;
    const element = elementRef.current;
    const current = element ? serialize(element) : '';
    const room = Math.max(0, maxLength - current.length);
    if (!room) return;
    insertPlain(text.slice(0, room));
  };

  return (
    <div
      ref={elementRef}
      className={'composer-input' + (disabled ? ' disabled' : '')}
      role="textbox"
      aria-multiline="true"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      contentEditable={!disabled}
      suppressContentEditableWarning
      data-placeholder={placeholder}
      spellCheck={false}
      onInput={() => {
        if (!disabled) emit();
      }}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
    />
  );
});
