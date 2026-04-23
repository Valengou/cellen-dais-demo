import { DetectionResponse } from './types';

const DETECT_URL = '/api/detect';

// Downscale long-edge before upload — model sees 576px anyway, and this keeps
// the JSON body under Vercel's 4.5 MB serverless function limit.
const ENCODE_LONG_EDGE = 1280;
const JPEG_QUALITY     = 0.85;

/** Loads a File as an HTMLImageElement. */
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload  = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

/**
 * Downscales the file (if needed) and returns a base64 JPEG without the
 * data: prefix. Keeps upload small enough for Vercel's 4.5 MB body limit.
 */
export async function fileToBase64(file: File): Promise<string> {
  const img = await loadImage(file);
  const longEdge = Math.max(img.naturalWidth, img.naturalHeight);
  const scale    = Math.min(1, ENCODE_LONG_EDGE / longEdge);
  const w        = Math.round(img.naturalWidth  * scale);
  const h        = Math.round(img.naturalHeight * scale);

  const canvas = document.createElement('canvas');
  canvas.width  = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(img, 0, 0, w, h);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      b => b ? resolve(b) : reject(new Error('Encode failed')),
      'image/jpeg',
      JPEG_QUALITY,
    );
  });

  const buf   = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary  = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Sends an image to the detection API and returns results.
 * Uses a 90-second timeout to tolerate Modal cold starts.
 */
export async function detectObjects(
  base64Image: string,
  confThreshold = 0.25,
  onColdStart?: () => void,
): Promise<DetectionResponse> {
  const controller  = new AbortController();
  const timeoutId   = setTimeout(() => {
    onColdStart?.();
  }, 8_000);  // show "warming GPU…" message if no reply within 8 s

  const hardTimeout = setTimeout(() => controller.abort(), 90_000);

  try {
    const res = await fetch(DETECT_URL, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ image: base64Image, conf_threshold: confThreshold }),
      signal:  controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new Error(`Server error ${res.status}: ${text}`);
    }

    const data: DetectionResponse = await res.json();
    if (data.error) throw new Error(data.error);
    return data;
  } finally {
    clearTimeout(timeoutId);
    clearTimeout(hardTimeout);
  }
}
