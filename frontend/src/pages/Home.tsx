import { Link } from 'react-router-dom';
import { Header } from '../components/ui';
import { ZoneEntrances } from './Zones';

export function Home() {
  return (
    <>
      <Header
        title="在校园里，找到一起同行的人"
        sub="从课程项目到学科竞赛，发现正在寻找队友的校园招募。"
      >
        <Link className="btn" to="/discover">
          浏览全部招募
        </Link>
        <Link className="btn secondary" to="/publish">
          ＋ 发布招募
        </Link>
      </Header>
      <section aria-labelledby="home-zones-title">
        <div className="sectionline">
          <h2 id="home-zones-title">主题专区</h2>
          <Link className="link" to="/discover">
            查看全部招募 →
          </Link>
        </div>
        <ZoneEntrances />
      </section>
    </>
  );
}
