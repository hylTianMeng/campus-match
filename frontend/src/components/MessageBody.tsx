import { Fragment } from 'react';
import { Link } from 'react-router-dom';

/** 站内招募链接走路由跳转，站外链接另开窗口。 */
function renderLink(label: string, href: string, key: string) {
  try {
    const url = new URL(href);
    if (url.origin === window.location.origin && url.hash.startsWith('#/detail/'))
      return (
        <Link key={key} to={url.hash.slice(1)}>
          {label}
        </Link>
      );
    return (
      <a key={key} href={url.href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    );
  } catch {
    return <Fragment key={key}>{label}</Fragment>;
  }
}

function renderPlain(part: string, keyPrefix: string) {
  return part.split(/(https?:\/\/[^\s<>]+)/g).map((piece, index) => {
    const key = `${keyPrefix}-${index}`;
    if (!/^https?:\/\//.test(piece)) return <Fragment key={key}>{piece}</Fragment>;
    return renderLink(piece, piece, key);
  });
}

/** 把消息正文中的链接渲染为可点击元素；支持「[名称](链接)」与裸链接。 */
export function MessageBody({ body }: { body: string }) {
  const parts = body.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g);
  return (
    <>
      {parts.map((part, index) => {
        const markdown = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
        if (markdown) return renderLink(markdown[1], markdown[2], `md-${index}`);
        return <Fragment key={`text-${index}`}>{renderPlain(part, `text-${index}`)}</Fragment>;
      })}
    </>
  );
}
