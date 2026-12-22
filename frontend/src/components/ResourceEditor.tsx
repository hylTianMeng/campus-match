import { useEffect, useId, useRef, useState } from 'react';
import { useData, write } from '../api';
import type { ResourceItem } from '../types';
import { ErrorNote, Field } from './ui';
import { AttachmentFile } from './AttachmentFile';

type ProfileResourceCategory = 'link' | 'image' | 'document';
type ProfileResourceDraft = ResourceItem & { draftCategory?: ProfileResourceCategory };

const PROFILE_RESOURCE_CATEGORIES: {
  key: ProfileResourceCategory;
  title: string;
  limit: number;
  description: string;
  addLabel: string;
}[] = [
  { key: 'link', title: '网页链接', limit: 3, description: '个人主页、代码仓库或作品集', addLabel: '添加网页链接' },
  { key: 'image', title: '图片作品', limit: 4, description: 'PNG、JPG、JPEG 图片', addLabel: '添加图片作品' },
  { key: 'document', title: '文档资料', limit: 3, description: 'PDF、DOCX、TXT 文件', addLabel: '添加文档资料' },
];
const PROFILE_RESOURCE_TOTAL_LIMIT = PROFILE_RESOURCE_CATEGORIES.reduce(
  (total, category) => total + category.limit,
  0,
);

function categoryOf(item: ProfileResourceDraft): ProfileResourceCategory {
  if (item.type === 'link') return 'link';
  if (/\.(png|jpe?g)$/i.test(item.filename ?? '')) return 'image';
  return item.draftCategory ?? 'document';
}

export function resourceError(items: ResourceItem[]) {
  for (const item of items) {
    if (!item.title.trim()) return '请填写每项资料的标题';
    if (item.type === 'attachment' && !item.attachment_id) return '请为资料选择并上传文件';
    if (item.type === 'link') {
      try {
        const url = new URL(item.content);
        if (['http:', 'https:'].includes(url.protocol) && /^https?:\/\//i.test(item.content.trim())) continue;
      } catch {
        // Invalid URLs use the same message as unsupported protocols.
      }
      return '请填写完整的 HTTP 或 HTTPS 网页地址';
    }
  }
  return '';
}

export function resourceInput(items: ResourceItem[]) {
  return items.map(({ title, type, content, attachment_id }) => ({ title, type, content, attachment_id }));
}

const attachmentPaths = {
  profile: '/auth/me/attachments',
  application: '/application-attachments',
  topic: '/topic-attachments',
  recruitment: '/attachments',
};

function ResourcePreview({ path, item }: { path: string; item: ResourceItem }) {
  const url = `${path}/${item.attachment_id}`;
  const metadata = useData<{ filename: string }>(!item.filename && path === '/attachments' ? url + '/metadata' : null);
  if (metadata.loading && !item.filename) return <p className="small muted">正在读取附件…</p>;
  return <AttachmentFile filename={item.filename || metadata.data?.filename || '附件'} url={'/api' + url} />;
}

export function ResourceEditor({
  purpose,
  value,
  onChange,
  busy,
  onUploading,
  maxItems,
  compact = false,
}: {
  purpose: keyof typeof attachmentPaths;
  value: ResourceItem[];
  onChange: (items: ResourceItem[]) => void;
  busy: boolean;
  onUploading: (uploading: boolean) => void;
  maxItems?: number;
  compact?: boolean;
}) {
  const editorId = useId();
  const compactRoot = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const totalLimit = maxItems ?? PROFILE_RESOURCE_TOTAL_LIMIT;
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [activeProfileCategory, setActiveProfileCategory] = useState<ProfileResourceCategory>('link');
  useEffect(() => {
    if (!compact || busy || uploading || pendingFocus.current === null) return;
    const item = compactRoot.current?.querySelector<HTMLElement>(`[data-resource-index="${pendingFocus.current}"]`);
    const input = item?.querySelector<HTMLInputElement>('input');
    if (!input || input.disabled) return;
    pendingFocus.current = null;
    input.focus({ preventScroll: true });
    item?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [value, busy, uploading, compact]);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function update(index: number, patch: Partial<ProfileResourceDraft>) {
    onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }
  async function upload(file: File, index: number, category?: ProfileResourceCategory) {
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (category === 'image' && !['png', 'jpg', 'jpeg'].includes(extension ?? '')) {
      setError('图片作品仅支持 PNG、JPG 或 JPEG 格式');
      return;
    }
    if (category === 'document' && !['pdf', 'docx', 'txt'].includes(extension ?? '')) {
      setError('文档资料仅支持 PDF、DOCX 或 TXT 格式');
      return;
    }
    if (!file.size || file.size > 5 * 1024 * 1024) {
      setError('附件不能为空，且大小不能超过 5 MB');
      return;
    }
    setUploading(true);
    onUploading(true);
    setError('');
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      if (!active.current) return;
      const uploaded = await write<{ id: number; filename: string }>(
        attachmentPaths[purpose],
        'POST',
        {
          filename: file.name,
          content_base64: encoded,
        },
      );
      if (active.current) {
        if (index < 0) { pendingFocus.current = value.length; onChange([...value, { title: file.name.slice(0, 100), type: 'attachment', content: '', attachment_id: uploaded.id, filename: uploaded.filename }]); }
        else update(index, { attachment_id: uploaded.id, filename: uploaded.filename });
      }
    } catch (e) {
      if (active.current) setError((e as Error).message);
    } finally {
      if (active.current) {
        setUploading(false);
        onUploading(false);
      }
    }
  }

  function renderProfileEditor() {
    const resources = value as ProfileResourceDraft[];
    const activeCategory = PROFILE_RESOURCE_CATEGORIES.find(
      (category) => category.key === activeProfileCategory,
    )!;
    const entries = resources
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => categoryOf(item) === activeCategory.key);
    const overLimit = entries.length > activeCategory.limit;
    return (
      <>
        <div className="profile-resource-header">
          <p className="small muted profile-resource-intro">
            {purpose === 'profile'
              ? '网页链接、图片作品和文档资料分项管理。新增或移除资料后，请保存以更新对外主页。'
              : '上传后可预览，保存后对外展示。'}
          </p>
          <span className="profile-resource-total">已使用 {resources.length} / {totalLimit} 项</span>
        </div>
        <fieldset disabled={busy || uploading} className="profile-resource-categories">
          <div className="profile-resource-tabs" role="tablist" aria-label="资料类别">
            {PROFILE_RESOURCE_CATEGORIES.map((category) => {
              const count = resources.filter((item) => categoryOf(item as ProfileResourceDraft) === category.key).length;
              return (
                <button
                  type="button"
                  role="tab"
                  id={`${editorId}-tab-${category.key}`}
                  aria-controls={`${editorId}-panel-${category.key}`}
                  aria-selected={activeProfileCategory === category.key}
                  className={activeProfileCategory === category.key ? 'active' : ''}
                  key={category.key}
                  onClick={() => setActiveProfileCategory(category.key)}
                >
                  {category.title}<span>{count} / {category.limit}</span>
                </button>
              );
            })}
          </div>
          <section
            className="profile-resource-category"
            id={`${editorId}-panel-${activeCategory.key}`}
            role="tabpanel"
            aria-labelledby={`${editorId}-tab-${activeCategory.key}`}
          >
            <div className="profile-resource-category-heading">
              <div>
                <h3>{activeCategory.title}</h3>
                {(purpose === 'profile' || activeCategory.key !== 'link') && <p className="small muted">{activeCategory.description}</p>}
              </div>
              <span className={'profile-resource-count' + (overLimit ? ' over-limit' : '')}>
                {entries.length} / {activeCategory.limit}
              </span>
            </div>
            {overLimit && (
              <p className="profile-resource-limit-note" role="status">
                已有资料超过当前上限。现有内容会保留；移除部分资料后即可继续添加。
              </p>
            )}
            {entries.length ? (
              <div className="profile-resource-entries">
                {entries.map(({ item, index }, entryIndex) => (
                  <div className="roleform profile-resource-row" key={`${activeCategory.key}-${index}`}>
                    <div className="between">
                      <h3>{activeCategory.title} {entryIndex + 1}</h3>
                      <button type="button" className="link" onClick={() => onChange(value.filter((_, i) => i !== index))}>
                        移除
                      </button>
                    </div>
                    <Field label="资料标题 *" id={`${editorId}-${index}-title`}>
                      <input required maxLength={100} placeholder="为这项资料起个容易识别的名称"
                        value={item.title} onChange={(e) => update(index, { title: e.target.value })} />
                    </Field>
                    {activeCategory.key === 'link' ? (
                      <Field label="网页地址 *" id={`${editorId}-${index}-url`}>
                        <input required type="url" pattern="https?://.+" maxLength={5000} placeholder="https://"
                          value={item.content} onChange={(e) => update(index, { content: e.target.value })} />
                      </Field>
                    ) : (
                      <>
                        <Field label={activeCategory.key === 'image' ? '图片文件 *' : '文档文件 *'} id={`${editorId}-${index}-file`}>
                          <input className="profile-file-input" type="file" required={!item.attachment_id}
                            accept={activeCategory.key === 'image' ? '.png,.jpg,.jpeg' : '.pdf,.docx,.txt'}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void upload(file, index, activeCategory.key);
                              e.target.value = '';
                            }} />
                        </Field>
                        {item.attachment_id && (
                          <div className="profile-resource-preview">
                            <ResourcePreview key={item.attachment_id} item={item} path={attachmentPaths[purpose]} />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="profile-resource-category-empty">暂无{activeCategory.title}。</p>
            )}
            <div className="profile-resource-actions">
              <button type="button" className="btn secondary profile-resource-add"
                disabled={entries.length >= activeCategory.limit || resources.length >= totalLimit}
                onClick={() => {
                  const item: ProfileResourceDraft = activeCategory.key === 'link'
                    ? { title: '', type: 'link', content: '', attachment_id: null }
                    : { title: '', type: 'attachment', content: '', attachment_id: null, draftCategory: activeCategory.key };
                  onChange([...value, item]);
                }}>
                ＋ {activeCategory.addLabel}
              </button>
              {(entries.length >= activeCategory.limit || resources.length >= totalLimit) && (
                <span className="small muted" role="status">
                  已达上限，移除一项后可继续添加。
                </span>
              )}
            </div>
          </section>
        </fieldset>
        <p className="small muted profile-resource-policy">
          {purpose === 'profile'
            ? '最多可添加 10 项，单个附件不超过 5 MB。已有超出上限的资料会保留。'
            : '单个附件不超过 5 MB。'}
          {uploading
            ? '附件上传中…'
            : purpose === 'profile'
              ? '新增或移除内容后，请保存以更新对外主页。'
              : '新增或移除资料后，请保存。'}
        </p>
        <ErrorNote error={error} />
      </>
    );
  }

  if (compact) return (
    <div ref={compactRoot} className="resource-compact" aria-busy={uploading}>
      {value.length > 0 && <div className="resource-unified-list" aria-label="已添加资料">
        {value.map((item, index) => <div className="resource-unified-item" data-resource-index={index} key={`${item.type}-${item.attachment_id ?? index}`}>
          <div className="resource-item-heading"><span className="small muted">{PROFILE_RESOURCE_CATEGORIES.find((category) => category.key === categoryOf(item))?.title}</span>
            <button type="button" className="link publish-remove" disabled={busy || uploading} onClick={() => onChange(value.filter((_, i) => i !== index))}>移除</button>
          </div>
          {item.type === 'link' ? <div className="resource-link-fields">
            <Field label="资料标题 *"><input required maxLength={100} disabled={busy || uploading} placeholder="例如：项目介绍网站" value={item.title} onChange={(event) => update(index, { title: event.target.value })} /></Field>
            <Field label="网页地址 *"><input required type="url" pattern="https?://.+" maxLength={5000} disabled={busy || uploading} placeholder="https://" value={item.content} onChange={(event) => update(index, { content: event.target.value })} /></Field>
            {/^https?:\/\//i.test(item.content.trim()) && <a className="link" href={item.content.trim()} target="_blank" rel="noopener noreferrer">打开链接 ↗</a>}
          </div> : <>
            <Field label="资料标题 *"><input required maxLength={100} disabled={busy || uploading} value={item.title} onChange={(event) => update(index, { title: event.target.value })} /></Field>
            {item.attachment_id && <ResourcePreview item={item} path={attachmentPaths[purpose]} />}
          </>}
        </div>)}
      </div>}
      <div className="resource-add-grid">
        {PROFILE_RESOURCE_CATEGORIES.map((category) => {
          const count = value.filter((item) => categoryOf(item) === category.key).length;
          const full = count >= category.limit || value.length >= totalLimit;
          const inputId = `${editorId}-upload-${category.key}`;
          return <div className="resource-add-slot" key={category.key}>
            <button type="button" className="resource-add-button" disabled={busy || uploading || full}
              title={full ? '已达上限，移除一项后可继续添加' : category.description}
              onClick={() => {
                setError('');
                if (category.key === 'link') { pendingFocus.current = value.length; onChange([...value, { title: '', type: 'link', content: '', attachment_id: null }]); }
                else document.getElementById(inputId)?.click();
              }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                {category.key === 'link' ? <><path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M13 8l1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" /></>
                  : category.key === 'image' ? <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></>
                    : <><path d="M6 3h8l4 4v14H6zM14 3v5h5M9 12h6M9 16h6" /></>}
              </svg>
              <span className="resource-add-copy"><strong>{category.title}</strong><small>{full ? '已达上限' : category.key === 'link' ? '＋ 添加网址' : category.key === 'image' ? '＋ 上传图片' : '＋ 上传文档'}</small></span>
              <span className="resource-add-count">{count}/{category.limit}</span>
            </button>
            {category.key !== 'link' && <input hidden id={inputId} type="file" disabled={busy || uploading || full}
              aria-label={category.addLabel} accept={category.key === 'image' ? '.png,.jpg,.jpeg' : '.pdf,.docx,.txt'}
              onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, -1, category.key); event.target.value = ''; }} />}
          </div>;
        })}
      </div>
      <p className="small muted resource-size-note">单个附件不超过 5 MB。{uploading && <span role="status"> 正在上传…</span>}</p>
      <ErrorNote error={error} />
    </div>
  );

  if (purpose !== 'application') return renderProfileEditor();

  return (
    <>
      <h2>网页与附件</h2>
      <p className="small muted">
        可添加个人主页、作品集或简历附件。随申请提交，仅本人和本次招募发布者可查看和下载。
      </p>
      <fieldset
        disabled={busy || uploading}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        {value.map((item, index) => (
          <div
            className="roleform"
            key={index}
          >
            <div className="between">
              <h3>资料 {index + 1}</h3>
              <button
                type="button"
                className="link"
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                移除资料
              </button>
            </div>
            <Field label="资料标题 *" id={`profile-resource-${index}-title`}>
              <input
                required
                maxLength={100}
                placeholder="如：个人主页、作品集"
                value={item.title}
                onChange={(e) => update(index, { title: e.target.value })}
              />
            </Field>
            <Field label="资料类型 *" id={`profile-resource-${index}-type`}>
              <select
                value={item.type}
                onChange={(e) =>
                  update(index, {
                    type: e.target.value as ResourceItem['type'],
                    content: '',
                    attachment_id: null,
                    filename: undefined,
                  })
                }
              >
                <option value="link">网页链接</option>
                <option value="attachment">附件</option>
              </select>
            </Field>
            {item.type === 'link' ? (
              <Field label="网页地址 *" id={`profile-resource-${index}-url`}>
                <input
                  required
                  type="url"
                  pattern="https?://.+"
                  maxLength={5000}
                  placeholder="https://"
                  value={item.content}
                  onChange={(e) => update(index, { content: e.target.value })}
                />
              </Field>
            ) : (
              <>
                <Field label="附件 *" id={`profile-resource-${index}-file`}>
                  <input
                    type="file"
                    required={!item.attachment_id}
                    accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void upload(file, index);
                      e.target.value = '';
                    }}
                  />
                  {purpose === 'application' && item.attachment_id && (
                    <p className="small">已上传：{item.filename}</p>
                  )}
                </Field>
              </>
            )}
          </div>
        ))}
        <button
          type="button"
          className="btn secondary"
          disabled={value.length >= 20}
          onClick={() =>
            onChange([...value, { title: '', type: 'link', content: '', attachment_id: null }])
          }
        >
          ＋ 添加网页或附件
        </button>
      </fieldset>
      <p className="small muted">
        最多 20 项；附件支持 PDF、DOCX、PNG、JPG、TXT，每个最多 5 MB。
        提交申请后保存在本次申请记录中。
      </p>
      {uploading && (
        <p className="small" role="status">
          附件上传中…
        </p>
      )}
      <ErrorNote error={error} />
    </>
  );
}
