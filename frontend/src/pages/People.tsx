import { ReportButton, BlockButton } from '../components/SafetyActions';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useData } from '../api';
import type { Person, Post, ResourceItem } from '../types';
import { useSession } from '../context';
import { Header, Tags, LoadState, Empty, Badge, Avatar, SafeLink } from '../components/ui';
import { PostCard } from '../components/PostCard';
import { AttachmentFile } from '../components/AttachmentFile';
export function People() {
  const { user } = useSession();
  const [name, setName] = useState(''),
    [tag, setTag] = useState(''),
    [query, setQuery] = useState(''),
    data = useData<Person[]>('/people?' + query);
  const classmates = data.data?.filter((person) => person.id !== user?.id);
  return (
    <>
      <Header title="找同学" sub="按昵称、技能或兴趣查找。仅展示允许被搜索的同学。" />
      <form
        className="panel people-search"
        role="search"
        aria-label="搜索同学"
        onSubmit={(e) => {
          e.preventDefault();
          const filters = new URLSearchParams();
          if (name.trim()) filters.set('q', name.trim());
          if (tag.trim()) filters.set('tag', tag.trim());
          setQuery(filters.toString());
        }}
      >
        <label>
          昵称
          <input value={name} onChange={(e) => setName(e.target.value)} aria-label="搜索同学昵称" placeholder="输入昵称" />
        </label>
        <label>
          技能或兴趣
          <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="例如 Python、摄影" />
        </label>
        <div className="people-search-actions">
          <button className="btn">搜索同学</button>
          <button className="btn ghost" type="button" onClick={() => {
            setName('');
            setTag('');
            setQuery('');
          }}>清空</button>
        </div>
      </form>
      <LoadState {...data} retry={data.refresh} />
      {!!classmates?.length && (
        <p className="people-result-count small muted" role="status">显示 {classmates.length} 位同学</p>
      )}
      {classmates?.length === 0 && <Empty title={query ? '没有符合条件的同学' : '暂无可搜索的同学'} />}
      <div className="people-grid">
        {classmates?.map((p) => (
          <article className="card person-card" key={p.id}>
            <div className="person-card-heading">
              <span aria-hidden="true"><Avatar name={p.name} url={p.avatar_url} /></span>
              <div className="person-card-name">
                <h3>{p.name}</h3>
                {(p.dept || p.year) && <p className="muted">{[p.dept, p.year].filter(Boolean).join(' · ')}</p>}
              </div>
            </div>
            {!!p.organizations?.length && (
              <div className="tags person-card-organizations">
                {p.organizations.map(({ organization }) => (
                  <span className="tag" key={organization}>组织者 · {organization}</span>
                ))}
              </div>
            )}
            {p.bio && <p className="person-card-bio">{p.bio}</p>}
            {!!p.tags?.length && <Tags values={p.tags} />}
            <div className="person-card-actions">
              <Link className="btn secondary" to={'/person/' + p.id}>
                查看主页
              </Link>
              <Link className="btn ghost" to={'/chats?peer=' + p.id}>
                发私信
              </Link>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
interface PublicProfile extends Person {
  resources: ResourceItem[];
  public_posts: boolean;
  public_teams: boolean;
  posts: Post[] | null;
  teams: { post_id: number; title: string; role_name: string }[] | null;
}
export function PersonPage() {
  const { id } = useParams(),
    data = useData<PublicProfile>('/people/' + id),
    { user } = useSession(),
    [section, setSection] = useState(''),
    p = data.data;
  if (!p) return <LoadState {...data} retry={data.refresh} />;
  return (
    <>
      <Header
        title={user?.id === p.id ? '我的对外主页' : '同学主页'}
        sub="公开资料不展示校园邮箱、审核结果或申请留言。"
      />
      <div className="panel">
        <div className="actions">
          <Avatar name={p.name} url={p.avatar_url} className="lg" />
          <div className="grow">
            <h1>{p.name}</h1>
            {p.organizations?.map(({ organization, title }) => <span className="tag" key={organization}>✓ 组织者 · {organization} · {title}</span>)}
            <p>
              {p.dept} · {p.year}
            </p>
          </div>
          {user?.id !== p.id && (
            <Link className="btn" to={'/chats?peer=' + p.id}>
              私信联系
            </Link>
          )}
        </div>
        <div className="actions">
          {user?.id !== p.id && (
            <>
              <ReportButton type="user" targetId={p.id} />
              <BlockButton personId={p.id} />
            </>
          )}
        </div>
        <p style={{ margin: '20px 0' }}>{p.bio}</p>
        <Tags values={p.tags} />
      </div>
      {!!p.resources?.length && (
        <div className="panel">
          <h2>网页与附件</h2>
          {p.resources.map((item, index) => (
            <div
              className="roleform"
              key={item.type === 'attachment' ? 'attachment-' + item.attachment_id : index}
            >
              <h3>{item.title}</h3>
              {item.type === 'link' ? (
                <SafeLink url={item.content}>{item.content}</SafeLink>
              ) : (
                <AttachmentFile
                  filename={item.filename || '附件'}
                  url={`/api/people/${p.id}/attachments/${item.attachment_id}`}
                />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="person-grid">
        {[
          ['posts', '发布的招募', p.public_posts],
          ['teams', '组队历史', p.public_teams],
        ].map(([key, title, visible]) => (
          <div className="panel" key={String(key)}>
            <div className="between">
              <h2>{title}</h2>
              <Badge color={visible ? 'green' : 'gray'}>{visible ? '已公开' : '未公开'}</Badge>
            </div>
            <p className="small muted" style={{ margin: '12px 0 16px' }}>
              {visible ? '查看公开的合作记录。' : '对方未公开此项'}
            </p>
            {visible && (
              <button className="link" onClick={() => setSection(String(key))}>
                查看详情
              </button>
            )}
          </div>
        ))}
      </div>
      {section === 'posts' && (
        <div className="grid" style={{ marginTop: 20 }}>
          {p.posts?.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
          {p.posts?.length === 0 && <Empty />}
        </div>
      )}
      {section === 'teams' && (
        <div className="panel" style={{ marginTop: 20 }}>
          {p.teams?.map((t) => (
            <div className="row" key={t.post_id}>
              <Link className="link" to={'/detail/' + t.post_id}>
                {t.title} · {t.role_name}
              </Link>
            </div>
          ))}
          {p.teams?.length === 0 && <Empty />}
        </div>
      )}
    </>
  );
}
