/**
 * Speech-to-text providers — a provider family PARALLEL to the translation
 * providers (`base.ts`), not part of it: the Whisper protocol shares no
 * request/response shape with chat completions, and pure-STT servers have no
 * chat capability at all. Kept in `providers/` for symmetry.
 *
 * v1 implements a single wire protocol (`openai-audio`): the de-facto
 * standard `POST {baseUrl}/audio/transcriptions` multipart endpoint served by
 * OpenAI, Groq, and self-hosted gateways (speaches, vLLM, Xinference…).
 */
import type { SttProviderConfig, TranscribeRequest, TranscriptSegment } from '../shared/types';
import { audioExtensionForMime, dataUrlToBlob } from '../shared/audio-data';
import { getSttDialect } from './stt-dialect';

/**
 * Marker error: the endpoint rejected the request in a way that an OPTIONAL
 * field (i.e. `response_format`) could plausibly explain — a validation
 * failure (400/422). The caller recovers by retrying without the field.
 * Mirrors `StreamCapabilityError`'s contract: transient failures (network
 * errors, 5xx, 429) must never be classified this way, or one hiccup would
 * poison the circuit-breaker memory. Unlike the streaming case, other 4xx
 * (401/403/404/413/415) are NOT capability rejections either: an auth or
 * routing failure says nothing about field support, and recording it would
 * both poison the memory and trigger a pointless retry.
 */
export class SttCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SttCapabilityError';
  }
}

export function isSttCapabilityRejection(err: unknown): boolean {
  return err instanceof SttCapabilityError;
}

/**
 * Per-call options the ORCHESTRATION layer owns — the STT counterpart of
 * `TranslateCallOptions`. Everything describing the audio itself travels on
 * `TranscribeRequest`; what stays here is decided per attempt, not per file.
 */
export interface SttCallOptions {
  /**
   * Request `verbose_json` (segment timestamps). Servers that reject the
   * field answer with a capability error so the caller can retry without it;
   * servers that ignore it simply return `{ text }`.
   */
  verboseJson: boolean;
  signal?: AbortSignal;
}

export interface SttProvider {
  transcribe(request: TranscribeRequest, options?: SttCallOptions): Promise<TranscriptSegment[]>;
  /** Resolves true when the endpoint is reachable and the key is accepted. */
  testConnection(): Promise<boolean>;
}

/** `verbose_json` response; only the fields this provider consumes are typed. */
interface TranscriptionResponse {
  text?: string;
  segments?: Array<{ start?: number; end?: number; text?: string }>;
  error?: { message?: string } | string;
}

/**
 * Whisper-compatible `/audio/transcriptions` client.
 *
 * Response handling is deliberately tolerant: with `verbose_json` the server
 * returns `{ text, segments[] }`; without it (or when the field was silently
 * ignored) only `{ text }`. Both collapse to `TranscriptSegment[]` — a
 * timestamp-less transcript is a single segment, so "no timestamps" is an
 * absence in the data model, not a special case downstream.
 */
export class OpenAiAudioSttProvider implements SttProvider {
  constructor(private readonly config: SttProviderConfig) {}

  private get baseUrl(): string {
    return this.config.baseUrl.replace(/\/+$/, '');
  }

  /**
   * Build the multipart body. Decoding the request's data URL back into a
   * Blob is a WIRE-FORMAT detail of this protocol (multipart needs a Blob,
   * and the filename's extension is how the server identifies the container)
   * — not something the caller should have to do.
   *
   * Optional fields are gated by the vendor dialect: a brand known not to
   * accept one never receives it, so the caller's optimistic `verboseJson`
   * request degrades here instead of provoking a 400.
   */
  private async buildForm(
    request: TranscribeRequest,
    options: SttCallOptions,
  ): Promise<FormData> {
    const dialect = getSttDialect(this.config.baseUrl);
    const audio = await dataUrlToBlob(request.audio);
    const form = new FormData();
    form.append('file', audio, `audio.${audioExtensionForMime(request.mimeType)}`);
    if (this.config.model?.trim()) form.append('model', this.config.model.trim());
    if (dialect.supportsLanguage && request.language && request.language !== 'auto') {
      form.append('language', request.language);
    }
    if (dialect.supportsVerboseJson && options.verboseJson) {
      form.append('response_format', 'verbose_json');
    }
    return form;
  }

  /**
   * Classify a failed response: only validation statuses (400/422) can mean
   * "the endpoint rejects a request field" (typically `response_format` on a
   * strict gateway) — a capability rejection recoverable by retrying with
   * fewer fields. Everything else (auth, routing, payload too large, 5xx,
   * 429) is an ordinary failure.
   *
   * The message follows the same convention as the translation providers
   * (`API error ${status}: ${body}`): a raw, detailed string the router
   * passes through untouched and the UI shows verbatim — a 401 (bad key),
   * 413 (file too large for this server) or 415 (unsupported format) is
   * something the user can fix. The classification travels in the error
   * TYPE, not the text.
   */
  private failure(status: number, detail: string): Error {
    const message = `STT error ${status}: ${detail}`;
    return status === 400 || status === 422
      ? new SttCapabilityError(message)
      : new Error(message);
  }

  async transcribe(
    request: TranscribeRequest,
    options?: SttCallOptions,
  ): Promise<TranscriptSegment[]> {
    const opts = options ?? { verboseJson: false };
    const headers: Record<string, string> = {};
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    // No Content-Type: fetch sets the multipart boundary itself.

    const res = await fetch(`${this.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      signal: opts.signal,
      body: await this.buildForm(request, opts),
    });

    if (!res.ok) {
      throw this.failure(res.status, (await res.text()).slice(0, 300));
    }

    let data: TranscriptionResponse;
    try {
      data = (await res.json()) as TranscriptionResponse;
    } catch {
      throw new Error('STT error: malformed JSON response');
    }

    if (Array.isArray(data.segments) && data.segments.length > 0) {
      return data.segments
        .filter((s) => typeof s.text === 'string' && s.text.trim() !== '')
        .map((s) => ({ start: s.start, end: s.end, text: s.text!.trim() }));
    }
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    // An empty transcript is a valid result (silence) — the caller maps it to
    // the localized "no speech" message; do not throw here.
    return text ? [{ text }] : [];
  }

  async testConnection(): Promise<boolean> {
    // The Whisper protocol has no cheap unauthenticated probe (no /models on
    // pure-STT gateways), so send a tiny silent WAV and accept any answer
    // that is not an auth/routing failure: 4xx other than 401/403/404 still
    // proves the endpoint exists and the key works.
    try {
      const headers: Record<string, string> = {};
      if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
      const form = new FormData();
      form.append('file', new Blob([SILENT_WAV_BYTES], { type: 'audio/wav' }), 'probe.wav');
      if (this.config.model?.trim()) form.append('model', this.config.model.trim());
      const res = await fetch(`${this.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: form,
      });
      if (res.ok) return true;
      return res.status !== 401 && res.status !== 403 && res.status !== 404;
    } catch {
      return false;
    }
  }
}

/**
 * 0.1 s of 8 kHz mono silence, a valid WAV for the connection probe — the
 * smallest payload every Whisper backend accepts.
 */
const SILENT_WAV_BYTES = buildSilentWav();

function buildSilentWav(): Uint8Array<ArrayBuffer> {
  const sampleRate = 8000;
  const samples = sampleRate / 10; // 100 ms
  const dataSize = samples * 2; // 16-bit mono
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeTag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeTag(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeTag(36, 'data');
  view.setUint32(40, dataSize, true);
  // Sample data stays zeroed = silence.
  return new Uint8Array(buf);
}

/** Factory over the protocol union — the STT counterpart of `manager.ts`. */
export function createSttProvider(config: SttProviderConfig): SttProvider {
  switch (config.protocol) {
    case 'openai-audio':
      return new OpenAiAudioSttProvider(config);
    default: {
      const unknown: never = config.protocol;
      throw new Error(`Unknown STT protocol: ${String(unknown)}`);
    }
  }
}
