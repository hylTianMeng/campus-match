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
        title="添加附件（最大 5 MB）"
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
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m20.8 11.6-8.5 8.5a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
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
      <span>{file.name}</span>
      <button type="button" className="link" disabled={disabled} onClick={onRemove}>
        移除附件
      </button>
    </div>
  );
}
