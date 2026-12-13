import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useData } from '../api';
import type { Post, TopicPageData, TopicSummary } from '../types';
import { PostCard } from '../components/PostCard';
import { Empty, Header, LoadState } from '../components/ui';
import { TopicBadge, TopicInfo } from './Organizers';
import { CATEGORY_ORDER } from '../categoryOrder';

const zones = {
  'course-projects': {
    mode: 'topics',
    category: '课程项目',
    title: '课程项目专区',
    sub: '围绕课程与学期聚合招募，一起完成课程项目和课堂展示。',
  },
  competitions: {
    mode: 'topics',
    category: '学科竞赛',
    title: '学科竞赛专区',
    sub: '按赛事与届次查看组队需求，关注近期正在集中的招募。',
  },
  'academic-research': {
    mode: 'posts',
    category: '学术科研',
    title: '学术科研专区',
    sub: '寻找研究兴趣相近、愿意共同探索的伙伴。',
  },
  'interest-activities': {
    mode: 'posts',
    category: '兴趣活动',
    title: '兴趣活动专区',
    sub: '从共同兴趣出发，约上伙伴一起行动。',
  },
  'public-service': {
    mode: 'posts',
    category: '公益实践',
    title: '公益实践专区',
    sub: '发现公益项目与志愿实践，让善意落到行动。',
  },
} as const;

const zoneKindByCategory: Record<(typeof CATEGORY_ORDER)[number], string> = {
  课程项目: 'course-projects',
  学科竞赛: 'competitions',
  学术科研: 'academic-research',
  兴趣活动: 'interest-activities',
  公益实践: 'public-service',
};

const zoneNavigation = CATEGORY_ORDER.map((category) => ({
  kind: zoneKindByCategory[category],
  label: category,
  to: '/zone/' + zoneKindByCategory[category],
}));

function ZoneNavigation({ activeKind }: { activeKind: string }) {
  const activeZone = zones[activeKind as keyof typeof zones];
  const allRecruitmentsPath = activeZone
    ? '/discover?category=' + encodeURIComponent(activeZone.category)
    : '/discover';
  return (
    <nav className="zone-tabs" aria-label="五大分区导航">
      {zoneNavigation.map((item) => (
        <Link
          key={item.kind}
          className={activeKind === item.kind ? 'active' : ''}
          aria-current={activeKind === item.kind ? 'page' : undefined}
          to={item.to}
        >
          {item.label}
        </Link>
      ))}
      <Link to={allRecruitmentsPath}>全部招募</Link>
    </nav>
  );
}

export function ZoneEntrances() {
  const entries = [
    {
      category: '课程项目',
      description: '按课程与学期聚合招募，一起完成课程项目和课堂展示。',
      to: '/zone/course-projects',
      action: '浏览课程主题',
      className: 'course-zone zone-entry-featured',
      icon: 'book',
    },
    {
      category: '学科竞赛',
      description: '关注赛事节点，发现近期组队需求和主题热度。',
      to: '/zone/competitions',
      action: '浏览竞赛主题',
      className: 'contest-zone zone-entry-featured',
      icon: 'medal',
    },
    {
      category: '学术科研',
      description: '寻找研究兴趣相近、愿意共同探索的伙伴。',
      to: '/zone/academic-research',
      action: '浏览相关招募',
      className: 'research-zone',
      icon: 'research',
    },
    {
      category: '兴趣活动',
      description: '从共同兴趣出发，约上伙伴一起行动。',
      to: '/zone/interest-activities',
      action: '浏览相关招募',
      className: 'interest-zone',
      icon: 'plane',
    },
    {
      category: '公益实践',
      description: '发现公益项目与志愿实践，让善意落到行动。',
      to: '/zone/public-service',
      action: '浏览相关招募',
      className: 'service-zone',
      icon: 'charity',
    },
  ] as const;

  return (
    <div className="zone-entry-grid zone-art-illustrated" aria-label="五大主题分区">
      {entries.map((entry) => (
        <Link key={entry.category} to={entry.to} className={'zone-entry ' + entry.className}>
          <span className={'zone-entry-art zone-art-' + entry.icon} aria-hidden="true" />
          <strong>{entry.category}</strong>
          <span className="zone-entry-description">{entry.description}</span>
          <b>{entry.action}<span className="zone-entry-arrow" aria-hidden="true">↗</span></b>
        </Link>
      ))}
    </div>
  );
}

export function Zone() {
  const { kind = '' } = useParams();
  const zone = zones[kind as keyof typeof zones];
  const [period, setPeriod] = useState<'day' | 'week'>('week');
  const [sort, setSort] = useState<'latest' | 'deadline'>('latest');
  const isCompetition = kind === 'competitions';
  const topicsPath = zone?.mode === 'topics'
    ? '/topics?' + new URLSearchParams({ category: zone.category, period })
    : zone
      ? '/topics?' + new URLSearchParams({ category: zone.category })
      : null;
  const topics = useData<TopicSummary[]>(topicsPath);
  const allTopicsPath = zone?.mode === 'topics' && isCompetition
    ? '/topics?' + new URLSearchParams({ category: zone.category, for_posting: 'true' })
    : null;
  const allTopics = useData<TopicSummary[]>(allTopicsPath);
  const postsPath = zone
    ? '/posts?' + new URLSearchParams({
      category: zone.category,
      sort: zone.mode === 'posts' ? sort : 'latest',
      limit: '100',
      public_only: 'true',
      unthemed_only: 'true',
    })
    : null;
  const postData = useData<Post[]>(postsPath);
  const visiblePosts = (postData.data ?? []).filter((post) =>
    post.category === zone?.category && post.status === 'open' && !post.taken_down
    && post.end_reason !== 'taken_down' && !post.unavailable,
  );
  const remainingPositions = visiblePosts.reduce(
    (total, post) => total + post.roles.reduce(
      (roleTotal, role) => roleTotal + Math.max(role.capacity - role.accepted, 0),
      0,
    ),
    0,
  );
  const demandReady = !postData.loading && !postData.error;
  const topicRecruitmentCount = (topics.data ?? []).reduce((total, topic) => total + topic.recruitment_count, 0);
  const topicOpenPositions = (topics.data ?? []).reduce((total, topic) => total + topic.open_positions, 0);
  const totalRecruitmentCount = visiblePosts.length + topicRecruitmentCount;
  const totalOpenPositions = remainingPositions + topicOpenPositions;
  const allDemandReady = demandReady && !topics.loading && !topics.error;
  const rankedIds = new Set((topics.data ?? []).map((topic) => topic.id));
  const otherTopics = (allTopics.data ?? []).filter((topic) => (topic.recruitment_count > 0 || topic.certification) && !rankedIds.has(topic.id));
  const zoneIsEmpty = demandReady && !visiblePosts.length && !topics.loading && !topics.error && !topics.data?.length
    && (!isCompetition || (!allTopics.loading && !allTopics.error && !otherTopics.length));

  if (!zone) return <Empty title="专区不存在"><Link className="btn secondary" to="/discover">返回全部招募</Link></Empty>;

  if (zone.mode === 'posts') {
    return (
      <>
        <Header title={zone.title} sub={zone.sub}>
          <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>＋ 发布招募</Link>
        </Header>
        <ZoneNavigation activeKind={kind} />
        <LoadState {...topics} retry={topics.refresh} />
        <section className="zone-demand-summary panel" aria-label="当前招募需求概览">
          <div className="zone-demand-item">
            <strong>{allDemandReady ? totalRecruitmentCount : '—'}</strong>
            <span>正在招募</span>
          </div>
          <div className="zone-demand-item">
            <strong>{allDemandReady ? totalOpenPositions : '—'}</strong>
            <span>剩余岗位</span>
          </div>
        </section>
        {!!topics.data?.length && (
          <section aria-label={`${zone.category}主题`}>
            <div className="sectionline">
              <h2>相关主题 <small className="muted">/ {topics.data.length} 个</small></h2>
            </div>
            <div className="topic-grid">
              {topics.data.map((topic) => (
                <Link to={'/topic/' + topic.id} className="topic-card panel" data-category={zone.category} key={topic.id}>
                  <span className="eyebrow">{topic.period || `${zone.category}主题`}</span>
                  <h2>{topic.name}</h2>
                  <TopicBadge topic={topic} />
                  <div className="topic-stats">
                    <span>{topic.recruitment_count} 条正在招募</span>
                    <span>{topic.open_positions} 个可招岗位</span>
                  </div>
                  <b>查看主题招募 <span aria-hidden="true">→</span></b>
                </Link>
              ))}
            </div>
          </section>
        )}
        <section aria-label="未关联主题的招募">
          <div className="sectionline zone-list-heading">
            <h2>未关联主题的招募 <small className="muted">/ {demandReady ? visiblePosts.length : '—'} 条</small></h2>
            <label className="zone-sort-control">
              <span className="small muted">排序</span>
              <select
                aria-label="招募排序"
                value={sort}
                onChange={(event) => setSort(event.target.value as 'latest' | 'deadline')}
              >
                <option value="latest">最新发布</option>
                <option value="deadline">即将截止</option>
              </select>
            </label>
          </div>
          <LoadState {...postData} retry={postData.refresh} />
          {!postData.loading && !postData.error && !topics.loading && !topics.error && visiblePosts.length === 0 && !topics.data?.length && (
            <Empty title={`暂时没有${zone.category}招募`}>
              <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>发布第一个招募</Link>
            </Empty>
          )}
          {!!visiblePosts.length && (
            <div className="grid">
              {visiblePosts.map((post) => <PostCard key={post.id} post={post} />)}
            </div>
          )}
        </section>
      </>
    );
  }

  return (
    <>
      <Header title={zone.title} sub={zone.sub}>
        <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>＋ 发布招募</Link>
      </Header>
      <ZoneNavigation activeKind={kind} />
      {isCompetition && (
        <section className="zone-board panel">
          <div>
            <h2>近期组队需求榜</h2>
            <p className="small muted">近 24 小时 / 7 天发布的招募和岗位按发布时间衰减，达到本榜周期时贡献减半；收藏统计主题下仍在招募帖的去重收藏用户，不做时间衰减。三项权重为 50% / 30% / 20%，不统计浏览量。</p>
          </div>
          <div className="filters" role="group" aria-label="热榜时间范围">
            <button className={'chip' + (period === 'day' ? ' active' : '')} aria-pressed={period === 'day'} onClick={() => setPeriod('day')}>日榜 · 24 小时</button>
            <button className={'chip' + (period === 'week' ? ' active' : '')} aria-pressed={period === 'week'} onClick={() => setPeriod('week')}>周榜 · 7 天</button>
          </div>
        </section>
      )}
      <LoadState {...topics} retry={topics.refresh} />
      {isCompetition && <LoadState {...allTopics} retry={allTopics.refresh} />}
      {isCompetition ? (
        <>
          <section>
            <div className="sectionline"><h2>{period === 'day' ? '日榜' : '周榜'} <small className="muted">/ 近期新招募主题</small></h2></div>
            {!!topics.data?.length ? (
              <div className="topic-grid" aria-label="近期需求榜">
                {topics.data.map((topic, index) => (
                  <Link to={'/topic/' + topic.id} className="topic-card panel" key={topic.id}>
                    <span className="topic-rank">{String(index + 1).padStart(2, '0')}</span>
                    <span className="eyebrow">{topic.period || `${zone.category}主题`}</span>
                    <h2>{topic.name}</h2>
                    <TopicBadge topic={topic} />
                    <div className="topic-stats">
                      <span>{topic.recruitment_count} 条近期招募</span>
                      <span>{topic.open_positions} 个可招岗位</span>
                      <span>{topic.favorite_count} 位收藏者</span>
                    </div>
                    <b>查看主题招募 <span aria-hidden="true">→</span></b>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="notice">本周期没有新发布的竞赛招募主题。</div>
            )}
          </section>
          {!!otherTopics.length && (
            <section>
              <div className="sectionline"><h2>其他招募与认证主题 <small className="muted">/ {otherTopics.length} 个</small></h2></div>
              <div className="topic-grid" aria-label="其他进行中的竞赛主题">
                {otherTopics.map((topic) => (
                  <Link to={'/topic/' + topic.id} className="topic-card panel" key={topic.id}>
                    <span className="eyebrow">{topic.period || `${zone.category}主题`}</span>
                    <h2>{topic.name}</h2>
                    <TopicBadge topic={topic} />
                    <div className="topic-stats">
                      <span>{topic.recruitment_count} 条正在招募</span>
                      <span>{topic.open_positions} 个可招岗位</span>
                    </div>
                    <b>查看主题招募 <span aria-hidden="true">→</span></b>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      ) : !!topics.data?.length ? (
        <section className="topic-grid" aria-label="主题列表">
          {topics.data.map((topic) => (
            <Link to={'/topic/' + topic.id} className="topic-card panel" key={topic.id}>
              <span className="eyebrow">{topic.period || `${zone.category}主题`}</span>
              <h2>{topic.name}</h2>
              <TopicBadge topic={topic} />
              <div className="topic-stats">
                <span>{topic.recruitment_count} 条正在招募</span>
                <span>{topic.open_positions} 个可招岗位</span>
              </div>
              <b>查看主题招募 <span aria-hidden="true">→</span></b>
            </Link>
          ))}
        </section>
      ) : null}
      <LoadState {...postData} retry={postData.refresh} />
      {!!visiblePosts.length && (
        <section aria-label="未关联主题的招募">
          <div className="sectionline"><h2>未关联主题的招募</h2></div>
          <div className="grid">
            {visiblePosts.map((post) => <PostCard key={post.id} post={post} />)}
          </div>
        </section>
      )}
      {zoneIsEmpty && (
        <Empty title="这个专区还没有正在招募的帖子">
          <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>发布第一个招募</Link>
        </Empty>
      )}
    </>
  );
}

export function TopicPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const topic = useData<TopicPageData>(id ? '/topics/' + id : null);
  const detail = topic.data;
  useEffect(() => {
    if (detail?.merged_into_id) navigate('/topic/' + detail.merged_into_id, { replace: true });
  }, [detail?.merged_into_id, navigate]);
  const back = useMemo(() => {
    if (!detail) return '/discover';
    const kind = zoneKindByCategory[detail.topic.category as keyof typeof zoneKindByCategory];
    return kind ? '/zone/' + kind : '/discover';
  }, [detail?.topic.category]);

  if (detail?.merged_into_id) return <LoadState loading />;
  return (
    <>
      <LoadState {...topic} retry={topic.refresh} />
      {detail && (
        <>
          <nav className="breadcrumb" aria-label="当前位置">
            <Link to={back}>{detail.topic.category}专区</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{detail.topic.name}</span>
          </nav>
          <Header title={detail.topic.name} sub={`${detail.topic.category}${detail.topic.period ? ` · ${detail.topic.period}` : ''}`}>
            {detail.topic.status === 'active' && (
              <Link className="btn secondary" to={'/publish?category=' + encodeURIComponent(detail.topic.category) + '&topic_id=' + detail.topic.id}>＋ 发布相关招募</Link>
            )}
          </Header>
          {detail.topic.status === 'archived' && <div className="notice">该主题已归档，原有招募记录仍保留。</div>}
          <TopicInfo key={detail.topic.id} detail={detail} refresh={topic.refresh} />
          <div className="sectionline">
            <h2>正在招募 <small className="muted">/ {detail.posts.length} 条</small></h2>
            <Link className="btn secondary" to={back}>返回{detail.topic.category}专区</Link>
          </div>
          {!detail.posts.length ? (
            <Empty title="这个主题暂时没有正在招募的队伍" />
          ) : (
            <div className="grid">{detail.posts.map((post) => <PostCard key={post.id} post={post} />)}</div>
          )}
        </>
      )}
    </>
  );
}
