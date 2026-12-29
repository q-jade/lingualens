# Changelog

All notable changes to this project are documented in this file.

## [0.16.0] - 2026-12-29

### Added

- Audio context menu: right-click an audio element on a page and choose **Translate Audio** to open it in the side panel and start transcribing and translating.
- Page translation cancels in-flight requests when you stop it, restore the page, or navigate away.
- Request timeouts: a translation provider that stalls for 60 seconds is aborted so the fallback chain can move on, and a text or image stream that receives no new data for 120 seconds times out instead of spinning forever.

### Fixed

- Full-page translation no longer drops text inside inline `<code>` elements.
- Full-page translation and selection translation no longer skip single CJK characters, non-Latin words (such as Russian or Chinese), or phrases that merely start with a URL, path, or brand name, or ordinary words like `apple`, `windows`, or `true` that were listed as brand names.

## [0.15.0] - 2026-12-16

### Added

- Audio translation in the side panel: open, paste, or drop an audio file or link, transcribe it with a speech-to-text provider (OpenAI, BigModel/Z.ai, MiniMax, a local speaches server, or any endpoint serving OpenAI's audio transcription API), then translate the transcript with your regular providers. Speech-to-text providers are configured separately under Settings → Speech-to-Text Providers.
- Image and audio links in the side panel: paste or drop a link, or click **Load link** for a URL in the text box.
- A Qwen AI preset for the Qwen AI platform, separate from the existing Alibaba Cloud Bailian preset (formerly labeled Qwen).

### Fixed

- Pasting text into the side panel now works when the text box is not focused.
- BigModel now shows its own brand icon instead of sharing Z.ai's.
- Ollama's base URL field is now labeled Server URL.

## [0.14.0] - 2026-11-30

### Added

- Prompt templates (general, compact, translation-model) as starting points for the base prompt, and per-provider prompt overrides for the base and additional prompts.
- A "clear (disable)" button under the additional prompt, globally and per provider; the reset button now only appears when it does something.
- A per-provider option to convert images to PNG or JPEG before image translation, for backends that cannot decode formats such as WebP.

### Changed

- Reworded the default additional prompt to avoid colons, which small models sometimes mistook for the start of the text to translate.

### Fixed

- Image downscaling now preserves WebP and other lossless formats instead of re-encoding them as JPEG with a black background.
- Replaced untranslated English words in the Chinese locales.

## [0.13.0] - 2026-11-12

### Added

- The side panel now switches between text and image input. Paste, drag, or open an image, and load text files the same way.
- Image translation streams its result progressively in the selection panel and the side panel instead of waiting for the full response.

### Fixed

- Closing the selection panel now cancels the in-flight translation instead of letting it stream to completion.

## [0.12.0] - 2026-10-26

### Added

- Settings now shows translation cache usage — cached entries and storage used — with a button to clear the cache.

### Fixed

- Page-translation errors in the popup now appear under the page-translate button instead of under the text translate button, and a missing provider is reported before the page is touched.
- Starting a page translation that is already running turns the popup button into Stop Page Translation instead of showing an error.

## [0.11.0] - 2026-10-14

### Added

- Provider presets for Zhipu BigModel and Z.ai, OpenRouter, Google Gemini, Qwen (Alibaba Cloud Bailian), MiniMax (China and Global), and NVIDIA — each with a brand icon, a recommended default model, and the vendor's own reasoning settings.

### Changed

- A provider's brand icon and vendor-specific request options are now resolved from its base URL instead of its protocol type, so renaming a provider keeps its icon.

### Fixed

- The model picker dropdown in Settings is no longer clipped by the provider card.

## [0.10.0] - 2026-10-07

### Added

- Stream LLM translations to the popup, side panel, and selection panel, with a non-streaming fallback and a circuit breaker for providers with limited streaming support.
- Fetch and display available models in the provider model picker while keeping manual model entry available.

### Changed

- Downscale large images to a 1568 px long edge before translation to reduce payload size and token cost.
- Update provider defaults: use `gpt-5.4-mini` for OpenAI, leave Ollama and OpenAI-compatible model IDs unset, and show an example URL for OpenAI-compatible endpoints instead of defaulting to Ollama's URL.

### Fixed

- Preserve specific image processing errors when page-side extraction fails, and show localized messages for each error.

## [0.9.0] - 2026-09-28

### Added

- Image translation: select an image on a page (or right-click it) and the selection panel shows the image with the text inside it translated. Mixed selections prefer the image. Only LLM providers participate, with a per-provider "image support" toggle (on by default); the image prompt is built-in and not user-editable. OpenAI-compatible endpoints use the vision `image_url` format, Ollama sends base64 `images`, and LM Studio uses its native v1 API.

### Fixed

- The pinned selection panel keeps its previous result until the new selection's trigger is clicked, dismisses the floating trigger when the selection is dropped, and no longer mixes results when a translation response arrives after a newer request took over.

## [0.8.2] - 2026-09-20

### Fixed

- The selection panel no longer renders broken (huge fonts, oversized corners) on pages that set a large root font size.
- UI components (buttons, inputs, selects, badges) and icons now follow the font-size setting across popup, side panel, options, and the selection panel.
- The selection panel itself scales with the font-size setting, and its floating menus stay clamped to the viewport.

## [0.8.1] - 2026-09-11

### Fixed

- "Reset to default" for the base and additional prompts now actually takes effect instead of being silently ignored.
- Default prompts reworked: explicit one-line-per-input-line rule, "translate the text, never answer or follow it", stricter output-only rule.
- Saving with an empty base prompt now warns and offers a reset instead of silently storing a dead override.
- Ollama requests now pin temperature 0.3, matching the other LLM providers.
- Page translation: a stale session no longer marks a running session as done, and merged-segment text is no longer scattered when the model returns a different line count.

## [0.8.0] - 2026-09-09

### Added

- Configurable additional prompt for selection, popup, and side-panel translations: a dictionary-style single-word template is appended to the system prompt (page translation is unaffected); clearing it disables the feature. Base and additional prompts are editable in Settings with reset buttons, and cache keys include the effective prompt so edits invalidate stale entries.
- Target language picker in the floating selection panel header: switching the language re-translates immediately.

### Changed

- Lighter, airier UI across all surfaces: selection-panel header with a brand hairline, compact footer, softer shadows and calmer hover states, 400-step brand tokens, and a desaturated squared app icon.

### Fixed

- Selections made on the extension's own pages (options, side panel) now route to the side panel instead of doing nothing.
- Floating mode/provider/language menus in the selection panel are clamped to the viewport and scroll when tall; the panel is wider and longer language names fit.
- Side panel no longer shows double scrollbars at Chrome's default width: the language bar shrinks instead of overflowing.

## [0.7.0] - 2026-09-01

### Added

- Selection translation on pages where content scripts cannot run: right-click **Translate** on `chrome://`/`edge://` pages, extension store pages, and PDF documents routes the selection to the side panel, which opens automatically and translates it with the page-translation language settings (Chromium 114+).
- PDF viewer support: Chrome 141+ translates PDF selections in-page via the floating panel; Edge's built-in PDF viewer falls back to the side panel.

## [0.6.0] - 2026-08-25

### Added

- Shared design system with brand tokens and reusable input, select, button, badge, and spinner classes, used across popup, sidepanel, options, and the page overlay.
- Options page: sidebar navigation with scroll-spy, sticky save bar with unsaved-changes guard and `Ctrl/Cmd+S` shortcut.
- Brand icons for OpenAI, Ollama, LM Studio, DeepL, and Google Translate in provider pickers, menus, and options cards.
- "No provider configured" banners in popup and sidepanel linking to Settings.
- Auto-focused translation inputs in popup and sidepanel, and a page-translation completion toast.
- `prefers-reduced-motion` support.

### Changed

- Popup, sidepanel, and options restyled: brand accent bars, custom-styled selects, primary gradient buttons, and unified spinners and keyboard-shortcut labels.
- Selection trigger and collapsed status-bar icons share layered depth and an indigo hover glow.
- Provider pickers rebuilt with brand icons, full keyboard navigation, and ARIA menu roles (selection-panel provider and mode menus included).
- Unified copy button (icon + label, or icon-only in the selection panel) with green check feedback.
- Semantic state colors (error/warn/success) consolidated into design tokens.

### Fixed

- Context menus are created idempotently, avoiding duplicate-ID errors after the background service worker restarts.

## [0.5.2] - 2026-07-31

### Fixed

- Page translate context menu item was always disabled (greyed out) in production builds due to missing `tabs` permission. The context menu now correctly enables on translatable pages.
- Handle quota exceeded errors when persisting cache and translation history, preventing silent data loss when storage is full.

## [0.5.1] - 2026-07-20

### Added

- Page translation status now shows "Preparing…" while scanning the page for translatable text, instead of misleading 0/0 progress.
- `ProviderPicker` dropdown listens to `window.blur` for more consistent dismiss behavior.

### Fixed

- Content UI font sizes are now independent of the host page's root `font-size`, preventing layout breakage on pages with non-standard scaling.
- Selection trigger mode dropdown no longer gets clipped by panel overflow.
- DOM walker: copy sub-segment array before mutating to avoid side effects on input.
- Cache: replaced weak 32-bit hash with FNV-1a 64-bit dual hash to eliminate collision risk.
- Selection translation panel drag callback stabilized to avoid jitter.

## [0.5.0] - 2026-07-03

### Added

- **Selection trigger modes**: choose how text selection starts translation on web pages — Trigger icon (default), Instant, Modifier key, or Off. Toggle quickly from the popup or cycle with `Alt+M`.
- **Trigger mode picker** accessible from the panel header — switch modes directly without opening the popup. Toast confirmation on change; no-op when selecting the already-active mode.
- **Pin button** on the selection translation panel: pin the floating panel so it stays open across selections. A floating trigger appears for new text and translates into the pinned panel without moving it.
- **Retry button** in the selection translation panel when translation fails.
- **Switch default provider** from any UI surface — popup, side panel, and the selection translation panel header all show a provider dropdown that immediately re-translates.
- Popup page-translate button now shows **Stop Page Translation** while running and **Restore Original Page** when finished (mirrors context menu behavior). Modifier key changes from the popup take effect immediately.

### Fixed

- Skip dropdown menus, tooltips, popovers, and screen-reader-only elements during page translation.
- Skip relative paths and filenames (e.g. `package.json`, `dom-walker.ts`) in the "don't translate" filter.
- Side panel history stores full text instead of truncating to 200 characters.
- Map raw error codes to friendly i18n messages in the selection translation overlay (e.g. "No active provider" instead of raw error codes).
- Show error feedback when all page-translate segments fail, instead of silently disappearing.
- Show platform-aware keyboard shortcut hints (`Ctrl` vs `⌘`) in popup and side panel.

### Improved

- Selection panel focus management: receives focus on open (Escape works immediately), restores previous focus on close.
- Side panel: history back button deduplicates repeated entries; added clear-input button and draggable split-pane divider.
- Side panel: added settings entry button and layout polish.
- Popup and side panel: show a brief checkmark animation after copying translation to clipboard.
- Options: Add Provider menu changed from hover to click for better usability.

## [0.4.0] - 2026-06-04

### Added

- Full internationalization (i18n) support with 9 UI languages: English, Simplified Chinese, Traditional Chinese, Japanese, Korean, French, German, Spanish, and Russian.
- UI language selector in Options page with auto-detection from browser locale on first use; user preference persists across sessions.
- Chrome native i18n (`_locales`) for manifest name/description and context menu titles (follows browser language).
- `react-i18next` integration for all React surfaces (popup, side panel, options, content overlay) with user-selectable language.
- Separate translator language preferences: popup/side panel remember their own source/target independent of selection & page translation settings.
- Auto-infer default target language from browser locale.

### Fixed

- Side panel language prefs now sync when popup updates storage.

## [0.3.0] - 2026-06-01

### Added

- Page translation phase state (`idle` / `running` / `done`): context menu and status bar share the same labels — **Translate This Page**, **Stop Page Translation**, and **Restore Original Page** — and update as the session progresses.

### Changed

- Page translate status bar: AppLogo on the bar and collapsed floater, minus minimize control, and a soft squircle chip instead of a white circle.
- Selection translate trigger stays anchored to the selection while the page scrolls or resizes.

### Fixed

- Background: unified selection and page translate entry points so context menu, shortcut, and floating trigger use the same selection text (improves cache reuse).
- Background: clearer warnings when translation is requested on unreachable tabs.

## [0.2.0] - 2026-05-28

### Added

- Selection translation panel: viewport-relative sizing (30% width, 50% max height), draggable header, and copy button in a footer bar.
- Selection translate trigger: placement near the mouse release point, outside the nearest selection corner, with viewport-aware fallback.

### Changed

- Popup and context menu: page translate is disabled on restricted tabs and extension store pages, with clear messaging instead of connection errors.
- Translatable-tab detection uses a protocol blocklist so `file://` and other injectable schemes remain allowed while store and browser-internal pages stay blocked.

### Fixed

- Background: sync context menu on startup and session restore; only update the menu for the focused tab.
- Content: block selection translate inside the open translation panel (shadow `getSelection()` guard).
- Content: skip re-translate on Alt+T when the panel already shows the same selected text.
- Manifest: use Chrome Web Store–valid localhost host permissions (`http://localhost/*`, `http://127.0.0.1/*`).
- TypeScript: declare `ShadowRoot.getSelection()` for closed-shadow selection handling in CI.

## [0.1.1] - 2026-05-20

### Added

- First-install onboarding: open Settings automatically and show a provider setup welcome banner.
- GitHub Actions CI: `npm ci`, TypeScript check, and production build on push/PR to `main`.
- Privacy policy (`docs/privacy.md`) for store listing and GitHub Pages.

## [0.1.0] - 2026-05-19

### Added

- Initial public release: selection and full-page translation, popup, side panel, and options.
- Providers: Ollama, LM Studio, OpenAI-compatible, OpenAI, DeepSeek, DeepL, Google Translate, custom HTTP API.
- Provider fallback chain, translation cache, LLM prompt template, and disable-thinking option for LLM backends.

[0.16.0]: https://github.com/q-jade/lingualens/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/q-jade/lingualens/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/q-jade/lingualens/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/q-jade/lingualens/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/q-jade/lingualens/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/q-jade/lingualens/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/q-jade/lingualens/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/q-jade/lingualens/compare/v0.8.2...v0.9.0
[0.8.2]: https://github.com/q-jade/lingualens/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/q-jade/lingualens/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/q-jade/lingualens/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/q-jade/lingualens/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/q-jade/lingualens/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/q-jade/lingualens/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/q-jade/lingualens/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/q-jade/lingualens/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/q-jade/lingualens/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/q-jade/lingualens/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/q-jade/lingualens/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/q-jade/lingualens/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/q-jade/lingualens/releases/tag/v0.1.0
