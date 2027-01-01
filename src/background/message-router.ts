import { ProviderManager } from '../providers/manager';
import { createSttProvider, isSttCapabilityRejection } from '../providers/stt';
import { getCached, setCache, clearCache as clearTranslationCache, getCacheStats } from './cache';
import type { AppSettings, ProviderConfig, SttProviderConfig, TranslateRequest, TranslateImageRequest, TranscribeRequest, TranscribeResult, MessageResponse, TranslateResult, SettingsPatch, StreamPortMessage, ImageStreamPortMessage, TranscribePortMessage, PageTranslatePortMessage, CacheStats } from '../shared/types';
import type { PromptOverrides, TranslateCallOptions } from '../providers/base';
import { DEFAULT_SETTINGS, DEFAULT_SYSTEM_PROMPT, DEFAULT_ADDITIONAL_PROMPT, DEFAULT_IMAGE_TRANSLATION_PROMPT } from '../shared/constants';
import { isLlmProvider } from '../providers/thinking';
import { isStreamCapabilityRejection } from '../providers/stream-capability';
import { transcodeImageDataUrl } from '../shared/image-data';
import { streamHealth } from './stream-health';
import type { Browser } from '@wxt-dev/browser';

const providerManager = new ProviderManager();

/**
 * `type: 'openai'` used to distinguish OpenAI itself from the generic
 * OpenAI-compatible preset, although both go over the same protocol. The vendor
 * is now derived from the base URL instead, so configs stored under the old
 * type are folded back onto `openai-compat` when they are read — otherwise
 * `ProviderManager` would reject the unknown type.
 */
const LEGACY_PROVIDER_TYPES: Record<string, ProviderConfig['type']> = {
  openai: 'openai-compat',
};

function normalizeProvider(provider: ProviderConfig): ProviderConfig {
  let normalized = LEGACY_PROVIDER_TYPES[provider.type]
    ? { ...provider, type: LEGACY_PROVIDER_TYPES[provider.type] }
    : provider;
  // Per-provider prompt overrides. A blank base prompt has no off-state (it
  // would just fall back to the global setting anyway), so drop the key. The
  // additional prompt's empty string is MEANINGFUL ("disabled for this
  // provider") and must survive; whitespace-only values are normalized to ''
  // so storage never holds dirty near-empty strings. Both fields are checked
  // independently.
  if (normalized.promptTemplate !== undefined && normalized.promptTemplate.trim() === '') {
    const { promptTemplate: _drop, ...rest } = normalized;
    normalized = rest;
  }
  if (normalized.additionalPrompt !== undefined && normalized.additionalPrompt.trim() === '') {
    normalized = { ...normalized, additionalPrompt: '' };
  }
  return normalized;
}

/**
 * STT configs have no legacy shapes yet — normalization only fills the
 * `enabled` default and trims the free-text fields so storage never holds
 * dirty near-empty strings.
 */
function normalizeSttProvider(stt: SttProviderConfig): SttProviderConfig {
  const normalized: SttProviderConfig = {
    ...stt,
    enabled: stt.enabled !== false,
    baseUrl: (stt.baseUrl ?? '').trim(),
  };
  if (normalized.model !== undefined) normalized.model = normalized.model.trim();
  return normalized;
}

function normalizeSettings(settings: AppSettings): AppSettings {
  const normalized: AppSettings = {
    ...settings,
    providers: (settings.providers ?? []).map(normalizeProvider),
    sttProviders: (settings.sttProviders ?? []).map(normalizeSttProvider),
  };
  if (!normalized.defaultProvider) return normalized;
  return {
    ...normalized,
    fallbackProviders: (normalized.fallbackProviders ?? []).filter(
      (id) => id !== normalized.defaultProvider,
    ),
  };
}

export async function getSettings(): Promise<AppSettings> {
  const result = await browser.storage.local.get('settings');
  if (!result.settings) return DEFAULT_SETTINGS;
  return normalizeSettings({ ...DEFAULT_SETTINGS, ...(result.settings as AppSettings) });
}

export async function saveSettings(partial: SettingsPatch): Promise<AppSettings> {
  const current = await getSettings();
  // The prompt fields are applied manually: the options page sends an explicit
  // `null` ("reset to default") to remove the stored override — `undefined`
  // can't express that because message serialization drops undefined-valued
  // keys. A missing key means "leave unchanged" (partial saves from popup,
  // content script, and background must keep working). An empty string is a
  // real value and is stored as-is: for `additionalPrompt` it means
  // "disabled", which is distinct from unset (= built-in default applies).
  const { promptTemplate, additionalPrompt, ...rest } = partial;
  const updated = { ...current, ...rest };
  if (promptTemplate === null) delete updated.promptTemplate;
  else if (promptTemplate !== undefined) updated.promptTemplate = promptTemplate;
  if (additionalPrompt === null) delete updated.additionalPrompt;
  else if (additionalPrompt !== undefined) updated.additionalPrompt = additionalPrompt;

  const normalized = normalizeSettings(updated);
  await browser.storage.local.set({ settings: normalized });
  providerManager.clearCache();
  return normalized;
}

function getEnabledProvider(settings: AppSettings, id: string): ProviderConfig | undefined {
  return settings.providers.find((p) => p.id === id && p.enabled);
}

/**
 * Resolve the prompt overrides for a text translate request on ONE provider —
 * called inside the fallback chain loop because each provider may carry its
 * own overrides. Base prompt: provider → global → built-in default (via
 * buildPrompt's `||`). Additional prompt (only when the request opts in via
 * `applyAdditionalPrompt`): provider → global → default, where `??` (not `||`)
 * preserves the empty-string "disabled" state at BOTH levels; the final
 * `.trim() || undefined` turns a disabled value into "attach nothing".
 */
function resolvePrompts(
  request: TranslateRequest,
  settings: AppSettings,
  provider: ProviderConfig,
): PromptOverrides {
  const additionalPrompt = request.applyAdditionalPrompt
    ? (provider.additionalPrompt ?? settings.additionalPrompt ?? DEFAULT_ADDITIONAL_PROMPT).trim() || undefined
    : undefined;

  return {
    basePrompt: provider.promptTemplate?.trim() || settings.promptTemplate?.trim() || undefined,
    additionalPrompt,
  };
}

/**
 * Cache key tag for a text translation. Must cover every user-editable
 * prompt input (base + additional): editing any prompt would otherwise keep
 * serving stale cached translations. `||` (not `??`) mirrors buildPrompt's
 * fallback so the tag always matches the prompt that is actually rendered.
 */
function textCachePromptTag(prompts: PromptOverrides): string {
  const effectiveBase = prompts.basePrompt || DEFAULT_SYSTEM_PROMPT;
  return prompts.additionalPrompt
    ? `${effectiveBase}\n===\n${prompts.additionalPrompt}`
    : effectiveBase;
}

export function buildProviderChain(settings: AppSettings): ProviderConfig[] {
  const chain: ProviderConfig[] = [];
  const seen = new Set<string>();

  const defaultConfig = getEnabledProvider(settings, settings.defaultProvider);
  if (defaultConfig) {
    chain.push(defaultConfig);
    seen.add(defaultConfig.id);
  }

  for (const id of settings.fallbackProviders ?? []) {
    if (seen.has(id)) continue;
    const config = getEnabledProvider(settings, id);
    if (config) {
      chain.push(config);
      seen.add(config.id);
    }
  }

  return chain;
}

/**
 * Upper bound for ONE provider attempt on the one-shot text path (page
 * translation). Per attempt, not per chain: a stalled provider must fail so
 * the fallback chain can move on, and a page-translation task must not hold a
 * semaphore slot forever. Segments are small (<= 4000 chars), so 60s leaves
 * headroom for a slow local model without freezing the progress bar.
 */
const PROVIDER_TIMEOUT_MS = 60_000;

async function translateWithProvider(
  request: TranslateRequest,
  providerConfig: ProviderConfig,
  settings: AppSettings,
  externalSignal?: AbortSignal,
): Promise<TranslateResult> {
  if (externalSignal?.aborted) throw new Error('TRANSLATION_CANCELLED');
  // Resolved per provider: each may carry its own prompt overrides.
  const prompts = resolvePrompts(request, settings, providerConfig);
  // The cache tag covers every user-editable prompt input — see
  // textCachePromptTag.
  const promptTag = textCachePromptTag(prompts);
  const cached = await getCached<TranslateResult>(
    request.text, request.sourceLang, request.targetLang, providerConfig.id, promptTag,
  );
  if (cached) return cached;
  // The cache read is async: the caller may have cancelled while it was in
  // flight, before the listener below could observe the abort event.
  if (externalSignal?.aborted) throw new Error('TRANSLATION_CANCELLED');

  const provider = providerManager.getProvider(providerConfig);
  // Prompt inputs are explicit arguments (resolved per provider above),
  // NOT fields on the request or the config: provider instances are cached by
  // ID in ProviderManager, so either would leak across requests.
  const controller = new AbortController();
  let timedOut = false;
  // External cancellation (page-translation Stop / port disconnect) aborts
  // the current attempt through the same controller as the per-attempt
  // timeout; the two are told apart below.
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PROVIDER_TIMEOUT_MS);
  try {
    const result = await provider.translate(request, prompts, { signal: controller.signal });
    await setCache(request.text, request.sourceLang, request.targetLang, providerConfig.id, result, promptTag);
    return result;
  } catch (err) {
    // The abort surfaces as a provider-specific AbortError; report the
    // timeout/cancel as stable codes so the caller can tell them apart from
    // a provider failure and the chain can try the next provider.
    if (externalSignal?.aborted) throw new Error('TRANSLATION_CANCELLED');
    if (timedOut) throw new Error('TRANSLATION_TIMEOUT');
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function handleTranslate(
  request: TranslateRequest,
  options?: TranslateCallOptions,
): Promise<MessageResponse<TranslateResult>> {
  const settings = await getSettings();
  const chain = buildProviderChain(settings);

  if (chain.length === 0) {
    return { success: false, error: 'NO_PROVIDER' };
  }

  let lastError = '';

  for (const providerConfig of chain) {
    // Cancellation stops the whole chain: trying the next provider after the
    // caller went away would only burn tokens nobody renders.
    if (options?.signal?.aborted) {
      return { success: false, error: 'TRANSLATION_CANCELLED' };
    }
    try {
      // Prompts are resolved per provider inside translateWithProvider —
      // each provider may carry its own overrides.
      const result = await translateWithProvider(request, providerConfig, settings, options?.signal);
      return { success: true, data: result };
    } catch (err) {
      if (options?.signal?.aborted) {
        return { success: false, error: 'TRANSLATION_CANCELLED' };
      }
      lastError = err instanceof Error ? err.message : 'TRANSLATION_FAILED';
    }
  }

  return { success: false, error: lastError };
}

/**
 * Page translation over a long-lived `page-translate` Port. Segment requests
 * are independent and correlated by id; a port disconnect (Stop, restore, or
 * the tab navigating away) aborts every in-flight provider fetch instead of
 * letting it run to completion (or to the per-provider timeout) invisibly.
 * `ping` keepalives are ignored by the receiver (`channel.ts`).
 */
export function handlePageTranslatePort(port: Browser.runtime.Port): void {
  const controllers = new Map<number, AbortController>();

  port.onDisconnect.addListener(() => {
    for (const controller of controllers.values()) controller.abort();
    controllers.clear();
  });

  port.onMessage.addListener(async (raw: unknown) => {
    const msg = raw as PageTranslatePortMessage;
    if (msg?.type !== 'translate') return;
    const releaseKeepalive = keepPortAlive(port);
    const controller = new AbortController();
    controllers.set(msg.id, controller);

    let response: MessageResponse<TranslateResult>;
    try {
      response = await handleTranslate(msg.payload, { signal: controller.signal });
    } catch (err) {
      response = {
        success: false,
        error: err instanceof Error ? err.message : 'TRANSLATION_FAILED',
      };
    } finally {
      releaseKeepalive();
      controllers.delete(msg.id);
    }

    try {
      port.postMessage({
        type: 'result',
        id: msg.id,
        response,
      } satisfies PageTranslatePortMessage);
    } catch {
      /* port already disconnected */
    }
  });
}

/**
 * Image translation is restricted to vision-capable LLM providers — the only
 * ones with a `translateImage` implementation (DeepL/Google/Custom never have
 * one, and a provider can be marked text-only via `supportsImage`).
 */
function buildImageProviderChain(settings: AppSettings): ProviderConfig[] {
  return buildProviderChain(settings).filter(
    (p) => isLlmProvider(p.type) && p.supportsImage !== false,
  );
}

/**
 * Cache tag namespace for image translations. The built-in template is the
 * only prompt input (promptTemplate / additionalPrompt never apply), so image
 * and text entries can never collide.
 */
const IMAGE_CACHE_PROMPT_TAG = `image:${DEFAULT_IMAGE_TRANSLATION_PROMPT}`;

/**
 * Cache identity for an image: the page URL when there is one, or an explicit
 * key from entry points that have no URL (pasted/selected local files pass
 * their data URL). Only ever hashed by the cache layer — never stored verbatim.
 */
function imageCacheKey(request: TranslateImageRequest): string {
  return request.cacheKey ?? request.imageUrl;
}

/**
 * Streaming-health namespace for image translations, kept apart from the text
 * namespace (which is the bare provider id): a vision endpoint that rejects
 * `stream:true` must not disable text streaming for the same provider, and a
 * text-stream outage must not push images onto the one-shot path.
 */
function imageStreamHealthKey(providerId: string): string {
  return `${providerId}:image`;
}

/**
 * Apply the provider's image-format compatibility option to a request.
 *
 * The conversion lives here, at dispatch, rather than where the pixels are
 * captured: entry points resolve image data before any provider is chosen
 * (the content script asks for it, the side panel loads files itself), so
 * converting there would force every provider onto PNG/JPEG. Only providers
 * that opted in pay for it, and the cache key is unaffected — it is derived
 * from the image URL, not its bytes.
 *
 * `supportsImage` needs no check here: both callers iterate
 * `buildImageProviderChain`, which already drops providers with image support
 * turned off. The option is therefore inert for them, as its type documents.
 */
async function withCompatibleImage(
  request: TranslateImageRequest,
  providerConfig: ProviderConfig,
): Promise<TranslateImageRequest> {
  if (!providerConfig.imageFormatCompat || !request.image) return request;
  return { ...request, image: await transcodeImageDataUrl(request.image) };
}

/**
 * Image translation (one-shot): only vision-capable LLM providers participate.
 * The prompt is the built-in image template — promptTemplate / additionalPrompt
 * settings never apply. Kept deliberately: the streaming port uses this path as
 * its automatic fallback, and entry points may call it directly.
 */
export async function handleTranslateImage(
  request: TranslateImageRequest,
): Promise<MessageResponse<TranslateResult>> {
  const settings = await getSettings();
  const chain = buildImageProviderChain(settings);

  if (chain.length === 0) {
    return { success: false, error: 'NO_IMAGE_PROVIDER' };
  }
  if (!request.image) {
    return { success: false, error: 'IMAGE_FETCH_FAILED' };
  }

  const cacheKey = imageCacheKey(request);
  let lastError = '';

  for (const providerConfig of chain) {
    try {
      const cached = await getCached<TranslateResult>(
        cacheKey, request.sourceLang, request.targetLang, providerConfig.id, IMAGE_CACHE_PROMPT_TAG,
      );
      if (cached) return { success: true, data: cached };

      const provider = providerManager.getProvider(providerConfig);
      if (!provider.translateImage) continue;

      const prompt = provider.buildImagePrompt(request);
      const result = await provider.translateImage(
        await withCompatibleImage(request, providerConfig),
        prompt,
      );

      await setCache(
        cacheKey, request.sourceLang, request.targetLang, providerConfig.id, result, IMAGE_CACHE_PROMPT_TAG,
      );
      return { success: true, data: result };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'TRANSLATION_FAILED';
    }
  }

  return { success: false, error: lastError || 'TRANSLATION_FAILED' };
}

/**
 * Resolve the single STT provider v1 uses: the explicit default when set and
 * enabled, otherwise the only enabled entry (a one-item list needs no
 * "set as default" click). No fallback chain — see the plan.
 */
function resolveSttProvider(settings: AppSettings): SttProviderConfig | undefined {
  const list = (settings.sttProviders ?? []).filter((p) => p.enabled);
  if (settings.defaultSttProvider) {
    return list.find((p) => p.id === settings.defaultSttProvider);
  }
  return list.length === 1 ? list[0] : undefined;
}

/**
 * Cache tag namespace for transcriptions. The model is the only request input
 * that changes the output (no prompts exist for ASR), so switching models
 * invalidates old entries; `audio:` keeps them apart from text/image.
 */
function audioCachePromptTag(config: SttProviderConfig): string {
  return `audio:${config.model ?? ''}`;
}

/**
 * Stream-health namespace for the verbose_json capability probe. Reuses the
 * streaming circuit breaker because the semantics are identical: try the
 * enhanced path, record CAPABILITY rejections only (400/422 — see
 * SttCapabilityError), downgrade after repeated failures, half-open probe
 * after the cooldown. Auth/routing/5xx/network errors stay transient and
 * never downgrade. Only `openai-audio` uses it — see handleTranscribeAudio.
 */
function verboseJsonHealthKey(sttId: string): string {
  return `${sttId}:verbose-json`;
}

/**
 * Upper bound for one transcription, enforced by the port handler (the
 * message path has no cancellation channel). Generous on purpose: a 25 MB file
 * on a slow uplink plus inference on a self-hosted CPU gateway can take
 * minutes; the bound exists to stop a request that never answers, not to
 * police normal use.
 */
const STT_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Interval between keepalive heartbeats on a long-lived port that is waiting
 * on a silent `fetch`. Chrome terminates an MV3 service worker after ~30s
 * without an extension event, port message or extension API call; an open
 * port or an in-flight `fetch` alone does NOT keep it alive (WXT's dev build
 * masks this with its own 5s keepalive). Sending a tiny port message every
 * 20s resets that idle timer on the receiving side (`DispatchOnMessage` →
 * `IncrementLazyKeepaliveCount` → `AddKeepAlive`). Each message only holds
 * that keepalive briefly (released once its delivery completes), so it never
 * comes close to Chrome's separate 5-minute limit on a single outstanding
 * external request.
 *
 * Reference-counted per port because page translation runs several requests
 * concurrently over ONE port: the interval runs while at least one holder is
 * active and is cleared once all of them release (so idle workers can still
 * shut down).
 */
const PORT_KEEPALIVE_INTERVAL_MS = 20_000;

const portKeepalives = new WeakMap<
  Browser.runtime.Port,
  { count: number; timer: ReturnType<typeof setInterval> }
>();

function keepPortAlive(port: Browser.runtime.Port): () => void {
  let entry = portKeepalives.get(port);
  if (!entry) {
    const timer = setInterval(() => {
      try {
        port.postMessage({ type: 'ping' });
      } catch {
        /* port already disconnected — onDisconnect aborts the work */
      }
    }, PORT_KEEPALIVE_INTERVAL_MS);
    entry = { count: 0, timer };
    portKeepalives.set(port, entry);
  }
  entry.count += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = portKeepalives.get(port);
    if (!current) return;
    current.count -= 1;
    if (current.count <= 0) {
      clearInterval(current.timer);
      portKeepalives.delete(port);
    }
  };
}

/**
 * Transcribe an audio file (one-shot — neither STT protocol streams here).
 * Two-level caching falls out of the pipeline shape: the transcript is cached
 * here under the `audio:` namespace, and the translation the side panel kicks
 * off afterwards goes through the regular text cache.
 *
 * `verbose_json` handling is PROTOCOL-specific, because whether a rejection is
 * worth retrying depends on the endpoint having an optional field to drop:
 * - `openai-audio` — sent optimistically (no per-vendor capability list for
 *   unknown self-hosted gateways). Servers that support it return segment
 *   timestamps; servers that ignore it return `{ text }`; servers that REJECT
 *   it answer 400/422, which triggers one retry without the field, remembered
 *   by the circuit breaker.
 * - `minimax` — documented as always supported, so it is simply requested.
 *   The provider never reports a capability rejection, and there is nothing to
 *   degrade from.
 *
 * `signal` is optional so the one-shot `TRANSCRIBE_AUDIO` message keeps
 * working unchanged; the port path always passes one, so closing the panel
 * (or the timeout firing) aborts the upload instead of letting it run to
 * completion invisibly.
 */
async function runTranscription(
  request: TranscribeRequest,
  signal?: AbortSignal,
): Promise<MessageResponse<TranscribeResult>> {
  const settings = await getSettings();
  const config = resolveSttProvider(settings);
  if (!config || !config.baseUrl) {
    return { success: false, error: 'NO_STT_PROVIDER' };
  }
  if (!request.audio) {
    return { success: false, error: 'AUDIO_READ_FAILED' };
  }

  const cacheKey = request.cacheKey;
  const sourceLang = request.language && request.language !== 'auto' ? request.language : 'auto';
  const promptTag = audioCachePromptTag(config);

  const cached = await getCached<TranscribeResult>(
    cacheKey, 'audio', sourceLang, config.id, promptTag,
  );
  if (cached) return { success: true, data: cached };

  try {
    const stt = createSttProvider(config);
    // Only the openai-audio protocol has an optional field to fall back
    // from, so only it consults (and can poison) the circuit breaker.
    const canDegrade = config.protocol === 'openai-audio';
    const healthKey = verboseJsonHealthKey(config.id);
    const wantVerbose = canDegrade ? streamHealth.shouldTryStream(healthKey) : true;

    let segments;
    try {
      segments = await stt.transcribe(request, { verboseJson: wantVerbose, signal });
      if (canDegrade && wantVerbose) streamHealth.recordSuccess(healthKey);
    } catch (err) {
      // Capability rejection of the verbose_json field → retry once without
      // it and remember the downgrade. Transient failures propagate as-is.
      if (!canDegrade || !wantVerbose || !isSttCapabilityRejection(err)) throw err;
      streamHealth.recordCapabilityFailure(healthKey);
      segments = await stt.transcribe(request, { verboseJson: false, signal });
    }

    const result: TranscribeResult = {
      segments,
      text: segments.map((s) => s.text).join('\n'),
      provider: config.name,
      cached: false,
    };
    await setCache(cacheKey, 'audio', sourceLang, config.id, result, promptTag);
    return { success: true, data: result };
  } catch (err) {
    // Same contract as handleTranslate/handleTranslateImage: pass the
    // provider's raw message through (it carries the status and the server's
    // own explanation, which the UI shows verbatim); only a non-Error
    // throwable collapses to the bare STT_FAILED code.
    return {
      success: false,
      error: err instanceof Error ? err.message : 'STT_FAILED',
    };
  }
}

/** One-shot entry point kept for `TRANSCRIBE_AUDIO`; see runTranscription. */
export async function handleTranscribeAudio(
  request: TranscribeRequest,
): Promise<MessageResponse<TranscribeResult>> {
  return runTranscription(request);
}

/**
 * Transcription over a long-lived `transcribe-audio` Port. The protocol is
 * one-shot — a single `done`/`error` — but the PORT is what makes the request
 * cancellable: `runtime.sendMessage` cannot be aborted, so a closed panel or a
 * superseded request kept uploading the whole file. `port.disconnect()` aborts
 * the fetch; a timeout aborts it too and reports STT_TIMEOUT (the port is
 * still alive in that case, so the error can actually be shown).
 */
export function handleTranscribePort(port: Browser.runtime.Port): void {
  port.onMessage.addListener(async (raw: unknown) => {
    const msg = raw as TranscribePortMessage;
    if (msg?.type !== 'start') return;
    const request = msg.payload as TranscribeRequest;

    const controller = new AbortController();
    let timedOut = false;
    const post = (message: TranscribePortMessage): void => {
      try {
        port.postMessage(message);
      } catch {
        /* port already disconnected */
      }
    };

    port.onDisconnect.addListener(() => controller.abort());
    const releaseKeepalive = keepPortAlive(port);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, STT_TIMEOUT_MS);

    try {
      const res = await runTranscription(request, controller.signal);
      // A disconnect aborts silently (the UI is gone); a timeout still has a
      // listening panel, so it gets an explicit error instead of a spinner.
      if (controller.signal.aborted) {
        if (timedOut) post({ type: 'error', error: 'STT_TIMEOUT' });
        return;
      }
      post(res.success
        ? { type: 'done', result: res.data }
        : { type: 'error', error: res.error });
    } catch (err) {
      if (!controller.signal.aborted) {
        post({ type: 'error', error: err instanceof Error ? err.message : 'STT_FAILED' });
      } else if (timedOut) {
        post({ type: 'error', error: 'STT_TIMEOUT' });
      }
      // UI cancelled — stay silent
    } finally {
      releaseKeepalive();
      clearTimeout(timer);
    }
  });
}

export async function handleVerifySttConfig(
  sttProviderConfig: SttProviderConfig,
): Promise<MessageResponse<string>> {
  try {
    const ok = await createSttProvider(sttProviderConfig).testConnection();
    return ok
      ? { success: true, data: 'OK' }
      : { success: false, error: 'STT connection failed' };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Verification failed' };
  }
}

export async function handleVerifyConfig(
  providerConfig: ProviderConfig,
): Promise<MessageResponse<string>> {
  try {
    const provider = providerManager.getProvider(providerConfig, { useCache: false });
    const result = await provider.translate({
      text: 'Hello',
      sourceLang: 'en',
      targetLang: 'zh',
    });
    if (!result.translated.trim()) {
      return { success: false, error: 'Provider returned empty translation' };
    }
    return { success: true, data: result.translated };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Verification failed' };
  }
}

/**
 * List the models a provider offers (LLM providers only). A fresh, uncached
 * provider instance is used so recently edited baseUrl/apiKey take effect
 * without a save round-trip.
 */
export async function handleListModels(
  providerConfig: ProviderConfig,
): Promise<MessageResponse<string[]>> {
  try {
    const provider = providerManager.getProvider(providerConfig, { useCache: false });
    if (!provider.getAvailableModels) {
      return { success: false, error: 'MODELS_NOT_SUPPORTED' };
    }
    return { success: true, data: await provider.getAvailableModels() };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to list models' };
  }
}

export async function handleMessage(message: Record<string, unknown>): Promise<MessageResponse> {
  switch (message.type) {
    case 'TRANSLATE':
      return handleTranslate(message.payload as TranslateRequest);
    case 'TRANSLATE_IMAGE':
      return handleTranslateImage(message.payload as TranslateImageRequest);
    case 'TRANSCRIBE_AUDIO':
      return handleTranscribeAudio(message.payload as TranscribeRequest);
    case 'VERIFY_CONFIG':
      return handleVerifyConfig((message.payload as { providerConfig: ProviderConfig }).providerConfig);
    case 'VERIFY_STT_CONFIG':
      return handleVerifySttConfig((message.payload as { sttProviderConfig: SttProviderConfig }).sttProviderConfig);
    case 'LIST_MODELS':
      return handleListModels((message.payload as { providerConfig: ProviderConfig }).providerConfig);
    case 'GET_SETTINGS':
      return { success: true, data: await getSettings() };
    case 'SAVE_SETTINGS':
      return { success: true, data: await saveSettings(message.payload as SettingsPatch) };
    case 'CLEAR_CACHE':
      await clearTranslationCache();
      return { success: true, data: null };
    case 'GET_CACHE_STATS':
      return { success: true, data: await getCacheStats() } satisfies MessageResponse<CacheStats>;
    default:
      return { success: false, error: `Unknown message type: ${message.type}` };
  }
}

/**
 * Streaming translation over a long-lived `translate-stream` Port. The port
 * is required because `runtime.sendMessage` can only answer once and cannot
 * carry a stream: the provider's AsyncGenerator is forwarded chunk by chunk.
 *
 * Orchestration per provider in the fallback chain:
 * 1. Cache hit → degrade to a single `chunk` + `done` (identical client
 *    behavior, no special casing needed on the UI side).
 * 2. `streamHealth.shouldTryStream` gate → try `translateStream`, forwarding
 *    every delta as a `chunk` message.
 * 3. Failure BEFORE the first delivered chunk → record capability failures
 *    in the health memory (transient ones are NOT recorded — see
 *    stream-health.ts) and transparently retry non-streaming on the SAME
 *    provider. Still failing → the next provider in the chain.
 * 4. Failure AFTER chunks were delivered → `error` only. Retrying would
 *    splice provider A's partial text together with provider B's text.
 *
 * The AbortController's signal follows both the streaming attempt and the
 * non-stream fallback: UI `port.disconnect()` (panel closed, new request)
 * cancels the whole orchestration.
 */
export function handleTranslateStreamPort(port: Browser.runtime.Port): void {
  port.onMessage.addListener(async (raw: unknown) => {
    const msg = raw as StreamPortMessage;
    if (msg?.type !== 'start') return;
    const request = msg.payload as TranslateRequest;

    let releaseKeepalive: (() => void) | null = null;
    try {
      const settings = await getSettings();
      const chain = buildProviderChain(settings);
      if (chain.length === 0) {
        port.postMessage({ type: 'error', error: 'NO_PROVIDER' } satisfies StreamPortMessage);
        return;
      }
      const options: TranslateCallOptions = {};

      // Disconnect = cancel: abort the in-flight fetches of THIS request.
      const controller = new AbortController();
      options.signal = controller.signal;
      port.onDisconnect.addListener(() => controller.abort());
      // Heartbeat until this handler exits (incl. `return`s and errors):
      // covers settings/cache reads and the non-stream fallback's silent
      // `fetch`, where no chunks flow over the port.
      releaseKeepalive = keepPortAlive(port);

      let lastError = '';

      for (const providerConfig of chain) {
        // Resolved per provider: each may carry its own prompt overrides, and
        // the cache tag must follow the prompt actually used for this provider.
        const prompts = resolvePrompts(request, settings, providerConfig);
        const promptTag = textCachePromptTag(prompts);

        // 1. Cache hit — degrade to one chunk + done.
        try {
          const cached = await getCached<TranslateResult>(
            request.text, request.sourceLang, request.targetLang, providerConfig.id, promptTag,
          );
          if (cached) {
            port.postMessage({ type: 'chunk', delta: cached.translated } satisfies StreamPortMessage);
            port.postMessage({ type: 'done', result: cached } satisfies StreamPortMessage);
            return;
          }
        } catch {
          /* cache read failure is non-fatal — proceed to the provider */
        }

        const provider = providerManager.getProvider(providerConfig);
        const tryStream = isLlmProvider(providerConfig.type)
          && streamHealth.shouldTryStream(providerConfig.id);

        // 2. Streaming attempt with per-chunk forwarding.
        if (tryStream) {
          let delivered = false;
          let full = '';
          try {
            for await (const delta of provider.translateStream(request, prompts, options)) {
              // Forward EVERY non-empty delta verbatim — a whitespace-only
              // delta is real content (paragraph breaks often arrive as a
              // standalone "\n"); trimming here would swallow them.
              if (delta) {
                delivered = true;
                full += delta;
                port.postMessage({ type: 'chunk', delta } satisfies StreamPortMessage);
              }
            }
            if (!full.trim()) throw new Error('Provider returned an empty stream');

            streamHealth.recordSuccess(providerConfig.id);
            const result: TranslateResult = {
              translated: full.trim(),
              provider: providerConfig.name,
              cached: false,
            };
            // Same cache semantics as the one-shot path — written only after
            // the full text is known.
            await setCache(
              request.text, request.sourceLang, request.targetLang, providerConfig.id, result, promptTag,
            );
            port.postMessage({ type: 'done', result } satisfies StreamPortMessage);
            return;
          } catch (err) {
            if (controller.signal.aborted) return; // UI cancelled — stay silent
            if (delivered) {
              // 4. Mid-stream failure: chunks are already on the wire, a
              // retry would splice two translations together.
              port.postMessage({
                type: 'error',
                error: err instanceof Error ? err.message : 'TRANSLATION_FAILED',
              } satisfies StreamPortMessage);
              return;
            }
            // 3. Failed before the first chunk → transparent fallback below.
            if (isStreamCapabilityRejection(err)) {
              streamHealth.recordCapabilityFailure(providerConfig.id);
            }
            lastError = err instanceof Error ? err.message : 'TRANSLATION_FAILED';
          }
        }

        // 3. Non-stream fallback on the SAME provider (first-chunk window
        // only — delivered === true never reaches here). The signal keeps
        // the degraded attempt cancellable too.
        try {
          const result = await provider.translate(request, prompts, options);
          await setCache(
            request.text, request.sourceLang, request.targetLang, providerConfig.id, result, promptTag,
          );
          // Degrade to one chunk + done so the client renders identically.
          port.postMessage({ type: 'chunk', delta: result.translated } satisfies StreamPortMessage);
          port.postMessage({ type: 'done', result } satisfies StreamPortMessage);
          return;
        } catch (err) {
          if (controller.signal.aborted) return;
          lastError = err instanceof Error ? err.message : 'TRANSLATION_FAILED';
          // Next provider in the chain.
        }
      }

      if (!controller.signal.aborted) {
        port.postMessage({ type: 'error', error: lastError || 'TRANSLATION_FAILED' } satisfies StreamPortMessage);
      }
    } catch (err) {
      // Outer guard: settings/provider construction failed. A disconnected
      // port throws on postMessage — swallow that, surface anything else.
      try {
        port.postMessage({
          type: 'error',
          error: err instanceof Error ? err.message : 'TRANSLATION_FAILED',
        } satisfies StreamPortMessage);
      } catch {
        /* port already disconnected */
      }
    } finally {
      releaseKeepalive?.();
    }
  });
}

/**
 * Streaming image translation over a long-lived `translate-image-stream` Port.
 * Mirrors `handleTranslateStreamPort` with the image-specific differences:
 * the provider chain is vision-filtered, the prompt is the built-in image
 * template (no PromptOverrides), the cache key is
 * `request.cacheKey ?? request.imageUrl`, and streaming health lives in its
 * own `${id}:image` namespace.
 *
 * Orchestration per provider in the fallback chain:
 * 1. Cache hit → a single `chunk` + `done` (identical client behavior).
 * 2. `streamHealth` gate → try `translateImageStream`, forwarding deltas.
 * 3. Failure BEFORE the first chunk → record capability failures and retry
 *    non-streaming on the SAME provider via `translateImage`.
 * 4. Failure AFTER chunks were delivered → `error` only, never a retry
 *    (it would splice two translations together).
 *
 * A UI `port.disconnect()` aborts the in-flight fetches through the shared
 * AbortController, covering both the streaming attempt and the fallback.
 */
export function handleTranslateImageStreamPort(port: Browser.runtime.Port): void {
  port.onMessage.addListener(async (raw: unknown) => {
    const msg = raw as ImageStreamPortMessage;
    if (msg?.type !== 'start') return;
    const request = msg.payload as TranslateImageRequest;

    let releaseKeepalive: (() => void) | null = null;
    try {
      const settings = await getSettings();
      const chain = buildImageProviderChain(settings);
      if (chain.length === 0) {
        port.postMessage({ type: 'error', error: 'NO_IMAGE_PROVIDER' } satisfies ImageStreamPortMessage);
        return;
      }
      if (!request.image) {
        port.postMessage({ type: 'error', error: 'IMAGE_FETCH_FAILED' } satisfies ImageStreamPortMessage);
        return;
      }

      const cacheKey = imageCacheKey(request);
      const options: TranslateCallOptions = {};

      // Disconnect = cancel: abort the in-flight fetches of THIS request.
      const controller = new AbortController();
      options.signal = controller.signal;
      port.onDisconnect.addListener(() => controller.abort());
      releaseKeepalive = keepPortAlive(port);

      let lastError = '';

      for (const providerConfig of chain) {
        // 1. Cache hit — degrade to one chunk + done.
        try {
          const cached = await getCached<TranslateResult>(
            cacheKey, request.sourceLang, request.targetLang, providerConfig.id, IMAGE_CACHE_PROMPT_TAG,
          );
          if (cached) {
            port.postMessage({ type: 'chunk', delta: cached.translated } satisfies ImageStreamPortMessage);
            port.postMessage({ type: 'done', result: cached } satisfies ImageStreamPortMessage);
            return;
          }
        } catch {
          /* cache read failure is non-fatal — proceed to the provider */
        }

        const provider = providerManager.getProvider(providerConfig);
        const healthKey = imageStreamHealthKey(providerConfig.id);
        const prompt = provider.buildImagePrompt(request);
        // Converted once per provider: the streaming attempt and its
        // non-stream fallback must send the same bytes.
        const providerRequest = await withCompatibleImage(request, providerConfig);

        // 2. Streaming attempt with per-chunk forwarding.
        if (provider.translateImageStream && streamHealth.shouldTryStream(healthKey)) {
          let delivered = false;
          let full = '';
          try {
            for await (const delta of provider.translateImageStream(providerRequest, prompt, options)) {
              // Forward every non-empty delta verbatim: whitespace-only deltas
              // are real content (paragraph breaks often arrive as "\n").
              if (delta) {
                delivered = true;
                full += delta;
                port.postMessage({ type: 'chunk', delta } satisfies ImageStreamPortMessage);
              }
            }
            if (!full.trim()) throw new Error('Provider returned an empty stream');

            streamHealth.recordSuccess(healthKey);
            const result: TranslateResult = {
              translated: full.trim(),
              provider: providerConfig.name,
              cached: false,
            };
            await setCache(
              cacheKey, request.sourceLang, request.targetLang, providerConfig.id, result, IMAGE_CACHE_PROMPT_TAG,
            );
            port.postMessage({ type: 'done', result } satisfies ImageStreamPortMessage);
            return;
          } catch (err) {
            if (controller.signal.aborted) return; // UI cancelled — stay silent
            if (delivered) {
              // 4. Mid-stream failure: chunks are already on the wire.
              port.postMessage({
                type: 'error',
                error: err instanceof Error ? err.message : 'TRANSLATION_FAILED',
              } satisfies ImageStreamPortMessage);
              return;
            }
            // 3. Failed before the first chunk → transparent fallback below.
            if (isStreamCapabilityRejection(err)) {
              streamHealth.recordCapabilityFailure(healthKey);
            }
            lastError = err instanceof Error ? err.message : 'TRANSLATION_FAILED';
          }
        }

        // 3. Non-stream fallback on the SAME provider (first-chunk window
        // only — delivered === true never reaches here). Providers without
        // `translateImage` simply move on to the next one.
        if (!provider.translateImage) continue;
        try {
          const result = await provider.translateImage(providerRequest, prompt, options);
          await setCache(
            cacheKey, request.sourceLang, request.targetLang, providerConfig.id, result, IMAGE_CACHE_PROMPT_TAG,
          );
          // Degrade to one chunk + done so the client renders identically.
          port.postMessage({ type: 'chunk', delta: result.translated } satisfies ImageStreamPortMessage);
          port.postMessage({ type: 'done', result } satisfies ImageStreamPortMessage);
          return;
        } catch (err) {
          if (controller.signal.aborted) return;
          lastError = err instanceof Error ? err.message : 'TRANSLATION_FAILED';
          // Next provider in the chain.
        }
      }

      if (!controller.signal.aborted) {
        port.postMessage({
          type: 'error',
          error: lastError || 'TRANSLATION_FAILED',
        } satisfies ImageStreamPortMessage);
      }
    } catch (err) {
      // Outer guard: settings/provider construction failed. A disconnected
      // port throws on postMessage — swallow that, surface anything else.
      try {
        port.postMessage({
          type: 'error',
          error: err instanceof Error ? err.message : 'TRANSLATION_FAILED',
        } satisfies ImageStreamPortMessage);
      } catch {
        /* port already disconnected */
      }
    } finally {
      releaseKeepalive?.();
    }
  });
}
