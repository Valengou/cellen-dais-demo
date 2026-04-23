'use client';

import { Detection } from '@/lib/types';

export type BatchItemStatus = 'queued' | 'detecting' | 'done' | 'error';

export interface BatchItem {
  id:         string;
  name:       string;
  url:        string;
  status:     BatchItemStatus;
  detections: Detection[];
  elapsed?:   number;
  error?:     string;
}

interface Props {
  items:       BatchItem[];
  activeId:    string | null;
  onSelect:    (id: string) => void;
}

const STATUS_LABEL: Record<BatchItemStatus, string> = {
  queued:    'Queued',
  detecting: 'Detecting…',
  done:      'Done',
  error:     'Error',
};

const STATUS_COLOR: Record<BatchItemStatus, string> = {
  queued:    '#AAAAAA',
  detecting: '#4A7FBF',
  done:      '#27AE60',
  error:     '#C0392B',
};

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function buildJson(items: BatchItem[]): string {
  const payload = items
    .filter(i => i.status === 'done')
    .map(i => ({
      filename:   i.name,
      elapsed_ms: i.elapsed != null ? Math.round(i.elapsed) : null,
      objects:    i.detections.length,
      detections: i.detections.map(d => ({
        label: d.label,
        score: Number(d.score.toFixed(4)),
        bbox:  d.bbox.map(v => Number(v.toFixed(5))),
      })),
    }));
  return JSON.stringify(payload, null, 2);
}

function buildCsv(items: BatchItem[]): string {
  const header = 'filename,elapsed_ms,detection_index,label,score,x1,y1,x2,y2';
  const rows: string[] = [header];
  for (const i of items) {
    if (i.status !== 'done') continue;
    const ms = i.elapsed != null ? Math.round(i.elapsed) : '';
    if (i.detections.length === 0) {
      rows.push(`${csvEscape(i.name)},${ms},,,,,,,`);
      continue;
    }
    i.detections.forEach((d, idx) => {
      const [x1, y1, x2, y2] = d.bbox;
      rows.push([
        csvEscape(i.name), ms, idx, d.label, d.score.toFixed(4),
        x1.toFixed(5), y1.toFixed(5), x2.toFixed(5), y2.toFixed(5),
      ].join(','));
    });
  }
  return rows.join('\n');
}

function csvEscape(v: string): string {
  if (/[",\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

export default function BatchGallery({ items, activeId, onSelect }: Props) {
  const done  = items.filter(i => i.status === 'done').length;
  const total = items.length;
  const canExport = done > 0;
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  return (
    <div className="card animate-slide-up" style={{ display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div
        className="flex items-center justify-between px-6 py-5"
        style={{ borderBottom: '1px solid #EAEAEA' }}
      >
        <div>
          <p style={{ fontSize: '0.75rem', color: '#888888', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
            Batch
          </p>
          <p style={{ fontSize: '1.5rem', fontWeight: 300, letterSpacing: '-0.02em', color: '#111111' }}>
            {done}<span style={{ color: '#888888' }}> / {total}</span>
            <span style={{ fontSize: '0.8125rem', color: '#888888', marginLeft: 8 }}>images analysed</span>
          </p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 10 }}>
          <div style={{ width: 120 }}>
            <div className="progress-track" style={{ width: '100%' }}>
              <div
                style={{
                  height: '100%',
                  width: `${total ? (done / total) * 100 : 0}%`,
                  background: '#4A7FBF',
                  transition: 'width 0.3s',
                }}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn-outline"
              disabled={!canExport}
              onClick={() => triggerDownload(`detections-${stamp()}.json`, buildJson(items), 'application/json')}
              style={{ fontSize: '0.6875rem', padding: '4px 10px', opacity: canExport ? 1 : 0.4 }}
              aria-label="Download batch as JSON"
            >
              JSON
            </button>
            <button
              className="btn-outline"
              disabled={!canExport}
              onClick={() => triggerDownload(`detections-${stamp()}.csv`, buildCsv(items), 'text/csv')}
              style={{ fontSize: '0.6875rem', padding: '4px 10px', opacity: canExport ? 1 : 0.4 }}
              aria-label="Download batch as CSV"
            >
              CSV
            </button>
          </div>
        </div>
      </div>

      {/* Thumbnails grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
          gap: 1,
          background: '#EAEAEA',
          maxHeight: 480,
          overflowY: 'auto',
        }}
      >
        {items.map(item => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              style={{
                position: 'relative',
                background: '#ffffff',
                padding: 0,
                border: 'none',
                cursor: 'pointer',
                outline: isActive ? '2px solid #4A7FBF' : 'none',
                outlineOffset: -2,
                textAlign: 'left',
                overflow: 'hidden',
              }}
              aria-label={`View ${item.name}`}
            >
              {/* Thumbnail */}
              <div style={{ aspectRatio: '4 / 3', overflow: 'hidden', background: '#F5F5F5' }}>
                <img
                  src={item.url}
                  alt={item.name}
                  style={{
                    width: '100%', height: '100%',
                    objectFit: 'cover',
                    filter: item.status === 'queued' ? 'grayscale(1) brightness(0.9)' : 'none',
                    opacity: item.status === 'detecting' ? 0.7 : 1,
                    transition: 'filter 0.3s, opacity 0.3s',
                  }}
                />
                {item.status === 'detecting' && (
                  <div
                    style={{
                      position: 'absolute', inset: 0,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'rgba(255,255,255,0.35)',
                    }}
                  >
                    <div className="progress-track" style={{ width: '60%' }}>
                      <div className="progress-fill" />
                    </div>
                  </div>
                )}
              </div>

              {/* Footer strip */}
              <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 3 }}>
                <div
                  style={{
                    fontSize: '0.6875rem', color: '#111111',
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}
                  title={item.name}
                >
                  {item.name}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span
                    style={{
                      display: 'inline-block',
                      width: 6, height: 6,
                      background: STATUS_COLOR[item.status],
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontSize: '0.625rem', color: '#888888', fontFamily: 'JetBrains Mono, monospace' }}>
                    {item.status === 'done'
                      ? `${item.detections.length} obj`
                      : STATUS_LABEL[item.status]}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
