import { useEffect, useState } from 'react';
import { ErrorNote, LoadState, Modal } from './ui';

function TextPreview({ url }: { url: string }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('无法加载附件预览');
        return response.text();
      })
      .then((content) => {
        if (!controller.signal.aborted) setText(content);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(new Error('无法加载附件预览'));
      });
    return () => controller.abort();
  }, [url]);

  if (text === undefined) return <LoadState loading={!error} error={error} />;
  return (
    <pre className="attachment-text" tabIndex={0}>
      {text}
    </pre>
  );
}

export function AttachmentFile({ filename, url }: { filename: string; url: string }) {
  const image = /\.(png|jpe?g)$/i.test(filename);
  const pdf = /\.pdf$/i.test(filename);
  const text = /\.txt$/i.test(filename);
  const previewUrl = url + '?preview=true';
  const [open, setOpen] = useState(false);
  const [thumbnailError, setThumbnailError] = useState(false);
  const [previewImageError, setPreviewImageError] = useState(false);

  function openPreview() {
    setPreviewImageError(false);
    setOpen(true);
  }

  return (
    <div className="attachment-file">
      {image && !thumbnailError && (
        <button
          type="button"
          className="attachment-thumbnail"
          aria-label={'查看大图：' + filename}
          onClick={openPreview}
        >
          <img src={previewUrl} alt="" loading="lazy" decoding="async" onError={() => setThumbnailError(true)} />
        </button>
      )}
      <span title={filename}>{filename}</span>
      <div className="attachment-actions">
        {(text || (image && thumbnailError)) && (
          <button
            type="button"
            className="link"
            aria-label={'预览：' + filename}
            onClick={openPreview}
          >
            预览
          </button>
        )}
        {pdf && (
          <a
            className="link"
            href={previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={'在新标签页预览：' + filename}
          >
            预览
          </a>
        )}
        <a className="link" download={filename} href={url} aria-label={'下载附件：' + filename}>
          下载
        </a>
      </div>
      {open && (
        <Modal title={filename} onClose={() => setOpen(false)}>
          <div className="attachment-preview">
            {image && previewImageError && <ErrorNote error="无法加载图片预览" />}
            {image && !previewImageError && (
              <img src={previewUrl} alt={filename} decoding="async" onError={() => setPreviewImageError(true)} />
            )}
            {text && <TextPreview url={previewUrl} />}
          </div>
        </Modal>
      )}
    </div>
  );
}
