'use client';

import { Detection, CLASS_COLORS } from '@/lib/types';

interface Props {
  detections: Detection[];
  elapsed?:   number;
  onReset:    () => void;
}

function groupByClass(dets: Detection[]) {
  const map: Record<string, Detection[]> = {};
  dets.forEach(d => { (map[d.label] ??= []).push(d); });
  return Object.entries(map).sort((a, b) => b[1].length - a[1].length);
}

export default function ResultsPanel({ detections, elapsed, onReset }: Props) {
  const grouped = groupByClass(detections);

  return (
    <aside className="card animate-slide-up flex flex-col" style={{ minHeight: 360 }}>
      {/* Header */}
      <div
        className="flex items-start justify-between px-6 py-5"
        style={{ borderBottom: '1px solid #EAEAEA' }}
      >
        <div>
          <p style={{ fontSize: '0.75rem', color: '#888888', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 4 }}>
            Results
          </p>
          <p style={{ fontSize: '2.5rem', fontWeight: 300, lineHeight: 1, letterSpacing: '-0.02em', color: '#111111' }}>
            {detections.length}
            <span style={{ fontSize: '1rem', fontWeight: 400, color: '#888888', marginLeft: 8 }}>
              objects
            </span>
          </p>
          {elapsed != null && (
            <p style={{ fontSize: '0.75rem', color: '#AAAAAA', fontFamily: 'JetBrains Mono, monospace', marginTop: 4 }}>
              {elapsed.toFixed(0)} ms
            </p>
          )}
        </div>
        <button className="btn-outline" style={{ marginTop: 4, fontSize: '0.8125rem' }} onClick={onReset}>
          New image
        </button>
      </div>

      {/* Class summary */}
      {grouped.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <p style={{ fontSize: '0.875rem', color: '#AAAAAA' }}>No objects detected above threshold.</p>
        </div>
      ) : (
        <div style={{ overflowY: 'auto' }}>
          {grouped.map(([label, dets]) => {
            const color    = CLASS_COLORS[label] ?? '#4A7FBF';
            const topScore = Math.max(...dets.map(d => d.score));
            return (
              <div
                key={label}
                className="flex items-center justify-between px-6 py-3"
                style={{ borderBottom: '1px solid #F5F5F5' }}
              >
                <div className="flex items-center gap-3">
                  <span
                    style={{
                      display: 'inline-block', width: 10, height: 10,
                      background: color, flexShrink: 0,
                    }}
                  />
                  <span style={{ fontSize: '0.875rem', color: '#111111', textTransform: 'capitalize' }}>
                    {label.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  <span style={{ fontSize: '0.75rem', color: '#AAAAAA', fontFamily: 'JetBrains Mono, monospace' }}>
                    top {(topScore * 100).toFixed(0)}%
                  </span>
                  <span
                    style={{
                      fontSize: '0.75rem', padding: '2px 8px',
                      border: `1px solid ${color}55`, color, background: color + '10',
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  >
                    ×{dets.length}
                  </span>
                </div>
              </div>
            );
          })}

          {/* All detections */}
          <div
            className="px-6 py-2"
            style={{ borderBottom: '1px solid #EAEAEA', background: '#F5F5F5' }}
          >
            <p style={{ fontSize: '0.6875rem', color: '#AAAAAA', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
              All detections
            </p>
          </div>

          {detections.map((det, i) => {
            const color = CLASS_COLORS[det.label] ?? '#4A7FBF';
            const [x1, y1, x2, y2] = det.bbox;
            return (
              <div
                key={i}
                className="flex items-center justify-between px-6 py-2"
                style={{
                  borderBottom: '1px solid #F5F5F5',
                  background: i % 2 === 0 ? '#ffffff' : '#FAFAFA',
                }}
              >
                <div className="flex items-center gap-2.5">
                  <span style={{ fontSize: '0.6875rem', color: '#CCCCCC', fontFamily: 'JetBrains Mono, monospace', minWidth: 18 }}>
                    {i + 1}
                  </span>
                  <span
                    style={{ display: 'inline-block', width: 8, height: 8, background: color, flexShrink: 0 }}
                  />
                  <span style={{ fontSize: '0.8125rem', color: '#111111', textTransform: 'capitalize' }}>
                    {det.label.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span style={{ fontSize: '0.6875rem', color: '#CCCCCC', fontFamily: 'JetBrains Mono, monospace', display: 'none' }} className="sm:inline">
                    {x1.toFixed(2)} {y1.toFixed(2)} {x2.toFixed(2)} {y2.toFixed(2)}
                  </span>
                  <span style={{ fontSize: '0.8125rem', color, fontFamily: 'JetBrains Mono, monospace', fontWeight: 500 }}>
                    {(det.score * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
