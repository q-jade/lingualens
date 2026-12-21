import {
  PAGE_TRANSLATE_PORT_NAME,
  type MessageResponse,
  type PageTranslatePortMessage,
  type TranslateRequest,
  type TranslateResult,
} from '../../shared/types';

export interface PageTranslateChannel {
  translate(request: TranslateRequest): Promise<MessageResponse<TranslateResult>>;
  close(): void;
}

/**
 * Request channel for page translation. Segments are independent requests
 * answered out of order (concurrency > 1), so each carries an id; a port is
 * used anyway because it is the only cancellable channel: `close()` disconnects
 * it, which the background turns into aborts of every in-flight fetch.
 *
 * Contract after closing: pending requests resolve with
 * `TRANSLATION_CANCELLED`, later `translate()` calls fail immediately, and an
 * unexpected disconnect (service worker recycle) resolves pending requests with
 * `TRANSLATION_FAILED` so awaiting tasks never hang.
 */
export function createPageTranslateChannel(): PageTranslateChannel {
  let port: ReturnType<typeof browser.runtime.connect>;
  try {
    port = browser.runtime.connect({ name: PAGE_TRANSLATE_PORT_NAME });
  } catch {
    // Extension context invalidated (reloaded/updated mid-session): fail every
    // request immediately instead of hanging the engine.
    return {
      translate: async () => ({ success: false, error: 'TRANSLATION_FAILED' }),
      close: () => { },
    };
  }

  let closed = false;
  let nextId = 1;
  const pending = new Map<number, (response: MessageResponse<TranslateResult>) => void>();

  const failPending = (error: string) => {
    for (const resolve of pending.values()) {
      resolve({ success: false, error });
    }
    pending.clear();
  };

  port.onMessage.addListener((raw: unknown) => {
    const msg = raw as PageTranslatePortMessage;
    if (msg?.type !== 'result') return;
    const resolve = pending.get(msg.id);
    if (!resolve) return;
    pending.delete(msg.id);
    resolve(msg.response);
  });

  port.onDisconnect.addListener(() => {
    if (closed) return;
    closed = true;
    failPending('TRANSLATION_FAILED');
  });

  return {
    translate(request: TranslateRequest): Promise<MessageResponse<TranslateResult>> {
      if (closed) return Promise.resolve({ success: false, error: 'TRANSLATION_CANCELLED' });
      const id = nextId++;
      return new Promise((resolve) => {
        pending.set(id, resolve);
        try {
          port.postMessage({
            type: 'translate',
            id,
            payload: request,
          } satisfies PageTranslatePortMessage);
        } catch {
          // postMessage throws only when the port is already dead (disconnected
          // or extension context invalidated). The caught message is a browser
          // transport string, not a provider error, so it is not surfaced;
          // fail every pending request and close the channel so nothing hangs.
          closed = true;
          failPending('TRANSLATION_FAILED');
        }
      });
    },

    close(): void {
      if (closed) return;
      closed = true;
      // pending.size must be 0 when normal completion calls `close()`,
      // failPending() does nothing.
      failPending('TRANSLATION_CANCELLED');
      try {
        port.disconnect();
      } catch {
        /* already disconnected */
      }
    },
  };
}
