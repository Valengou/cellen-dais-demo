'use client';

import { useEffect, useRef } from 'react';
import { Detection, CLASS_COLORS } from '@/lib/types';

interface Props {
  imageSrc:   string;
  detections: Detection[];
}

export default function DetectionCanvas({ imageSrc, detections }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      const maxW  = 1100;
      const scale = Math.min(1, maxW / img.naturalWidth);
      const W     = Math.round(img.naturalWidth  * scale);
      const H     = Math.round(img.naturalHeight * scale);

      canvas.width  = W;
      canvas.height = H;

      ctx.drawImage(img, 0, 0, W, H);

      detections.forEach(det => {
        const color = CLASS_COLORS[det.label] ?? '#4A7FBF';
        const [x1n, y1n, x2n, y2n] = det.bbox;
        const x1 = x1n * W, y1 = y1n * H;
        const bw  = (x2n - x1n) * W;
        const bh  = (y2n - y1n) * H;

        // Box — clean, 1.5px stroke, no glow
        ctx.strokeStyle = color;
        ctx.lineWidth   = 1.5;
        ctx.shadowBlur  = 0;
        ctx.strokeRect(x1, y1, bw, bh);

        // Label chip — white background, dark text, 1px border in class color
        const label   = det.label.replace(/_/g, ' ');
        const pct     = `${Math.round(det.score * 100)}%`;
        const text    = `${label}  ${pct}`;

        ctx.font       = '11px "JetBrains Mono", monospace';
        const textW    = ctx.measureText(text).width;
        const chipH    = 18;
        const chipX    = x1;
        const chipY    = Math.max(0, y1 - chipH);
        const chipW    = textW + 12;

        // White chip background
        ctx.fillStyle   = 'rgba(255,255,255,0.95)';
        ctx.fillRect(chipX, chipY, chipW, chipH);

        // Colour left border
        ctx.fillStyle = color;
        ctx.fillRect(chipX, chipY, 3, chipH);

        // Text
        ctx.fillStyle = '#111111';
        ctx.fillText(text, chipX + 8, chipY + chipH - 5);
      });
    };

    img.src = imageSrc;
  }, [imageSrc, detections]);

  return (
    <canvas
      ref={canvasRef}
      className="animate-fade-in block max-w-full"
      style={{ border: '1px solid #EAEAEA', display: 'block' }}
    />
  );
}
