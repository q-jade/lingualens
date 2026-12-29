/**
 * A single CJK character is often a complete word on its own (e.g. 版 =
 * "edition", あ, 한), so it must not be treated as "too short to translate".
 * Isolated Latin letters, digits, and punctuation still are.
 */
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * True when `text` is too short to be worth translating: empty, or a single
 * character that is not CJK. Callers pass already-trimmed text.
 */
export function isTooShortToTranslate(text: string): boolean {
  // Count code points, not UTF-16 units: one astral character (e.g. an emoji)
  // is a single character, not two.
  const chars = [...text];
  if (chars.length === 0) return true;
  if (chars.length > 1) return false;
  return !CJK_CHAR_RE.test(text);
}
