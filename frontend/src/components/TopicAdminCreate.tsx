import { useState, type FormEvent } from 'react';
import { useSession } from '../context';
import { write } from '../api';
import { TopicPeriodInput } from './TopicPeriodInput';
import { ErrorNote, Field, Modal } from './ui';

const PERIOD_CATEGORIES = ['课程项目', '学科竞赛'];
const CATEGORIES = ['学科竞赛', '课程项目', '学术科研', '兴趣活动', '公益实践'];

export function TopicAdminCreate({ onClose, onSaved }: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useSession();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('课程项目');
  const [period, setPeriod] = useState('');
  const [description, setDescription] = useState('');
  const [officialUrl, setOfficialUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsPeriod = PERIOD_CATEGORIES.includes(category);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (needsPeriod && !period) {
      setError('该分类需要填写学期或届次');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await write('/admin/topics', 'POST', {
        name,
        category,
        period: needsPeriod ? period : '',
        description,
        official_url: officialUrl,
      });
      toast('平台主题已创建');
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="创建平台主题" onClose={() => !busy && onClose()}>
      <form className="topic-info-form" onSubmit={submit}>
        <p className="notice">创建的主题将直接设为平台认证主题。</p>
        <Field label="分类 *">
          <select value={category} onChange={(event) => { setCategory(event.target.value); setPeriod(''); }}>
            {CATEGORIES.map((item) => <option key={item}>{item}</option>)}
          </select>
        </Field>
        <Field label="主题名称 *">
          <input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {needsPeriod && (
          <Field label={category === '学科竞赛' ? '届次 / 年份 *' : '学期 *'}>
            <TopicPeriodInput key={category} category={category} value={period} onChange={setPeriod} />
          </Field>
        )}
        <Field label="主题介绍">
          <textarea maxLength={10000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <Field label="官方来源链接">
          <input maxLength={1000} type="url" value={officialUrl} onChange={(event) => setOfficialUrl(event.target.value)} placeholder="https://…" />
        </Field>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>{busy ? '创建中…' : '创建主题'}</button>
      </form>
    </Modal>
  );
}
