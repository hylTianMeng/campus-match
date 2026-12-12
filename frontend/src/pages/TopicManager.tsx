import { useState, type FormEvent } from 'react';
import { useData, write } from '../api';
import { useSession } from '../context';
import type { TopicSummary } from '../types';
import { Badge, Empty, ErrorNote, Field, Header, LoadState, Modal } from '../components/ui';

interface ManagedTopic extends TopicSummary {
  post_count: number;
  aliases: { id: number; name: string; period: string }[];
}

function topicLabel(topic: Pick<TopicSummary, 'name' | 'period'>) {
  return `${topic.name}${topic.period ? ` · ${topic.period}` : ''}`;
}

export function TopicManager() {
  const { toast } = useSession();
  const topics = useData<ManagedTopic[]>('/admin/topics');
  const [aliasFor, setAliasFor] = useState<number | null>(null);
  const [aliasName, setAliasName] = useState('');
  const [aliasPeriod, setAliasPeriod] = useState('');
  const [mergeTargets, setMergeTargets] = useState<Record<number, number>>({});
  const [pendingMerge, setPendingMerge] = useState<{ source: ManagedTopic; target: ManagedTopic } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function archive(topic: ManagedTopic) {
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + topic.id, 'PATCH', { archived: topic.status !== 'archived' });
      toast(topic.status === 'archived' ? '主题已恢复' : '主题已归档');
      topics.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addAlias(event: FormEvent) {
    event.preventDefault();
    if (aliasFor === null) return;
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + aliasFor + '/aliases', 'POST', { name: aliasName, period: aliasPeriod });
      toast('主题别名已保存');
      setAliasFor(null);
      setAliasName('');
      setAliasPeriod('');
      topics.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function merge() {
    if (!pendingMerge) return;
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics/' + pendingMerge.source.id + '/merge', 'POST', {
        target_topic_id: pendingMerge.target.id,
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
    <>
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
                    setAliasPeriod('');
                  }}>添加别名</button>
                  <button className="btn secondary" disabled={busy} onClick={() => void archive(topic)}>
                    {topic.status === 'archived' ? '恢复使用' : '归档主题'}
                  </button>
                  <select
                    aria-label={`合并主题 ${topic.name} 的目标`}
                    value={mergeTargets[topic.id] ?? ''}
                    disabled={busy || topic.status !== 'active'}
                    onChange={(event) => setMergeTargets((values) => ({ ...values, [topic.id]: Number(event.target.value) }))}
                  >
                    <option value="">选择合并目标</option>
                    {topics.data?.filter((target) => target.id !== topic.id && target.category === topic.category && target.status === 'active').map((target) => (
                      <option key={target.id} value={target.id}>{topicLabel(target)}</option>
                    ))}
                  </select>
                  <button
                    className="btn danger"
                    disabled={busy || topic.status !== 'active' || !mergeTargets[topic.id]}
                    onClick={() => {
                      const target = topics.data?.find((item) => item.id === mergeTargets[topic.id]);
                      if (target) setPendingMerge({ source: topic, target });
                    }}
                  >合并主题</button>
                </div>
                {aliasFor === topic.id && (
                  <form className={'topic-alias-form' + (['课程项目', '学科竞赛'].includes(topic.category) ? '' : ' topic-alias-form-simple')} onSubmit={(event) => void addAlias(event)}>
                    <Field label="别名名称">
                      <input maxLength={100} value={aliasName} onChange={(event) => setAliasName(event.target.value)} required />
                    </Field>
                    {['课程项目', '学科竞赛'].includes(topic.category) && (
                      <Field label="学期 / 届次">
                        <input maxLength={60} value={aliasPeriod} onChange={(event) => setAliasPeriod(event.target.value)} required />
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
      {pendingMerge && (
        <Modal title="合并主题" onClose={() => !busy && setPendingMerge(null)}>
          <p>将「{topicLabel(pendingMerge.source)}」合并到「{topicLabel(pendingMerge.target)}」。相关招募和别名会迁移到目标主题，原主题保留合并记录。</p>
          <div className="actions">
            <button className="btn secondary" disabled={busy} onClick={() => setPendingMerge(null)}>取消</button>
            <button className="btn danger" disabled={busy} onClick={() => void merge()}>{busy ? '处理中…' : '确认合并'}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
