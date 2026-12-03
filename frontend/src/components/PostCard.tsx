import { Link } from 'react-router-dom';
import type { Post } from '../types';
import { Tags, Badge, Avatar } from './ui';
export function PostCard({ post, showDeadline = true }: { post: Post; showDeadline?: boolean }) {
  if (post.unavailable)
    return (
      <article className="card">
        <h3>内容暂不可查看</h3>
        <p>相关记录已保留。</p>
      </article>
    );
  const accepted = post.roles.reduce((n, r) => n + r.accepted, 0),
    total = post.roles.reduce((n, r) => n + r.capacity, 0);
  const days = Math.ceil((Date.parse(post.deadline) - Date.now()) / 86400000);
  return (
    <article className="card">
      <div className="between">
        <span className="eyebrow">
          {post.category} / {String(post.id).padStart(2, '0')}
        </span>
        <Badge color={post.status === 'open' ? 'green' : 'gray'}>
          {post.taken_down || post.end_reason === 'taken_down'
            ? '已下架'
            : post.status === 'open' ? '招募中' : '已结束'}
        </Badge>
      </div>
      <h3>
        <Link to={'/detail/' + post.id}>{post.title}</Link>
      </h3>
      {post.topic_id && post.topic_name && (
        <Link className="topic-post-link" to={'/topic/' + post.topic_id}>
          {post.topic_name} · {post.topic_period}
        </Link>
      )}
      <p>{post.description.split('\n')[0]}</p>
      <Tags values={post.tags} />
      <div className="roleline">
        <span>
          {post.roles
            .slice(0, 2)
            .map((r) => r.name)
            .join(' · ')}
        </span>
        <span>
          {total ? `${accepted} / ${total} 已录取` : '未设置岗位'}
        </span>
      </div>
      <div className="progress">
        <span style={{ width: `${total ? (accepted / total) * 100 : 0}%` }} />
      </div>
      <div className="small muted">
        {showDeadline && post.status === 'open' && days <= 7 && (
          <>
            <Badge color={days <= 1 ? 'red' : 'amber'}>不足 {Math.max(1, days)} 天截止</Badge>{' '}
            ·{' '}
          </>
        )}
        {post.place || '地点待定'}
      </div>
      <div className="cardfoot">
        <span className="card-author">
          <Avatar name={post.owner.name} url={post.owner.avatar_url} />
          <span>{post.owner.name}</span>
        </span>
        <Link className="link" to={'/detail/' + post.id}>
          查看招募 ↗
        </Link>
      </div>
    </article>
  );
}
