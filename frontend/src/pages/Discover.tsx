import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useData } from '../api';
import type { Post, SearchSuggestion } from '../types';
import { RecruitmentSearch } from '../components/RecruitmentSearch';
import { SortControl } from '../components/SortControl';
import { PostCard } from '../components/PostCard';
import { Header, Empty, LoadState, Skeleton } from '../components/ui';
import { orderCategories } from '../categoryOrder';
import { useDelayedFlag } from '../loading';

const zonePathByCategory: Record<string, string> = {
  课程项目: '/zone/course-projects',
  学科竞赛: '/zone/competitions',
  学术科研: '/zone/academic-research',
  兴趣活动: '/zone/interest-activities',
  公益实践: '/zone/public-service',
};

const zoneArtByCategory: Record<string, string> = {
  课程项目: 'book',
  学科竞赛: 'medal',
  学术科研: 'research',
  兴趣活动: 'plane',
  公益实践: 'charity',
};

interface PostPage {
  items: Post[];
  total?: number;
  spelling_suggestion?: string;
}

interface FirstPageState {
  data: PostPage | Post[] | undefined;
  error: Error | undefined;
  loading: boolean;
  refresh: () => void;
}

const POSTS_PAGE_SIZE = 20;

function normalizePostPage(result: PostPage | Post[]): PostPage {
  return Array.isArray(result) ? { items: result } : result;
}

export function Discover() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const q = searchParams.get('q') ?? '';
  const selectedTags = [...new Set(searchParams.getAll('tag').map((value) => value.trim()).filter(Boolean))];
  const requestedSort = searchParams.get('sort');
  const sort = requestedSort === 'deadline' || requestedSort === 'latest'
    ? requestedSort
    : q.trim() ? 'relevance' : 'latest';
  const [input, setInput] = useState(q);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [tagSearchOpen, setTagSearchOpen] = useState(false);
  const requestedCategory = searchParams.get('category') ?? '';
  const category = requestedCategory || '全部';
  const categories = useData<string[]>('/categories');
  const displayCategories = orderCategories(categories.data);
  const resultParams = new URLSearchParams({
    q, sort, category: category === '全部' ? '' : category, public_only: 'true',
    include_total: 'true', limit: String(POSTS_PAGE_SIZE), fuzzy: 'true',
  });
  selectedTags.forEach((value) => resultParams.append('tag', value));
  const resultsPath = '/posts?' + resultParams;
  const firstPage = useData<PostPage | Post[]>(resultsPath, 0, false, true);
  const availableTags = useData<string[]>(filtersOpen ? '/post-tags' : null);
  const popularTags = (availableTags.data ?? []).slice(0, 12);
  const matchingTags = tagSearch.trim()
    ? (availableTags.data ?? []).filter((value) => value.toLocaleLowerCase().includes(tagSearch.trim().toLocaleLowerCase())).slice(0, 8)
    : [];
  const searching = Boolean(q || selectedTags.length);
  const defaultSort = q.trim() ? 'relevance' : 'latest';
  const filterCount = selectedTags.length + Number(category !== '全部') + Number(sort !== defaultSort);
  const hasClearableState = Boolean(q.trim() || filterCount);
  useEffect(() => {
    setInput(q);
  }, [q]);
  // 首屏数据（招募列表 + 分类）就绪后才整页渲染，避免刷新时上半部分先出现、结果块随后弹入。
  const resultsSettled = firstPage.data !== undefined || Boolean(firstPage.error);
  const categoriesSettled = categories.data !== undefined || Boolean(categories.error);
  const settledOnce = useRef(false);
  if (resultsSettled && categoriesSettled) settledOnce.current = true;
  const ready = settledOnce.current || (resultsSettled && categoriesSettled);
  const showShell = useDelayedFlag(!ready);
  if (!ready) {
    if (!showShell) return null;
    return <DiscoverShell query={q} searching={searching} grouped={category !== '全部'} />;
  }

  function updateParams(updates: Record<string, string>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      if (!value || (key === 'sort' && value === 'relevance')) next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  }

  function clear() {
    setInput('');
    setTagSearch('');
    setTagSearchOpen(false);
    const next = new URLSearchParams(searchParams);
    for (const key of ['q', 'tag', 'category', 'sort']) next.delete(key);
    setSearchParams(next);
  }
  function updateTags(nextTags: string[]) {
    const next = new URLSearchParams(searchParams);
    next.delete('tag');
    nextTags.forEach((value) => next.append('tag', value));
    setSearchParams(next);
  }
  function addTag(value: string) {
    const canonical = availableTags.data?.find((tagValue) => tagValue.toLocaleLowerCase() === value.trim().toLocaleLowerCase());
    if (!canonical || selectedTags.includes(canonical)) return;
    updateTags([...selectedTags, canonical]);
    setTagSearch('');
  }
  function handleTagSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      setTagSearchOpen(false);
      setTagSearch('');
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const exact = matchingTags.find((value) => value.toLocaleLowerCase() === tagSearch.trim().toLocaleLowerCase());
    if (exact) addTag(exact);
    else if (matchingTags[0]) addTag(matchingTags[0]);
  }
  function chooseCategory(value: string) {
    updateParams({ category: value === '全部' ? '' : value });
  }

  function chooseSuggestion(suggestion: SearchSuggestion) {
    if (suggestion.type === 'post' && suggestion.id) navigate(`/detail/${suggestion.id}`);
    else if (suggestion.type === 'topic' && suggestion.id) navigate(`/topic/${suggestion.id}`);
    else if (suggestion.type === 'category') chooseCategory(suggestion.label);
    else if (suggestion.type === 'query') updateParams({ q: suggestion.label });
  }
  return (
    <div className="discover-page">
      <Header
        title={q ? `搜索结果：${q}` : '全部招募'}
        sub={q ? '按关键词查看公开招募，并继续使用分类、标签和排序筛选。' : '浏览和筛选校园里的招募，找到适合自己的组队机会。'}
      >
        <Link className="btn" to="/publish">
          ＋ 发布招募
        </Link>
      </Header>
      <section className="panel searchbar" aria-label="筛选招募">
        <RecruitmentSearch
          discover
          searchText={input}
          onChange={setInput}
          onSubmit={(query) => updateParams({ q: query })}
          onSuggestion={chooseSuggestion}
        >
          <button
            type="button"
            className="btn secondary discover-filter-toggle"
            aria-label={filterCount ? `筛选（${filterCount}）` : '筛选'}
            title={filtersOpen ? '收起筛选' : '展开筛选'}
            aria-expanded={filtersOpen}
            aria-controls="discover-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 4h18v2l-7 8v5l-4 2v-7L3 6z" />
            </svg>
            {filterCount > 0 && <span aria-hidden="true">{filterCount}</span>}
          </button>
        </RecruitmentSearch>
        <div id="discover-filters" hidden={!filtersOpen}>
          {filtersOpen && (
            <>
              {categories.error && (
                <LoadState loading={false} error={categories.error} retry={categories.refresh} />
              )}
              <div className="cattabs discover-category-filter" role="group" aria-label="招募分区">
                {['全部', ...displayCategories].map((c) => (
                  <button
                    type="button"
                    className={'chip' + (c === category ? ' active' : '')}
                    key={c}
                    onClick={() => chooseCategory(c)}
                    aria-pressed={c === category}
                  >
                    {c}
                  </button>
                ))}
              </div>
              {!!availableTags.data?.length && (
                <div className="discover-tag-controls">
                  <div className="tag-filter discover-tag-filter" role="group" aria-label="相关标签筛选">
                    <span className="small muted">相关标签</span>
                    <button
                      type="button"
                      className={'tag tag-button discover-specify-tag' + (tagSearchOpen ? ' active' : '')}
                      aria-expanded={tagSearchOpen}
                      aria-controls="discover-tag-picker"
                      onClick={() => {
                        setTagSearchOpen((open) => !open);
                        setTagSearch('');
                      }}
                    >
                      {tagSearchOpen ? '收起' : '+ 指定标签'}
                    </button>
                    {popularTags.map((value) => (
                      <button
                        type="button"
                        className={'tag tag-button' + (selectedTags.includes(value) ? ' active' : '')}
                        aria-pressed={selectedTags.includes(value)}
                        key={value}
                        onClick={() => updateTags(
                          selectedTags.includes(value)
                            ? selectedTags.filter((tagValue) => tagValue !== value)
                            : [...selectedTags, value],
                        )}
                      >
                        {value}
                      </button>
                    ))}
                  </div>
                  {tagSearchOpen && (
                    <div className="discover-tag-picker" id="discover-tag-picker">
                      <label className="sr-only" htmlFor="discover-tag-search">搜索要添加的小标签</label>
                      <input
                        id="discover-tag-search"
                        className="discover-tag-input"
                        aria-label="搜索要添加的小标签"
                        aria-controls="discover-tag-suggestions"
                        aria-expanded={matchingTags.length > 0}
                        value={tagSearch}
                        onChange={(e) => setTagSearch(e.target.value)}
                        onKeyDown={handleTagSearchKeyDown}
                        placeholder="输入关键词查找已有标签"
                        autoComplete="off"
                      />
                      {!!matchingTags.length && (
                        <div className="discover-tag-suggestions" id="discover-tag-suggestions" role="listbox" aria-label="匹配的小标签">
                          {matchingTags.map((value) => (
                            <button
                              key={value}
                              type="button"
                              role="option"
                              aria-selected={selectedTags.includes(value)}
                              disabled={selectedTags.includes(value)}
                              onClick={() => addTag(value)}
                            >
                              <span>{value}</span>
                              <span>{selectedTags.includes(value) ? '已添加' : '添加'}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {!!tagSearch.trim() && !matchingTags.length && (
                        <div className="discover-tag-no-results" role="status">没有找到匹配的小标签</div>
                      )}
                    </div>
                  )}
                </div>
              )}
              <LoadState loading={availableTags.loading} error={availableTags.error} retry={availableTags.refresh} />
              {!!selectedTags.length && (
                <div className="discover-active-filters" role="group" aria-label="已选标签">
                  <span className="discover-active-label">已选标签</span>
                  {selectedTags.map((tagValue) => (
                    <button
                      type="button"
                      className="discover-filter-chip"
                      aria-label={`移除标签筛选：${tagValue}`}
                      key={tagValue}
                      onClick={() => updateTags(selectedTags.filter((value) => value !== tagValue))}
                    >
                      <span className="discover-filter-value">标签：{tagValue}</span>
                      <span className="discover-filter-remove" aria-hidden="true">×</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="discover-filter-actions">
                <SortControl
                  label="排序方式"
                  value={sort}
                  options={q.trim() ? ['relevance', 'latest', 'deadline'] : ['latest', 'deadline']}
                  onChange={sort => updateParams({ sort })}
                />
                {hasClearableState && (
                  <button type="button" className="discover-clear-all" onClick={clear}>清空搜索及筛选</button>
                )}
              </div>
            </>
          )}
        </div>
      </section>
      <DiscoverResults
        path={resultsPath}
        firstPage={firstPage}
        categories={displayCategories}
        selectedCategory={category}
        groupByCategory={category !== '全部'}
        hasSearchTerms={searching}
        clear={clear}
        applySpellingSuggestion={(query) => updateParams({ q: query })}
      />
    </div>
  );
}

function DiscoverShell({
  query, searching, grouped,
}: {
  query: string;
  searching: boolean;
  grouped: boolean;
}) {
  return (
    <div className="discover-page">
      <Header
        title={query ? `搜索结果：${query}` : '全部招募'}
        sub={query ? '按关键词查看公开招募，并继续使用分类、标签和排序筛选。' : '浏览和筛选校园里的招募，找到适合自己的组队机会。'}
      >
        <Link className="btn" to="/publish">
          ＋ 发布招募
        </Link>
      </Header>
      <section className="panel searchbar" aria-hidden="true">
        <div className="discover-search-form discover-shell-search">
          <span className="skeleton-line" />
          <span className="skeleton-line discover-shell-search-btn" />
        </div>
      </section>
      <section className="discover-results" aria-label="招募结果列表">
        <div className="sectionline discover-results-heading">
          <div className="discover-results-title">
            {!searching && !grouped && <h2>招募列表</h2>}
          </div>
        </div>
        <div role="status" aria-live="polite">
          <Skeleton variant="cards" count={3} />
          <span className="sr-only">正在加载招募列表…</span>
        </div>
      </section>
    </div>
  );
}

function DiscoverZoneCard({ category, to }: { category: string; to: string }) {
  return (
    <Link className="discover-zone-card" data-category={category} to={to}>
      <span className="discover-zone-card-eyebrow">继续探索</span>
      <span className={'discover-zone-card-art zone-entry-art zone-art-' + zoneArtByCategory[category]} aria-hidden="true" />
      <div className="discover-zone-card-copy">
        <h3>走进{category}专区</h3>
        <p>浏览相关主题和招募信息，发现更多组队机会。</p>
      </div>
      <span className="discover-zone-card-action">探索{category}专区 <span aria-hidden="true">↗</span></span>
    </Link>
  );
}

function DiscoverResults({
  path, firstPage, categories, selectedCategory, groupByCategory, hasSearchTerms, clear, applySpellingSuggestion,
}: {
  path: string;
  firstPage: FirstPageState;
  categories?: string[];
  selectedCategory: string;
  groupByCategory: boolean;
  hasSearchTerms: boolean;
  clear: () => void;
  applySpellingSuggestion: (query: string) => void;
}) {
  const [more, setMore] = useState<PostPage & { hasMore?: boolean }>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<Error>();
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setMore(undefined);
    setMoreError(undefined);
    setLoadingMore(false);
  }, [path]);

  const first = firstPage.data === undefined ? undefined : normalizePostPage(firstPage.data);
  const loaded = [...(first?.items ?? []), ...(more?.items ?? [])];
  const visible = [...new Map(loaded.map((post) => [post.id, post])).values()];
  const total = more?.total ?? first?.total;
  const hasMore = total !== undefined
    ? loaded.length < total
    : more?.hasMore ?? (first?.items.length === POSTS_PAGE_SIZE);
  const spellingSuggestion = first?.spelling_suggestion;

  async function loadMore() {
    if (requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    setLoadingMore(true);
    setMoreError(undefined);
    try {
      const page = normalizePostPage(await api<PostPage | Post[]>(path + '&offset=' + loaded.length, { signal: request.signal }));
      if (request.signal.aborted) return;
      setMore((previous) => ({
        total: page.total,
        hasMore: page.total === undefined && page.items.length === POSTS_PAGE_SIZE,
        items: [...(previous?.items ?? []), ...page.items],
      }));
    } catch (error) {
      if (!request.signal.aborted) setMoreError(error as Error);
    } finally {
      requestRef.current = null;
      if (!request.signal.aborted) setLoadingMore(false);
    }
  }

  function countLabel(displayed: number) {
    if (total === undefined) return `已展示 ${displayed} 条`;
    return displayed === total ? `共 ${total} 条` : `已展示 ${displayed} 条，共 ${total} 条`;
  }

  return (
    <section className="discover-results" aria-label="招募结果列表">
      <div className="sectionline discover-results-heading">
        <div className="discover-results-title">
          {!hasSearchTerms && !groupByCategory && <h2>招募列表</h2>}
          {(!groupByCategory || (hasSearchTerms && visible.length === 0)) && firstPage.data !== undefined && (
            <small className="discover-result-count" aria-live="polite">
              {countLabel(visible.length)}
            </small>
          )}
        </div>
      </div>
      <LoadState
        loading={firstPage.loading}
        error={firstPage.error}
        retry={firstPage.refresh}
        variant="cards"
        minHeight={280}
      />
      {!firstPage.loading && !firstPage.error && visible.length === 0 && !groupByCategory && (
        <Empty title="没有符合条件的招募">
          <div className="actions">
            {spellingSuggestion && (
              <button className="btn" onClick={() => applySpellingSuggestion(spellingSuggestion)}>
                是否想搜 {spellingSuggestion}？
              </button>
            )}
            <button className="btn secondary" onClick={clear}>
              清空搜索
            </button>
          </div>
        </Empty>
      )}
      {!groupByCategory ? (
        <div className="grid discover-results-grid">
          {visible.map((p) => <PostCard key={p.id} post={p} uniform />)}
        </div>
      ) : categories?.map((c) => {
        const items = visible.filter((p) => p.category === c);
        const categoryHasNoMatches = groupByCategory && c === selectedCategory && !items.length
          && !firstPage.loading && !firstPage.error;
        const shouldShowSection = items.length > 0 || categoryHasNoMatches;
        const zonePath = zonePathByCategory[c];
        const zoneCardIndex = Math.min(items.length, 2);
        return shouldShowSection ? (
          <div className="catsection" data-category={c} key={c}>
            <div className="cathead">
              <h3>{c}</h3>
              <small className="muted" aria-live="polite">{countLabel(items.length)}</small>
            </div>
            {categoryHasNoMatches ? (
              <div className="discover-category-empty" data-category={c}>
                {zonePath && (
                  <Link className="discover-category-empty-hitarea" to={zonePath} aria-label={`浏览${c}专区`} />
                )}
                <div className="discover-category-empty-copy">
                  <span className="discover-category-empty-eyebrow">{c}专区</span>
                  <h3>{hasSearchTerms ? '没有符合条件的招募' : `还没有${c}招募`}</h3>
                  <p>
                    {hasSearchTerms
                      ? '该分区下没有符合当前条件的公开招募。浏览专区可继续了解相关内容。'
                      : '这里暂时没有公开招募。浏览专区了解更多，或发布第一个招募。'}
                  </p>
                  <span className="discover-category-empty-browse">浏览专区 <span aria-hidden="true">↗</span></span>
                </div>
                <div className="discover-category-empty-actions">
                  {spellingSuggestion && hasSearchTerms && (
                    <button className="btn" type="button" onClick={() => applySpellingSuggestion(spellingSuggestion)}>
                      是否想搜 {spellingSuggestion}？
                    </button>
                  )}
                  {hasSearchTerms ? (
                    <button className="btn secondary" type="button" onClick={clear}>清空筛选</button>
                  ) : (
                    <Link className="btn" to={'/publish?category=' + encodeURIComponent(c)}>发布招募</Link>
                  )}
                </div>
                <span className={'discover-category-empty-art zone-entry-art zone-art-' + zoneArtByCategory[c]} aria-hidden="true" />
              </div>
            ) : (
              <div className="grid discover-results-grid">
                {items.slice(0, zoneCardIndex).map((p) => <PostCard key={p.id} post={p} uniform />)}
                {zonePath && <DiscoverZoneCard category={c} to={zonePath} key={'zone-' + c} />}
                {items.slice(zoneCardIndex).map((p) => <PostCard key={p.id} post={p} uniform />)}
              </div>
            )}
          </div>
        ) : null;
      })}
      <LoadState loading={false} error={moreError} retry={loadMore} />
      {!moreError && hasMore && (
        <div className="discover-pagination">
          <button className="btn secondary" type="button" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? '正在加载…' : '加载更多'}
          </button>
        </div>
      )}
    </section>
  );
}
