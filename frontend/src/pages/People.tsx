import { PersonReportButton, BlockButton } from '../components/SafetyActions';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useData } from '../api';
import type { CommonChat, Person, Post, ResourceItem } from '../types';
import { useSession } from '../context';
import { Header, Tags, LoadState, LoadingGate, Empty, Avatar, SafeLink } from '../components/ui';
import { PostCard } from '../components/PostCard';
import { AttachmentFile } from '../components/AttachmentFile';
export function People() {
  const { user } = useSession();
  const [name, setName] = useState(''),
    [tag, setTag] = useState(''),
    [query, setQuery] = useState(''),
    data = useData<Person[]>('/people?' + query, 0, true, true);
  const classmates = data.data?.filter((person) => person.id !== user?.id);
  const ready = data.data !== undefined || Boolean(data.error);
  return (
    <LoadingGate ready={ready}>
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
    </LoadingGate>
  );
}
interface PublicProfile extends Person {
  resources: ResourceItem[];
  public_posts: boolean;
  public_teams: boolean;
  posts: Post[] | null;
  teams: { post_id: number; title: string; role_name: string }[] | null;
  common_chats: CommonChat[] | null;
}
export function PersonPage() {
  const { id } = useParams(),
    data = useData<PublicProfile>('/people/' + id),
    { user } = useSession(),
    [section, setSection] = useState<'posts' | 'teams'>('posts'),
    p = data.data;
  if (!p)
    return (
      <LoadingGate ready={Boolean(data.error)}>
        <Header title={user?.id && user.id === Number(id) ? '我的对外主页' : '同学主页'} sub="公开资料不展示校园邮箱、审核结果或申请留言。" />
        <LoadState {...data} retry={data.refresh} minHeight={320} label="正在加载主页…" />
      </LoadingGate>
    );
  const isSelf = user?.id === p.id;
  const visiblePosts = p.public_posts;
  const visibleTeams = p.public_teams;
  const activeSection =
    section === 'posts' && visiblePosts
      ? 'posts'
      : section === 'teams' && visibleTeams
        ? 'teams'
        : visiblePosts
          ? 'posts'
          : visibleTeams
            ? 'teams'
            : null;
  const details = [p.dept, p.year].filter(Boolean).join(' · ');
  const resources = p.resources ?? [];
  const linkResources = resources.filter((item) => item.type === 'link');
  const imageResources = resources.filter(
    (item) => item.type === 'attachment' && /\.(png|jpe?g)$/i.test(item.filename ?? ''),
  );
  const documentResources = resources.filter(
    (item) => item.type === 'attachment' && !/\.(png|jpe?g)$/i.test(item.filename ?? ''),
  );
  return (
    <>
      <Header
        title={isSelf ? '我的对外主页' : '同学主页'}
        sub="公开资料不展示校园邮箱、审核结果或申请留言。"
      >
        {isSelf && (
          <Link className="btn secondary" to="/profile">
            编辑个人资料
          </Link>
        )}
      </Header>
      <div className="person-page">
        <section className="panel person-hero">
          <div className="person-hero-head">
            <Avatar name={p.name} url={p.avatar_url} className="lg" />
            <div className="person-identity">
              <h2>{p.name}</h2>
              {details && <p className="person-meta">{details}</p>}
              {!!p.organizations?.length && (
                <div className="person-organizations">
                  {p.organizations.map(({ organization, title }) => (
                    <span className="tag" key={organization}>
                      认证组织者 · {organization}{title ? ` · ${title}` : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="person-primary-actions">
              {!isSelf ? (
                <>
                  <Link className="btn" to={'/chats?peer=' + p.id}>
                    私信联系
                  </Link>
                  {user?.verified && !user.banned && (
                    <details className="person-more-actions">
                      <summary aria-label="更多主页操作">更多</summary>
                      <div className="person-more-menu">
                        <PersonReportButton person={p} posts={p.posts ?? []} commonChats={p.common_chats ?? []} />
                        {!user.is_admin && <BlockButton personId={p.id} />}
                      </div>
                    </details>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </section>

        <section className="panel person-info-panel">
          <div className="person-section-heading">
            <h2>个人介绍</h2>
            <span className="small muted">关于我</span>
          </div>
          <p className="person-bio">{p.bio || '暂未填写个人介绍。'}</p>
          <div className="person-tags-block">
            <h3>技能与兴趣</h3>
            {p.tags?.length ? <Tags values={p.tags} /> : <p className="small muted">暂未添加标签</p>}
          </div>
        </section>

        <section className="panel person-resources-panel">
          <div className="person-section-heading">
            <div>
              <h2>资料与链接</h2>
            </div>
          </div>
          <section className="person-resource-section">
            <div className="person-image-heading">
              <h3>网页链接</h3>
            </div>
            {linkResources.length ? (
              <div className="person-link-grid">
                {linkResources.map((item, index) => (
                  <div className="person-link-card" key={`link-${index}`}>
                    <span className="person-resource-mark" aria-hidden="true">↗</span>
                    <div className="person-resource-content">
                      <strong>{item.title}</strong>
                      <SafeLink url={item.content}>打开网页</SafeLink>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="person-resource-empty">
                <span>暂无公开的网页链接。</span>
                {isSelf && <Link className="link" to="/profile">添加网页链接</Link>}
              </div>
            )}
          </section>

          <section className="person-resource-section">
            <div className="person-image-heading">
              <h3>图片作品</h3>
            </div>
            {imageResources.length ? (
              <div className="person-image-grid">
                {imageResources.map((item) => (
                  <figure className="person-image-card" key={`image-${item.attachment_id}`}>
                    <figcaption>{item.title}</figcaption>
                    <AttachmentFile filename={item.filename || '图片'}
                      url={`/api/people/${p.id}/attachments/${item.attachment_id}`} />
                  </figure>
                ))}
              </div>
            ) : (
              <div className="person-resource-empty">
                <span>暂无公开的图片作品。</span>
                {isSelf && <Link className="link" to="/profile">添加图片作品</Link>}
              </div>
            )}
          </section>

          <section className="person-resource-section">
            <div className="person-image-heading">
              <h3>文档资料</h3>
            </div>
            {documentResources.length ? (
              <div className="person-document-grid">
                {documentResources.map((item) => {
                  const extension = item.filename?.split('.').pop()?.toUpperCase() || '文件';
                  return (
                    <div className="person-resource person-document-card" key={`document-${item.attachment_id}`}>
                      <span className="person-resource-mark file">{extension}</span>
                      <div className="person-resource-content">
                        <strong>{item.title}</strong>
                        <AttachmentFile filename={item.filename || '附件'}
                          url={`/api/people/${p.id}/attachments/${item.attachment_id}`} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="person-resource-empty">
                <span>暂无公开的文档资料。</span>
                {isSelf && <Link className="link" to="/profile">添加文档资料</Link>}
              </div>
            )}
          </section>
        </section>

        <section className="person-collaboration">
          <div className="person-section-heading">
            <div>
              <h2>合作记录</h2>
            </div>
          </div>
          <div className="person-record-tabs" role="group" aria-label="合作记录类型">
            <button
              type="button"
              className={activeSection === 'posts' ? 'active' : ''}
              aria-pressed={activeSection === 'posts'}
              disabled={!visiblePosts}
              onClick={() => setSection('posts')}
            >
              发布的招募 <span>{visiblePosts ? p.posts?.length ?? 0 : '未公开'}</span>
            </button>
            <button
              type="button"
              className={activeSection === 'teams' ? 'active' : ''}
              aria-pressed={activeSection === 'teams'}
              disabled={!visibleTeams}
              onClick={() => setSection('teams')}
            >
              组队历史 <span>{visibleTeams ? p.teams?.length ?? 0 : '未公开'}</span>
            </button>
          </div>
          {activeSection === 'posts' && (
            <div className="grid person-post-list">
              {p.posts?.map((post) => <PostCard key={post.id} post={post} />)}
              {p.posts?.length === 0 && <p className="person-posts-empty">暂时没有公开招募</p>}
            </div>
          )}
          {activeSection === 'teams' && (
            <div className="person-team-list">
              {p.teams?.map((team) => (
                <div className="person-team-row" key={team.post_id}>
                  <div>
                    <Link className="link" to={'/detail/' + team.post_id}>{team.title}</Link>
                    <span className="person-team-role">{team.role_name}</span>
                  </div>
                  <span aria-hidden="true">↗</span>
                </div>
              ))}
              {p.teams?.length === 0 && <p className="person-posts-empty">暂时没有公开组队历史</p>}
            </div>
          )}
          {!activeSection && <Empty title="对方暂未公开合作记录" />}
        </section>
      </div>
    </>
  );
}
