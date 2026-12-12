import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, useData } from '../api';
import type { Post } from '../types';
import { PostCard } from '../components/PostCard';
import { Header, Empty, LoadState } from '../components/ui';
import { orderCategories } from '../categoryOrder';

const zonePathByCategory: Record<string, string> = {
  课程项目: '/zone/course-projects',
  学科竞赛: '/zone/competitions',
  学术科研: '/zone/academic-research',
  兴趣活动: '/zone/interest-activities',
  公益实践: '/zone/public-service',
};

interface PostPage {
  items: Post[];
  total: number;
  spelling_suggestion?: string;
}

export function Discover() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const tag = searchParams.get('tag') ?? '';
  const requestedSort = searchParams.get('sort');
  const sort = requestedSort === 'deadline' || requestedSort === 'latest'
    ? requestedSort
    : q.trim() ? 'relevance' : 'latest';
  const [input, setInput] = useState(q);
  const [tagInput, setTagInput] = useState(tag);
  const requestedCategory = searchParams.get('category') ?? '';
  const category = requestedCategory || '全部';
  const categories = useData<string[]>('/categories');
  const displayCategories = orderCategories(categories.data);
  const resultsPath = '/posts?' + new URLSearchParams({
    q, tag, sort, category: category === '全部' ? '' : category, public_only: 'true',
    include_total: 'true', limit: '20', fuzzy: 'true',
  });
  const availableTags = useData<string[]>('/post-tags');
  const searching = Boolean(q || tag);
  const filtering = searching || category !== '全部';
  useEffect(() => {
    setInput(q);
    setTagInput(tag);
  }, [q, tag]);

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
    setTagInput('');
    const next = new URLSearchParams(searchParams);
    for (const key of ['q', 'tag', 'category', 'sort']) next.delete(key);
    setSearchParams(next);
  }
  function chooseCategory(value: string) {
    updateParams({ category: value === '全部' ? '' : value });
  }
  return (
    <>
      <Header
        title={q ? `搜索结果：${q}` : '全部招募'}
        sub={q ? '按关键词查看公开招募，并继续使用分类、标签和排序筛选。' : '浏览和筛选校园里的招募，找到适合自己的组队机会。'}
      >
        <Link className="btn" to="/publish">
          ＋ 发布招募
        </Link>
      </Header>
      <section className="panel searchbar" aria-label="筛选招募">
        <form
          className="search"
          role="search"
          aria-label="搜索招募"
          onSubmit={(e) => {
            e.preventDefault();
            updateParams({ q: input.trim(), tag: tagInput.trim() });
          }}
        >
          <input
            className="discover-keyword"
            aria-label="招募关键词"
            maxLength={80}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="搜索招募、主题、岗位或标签"
          />
          <input
            aria-label="招募标签"
            list="post-tag-options"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="查找小标签"
          />
          <datalist id="post-tag-options">
            {availableTags.data?.map((value) => <option key={value} value={value} />)}
          </datalist>
          <button className="btn">搜索招募</button>
          {(q || tag || category !== '全部') && (
            <button type="button" className="btn ghost" onClick={clear}>
              清空搜索
            </button>
          )}
        </form>
        {!!availableTags.data?.length && (
          <div className="tag-filter" aria-label="可查找的小标签">
            <span className="small muted">小标签</span>
            {availableTags.data.slice(0, 12).map((value) => (
              <button
                type="button"
                className={'tag tag-button' + (tag === value ? ' active' : '')}
                aria-pressed={tag === value}
                key={value}
                onClick={() => {
                  const next = tag === value ? '' : value;
                  setTagInput(next);
                  updateParams({ tag: next });
                }}
              >
                {value}
              </button>
            ))}
          </div>
        )}
        <div className="cattabs" role="group" aria-label="招募分区">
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
      </section>
      <LoadState loading={categories.loading} error={categories.error} retry={categories.refresh} />
      <DiscoverResults
        key={resultsPath}
        path={resultsPath}
        categories={displayCategories}
        groupByCategory={!searching && !requestedSort}
        filtering={filtering}
        clear={clear}
        applySpellingSuggestion={(query) => updateParams({ q: query })}
        sortControl={
          <select aria-label="排序" value={sort} onChange={(e) => updateParams({ sort: e.target.value })}>
            {q.trim() && <option value="relevance">相关度</option>}
            <option value="latest">最新发布</option>
            <option value="deadline">即将截止</option>
          </select>
        }
      />
    </>
  );
}

function DiscoverResults({
  path, categories, groupByCategory, filtering, clear, applySpellingSuggestion, sortControl,
}: {
  path: string;
  categories?: string[];
  groupByCategory: boolean;
  filtering: boolean;
  clear: () => void;
  applySpellingSuggestion: (query: string) => void;
  sortControl: ReactNode;
}) {
  const firstPage = useData<PostPage>(path);
  const [more, setMore] = useState<PostPage>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<Error>();
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  const loaded = [...(firstPage.data?.items ?? []), ...(more?.items ?? [])];
  const visible = [...new Map(loaded.map((post) => [post.id, post])).values()];
  const total = more?.total ?? firstPage.data?.total;
  const spellingSuggestion = firstPage.data?.spelling_suggestion;

  async function loadMore() {
    if (requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    setLoadingMore(true);
    setMoreError(undefined);
    try {
      const page = await api<PostPage>(path + '&offset=' + loaded.length, { signal: request.signal });
      if (request.signal.aborted) return;
      setMore((previous) => ({ total: page.total, items: [...(previous?.items ?? []), ...page.items] }));
    } catch (error) {
      if (!request.signal.aborted) setMoreError(error as Error);
    } finally {
      requestRef.current = null;
      if (!request.signal.aborted) setLoadingMore(false);
    }
  }

  return (
    <>
      <div className="sectionline discover-results-heading">
        <div>
          <h2>{filtering ? '筛选结果' : '招募列表'}</h2>
          {total !== undefined && <small className="muted">已展示 {visible.length} 条，共 {total} 条</small>}
        </div>
        {sortControl}
      </div>
      <LoadState {...firstPage} retry={firstPage.refresh} />
      {!firstPage.loading && !firstPage.error && visible.length === 0 && (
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
        <div className="grid">
          {visible.map((p) => <PostCard key={p.id} post={p} />)}
        </div>
      ) : categories?.map((c) => {
        const items = visible.filter((p) => p.category === c);
        return items.length ? (
          <div className="catsection" data-category={c} key={c}>
            <div className="cathead">
              <h3>{c}</h3>
              <small className="muted">{items.length} 条</small>
              {zonePathByCategory[c] && (
                <Link className="cat-zone-link" to={zonePathByCategory[c]}>
                  进入{c}专区 <span aria-hidden="true">→</span>
                </Link>
              )}
            </div>
            <div className="grid">
              {items.map((p) => (
                <PostCard key={p.id} post={p} />
              ))}
            </div>
          </div>
        ) : null;
      })}
      <LoadState loading={false} error={moreError} retry={loadMore} />
      {!moreError && total !== undefined && loaded.length < total && (
        <div className="discover-pagination">
          <button className="btn secondary" type="button" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? '正在加载…' : '加载更多'}
          </button>
        </div>
      )}
    </>
  );
}
