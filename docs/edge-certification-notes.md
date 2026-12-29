This extension does not operate its own translation servers and therefore cannot provide a shared test account or API key. All translation requests go directly from the user's browser to the translation provider they configure.

Recommended testing method (no API key required, works entirely offline):

1. Install Ollama from https://ollama.com
2. Run `ollama pull gemma3:4b` (small multimodal model, ~3 GB — supports text and image input)
3. Start Ollama with: `OLLAMA_ORIGINS="chrome-extension://*" ollama serve`
4. Install LinguaLens — Settings opens automatically; enable the Ollama provider, set its model to `gemma3:4b`, click "Verify", then "Save Settings"
5. Open any https:// webpage and select text — click the floating LinguaLens icon to translate
6. Image translation: select an image (or right-click it) and click the trigger / "Translate Image" menu item — the panel shows the image with the text inside it translated
7. Side panel image: open the side panel, switch to Image, and paste, drop, or open a local image — the translated text appears and streams in
8. Audio translation: add an STT provider in Settings (local speaches at http://localhost:8000/v1 needs no API key), switch the side panel to Audio, and open, drop, or load an audio file or link — the transcript appears, then its translation. Or right-click an audio element and choose "Translate Audio".
9. Right-click the page and choose "Translate This Page" for full-page bilingual translation

If Ollama is unavailable, the extension also supports any cloud preset — OpenAI-compatible LLM endpoints, speech-to-text endpoints, DeepL, or Google Cloud Translation — using API keys provided by the tester. Each provider has a "Verify" button in Settings. Without a verified provider, translation shows "No active provider".

The extension cannot function without a user-configured translation backend because it is a client-side routing tool, not a translation service itself.
