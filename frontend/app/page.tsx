'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import DropZone from '@/components/DropZone';
import DetectionCanvas from '@/components/DetectionCanvas';
import VideoInference from '@/components/VideoInference';
import ResultsPanel from '@/components/ResultsPanel';
import BatchGallery, { BatchItem } from '@/components/BatchGallery';
import { fileToBase64, detectObjects } from '@/lib/api';
import { Detection, DetectionResponse, LoadingStage, CLASS_COLORS } from '@/lib/types';

// ─── Helpers ──────────────────────────────────────────────────────────────────
function responseToDetections(resp: DetectionResponse): Detection[] {
  return resp.bboxes.map((bbox, i) => ({
    bbox:    bbox as [number, number, number, number],
    label:   resp.labels[i],
    labelId: resp.label_ids[i],
    score:   resp.scores[i],
  }));
}

const STAGE_MSG: Record<LoadingStage, string> = {
  idle:       '',
  reading:    'Reading image…',
  uploading:  'Uploading to GPU cloud…',
  cold_start: 'Warming detection engine — first call may take up to 60 s…',
  detecting:  'Analysing frame…',
  done:       '',
  error:      '',
};

// ─── Classes metadata ─────────────────────────────────────────────────────────
const CLASSES = [
  { label: 'pedestrian',     desc: 'Personnel near the right-of-way' },
  { label: 'car',            desc: 'Vehicle access on restricted corridors' },
  { label: 'truck',          desc: 'Heavy transit near buried assets' },
  { label: 'dump_truck',     desc: 'Spoil removal — active earthworks' },
  { label: 'excavator',      desc: 'Third-party digging — strike risk' },
  { label: 'backhoe_loader', desc: 'Unauthorised trenching' },
  { label: 'wheel_loader',   desc: 'Material staging near the line' },
  { label: 'heavy_machinery','desc': 'Large plant inside the corridor' },
];

// ─── Page ────────────────────────────────────────────────────────────────────
export default function Home() {
  const [mediaSrc,   setMediaSrc]   = useState<string | null>(null);
  const [mediaKind,  setMediaKind]  = useState<'image' | 'video' | null>(null);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [videoLive,  setVideoLive]  = useState(true);
  const [stage,      setStage]      = useState<LoadingStage>('idle');
  const [error,      setError]      = useState<string | null>(null);
  const [elapsed,    setElapsed]    = useState<number | undefined>();
  const [confThresh, setConfThresh] = useState(0.25);
  const [navSolid,   setNavSolid]   = useState(false);

  // Batch mode
  const [batchItems,    setBatchItems]    = useState<BatchItem[]>([]);
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);

  // Scroll-aware nav
  useEffect(() => {
    const onScroll = () => setNavSolid(window.scrollY > 60);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const reset = useCallback(() => {
    setMediaSrc(null);
    setMediaKind(null);
    setDetections([]);
    setStage('idle');
    setError(null);
    setElapsed(undefined);
    setVideoLive(true);
    // Free object URLs from any batch
    batchItems.forEach(i => URL.revokeObjectURL(i.url));
    setBatchItems([]);
    setActiveBatchId(null);
  }, [batchItems]);

  // ── Batch handler ────────────────────────────────────────────────────────
  const handleFiles = useCallback(async (files: File[]) => {
    setError(null);
    setDetections([]);
    setElapsed(undefined);
    setMediaSrc(null);
    setMediaKind('image');

    const items: BatchItem[] = files.map((f, i) => ({
      id:         `${Date.now()}-${i}`,
      name:       f.name,
      url:        URL.createObjectURL(f),
      status:     'queued',
      detections: [],
    }));
    setBatchItems(items);
    setActiveBatchId(items[0].id);
    setStage('done');

    // Serial processing — matches single-GPU backend
    let coldShown = false;
    for (let i = 0; i < files.length; i++) {
      const id = items[i].id;
      setBatchItems(prev => prev.map(it => it.id === id ? { ...it, status: 'detecting' } : it));

      try {
        const b64 = await fileToBase64(files[i]);
        const t0  = performance.now();
        const resp = await detectObjects(b64, confThresh, () => {
          if (!coldShown) { coldShown = true; setStage('cold_start'); }
        });
        const dt = performance.now() - t0;
        const dets = responseToDetections(resp);
        setBatchItems(prev => prev.map(it =>
          it.id === id ? { ...it, status: 'done', detections: dets, elapsed: dt } : it
        ));
        setStage('done');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setBatchItems(prev => prev.map(it =>
          it.id === id ? { ...it, status: 'error', error: msg } : it
        ));
      }
    }
  }, [confThresh]);

  const handleFile = useCallback(async (file: File) => {
    setError(null);
    setDetections([]);
    setElapsed(undefined);

    const isVideo = file.type.startsWith('video/');
    const objectUrl = URL.createObjectURL(file);
    setMediaSrc(objectUrl);
    setMediaKind(isVideo ? 'video' : 'image');

    if (isVideo) {
      // Video path: VideoInference component drives detection itself
      setStage('done');
      setVideoLive(true);
      return;
    }

    // Image path: one-shot detection
    setStage('reading');
    try {
      setStage('uploading');
      const b64 = await fileToBase64(file);

      const t0 = performance.now();
      setStage('detecting');

      const resp = await detectObjects(b64, confThresh, () => setStage('cold_start'));

      setElapsed(performance.now() - t0);
      setDetections(responseToDetections(resp));
      setStage('done');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      setStage('error');
    }
  }, [confThresh]);

  const busy = stage !== 'idle' && stage !== 'done' && stage !== 'error';

  return (
    <div style={{ minHeight: '100vh', background: '#ffffff', color: '#111111' }}>

      {/* ── Navigation ── */}
      <nav
        style={{
          position:  'fixed',
          top: 0, left: 0, right: 0,
          zIndex: 100,
          background: navSolid ? 'rgba(255,255,255,0.97)' : 'transparent',
          borderBottom: navSolid ? '1px solid #EAEAEA' : 'none',
          backdropFilter: navSolid ? 'blur(8px)' : 'none',
          transition: 'background 0.25s, border-color 0.25s',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 40px',
          height: 64,
        }}
      >
        {/* Cellen logo */}
        <a href="/" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none' }}>
          <Image
            src="/cellen-logo.png"
            alt="Cellen"
            width={110}
            height={16}
            priority
            style={{ objectFit: 'contain', objectPosition: 'left' }}
          />
        </a>

        {/* Links */}
        <div style={{ display: 'flex', gap: 40, alignItems: 'center' }}>
          {['Product', 'Solutions', 'Services', 'Blog'].map(l => (
            <a key={l} href="#" className="nav-link">{l}</a>
          ))}
        </div>

        {/* CTA */}
        <a href="#demo" className="btn-outline" style={{ fontSize: '0.8125rem', padding: '8px 20px' }}>
          Get in Touch
        </a>
      </nav>

      {/* ── Hero ── */}
      <section
        style={{
          position: 'relative',
          background: '#F5F5F5',
          paddingTop: 120,
          paddingBottom: 80,
          paddingLeft: 40,
          paddingRight: 40,
          overflow: 'hidden',
        }}
      >
        {/* Subtle grid lines — very light, functional */}
        <div
          aria-hidden
          style={{
            position: 'absolute', inset: 0,
            backgroundImage: 'linear-gradient(#EAEAEA 1px, transparent 1px), linear-gradient(90deg, #EAEAEA 1px, transparent 1px)',
            backgroundSize: '80px 80px',
            opacity: 0.5,
          }}
        />

        <div style={{ position: 'relative', maxWidth: 1200, margin: '0 auto' }}>
          {/* DAIS × Cellen co-brand strip */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 40 }}>
            <Image src="/cellen-logo.png" alt="Cellen" width={100} height={14} style={{ objectFit: 'contain' }} />
            <span style={{ fontSize: '0.75rem', color: '#CCCCCC' }}>×</span>
            <Image src="/dais-logo.png"   alt="DAIS"   width={72}  height={30} style={{ objectFit: 'contain' }} />
          </div>

          {/* Positioning pills */}
          <div style={{ display: 'flex', gap: 8, marginBottom: 32, flexWrap: 'wrap' }}>
            {[
              'Pipeline Monitoring',
              'Near Real-Time',
              'Hydrogen × AI',
            ].map(t => (
              <span key={t} className="pill">{t}</span>
            ))}
          </div>

          {/* Hero text — Cellen style */}
          <h1
            style={{
              fontSize: 'clamp(3rem, 7vw, 6rem)',
              fontWeight: 300,
              lineHeight: 1.05,
              letterSpacing: '-0.02em',
              color: '#111111',
              maxWidth: 880,
              marginBottom: 28,
            }}
          >
            Continuous Pipeline Monitoring<br />
            <span style={{ color: '#4A7FBF' }}>Powered by AI</span>
          </h1>

          <p style={{ fontSize: '1rem', color: '#444444', maxWidth: 540, lineHeight: 1.75, marginBottom: 40 }}>
            Long-endurance hydrogen drones meet real-time AI detection.
            Cover 3–5× more pipeline per day. Spot excavation, intrusion and terrain change
            the moment they appear — not days later.
          </p>

          {/* Outcome stats */}
          <div style={{ display: 'flex', gap: 48, flexWrap: 'wrap' }}>
            {[
              { value: '+40%',    unit: 'inspection efficiency' },
              { value: '120 min', unit: 'flight endurance' },
              { value: '3–5×',    unit: 'coverage per day' },
              { value: 'Minutes', unit: 'from capture to alert' },
            ].map(s => (
              <div key={s.unit}>
                <div style={{ fontSize: '1.75rem', fontWeight: 300, color: '#111111', letterSpacing: '-0.02em' }}>
                  {s.value}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#888888', marginTop: 4, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {s.unit}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Demo workspace ── */}
      <section id="demo" style={{ maxWidth: 1200, margin: '0 auto', padding: '64px 40px' }}>

        {/* Controls */}
        <div
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            flexWrap: 'wrap', gap: 16,
            paddingBottom: 20, marginBottom: 24,
            borderBottom: '1px solid #EAEAEA',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <label style={{ fontSize: '0.8125rem', color: '#888888' }}>Confidence threshold</label>
            <input
              type="range" min={0.05} max={0.95} step={0.05}
              value={confThresh}
              onChange={e => setConfThresh(Number(e.target.value))}
              disabled={busy}
              style={{ accentColor: '#4A7FBF', width: 120 }}
            />
            <span style={{ fontSize: '0.8125rem', color: '#111111', fontFamily: 'JetBrains Mono, monospace', minWidth: 36 }}>
              {confThresh.toFixed(2)}
            </span>
          </div>

          {(stage === 'done' || stage === 'error') && (
            <button className="btn-outline" style={{ fontSize: '0.8125rem' }} onClick={reset}>
              ← New image
            </button>
          )}
        </div>

        {/* Loading state */}
        {busy && (
          <div style={{ marginBottom: 24 }} className="animate-fade-in">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span className="dot-blink" />
              <span style={{ fontSize: '0.875rem', color: '#444444' }}>{STAGE_MSG[stage]}</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" />
            </div>
          </div>
        )}

        {/* Error */}
        {stage === 'error' && error && (
          <div
            className="animate-fade-in"
            style={{
              padding: '16px 20px', marginBottom: 24,
              border: '1px solid #E8C4C4', background: '#FDF5F5',
              color: '#C0392B', fontSize: '0.875rem',
            }}
          >
            <strong style={{ display: 'block', marginBottom: 4, fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Error
            </strong>
            <span style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.8125rem' }}>{error}</span>
          </div>
        )}

        {/* Main workspace */}
        {!mediaSrc && batchItems.length === 0 ? (
          <DropZone onFile={handleFile} onFiles={handleFiles} disabled={busy} />
        ) : batchItems.length > 0 ? (
          (() => {
            const active = batchItems.find(i => i.id === activeBatchId) ?? batchItems[0];
            const batchBusy = batchItems.some(i => i.status === 'detecting' || i.status === 'queued');
            return (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 360px',
                  gap: 24,
                  alignItems: 'start',
                }}
              >
                {/* Active image viewer */}
                <div
                  style={{
                    border: '1px solid #EAEAEA',
                    background: '#F5F5F5',
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'center',
                    padding: 16,
                    minHeight: 320,
                  }}
                >
                  {active.status === 'done' ? (
                    <DetectionCanvas imageSrc={active.url} detections={active.detections} />
                  ) : (
                    <img
                      src={active.url}
                      alt={active.name}
                      className="animate-fade-in"
                      style={{
                        maxWidth: '100%', maxHeight: 600, display: 'block',
                        filter: active.status === 'detecting' ? 'brightness(0.75)' : 'none',
                        transition: 'filter 0.3s',
                      }}
                    />
                  )}
                  {active.status === 'detecting' && (
                    <div
                      style={{
                        position: 'absolute', inset: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'rgba(255,255,255,0.5)',
                      }}
                    >
                      <div style={{ textAlign: 'center' }}>
                        <div style={{ fontSize: '0.8125rem', color: '#4A7FBF', marginBottom: 12, fontWeight: 500 }}>
                          {stage === 'cold_start' ? 'Warming GPU…' : 'Analysing…'}
                        </div>
                        <div className="progress-track" style={{ width: 160 }}>
                          <div className="progress-fill" />
                        </div>
                      </div>
                    </div>
                  )}
                  {active.status === 'done' && (
                    <div
                      className="animate-fade-in"
                      style={{ position: 'absolute', bottom: 16, left: 16, display: 'flex', gap: 8 }}
                    >
                      <span className="pill" style={{ background: 'rgba(255,255,255,0.92)' }}>
                        {active.detections.length} objects
                      </span>
                      {active.elapsed && (
                        <span className="pill" style={{ background: 'rgba(255,255,255,0.92)', fontFamily: 'JetBrains Mono, monospace' }}>
                          {active.elapsed.toFixed(0)} ms
                        </span>
                      )}
                    </div>
                  )}
                  {active.status === 'error' && (
                    <div
                      style={{
                        position: 'absolute', bottom: 16, left: 16,
                        padding: '8px 12px',
                        border: '1px solid #E8C4C4', background: '#FDF5F5',
                        color: '#C0392B', fontSize: '0.75rem',
                      }}
                    >
                      {active.error ?? 'Detection failed'}
                    </div>
                  )}
                </div>

                {/* Sidebar: gallery + per-image detections */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <BatchGallery
                    items={batchItems}
                    activeId={activeBatchId}
                    onSelect={setActiveBatchId}
                  />
                  {active.status === 'done' && active.detections.length > 0 && (
                    <ResultsPanel
                      detections={active.detections}
                      elapsed={active.elapsed}
                      onReset={reset}
                    />
                  )}
                  {!batchBusy && (
                    <button className="btn-outline" style={{ alignSelf: 'flex-start', fontSize: '0.8125rem' }} onClick={reset}>
                      ← Clear batch
                    </button>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: detections.length > 0 || mediaKind === 'video' ? '1fr 340px' : '1fr',
              gap: 24,
              alignItems: 'start',
            }}
          >
            {/* Media area */}
            <div
              style={{
                border: '1px solid #EAEAEA',
                background: '#F5F5F5',
                position: 'relative',
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'center',
                padding: 16,
                minHeight: 320,
              }}
            >
              {mediaKind === 'video' ? (
                <VideoInference
                  videoSrc={mediaSrc!}
                  confThreshold={confThresh}
                  running={videoLive}
                  onStats={({ detections: d }) => setDetections(d)}
                />
              ) : stage === 'done' ? (
                <DetectionCanvas imageSrc={mediaSrc!} detections={detections} />
              ) : (
                <img
                  src={mediaSrc ?? undefined}
                  alt="preview"
                  className="animate-fade-in"
                  style={{
                    maxWidth: '100%',
                    maxHeight: 600,
                    display: 'block',
                    filter: busy ? 'brightness(0.75)' : 'none',
                    transition: 'filter 0.3s',
                  }}
                />
              )}

              {/* Processing overlay — only for images */}
              {busy && mediaKind === 'image' && (
                <div
                  style={{
                    position: 'absolute', inset: 0,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'rgba(255,255,255,0.5)',
                  }}
                >
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontSize: '0.8125rem', color: '#4A7FBF', marginBottom: 12, fontWeight: 500 }}>
                      {stage === 'cold_start' ? 'Warming GPU…' : 'Analysing…'}
                    </div>
                    <div className="progress-track" style={{ width: 160 }}>
                      <div className="progress-fill" />
                    </div>
                  </div>
                </div>
              )}

              {/* Stats chip — image only (video has its own) */}
              {stage === 'done' && mediaKind === 'image' && (
                <div
                  className="animate-fade-in"
                  style={{
                    position: 'absolute', bottom: 16, left: 16,
                    display: 'flex', gap: 8,
                  }}
                >
                  <span className="pill" style={{ background: 'rgba(255,255,255,0.92)' }}>
                    {detections.length} objects
                  </span>
                  {elapsed && (
                    <span className="pill" style={{ background: 'rgba(255,255,255,0.92)', fontFamily: 'JetBrains Mono, monospace' }}>
                      {elapsed.toFixed(0)} ms
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Results panel */}
            {(detections.length > 0 || mediaKind === 'video') && (
              <ResultsPanel
                detections={detections}
                elapsed={elapsed}
                onReset={reset}
              />
            )}
          </div>
        )}
      </section>

      <hr className="divider" style={{ margin: '0 40px' }} />

      {/* ── Use-case grid (Cellen pattern: 4-column grid) ── */}
      <section style={{ maxWidth: 1200, margin: '0 auto', padding: '80px 40px' }}>
        <p style={{ fontSize: '0.75rem', color: '#888888', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
          What we watch for
        </p>
        <h2
          style={{
            fontSize: 'clamp(2rem, 4vw, 3rem)',
            fontWeight: 300, letterSpacing: '-0.02em',
            color: '#111111', marginBottom: 16,
          }}
        >
          Risks along the right-of-way,<br />flagged the moment they appear.
        </h2>
        <p style={{ fontSize: '0.9375rem', color: '#666666', maxWidth: 620, lineHeight: 1.7, marginBottom: 48 }}>
          Excavation, third-party machinery, unauthorised access and terrain change are the
          incidents that turn into ruptures, leaks and litigation. Every frame from the drone
          is scanned for them automatically.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
            gap: 1,
            background: '#EAEAEA',
            border: '1px solid #EAEAEA',
          }}
        >
          {CLASSES.map(({ label, desc }) => {
            const color = CLASS_COLORS[label] ?? '#4A7FBF';
            return (
              <div
                key={label}
                style={{
                  background: '#ffffff',
                  padding: '28px 24px',
                  display: 'flex', flexDirection: 'column', gap: 8,
                }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    width: 10, height: 10,
                    background: color,
                  }}
                />
                <div style={{ fontSize: '0.9375rem', fontWeight: 500, color: '#111111', textTransform: 'capitalize' }}>
                  {label.replace(/_/g, ' ')}
                </div>
                <div style={{ fontSize: '0.8125rem', color: '#888888', lineHeight: 1.5 }}>
                  {desc}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <hr className="divider" style={{ margin: '0 40px' }} />

      {/* ── Pipeline section (Cellen "problem → solution" pattern) ── */}
      <section style={{ maxWidth: 1200, margin: '0 auto', padding: '80px 40px' }}>
        <p style={{ fontSize: '0.75rem', color: '#888888', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 16 }}>
          How it works
        </p>
        <h2
          style={{
            fontSize: 'clamp(2rem, 4vw, 3rem)',
            fontWeight: 300, letterSpacing: '-0.02em',
            color: '#111111', marginBottom: 48,
          }}
        >
          Plan → Fly → Detect → Report
        </h2>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 40 }}>
          {[
            {
              n: '01',
              title: 'Plan the corridor',
              body:  'Routes are drawn over GIS pipeline layers — survey frequency, altitude and overlap calibrated to the asset.',
            },
            {
              n: '02',
              title: 'Fly long, fly far',
              body:  'Hydrogen-powered drones run 120+ minute autonomous sorties — 3–5× the range of battery equivalents.',
            },
            {
              n: '03',
              title: 'Detect in near real time',
              body:  'Every frame is analysed in-flight. Excavation, heavy machinery, intrusion and terrain change surface within minutes of capture.',
            },
            {
              n: '04',
              title: 'Alert the right people',
              body:  'Findings push to SMS, email and the operations dashboard — with location, class and confidence — ready to act on.',
            },
          ].map(s => (
            <div key={s.n}>
              <div style={{ fontSize: '0.75rem', color: '#CCCCCC', fontFamily: 'JetBrains Mono, monospace', marginBottom: 12 }}>
                {s.n}
              </div>
              <div style={{ fontSize: '1rem', fontWeight: 500, color: '#111111', marginBottom: 8 }}>
                {s.title}
              </div>
              <div style={{ fontSize: '0.875rem', color: '#666666', lineHeight: 1.65 }}>
                {s.body}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Powered by DAIS ── */}
      <section
        style={{
          background: '#F5F5F5',
          borderTop: '1px solid #EAEAEA',
          padding: '48px 40px',
        }}
      >
        <div
          style={{
            maxWidth: 1200, margin: '0 auto',
            display: 'flex', alignItems: 'center',
            justifyContent: 'space-between', flexWrap: 'wrap', gap: 32,
          }}
        >
          <div>
            <p style={{ fontSize: '0.6875rem', color: '#888888', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
              AI detection powered by
            </p>
            <Image
              src="/dais-logo.png"
              alt="DAIS"
              width={140}
              height={59}
              style={{ objectFit: 'contain', objectPosition: 'left' }}
            />
          </div>
          <div style={{ maxWidth: 440 }}>
            <p style={{ fontSize: '0.875rem', color: '#444444', lineHeight: 1.7 }}>
              DAIS is the analytics layer on top of long-endurance drones — turning raw aerial
              footage into structured incidents, heatmaps and reports that operators can act on
              the same day they fly.
            </p>
          </div>
        </div>
      </section>

      {/* ── Footer ── */}
      <footer
        style={{
          borderTop: '1px solid #EAEAEA',
          padding: '28px 40px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <Image
          src="/cellen-logo.png"
          alt="Cellen"
          width={90}
          height={13}
          style={{ objectFit: 'contain' }}
        />
        <span style={{ fontSize: '0.8125rem', color: '#888888' }}>
          Pipeline monitoring · Near real-time · Cellen × DAIS
        </span>
        <span style={{ fontSize: '0.8125rem', color: '#CCCCCC' }}>© 2026</span>
      </footer>
    </div>
  );
}
