import {
  TRANSCRIBE_PORT_NAME,
  type TranscribePortMessage,
  type TranscribeRequest,
  type TranscribeResult,
} from './types';

export interface TranscribeHandlers {
  /** Terminal success with the full transcript. */
  onDone: (result: TranscribeResult) => void;
  /** Terminal failure (translated error key or raw provider message). */
  onError: (error: string) => void;
}

/**
 * Transcribe over the `transcribe-audio` port. The protocol is one-shot, but
 * the port supplies the cancellation channel: the returned function
 * disconnects it, which the background turns into an AbortController abort —
 * the upload stops instead of running to completion invisibly.
 *
 * Mirrors `startStreamOverPort`'s contract: after the terminal message or a
 * cancel, no handler runs again, and cancelling fires neither `onDone` nor
 * `onError` (the caller owns the UI state after cancelling).
 */
export function startTranscribe(
  payload: TranscribeRequest,
  handlers: TranscribeHandlers,
): () => void {
  // `connect` with an options object is Chrome MV3; Firefox accepts the same
  // signature through the polyfill, but the string overload is the universally
  // supported form.
  let port: ReturnType<typeof browser.runtime.connect>;
  try {
    port = browser.runtime.connect({ name: TRANSCRIBE_PORT_NAME });
  } catch {
    // Throws when the extension context is invalidated — the extension was
    // reloaded or updated while this page stayed open. Report it as a terminal
    // error so the caller resets its loading state (there is no port whose
    // `onDisconnect` could do it), and hand back a no-op cancel.
    handlers.onError('STT_FAILED');
    return () => { };
  }

  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    try {
      port.disconnect();
    } catch {
      /* already disconnected */
    }
  };

  port.onMessage.addListener((raw: unknown) => {
    if (closed) return;
    const msg = raw as TranscribePortMessage;
    if (msg?.type === 'ping') return; // SW keepalive — resets the idle timer
    if (msg?.type === 'done') {
      closed = true; // handlers must not run after the terminal message
      try {
        port.disconnect();
      } catch {
        /* already disconnected */
      }
      handlers.onDone(msg.result);
    } else if (msg?.type === 'error') {
      closed = true;
      try {
        port.disconnect();
      } catch {
        /* already disconnected */
      }
      handlers.onError(msg.error);
    }
  });

  // A disconnect without a terminal message means the background died (SW
  // recycle, crash): surface it as an error so the UI never hangs on loading.
  // A user cancel disconnects first and is therefore silent — `closed` is
  // already true by the time this listener runs.
  port.onDisconnect.addListener(() => {
    if (closed) return;
    closed = true;
    handlers.onError('STT_FAILED');
  });

  port.postMessage({ type: 'start', payload } satisfies TranscribePortMessage);

  return finish;
}
