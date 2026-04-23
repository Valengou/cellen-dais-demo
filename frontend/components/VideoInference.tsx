'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Detection, CLASS_COLORS, DetectionResponse } from '@/lib/types';

interface Props {
  videoSrc:      string;
  confThreshold: number;
  running:       boolean;
  onStats?:      (stats: { fps: number; latencyMs: number; detections: Detection[] }) => void;
}

// Downscale long-edge for encoding — keeps upload small and fast enough for live demo
const ENCODE_LONG_EDGE = 720;
// JPEG quality for frame encoding — lower = faster upload but visually still good
const JPEG_QUALITY = 0.72;

function responseToDetections(resp: DetectionResponse): Detection[] {
  return resp.bboxes.map((bbox, i) => ({
    bbox:    bbox as [number, number, number, number],
    label:   resp.labels[i],
    labelId: resp.label_ids[i],
    score:   resp.scores[i],
  }));
}

export default function VideoInference({ videoSrc, confThreshold, running, onStats }: Props) {
  const videoRef    = useRef<HTMLVideoElement | null>(null);
  const canvasRef   = useRef<HTMLCanvasElement | null>(null);
  const encodeRef   = useRef<HTMLCanvasElement | null>(null);

  const detectionsRef  = useRef<Detection[]>([]);
  const inFlightRef    = useRef<boolean>(false);
  const stoppedRef     = useRef<boolean>(false);
  const lastFrameTsRef = useRef<number>(0);

  // rolling stats
  const latenciesRef = useRef<number[]>([]);
  const timestamps   = useRef<number[]>([]);

  const [ready,       setReady]       = useState(false);
  const [playing,     setPlaying]     = useState(false);
  const [fps,         setFps]         = useState(0);
  const [latencyMs,   setLatencyMs]   = useState(0);
  const [detectionsN, setDetectionsN] = useState(0);

  // ── Render loop — draws current video frame + latest detections every rAF ──
  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const video  = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) { rafId = requestAnimationFrame(draw); return; }

      if (video.readyState >= 2 && video.videoWidth > 0) {
        const maxW  = 1100;
        const scale = Math.min(1, maxW / video.videoWidth);
        const W     = Math.round(video.videoWidth  * scale);
        const H     = Math.round(video.videoHeight * scale);

        if (canvas.width !== W)  canvas.width  = W;
        if (canvas.height !== H) canvas.height = H;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, W, H);
          const dets = detectionsRef.current;
          for (const det of dets) {
            const color = CLASS_COLORS[det.label] ?? '#4A7FBF';
            const [x1n, y1n, x2n, y2n] = det.bbox;
            const x1 = x1n * W, y1 = y1n * H;
            const bw = (x2n - x1n) * W, bh = (y2n - y1n) * H;

            ctx.strokeStyle = color;
            ctx.lineWidth   = 1.5;
            ctx.strokeRect(x1, y1, bw, bh);

            const text  = `${det.label.replace(/_/g, ' ')}  ${Math.round(det.score * 100)}%`;
            ctx.font    = '11px "JetBrains Mono", monospace';
            const tw    = ctx.measureText(text).width;
            const chipH = 17;
            const cy    = Math.max(0, y1 - chipH);
            ctx.fillStyle = 'rgba(255,255,255,0.94)';
            ctx.fillRect(x1, cy, tw + 12, chipH);
            ctx.fillStyle = color;
            ctx.fillRect(x1, cy, 3, chipH);
            ctx.fillStyle = '#111111';
            ctx.fillText(text, x1 + 8, cy + chipH - 5);
          }
        }
      }

      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // ── Detection loop — fires one request at a time, as fast as the API allows ──
  const runDetectionLoop = useCallback(async () => {
    stoppedRef.current = false;

    while (!stoppedRef.current) {
      const video = videoRef.current;
      if (!video || video.paused || video.ended || video.readyState < 2) {
        await new Promise(r => setTimeout(r, 80));
        continue;
      }
      if (inFlightRef.current) {
        await new Promise(r => setTimeout(r, 20));
        continue;
      }

      const currentTs = video.currentTime;
      if (currentTs === lastFrameTsRef.current) {
        await new Promise(r => setTimeout(r, 30));
        continue;
      }
      lastFrameTsRef.current = currentTs;

      inFlightRef.current = true;
      const t0 = performance.now();

      try {
        // Encode current frame to JPEG (downscaled)
        const encode = encodeRef.current ?? (encodeRef.current = document.createElement('canvas'));
        const scale = Math.min(1, ENCODE_LONG_EDGE / Math.max(video.videoWidth, video.videoHeight));
        encode.width  = Math.round(video.videoWidth  * scale);
        encode.height = Math.round(video.videoHeight * scale);
        const ectx = encode.getContext('2d');
        if (!ectx) throw new Error('Canvas 2D unavailable');
        ectx.drawImage(video, 0, 0, encode.width, encode.height);

        const b64 = await new Promise<string>((resolve, reject) => {
          encode.toBlob(async blob => {
            if (!blob) return reject(new Error('Encode failed'));
            const buf = await blob.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let binary = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
            }
            resolve(btoa(binary));
          }, 'image/jpeg', JPEG_QUALITY);
        });

        const res = await fetch('/api/detect', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ image: b64, conf_threshold: confThreshold }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: DetectionResponse = await res.json();
        if (data.error) throw new Error(data.error);

        const dets = responseToDetections(data);
        detectionsRef.current = dets;

        // Rolling stats
        const dt = performance.now() - t0;
        latenciesRef.current.push(dt);
        if (latenciesRef.current.length > 20) latenciesRef.current.shift();

        const now = performance.now();
        timestamps.current.push(now);
        timestamps.current = timestamps.current.filter(t => t > now - 3000);

        setLatencyMs(latenciesRef.current.reduce((a, b) => a + b, 0) / latenciesRef.current.length);
        setFps(timestamps.current.length / 3);
        setDetectionsN(dets.length);
        onStats?.({
          fps:        timestamps.current.length / 3,
          latencyMs:  dt,
          detections: dets,
        });
      } catch (err) {
        console.error('[video inference]', err);
        await new Promise(r => setTimeout(r, 400));
      } finally {
        inFlightRef.current = false;
      }
    }
  }, [confThreshold, onStats]);

  useEffect(() => {
    if (!ready) return;
    if (running) {
      runDetectionLoop();
    } else {
      stoppedRef.current = true;
    }
    return () => { stoppedRef.current = true; };
  }, [ready, running, runDetectionLoop]);

  // ── Video handlers ────────────────────────────────────────────────────────
  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  return (
    <div style={{ position: 'relative' }}>
      {/* Hidden video — source for the canvas */}
      <video
        ref={videoRef}
        src={videoSrc}
        muted
        playsInline
        loop
        onLoadedData={() => setReady(true)}
        onPlay={()  => setPlaying(true)}
        onPause={() => setPlaying(false)}
        style={{ display: 'none' }}
      />

      {/* Visible canvas */}
      <canvas
        ref={canvasRef}
        className="animate-fade-in block max-w-full"
        style={{ border: '1px solid #EAEAEA', display: 'block', cursor: 'pointer' }}
        onClick={togglePlay}
      />

      {/* Stats overlay */}
      <div
        style={{
          position: 'absolute', bottom: 12, left: 12,
          display: 'flex', gap: 8, flexWrap: 'wrap',
        }}
      >
        <span className="pill" style={{ background: 'rgba(255,255,255,0.95)' }}>
          <span className="dot-blink" style={{ background: playing ? '#27AE60' : '#CCCCCC' }} />
          {playing ? 'LIVE' : 'PAUSED'}
        </span>
        <span className="pill" style={{ background: 'rgba(255,255,255,0.95)', fontFamily: 'JetBrains Mono, monospace' }}>
          {fps.toFixed(1)} fps
        </span>
        <span className="pill" style={{ background: 'rgba(255,255,255,0.95)', fontFamily: 'JetBrains Mono, monospace' }}>
          {latencyMs ? `${latencyMs.toFixed(0)} ms` : '— ms'}
        </span>
        <span className="pill" style={{ background: 'rgba(255,255,255,0.95)' }}>
          {detectionsN} objects
        </span>
      </div>

      {/* Play/pause overlay button — appears when paused */}
      {!playing && (
        <button
          onClick={togglePlay}
          style={{
            position: 'absolute', inset: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(255,255,255,0.3)',
            border: 'none', cursor: 'pointer',
          }}
          aria-label="Play video"
        >
          <span
            style={{
              width: 72, height: 72,
              border: '1px solid #111', background: 'rgba(255,255,255,0.92)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <svg width="22" height="24" viewBox="0 0 22 24" fill="none">
              <polygon points="4,2 20,12 4,22" fill="#111" />
            </svg>
          </span>
        </button>
      )}
    </div>
  );
}
