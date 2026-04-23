import { NextRequest, NextResponse } from 'next/server';

// Allow up to 90 seconds — Modal cold starts can take ~30–60 s
export const maxDuration = 90;
export const runtime     = 'nodejs';

const MODAL_URL = process.env.MODAL_DETECT_URL;

if (!MODAL_URL && process.env.NODE_ENV === 'production') {
  console.warn('[detect] MODAL_DETECT_URL is not set — requests will fail.');
}

export async function POST(req: NextRequest) {
  if (!MODAL_URL) {
    return NextResponse.json(
      { error: 'MODAL_DETECT_URL environment variable is not configured.' },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const controller = new AbortController();
  const timeoutId  = setTimeout(() => controller.abort(), 88_000);

  try {
    const upstream = await fetch(MODAL_URL, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
      signal:  controller.signal,
    });

    clearTimeout(timeoutId);

    const data = await upstream.json();

    return NextResponse.json(data, { status: upstream.status });
  } catch (err: unknown) {
    clearTimeout(timeoutId);

    if (err instanceof Error && err.name === 'AbortError') {
      return NextResponse.json(
        { error: 'Request to Modal timed out (88 s). The GPU container may be starting up — try again in a moment.' },
        { status: 504 },
      );
    }

    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unknown proxy error.' },
      { status: 502 },
    );
  }
}
