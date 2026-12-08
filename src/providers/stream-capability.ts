/**
 * Marker error distinguishing "this server does not support streaming" from
 * transient failures (network errors, 5xx, 429, mid-stream disconnects).
 *
 * Only capability rejections count toward the streaming-health circuit
 * breaker in the background (`stream-health.ts`); transient failures must
 * never poison the memory — a single network hiccup would otherwise disable
 * streaming for the provider.
 *
 * Detection points:
 * - The server answers a `stream:true` request with a non-2xx status that a
 *   non-streaming retry can plausibly succeed on (4xx validation of the
 *   stream parameter), while 5xx/429 stay transient.
 * - The server ignored `stream:true` and answered 200 with a plain JSON
 *   body (no SSE `data:` lines at all) — the SSE parser finds nothing.
 *
 * The status-code rule here is deliberately BROADER (any 4xx except 429)
 * than `SttCapabilityError`'s (400/422 only), because the two have opposite
 * error costs. Streaming's non-stream fallback runs UNCONDITIONALLY — the
 * classification only feeds the circuit breaker — so over-classifying costs
 * at most a brief downgrade, while UNDER-classifying is expensive: the
 * breaker never learns, and every single request keeps paying a failed
 * streaming round-trip forever. STT's degrade retry is conditional and
 * re-uploads the whole audio file, so there over-classifying is the costly
 * mistake. Do not "unify" the two rules.
 */
export class StreamCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StreamCapabilityError';
  }
}

/**
 * True when the error means "streaming not supported by this endpoint".
 * Thrown and checked in the same background context, so instanceof is
 * reliable — no string tagging needed.
 */
export function isStreamCapabilityRejection(err: unknown): boolean {
  return err instanceof StreamCapabilityError;
}
