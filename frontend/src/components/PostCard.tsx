import { Link } from 'react-router-dom';
import type { Post } from '../types';
import { Tags, Badge, Avatar } from './ui';
export function PostCard({
  post,
  showDeadline = true,
  uniform = false,
}: {
  post: Post;
  showDeadline?: boolean;
  uniform?: boolean;
}) {
  if (post.unavailable)
    return (
      <article className={'card' + (uniform ? ' discover-post-card' : '')}>
        <h3>内容暂不可查看</h3>
        <p>相关记录已保留。</p>
      </article>
    );
  const accepted = post.roles.reduce((n, r) => n + r.accepted, 0),
    total = post.roles.reduce((n, r) => n + r.capacity, 0);
  const days = Math.ceil((Date.parse(post.deadline) - Date.now()) / 86400000);
  return (
    <article className={'card post-card' + (uniform ? ' discover-post-card' : '')} data-category={post.category}>
      <div className="between">
        <span className="post-category">{post.category}</span>
        <Badge color={post.status === 'open' ? 'green' : 'gray'}>
          {post.taken_down || post.end_reason === 'taken_down'
            ? '已下架'
            : post.status === 'open' ? '招募中' : '已结束'}
        </Badge>
      </div>
      <h3>
        <Link to={'/detail/' + post.id}>{post.title}</Link>
      </h3>
      {!uniform && post.topic_id && post.topic_name && (
        <Link className="topic-post-link" to={'/topic/' + post.topic_id}>
          {post.topic_name}{post.topic_period ? ` · ${post.topic_period}` : ''}
        </Link>
      )}
      <p className="post-summary">{post.description.split('\n')[0]}</p>
      {uniform ? (
        <div className="tags discover-post-tags" aria-label="招募主题与标签">
          {post.topic_id && post.topic_name && (
            <Link className="tag discover-topic-tag" to={'/topic/' + post.topic_id}>
              {post.topic_name}
            </Link>
          )}
          {(post.tags ?? []).slice(0, post.topic_id ? 2 : 3).map((tag) => <span className="tag" key={tag}>{tag}</span>)}
          {(post.tags?.length ?? 0) > (post.topic_id ? 2 : 3) && (
            <span className="tag discover-post-tags-more">
              +{post.tags.length - (post.topic_id ? 2 : 3)}
            </span>
          )}
        </div>
      ) : !!post.tags?.length && <Tags values={post.tags} />}
      <div className="post-roles">
        <div className="roleline">
          <span>{post.roles.slice(0, 2).map((r) => r.name).join(' · ') || '招募岗位'}</span>
          <span>{total ? `${accepted} / ${total} 已录取` : '未设置岗位'}</span>
        </div>
        {total > 0 && (
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${(accepted / total) * 100}%` }} />
          </div>
        )}
      </div>
      <div className="post-meta small muted">
        {showDeadline && post.status === 'open' && days <= 7 && (
          <Badge color={days <= 1 ? 'red' : 'amber'}>不足 {Math.max(1, days)} 天截止</Badge>
        )}
        <span className="post-place" title={post.place || undefined}>{post.place || '地点待定'}</span>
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
