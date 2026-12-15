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

/**
 * Image extensions recognized when the picker/drop supplied no MIME type, and
 * when classifying a pasted or dragged link. Shared with media-url.ts.
 */
export const IMAGE_FILE_EXTENSION = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;

/**
 * Encode a blob as a data URL. Format-agnostic despite living here (audio
 * reuses it); `errorCode` names the media being read so callers map the
 * failure to the right message — the default keeps the image semantics.
 */
export function blobToDataUrl(blob: Blob, errorCode = 'IMAGE_READ_FAILED'): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(errorCode));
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
function sniffImageMimeFromBytes(bytes: Uint8Array): string | null {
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

/** First `SNIFF_BYTES` bytes of a blob, or null when they cannot be read. */
async function headBytes(blob: Blob): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer());
  } catch {
    return null;
  }
}

async function sniffImageMime(blob: Blob): Promise<string | null> {
  const bytes = await headBytes(blob);
  return bytes ? sniffImageMimeFromBytes(bytes) : null;
}

/**
 * Whether a container stores pixels without lossy compression. Used to pick
 * PNG over JPEG: re-encoding a lossless source as JPEG would throw away
 * detail the source still had (screenshots and diagrams suffer most).
 *
 * WebP needs a second look — it is a RIFF container whose chunks name the
 * codec: `VP8L` is lossless, `VP8 ` is lossy, and `VP8X` is an extended
 * container that only carries flags, with the real bitstream in the chunk
 * that follows. `SNIFF_BYTES` covers exactly the two chunk headers that can
 * appear there (12 and 30), so a `VP8X` whose next chunk is `ALPH` cannot be
 * classified here — it is reported as lossy, and the alpha scan in
 * `transcodeImageDataUrl` still picks PNG for it.
 */
function isLosslessSource(bytes: Uint8Array): boolean {
  const mime = sniffImageMimeFromBytes(bytes);
  if (mime === 'image/png' || mime === 'image/gif' || mime === 'image/bmp') {
    return true;
  }
  if (mime !== 'image/webp') return false;
  const fourcc = (offset: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4));
  // A VP8X payload is 10 bytes, so its bitstream chunk header lands at 30.
  return fourcc(12) === 'VP8L' ||
    (fourcc(12) === 'VP8X' && fourcc(30) === 'VP8L');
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
  if (url.startsWith('blob:')) throw new Error('IMAGE_FETCH_FAILED');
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

/** MIME types every vision endpoint accepts; anything else may be rejected. */
const UNIVERSAL_IMAGE_MIMES = new Set(['image/png', 'image/jpeg']);

/** True when a data URL already carries a format every backend can decode. */
function isUniversalDataUrl(dataUrl: string): boolean {
  const match = /^data:([^;,]+)/i.exec(dataUrl);
  return match !== null && UNIVERSAL_IMAGE_MIMES.has(match[1].toLowerCase());
}

/**
 * Whether any pixel is not fully opaque. Only formats that can carry alpha
 * need this scan, and it is skipped entirely for lossless sources (PNG is
 * already the answer there).
 */
function hasTransparency(
  ctx: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  const { data } = ctx.getImageData(0, 0, width, height);
  // Alpha is the 4th byte of each pixel; a 32-bit view reads it with one shift
  // instead of a per-byte loop. The shift is unsigned on purpose: `& 0xff000000`
  // yields a SIGNED int32 (-16777216) while the literal is a positive double,
  // so comparing the masked value against the literal is always true.
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] >>> 24 !== 0xff) return true;
  }
  return false;
}

/**
 * Re-encode an image data URL as PNG or JPEG for backends that cannot decode
 * other formats (WebP being the common one — llama.cpp's mtmd only reads it
 * through an ffmpeg build, so LM Studio and self-hosted llama.cpp gateways
 * reject it without ffmpeg on PATH).
 *
 * PNG is chosen when the source is lossless or has transparent pixels, JPEG
 * otherwise: PNG keeps detail and alpha but is far larger, and a lossy source
 * has no detail left to preserve. PNG/JPEG input is returned untouched, so
 * enabling this costs nothing for the formats every backend already accepts.
 *
 * Best effort by design: an undecodable payload (SVG) or any failure returns
 * the input unchanged rather than failing the translation.
 */
export async function transcodeImageDataUrl(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith('data:') || isUniversalDataUrl(dataUrl)) return dataUrl;

  let bitmap: ImageBitmap;
  let lossless = false;
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bytes = await headBytes(blob);
    lossless = bytes ? isLosslessSource(bytes) : false;
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return dataUrl;
  }

  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.drawImage(bitmap, 0, 0);
    // Short-circuits: a lossless source is PNG without scanning any pixels.
    const type = lossless || hasTransparency(ctx, bitmap.width, bitmap.height)
      ? 'image/png'
      : 'image/jpeg';
    const encoded = await canvas.convertToBlob({ type, quality: 0.9 });
    return await blobToDataUrl(encoded);
  } catch {
    return dataUrl;
  } finally {
    bitmap.close();
  }
}
