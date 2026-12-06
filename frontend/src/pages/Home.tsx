import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useData } from '../api';
import { PostCard } from '../components/PostCard';
import { Empty, LoadState } from '../components/ui';
import type { Post, SearchSuggestion } from '../types';
import { ZoneEntrances } from './Zones';

const searchZoneByCategory: Record<string, string> = {
  课程项目: 'course-projects',
  学科竞赛: 'competitions',
  学术科研: 'academic-research',
  兴趣活动: 'interest-activities',
  公益实践: 'public-service',
};

const suggestionTypeLabel: Record<SearchSuggestion['type'], string> = {
  post: '招募',
  topic: '主题',
  category: '分区',
  tag: '标签',
  query: '拼写建议',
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
          <g className="home-scene-inner-arm">
            <path d="M0 0 102 92" stroke="url(#home-publish-left)" />
          </g>
        </g>
      </g>
      <g className="home-scene-person home-scene-person-right">
        <circle className="home-scene-head" cx="410" cy="42" r="42" fill="url(#home-publish-right)" />
        <path className="home-scene-body" d="M492 278 412 148" stroke="url(#home-publish-right)" />
        <g transform="translate(412 148) scale(-1 1)">
          <g className="home-scene-inner-arm">
            <path d="M0 0 102 92" stroke="url(#home-publish-right)" />
          </g>
        </g>
      </g>
      <g transform="translate(270 64)">
        <g className="home-scene-highfive-impact">
          <circle r="10" fill="#fff" stroke="#8f3dcc" strokeWidth="10" />
          <path
            className="home-scene-impact-rays"
            d="M0 -24v-38 M-16 -19l-26 -28 M16 -19l26 -28"
            fill="none"
            stroke="#963fd0"
            strokeWidth="22"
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
  const [suggestionQuery, setSuggestionQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const suggestionData = useData<SearchSuggestion[]>(searchFocused && suggestionQuery
    ? '/search/suggestions?' + new URLSearchParams({ q: suggestionQuery })
    : null);
  const suggestions = suggestionData.data ?? [];
  const searchValue = searchText.trim();
  const suggestionsReady = suggestionQuery === searchValue;
  const showSuggestions = searchFocused && Boolean(searchValue);
  const [highFiving, setHighFiving] = useState(false);
  const publishNavigationTimer = useRef<number | null>(null);
  const listings = useData<Post[]>('/posts?sort=latest&limit=9');
  const posts = listings.data ?? [];
  const newPosts = posts.slice(0, 6);
  const hotPreviewPosts = posts.length > 6 ? posts.slice(6, 9) : posts.slice(0, 3);

  useEffect(() => {
    if (!searchValue) {
      setSuggestionQuery('');
      setActiveSuggestion(-1);
      return;
    }
    const timer = window.setTimeout(() => setSuggestionQuery(searchValue), 180);
    return () => window.clearTimeout(timer);
  }, [searchValue]);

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
    publishNavigationTimer.current = window.setTimeout(() => navigate('/publish'), 1690);
  }

  function chooseSuggestion(suggestion: SearchSuggestion) {
    setSearchFocused(false);
    setActiveSuggestion(-1);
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

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!searchValue) return;
    if (suggestionsReady && !suggestionData.loading && activeSuggestion >= 0 && suggestions[activeSuggestion]) {
      chooseSuggestion(suggestions[activeSuggestion]);
      return;
    }
    setSearchFocused(false);
    navigate('/discover?' + new URLSearchParams({ q: searchValue }));
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && showSuggestions && suggestionsReady && !suggestionData.loading) {
      event.preventDefault();
      setActiveSuggestion((index) => suggestions.length
        ? (index + 1) % suggestions.length
        : -1);
    } else if (event.key === 'ArrowUp' && showSuggestions && suggestionsReady && !suggestionData.loading) {
      event.preventDefault();
      setActiveSuggestion((index) => suggestions.length
        ? (index <= 0 ? suggestions.length - 1 : index - 1)
        : -1);
    } else if (event.key === 'Escape') {
      setSearchFocused(false);
      setActiveSuggestion(-1);
    }
  }

  return (
    <div className="home-page">
      <section className="home-search-section" aria-label="站内搜索">
        <div className="home-search-row">
          <div
            className="home-search-container"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setSearchFocused(false);
                setActiveSuggestion(-1);
              }
            }}
          >
            <form className="home-search" role="search" aria-label="站内搜索" onSubmit={submitSearch}>
              <input
                aria-label="站内搜索"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showSuggestions}
                aria-controls={showSuggestions ? 'home-search-suggestions' : undefined}
                aria-activedescendant={activeSuggestion >= 0
                  ? `home-search-option-${activeSuggestion}`
                  : undefined}
                value={searchText}
                maxLength={80}
                onChange={(event) => {
                  setSearchText(event.target.value);
                  setSearchFocused(true);
                  setActiveSuggestion(-1);
                }}
                onFocus={() => setSearchFocused(true)}
                onKeyDown={handleSearchKeyDown}
                placeholder="搜索课程、赛事或招募关键词"
              />
              <button type="submit" aria-label="搜索" disabled={!searchValue}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <circle cx="10.8" cy="10.8" r="6.8" />
                  <path d="m16 16 4.5 4.5" />
                </svg>
                搜索
              </button>
            </form>
            {showSuggestions && (
              <div className="home-search-suggestions" id="home-search-suggestions" role="listbox" aria-label="搜索建议">
                {!suggestionsReady || suggestionData.loading ? (
                  <div className="home-search-message">正在查找建议…</div>
                ) : suggestionData.error ? (
                  <div className="home-search-message">建议暂不可用，仍可按回车搜索。</div>
                ) : suggestions.length ? suggestions.map((suggestion, index) => (
                  <button
                    className={'home-search-suggestion' + (activeSuggestion === index ? ' active' : '')}
                    id={`home-search-option-${index}`}
                    key={`${suggestion.type}-${suggestion.id ?? suggestion.label}`}
                    type="button"
                    role="option"
                    aria-selected={activeSuggestion === index}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseSuggestion(suggestion)}
                  >
                    <span className="home-search-suggestion-type">{suggestionTypeLabel[suggestion.type]}</span>
                    <span className="home-search-suggestion-copy">
                      <strong>{suggestion.label}</strong>
                      {suggestion.description && <small>{suggestion.description}</small>}
                    </span>
                    <span className="home-search-suggestion-arrow" aria-hidden="true">↗</span>
                  </button>
                )) : (
                  <div className="home-search-message">没有匹配建议，按回车搜索全部结果。</div>
                )}
              </div>
            )}
          </div>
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
              <PublishTeamScene />
            </div>
            <Link
              className="btn home-publish-link"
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
          <div>
            <div className="eyebrow">五个方向</div>
            <h2 id="home-zones-title">你正在寻找哪一类队友？</h2>
          </div>
          <Link className="link" to="/discover">浏览全部招募 →</Link>
        </div>
        <ZoneEntrances />
      </section>

      <section className="home-section home-recruitments" aria-labelledby="home-new-title">
        <div className="sectionline home-sectionline">
          <div>
            <div className="eyebrow">FRESH OPPORTUNITIES</div>
            <h2 id="home-new-title">全新招募</h2>
          </div>
          <Link className="link" to="/discover">查看全部 →</Link>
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
          <div>
            <div className="eyebrow">TRENDING ON CAMPUS</div>
            <h2 id="home-hot-title">近期最热</h2>
          </div>
          <span className="small muted">热度榜样式预览</span>
        </div>
        <p className="home-hot-note">当前仅展示样式，暂不代表实际热度排序；后续再接入热度功能。</p>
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
        <small>校园组队，从这里开始</small>
      </footer>
    </div>
  );
}
