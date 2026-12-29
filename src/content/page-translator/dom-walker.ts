import type { ChunkingMode } from '../../shared/types';
import { isTooShortToTranslate } from '../../shared/translatable-text';

const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED',
  'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'MAP', 'PRE',
  'KBD', 'SAMP', 'VAR', 'LINGUA-LENS', 'INPUT', 'TEXTAREA',
  'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST', 'BUTTON',
]);

const SKIP_ROLES = new Set([
  'tooltip', 'option', 'listbox', 'menu', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'combobox', 'tree', 'treeitem',
]);

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'TD', 'TH', 'BLOCKQUOTE', 'ARTICLE', 'SECTION',
  'FIGCAPTION', 'DETAILS', 'SUMMARY', 'DT', 'DD',
  'MAIN', 'HEADER', 'NAV', 'FOOTER', 'ASIDE', 'FORM',
  'UL', 'OL', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR',
  'FIGURE', 'ADDRESS', 'FIELDSET', 'LEGEND',
]);

const SAFETY_LIMIT = 4000;
const MAX_SEGMENT_CHARS = 800;
const MIN_SEGMENT_CHARS = 100;

/**
 * Single words that are unambiguous brand / product / technical names.
 * Ordinary dictionary words must NOT be listed here even when they double
 * as brands (apple, windows, edge, opera, rust, react, vue, meta, slack,
 * notion, yarn, todo, …): a standalone word can be real prose that needs
 * translating.
 */
const SKIP_WORDS = new Set([
  'github', 'huggingface', 'google', 'facebook', 'twitter', 'youtube',
  'instagram', 'linkedin', 'reddit', 'figma', 'vercel', 'netlify',
  'heroku', 'aws', 'docker', 'kubernetes', 'nginx', 'apache',
  'linux', 'macos', 'firefox', 'javascript', 'typescript', 'golang',
  'nextjs', 'nuxt', 'npm', 'pnpm', 'webpack', 'eslint',
  'openai', 'anthropic', 'microsoft', 'amazon', 'n/a',
]);

const FILE_EXT_RE = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|py|rb|rs|go|java|kt|scala|c|cpp|cc|h|hpp|cs|swift|css|scss|sass|less|html?|xml|svg|json[l5]?|ya?ml|toml|ini|cfg|conf|env|sh|bash|zsh|bat|cmd|ps1|md|mdx|rst|txt|log|csv|sql|graphql|proto|wasm|dll|so|dylib|exe|bin|png|jpe?g|gif|webp|ico|mp[34]|wav|pdf|zip|tar|gz|bz2|xz|rar|7z|woff2?|ttf|otf|eot|lock|map|d\.ts)$/i;

/**
 * Full-text URL / e-mail detection. The URL token class is ASCII-only on
 * purpose: `\S+` also matches non-Latin text, so a URL directly followed by
 * CJK prose with no separating space would be mistaken for a pure URL and
 * skipped. Trailing sentence punctuation is allowed, including full-width
 * forms. Paths are NOT matched here — they share one rule below regardless
 * of whether they start with `/`, `./`, or `../`.
 */
const URL_EMAIL_RE =
  /^(?:(?:https?:\/\/|www\.)[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+|(?:mailto:)?[A-Za-z0-9._%+-]+@[^\s@]+\.[A-Za-z]{2,})[.,;:!?。、，；：！？]?$/;

/**
 * Path shape: optional `.` / `..` prefix, optional leading `/`, then
 * word-like segments joined by `/` (src/components/file.ts, /api/v1/chat,
 * ./foo, ../bar). The slash-count / extension rule lives in
 * shouldSkipTranslation so prose such as "and/or" is not treated as a path.
 */
const PATH_RE = /^(?:\.{1,2})?\/?[\w@.-]+(?:\/[\w@.-]+)*$/;

/**
 * Returns true if the text doesn't need translation:
 * - Pure numbers (with optional commas, dots, percent, currency symbols)
 * - A single word that is a well-known brand/tech term
 * - Pure punctuation or symbols
 * - Very short content (single character)
 * - URLs, emails, file paths (absolute, relative, and bare filenames)
 */
function shouldSkipTranslation(text: string): boolean {
  const trimmed = text.trim();
  if (isTooShortToTranslate(trimmed)) return true;

  // `\p{N}` / `\p{Sc}` instead of `\d` and a hardcoded currency list: Unicode
  // digits (½, ①, …) and currency symbols (₽, ₹, ￥, …) are covered too; `:`
  // lets clock times (10:30) through.
  if (/^[\p{N},.\s%\p{Sc}+\-*/=():]+$/u.test(trimmed)) return true;

  // Pure punctuation/symbols. Unicode-aware check: `\w` is ASCII-only, so
  // words in non-Latin scripts (Cyrillic, CJK, …) would match `[^\w\s]` and
  // be mistaken for punctuation.
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return true;

  // URL and email must be the WHOLE text. A prefix-only match would skip a
  // sentence that merely starts with an inline-code URL.
  if (URL_EMAIL_RE.test(trimmed)) return true;

  // Paths (relative, `./` / `../` prefixed, or absolute) all share one rule:
  // a `./` or `../` prefix is unambiguous relative-path notation, so it
  // always counts as a path. Otherwise require at least two `/` separators
  // (src/components/file.ts, /api/v1/chat) or one separator plus a known
  // file extension (src/file.ts); a single slash between plain words
  // ("and/or", "ON/OFF") is ordinary text.
  if (PATH_RE.test(trimmed)) {
    if (/^\.{1,2}\//.test(trimmed)) return true;
    const slashes = trimmed.split('/').length - 1;
    if (slashes >= 2) return true;
    if (slashes >= 1 && FILE_EXT_RE.test(trimmed)) return true;
  }

  // Bare filenames with known extensions (e.g., package.json, dom-walker.ts)
  if (/^[\w.-]+$/.test(trimmed) && FILE_EXT_RE.test(trimmed)) return true;

  // Only an ASCII-only single word can be a brand/tech term. Without the
  // ASCII guard, stripping non-ASCII letters would turn mixed phrases like
  // "Python代码" into "python" and skip them.
  if (/^[\x00-\x7F]+$/.test(trimmed)) {
    const words = trimmed.split(/\s+/);
    if (words.length === 1) {
      // Keep `/` so the `n/a` entry can match; other punctuation is stripped.
      const lower = trimmed.toLowerCase().replace(/[^a-z0-9/]/g, '');
      if (SKIP_WORDS.has(lower)) return true;
    }
  }

  return false;
}

export interface SubSegment {
  textNodes: Text[];
  originalTexts: string[];
  /** The sub-segment's own text — exactly one line of the containing segment's text. */
  text: string;
}

export interface TextSegment {
  id: string;
  textNodes: Text[];
  originalTexts: string[];
  text: string;
  subSegments?: SubSegment[];
}

function isVisible(el: Element): boolean {
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  if (el.hasAttribute('hidden')) return false;
  return true;
}

function isPopupOverlay(el: Element): boolean {
  const style = getComputedStyle(el);
  const position = style.position;
  if (position !== 'absolute' && position !== 'fixed') return false;
  const role = el.getAttribute('role');
  if (role && SKIP_ROLES.has(role)) return true;
  const cls = el.className;
  if (typeof cls === 'string' && SKIP_CLASS_RE.test(cls)) return true;
  return false;
}

const SKIP_CLASS_RE = /\b(dropdown|popover|tooltip|popup|select-menu|menu-list|listbox|menu-item|dropdown-item|tippy|popper)\b/i;
const SR_ONLY_RE = /\b(sr-only|visually-hidden|visuallyhidden|screen-reader-only|screenreader)\b/i;

/**
 * `<code>` is inline by default and appears inside prose (a package name, a
 * CLI flag), so its text must stay in the segment. A `<code>` styled as a
 * block is a code block and is skipped like `<pre>`.
 */
function isBlockCode(el: Element, cache: WeakMap<Element, boolean>): boolean {
  const cached = cache.get(el);
  if (cached !== undefined) return cached;
  const display = getComputedStyle(el).display;
  const result = !display.startsWith('inline') && display !== 'contents' && display !== 'ruby';
  cache.set(el, result);
  return result;
}

function isInsideSkipTag(
  node: Node,
  root: Element,
  blockCodeCache: WeakMap<Element, boolean>,
): boolean {
  let current = node.parentElement;
  while (current && current !== root) {
    if (SKIP_TAGS.has(current.tagName)) return true;
    if (current.tagName === 'CODE' && isBlockCode(current, blockCodeCache)) return true;
    const role = current.getAttribute('role');
    if (role && SKIP_ROLES.has(role)) return true;
    if (current.getAttribute('aria-hidden') === 'true') return true;
    const cls = current.className;
    if (typeof cls === 'string') {
      if (SKIP_CLASS_RE.test(cls)) return true;
      if (SR_ONLY_RE.test(cls)) return true;
    }
    if (current.hasAttribute('data-tippy-root') || current.hasAttribute('data-popper-placement')) return true;
    current = current.parentElement;
  }
  return false;
}

function isInsideInlineCode(node: Node, root: Element): boolean {
  let current = node.parentElement;
  while (current && current !== root) {
    if (current.tagName === 'CODE') return true;
    current = current.parentElement;
  }
  return false;
}

/**
 * A segment whose text is entirely inline code (plus punctuation) has nothing
 * to translate — e.g. `<code>--flag</code>,`.
 *
 * The walk stops at the segment's block ancestor: a `<code>` wrapping a block
 * (e.g. `<code><div>…</div></code>`) is not inline code for that block's text,
 * even though its computed display may still be `inline`.
 */
function isOnlyInlineCodeOrPunctuation(nodes: Text[], root: Element): boolean {
  if (nodes.length === 0) return false;
  const ancestor = findBlockAncestor(nodes[0], root);
  return nodes.every((node) => {
    if (isInsideInlineCode(node, ancestor)) return true;
    const trimmed = (node.textContent ?? '').trim();
    return trimmed === '' || !/[\p{L}\p{N}]/u.test(trimmed);
  });
}

function isBlockLike(tagName: string): boolean {
  return BLOCK_TAGS.has(tagName) || tagName.includes('-');
}

function findBlockAncestor(node: Node, root: Element): Element {
  let current = node.parentElement;
  while (current && current !== root) {
    if (isBlockLike(current.tagName)) return current;
    current = current.parentElement;
  }
  return root;
}

/**
 * Bidirectional search for the best split point near `target` within
 * [toleranceLow, toleranceHigh]. Prefers paragraph breaks (\n\n) over
 * sentence endings, and picks the candidate closest to `target`.
 * Returns the char index immediately after the boundary, or null.
 */
function findBestSplitPoint(
  text: string,
  target: number,
  toleranceLow: number,
  toleranceHigh: number,
): number | null {
  const high = Math.min(toleranceHigh, text.length);
  const low = Math.max(toleranceLow, 0);
  const region = text.slice(low, high);

  let bestPara: number | null = null;
  let bestParaDist = Infinity;
  const paraRe = /\n\s*\n/g;
  let m: RegExpExecArray | null;
  while ((m = paraRe.exec(region)) !== null) {
    const absPos = low + m.index + m[0].length;
    const dist = Math.abs(absPos - target);
    if (dist < bestParaDist) {
      bestParaDist = dist;
      bestPara = absPos;
    }
  }
  if (bestPara !== null) return bestPara;

  let bestSentence: number | null = null;
  let bestSentDist = Infinity;
  const sentRe = /[.!?;。！？；]\s/g;
  while ((m = sentRe.exec(region)) !== null) {
    const absPos = low + m.index + m[0].length;
    const dist = Math.abs(absPos - target);
    if (dist < bestSentDist) {
      bestSentDist = dist;
      bestSentence = absPos;
    }
  }
  return bestSentence;
}

interface NodeGroup {
  ancestor: Element;
  nodes: Text[];
}

/**
 * True when the DOM has whitespace between two adjacent text nodes — either at
 * the edges of the nodes themselves or in a whitespace-only text node between
 * them. Rebuilding text with this check avoids inserting a space before
 * punctuation (e.g. `<code>--flag</code>, <code>--x</code>`).
 */
function hasWhitespaceBetween(previous: Text, next: Text): boolean {
  const prevRaw = previous.textContent ?? '';
  const nextRaw = next.textContent ?? '';
  if (/\s$/.test(prevRaw) || /^\s/.test(nextRaw)) return true;
  const range = document.createRange();
  try {
    range.setStartAfter(previous);
    range.setEndBefore(next);
    return /\s/.test(range.toString());
  } catch {
    return false;
  } finally {
    range.detach();
  }
}

function textFromNodes(nodes: Text[]): string {
  let text = '';
  let prev: Text | null = null;
  for (const node of nodes) {
    const trimmed = (node.textContent ?? '').trim();
    if (!trimmed) continue;
    if (prev && hasWhitespaceBetween(prev, node)) {
      text += ' ';
    }
    text += trimmed;
    prev = node;
  }
  return text;
}

function hasLineBreakBetween(previous: Text, next: Text): boolean {
  const range = document.createRange();
  try {
    range.setStartAfter(previous);
    range.setEndBefore(next);
    return Boolean(range.cloneContents().querySelector('br'));
  } catch {
    return false;
  } finally {
    range.detach();
  }
}

function splitByLineBreaks(nodes: Text[]): SubSegment[] {
  const subSegments: SubSegment[] = [];
  let currentNodes: Text[] = [];

  function flush() {
    const text = textFromNodes(currentNodes);
    if (isTooShortToTranslate(text)) {
      currentNodes = [];
      return;
    }

    subSegments.push({
      textNodes: currentNodes,
      originalTexts: currentNodes.map((n) => n.textContent ?? ''),
      text,
    });
    currentNodes = [];
  }

  for (const node of nodes) {
    if (currentNodes.length > 0 && hasLineBreakBetween(currentNodes[currentNodes.length - 1], node)) {
      flush();
    }
    currentNodes.push(node);
  }
  flush();

  return subSegments;
}

function createSegment(nodes: Text[], idCounter: { value: number }): TextSegment | null {
  const subSegments = splitByLineBreaks(nodes);
  const text = subSegments.length > 1
    ? subSegments.map((s) => s.text).join('\n')
    : textFromNodes(nodes);

  if (isTooShortToTranslate(text)) return null;

  return {
    id: `seg-${idCounter.value++}`,
    textNodes: nodes,
    originalTexts: nodes.map((n) => n.textContent ?? ''),
    text,
    ...(subSegments.length > 1 ? { subSegments } : {}),
  };
}

/**
 * Given a group of text nodes and a char limit, split them into segments
 * respecting paragraph and sentence boundaries.
 */
function splitGroup(
  nodes: Text[],
  limit: number,
  idCounter: { value: number },
): TextSegment[] {
  const fullText = textFromNodes(nodes);
  if (isTooShortToTranslate(fullText)) return [];

  if (fullText.length <= limit) {
    const segment = createSegment(nodes, idCounter);
    return segment ? [segment] : [];
  }

  // Build a char-offset map: for each text node, record where it starts in fullText
  const nodeOffsets: { node: Text; start: number; end: number; trimmed: string }[] = [];
  let offset = 0;
  let prev: Text | null = null;
  for (const node of nodes) {
    const trimmed = node.textContent?.trim() ?? '';
    if (!trimmed) continue;
    if (prev && hasWhitespaceBetween(prev, node)) offset += 1;
    const start = offset;
    const end = offset + trimmed.length;
    nodeOffsets.push({ node, start, end, trimmed });
    offset = end;
    prev = node;
  }

  const segments: TextSegment[] = [];
  let cursor = 0;

  while (cursor < nodeOffsets.length) {
    // Find how many nodes fit within `limit` chars from the current position
    const startOffset = nodeOffsets[cursor].start;
    let endIdx = cursor;
    for (let i = cursor; i < nodeOffsets.length; i++) {
      if (nodeOffsets[i].end - startOffset > limit && i > cursor) break;
      endIdx = i;
    }

    // The text covered by nodes [cursor..endIdx]
    const coveredEnd = nodeOffsets[endIdx].end;
    const coveredLen = coveredEnd - startOffset;

    if (coveredLen > limit && endIdx > cursor) {
      // Try to find a better split within these nodes
      const textSlice = fullText.slice(startOffset, coveredEnd);
      const splitAt = findBestSplitPoint(
        textSlice,
        limit,
        Math.floor(limit * 0.6),
        Math.ceil(limit * 1.25),
      );

      if (splitAt !== null) {
        const absSplit = startOffset + splitAt;
        // Find the text node boundary closest to absSplit
        let splitNodeIdx = cursor;
        for (let i = cursor; i <= endIdx; i++) {
          if (nodeOffsets[i].end >= absSplit) {
            splitNodeIdx = i;
            break;
          }
        }
        // Include the node at splitNodeIdx if the split is past its midpoint
        const nodeEntry = nodeOffsets[splitNodeIdx];
        const midpoint = (nodeEntry.start + nodeEntry.end) / 2;
        if (absSplit >= midpoint) splitNodeIdx++;

        if (splitNodeIdx > cursor) {
          const segNodes = nodeOffsets.slice(cursor, splitNodeIdx).map((e) => e.node);
          const segment = createSegment(segNodes, idCounter);
          if (segment) segments.push(segment);
          cursor = splitNodeIdx;
          continue;
        }
      }
    }

    // Default: take nodes [cursor..endIdx] as one segment
    const segNodes = nodeOffsets.slice(cursor, endIdx + 1).map((e) => e.node);
    const segment = createSegment(segNodes, idCounter);
    if (segment) segments.push(segment);
    cursor = endIdx + 1;
  }

  return segments;
}

/**
 * Merge adjacent small segments (under MIN_SEGMENT_CHARS) into larger ones,
 * keeping the combined text under `limit`. Stores original segments as
 * subSegments so the engine can map translations back.
 */
function mergeSmallSegments(segments: TextSegment[], limit: number): TextSegment[] {
  if (segments.length <= 1) return segments;

  const merged: TextSegment[] = [];
  let pending: TextSegment | null = null;
  let pendingSubs: SubSegment[] = [];

  function getSubSegments(seg: TextSegment): SubSegment[] {
    return seg.subSegments ?? [{
      textNodes: seg.textNodes,
      originalTexts: seg.originalTexts,
      text: seg.text,
    }];
  }

  function flush() {
    if (!pending) return;
    if (pendingSubs.length > 1) {
      pending.subSegments = pendingSubs;
    }
    merged.push(pending);
    pending = null;
    pendingSubs = [];
  }

  for (const seg of segments) {
    if (!pending) {
      pending = { ...seg };
      // Copy the array: getSubSegments may return seg.subSegments by reference,
      // and pendingSubs.push(...) later must not mutate the input segments.
      pendingSubs = [...getSubSegments(seg)];
      continue;
    }

    const combinedLen = pending.text.length + 1 + seg.text.length;
    if (pending.text.length < MIN_SEGMENT_CHARS && combinedLen <= limit) {
      pending = {
        id: pending.id,
        textNodes: [...pending.textNodes, ...seg.textNodes],
        originalTexts: [...pending.originalTexts, ...seg.originalTexts],
        text: pending.text + '\n' + seg.text,
      };
      pendingSubs.push(...getSubSegments(seg));
    } else {
      flush();
      pending = { ...seg };
      pendingSubs = [...getSubSegments(seg)];
    }
  }
  flush();

  return merged;
}

export function extractSegments(
  root: Element = document.body,
  chunkingMode: ChunkingMode = 'quality',
): TextSegment[] {
  const blockCodeCache = new WeakMap<Element, boolean>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.textContent?.trim()) return NodeFilter.FILTER_REJECT;
      if (isInsideSkipTag(node, root, blockCodeCache)) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (!isVisible(parent)) return NodeFilter.FILTER_REJECT;
      if (isPopupOverlay(parent)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const groups: NodeGroup[] = [];
  const ancestorIndex = new Map<Element, number>();

  let textNode: Text | null;
  while ((textNode = walker.nextNode() as Text | null)) {
    const ancestor = findBlockAncestor(textNode, root);
    let idx = ancestorIndex.get(ancestor);
    if (idx === undefined) {
      idx = groups.length;
      groups.push({ ancestor, nodes: [] });
      ancestorIndex.set(ancestor, idx);
    }
    groups[idx].nodes.push(textNode);
  }

  const limit = chunkingMode === 'quality' ? SAFETY_LIMIT : MAX_SEGMENT_CHARS;
  const idCounter = { value: 0 };
  let segments: TextSegment[] = [];

  for (const group of groups) {
    const groupSegments = splitGroup(group.nodes, limit, idCounter);
    segments.push(...groupSegments);
  }

  segments = segments.filter((seg) => !shouldSkipTranslation(seg.text));
  // A segment made up entirely of inline code (plus punctuation) has nothing to translate.
  segments = segments.filter((seg) => !isOnlyInlineCodeOrPunctuation(seg.textNodes, root));
  segments = mergeSmallSegments(segments, limit);

  return segments;
}
