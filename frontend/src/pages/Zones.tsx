import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useData } from '../api';
import type { Post, TopicPageData, TopicSummary } from '../types';
import { PostCard } from '../components/PostCard';
import { SortControl } from '../components/SortControl';
import { Empty, Header, LoadState, LoadingGate } from '../components/ui';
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
    sub: '按赛事和届次浏览主题，也可以直接查看正在招募的队伍。',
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

type RecruitmentOrder = 'latest' | 'deadline';

function RecruitmentSort({ value, onChange }: {
  value: RecruitmentOrder;
  onChange: (value: RecruitmentOrder) => void;
}) {
  return (
    <SortControl label="招募排序" value={value} options={['latest', 'deadline']} onChange={onChange} />
  );
}

function visibleRecruitment(post: Post, category: string | undefined) {
  return post.category === category && post.status === 'open' && !post.taken_down
    && post.end_reason !== 'taken_down' && !post.unavailable;
}

const COMPETITION_PAGE_SIZE = 20;
const ZONE_PAGE_SIZE = 20;

function readPage(value: string | null) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 1000000 ? page : 0;
}

function RecruitmentPagination({ page, total, loading, onChange }: {
  page: number; total: number; loading: boolean; onChange: (page: number) => void;
}) {
  if (!page && total <= ZONE_PAGE_SIZE) return null;
  return (
    <div className="actions competition-pagination" role="group" aria-label="招募分页">
      <button type="button" className="btn secondary" disabled={page === 0 || loading}
        onClick={() => onChange(page - 1)}>上一页</button>
      <span className="small muted">第 {page + 1} 页</span>
      <button type="button" className="btn secondary" disabled={loading || (page + 1) * ZONE_PAGE_SIZE >= total}
        onClick={() => onChange(page + 1)}>下一页</button>
    </div>
  );
}

function CompetitionZone() {
  const zone = zones.competitions;
  const [topicSort, setTopicSort] = useState<'activity' | 'heat'>('activity');
  const [sort, setSort] = useState<RecruitmentOrder>('latest');
  const [page, setPage] = useState(0);
  const recruitmentHeading = useRef<HTMLHeadingElement>(null);
  const topics = useData<TopicSummary[]>('/topics?' + new URLSearchParams({
    category: zone.category, activity: 'true', public_only: 'true', include_archived: 'true',
  }));
  const heat = useData<TopicSummary[]>(topicSort === 'heat' ? '/topics?' + new URLSearchParams({
    category: zone.category, period: 'week', public_only: 'true',
  }) : null);
  const posts = useData<{ items: Post[]; total: number }>('/posts?' + new URLSearchParams({
    category: zone.category, sort, public_only: 'true', include_total: 'true',
    limit: String(COMPETITION_PAGE_SIZE), offset: String(page * COMPETITION_PAGE_SIZE),
  }), 0, false, true);
  const ready = (topics.data !== undefined || Boolean(topics.error))
    && (posts.data !== undefined || Boolean(posts.error));
  const ranks = new Map((heat.data ?? []).map((topic, index) => [topic.id, index]));
  const topicList = (topics.data ?? []).filter((topic) => topic.recruitment_count > 0 || topic.certification);
  topicList.sort((first, second) => {
    const activeFirst = Number(second.recruitment_count > 0) - Number(first.recruitment_count > 0);
    return activeFirst || (topicSort === 'heat'
      ? (ranks.get(first.id) ?? ranks.size) - (ranks.get(second.id) ?? ranks.size)
      : 0);
  });
  const recruitmentList = (posts.data?.items ?? []).filter((post) => visibleRecruitment(post, zone.category));
  const total = posts.data?.total;
  const publishLink = '/publish?category=' + encodeURIComponent(zone.category);

  function showRecruitments() {
    recruitmentHeading.current?.focus({ preventScroll: true });
    recruitmentHeading.current?.scrollIntoView({ block: 'start' });
  }

  function goToPage(next: number) {
    setPage(next);
    showRecruitments();
  }

  return (
    <LoadingGate ready={ready}>
      <Header title={zone.title} sub={zone.sub}>
        <button className="btn secondary" type="button" onClick={showRecruitments}>查看在招帖子</button>
        <Link className="btn" to={publishLink}>＋ 发布招募</Link>
      </Header>
      <ZoneNavigation activeKind="competitions" />
      <section className="competition-section" aria-labelledby="competition-topics">
        <div className="sectionline zone-list-heading">
          <h2 id="competition-topics">赛事主题</h2>
          <SortControl label="主题排序" value={topicSort} options={['activity', 'heat']} onChange={setTopicSort} />
        </div>
        <LoadState {...topics} retry={topics.refresh} />
        {topicSort === 'heat' && (
          <>
            <p className="small muted competition-sort-note">热度综合近 7 天发布的招募及其剩余名额，以及主题在招帖的收藏人数。卡片显示当前在招总数。</p>
            <LoadState {...heat} retry={heat.refresh} />
          </>
        )}
        {!!topicList.length && (
          <div className="topic-grid">
            {topicList.map((topic) => (
              <Link to={'/topic/' + topic.id} className="topic-card panel" key={topic.id}>
                {topic.period && <span className="eyebrow">{topic.period}</span>}
                <h3>{topic.name}</h3>
                <TopicBadge topic={topic} />
              {topic.status === 'archived' && <span className="small muted">已归档</span>}
                <div className="topic-stats">
                  {topic.recruitment_count > 0 ? (
                    <>
                      <span>{topic.recruitment_count} 条正在招募</span>
                      <span>剩余 {topic.open_positions} 个名额</span>
                    </>
                  ) : <span>暂无招募</span>}
                </div>
                <b>查看赛事主题 <span aria-hidden="true">→</span></b>
              </Link>
            ))}
          </div>
        )}
        {topics.data && !topicList.length && <p className="notice">暂无赛事主题。</p>}
      </section>
      <section className="competition-section" aria-labelledby="competition-recruitment">
        <div className="sectionline zone-list-heading">
          <h2 id="competition-recruitment" ref={recruitmentHeading} tabIndex={-1}>
            正在招募 {total !== undefined && <small className="muted">/ {total} 条</small>}
          </h2>
          <RecruitmentSort value={sort} onChange={(value) => {
            setSort(value);
            setPage(0);
          }} />
        </div>
        <LoadState {...posts} retry={posts.refresh} />
        {!!recruitmentList.length && (
          <div className="grid">
            {recruitmentList.map((post) => <PostCard key={post.id} post={post} />)}
          </div>
        )}
        {posts.data && !recruitmentList.length && (
          <Empty title={page ? '本页暂无招募' : '暂无正在招募的队伍'}>
            {!page && <Link className="btn" to={publishLink}>发布招募</Link>}
          </Empty>
        )}
        {(page > 0 || (total ?? 0) > COMPETITION_PAGE_SIZE) && (
          <div className="actions competition-pagination" role="group" aria-label="招募分页">
            <button type="button" className="btn secondary" disabled={page === 0 || posts.loading}
              onClick={() => goToPage(page - 1)}>上一页</button>
            <span className="small muted">第 {page + 1} 页</span>
            <button type="button" className="btn secondary" disabled={total === undefined || (page + 1) * COMPETITION_PAGE_SIZE >= total}
              onClick={() => goToPage(page + 1)}>下一页</button>
          </div>
        )}
      </section>
    </LoadingGate>
  );
}

export function Zone() {
  const { kind = '' } = useParams();
  return kind === 'competitions' ? <CompetitionZone /> : <CategoryZone kind={kind} />;
}

function CategoryZone({ kind }: { kind: string }) {
  const zone = zones[kind as keyof typeof zones];
  const [sort, setSort] = useState<RecruitmentOrder>('latest');
  const [params, setParams] = useSearchParams();
  const page = readPage(params.get('page'));
  const setPage = (next: number) => setParams(next ? { page: String(next) } : {});
  const topicsPath = zone ? '/topics?' + new URLSearchParams({
    category: zone.category, public_only: 'true', include_archived: 'true',
  }) : null;
  const topics = useData<TopicSummary[]>(topicsPath, 0, true, true);
  const postsPath = zone
    ? '/posts?' + new URLSearchParams({
      category: zone.category,
      sort: zone.mode === 'posts' ? sort : 'latest',
      limit: String(ZONE_PAGE_SIZE),
      offset: String(page * ZONE_PAGE_SIZE),
      include_total: 'true',
      include_open_positions: 'true',
      public_only: 'true',
      unthemed_only: 'true',
    })
    : null;
  const postData = useData<{ items: Post[]; total: number; open_positions: number }>(postsPath, 0, true, true);
  const ready = (topics.data !== undefined || Boolean(topics.error))
    && (postData.data !== undefined || Boolean(postData.error));
  const visiblePosts = (postData.data?.items ?? []).filter((post) => visibleRecruitment(post, zone?.category));
  const unthemedCount = postData.data?.total ?? 0;
  const demandReady = !postData.loading && !postData.error;
  const topicRecruitmentCount = (topics.data ?? []).reduce((total, topic) => total + topic.recruitment_count, 0);
  const topicOpenPositions = (topics.data ?? []).reduce((total, topic) => total + topic.open_positions, 0);
  const totalRecruitmentCount = unthemedCount + topicRecruitmentCount;
  const totalOpenPositions = (postData.data?.open_positions ?? 0) + topicOpenPositions;
  const allDemandReady = demandReady && !topics.loading && !topics.error;
  const zoneIsEmpty = allDemandReady && !unthemedCount && !topics.data?.length;
  const pagination = <RecruitmentPagination page={page} total={unthemedCount} loading={postData.pending} onChange={setPage} />;

  if (!zone) return <Empty title="专区不存在"><Link className="btn secondary" to="/discover">返回全部招募</Link></Empty>;

  if (zone.mode === 'posts') {
    return (
      <LoadingGate ready={ready}>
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
                  {topic.status === 'archived' && <span className="small muted">已归档</span>}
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
            <h2>未关联主题的招募 <small className="muted">/ {demandReady ? unthemedCount : '—'} 条</small></h2>
            <RecruitmentSort value={sort} onChange={(value) => { setSort(value); setPage(0); }} />
          </div>
          <LoadState {...postData} retry={postData.refresh} />
          {zoneIsEmpty && (
            <Empty title={`暂时没有${zone.category}招募`}>
              <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>发布第一个招募</Link>
            </Empty>
          )}
          {!!visiblePosts.length && (
            <div className="grid">
              {visiblePosts.map((post) => <PostCard key={post.id} post={post} />)}
            </div>
          )}
          {pagination}
        </section>
      </LoadingGate>
    );
  }

  return (
    <LoadingGate ready={ready}>
      <Header title={zone.title} sub={zone.sub}>
        <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>＋ 发布招募</Link>
      </Header>
      <ZoneNavigation activeKind={kind} />
      <LoadState {...topics} retry={topics.refresh} />
      {!!topics.data?.length ? (
        <section className="topic-grid" aria-label="主题列表">
          {topics.data.map((topic) => (
            <Link to={'/topic/' + topic.id} className="topic-card panel" key={topic.id}>
              <span className="eyebrow">{topic.period || `${zone.category}主题`}</span>
              <h2>{topic.name}</h2>
              <TopicBadge topic={topic} />
              {topic.status === 'archived' && <span className="small muted">已归档</span>}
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
      {(!!visiblePosts.length || page > 0) && (
        <section aria-label="未关联主题的招募">
          <div className="sectionline"><h2>未关联主题的招募</h2></div>
          <div className="grid">
            {visiblePosts.map((post) => <PostCard key={post.id} post={post} />)}
          </div>
          {pagination}
        </section>
      )}
      {zoneIsEmpty && (
        <Empty title="这个专区还没有正在招募的帖子">
          <Link className="btn" to={'/publish?category=' + encodeURIComponent(zone.category)}>发布第一个招募</Link>
        </Empty>
      )}
    </LoadingGate>
  );
}

export function TopicPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const page = readPage(params.get('page'));
  const topic = useData<TopicPageData>(id ? '/topics/' + id + '?' + new URLSearchParams({
    limit: String(ZONE_PAGE_SIZE), offset: String(page * ZONE_PAGE_SIZE),
  }) : null, 0, true);
  const detail = topic.data;
  useEffect(() => {
    if (detail?.merged_into_id) navigate('/topic/' + detail.merged_into_id, { replace: true });
  }, [detail?.merged_into_id, navigate]);
  const back = useMemo(() => {
    if (!detail) return '/discover';
    const kind = zoneKindByCategory[detail.topic.category as keyof typeof zoneKindByCategory];
    return kind ? '/zone/' + kind : '/discover';
  }, [detail?.topic.category]);

  if (!detail)
    return (
      <LoadingGate ready={Boolean(topic.error)}>
        <LoadState {...topic} retry={topic.refresh} />
      </LoadingGate>
    );
  if (detail.merged_into_id) return <LoadState loading />;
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
          {detail.topic.status === 'archived' && <div className="notice">该主题已归档。仍在招募的帖子可继续查看和申请。</div>}
          <TopicInfo key={detail.topic.id} detail={detail} refresh={topic.refresh} />
          <div className="sectionline">
            <h2>正在招募 <small className="muted">/ {detail.recruitment_count} 条</small></h2>
            <Link className="btn secondary" to={back}>返回{detail.topic.category}专区</Link>
          </div>
          {!detail.posts.length ? (
            <Empty title="这个主题暂时没有正在招募的队伍" />
          ) : (
            <div className="grid">{detail.posts.map((post) => <PostCard key={post.id} post={post} />)}</div>
          )}
          <RecruitmentPagination page={page} total={detail.recruitment_count} loading={topic.pending}
            onChange={(next) => setParams(next ? { page: String(next) } : {})} />
        </>
      )}
    </>
  );
}
