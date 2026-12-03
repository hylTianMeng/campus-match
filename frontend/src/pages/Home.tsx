import { Link } from 'react-router-dom';
import { useData } from '../api';
import { PostCard } from '../components/PostCard';
import { Empty, LoadState } from '../components/ui';
import type { Post } from '../types';
import { ZoneEntrances } from './Zones';

export function Home() {
  const listings = useData<Post[]>('/posts?sort=latest&limit=9');
  const posts = listings.data ?? [];
  const newPosts = posts.slice(0, 6);
  const hotPreviewPosts = posts.length > 6 ? posts.slice(6, 9) : posts.slice(0, 3);

  return (
    <div className="home-page">
      <section className="home-search-section" aria-label="站内搜索">
        <div className="home-search-row">
          <div className="home-search" role="search" aria-label="站内搜索（搜索功能后续开放）">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="10.8" cy="10.8" r="6.8" />
              <path d="m16 16 4.5 4.5" />
            </svg>
            <input aria-label="站内搜索" readOnly placeholder="搜索课程、赛事或招募关键词" />
            <button type="button" disabled>搜索</button>
          </div>
          <Link className="btn home-publish-link" to="/publish">＋ 发布招募</Link>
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
