/**
 * Media URL helpers for the side panel's paste/drag/drop routing.
 *
 * Links copied from a webpage player rarely carry a useful MIME type in the
 * clipboard, and stream endpoints often have no file extension at all. The
 * classifier combines a cheap extension check with an optional HEAD probe so
 * audio and image links share one routing path.
 */
import { AUDIO_FILE_EXTENSION } from './audio-data';
import { IMAGE_FILE_EXTENSION } from './image-data';

export type MediaKind = 'audio' | 'image';

/** How long a single HEAD probe may take before it is treated as unknown. */
const PROBE_TIMEOUT_MS = 3000;

/** True for page-scoped `blob:` URLs, which extension pages cannot fetch. */
export function isBlobUrl(url: string): boolean {
  return /^blob:/i.test(url);
}

/**
 * Return `text` when it is exactly one URL (http, https or blob) and null
 * otherwise. Multi-line text and text containing other words stay ordinary
 * clipboard text.
 */
export function extractSingleUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (isBlobUrl(trimmed)) return trimmed.length > 5 ? trimmed : null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Classify a URL by its path extension. Query and hash are ignored by
 * `URL.pathname`; a malformed or extensionless URL returns null so the caller
 * can fall back to a Content-Type probe.
 */
export function mediaKindFromExtension(url: string): MediaKind | null {
  if (isBlobUrl(url)) return null;
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  if (AUDIO_FILE_EXTENSION.test(pathname)) return 'audio';
  if (IMAGE_FILE_EXTENSION.test(pathname)) return 'image';
  return null;
}

/**
 * Ask the server what a URL serves via HEAD and map its Content-Type to a
 * media kind. Any failure (CORS, 405, timeout, non-media type) returns null:
 * the probe is a best-effort hint, never an error.
 */
export async function probeMediaKind(url: string): Promise<MediaKind | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!res.ok) return null;
    const mimeType = (res.headers.get('content-type') ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.startsWith('image/')) return 'image';
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
