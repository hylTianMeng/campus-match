import { useState, type FormEvent } from 'react';
import { useSession } from '../context';
import { write } from '../api';
import type { ManagedTopic } from '../pages/TopicManager';
import type { TopicAdminEditInput } from '../types';
import { TopicPeriodInput } from './TopicPeriodInput';
import { ErrorNote, Field, Modal } from './ui';

const PERIOD_CATEGORIES = ['课程项目', '学科竞赛'];
const CATEGORIES = ['学科竞赛', '课程项目', '学术科研', '兴趣活动', '公益实践'];

export function TopicAdminEdit({
  topic,
  onClose,
  onSaved,
}: {
  topic: ManagedTopic;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useSession();
  const [name, setName] = useState(topic.name);
  const [category, setCategory] = useState(topic.category);
  const [period, setPeriod] = useState('');
  const [description, setDescription] = useState(topic.description);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsPeriod = PERIOD_CATEGORIES.includes(category) && category !== topic.category;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (needsPeriod && !period) {
      setError('切换到该分类需要填写学期或届次');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body: TopicAdminEditInput = { name, category, description };
      if (needsPeriod) body.period = period;
      await write('/admin/topics/' + topic.id + '/edit', 'PATCH', body);
      toast('主题已更新');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal fixedHeader title="编辑主题" onClose={() => !busy && onClose()}>
      <form className="topic-info-form" onSubmit={submit}>
        <p className="notice">
          名称与分类由管理员更正；更正名称不改变招募关联。官方主题的分类/名称更正不影响其负责组织。
        </p>
        <Field label="主题名称 *">
          <input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="分类 *">
          <select value={category} onChange={(event) => { setCategory(event.target.value); setPeriod(''); }}>
            {CATEGORIES.map((item) => <option key={item}>{item}</option>)}
          </select>
        </Field>
        {needsPeriod && (
          <Field label={category === '学科竞赛' ? '届次 / 年份 *' : '学期 *'}>
            <TopicPeriodInput key={category} category={category} value={period} onChange={setPeriod} />
          </Field>
        )}
        <Field label="主题介绍">
          <textarea maxLength={10000} rows={6} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>{busy ? '保存中…' : '保存'}</button>
      </form>
    </Modal>
  );
}
