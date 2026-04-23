'use client';

import { useCallback, useRef, useState } from 'react';

interface DropZoneProps {
  onFile:    (file: File) => void;
  onFiles?:  (files: File[]) => void;
  disabled?: boolean;
}

const ACCEPTED_IMAGE = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp'];
const ACCEPTED_VIDEO = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'];
const ACCEPTED       = [...ACCEPTED_IMAGE, ...ACCEPTED_VIDEO];
const MAX_BYTES      = 50 * 1024 * 1024; // 50 MB

export default function DropZone({ onFile, onFiles, disabled }: DropZoneProps) {
  const [dragging, setDragging] = useState(false);
  const [error,    setError]    = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const validate = useCallback((file: File): string | null => {
    if (!ACCEPTED.includes(file.type)) {
      return `Unsupported format — use ${file.type.startsWith('video/') ? 'MP4, WEBM or MOV' : 'JPG, PNG, WEBP or BMP'}.`;
    }
    if (file.size > MAX_BYTES) {
      return `File is ${(file.size / 1024 / 1024).toFixed(1)} MB — max 50 MB.`;
    }
    return null;
  }, []);

  const handleFiles = useCallback((files: File[]) => {
    if (files.length === 0) return;

    // Videos are always single-file
    const hasVideo = files.some(f => f.type.startsWith('video/'));
    if (hasVideo) {
      const file = files.find(f => f.type.startsWith('video/'))!;
      const err = validate(file);
      if (err) { setError(err); return; }
      setError(null);
      onFile(file);
      return;
    }

    // Images — validate all, drop invalid ones
    const valid:   File[] = [];
    const invalid: string[] = [];
    for (const f of files) {
      const err = validate(f);
      if (err) invalid.push(`${f.name}: ${err}`);
      else     valid.push(f);
    }
    if (invalid.length > 0 && valid.length === 0) { setError(invalid[0]); return; }
    if (invalid.length > 0) setError(`${invalid.length} file(s) skipped — invalid format or >50 MB.`);
    else                    setError(null);

    if (valid.length > 1 && onFiles) onFiles(valid);
    else                             onFile(valid[0]);
  }, [onFile, onFiles, validate]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    handleFiles(Array.from(e.dataTransfer.files));
  }, [handleFiles]);

  const onPaste = useCallback((e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.items)
      .filter(i => i.kind === 'file')
      .map(i => i.getAsFile())
      .filter((f): f is File => f !== null);
    handleFiles(files);
  }, [handleFiles]);

  return (
    <div
      className={`dropzone flex flex-col items-center justify-center gap-5 text-center select-none outline-none transition-all
        ${dragging ? 'active' : ''}
        ${disabled ? 'opacity-40 pointer-events-none' : ''}
      `}
      style={{ minHeight: 280, padding: '48px 32px' }}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onPaste={onPaste}
      onClick={() => !disabled && inputRef.current?.click()}
      tabIndex={0}
      onKeyDown={e => e.key === 'Enter' && inputRef.current?.click()}
      aria-label="Image drop zone"
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED.join(',')}
        multiple
        className="hidden"
        onChange={e => { const files = Array.from(e.target.files ?? []); handleFiles(files); e.target.value = ''; }}
      />

      {/* Upload icon — thin, geometric */}
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden>
        <rect x="0.5" y="0.5" width="39" height="39" stroke="#D4D4D4" />
        <line x1="20" y1="10" x2="20" y2="28" stroke="#111" strokeWidth="1.2" />
        <polyline points="13,18 20,10 27,18" stroke="#111" strokeWidth="1.2" fill="none" />
        <line x1="12" y1="30" x2="28" y2="30" stroke="#111" strokeWidth="1.2" />
      </svg>

      <div className="space-y-1">
        <p style={{ fontSize: '0.9375rem', color: '#111111', fontWeight: 400 }}>
          {dragging ? 'Drop to analyse' : 'Drop images or a video to detect objects'}
        </p>
        <p style={{ fontSize: '0.8125rem', color: '#888888' }}>
          or{' '}
          <span style={{ textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer' }}>
            browse files
          </span>
          {' '}· paste from clipboard
        </p>
        <p style={{ fontSize: '0.75rem', color: '#AAAAAA', fontFamily: 'JetBrains Mono, monospace' }}>
          IMAGE: JPG · PNG · WEBP · BMP&nbsp;&nbsp;·&nbsp;&nbsp;VIDEO: MP4 · WEBM · MOV&nbsp;&nbsp;·&nbsp;&nbsp;MAX 50 MB
        </p>
        {error && (
          <p style={{ fontSize: '0.8125rem', color: '#C0392B', marginTop: 4 }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
