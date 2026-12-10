import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react', '@wxt-dev/auto-icons'],
  manifest: {
    name: '__MSG_extName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    permissions: ['storage', 'activeTab', 'sidePanel', 'contextMenus', 'scripting', 'tabs'],
    host_permissions: [
      // Chrome Web Store rejects `http://localhost:*/*`; omit port to match all local ports.
      'http://localhost/*',
      'http://127.0.0.1/*',
      'https://api.deepseek.com/*',
      'https://open.bigmodel.cn/*',
      'https://api.z.ai/*',
      'https://openrouter.ai/*',
      'https://generativelanguage.googleapis.com/*',
      'https://api.minimax.cn/*',
      'https://api.minimax.io/*',
      'https://integrate.api.nvidia.com/*',
      // Bailian (Qwen): the classic host plus any subdomain, so the
      // workspace-scoped `{WorkspaceId}.{region}.maas.aliyuncs.com` URLs the
      // platform is migrating to also work without a manifest change.
      'https://dashscope.aliyuncs.com/*',
      'https://*.aliyuncs.com/*',
      // Qwen AI platform: its own API host, separate from the Bailian hosts.
      'https://maas.qianwenaiapi.com/*',
      'https://api.openai.com/*',
      'https://api-free.deepl.com/*',
      'https://api.deepl.com/*',
      'https://translation.googleapis.com/*',
    ],
    commands: {
      'translate-selection': {
        suggested_key: { default: 'Alt+T' },
        description: '__MSG_commandTranslateSelection__',
      },
      'translate-page': {
        suggested_key: { default: 'Alt+Shift+T' },
        description: '__MSG_commandTranslatePage__',
      },
      'cycle-selection-mode': {
        suggested_key: { default: 'Alt+M' },
        description: '__MSG_commandCycleSelectionMode__',
      },
    },
  },
});
