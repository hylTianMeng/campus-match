import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { TopicBadge } from './Organizers';
import { useData, write } from '../api';
import { useSession } from '../context';
import type { TopicSummary } from '../types';
import { Badge, Empty, ErrorNote, Field, Header, LoadState, LoadingGate, Modal } from '../components/ui';
import { TopicPeriodInput } from '../components/TopicPeriodInput';
import { TopicMergePicker } from '../components/TopicMergePicker';

interface ManagedTopic extends TopicSummary {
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
  const topics = useData<ManagedTopic[]>('/admin/topics', 0, true, true);
  const ready = topics.data !== undefined || Boolean(topics.error);
  const [aliasFor, setAliasFor] = useState<number | null>(null);
  const [aliasName, setAliasName] = useState('');
  const [aliasPeriod, setAliasPeriod] = useState('');
  const [editingPeriod, setEditingPeriod] = useState<ManagedTopic | null>(null);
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

  async function addAlias(event: FormEvent) {
    event.preventDefault();
    const topic = topics.data?.find((item) => item.id === aliasFor);
    if (!topic) return;
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + topic.id + '/aliases', 'POST', { name: aliasName, period: aliasPeriod });
      toast('主题别名已保存');
      setAliasFor(null);
      setAliasName('');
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
      <Header title="主题管理" sub="人工整理相似主题。合并会迁移招募关联，归档会保留历史记录。" />
      <ErrorNote error={error} />
      <LoadState {...topics} retry={topics.refresh} />
      {!topics.loading && !topics.error && !topics.data?.length && <Empty title="目前还没有主题" />}
      <div className="topic-admin-list">
        {topics.data?.map((topic) => (
          <section className="panel topic-admin-card" key={topic.id}>
            <div className="between">
              <div>
                <div className="eyebrow">{topic.category}{topic.period ? ` · ${topic.period}` : ''} · #{topic.id}</div>
                <h2>{topic.name}</h2>
                <TopicBadge topic={topic} /> <Link to={'/topic/' + topic.id}>查看 / 编辑主题资料</Link>
              </div>
              <Badge color={topic.status === 'active' ? 'green' : topic.status === 'archived' ? 'amber' : 'gray'}>
                {topic.status === 'active' ? '使用中' : topic.status === 'archived' ? '已归档' : '已合并'}
              </Badge>
            </div>
            <p className="small muted">关联招募 {topic.post_count} 条{topic.merged_into_id ? ` · 合并至主题 #${topic.merged_into_id}` : ''}</p>
            {!!topic.aliases.length && (
              <div className="topic-aliases">
                <span className="small muted">别名：</span>
                {topic.aliases.map((alias) => <span className="tag" key={alias.id}>{alias.name}{alias.period ? ` · ${alias.period}` : ''}</span>)}
              </div>
            )}
            {topic.status !== 'merged' && (
              <>
                <div className="actions topic-admin-actions">
                  <button className="btn secondary" disabled={busy} onClick={() => {
                    setAliasFor(aliasFor === topic.id ? null : topic.id);
                    setAliasName('');
                    setAliasPeriod(topic.period);
                  }}>添加别名</button>
                  {['课程项目', '学科竞赛'].includes(topic.category) && (
                    <button className="btn secondary" disabled={busy} onClick={() => { setError(''); setEditingPeriod(topic); }}>
                      更正学期 / 届次
                    </button>
                  )}
                  <button className="btn secondary" disabled={busy} onClick={() => {
                    setError('');
                    if (topic.status === 'archived') void archive(topic);
                    else setPendingArchive(topic);
                  }}>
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
                  >合并其他主题至此</button>
                </div>
                {aliasFor === topic.id && (
                  <form className={'topic-alias-form' + (['课程项目', '学科竞赛'].includes(topic.category) ? '' : ' topic-alias-form-simple')} onSubmit={(event) => void addAlias(event)}>
                    <Field label="别名名称">
                      <input maxLength={100} value={aliasName} onChange={(event) => setAliasName(event.target.value)} required />
                    </Field>
                    {['课程项目', '学科竞赛'].includes(topic.category) && (
                      <Field label="学期 / 届次">
                        <TopicPeriodInput value={aliasPeriod} onChange={setAliasPeriod} />
                      </Field>
                    )}
                    <button className="btn" disabled={busy}>保存别名</button>
                  </form>
                )}
              </>
            )}
          </section>
        ))}
      </div>
      {editingPeriod && (
        <Modal title="更正学期 / 届次" onClose={() => { if (!busy) { setError(''); setEditingPeriod(null); } }}>
          <form className="topic-info-form" onSubmit={savePeriod}>
            <p>{editingPeriod.name} · 当前为 {editingPeriod.period}</p>
            <Field label="正确的学期 / 届次"><TopicPeriodInput name="period" defaultValue={editingPeriod.period} /></Field>
            <ErrorNote error={error} />
            <button className="btn" disabled={busy}>保存更正</button>
          </form>
        </Modal>
      )}
      {pendingMerge && (
        <Modal title="合并主题" onClose={() => !busy && setPendingMerge(null)}>
          <p>合并到：{topicLabel(pendingMerge)}。相关招募和别名会迁移到目标主题，原链接会跳转。</p>
          <TopicMergePicker target={pendingMerge} topics={topics.data ?? []} selected={mergeSources} onChange={setMergeSources} busy={busy} />
          {!!mergeSources.length && (
            <ul>
              {topics.data?.filter((topic) => mergeSources.includes(topic.id)).map((topic) => (
                <li key={topic.id}>{topicLabel(topic)} · 迁移 {topic.post_count} 条招募
                  {topic.has_information && ' · 介绍和资料保留在目标页的来源资料中'}</li>
              ))}
            </ul>
          )}
          <ErrorNote error={error} />
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setPendingMerge(null)}>取消</button>
            <button className="btn danger" disabled={busy || !mergeSources.length} onClick={() => void merge()}>{busy ? '处理中…' : '确认合并'}</button>
          </div>
        </Modal>
      )}
      {pendingArchive && (
        <Modal title="归档主题" onClose={() => !busy && setPendingArchive(null)}>
          <p>{topicLabel(pendingArchive)}归档后停止接收新招募，现有资料和 {pendingArchive.active_post_count} 条在招帖仍可查看。</p>
          <ErrorNote error={error} />
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setPendingArchive(null)}>取消</button>
            <button className="btn danger" disabled={busy} onClick={() => void archive(pendingArchive)}>确认归档</button>
          </div>
        </Modal>
      )}
    </LoadingGate>
  );
}
