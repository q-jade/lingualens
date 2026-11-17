/**
 * Image → data URL helpers, shared by the background service worker and the
 * extension pages (the side panel loads images itself).
 *
 * The browser context matters: in the background, MV3 host permissions bypass
 * page CSP/CORS and cross-origin pixels cannot be read from a page canvas
 * (taint). Page-scoped `blob:` URLs are therefore rejected here — the content
 * script resolves those by rasterizing the image it already displays.
 */

/** Longest edge sent to a vision model, in pixels. */
const MAX_IMAGE_EDGE = 1568;

/** Maximum accepted source image size, in bytes. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Encode a blob as a data URL. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('IMAGE_READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}

/** Bytes read to identify a container — WebP's VP8X payload starts at 12. */
const SNIFF_BYTES = 40;

/**
 * Identify an image container from its magic bytes, returning a normalized
 * MIME type or null when the signature is unknown.
 *
 * The bytes decide, not `blob.type`: servers routinely serve images as
 * `application/octet-stream` or with an empty type, and `res.blob()` copies
 * whatever the server claimed. WebP lives in a RIFF container (`RIFF` …
 * `WEBP`), so checking the second tag keeps WAV (`RIFF` … `WAVE`) out.
 */
async function sniffImageMime(blob: Blob): Promise<string | null> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer());
  } catch {
    return null;
  }
  if (bytes.length < 12) return null;
  const tag = (offset: number, length: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));

  if (bytes[0] === 0x89 && tag(1, 3) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (tag(0, 4) === 'GIF8') return 'image/gif';
  if (tag(0, 2) === 'BM') return 'image/bmp';
  if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') return 'image/webp';
  // ISO-BMFF: an `ftyp` box at offset 4, the brand id at offset 8.
  if (tag(4, 4) === 'ftyp' && (tag(8, 4) === 'avif' || tag(8, 4) === 'avis')) {
    return 'image/avif';
  }
  return null;
}

/**
 * Encode format for a downscaled image. Chromium's `convertToBlob` encodes
 * only PNG, JPEG and WebP — any other `type` silently falls back to PNG — so
 * the three formats it can preserve are kept and everything else (GIF, BMP,
 * AVIF, …) becomes PNG, which is lossless and keeps alpha.
 *
 * Keeping WebP matters: the previous PNG-or-JPEG choice re-encoded a
 * transparent WebP (or GIF/BMP) as JPEG, painting the transparent areas
 * opaque. Note the canvas holds only the first frame of an animated image,
 * which is all a vision model reads anyway.
 */
async function downscaleTargetMime(blob: Blob): Promise<string> {
  const mime = (await sniffImageMime(blob)) ?? blob.type;
  return mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp'
    ? mime
    : 'image/png';
}

/**
 * Downscale an image blob so its longest edge is at most 1568 px. Vision
 * models resize to ~1568 px on the long edge internally anyway, so this
 * loses no translation fidelity while cutting the payload (and token
 * cost) dramatically for large screenshots. Returns the original blob
 * when it is already small enough or cannot be decoded here (e.g. SVG) —
 * the caller then sends it as-is.
 *
 * Downscaling re-encodes, so the output format follows `downscaleTargetMime`
 * rather than the source: PNG, JPEG and WebP are preserved, other formats
 * become PNG.
 */
export async function downscaleImageBlob(blob: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return blob;
  }
  try {
    const maxEdge = Math.max(bitmap.width, bitmap.height);
    if (maxEdge <= MAX_IMAGE_EDGE) return blob;
    const scale = MAX_IMAGE_EDGE / maxEdge;
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = await downscaleTargetMime(blob);
    return await canvas.convertToBlob({ type, quality: 0.9 });
  } catch {
    return blob;
  } finally {
    bitmap.close();
  }
}

/**
 * Download an image and return it as a data URL. `data:` URLs are returned
 * as-is; `blob:` URLs are rejected because they are page-scoped and must be
 * resolved by the page instead (see `resolveImageDataUrl` in the background
 * entry point). Large images are downscaled before encoding.
 */
export async function fetchImageAsDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  if (url.startsWith('blob:')) throw new Error('BLOB_IMAGE');
  const res = await fetch(url);
  if (!res.ok) {
    console.warn(`[LinguaLens] Image fetch failed: ${res.status} ${url}`);
    throw new Error('IMAGE_FETCH_FAILED');
  }
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error('NOT_AN_IMAGE');
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');
  const scaled = await downscaleImageBlob(blob);
  return blobToDataUrl(scaled);
}
