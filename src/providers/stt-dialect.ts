/**
 * Per-vendor request quirks for `openai-audio` endpoints — the STT counterpart
 * of `thinking.ts`. The brand is derived from the base URL (never stored), so a
 * hand-entered URL gets the same treatment as a preset.
 *
 * Scope: this table covers ONLY the `openai-audio` protocol. A vendor whose
 * API differs at the protocol level gets its own `SttProtocol` value and
 * provider class instead (see MiniMax in `stt.ts`) — do not add such a vendor
 * here, a boolean per field cannot express a different path or transport.
 *
 * The default is OPTIMISTIC: assume the endpoint is a faithful
 * OpenAI-compatible implementation and send every optional field. Only brands
 * whose published API is known to lack a field are listed here. Unknown
 * self-hosted gateways therefore keep working, and a gateway that rejects an
 * optional field is still covered by the runtime downgrade in
 * `handleTranscribeAudio` (400/422 → retry without `response_format`).
 *
 * Deliberately minimal — this table grows only when a real backend needs it.
 * Duration limits are NOT modelled: they are MODEL-scoped rather than
 * brand-scoped (whisper-1 has no cap, glm-asr-2512 allows 30 s, MiniMax
 * asr-1.0 allows 500 s), and a server-side rejection carries the actual limit
 * in its message, which is more trustworthy than a copy of the docs that can go
 * stale. Client-side segmentation will lift the need anyway.
 */
import { getProviderBrand } from '../shared/provider-brand';

export interface SttDialect {
  /** Endpoint accepts `response_format: verbose_json` (segment timestamps). */
  supportsVerboseJson: boolean;
  /** Endpoint accepts a `language` hint. */
  supportsLanguage: boolean;
}

const DEFAULT_DIALECT: SttDialect = {
  supportsVerboseJson: true,
  supportsLanguage: true,
};

export function getSttDialect(baseUrl: string): SttDialect {
  const brand = getProviderBrand(baseUrl);

  // GLM-ASR-2512 (`/paas/v4/audio/transcriptions`), served by both Zhipu
  // platforms (z.ai and BigModel), documents only `file`, `file_base64`,
  // `model`, `prompt`, `hotwords`, `stream`, `request_id` and `user_id`; both
  // optional fields are suppressed up front.
  if (brand === 'zai' || brand === 'bigmodel') {
    return { supportsVerboseJson: false, supportsLanguage: false };
  }

  return DEFAULT_DIALECT;
}
