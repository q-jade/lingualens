import { extractSegments, type TextSegment } from './dom-walker';
import { Semaphore } from './semaphore';
import { createPageTranslateChannel, type PageTranslateChannel } from './channel';
import type { ChunkingMode } from '../../shared/types';

export type DisplayMode = 'replace' | 'bilingual';

export interface PageTranslateOptions {
  targetLang: string;
  sourceLang: string;
  displayMode: DisplayMode;
  concurrency: number;
  chunkingMode: ChunkingMode;
}

export interface TranslateProgress {
  total: number;
  done: number;
  errors: number;
}

type ProgressCallback = (progress: TranslateProgress) => void;

export class PageTranslateEngine {
  private segments: TextSegment[] = [];
  private abortController: AbortController | null = null;
  /**
   * Channel of the active run. Closing it disconnects the port, which makes the
   * background abort every in-flight provider fetch (Stop / restore).
   */
  private channel: PageTranslateChannel | null = null;
  /**
   * Resolved translation parts per segment: one part per sub-segment, or a
   * single part when the segment has none. A null part failed to translate
   * and keeps its original text.
   */
  private translatedSegments = new Map<string, (string | null)[]>();
  private bilingualInserted: HTMLElement[] = [];
  /** Inline elements hidden because replace mode emptied them (restored on restore/switchMode). */
  private hiddenEmpty: { el: HTMLElement; prevDisplay: string }[] = [];
  private isRunning = false;

  get running(): boolean {
    return this.isRunning;
  }

  /**
   * Translate all extracted segments. Resolves `false` immediately when a run
   * is already active — the caller must then not treat this resolution as its
   * own session ending. Each run captures its own AbortController: tasks check
   * that local signal instead of `this.abortController`, so a controller
   * installed by a later run cannot "un-abort" this run's queued tasks, and
   * this run finishing late cannot clear `isRunning` for the later one.
   */
  async start(options: PageTranslateOptions, onProgress: ProgressCallback): Promise<boolean> {
    if (this.isRunning) return false;
    this.isRunning = true;
    const controller = new AbortController();
    this.abortController = controller;
    const signal = controller.signal;

    try {
      this.segments = extractSegments(document.body, options.chunkingMode);
    } catch (err) {
      // Extraction failed: never leave the engine stuck in `running`.
      if (this.abortController === controller) this.isRunning = false;
      throw err;
    }

    const progress: TranslateProgress = { total: this.segments.length, done: 0, errors: 0 };
    onProgress({ ...progress });

    // One channel per run: a stale run closing its own channel must never
    // disturb a newer run's channel (the ownership check below mirrors the
    // controller check).
    const channel = createPageTranslateChannel();
    this.channel = channel;

    const sem = new Semaphore(options.concurrency);

    const tasks = this.segments.map(async (segment) => {
      if (signal.aborted) return;

      await sem.acquire();
      if (signal.aborted) { sem.release(); return; }

      try {
        // No applyAdditionalPrompt: page translation must always produce plain
        // translations — the supplementary (e.g. dictionary) prompt never applies.
        const response = await channel.translate({
          text: segment.text,
          sourceLang: options.sourceLang,
          targetLang: options.targetLang,
        });

        if (signal.aborted) return;

        if (response?.success && response.data.translated.trim()) {
          const parts = await this.resolveSegmentParts(segment, response.data.translated, options, signal, channel);
          // Null = aborted while resolving; leave the segment untranslated.
          if (parts && !signal.aborted) {
            this.translatedSegments.set(segment.id, parts);
            this.applyParts(segment, parts, options.displayMode);
            progress.done++;
          }
        } else {
          progress.errors++;
        }
      } catch {
        progress.errors++;
      } finally {
        sem.release();
        // Aborted tasks made no progress — skip the callback so a stale run
        // cannot overwrite a newer session's progress display.
        if (!signal.aborted) onProgress({ ...progress });
      }
    });

    await Promise.allSettled(tasks);
    // Close this run's channel (a no-op when stop() already closed it) and
    // clear the field only if a newer run has not replaced it.
    if (this.channel === channel) this.channel = null;
    channel.close();
    // Only the run that owns the current controller may clear `isRunning` —
    // a stale run finishing late (after stop + a new start) must not.
    if (this.abortController === controller) {
      this.isRunning = false;
    }
    return true;
  }

  stop(): void {
    this.abortController?.abort();
    // Disconnect the port so the background aborts every in-flight fetch.
    this.channel?.close();
    this.channel = null;
    this.isRunning = false;
  }

  restore(): void {
    this.stop();
    this.restoreHiddenEmpty();
    for (const segment of this.segments) {
      for (let i = 0; i < segment.textNodes.length; i++) {
        if (segment.textNodes[i].parentNode) {
          segment.textNodes[i].textContent = segment.originalTexts[i];
        }
      }
    }
    this.removeBilingualMarkers();
    this.translatedSegments.clear();
    this.segments = [];
  }

  switchMode(mode: DisplayMode): void {
    this.restoreHiddenEmpty();
    for (const segment of this.segments) {
      for (let i = 0; i < segment.textNodes.length; i++) {
        if (segment.textNodes[i].parentNode) {
          segment.textNodes[i].textContent = segment.originalTexts[i];
        }
      }
    }
    this.removeBilingualMarkers();

    for (const segment of this.segments) {
      const parts = this.translatedSegments.get(segment.id);
      if (parts) {
        this.applyParts(segment, parts, mode);
      }
    }
  }

  private removeBilingualMarkers(): void {
    for (const el of this.bilingualInserted) {
      el.remove();
    }
    this.bilingualInserted = [];
  }

  /**
   * Map a merged translation back to the segment's sub-segments. The segment
   * text is sent as one line per sub-segment, so a response with the same
   * number of non-empty lines maps 1:1. Otherwise the line structure did not
   * survive translation (models merge short heading lines or hard-wrap long
   * ones) — re-translate each sub-segment on its own instead of guessing split
   * points. Returns null when aborted before all parts were resolved.
   */
  private async resolveSegmentParts(
    segment: TextSegment,
    translated: string,
    options: PageTranslateOptions,
    signal: AbortSignal,
    channel: PageTranslateChannel,
  ): Promise<(string | null)[] | null> {
    const subs = segment.subSegments && segment.subSegments.length > 1
      ? segment.subSegments
      : undefined;
    if (!subs) return [translated];

    const lines = translated
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === subs.length) return lines;

    const parts: (string | null)[] = [];
    for (const sub of subs) {
      if (signal.aborted) return null;
      try {
        const response = await channel.translate({
          text: sub.text,
          sourceLang: options.sourceLang,
          targetLang: options.targetLang,
        });
        if (signal.aborted) return null;
        parts.push(
          response?.success && response.data.translated.trim() ? response.data.translated : null,
        );
      } catch {
        if (signal.aborted) return null;
        parts.push(null);
      }
    }
    return parts;
  }

  /**
   * Apply resolved parts to their sub-segments. A null part keeps its
   * original text — a failed translation must never blank a block.
   */
  private applyParts(segment: TextSegment, parts: (string | null)[], mode: DisplayMode): void {
    const subs = segment.subSegments && segment.subSegments.length > 1
      ? segment.subSegments
      : undefined;
    if (!subs) {
      this.applyToNodes(segment.textNodes, parts[0] ?? '', mode);
      return;
    }
    for (let i = 0; i < subs.length; i++) {
      const part = parts[i];
      if (!part) continue;
      this.applyToNodes(subs[i].textNodes, part, mode);
    }
  }

  private applyToNodes(textNodes: Text[], translated: string, mode: DisplayMode): void {
    if (mode === 'replace') {
      if (textNodes.length > 0) {
        textNodes[0].textContent = translated;
        for (let i = 1; i < textNodes.length; i++) {
          textNodes[i].textContent = '';
        }
        this.hideEmptyInlineAncestors(textNodes.slice(1));
      }
    } else {
      const marker = document.createElement('div');
      marker.className = 'st-translated';
      marker.style.cssText = 'display:block;color:#1a73e8;margin:4px 0 0;font-size:max(12px,1em)';
      marker.textContent = translated;
      const lastNode = textNodes[textNodes.length - 1];
      if (this.insertMarkerAfterText(lastNode, marker)) {
        this.bilingualInserted.push(marker);
      }
    }
  }

  /**
   * In replace mode the translated text is written into the first text node and
   * the rest are cleared. Inline wrappers around cleared nodes (e.g. `<code>`,
   * `<strong>`) are left empty; hide them so their padding/background does not
   * render as an empty box. Restored by `restoreHiddenEmpty`.
   */
  private hideEmptyInlineAncestors(nodes: Text[]): void {
    for (const node of nodes) {
      let current = node.parentElement;
      while (current && PageTranslateEngine.INLINE_TAGS.has(current.tagName)) {
        if (this.isElementEmpty(current)) {
          this.hideElement(current);
        }
        current = current.parentElement;
      }
    }
  }

  private isElementEmpty(el: Element): boolean {
    if ((el.textContent ?? '').trim() !== '') return false;
    return !el.querySelector('img, svg, video, canvas, iframe, input, button, select, textarea, br');
  }

  private hideElement(el: Element): void {
    if (!(el instanceof HTMLElement)) return;
    if (this.hiddenEmpty.some((h) => h.el === el)) return;
    this.hiddenEmpty.push({ el, prevDisplay: el.style.display });
    el.style.display = 'none';
  }

  private restoreHiddenEmpty(): void {
    for (const { el, prevDisplay } of this.hiddenEmpty) {
      el.style.display = prevDisplay;
    }
    this.hiddenEmpty = [];
  }

  private static INLINE_TAGS = new Set([
    'A', 'ABBR', 'ACRONYM', 'B', 'BDO', 'BIG', 'CITE', 'CODE',
    'DFN', 'EM', 'FONT', 'I', 'IMG', 'KBD', 'LABEL', 'MARK',
    'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRIKE', 'STRONG',
    'SUB', 'SUP', 'TIME', 'TT', 'U', 'VAR', 'WBR',
  ]);

  /**
   * Keep markers inside the original container. Inline-wrapped text should place
   * the marker after the highest inline ancestor; direct block text can insert
   * after the text node itself.
   */
  private insertMarkerAfterText(node: Text, marker: HTMLElement): boolean {
    let current = node.parentElement;
    if (!current) return false;

    if (!PageTranslateEngine.INLINE_TAGS.has(current.tagName)) {
      current.insertBefore(marker, node.nextSibling);
      return true;
    }

    while (current.parentElement && PageTranslateEngine.INLINE_TAGS.has(current.parentElement.tagName)) {
      current = current.parentElement;
    }

    current.insertAdjacentElement('afterend', marker);
    return true;
  }
}
