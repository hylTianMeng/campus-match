import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, useData, write } from '../api';
import { useSession } from '../context';
import type { Draft, Post, PostInput, RoleInput, InformationItem, ResourceItem, TopicSummary } from '../types';
import { Header, Field, ErrorNote, LoadState, LoadingGate, Modal, tagsFrom } from '../components/ui';
import { AttachmentFile } from '../components/AttachmentFile';
import { RestrictionEditor } from '../components/RoleRestrictions';
import { ResourceEditor, resourceError, resourceInput } from '../components/ResourceEditor';
import { topicPeriodPattern, TopicPeriodInput } from '../components/TopicPeriodInput';
const blankRole = (): RoleInput => ({ name: '', capacity: 1, description: '', tags: [] });
const TOPIC_CATEGORIES = ['课程项目', '学科竞赛', '学术科研', '兴趣活动', '公益实践'];
const TOPIC_NAME_LABELS: Record<string, string> = {
  '课程项目': '课程名称 *',
  '学科竞赛': '赛事名称 *',
  '学术科研': '课题 / 科研项目名称 *',
  '兴趣活动': '活动 / 活动系列名称 *',
  '公益实践': '实践项目 / 活动名称 *',
};
const TOPIC_NAME_EXAMPLES: Record<string, string> = {
  '课程项目': '例如：思想道德与法治',
  '学科竞赛': '例如：中国国际大学生创新大赛',
  '学术科研': '例如：校园无障碍环境调研',
  '兴趣活动': '例如：周末摄影活动',
  '公益实践': '例如：社区数字助老实践',
};
const PERIOD_REQUIRED_CATEGORIES = ['课程项目', '学科竞赛'];
const PUBLISH_SECTIONS = [
  ['basic', '基本信息'],
  ['roles', '招募岗位'],
  ['time', '时间、地点与标签'],
  ['extras', '补充信息'],
] as const;
const blankPost = (): PostInput => ({
  title: '',
  category: '',
  topic_id: null,
  topic_name: null,
  topic_period: null,
  description: '',
  place: '',
  deadline: '',
  event_time: '',
  tags: [],
  extras: {},
  attachment_id: null,
  roles: [],
});
function localDate(iso: string) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function RecruitmentAttachment({ id, filename }: { id: number; filename?: string }) {
  const path = `/attachments/${id}`;
  const metadata = useData<{ filename: string }>(filename ? null : path + '/metadata');
  const name = filename || metadata.data?.filename;
  if (!name) return <LoadState loading={metadata.loading} error={metadata.error} />;
  return <AttachmentFile filename={name} url={'/api' + path} />;
}

export function Publish() {
  const options = useData<{ grades: string[]; schools: string[] }>('/role-options');
  const { id } = useParams(),
    [params] = useSearchParams(),
    navigate = useNavigate(),
    { toast } = useSession();
  const [form, setForm] = useState<PostInput>(blankPost),
    [ended, setEnded] = useState(false),
    [endReason, setEndReason] = useState(''),
    [attachmentNames, setAttachmentNames] = useState<Record<number, string>>({}),
    [revision, setRevision] = useState(0),
    [saveStatus, setSaveStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>(
      'idle',
    ),
    [autoError, setAutoError] = useState(''),
    [postTagText, setPostTagText] = useState(''),
    [roleTagTexts, setRoleTagTexts] = useState<string[]>([]),
    [roleKeys, setRoleKeys] = useState<number[]>([]),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(''),
    [confirmNoRoles, setConfirmNoRoles] = useState(false);
  const [topicMode, setTopicMode] = useState<'none' | 'existing' | 'new'>('none');
  const [existingTopicId, setExistingTopicId] = useState<number>();
  const [archivedTopicId, setArchivedTopicId] = useState<number | null>();
  const informationItems = form.extras.items ?? [];
  const recruitmentResources = (informationItems.filter((item) => item.type !== 'text') as ResourceItem[])
    .map((item) => item.filename || !item.attachment_id ? item : { ...item, filename: attachmentNames[item.attachment_id] });
  const textCount = informationItems.length - recruitmentResources.length;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null),
    allowNoRoles = useRef(false);
  const categories = useData<string[]>('/categories');
  const topicCategory = TOPIC_CATEGORIES.includes(form.category) ? form.category : '';
  const topicRequiresPeriod = PERIOD_REQUIRED_CATEGORIES.includes(topicCategory);
  const topicOptions = useData<TopicSummary[]>(
    topicCategory
      ? '/topics?' + new URLSearchParams({ category: topicCategory, for_posting: 'true' })
      : null,
  );
  const edit = Boolean(id);
  const sourceDraft = params.get('draft');
  const requestedCategory = params.get('category') ?? '';
  const requestedTopicId = Number(params.get('topic_id')) || null;
  const nextRoleKey = useRef(0);
  const draftIdRef = useRef<number | undefined>(undefined);
  const latestRevision = useRef(0);
  const savedRevision = useRef(0);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const scope = useRef(0);
  const publishing = useRef(false);
  const originalDeadline = useRef('');
  const originalEventTime = useRef('');
  function loadForm(value: PostInput, loadedDraftId?: number) {
    const extras = { ...value.extras, items: [...(value.extras.items ?? [])] };
    for (const [key, title] of [['activityLink', '活动链接'], ['attachmentLink', '参考附件链接']] as const) {
      if (!extras[key] || extras.items.length >= 20) continue;
      extras.items.push({ type: 'link', title, content: extras[key], attachment_id: null });
      delete extras[key];
    }
    if (value.attachment_id && extras.items.length < 20) {
      extras.items.push({
        type: 'attachment', title: value.attachment_name?.slice(0, 100) || '参考附件', content: '', attachment_id: value.attachment_id,
      });
      value = { ...value, attachment_id: null, attachment_name: '' };
    }
    value = { ...value, extras };
    setForm(value);
    setTopicMode(value.topic_id ? 'existing' : value.topic_name || value.topic_period ? 'new' : 'none');
    setPostTagText(value.tags.join(', '));
    setRoleTagTexts(value.roles.map((role) => role.tags.join(', ')));
    setRoleKeys(value.roles.map(() => nextRoleKey.current++));
    draftIdRef.current = loadedDraftId;
    latestRevision.current = 0;
    savedRevision.current = loadedDraftId ? 0 : -1;
    setRevision(0);
    setSaveStatus('idle');
    setAutoError('');
    setExistingTopicId(undefined);
  }
  useEffect(() => {
    let active = true;
    scope.current++;
    setLoading(true);
    setLoadError('');
    setArchivedTopicId(undefined);
    draftIdRef.current = undefined;
    publishing.current = false;
    const load = async () => {
      try {
        if (id) {
          const p = await api<Post>('/posts/' + id);
          if (active) setAttachmentNames(Object.fromEntries(
            (p.attachments ?? (p.attachment ? [p.attachment] : [])).map((a) => [a.id, a.filename]),
          ));
          if (active) setEnded(p.status === 'ended');
          if (active) setEndReason(p.end_reason ?? '');
          if (active && p.topic_status === 'archived') setArchivedTopicId(p.topic_id);
          originalDeadline.current = p.deadline;
          originalEventTime.current = p.event_time;
          if (active)
            loadForm({
              ...p,
              attachment_id: p.attachment?.id ?? null,
              attachment_name: p.attachment?.filename ?? '',
              deadline: localDate(p.deadline),
              event_time: localDate(p.event_time),
              roles: p.roles.map(({ id, name, capacity, description, tags, grades, schools, accepting, accepted, application_count }) => ({
                id, grades, schools, accepting: accepting ?? true, accepted, application_count,
                name,
                capacity,
                description,
                tags,
              })),
            });
        } else if (sourceDraft) {
          if (active) setEnded(false);
          const drafts = await api<Draft[]>('/drafts');
          const draft = drafts.find((d) => d.id === +sourceDraft);
          if (!draft) throw new Error('草稿不存在');
          const files = new Set((draft.payload.extras?.items ?? [])
            .map((item) => (item as ResourceItem).filename ? null : item.attachment_id)
            .filter((id): id is number => Boolean(id)));
          if (draft.payload.attachment_id) files.add(draft.payload.attachment_id);
          const filenames = await Promise.all([...files].map(async (id) => {
            const metadata = await api<{ filename: string }>('/attachments/' + id + '/metadata').catch(() => undefined);
            return [id, metadata?.filename ?? ''] as const;
          }));
          if (active) {
            setAttachmentNames(Object.fromEntries(filenames));
            loadForm({ ...blankPost(), ...draft.payload }, draft.id);
          }
        } else if (active) {
          setEnded(false);
          loadForm({ ...blankPost(), category: requestedCategory, topic_id: requestedTopicId });
        }
      } catch (e) {
        if (active) setLoadError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [id, sourceDraft, requestedCategory, requestedTopicId]);
  const set = <K extends keyof PostInput>(key: K, value: PostInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    markChanged();
  };
  function markChanged() {
    setExistingTopicId(undefined);
    latestRevision.current++;
    setRevision(latestRevision.current);
    if (!edit) setSaveStatus('pending');
  }
  function setRecruitmentResources(items: ResourceItem[]) {
    setForm((current) => {
      let index = 0;
      const updated: InformationItem[] = [];
      for (const item of current.extras.items ?? []) {
        if (item.type === 'text') updated.push(item);
        else if (index < items.length) updated.push(items[index++]);
      }
      updated.push(...items.slice(index));
      return { ...current, extras: { ...current.extras, items: updated } };
    });
    markChanged();
  }
  function clearTopic(mode: 'none' | 'new' = 'none') {
    setTopicMode(mode);
    set('topic_id', null);
    set('topic_name', null);
    set('topic_period', null);
    set('topic_description', '');
    set('topic_resources', []);
  }
  function selectTopic(id: number, topic?: TopicSummary) {
    setTopicMode('existing');
    set('topic_id', id);
    set('topic_name', topic?.name ?? form.topic_name ?? null);
    set('topic_period', topic?.period ?? form.topic_period ?? null);
    set('topic_description', '');
    set('topic_resources', []);
  }
  const setRole = (index: number, values: Partial<RoleInput>) =>
    set(
      'roles',
      form.roles.map((r, i) => (i === index ? { ...r, ...values } : r)),
    );
  function setItem(index: number, patch: Partial<InformationItem>) {
    set('extras', { ...form.extras, items: (form.extras.items ?? []).map((item, i) => i === index ? { ...item, ...patch } : item) });
  }
  async function uploadFile(file: File) {
    if (file.size > 5 * 1024 * 1024) {
      setError('附件大小不能超过 5 MB');
      return;
    }
    setUploading(true);
    setError('');
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      const uploaded = await write<{ id: number; filename: string }>('/attachments', 'POST', {
        filename: file.name,
        content_base64: encoded,
      });
      setAttachmentNames((names) => ({ ...names, [uploaded.id]: uploaded.filename }));
      setForm((current) => ({
        ...current, attachment_id: uploaded.id, attachment_name: uploaded.filename,
      }));
      markChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }
  function persistDraft(snapshot: PostInput, targetRevision: number) {
    const currentScope = scope.current;
    const operation = saveQueue.current
      .catch(() => {})
      .then(async () => {
        if (currentScope !== scope.current || targetRevision <= savedRevision.current) return;
        setSaveStatus('saving');
        const currentId = draftIdRef.current;
        const saved = await write<{ id: number }>(
          currentId ? '/drafts/' + currentId : '/drafts',
          currentId ? 'PUT' : 'POST',
          { payload: snapshot },
        );
        if (currentScope !== scope.current) return;
        draftIdRef.current = saved.id;
        savedRevision.current = targetRevision;
        setAutoError('');
        setSaveStatus(targetRevision >= latestRevision.current ? 'saved' : 'pending');
      });
    saveQueue.current = operation.catch(() => {});
    return operation.catch((error: Error) => {
      if (currentScope === scope.current) {
        setSaveStatus('error');
        setAutoError(error.message);
      }
      throw error;
    });
  }
  useEffect(() => {
    if (edit || loading || revision === 0) return;
    const timer = window.setTimeout(() => {
      if (!publishing.current) void persistDraft(form, revision).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [edit, form, loading, revision]);
  useEffect(() => {
    if (edit) return;
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (!uploading && latestRevision.current <= Math.max(0, savedRevision.current)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnIfUnsaved);
    return () => window.removeEventListener('beforeunload', warnIfUnsaved);
  }, [edit, uploading]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !edit && (uploading || latestRevision.current > Math.max(0, savedRevision.current)) && (
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    ),
  );
  const leaving = useRef(false);
  const latestDraft = useRef({ form, revision, blocker });
  latestDraft.current = { form, revision, blocker };
  useEffect(() => {
    if (blocker.state !== 'blocked' || uploading || busy || leaving.current) return;
    leaving.current = true;
    setError('');
    async function saveAndLeave() {
      try {
        while (latestRevision.current > Math.max(0, savedRevision.current)) {
          const snapshot = latestDraft.current;
          await persistDraft(snapshot.form, snapshot.revision);
        }
        latestDraft.current.blocker.proceed?.();
      } catch (e) {
        setError((e as Error).message);
        latestDraft.current.blocker.reset?.();
      } finally {
        leaving.current = false;
      }
    }
    void saveAndLeave();
  }, [blocker, uploading, busy, form, revision]);
  async function saveDraft() {
    setBusy(true);
    setError('');
    try {
      await persistDraft(form, revision);
      toast('草稿已保存');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function validateAll(): Record<string, string> {
    const errs: Record<string, string> = {};
    const titleEditable = !edit || !ended;
    const baseEditable = !edit || !ended;
    const rolesEditable = !edit || !ended;
    const deadlineEditable = !edit || !ended || endReason === 'expired';
    if (titleEditable && !form.title.trim()) errs.title = '请填写招募标题';
    if (baseEditable && !form.category) errs.category = '请选择一级分类';
    if (baseEditable && TOPIC_CATEGORIES.includes(form.category)) {
      if (topicMode === 'new' && !form.topic_name?.trim()) errs.topic_name = '请填写主题名称';
      if (topicMode === 'new' && topicRequiresPeriod) {
        const period = (form.topic_period ?? '').normalize('NFKC').replace(/\s+/g, '');
        const semester = new RegExp('^' + topicPeriodPattern + '$').test(period);
        if (topicCategory === '学科竞赛') {
          if (!semester && !/^((?!0000)[0-9]{4}年?|第([1-9][0-9]*|[一二三四五六七八九十百千万两][零〇一二三四五六七八九十百千万两]*)届)$/.test(period))
            errs.topic_period = '请填写赛事届次或年份，例如第十五届、2026年';
        } else if (!semester) errs.topic_period = '请选择年份和学期';
      }
      if (topicMode === 'new') {
        const invalid = resourceError(form.topic_resources ?? []);
        if (invalid) errs.topic_resources = invalid;
      }
    }
    if (!form.description.trim()) errs.description = '请填写招募说明';
    if (rolesEditable)
      form.roles.forEach((r, i) => {
        if (!r.name.trim()) errs[`role-${i}-name`] = '请填写岗位名称';
        if (!r.capacity || r.capacity < 1)
          errs[`role-${i}-capacity`] = '招募人数需为不小于 1 的整数';
      });
    if (deadlineEditable && !form.deadline) errs.deadline = '请填写招募截止时间';
    (form.extras.items ?? []).forEach((item, i) => {
      if (item.type === 'text' && !item.title.trim()) errs[`item-${i}-title`] = '请填写信息标题';
      if (item.type === 'text' && !item.content.trim())
        errs[`item-${i}-content`] = '请填写文字内容';
    });
    const invalid = resourceError(recruitmentResources);
    if (invalid) errs.resources = invalid;
    return errs;
  }
  // 时间合理性是提醒而非拦截：活动开始时间早于截止时间时给出警示，仍允许提交。
  const scheduleEditable = !edit || !ended || endReason === 'expired';
  const timeConflict =
    scheduleEditable &&
    Boolean(form.event_time && form.deadline) &&
    new Date(form.event_time).getTime() < new Date(form.deadline).getTime();
  function focusFirstError(errs: Record<string, string>) {
    const order = ['title', 'category', 'topic', 'topic_name', 'topic_period', 'topic_resources', 'description'];
    form.roles.forEach((_, i) => order.push(`role-${i}-name`, `role-${i}-capacity`));
    order.push('deadline', 'event_time');
    (form.extras.items ?? []).forEach((_, i) =>
      order.push(`item-${i}-title`, `item-${i}-content`),
    );
    order.push('resources');
    const first = order.find((key) => errs[key]);
    if (!first) return;
    window.requestAnimationFrame(() => {
      const field = document.getElementById(`pf-${first}`);
      const input = field?.querySelector<HTMLElement>(
        'input:not(:disabled), select:not(:disabled), textarea:not(:disabled)',
      );
      input?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'center' });
    });
  }
  useEffect(() => {
    setErrors((prev) => {
      if (!Object.keys(prev).length) return prev;
      const fresh = validateAll();
      const kept: Record<string, string> = {};
      for (const key of Object.keys(prev)) if (fresh[key]) kept[key] = fresh[key];
      return kept;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);
  const invalidField = (key: string) => errors[key] ? {
    'aria-invalid': true as const,
    'aria-describedby': `pf-error-${key}`,
  } : {};
  const fieldErr = (key: string) =>
    errors[key] ? (
      <small id={`pf-error-${key}`} className="error" aria-hidden="true">{errors[key]}</small>
    ) : null;
  // 加载期间不先渲染标题，避免标题出现后表单再弹入；超过阈值仍未就绪时才显示骨架。
  if (loading) return <LoadingGate ready={false} />;
  if (loadError) return <ErrorNote error={loadError} />;
  return (
    <div className="publish-page">
      <Header
        title={edit ? '编辑已发布招募' : '发布招募'}
        sub={edit ? undefined : '填写招募信息。编辑内容会自动保存为私有草稿。'}
      >
        {!edit && (
          <Link className="btn secondary" to="/drafts">
            草稿箱
          </Link>
        )}
      </Header>
      {edit && (
        <div className="notice">
          {ended
            ? endReason === 'expired'
              ? '招募已因截止到期结束：延长截止时间并保存，即可重新开放招募；其他信息仍处于锁定状态。'
              : '招募已结束，可修正说明、联系方式和补充资料；岗位、名额和录取结果已锁定。'
            : '时间、地点和岗位变更会通知相关申请者。截止时间只允许延长；有申请记录的岗位可停止接收申请。'}
        </div>
      )}
      <form
        ref={formRef}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (uploading || busy) return;
          setError('');
          const errs = validateAll();
          if (Object.keys(errs).length) {
            setErrors(errs);
            focusFirstError(errs);
            return;
          }
          if (!ended && !form.roles.length && !allowNoRoles.current) {
            setConfirmNoRoles(true);
            return;
          }
          setBusy(true);
          publishing.current = true;
          try {
            if (!edit) await saveQueue.current;
            const {
              title,
              description,
              place,
              tags,
              extras: draftExtras,
              attachment_id,
              attachment_name: _attachmentName,
              ...rest
            } = form;
            const extras = {
              ...draftExtras,
              items: informationItems.map(({ title, type, content, attachment_id }) => ({ title, type, content, attachment_id })),
            };
            const body = edit
              ? {
                  title,
                  description,
                  place,
                  tags,
                  extras,
                  attachment_id,
                  ...(!ended
                    ? {
                        category: form.category,
                        topic_id: form.topic_id ?? null,
                        topic_name: topicMode === 'new' ? form.topic_name?.trim() || null : null,
                        topic_period: topicMode === 'new' ? form.topic_period?.trim() || null : null,
                        topic_description: topicMode === 'new' ? form.topic_description ?? '' : '',
                        topic_resources: topicMode === 'new' ? resourceInput(form.topic_resources ?? []) : [],
                        event_time: form.event_time === localDate(originalEventTime.current) ? originalEventTime.current : (form.event_time ? new Date(form.event_time).toISOString() : ''),
                        deadline: form.deadline === localDate(originalDeadline.current) ? originalDeadline.current : new Date(form.deadline).toISOString(),
                        roles: form.roles.map(({ id, name, capacity, description, tags, grades, schools, accepting }) => ({ id, name, capacity, description, tags, grades, schools, accepting: accepting ?? true })),
                      }
                    : endReason === 'expired' && form.deadline !== localDate(originalDeadline.current)
                      ? { deadline: new Date(form.deadline).toISOString() }
                      : {}),
                }
              : {
                  ...rest,
                  title,
                  description,
                  place,
                  tags,
                  extras,
                  attachment_id,
                  topic_id: form.topic_id ?? null,
                  topic_name: topicMode === 'new' ? form.topic_name?.trim() || null : null,
                  topic_period: topicMode === 'new' ? form.topic_period?.trim() || null : null,
                  topic_description: topicMode === 'new' ? form.topic_description ?? '' : '',
                  topic_resources: topicMode === 'new' ? resourceInput(form.topic_resources ?? []) : [],
                  deadline: new Date(form.deadline).toISOString(),
                  event_time: form.event_time ? new Date(form.event_time).toISOString() : '',
                  draft_id: draftIdRef.current,
                };
            const p = await write<Post>(
              edit ? '/posts/' + id : '/posts',
              edit ? 'PATCH' : 'POST',
              body,
            );
            savedRevision.current = latestRevision.current;
            toast(edit ? '招募已保存' : '招募已发布');
            navigate('/detail/' + p.id);
          } catch (e) {
            setError((e as Error).message);
            if (e instanceof ApiError && e.status === 409) {
              setExistingTopicId((e.detail as { topic_id?: number } | undefined)?.topic_id);
            }
            publishing.current = false;
            allowNoRoles.current = false;
            if (!edit && revision > savedRevision.current)
              void persistDraft(form, revision).catch(() => {});
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="columns publish-columns">
          <nav className="panel publish-nav" aria-label="表单分区">
            <h2>表单分区</h2>
            {PUBLISH_SECTIONS.map(([section, name]) => (
              <button type="button" key={section} onClick={() => {
                const heading = document.getElementById(`pf-heading-${section}`);
                heading?.focus({ preventScroll: true });
                heading?.scrollIntoView({ block: 'start' });
              }}>
                {name}
              </button>
            ))}
          </nav>
          <div className="publish-sections">
            <section className="panel publish-section" aria-labelledby="pf-heading-basic">
              <div className="publish-section-heading">
                <h2 id="pf-heading-basic" tabIndex={-1}>{PUBLISH_SECTIONS[0][1]}</h2>
                <span className="small muted">带 * 为必填</span>
              </div>
              <Field label="招募标题 *" id="pf-title">
                <input
                  required
                  disabled={ended}
                  maxLength={160}
                  {...invalidField('title')}
                  value={form.title}
                  onChange={(e) => set('title', e.target.value)}
                />
                {fieldErr('title')}
              </Field>
              <div className="formgrid publish-classification">
                <Field label="一级分类 *" id="pf-category">
                  <select
                    required
                    disabled={ended || uploading}
                    {...invalidField('category')}
                    value={form.category}
                    onChange={(e) => {
                      set('category', e.target.value);
                      clearTopic();
                    }}
                  >
                    <option value="">请选择分类</option>
                    {categories.data?.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  {fieldErr('category')}
                </Field>
                {!ended && topicCategory && (
                  <>
                    <Field label="主题（选填）" id="pf-topic">
                      <select
                        {...invalidField('topic')}
                        disabled={topicOptions.loading || uploading}
                        value={topicMode === 'new' ? 'new' : form.topic_id ? String(form.topic_id) : ''}
                        onChange={(e) => {
                          if (e.target.value === 'new') {
                            clearTopic('new');
                          } else if (e.target.value) {
                            const selected = topicOptions.data?.find((item) => item.id === Number(e.target.value));
                            if (selected) selectTopic(selected.id, selected);
                          } else {
                            clearTopic();
                          }
                        }}
                      >
                        <option value="">暂不关联主题</option>
                        {form.topic_id && !topicOptions.data?.some((item) => item.id === form.topic_id) && (
                        <option value={form.topic_id}>{form.topic_name || `主题 #${form.topic_id}`}{form.topic_period ? ` · ${form.topic_period}` : ''}{form.topic_id === archivedTopicId ? '（已归档）' : ''}</option>
                        )}
                        {topicOptions.data?.map((item) => (
                          <option key={item.id} value={item.id}>{item.name}{item.period ? ' · ' + item.period : ''}{item.certification === 'platform' ? ' ✓ 平台认证' : item.certification === 'organizer' ? ' ✓ 官方认证' : ''}</option>
                        ))}
                        <option value="new">＋ 创建新主题</option>
                      </select>
                      {fieldErr('topic')}
                    </Field>
                    {(topicOptions.loading || topicOptions.error) && (
                      <div className="wide">
                        <LoadState loading={topicOptions.loading} error={topicOptions.error} retry={topicOptions.refresh} />
                      </div>
                    )}
                    {topicMode === 'new' && (
                      <div className={'formgrid wide publish-topic-editor' + (topicRequiresPeriod ? '' : ' topic-name-only-form')}>
                        <Field label={TOPIC_NAME_LABELS[topicCategory]} id="pf-topic_name">
                          <input
                            {...invalidField('topic_name')}
                            maxLength={100}
                            value={form.topic_name ?? ''}
                            onChange={(e) => {
                              setTopicMode('new');
                              set('topic_name', e.target.value);
                            }}
                            placeholder={TOPIC_NAME_EXAMPLES[topicCategory]}
                          />
                          {fieldErr('topic_name')}
                        </Field>
                        {topicRequiresPeriod && (
                          <Field label={topicCategory === '课程项目' ? '学期 *' : '届次 / 年份 *'} id="pf-topic_period">
                            <TopicPeriodInput category={topicCategory}
                              {...invalidField('topic_period')}
                              value={form.topic_period ?? ''}
                              onChange={(period) => {
                                setTopicMode('new');
                                set('topic_period', period);
                              }}
                            />
                            {fieldErr('topic_period')}
                          </Field>
                        )}
                        <div className="wide">
                          <Field label="主题介绍（选填）">
                            <textarea value={form.topic_description ?? ''} maxLength={10000} onChange={e => set('topic_description', e.target.value)} />
                          </Field>
                        </div>
                        <div className="wide publish-resources" id="pf-topic_resources">
                          <h3>主题资料（选填）</h3>
                          <ResourceEditor purpose="topic" value={form.topic_resources ?? []}
                            onChange={(items) => set('topic_resources', items)} busy={busy || uploading} onUploading={setUploading} />
                          {fieldErr('topic_resources')}
                        </div>
                      </div>
                    )}
                    <p className="small muted wide publish-field-note">关联后，这条招募会显示在对应的主题页面。</p>
                  </>
                )}
                {categories.error && <div className="wide"><ErrorNote error={categories.error} /></div>}
              </div>
              {ended && form.topic_name && (
                <p className="small muted">主题：{form.topic_name}{form.topic_period ? ` · ${form.topic_period}` : ''}</p>
              )}
              <Field label="招募说明 *" id="pf-description">
                <textarea
                  required
                  rows={6}
                  maxLength={20000}
                  {...invalidField('description')}
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)}
                  placeholder="介绍目标、协作方式与投入期待"
                />
                {fieldErr('description')}
              </Field>
              <Field label="招募者联系方式（选填）">
                <input
                  aria-describedby="pf-contact-hint"
                  value={form.extras.contact ?? ''}
                  onChange={(e) => set('extras', { ...form.extras, contact: e.target.value })}
                />
                <small className="muted" id="pf-contact-hint" aria-hidden="true">填写后会在公开招募详情中展示，访客也可查看。</small>
              </Field>
            </section>
            <section className="panel publish-section" id="role-section" aria-labelledby="pf-heading-roles">
              <div className="publish-section-heading">
                <h2 id="pf-heading-roles" tabIndex={-1}>{PUBLISH_SECTIONS[1][1]}</h2>
              </div>
              {form.roles.map((r, i) => (
                <div className="roleform publish-role" key={roleKeys[i]}>
                  <div className="between publish-item-heading">
                    <h3>岗位 {i + 1}</h3>
                    {!ended && !r.application_count && (
                      <button
                        className="link publish-remove"
                        type="button"
                        onClick={() => {
                          setRoleKeys((keys) => keys.filter((_, j) => i !== j));
                          setRoleTagTexts((texts) => texts.filter((_, j) => i !== j));
                          set(
                            'roles',
                            form.roles.filter((_, j) => i !== j),
                          );
                        }}
                      >
                        删除岗位
                      </button>
                    )}
                  </div>
                  <div className="formgrid publish-role-fields">
                    <Field label="岗位名称 *" id={`pf-role-${i}-name`}>
                      <input
                        required
                        disabled={ended}
                        {...invalidField(`role-${i}-name`)}
                        value={r.name}
                        onChange={(e) => setRole(i, { name: e.target.value })}
                      />
                      {fieldErr(`role-${i}-name`)}
                    </Field>
                    <Field label="招募人数 *" id={`pf-role-${i}-capacity`}>
                      <input
                        required
                        disabled={ended}
                        type="number"
                        min={Math.max(1, r.accepted ?? 0)}
                        max={100}
                        {...invalidField(`role-${i}-capacity`)}
                        value={r.capacity}
                        onChange={(e) => setRole(i, { capacity: Number(e.target.value) })}
                      />
                      {fieldErr(`role-${i}-capacity`)}
                    </Field>
                    <Field label="技能标签">
                      <input
                        disabled={ended}
                        placeholder="例如：访谈、数据分析"
                        value={roleTagTexts[i] ?? ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          setRoleTagTexts((texts) =>
                            texts.map((text, j) => (j === i ? value : text)),
                          );
                          setRole(i, { tags: tagsFrom(value) });
                        }}
                      />
                    </Field>
                    <div className="wide">
                      <Field label="岗位描述">
                        <textarea
                          disabled={ended}
                          value={r.description}
                          onChange={(e) => setRole(i, { description: e.target.value })}
                        />
                      </Field>
                    </div>
                  </div>
                  <LoadState {...options} retry={options.refresh} />
                  {options.data && <RestrictionEditor role={r} options={options.data} disabled={ended} update={(patch) => setRole(i, patch)} />}
                  <label className="small publish-accepting">
                    <input type="checkbox" disabled={ended} checked={r.accepting ?? true} onChange={(e) => setRole(i, { accepting: e.target.checked })} />
                    <span>接收新申请</span>
                  </label>
                  {!!r.application_count && <p className="small muted">已有 {r.application_count} 条申请记录，已录取 {r.accepted} 人；可停止接收新申请，保留已有记录。</p>}
                </div>
              ))}
              {!ended && (
                <div className="roleform add-role">
                  {!form.roles.length && <p className="muted small">设置岗位后，队友可以按岗位提交申请。</p>}
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => {
                      setRoleKeys((keys) => [...keys, nextRoleKey.current++]);
                      setRoleTagTexts((texts) => [...texts, '']);
                      set('roles', [...form.roles, blankRole()]);
                    }}
                  >
                    <span aria-hidden="true">＋</span> 新增岗位
                  </button>
                </div>
              )}
            </section>
            <section className="panel publish-section" aria-labelledby="pf-heading-time">
              <div className="publish-section-heading">
                <h2 id="pf-heading-time" tabIndex={-1}>{PUBLISH_SECTIONS[2][1]}</h2>
              </div>
              <div className="formgrid">
                <Field label="招募截止时间 *" id="pf-deadline">
                  <input
                    required
                    disabled={ended && endReason !== 'expired'}
                    type="datetime-local"
                    {...invalidField('deadline')}
                    value={form.deadline}
                    onChange={(e) => set('deadline', e.target.value)}
                  />
                  {fieldErr('deadline')}
                </Field>
                <Field label="活动时间（选填）" id="pf-event_time">
                  <input
                    disabled={ended}
                    type="datetime-local"
                    {...invalidField('event_time')}
                    value={form.event_time}
                    onChange={(e) => set('event_time', e.target.value)}
                  />
                  {fieldErr('event_time')}
                </Field>
                <Field label="活动地点（选填）">
                  <input disabled={ended} value={form.place} onChange={(e) => set('place', e.target.value)} />
                </Field>
                <Field label="招募小标签（选填）">
                  <input
                    value={postTagText}
                    disabled={ended}
                    aria-describedby="pf-tags-hint"
                    placeholder="例如：零基础友好，周末活动"
                    onChange={(e) => {
                      setPostTagText(e.target.value);
                      set('tags', tagsFrom(e.target.value));
                    }}
                  />
                  <small id="pf-tags-hint" className="muted" aria-hidden="true">用逗号分隔。标签会显示在招募卡片上，也可用于搜索。</small>
                </Field>
              </div>
              {timeConflict && (
                <div className="notice warn" role="alert">
                  出现活动开始时间早于招募截止时间的不合理情况，请再次确认。
                </div>
              )}
              {!!form.tags.length && (
                <div className="tags" aria-label="已添加的招募小标签">
                  {form.tags.map((tag) => (
                    <button
                      className="tag tag-button"
                      type="button"
                      disabled={ended}
                      key={tag}
                      aria-label={`移除标签 ${tag}`}
                      onClick={() => {
                        const next = form.tags.filter((value) => value !== tag);
                        setPostTagText(next.join(', '));
                        set('tags', next);
                      }}
                    >
                      {tag} ×
                    </button>
                  ))}
                </div>
              )}
            </section>
            <section className="panel publish-section" aria-labelledby="pf-heading-extras">
              <div className="publish-section-heading">
                <h2 id="pf-heading-extras" tabIndex={-1}>{PUBLISH_SECTIONS[3][1]}</h2>
                <span className="small muted">选填</span>
              </div>
              <div className="publish-extra-text">
                {informationItems.map((item, index) => item.type === 'text' && (
                  <div className="roleform" key={index}>
                    <div className="between publish-item-heading">
                      <h3>文字说明</h3>
                      <button type="button" className="link publish-remove" disabled={uploading || busy} onClick={() => set('extras', {
                        ...form.extras, items: informationItems.filter((_, i) => i !== index),
                      })}>移除</button>
                    </div>
                    <Field label="说明标题 *" id={'pf-item-' + index + '-title'}>
                      <input required maxLength={100} disabled={uploading || busy}
                        {...invalidField('item-' + index + '-title')} value={item.title}
                        onChange={(e) => setItem(index, { title: e.target.value })} />
                      {fieldErr('item-' + index + '-title')}
                    </Field>
                    <Field label="文字内容 *" id={'pf-item-' + index + '-content'}>
                      <textarea required maxLength={5000} disabled={uploading || busy}
                        {...invalidField('item-' + index + '-content')} value={item.content}
                        onChange={(e) => setItem(index, { content: e.target.value })} />
                      {fieldErr('item-' + index + '-content')}
                    </Field>
                  </div>
                ))}
                <button type="button" className="btn secondary" disabled={uploading || busy || informationItems.length >= 20}
                  onClick={() => set('extras', { ...form.extras, items: [...informationItems, { title: '', type: 'text', content: '', attachment_id: null }] })}>
                  <span aria-hidden="true">＋</span> 添加文字说明
                </button>
              </div>
              <div className="publish-resources" id="pf-resources">
                <h3>网页与附件</h3>
                <ResourceEditor purpose="recruitment" value={recruitmentResources} maxItems={Math.min(10, 20 - textCount)}
                  onChange={setRecruitmentResources} busy={busy || uploading} onUploading={setUploading} />
                {fieldErr('resources')}
              </div>
              {(Object.entries(form.extras).some(([key, value]) => key !== 'items' && key !== 'contact' && Boolean(value)) || form.attachment_id) && <div>
              {(
                [
                  ['eventIntro', '赛事 / 活动介绍'],
                  ['mentor', '导师介绍'],
                  ['outcome', '预期成果'],
                  ['attachmentInfo', '参考资料 / 附件说明'],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={label}>
                  <textarea
                    value={form.extras[key] ?? ''}
                    onChange={(e) => set('extras', { ...form.extras, [key]: e.target.value })}
                  />
                </Field>
              ))}
              {(
                [
                  ['activityLink', '活动链接'],
                  ['attachmentLink', '参考附件链接'],
                ] as const
              ).filter(([key]) => Boolean(form.extras[key])).map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    type="url"
                    value={form.extras[key] ?? ''}
                    onChange={(e) => set('extras', { ...form.extras, [key]: e.target.value })}
                    placeholder="https://"
                  />
                </Field>
              ))}
              {form.attachment_id && <Field label="更换旧附件">
                <input
                  type="file"
                  accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
                  disabled={uploading || busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void uploadFile(file);
                    e.target.value = '';
                  }}
                />
              </Field>}
              {uploading && (
                <p className="small" role="status">
                  附件上传中…
                </p>
              )}
              {form.attachment_id && (
                <div className="actions">
                  <RecruitmentAttachment
                    key={form.attachment_id}
                    id={form.attachment_id}
                    filename={attachmentNames[form.attachment_id]}
                  />
                  <button
                    type="button"
                    className="link"
                    disabled={uploading || busy}
                    onClick={() => {
                      set('attachment_id', null);
                      setForm((current) => ({ ...current, attachment_name: '' }));
                    }}
                  >
                    移除附件
                  </button>
                </div>
              )}
              </div>}
            </section>
          </div>
        </div>
        <div className="publish-footer">
          <ErrorNote error={error} />
          {existingTopicId && (
            <button type="button" className="btn secondary" onClick={() => {
              selectTopic(existingTopicId, topicOptions.data?.find((item) => item.id === existingTopicId));
              setError('');
            }}>改用已有主题</button>
          )}
          <div className="footbar">
            <span className={'small ' + (saveStatus === 'error' ? 'error' : 'muted')} role="status">
              {edit
                ? '保留原发布时间'
                : `草稿仅自己可见 · ${
                    saveStatus === 'saving'
                      ? '自动保存中…'
                      : saveStatus === 'saved'
                        ? '已自动保存'
                        : saveStatus === 'error'
                          ? `自动保存失败：${autoError}`
                          : saveStatus === 'pending'
                            ? '等待自动保存…'
                            : '修改后自动保存'
                  }`}
            </span>
            <div className="actions">
              <Link className="btn ghost" to="/posts">
                返回
              </Link>
              {!edit && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy || uploading}
                  onClick={saveDraft}
                >
                  手动保存草稿
                </button>
              )}
              <button className="btn" disabled={busy || uploading}>
                {busy ? '保存中…' : edit ? '保存修改' : '正式发布招募'}
              </button>
            </div>
          </div>
        </div>
      </form>
      {confirmNoRoles && (
        <Modal title={edit ? '确认保存' : '确认发布'} onClose={() => setConfirmNoRoles(false)}>
          <p style={{ margin: '12px 0' }}>
            {edit ? '本次保存后招募将不包含任何岗位，确认保存吗？' : '当前招募未设置岗位，确认发布吗？'}
          </p>
          <p className="small muted">
            未设置岗位的招募无法接收申请（适合通知、问卷类内容），之后可在编辑中补充岗位。
            {edit && ' 已有的申请记录会保留，不受影响。'}
          </p>
          <div className="actions" style={{ marginTop: 20 }}>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setConfirmNoRoles(false);
                document
                  .getElementById('role-section')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            >
              前往设置岗位
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || uploading}
              onClick={() => {
                allowNoRoles.current = true;
                setConfirmNoRoles(false);
                formRef.current?.requestSubmit();
              }}
            >
              {edit ? '确定保存' : '确定发布'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
