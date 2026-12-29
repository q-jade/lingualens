Translate the web with the providers you choose

LinguaLens is a browser translation extension built for flexibility. Unlike tools tied to a single cloud vendor, LinguaLens lets you decide where every translation runs: on your own computer with local LLMs, through major cloud APIs, via any OpenAI-compatible gateway. Set a default provider, add an optional fallback chain, and translation continues even when your primary service is unavailable.

WHY LINGUALENS

• Bring your own backend — No lock-in to one translation service.
• Local-first option — Use Ollama or LM Studio so sensitive text can stay on your machine.
• Cloud when you need it — OpenAI, DeepSeek, DeepL, Google Cloud Translation, and more.
• OpenAI-compatible endpoints — Works with any gateway or proxy that exposes /v1/chat/completions.
• Resilient workflow — Ordered fallback providers if the default fails mid-session.
• Honest privacy model — LinguaLens runs no translation servers; you choose who receives your text.
• Multi-language interface — 9 UI languages: English, 中文 (简/繁), 日本語, 한국어, Français, Deutsch, Español, Русский.

TRANSLATION PROVIDERS

Local
• Ollama (default preset) — runs on localhost:11434
• LM Studio — Uses LM Studio's native local API

Cloud Presets
• OpenAI, DeepSeek, DeepL (Free & Pro), Google Cloud Translation, BigModel (Zhipu), Z.ai (Zhipu), OpenRouter, Google Gemini, Alibaba Cloud Bailian, Qwen AI, MiniMax, MiniMax Global, NVIDIA
• OpenAI Compatible — Any user-supplied base URL exposing /v1/chat/completions

Verify each provider's connectivity from Settings before saving. API keys (when required) are stored locally in your browser storage.

FEATURES

Selection Translation
Select text on any web page — including PDF documents open in the browser. Choose from four trigger modes: a floating icon near your selection (default), instant translation on select, hold a modifier key to trigger, or turn the trigger off. Open the panel to view results, retry on failure, copy the translation, or dismiss it. Pin the panel to keep it open across multiple selections. Also available via right-click context menu, or press Alt+T to translate the current selection in one step. Switch the active translation provider or the target language — with instant re-translation — from the panel header. On pages where content scripts cannot run (browser internal pages, extension stores), right-click Translate routes the selection to the side panel, which opens automatically.

Image Translation
Select an image on the page (or right-click it) and the panel shows the image with the text inside it translated. Mixed selections prefer the image. Requires an LLM provider with a vision-capable model — toggle "Image support" per provider in Settings (on by default). The image prompt is built-in and not user-editable. The side panel's image mode also translates a pasted, dragged, or opened image.

Audio Translation
Switch the side panel to Audio and open, paste, or drop an audio file or link, or right-click an audio element on a page and choose "Translate Audio". A speech-to-text provider configured in Settings transcribes it first, then your regular translation providers translate the transcript.

Full-Page Bilingual Translation
Convert articles, docs, and long pages into inline bilingual or replacement reading without leaving the site. Toggle between modes anytime from the status bar. Start from the popup ("Translate This Page"), the page context menu, or Alt+Shift+T. A status bar shows progress and lets you stop translation, restore the original text, or switch display mode.

Page Translation Modes
• Quality — Larger chunks, better context for LLM translation
• Speed — Smaller chunks, faster progressive updates

Popup Translator
Click the toolbar icon to paste or type text, pick a target language, and translate instantly. Jump to Settings or start full-page translation on the active tab.

Side Panel
Open a dedicated translation workspace from the popup. Set source and target languages, swap them, view results, and browse recent translations stored locally on your device. Switch between text, image, and audio input — paste or drag in content, open a file, or load a link. Requires Chromium 114 or later.

Settings & Onboarding
On first install, Settings opens automatically with a short setup guide. Configure languages, default provider, fallback order, LLM prompt templates (base and additional), and per-provider options such as disabling "thinking" output on supported models for faster, cleaner translations.

Performance
Built-in translation cache reduces repeat API calls for identical text during browsing.

KEYBOARD SHORTCUTS

Alt+T — Translate selection
Alt+Shift+T — Translate entire page
Alt+M — Cycle selection trigger mode (icon → instant → modifier → off)

If shortcuts conflict with other extensions, reassign them in your browser's extension shortcut settings.

GETTING STARTED

1. Install LinguaLens. Settings opens on first run.
2. Scroll to Translation Providers. Enable at least one backend.
3. Set base URL, model, and API key if needed. Click Verify, then Save Settings.
4. Open any normal https page and try selection or full-page translation.

Ollama tip: run `ollama pull llama3` and start Ollama with `OLLAMA_ORIGINS` set to your extension origin if the browser cannot connect locally.

PRIVACY

LinguaLens does not operate its own translation servers. Text you translate is sent only to providers you enable. Settings and API keys remain on your device. See the privacy policy URL on this listing. Review third-party policies for any cloud API you use.

LIMITATIONS

• Full-page translation does not run on restricted pages (browser internal pages, add-ons store, etc.); selection translation there is routed to the side panel (Chromium 114+)
• Requires at least one configured, working provider to translate
• Side panel requires Chromium 114+
• Very large pages may take time and multiple API calls

SUPPORT

Issues & feedback: https://github.com/q-jade/lingualens/issues
Project home: https://github.com/q-jade/lingualens

Read foreign news, technical documentation, research, and forums with the translation workflow you control.
