export interface TranslateRequest {
  text: string;
  sourceLang: string;
  targetLang: string;
  /**
   * True when the request comes from a source that supports the supplementary
   * prompt (selection, popup, side panel). Page translation omits it, so the
   * additional prompt never applies there.
   */
  applyAdditionalPrompt?: boolean;
}

/**
 * Translate the text inside an image (selection covering an image, or the
 * image context menu). Page translation never carries images; the popup and
 * side panel have no image entry point yet, but the request shape is already
 * prepared for them (`cacheKey` for URL-less images plus the streaming port),
 * so adding one needs no protocol change.
 */
export interface TranslateImageRequest {
  /** Image URL (http/https/data/blob) — panel preview and default cache key. */
  imageUrl: string;
  /**
   * Image as a data URL. Filled in by the background (fetch, or content-script
   * canvas extraction as fallback) before the provider call — providers must
   * not read `imageUrl` directly (blob: URLs are page-scoped).
   */
  image?: string;
  /**
   * Cache identity for images that have no stable URL — entry points reading a
   * local file (file picker, paste, drag & drop) pass the data URL here, since
   * the pixels are the only identity they have. The cache layer hashes this
   * value, so a multi-megabyte data URL is never persisted verbatim. Falls back
   * to `imageUrl` when omitted (the page-image case).
   */
  cacheKey?: string;
  sourceLang: string;
  targetLang: string;
}

export interface TranslateResult {
  translated: string;
  provider: string;
  cached: boolean;
  tokensUsed?: number;
}

/**
 * Wire protocol of a speech-to-text provider. Chosen when the provider is
 * added (via a preset) and fixed afterwards — a base URL edit cannot change
 * the protocol, because generic URLs carry no distinguishing feature. The
 * union leaves room for streaming protocols (e.g. DeepL Voice WebSocket)
 * without touching stored configs.
 */
export type SttProtocol = 'openai-audio' | 'minimax';

/**
 * Speech-to-text provider — an entity PARALLEL to translation providers, not
 * a flag on them: under an STT protocol the transcription model is never
 * the chat model, and pure-STT servers (self-hosted gateways) have no chat
 * capability at all, so they must not pollute the translation provider chain.
 * Deliberately carries no prompt/thinking/image fields — none apply to ASR.
 */
export interface SttProviderConfig {
  id: string;
  protocol: SttProtocol;
  name: string;
  enabled: boolean;
  baseUrl: string;
  apiKey?: string;
  /** ASR model id, e.g. `whisper-1`. */
  model?: string;
}

/**
 * One transcribed segment. Timestamps are OPTIONAL by design: backends that
 * do not support `verbose_json` (or reject it) yield a single segment with
 * text only — the absence is expressed in the data model, not in UI branches.
 */
export interface TranscriptSegment {
  /** Segment start in seconds from the beginning of the audio. */
  start?: number;
  /** Segment end in seconds. */
  end?: number;
  text: string;
}

/**
 * Transcription request. The audio travels as a data URL (same pattern as
 * `TranslateImageRequest.image`); `cacheKey` is the SHA-256 of the file bytes
 * computed in the side panel — the cache layer hashes its key input, but a
 * multi-megabyte data URL must not be fed through it.
 */
export interface TranscribeRequest {
  audio: string;
  mimeType: string;
  /**
   * Cache identity: the SHA-256 of the audio bytes. REQUIRED — an optional
   * field invited callers to omit it, and the old empty-string fallback made
   * every key-less request collide on one entry (one audio silently reusing
   * another's transcript). The caller always has the digest; there is no
   * meaningful transcription without one.
   */
  cacheKey: string;
  /** Source-language hint; unset/'auto' = let the ASR model detect. */
  language?: string;
}

export interface TranscribeResult {
  segments: TranscriptSegment[];
  /** Full transcript: segment texts joined with newlines. */
  text: string;
  provider: string;
  cached: boolean;
}

/** Snapshot of the background translation cache, shown on the options page. */
export interface CacheStats {
  /** Number of cached entries currently held in memory. */
  size: number;
  /** Entry limit after which the oldest entries are evicted. */
  maxSize: number;
  /**
   * Bytes used by the persisted cache in `storage.local`. Approximate: the
   * debounced write is flushed before measuring, but browser bookkeeping may
   * differ slightly between engines.
   */
  bytes: number;
}

/**
 * Port names of the two long-lived streaming channels. Text and image
 * translation use separate ports because their orchestration differs (provider
 * chain filter, prompt, cache namespace) — and because it keeps the existing
 * text protocol untouched.
 */
export const STREAM_PORT_NAME = 'translate-stream';
export const IMAGE_STREAM_PORT_NAME = 'translate-image-stream';

/**
 * Messages exchanged on a streaming runtime Port (long-lived connection): the
 * UI sends `start` once, the background answers with any number of `chunk`
 * messages followed by exactly one `done` or `error`. `ping` is a keepalive
 * heartbeat for silent windows (such as the non-stream fallback) so Chrome
 * does not terminate the idle service worker. Ports are needed because
 * `runtime.sendMessage` can only return a single response and cannot carry a
 * stream.
 *
 * Generic over the request type so text and image streaming share one protocol
 * definition instead of duplicating the chunk/done/error shape.
 */
export type StreamPortMessages<P> =
  | { type: 'start'; payload: P }
  | { type: 'chunk'; delta: string }
  | { type: 'ping' }
  | { type: 'done'; result: TranslateResult }
  | { type: 'error'; error: string };

export type StreamPortMessage = StreamPortMessages<TranslateRequest>;
export type ImageStreamPortMessage = StreamPortMessages<TranslateImageRequest>;

/**
 * Port name of the transcription channel. The protocol is one-shot — one
 * `start`, answered by exactly one `done` or `error` — but it still travels
 * over a Port because that is the only cancellation channel: a port
 * disconnect aborts the upload, which `runtime.sendMessage` cannot do.
 * `ping` heartbeats keep the service worker alive while the upload/inference
 * runs silently (in production there is no dev-server keepalive).
 */
export const TRANSCRIBE_PORT_NAME = 'transcribe-audio';

/** Messages on the transcription port (one-shot, plus keepalive `ping`). */
export type TranscribePortMessage =
  | { type: 'start'; payload: TranscribeRequest }
  | { type: 'ping' }
  | { type: 'done'; result: TranscribeResult }
  | { type: 'error'; error: string };

/**
 * Port name of the page-translation request channel. Page translation sends
 * many independent segment requests and uses the port for the same reason as
 * transcription: `runtime.sendMessage` has no cancellation channel, while a
 * port disconnect aborts every in-flight fetch on the background side (Stop,
 * restore, tab navigation).
 */
export const PAGE_TRANSLATE_PORT_NAME = 'page-translate';

/** Request/response messages on the page-translation port, correlated by id. */
export type PageTranslatePortMessage =
  | { type: 'translate'; id: number; payload: TranslateRequest }
  | { type: 'ping' }
  | { type: 'result'; id: number; response: MessageResponse<TranslateResult> };

export interface ProviderConfig {
  id: string;
  /**
   * The wire protocol, not the vendor. A provider's brand (logo, per-vendor
   * request quirks) is derived from `baseUrl` — see `shared/provider-brand.ts`,
   * which is why OpenAI needs no type of its own.
   */
  type: 'openai-compat' | 'ollama' | 'lmstudio' | 'deepl' | 'google' | 'custom';
  name: string;
  enabled: boolean;
  baseUrl: string;
  apiKey?: string;
  model?: string;
  /** LLM providers only. Default true — skip chain-of-thought for faster translation. */
  disableThinking?: boolean;
  /** LLM providers only. Default true — the provider accepts images (vision model). */
  supportsImage?: boolean;
  /**
   * LLM providers only, and only meaningful while `supportsImage` is on.
   * Default false — images are sent in their original format. When true, an
   * image that is not PNG or JPEG is re-encoded before it is sent, for
   * backends that cannot decode other formats (WebP in particular).
   */
  imageFormatCompat?: boolean;
  /**
   * LLM providers only. Per-provider base prompt override. Unset/blank means
   * "follow the global `promptTemplate` setting" (which itself falls back to
   * the built-in default). No off-state: unlike `additionalPrompt`, an empty
   * base prompt is meaningless, so blanks normalize to unset.
   */
  promptTemplate?: string;
  /**
   * LLM providers only. Per-provider supplementary prompt override, with the
   * same three-state semantics as the global `additionalPrompt`: unset =
   * follow the global setting, empty string = DISABLED for this provider even
   * when the global one is set, any other text = override. Still gated by
   * `applyAdditionalPrompt` (never applies to page translation).
   */
  additionalPrompt?: string;
}

export type ChunkingMode = 'quality' | 'speed';

export type SelectionTriggerMode = 'icon' | 'instant' | 'modifier' | 'off';
export type SelectionModifierKey = 'ctrl' | 'alt' | 'shift';

export interface AppSettings {
  defaultProvider: string;
  /** Ordered provider IDs to try when the default provider fails. May be empty. */
  fallbackProviders: string[];
  defaultTargetLang: string;
  defaultSourceLang: string;
  providers: ProviderConfig[];
  promptTemplate?: string;
  /**
   * Supplementary prompt appended for selection/popup/side-panel translations
   * (never page translation). Empty string disables it; unset falls back to
   * the default template.
   */
  additionalPrompt?: string;
  chunkingMode: ChunkingMode;
  selectionTriggerMode: SelectionTriggerMode;
  selectionModifierKey: SelectionModifierKey;
  /**
   * Speech-to-text providers (independent of `providers`). The list shape is
   * kept even though v1 resolves a single provider, so a future STT fallback
   * chain needs no storage migration.
   */
  sttProviders: SttProviderConfig[];
  /** Id of the STT provider to use. Unset: resolved to the only entry. */
  defaultSttProvider?: string;
}

/**
 * Payload for SAVE_SETTINGS. The two prompt fields additionally accept an
 * explicit `null`: it clears the stored override so the built-in default
 * applies again. `undefined` cannot carry that intent — message serialization
 * (Chrome/Edge) drops undefined-valued keys before the background sees them,
 * so a missing key must mean "leave unchanged" for partial updates.
 */
export type SettingsPatch = Omit<Partial<AppSettings>, 'promptTemplate' | 'additionalPrompt'> & {
  promptTemplate?: string | null;
  additionalPrompt?: string | null;
};

export type MessageType =
  | { type: 'TRANSLATE'; payload: TranslateRequest }
  | { type: 'TRANSLATE_IMAGE'; payload: TranslateImageRequest }
  | { type: 'TRANSCRIBE_AUDIO'; payload: TranscribeRequest }
  | { type: 'VERIFY_CONFIG'; payload: { providerConfig: ProviderConfig } }
  | { type: 'VERIFY_STT_CONFIG'; payload: { sttProviderConfig: SttProviderConfig } }
  | { type: 'LIST_MODELS'; payload: { providerConfig: ProviderConfig } }
  | { type: 'GET_SETTINGS' }
  | { type: 'SAVE_SETTINGS'; payload: SettingsPatch }
  | { type: 'CLEAR_CACHE' }
  | { type: 'GET_CACHE_STATS' };

export type MessageResponse<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string };

/** A selection routed to the side panel from a page without a content script. */
export interface RoutedSidepanelSelection {
  kind: 'selection';
  text: string;
  sourceLang: string;
  targetLang: string;
}

/** An audio URL routed to the side panel from the audio context menu. */
export interface RoutedSidepanelAudio {
  kind: 'audio';
  url: string;
  sourceLang: string;
  targetLang: string;
}

/** Any request routed to the side panel from the background. */
export type RoutedSidepanelRequest = RoutedSidepanelSelection | RoutedSidepanelAudio;
