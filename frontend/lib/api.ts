import { DetectionResponse } from './types';

const DETECT_URL = '/api/detect';

/** Converts a File/Blob to base64 string (without the data: prefix). */
export async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]);  // strip "data:...;base64,"
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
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
