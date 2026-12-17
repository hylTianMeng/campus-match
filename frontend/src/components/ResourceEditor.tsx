import { useEffect, useRef, useState } from 'react';
import { write } from '../api';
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

export function ResourceEditor({
  purpose,
  value,
  onChange,
  busy,
  onUploading,
}: {
  purpose: 'profile' | 'application';
  value: ResourceItem[];
  onChange: (items: ResourceItem[]) => void;
  busy: boolean;
  onUploading: (uploading: boolean) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [activeProfileCategory, setActiveProfileCategory] = useState<ProfileResourceCategory>('link');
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
        purpose === 'profile' ? '/auth/me/attachments' : '/application-attachments',
        'POST',
        {
          filename: file.name,
          content_base64: encoded,
        },
      );
      if (active.current)
        update(index, { attachment_id: uploaded.id, filename: uploaded.filename });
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
            网页链接、图片作品和文档资料分项管理。新增或移除内容后，请保存以更新对外主页。
          </p>
          <span className="profile-resource-total">已使用 {resources.length} / {PROFILE_RESOURCE_TOTAL_LIMIT} 项</span>
        </div>
        <fieldset disabled={busy || uploading} className="profile-resource-categories">
          <div className="profile-resource-tabs" role="tablist" aria-label="资料类别">
            {PROFILE_RESOURCE_CATEGORIES.map((category) => {
              const count = resources.filter((item) => categoryOf(item as ProfileResourceDraft) === category.key).length;
              return (
                <button
                  type="button"
                  role="tab"
                  id={`profile-resource-tab-${category.key}`}
                  aria-controls={`profile-resource-panel-${category.key}`}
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
            id={`profile-resource-panel-${activeCategory.key}`}
            role="tabpanel"
            aria-labelledby={`profile-resource-tab-${activeCategory.key}`}
          >
            <div className="profile-resource-category-heading">
              <div>
                <h3>{activeCategory.title}</h3>
                <p className="small muted">{activeCategory.description}</p>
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
                    <Field label="资料标题 *" id={`profile-resource-${index}-title`}>
                      <input required maxLength={100} placeholder="为这项资料起个容易识别的名称"
                        value={item.title} onChange={(e) => update(index, { title: e.target.value })} />
                    </Field>
                    {activeCategory.key === 'link' ? (
                      <Field label="网页地址 *" id={`profile-resource-${index}-url`}>
                        <input required type="url" pattern="https?://.+" maxLength={5000} placeholder="https://"
                          value={item.content} onChange={(e) => update(index, { content: e.target.value })} />
                      </Field>
                    ) : (
                      <>
                        <Field label={activeCategory.key === 'image' ? '图片文件 *' : '文档文件 *'} id={`profile-resource-${index}-file`}>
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
                            <AttachmentFile key={item.attachment_id} filename={item.filename || '附件'}
                              url={`/api/auth/me/attachments/${item.attachment_id}`} />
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
                disabled={entries.length >= activeCategory.limit || resources.length >= PROFILE_RESOURCE_TOTAL_LIMIT}
                onClick={() => {
                  const item: ProfileResourceDraft = activeCategory.key === 'link'
                    ? { title: '', type: 'link', content: '', attachment_id: null }
                    : { title: '', type: 'attachment', content: '', attachment_id: null, draftCategory: activeCategory.key };
                  onChange([...value, item]);
                }}>
                ＋ {activeCategory.addLabel}
              </button>
              {(entries.length >= activeCategory.limit || resources.length >= PROFILE_RESOURCE_TOTAL_LIMIT) && (
                <span className="small muted" role="status">
                  已达上限，移除一项后可继续添加。
                </span>
              )}
            </div>
          </section>
        </fieldset>
        <p className="small muted profile-resource-policy">
          最多可添加 10 项，单个附件不超过 5 MB。已有超出上限的资料会保留。
          {uploading ? '附件上传中…' : '新增或移除内容后，请保存以更新对外主页。'}
        </p>
        <ErrorNote error={error} />
      </>
    );
  }

  if (purpose === 'profile') return renderProfileEditor();

  return (
    <>
      <h2>网页与附件（选填）</h2>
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
            <Field label="资料类型" id={`profile-resource-${index}-type`}>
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
