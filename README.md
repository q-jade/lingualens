# LinguaLens

[![GitHub](https://img.shields.io/github/license/q-jade/lingualens)](LICENSE)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/jpmdhkgjoppnfnnebhmjjnbhpmcploec?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/lingualens/jpmdhkgjoppnfnnebhmjjnbhpmcploec)
[![Edge Add-ons](https://img.shields.io/badge/dynamic/json?label=Edge%20Add-ons&prefix=v&query=%24.version&url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fbdpgakpajghfgehcdhknlcacelkgeleo)](https://microsoftedge.microsoft.com/addons/detail/bdpgakpajghfgehcdhknlcacelkgeleo)

**Translate anything on the web** — with local LLMs (Ollama, LM Studio), cloud APIs (OpenAI, DeepSeek, DeepL, Google Translate, BigModel/Z.ai, OpenRouter, Google Gemini, Alibaba Cloud Bailian, Qwen AI, MiniMax, NVIDIA), or your own HTTP endpoint.

LinguaLens is a browser extension built with [WXT](https://wxt.dev/) and React. It adds selection translation, full-page bilingual translation, a popup translator, and a Chrome side panel with history — all routed through a configurable provider chain with caching and automatic fallback.

## Features

- **Selection translation** — Select text on any page; a floating trigger appears. Choose from four trigger modes: icon, instant, modifier key, or off. Right-click **Translate** or use the keyboard shortcut for one-step translation. Pin the panel to translate multiple selections without reopening. Switch providers or the target language — with instant re-translation — directly from the panel.
- **Image translation** — Select an image or right-click it to translate its text with a vision-capable LLM. The side panel also takes a pasted, dragged, or opened image. See [Image translation](#image-translation) for setup and usage.
- **Audio translation** — Open, paste, or drop an audio file or link in the side panel, or right-click an audio element on a page and choose **Translate Audio**: a speech-to-text provider transcribes it, then your regular translation providers translate the transcript. See [Audio translation](#audio-translation) for setup.
- **Full-page translation** — Inject bilingual translations inline while preserving layout. Choose **Quality** (larger chunks, better context) or **Speed** (smaller chunks, faster updates) in settings.
- **Multiple providers** — Ollama, LM Studio, OpenAI-compatible APIs, OpenAI, DeepSeek, DeepL, Google Cloud Translation, BigModel/Z.ai, OpenRouter, Google Gemini, Alibaba Cloud Bailian, Qwen AI, MiniMax, NVIDIA. Switch provider from any UI surface — popup, side panel, or the translation panel itself.
- **Provider fallback** — If the default provider fails, try the next configured provider in order.
- **Translation cache** — Repeated text is served from an in-memory cache with debounced persistence. Settings shows the current cache size and storage usage, with a button to clear it.
- **Popup & side panel** — Quick translate from the toolbar popup; open the side panel (Chrome 114+) for a larger UI with text, image, or audio input, session history, back navigation, and draggable layout.
- **LLM tuning** — Custom system prompt template (with built-in starter templates) plus an additional prompt for selection, popup, and side-panel translations (e.g. a dictionary-style template for single words), both overridable per provider; optional **disable thinking** for models that emit chain-of-thought (faster, cleaner output).

## Browser support

| Browser | Status |
|---------|--------|
| **Chrome / Edge** (Chromium 114+) | Primary target. Side panel requires Chromium 114+. |
| **Firefox** | `npm run build:firefox` produces an MV2 build. Side panel is not available; other features should be tested separately. |

Content scripts do **not** run on restricted pages (for example `chrome://`, `edge://`, or the browser extension gallery). On such pages, where the context menu appears, selection translation still works via the side panel (Chrome/Edge). See [Known limitations](#known-limitations) for PDF notes.

## Install

| Browser | Link |
|---------|------|
| Chrome / Chromium | [Chrome Web Store](https://chromewebstore.google.com/detail/lingualens/jpmdhkgjoppnfnnebhmjjnbhpmcploec) |
| Edge | [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/bdpgakpajghfgehcdhknlcacelkgeleo) |

After installing, click the LinguaLens toolbar icon to open the popup, then go to **Settings** to configure at least one translation provider.

## Quick start (from source)

### Prerequisites

- [Node.js](https://nodejs.org/) 18+ and npm
- For the default setup: [Ollama](https://ollama.com/) running locally with a model pulled (e.g. `ollama pull gemma3:4b` — multimodal, also covers image translation)

### Clone and run

```bash
git clone https://github.com/q-jade/lingualens.git
cd lingualens
npm install
npm run dev
```

Load the unpacked extension:

1. Open `chrome://extensions` (or your browser’s equivalent).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `.output/chrome-mv3-dev` folder (created by `npm run dev`).

For a production build:

```bash
npm run build          # Chrome MV3 → .output/chrome-mv3
npm run zip            # Creates .output/lingualens-<version>-chrome.zip
npm run build:firefox  # Firefox MV2 → .output/firefox-mv2
```

### First-time configuration

On first install, LinguaLens opens **Settings** automatically. You can also open it anytime via the popup or by right-clicking the toolbar icon → **Options**.

1. In **Settings**, scroll to **Translation Providers** (or use the welcome steps shown on first run).
2. Under **Providers**, ensure at least one provider is **enabled** (Ollama and LM Studio are added by default).
3. Set **Base URL** and **Model** if needed, then click **Verify** on that provider.
4. Choose a **Default provider** and optional **Fallback** order if you use multiple backends.
5. Click **Save Settings**.

If translation fails with *“No active provider configured”*, enable a provider and save again.

## Usage

### Selection translation

1. Select text on any page — including PDF documents open in the browser.
2. Click the floating LinguaLens trigger, or right-click → **Translate "…"**.
3. **Shortcut (default):** `Alt+T` — translates the selection directly in the panel.

On pages where content scripts cannot run (`chrome://`, `edge://`, etc.), right-click → **Translate "…"** opens the side panel and translates the selection there instead.

### Image translation

1. Select an image on the page (drag over it), or right-click the image directly.
2. Click the floating trigger, or use the **Translate Image** context menu.
3. The panel shows the image with the text inside it translated.

Mixed selections (text + image) prefer the image. Image translation follows the selection trigger modes like text; it requires an LLM provider with a vision-capable model (toggle **Image support** per provider in Settings, on by default). The image prompt is built-in and not user-editable.

The side panel accepts images directly too: paste or drag in an image or image link, open a local file, or paste a link into the text box and click **Load link**. Text works the same way — paste or drag it into the text box, or open a text file from disk. See [Popup & side panel](#popup--side-panel).

### Audio translation

1. Add a speech-to-text provider in Settings → **Speech-to-Text Providers** (OpenAI's `whisper-1`, BigModel/Z.ai's `glm-asr-2512`, MiniMax's `asr-1.0`, a local [speaches](https://github.com/speaches-ai/speaches) server, or any endpoint serving OpenAI's `/audio/transcriptions` API).
2. In the side panel, switch to **Audio** and open or paste an audio file, drop in a file or link, or paste a link into the text box and click **Load link** (MP3, WAV, M4A, OGG, FLAC; up to 25 MB).
3. Click **Translate**: the file is transcribed first, then the transcript is translated like any other text — both are shown, with timestamps when the transcription service provides them.

Transcription and translation are independent: any speech-to-text endpoint can be combined with any translation provider. Transcripts are cached like translations, keyed by the file content.

You can also right-click an `<audio>` element on a web page and choose **Translate Audio**: the side panel opens in audio mode with the page-translation language pair and starts transcribing and translating automatically.

### Full-page translation

- **Popup:** **Translate This Page**
- **Shortcut (default):** `Alt+Shift+T`
- **Context menu:** **Translate This Page** on the page; switches to **Stop Page Translation** while translating and **Restore Original Page** when finished

Use the on-page status bar to stop or restore the original text. Stopping, restoring, or navigating away aborts in-flight translation requests; a provider that stalls is timed out and skipped so fallback providers can take over.

### Popup & side panel

- **Popup** — Enter text, pick target language, translate. Link to **Settings** and **Translate This Page**. Text only; image and audio translation live in the side panel.
- **Side panel** — Click **Side panel** in the popup (Chrome 114+). Switch the source between **Text**, **Image**, and **Audio**; each mode keeps its own input. All accept a paste, a drag, a file, or a link: images and audio load in their own modes, text and text files fill the text box. Recent text translations are stored locally as history; images and audio are not.

### Selection trigger modes

Control how text selection triggers translation. Change the mode from the popup or cycle with `Alt+M`:

| Mode | Behaviour |
|------|-----------|
| **Trigger icon** (default) | A floating icon appears near the selection -- click to translate. |
| **Instant** | Translation starts immediately when text is selected. |
| **Modifier key** | Select text, then press the configured key (Ctrl / Alt / Shift) alone to translate. |
| **Off** | No reaction on selection (use `Alt+T` or the context menu). |

### Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `Alt+T` | Translate selection |
| `Alt+Shift+T` | Translate entire page |
| `Alt+M` | Cycle selection trigger mode |

If shortcuts do nothing, open your browser’s extension shortcut settings and assign LinguaLens to a free combination. Reload the tab after installing or updating the extension.

## Supported providers

| Provider | Type | API key | Notes |
|----------|------|---------|--------|
| Ollama | Local | No | Default. `http://localhost:11434` |
| LM Studio | Local | Optional | Native chat API; thinking disabled by default |
| OpenAI Compatible | Cloud / local | Usually | Any OpenAI-style `/v1/chat/completions` endpoint |
| OpenAI | Cloud | Yes | `https://api.openai.com/v1` |
| DeepSeek | Cloud | Yes | Preset uses `https://api.deepseek.com` |
| BigModel (Zhipu) | Cloud | Yes | Preset uses `https://open.bigmodel.cn/api/paas/v4` |
| Z.ai (Zhipu) | Cloud | Yes | International endpoint `https://api.z.ai/api/paas/v4` |
| OpenRouter | Cloud | Yes | Aggregator (`https://openrouter.ai/api/v1`); pick any `vendor/model` |
| Google Gemini | Cloud | Yes | OpenAI-compatibility layer (`generativelanguage.googleapis.com/v1beta/openai`) |
| Alibaba Cloud Bailian | Cloud | Yes | Qwen models via `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| Qwen AI | Cloud | Yes | Qwen AI platform (`https://maas.qianwenaiapi.com/compatible-mode/v1`) |
| MiniMax | Cloud | Yes | China platform `https://api.minimax.cn/v1` |
| MiniMax Global | Cloud | Yes | International platform `https://api.minimax.io/v1` |
| NVIDIA | Cloud | Yes | NIM endpoint `https://integrate.api.nvidia.com/v1`; default model is text-only |
| DeepL | Cloud | Yes | Free or Pro API base URL |
| Google Translate | Cloud | Yes | Google Cloud Translation API |

**Host permissions:** The extension manifest allows requests only to declared hosts (localhost, OpenAI, DeepSeek, BigModel/Z.ai, OpenRouter, Google Gemini, Alibaba Cloud Bailian, Qwen AI, MiniMax, NVIDIA, DeepL, Google, etc.). Custom or self-hosted API URLs outside that list may be blocked by the browser until additional permissions are granted — plan endpoints accordingly.

## Settings reference

- **Language** — Default source (including auto-detect) and target language.
- **Default provider / Fallback providers** — Primary backend and ordered backups on failure.
- **Translation prompt template** — System prompt for LLM providers; placeholders `{sourceLang}`, `{targetLang}`. Built-in templates (general, compact, translation-model) can be inserted as a starting point. Each provider can also override the base and additional prompts individually.
- **Additional prompt** — Extra instructions appended to the system prompt for selection, popup, and side-panel translations only (never page translation). Supports the same placeholders; clear the field to disable.
- **Page translation** — **Quality** vs **Speed** chunking strategy.
- **Disable thinking** (LLM providers) — Reduces reasoning output for faster translation (on by default for Ollama/LM Studio).
- **Image support** (LLM providers) — The provider accepts images for image translation (on by default; turn off for text-only models). Requires a vision-capable model.
- **Convert image formats** (LLM providers with image support) — Sends images as PNG or JPEG instead of their original format. Turn it on when the backend cannot decode formats such as WebP; lossless or transparent images become PNG, the rest JPEG. Off by default.
- **Speech-to-Text Providers** — Providers for the side panel's audio mode, separate from the translation providers. Two protocols: OpenAI-compatible `/audio/transcriptions` (OpenAI, Zhipu, self-hosted servers) and MiniMax's `/speech_to_text`. One provider is used at a time (**Set as default**).
- **Translation cache** — Shows the cached entry count and storage used. **Clear Cache** (confirmed) removes every entry so the same text can be requested from the provider again.

API keys and settings are stored in **`browser.storage.local`** on your device only; they are not sent to LinguaLens servers (there are none).

## Development

```bash
npm run dev           # Chrome, watch mode
npm run dev:firefox   # Firefox, watch mode
npm run build         # Production Chrome build
npx tsc --noEmit      # Typecheck
```

Project layout:

```
src/
  entrypoints/     # background, content, popup, sidepanel, options
  providers/       # translation backends
  content/         # page translation engine
  background/      # messaging, cache
  shared/          # types, constants
```

Stack: WXT, React 19, TypeScript, Tailwind CSS.

## Privacy

See [docs/privacy.md](docs/privacy.md) for the full privacy policy.

For Chrome Web Store and Edge Add-ons, use this public URL after enabling [GitHub Pages](https://docs.github.com/en/pages) for this repository (source: `main`, folder `/docs`):

`https://q-jade.github.io/lingualens/privacy`

LinguaLens does not run its own translation servers; text is sent only to providers you configure. API keys and settings stay in local browser storage.

## Known limitations

- Content scripts cannot run on browser internal pages or the extension store. On such pages the right-click menu routes the selection to the side panel; the `Alt+T` shortcut is not available there.
- PDF viewer support depends on the browser: Chrome 141+ translates selections in-page via the floating panel; Edge's built-in PDF viewer routes them to the side panel. Firefox's PDF viewer does not expose selections to extensions.
- Very large pages may take time and many API calls when using full-page translation.
- Image translation needs a vision-capable model; text-only models return an error. Images over 20 MB are rejected; other images may be downscaled to a 1568 px long edge before being sent to the provider as base64. Page-scoped `blob:` URLs and images behind hotlink protection may fail to load.
- Some backends cannot decode WebP. LM Studio needs `ffmpeg` and `ffprobe` on its `PATH` for that; alternatively turn on **Convert image formats** for the provider.
- Audio translation accepts files up to 25 MB (roughly 25 minutes of speech); longer recordings need client-side segmentation, which is not implemented yet. Individual services may impose tighter limits — BigModel/Z.ai's GLM-ASR accepts at most 30 seconds per file, MiniMax's ASR at most 500 seconds and 50 MB. Timestamped transcripts require a transcription service that supports OpenAI's `verbose_json` response format.
- Small translation-only models may occasionally translate parts of a long system prompt instead of your text. Use the **Compact (small models)** or **Dedicated (translation models)** prompt template for such providers.
- Firefox build uses Manifest V2; feature parity with Chrome is not guaranteed (no side panel).
- Side panel requires Chromium 114+.

## License

[MIT](LICENSE) — Copyright (c) 2026 Qi Wang
