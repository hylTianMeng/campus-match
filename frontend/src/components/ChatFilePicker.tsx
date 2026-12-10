import { useRef } from 'react';

const attachmentExtensions = ['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.txt'];

export async function readChatAttachment(file?: File) {
  if (!file) return undefined;
  const content_base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('读取附件失败，请重新选择文件'));
    reader.readAsDataURL(file);
  });
  return { filename: file.name, content_base64 };
}

export function ChatFilePicker({
  disabled,
  onOpen,
  onSelect,
  onError,
}: {
  disabled: boolean;
  onOpen: () => void;
  onSelect: (file: File) => void;
  onError: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={fileRef}
        hidden
        type="file"
        accept={attachmentExtensions.join(',')}
        disabled={disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          const suffix = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
          if (!file.size || file.size > 5 * 1024 * 1024) {
            onError('附件需为 5 MB 以内的非空文件');
          } else if (!attachmentExtensions.includes(suffix)) {
            onError('仅支持 PDF、DOCX、PNG、JPG 和 TXT 文件');
          } else {
            onSelect(file);
          }
        }}
      />
      <button
        type="button"
        className="composer-icon"
        aria-label="添加附件"
        title="添加文件（最大 5 MB）"
        disabled={disabled}
        onClick={() => {
          onOpen();
          fileRef.current?.click();
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="composer-file-icon"
        >
          <path d="M2.5 7A2.5 2.5 0 0 1 5 4.5h3.6l2 2.2H19A2.5 2.5 0 0 1 21.5 9.2v7.3A2.5 2.5 0 0 1 19 19H5a2.5 2.5 0 0 1-2.5-2.5z" />
        </svg>
      </button>
    </>
  );
}

export function SelectedChatFile({
  file,
  disabled,
  onRemove,
}: {
  file?: File;
  disabled: boolean;
  onRemove: () => void;
}) {
  if (!file) return null;
  return (
    <div className="composer-attachment">
      <span className="composer-attachment-name" title={file.name}>
        {file.name}
      </span>
      <button
        type="button"
        className="composer-attachment-remove"
        aria-label="移除附件"
        title="移除附件"
        disabled={disabled}
        onClick={onRemove}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
