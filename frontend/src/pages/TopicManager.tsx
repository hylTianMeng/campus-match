import { AdminFilter } from '../components/AdminFilter';
import { ADMIN_PAGE_SIZE, Pager } from '../components/Pager';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { TopicBadge } from './Organizers';
import { useData, write } from '../api';
import { useSession } from '../context';
import type { TopicSummary } from '../types';
import { Badge, Empty, ErrorNote, Field, Header, LoadState, LoadingGate, Modal } from '../components/ui';
import { TopicPeriodInput } from '../components/TopicPeriodInput';
import { mergeDetails, TopicMergePicker } from '../components/TopicMergePicker';
import { TopicAdminEdit } from '../components/TopicAdminEdit';
import { TopicAdminCreate } from '../components/TopicAdminCreate';

export interface ManagedTopic extends TopicSummary {
  post_count: number;
  active_post_count: number;
  has_information: boolean;
  aliases: { id: number; name: string; period: string }[];
}

function topicLabel(topic: Pick<TopicSummary, 'name' | 'period'>) {
  return `${topic.name}${topic.period ? ` · ${topic.period}` : ''}`;
}

export function TopicManager() {
  const { toast } = useSession();
  const [certification, setCertification] = useState('all');
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const topics = useData<ManagedTopic[]>('/admin/topics', 0, true, true);
  const filteredTopics = topics.data?.filter(topic =>
    topic.status === 'active' &&
    (certification === 'all' || (topic.certification || '') === certification) &&
    (!category || topic.category === category) &&
    (!query || [topic.name, ...topic.aliases.map(alias => alias.name)].some(name => name.includes(query)))
  );
  const topicCount = filteredTopics?.length;
  useEffect(() => {
    if (topicCount !== undefined) setPage(current => Math.min(current, Math.max(0, Math.ceil(topicCount / ADMIN_PAGE_SIZE) - 1)));
  }, [topicCount]);
  const pageTopics = filteredTopics?.slice(page * ADMIN_PAGE_SIZE, (page + 1) * ADMIN_PAGE_SIZE);
  const hasNextPage = (filteredTopics?.length ?? 0) > (page + 1) * ADMIN_PAGE_SIZE;
  const ready = topics.data !== undefined || Boolean(topics.error);
  const [editingPeriod, setEditingPeriod] = useState<ManagedTopic | null>(null);
  const [editingTopic, setEditingTopic] = useState<ManagedTopic | null>(null);
  const [creating, setCreating] = useState(false);
  const [pendingMerge, setPendingMerge] = useState<ManagedTopic | null>(null);
  const [pendingArchive, setPendingArchive] = useState<ManagedTopic | null>(null);
  const [mergeSources, setMergeSources] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function archive(topic: ManagedTopic) {
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + topic.id, 'PATCH', { archived: topic.status !== 'archived' });
      toast(topic.status === 'archived' ? '主题已恢复' : '主题已归档');
      setPendingArchive(null);
      topics.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function savePeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingPeriod) return;
    const period = new FormData(event.currentTarget).get('period');
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + editingPeriod.id + '/period', 'PATCH', { period });
      setEditingPeriod(null);
      topics.refresh();
      toast('学期 / 届次已更正');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function merge() {
    if (!pendingMerge || !mergeSources.length) return;
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/merge', 'POST', {
        target_topic_id: pendingMerge.id,
        source_ids: mergeSources,
      });
      toast('主题已合并，相关招募已迁移');
      setPendingMerge(null);
      topics.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <LoadingGate ready={ready}>
      <Header title="主题管理">
        <button className="btn" disabled={busy} onClick={() => { setError(''); setCreating(true); }}>创建平台主题</button>
      </Header>
      <form className="search admin-search" onSubmit={event => { event.preventDefault(); setQuery(q.trim()); setPage(0); }}>
        <input aria-label="搜索主题" placeholder="搜索主题名称或别名" value={q} onChange={event => setQ(event.target.value)} />
        <AdminFilter label="按主题类型筛选" value={certification} onChange={value => { setCertification(value); setPage(0); }}
          options={[["all", "全部类型"], ["", "普通主题"], ["platform", "平台主题"], ["organizer", "官方主题"]]} />
        <AdminFilter label="一级分类" value={category} onChange={value => { setCategory(value); setPage(0); }}
          options={[["", "全部分类"], ...['学科竞赛', '课程项目', '学术科研', '兴趣活动', '公益实践'].map(item => [item, item] as [string, string])]} />
        <button className="btn">搜索</button>
      </form>
      <ErrorNote error={error} />
      <LoadState {...topics} retry={topics.refresh} />
      {topics.data && !filteredTopics?.length && <Empty title="没有符合条件的主题" />}
      <div className="topic-admin-list">
        {pageTopics?.map((topic) => (
          <section className="panel topic-admin-card" key={topic.id}>
            <div className="between topic-admin-heading">
              <div>
                <div className="eyebrow">{topic.category}{topic.period ? ` · ${topic.period}` : ''} · #{topic.id}</div>
                <h2>{topic.name}</h2>
                <div className="topic-admin-meta"><TopicBadge topic={topic} /><span className="small muted">关联招募 {topic.post_count} 条</span></div>
              </div>
              <Badge color={topic.status === 'active' ? 'green' : topic.status === 'archived' ? 'amber' : 'gray'}>
                {topic.status === 'active' ? '使用中' : topic.status === 'archived' ? '已归档' : '已合并'}
              </Badge>
            </div>
            {topic.merged_into_id && <p className="small muted">合并至主题 #{topic.merged_into_id}</p>}
            {!!topic.aliases.length && (
              <div className="topic-aliases">
                <span className="small muted">别名：</span>
                {topic.aliases.map((alias) => <span className="tag" key={alias.id}>{alias.name}{alias.period ? ` · ${alias.period}` : ''}</span>)}
              </div>
            )}
            <div className="topic-admin-footer">
              <Link to={'/topic/' + topic.id}>查看主题</Link>
              {topic.status !== 'merged' && (
                <div className="actions topic-admin-actions">
                  <button className="btn secondary" disabled={busy} onClick={() => { setError(''); setEditingTopic(topic); }}>
                    编辑主题
                  </button>
                  {['课程项目', '学科竞赛'].includes(topic.category) && (
                    <button className="btn secondary" disabled={busy} onClick={() => { setError(''); setEditingPeriod(topic); }}>
                      更正学期 / 届次
                    </button>
                  )}
                  <button className="btn secondary" disabled={busy} onClick={() => { setError(''); setPendingArchive(topic); }}>
                    {topic.status === 'archived' ? '恢复使用' : '归档主题'}
                  </button>
                  <button
                    className="btn secondary"
                    disabled={busy || topic.status !== 'active'}
                    onClick={() => {
                      setError('');
                      setMergeSources([]);
                      setPendingMerge(topic);
                    }}
                  >合并其它主题</button>
                </div>
              )}
            </div>
          </section>
        ))}
      </div>
      <Pager page={page} setPage={setPage} count={pageTopics?.length} hasNext={hasNextPage} />
      {editingPeriod && (
        <Modal title="更正学期 / 届次" onClose={() => { if (!busy) { setError(''); setEditingPeriod(null); } }}>
          <form className="topic-info-form" onSubmit={savePeriod}>
            <p>{editingPeriod.name} · 当前为 {editingPeriod.period}</p>
            <Field label="正确的学期 / 届次 *"><TopicPeriodInput category={editingPeriod.category} name="period" defaultValue={editingPeriod.period} /></Field>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>保存更正</button>
          </form>
        </Modal>
      )}
      {pendingMerge && (
        <Modal fixedHeader title="合并主题" onClose={() => !busy && setPendingMerge(null)}>
          <div className="topic-merge-body">
            <p>相关招募和别名会迁移到目标主题，原链接会跳转。</p>
            <TopicMergePicker target={pendingMerge} topics={topics.data ?? []} selected={mergeSources} onChange={setMergeSources} busy={busy} />
            {!!mergeSources.length && (
              <ul className="topic-merge-selected">
                {topics.data?.filter((topic) => mergeSources.includes(topic.id)).map((topic) => (
                  <li key={topic.id}>{topic.name}{mergeDetails(topic, pendingMerge)} · 迁移 {topic.post_count} 条招募
                    {topic.has_information && ' · 介绍和资料保留在目标页的来源资料中'}</li>
                ))}
              </ul>
            )}
          </div>
          <ErrorNote error={error} />
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setPendingMerge(null)}>取消</button>
            <button className="btn danger" disabled={busy || !mergeSources.length} onClick={() => void merge()}>{busy ? '处理中…' : '确认合并'}</button>
          </div>
        </Modal>
      )}
      {pendingArchive && (
        <Modal title={pendingArchive.status === 'archived' ? '恢复使用' : '归档主题'} onClose={() => !busy && setPendingArchive(null)}>
          <p>{pendingArchive.status === 'archived'
            ? `恢复「${topicLabel(pendingArchive)}」后，可继续接收新招募；现有招募关联不会被删除。`
            : `${topicLabel(pendingArchive)}归档后停止接收新招募，现有资料和 ${pendingArchive.active_post_count} 条在招帖仍可查看。`}</p>
          <ErrorNote error={error} />
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setPendingArchive(null)}>取消</button>
            <button className={pendingArchive.status === 'archived' ? 'btn' : 'btn danger'} disabled={busy} onClick={() => void archive(pendingArchive)}>
              {pendingArchive.status === 'archived' ? '确认恢复' : '确认归档'}
            </button>
          </div>
        </Modal>
      )}
      {editingTopic && (
        <TopicAdminEdit
          topic={editingTopic}
          onClose={() => { setError(''); setEditingTopic(null); }}
          onSaved={() => { setEditingTopic(null); topics.refresh(); }}
        />
      )}
      {creating && (
        <TopicAdminCreate
          onClose={() => { setError(''); setCreating(false); }}
          onSaved={() => { setCreating(false); topics.refresh(); }}
        />
      )}
    </LoadingGate>
  );
}
