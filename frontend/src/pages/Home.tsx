import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useData } from '../api';
import { RecruitmentSearch } from '../components/RecruitmentSearch';
import { PostCard } from '../components/PostCard';
import { Empty, LoadState, LoadingGate } from '../components/ui';
import type { Post, SearchSuggestion } from '../types';
import { ZoneEntrances } from './Zones';

const searchZoneByCategory: Record<string, string> = {
  课程项目: 'course-projects',
  学科竞赛: 'competitions',
  学术科研: 'academic-research',
  兴趣活动: 'interest-activities',
  公益实践: 'public-service',
};

function PublishTeamScene() {
  return (
    <svg className="home-publish-scene" viewBox="0 0 540 330" aria-hidden="true">
      <defs>
        <linearGradient id="home-publish-left" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#8732d6" />
          <stop offset="1" stopColor="#7227c4" />
        </linearGradient>
        <linearGradient id="home-publish-right" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ad65ee" />
          <stop offset="1" stopColor="#9950e2" />
        </linearGradient>
      </defs>
      <g className="home-scene-person home-scene-person-left">
        <circle className="home-scene-head" cx="130" cy="42" r="42" fill="url(#home-publish-left)" />
        <path className="home-scene-body" d="M48 278 128 148" stroke="url(#home-publish-left)" />
        <g transform="translate(128 148)">
          <path className="home-scene-inner-arm" d="M0 0 C30 34 68 69 102 92" stroke="url(#home-publish-left)" />
        </g>
      </g>
      <g className="home-scene-person home-scene-person-right">
        <circle className="home-scene-head" cx="410" cy="42" r="42" fill="url(#home-publish-right)" />
        <path className="home-scene-body" d="M492 278 412 148" stroke="url(#home-publish-right)" />
        <g transform="translate(412 148) scale(-1 1)">
          <path className="home-scene-inner-arm" d="M0 0 C30 34 68 69 102 92" stroke="url(#home-publish-right)" />
        </g>
      </g>
      <g transform="translate(270 53)">
        <g className="home-scene-highfive-impact">
          <path
            d="M0 -18v-31 M-19 -14l-20 -21 M19 -14l20 -21"
            fill="none"
            stroke="#963fd0"
            strokeWidth="15"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}

export function Home() {
  const navigate = useNavigate();
  const [searchText, setSearchText] = useState('');
  const [highFiving, setHighFiving] = useState(false);
  const publishNavigationTimer = useRef<number | null>(null);
  const listings = useData<Post[]>('/posts?sort=latest&limit=9');
  const posts = listings.data ?? [];
  const newPosts = posts.slice(0, 6);
  const hotPreviewPosts = posts.length > 6 ? posts.slice(6, 9) : posts.slice(0, 3);

  useEffect(() => () => {
    if (publishNavigationTimer.current !== null) {
      window.clearTimeout(publishNavigationTimer.current);
    }
  }, []);

  function handlePublishClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    event.preventDefault();
    if (highFiving) return;
    setHighFiving(true);
    publishNavigationTimer.current = window.setTimeout(() => navigate('/publish'), 920);
  }

  function chooseSuggestion(suggestion: SearchSuggestion) {
    if (suggestion.type === 'post' && suggestion.id) {
      navigate(`/detail/${suggestion.id}`);
    } else if (suggestion.type === 'topic' && suggestion.id) {
      navigate(`/topic/${suggestion.id}`);
    } else if (suggestion.type === 'category') {
      const zone = searchZoneByCategory[suggestion.label];
      if (zone) navigate(`/zone/${zone}`);
      else navigate('/discover?' + new URLSearchParams({ category: suggestion.label }));
    } else if (suggestion.type === 'tag') {
      navigate('/discover?' + new URLSearchParams({ tag: suggestion.label }));
    } else if (suggestion.type === 'query') {
      navigate('/discover?' + new URLSearchParams({ q: suggestion.label }));
    }
  }

  return (
    <LoadingGate ready={listings.data !== undefined || Boolean(listings.error)}>
      <div className="home-page">
      <section className="home-search-section" aria-labelledby="home-title">
        <h1 id="home-title">在清华，找到你的<span>组队伙伴</span></h1>
        <div className="home-search-controls">
          <RecruitmentSearch
            searchText={searchText}
            onChange={setSearchText}
            onSubmit={(q) => navigate('/discover?' + new URLSearchParams({ q }))}
            onSuggestion={chooseSuggestion}
          />
          <div className={'home-publish-stage' + (highFiving ? ' is-highfiving' : '')}>
            <div className="home-publish-backdrop" aria-hidden="true">
              <div className="home-publish-mist">
                <span className="home-publish-mist-shape home-publish-mist-a" />
                <span className="home-publish-mist-shape home-publish-mist-b" />
                <span className="home-publish-mist-shape home-publish-mist-c" />
                <span className="home-publish-mist-shape home-publish-mist-d" />
                <span className="home-publish-mist-shape home-publish-mist-e" />
                <span className="home-publish-mist-shape home-publish-mist-f" />
              </div>
            </div>
            <PublishTeamScene />
            <Link
              className="btn secondary home-publish-link"
              to="/publish"
              aria-busy={highFiving}
              onClick={handlePublishClick}
            >
              发布招募 <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      </section>

      <section className="home-section" aria-labelledby="home-zones-title">
        <div className="sectionline home-sectionline">
          <h2 id="home-zones-title">你正在寻找哪一类队友？</h2>
          <Link className="link home-section-link" to="/discover">浏览全部招募 <span aria-hidden="true">→</span></Link>
        </div>
        <ZoneEntrances />
      </section>

      <section className="home-section home-recruitments" aria-labelledby="home-new-title">
        <div className="sectionline home-sectionline">
          <h2 id="home-new-title">全新招募</h2>
          <Link className="link home-section-link" to="/discover">查看全部 <span aria-hidden="true">→</span></Link>
        </div>
        <LoadState {...listings} retry={listings.refresh} />
        {!listings.loading && !listings.error && newPosts.length === 0 && (
          <Empty title="暂时还没有正在招募的队伍">
            <Link className="btn" to="/publish">发布第一个招募</Link>
          </Empty>
        )}
        {!!newPosts.length && (
          <div className="grid">
            {newPosts.map((post) => <PostCard key={post.id} post={post} showDeadline={false} />)}
          </div>
        )}
      </section>

      <section className="home-section home-hot-preview" aria-labelledby="home-hot-title">
        <div className="sectionline home-sectionline">
          <h2 id="home-hot-title">近期最热</h2>
        </div>
        <p className="home-hot-note">榜单预览 · 暂未接入热度排序</p>
        {!listings.loading && !listings.error && hotPreviewPosts.length === 0 && <Empty title="暂无可展示的招募" />}
        {!!hotPreviewPosts.length && (
          <div className="grid">
            {hotPreviewPosts.map((post) => <PostCard key={'hot-' + post.id} post={post} showDeadline={false} />)}
          </div>
        )}
      </section>

      <footer className="home-footer">
        <div className="home-footer-brand">
          <strong>TsingMate</strong>
          <p>让校园里的组队需求更容易被看见，让合适的伙伴更容易相遇。</p>
        </div>
        <nav className="home-footer-links" aria-label="页尾导航">
          <Link to="/discover">全部招募</Link>
          <Link to="/publish">发布招募</Link>
          <Link to="/people">找同学</Link>
          <Link to="/zone/course-projects">课程项目</Link>
          <Link to="/zone/competitions">学科竞赛</Link>
        </nav>
      </footer>
    </div>
    </LoadingGate>
  );
}
