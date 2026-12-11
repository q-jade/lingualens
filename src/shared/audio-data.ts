/**
 * Audio file helpers for the side panel's audio mode, mirroring the
 * `image-data.ts` conventions: helpers throw bare `Error('CODE')` and the
 * entry point maps codes to i18n keys. Runs in extension pages (side panel);
 * `dataUrlToBlob` also runs in the background service worker.
 */

/**
 * Maximum accepted source audio size, in bytes. This is a CLIENT-SIDE guard,
 * not a copy of any backend's limit: the file is read fully into memory,
 * inflated ~33% as a base64 data URL (Blobs do not survive
 * `runtime.sendMessage`), and copied again in the service worker — a huge
 * file would exhaust the side panel's memory before any server saw it.
 * Backend limits (e.g. Zhipu's 30 s, MiniMax's 50 MB) are smaller in practice
 * or reported by the server itself, with the real number in the error message.
 *
 * Client-side segmentation (Step 1b) dissolves the TRANSPORT half of this
 * guard (every segment is small) but not the memory half: decoding shifts the
 * cost to `decodeAudioData`, whose PCM output scales with DURATION × sample
 * rate × channels, decoupled from the compressed file size. The cap should
 * then migrate from bytes to a duration limit, checkable from metadata
 * (`readAudioDuration`) without decoding.
 */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/**
 * File extensions routed to the audio mode. Video containers (mp4/webm) are
 * deliberately excluded — v1 accepts audio only.
 */
export const AUDIO_FILE_EXTENSION = /\.(mp3|wav|m4a|aac|oga|ogg|opus|flac|mpeg|mpga)$/i;

/**
 * Identify an audio container from its magic bytes, returning a normalized
 * MIME type or null when the signature is unknown.
 *
 * The bytes decide, not `blob.type` (same rule as `sniffImageMimeFromBytes`):
 * file pickers and drag & drop usually supply a type, but pasted or renamed
 * files may not. WAV lives in a RIFF container (`RIFF` … `WAVE`) — checking
 * the second tag keeps WebP images out. MP3 frames start with an 11-bit sync
 * word (0xFF followed by 0xE0-masked 0xE0); ID3v2-tagged files start `ID3`.
 */
export function sniffAudioMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  const tag = (offset: number, length: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));

  if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WAVE') return 'audio/wav';
  if (tag(0, 4) === 'OggS') return 'audio/ogg';
  if (tag(0, 4) === 'fLaC') return 'audio/flac';
  if (tag(0, 3) === 'ID3') return 'audio/mpeg';
  // MPEG audio frame sync: 11 set bits, then a valid version/layer combo.
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  // ISO-BMFF audio: an `ftyp` box at offset 4, the M4A brand at offset 8.
  if (tag(4, 4) === 'ftyp' && /^(M4A|M4B|mp42|isom)/.test(tag(8, 4))) {
    return 'audio/mp4';
  }
  return null;
}

/**
 * Decode a data URL back into a Blob (background side; the SW receives audio
 * as a data URL because Blobs do not survive `runtime.sendMessage`).
 * Fetching a `data:` URL is synchronous-ish and works in every extension
 * context. Throws `AUDIO_READ_FAILED` on a malformed payload.
 */
export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  try {
    return await (await fetch(dataUrl)).blob();
  } catch {
    throw new Error('AUDIO_READ_FAILED');
  }
}

/**
 * SHA-256 of the file bytes, hex-encoded — the transcription cache identity.
 * The cache layer hashes its key input with a cheap FNV-1a loop, which must
 * never see a multi-megabyte base64 data URL; a fixed-length digest keeps the
 * key stable and small regardless of file size.
 */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const buffer: ArrayBuffer = bytes instanceof Uint8Array
    ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    : bytes;
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Probe the duration of an audio data URL via a hidden `Audio` element
 * (extension pages only — the SW has no DOM). Resolves 0 on any failure,
 * mirroring `readImageSize`'s tolerance: the duration is display metadata,
 * never load-bearing.
 */
export function readAudioDuration(dataUrl: string): Promise<number> {
  return new Promise<number>((resolve) => {
    const audio = new Audio();
    const finish = (value: number) => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('error', onError);
      resolve(value);
    };
    const onLoaded = () => {
      finish(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const onError = () => finish(0);
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('error', onError);
    audio.src = dataUrl;
  });
}

/** Format seconds as `m:ss` (transcript timestamps and file metadata). */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * File extension for the multipart upload, derived from the sniffed MIME
 * type. STT servers infer the container from the filename, so the part must
 * carry a plausible one. Falls back to the MIME subtype.
 */
export function audioExtensionForMime(mimeType: string): string {
  const map: Record<string, string> = {
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/flac': 'flac',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/webm': 'webm',
  };
  return map[mimeType] ?? (mimeType.split('/')[1] || 'bin');
}
