// InstaReply AI - Background Service Worker (Manifest V3)

const DEFAULT_CONFIG = {
  provider: 'edge_ai', // 'edge_ai' | 'gemini' | 'groq' | 'openrouter' | 'custom_openai' | 'local_llm'
  geminiApiKey: '',
  geminiModel: 'gemini-1.5-flash',
  groqApiKey: '',
  groqModel: 'llama-3.3-70b-versatile',
  openrouterApiKey: '',
  openrouterModel: 'meta-llama/llama-3.3-70b-instruct:free',
  customOpenAiUrl: '',
  customOpenAiKey: '',
  customOpenAiModel: 'gpt-4o-mini',
  localLlmUrl: 'http://localhost:11434/v1',
  localLlmModel: 'llama3.2',
  defaultTone: 'friendly',
  defaultStance: 'positive', // 'positive' | 'neutral' | 'negative'
  enableAnalysis: true,
  includeEmojis: true,
  includePostCaption: true,
  enableMultimodalVision: true,
  enableSpamFilter: true,
  enableQuickReply: true,
  shortcutClickAction: 'quick',
  quickReplyTone: 'friendly',
  composerButtonMode: 'smart',
  commentButtonMode: 'auto',
  myVoiceSamples: '',
  knowledgeBase: '',
  activePersona: 'auto', // 'auto' | 'creator' | 'founder' | 'maintainer' | 'support'
  replyLanguage: 'auto',
  launchMode: 'popup', // 'popup' | 'sidepanel'
  customInstructions: ''
};

const SENSITIVE_CONFIG_KEYS = ['geminiApiKey', 'groqApiKey', 'openrouterApiKey', 'customOpenAiKey'];

// Only this extension's own local inference traffic may use the Origin workaround.
// Session rules allow the browser-assigned extension ID to vary across unpacked installs.
if (typeof chrome !== 'undefined') {
  chrome.storage?.local?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(() => console.warn('[InstaReply AI] Could not restrict local storage'));
  chrome.declarativeNetRequest?.updateSessionRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
      condition: {
        initiatorDomains: [chrome.runtime.id],
        regexFilter: '^http://(localhost|127[.]0[.]0[.]1):[0-9]+/(v1/(models|chat/completions)|api/(tags|show|chat))$',
        resourceTypes: ['xmlhttprequest']
      }
    }]
  }).catch(() => console.warn('[InstaReply AI] Local inference compatibility rule unavailable'));
}

function excludedPage(url) {
  try {
    const { hostname, port } = new URL(url);
    return hostname === 'news.ycombinator.com' ||
      (port === '8765' && ['localhost', '127.0.0.1'].includes(hostname));
  } catch {
    return true;
  }
}

async function getEffectiveConfig() {
  if (typeof chrome === 'undefined' || !chrome.storage) {
    return { ...DEFAULT_CONFIG };
  }
  const syncData = await chrome.storage.sync.get(DEFAULT_CONFIG).catch(() => ({ ...DEFAULT_CONFIG }));
  const localData = chrome.storage.local ? await chrome.storage.local.get(SENSITIVE_CONFIG_KEYS).catch(() => ({})) : {};
  const localFallback = chrome.storage.local ? await chrome.storage.local.get(Object.keys(DEFAULT_CONFIG)).catch(() => ({})) : {};
  return { ...DEFAULT_CONFIG, ...localFallback, ...syncData, ...localData };
}

async function saveEffectiveConfig(newConfig) {
  if (typeof chrome === 'undefined' || !chrome.storage) return;

  const syncObj = {};
  const localObj = {};
  const VALID_CONFIG_KEYS = Object.keys(DEFAULT_CONFIG);

  // Strictly filter keys to prevent non-config data (e.g. history, large blobs) from entering sync storage
  for (const k of VALID_CONFIG_KEYS) {
    if (k in newConfig) {
      if (SENSITIVE_CONFIG_KEYS.includes(k)) {
        localObj[k] = newConfig[k];
      } else {
        syncObj[k] = newConfig[k];
      }
    }
  }

  if (chrome.storage.local && Object.keys(localObj).length > 0) {
    await chrome.storage.local.set(localObj).catch(err => {
      console.warn('[InstaReply AI] Failed to save credentials to local storage:', err);
    });
  }

  if (chrome.storage.sync && Object.keys(syncObj).length > 0) {
    try {
      await chrome.storage.sync.set(syncObj);
      await chrome.storage.sync.remove(SENSITIVE_CONFIG_KEYS).catch(() => { });
    } catch (syncErr) {
      console.warn('[InstaReply AI] chrome.storage.sync quota exceeded, falling back to local storage:', syncErr);
      if (chrome.storage.local) {
        await chrome.storage.local.set(syncObj).catch(() => { });
      }
    }
  }
}

// Helper to apply user-selected launch mode (Popup vs Side Panel)
async function applyLaunchMode(mode) {
  if (typeof chrome === 'undefined') return;
  try {
    if (mode === 'sidepanel') {
      if (chrome.sidePanel?.setPanelBehavior) {
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      }
      if (chrome.action?.setPopup) {
        await chrome.action.setPopup({ popup: '' });
      }
    } else {
      if (chrome.sidePanel?.setPanelBehavior) {
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
      }
      if (chrome.action?.setPopup) {
        await chrome.action.setPopup({ popup: 'popup/popup.html' });
      }
    }
  } catch (err) {
    console.warn('[InstaReply AI] Could not apply launchMode:', err);
  }
}

// Action click fallback when popup is empty
if (typeof chrome !== 'undefined' && chrome.action?.onClicked) {
  chrome.action.onClicked.addListener(async (tab) => {
    const cfg = await getEffectiveConfig();
    if (cfg.launchMode === 'sidepanel' && chrome.sidePanel?.open && tab?.windowId) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  });
}

// Initialize configuration on install, migrate credentials to chrome.storage.local
if (typeof chrome !== 'undefined' && chrome.runtime?.onInstalled) {
  chrome.runtime.onInstalled.addListener(async () => {
    try {
      const syncExisting = await chrome.storage.sync?.get(null).catch(() => ({})) || {};
      const localExisting = await chrome.storage.local?.get(SENSITIVE_CONFIG_KEYS).catch(() => ({})) || {};

      // Migrate sensitive API keys from sync to local
      const keysToMigrate = {};
      const keysToRemove = [];
      for (const k of SENSITIVE_CONFIG_KEYS) {
        if (syncExisting[k] && !localExisting[k]) {
          keysToMigrate[k] = syncExisting[k];
          keysToRemove.push(k);
        } else if (syncExisting[k]) {
          keysToRemove.push(k);
        }
      }
      if (Object.keys(keysToMigrate).length > 0 && chrome.storage.local) {
        await chrome.storage.local.set(keysToMigrate).catch(() => { });
      }
      if (keysToRemove.length > 0 && chrome.storage.sync) {
        await chrome.storage.sync.remove(keysToRemove).catch(() => { });
      }

      // Purge any bloated non-config keys (e.g. history) that may have leaked into sync storage
      if (chrome.storage.sync) {
        const syncKeys = Object.keys(syncExisting);
        const validConfigKeySet = new Set(Object.keys(DEFAULT_CONFIG));
        const bloatedSyncKeys = syncKeys.filter(k => !validConfigKeySet.has(k) || SENSITIVE_CONFIG_KEYS.includes(k));
        if (bloatedSyncKeys.length > 0) {
          await chrome.storage.sync.remove(bloatedSyncKeys).catch(() => { });
        }
      }

      const updated = { ...DEFAULT_CONFIG, ...syncExisting, ...localExisting, ...keysToMigrate };
      await saveEffectiveConfig(updated);
      if (updated.launchMode) {
        await applyLaunchMode(updated.launchMode);
      }
      registerContextMenus();
      console.log('[InstaReply AI] Service worker initialized with secure local credential storage.');
    } catch (initErr) {
      console.warn('[InstaReply AI] Service worker initialization error:', initErr);
    }
  });
}

// Register Right-Click Context Menu for Universal Editable Fields & Selected Text
function registerContextMenus() {
  if (typeof chrome === 'undefined' || !chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'instareply-root',
        title: '✨ InstaReply AI',
        contexts: ['editable', 'selection']
      });
      chrome.contextMenus.create({
        id: 'replydesk-capture',
        parentId: 'instareply-root',
        title: 'Review selection in ReplyDesk',
        contexts: ['selection'],
        documentUrlPatterns: ['https://*.x.com/*', 'https://*.twitter.com/*', 'https://*.reddit.com/*',
          'https://*.linkedin.com/*','https://*.youtube.com/*','https://*.facebook.com/*',
          'https://*.instagram.com/*','https://*.threads.com/*','https://*.threads.net/*',
          'https://*.bsky.app/*','https://*.substack.com/*','https://*.pinterest.com/*',
          'https://*.producthunt.com/*','https://*.tiktok.com/*']
      });
      chrome.contextMenus.create({
        id: 'instareply-open-dialog',
        parentId: 'instareply-root',
        title: '✨ Refine / Reply with Page Context (Open Assistant)',
        contexts: ['editable', 'selection']
      });
      chrome.contextMenus.create({
        id: 'instareply-quick-refine',
        parentId: 'instareply-root',
        title: '⚡ 1-Click Quick Refine & Insert',
        contexts: ['editable', 'selection']
      });
      chrome.contextMenus.create({
        id: 'instareply-sep-tones',
        parentId: 'instareply-root',
        type: 'separator',
        contexts: ['editable', 'selection']
      });
      const quickTones = [
        { id: 'friendly', label: '😊 Refine: Friendly & Casual' },
        { id: 'professional', label: '💼 Refine: Professional & Polished' },
        { id: 'humorous', label: '😄 Refine: Funny & Witty' },
        { id: 'concise', label: '⚡ Refine: Short & Concise' },
        { id: 'playful', label: '😈 Refine: Playful & Cheeky' },
        { id: 'savage', label: '😏 Refine: Savage & Roast' }
      ];
      for (const t of quickTones) {
        chrome.contextMenus.create({
          id: `instareply-tone-${t.id}`,
          parentId: 'instareply-root',
          title: t.label,
          contexts: ['editable', 'selection']
        });
      }
    });
  } catch (err) {
    console.warn('[InstaReply AI] Could not register context menus:', err);
  }
}

// Ensure context menus are registered when service worker wakes up
registerContextMenus();

if (typeof chrome !== 'undefined' && chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!tab?.id || excludedPage(info.pageUrl || tab.url) ||
        (info.frameUrl && excludedPage(info.frameUrl))) return;
    const menuId = String(info.menuItemId || '');
    if (menuId === 'replydesk-capture') {
      // Only a browser gesture can send a selection to this isolated review window.
      if (info.frameId || !info.selectionText || !info.pageUrl) return;
      const key = 'deskSelection-' + crypto.randomUUID();
      const page = new URL(info.pageUrl);
      const safe = new URL(page.origin + page.pathname);
      if (page.hostname.endsWith('youtube.com')) {
        for (const field of ['v', 'lc']) {
          if (page.searchParams.has(field)) safe.searchParams.set(field, page.searchParams.get(field));
        }
      }
      await chrome.storage.session.set({ [key]: {
        text: info.selectionText.slice(0, 16000), url: safe.href, at: Date.now()
      } });
      try {
        await chrome.windows.create({ type: 'popup', width: 510, height: 760,
          url: chrome.runtime.getURL('popup/desk.html#' + key) });
      } catch {
        await chrome.storage.session.remove(key);
      }
      return;
    }
    const isTonePick = menuId.startsWith('instareply-tone-');
    const selectedTone = isTonePick ? menuId.replace('instareply-tone-', '') : null;
    const isQuick = menuId === 'instareply-quick-refine' || isTonePick;
    const mode = isQuick ? 'quick' : 'dialog';
    const payload = {
      action: 'CONTEXT_MENU_TRIGGER',
      mode,
      tone: selectedTone,
      selectionText: info.selectionText || ''
    };

    const sendTrigger = () => new Promise((resolve) => {
      chrome.tabs.sendMessage(tab.id, payload, (res) => {
        if (chrome.runtime.lastError || !res) {
          resolve(false);
        } else {
          resolve(true);
        }
      });
    });

    const delivered = await sendTrigger();
    if (!delivered) {
      // Fallback for arbitrary websites without content script active:
      // Prefer info.pageUrl from contextMenus click payload since tab.url requires "tabs" permission
      const pageUrl = info.pageUrl || tab.url || '';
      const pageTitle = tab.title || pageUrl || 'Web Page';
      const fallbackContext = {
        platform: 'generic',
        contextType: 'comment',
        postId: `generic_${Date.now()}`,
        author: pageTitle,
        postAuthor: pageTitle,
        postCaption: pageUrl ? `Page: ${pageTitle}\nURL: ${pageUrl}` : `Page: ${pageTitle}`,
        incomingText: info.selectionText || pageTitle,
        userDraftHint: info.selectionText || ''
      };
      activeReplyContext = fallbackContext;
      if (typeof chrome !== 'undefined' && chrome.storage?.session) {
        await chrome.storage.session.set({ activeReplyContext: fallbackContext }).catch(() => { });
      }
      let panelOpened = false;
      if (typeof chrome !== 'undefined' && chrome.sidePanel?.open && (tab.id || tab.windowId)) {
        try {
          await chrome.sidePanel.open({ tabId: tab.id || undefined, windowId: !tab.id ? tab.windowId : undefined });
          panelOpened = true;
        } catch (panelErr) {
          console.warn('[InstaReply AI] Side panel fallback could not open after async check:', panelErr);
        }
      }
      // Show clear action badge cue if content script wasn't active and side panel didn't open
      if (!panelOpened && typeof chrome !== 'undefined' && chrome.action?.setBadgeText) {
        await chrome.action.setBadgeText({ text: '1', tabId: tab.id }).catch(() => { });
        await chrome.action.setBadgeBackgroundColor({ color: '#7c3aed', tabId: tab.id }).catch(() => { });
      }
    }
  });
}

// Restore launch mode on browser startup
if (typeof chrome !== 'undefined' && chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(async () => {
    const cfg = await getEffectiveConfig();
    if (cfg.launchMode) {
      await applyLaunchMode(cfg.launchMode);
    }
  });
}

// Helper to resolve and normalize Gemini model names
function resolveGeminiModel(rawModel) {
  if (!rawModel) {
    return 'gemini-1.5-flash';
  }
  return rawModel.replace(/^models\//, '').trim();
}

/**
 * Normalizes raw or model-generated tone strings into standard canonical tone names
 */
function normalizeToneName(tone) {
  if (!tone) return 'friendly';
  const clean = tone.toLowerCase().trim();
  if (clean === 'flirty' || clean.includes('flirt')) return 'flirting';
  if (clean.includes('sexy') || clean.includes('sensual')) return 'sexy';
  if (clean.includes('seduct')) return 'seductive';
  if (clean.includes('allur')) return 'alluring';
  if (clean.includes('mean') || clean.includes('haughty')) return 'mean';
  if (clean.includes('evil') || clean.includes('villain')) return 'evil';
  if (clean.includes('funny') || clean.includes('humor') || clean.includes('wit')) return 'humorous';
  if (clean.includes('playful') || clean.includes('cheeky') || clean.includes('naughty')) return 'playful';
  if (clean.includes('savage') || clean.includes('roast') || clean.includes('burn')) return 'savage';
  if (clean.includes('geek') || clean.includes('tech') || clean.includes('nerd')) return 'geek';
  if (clean.includes('spicy') || clean.includes('bold')) return 'spicy';
  if (clean.includes('hype') || clean.includes('enthusiastic')) return 'enthusiastic';
  if (clean.includes('profession') || clean.includes('polish')) return 'professional';
  if (clean.includes('empath') || clean.includes('caring')) return 'empathetic';
  if (clean.includes('short') || clean.includes('concise') || clean.includes('sweet')) return 'concise';
  if (clean.includes('friend')) return 'friendly';
  return clean;
}

/**
 * Determines the cluster of alternative tones to bundle into the AI response for instant switching
 */
function getBundledTonesFor(tone) {
  const primary = normalizeToneName(tone);
  if (['sexy', 'seductive', 'flirting', 'alluring'].includes(primary)) {
    return ['flirting', 'sexy', 'seductive', 'alluring', 'playful', 'savage'].filter(t => t !== primary);
  }
  if (['mean', 'evil', 'savage'].includes(primary)) {
    return ['mean', 'evil', 'savage', 'playful', 'humorous'].filter(t => t !== primary);
  }
  return ['friendly', 'humorous', 'playful', 'savage', 'flirting', 'concise'].filter(t => t !== primary);
}

// In-memory cache for service worker reply generations (persists across content script reloads)
const serviceWorkerReplyCache = new Map();

function getSwReplyCacheKey(payload) {
  if (!payload) return '';
  const cleanPlatform = (payload.platform || 'instagram').toLowerCase().trim();
  const cleanPostId = (payload.postId || 'post').trim();
  const cleanPostAuthor = (payload.postAuthor || '').toLowerCase().trim();
  const cleanAuthor = (payload.author || '').toLowerCase().trim();
  const textSnippet = (payload.incomingText || '').trim().toLowerCase().slice(0, 80);
  const cleanStance = (payload.stance || 'positive').toLowerCase().trim();
  const cleanTone = normalizeToneName(payload.tone);
  const cleanLang = (payload.replyLanguage || 'auto').toLowerCase().trim();
  const cleanPersona = (payload.activePersona || 'auto').toLowerCase().trim();
  return `${cleanPlatform}|${cleanPostId}|${cleanPostAuthor}|${cleanAuthor}|${textSnippet}|${cleanStance}|${cleanTone}|${cleanLang}|${cleanPersona}`;
}

async function clearSwReplyCache() {
  const cachedKeys = Array.from(serviceWorkerReplyCache.keys());
  serviceWorkerReplyCache.clear();
  if (cachedKeys.length > 0 && typeof chrome !== 'undefined' && chrome.storage?.session) {
    await chrome.storage.session.remove(cachedKeys).catch(() => { });
  }
}

function setSwReplyCacheEntry(key, value) {
  if (!key) return;
  if (serviceWorkerReplyCache.size >= 300) {
    const oldestKey = serviceWorkerReplyCache.keys().next().value;
    if (oldestKey) serviceWorkerReplyCache.delete(oldestKey);
  }
  serviceWorkerReplyCache.set(key, value);
  if (typeof chrome !== 'undefined' && chrome.storage?.session) {
    chrome.storage.session.set({ [key]: value }).catch(() => { });
  }
}

// Active target reply context for Side Panel Live Mode
let activeReplyContext = null;

// Listener for messages from content scripts and popup
if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (!request || !request.action) {
      return false;
    }

    (async () => {
      try {
        const isPopup = sender.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('popup/popup.html');
        if (!isPopup && (excludedPage(sender.url) || ![
          'GET_CONFIG', 'OPEN_SIDE_PANEL_FOR_REPLY', 'UPDATE_ACTIVE_REPLY_CONTEXT', 'GENERATE_REPLY'
        ].includes(request.action))) {
          sendResponse({ success: false, error: 'Unavailable in content scripts.' });
          return;
        }
        if (request.action === 'GET_CONFIG') {
          const config = await getEffectiveConfig();
          if (!isPopup) {
            for (const key of SENSITIVE_CONFIG_KEYS) delete config[key];
          }
          sendResponse(config);
          return;
        }

        if (request.action === 'SAVE_CONFIG') {
          await saveEffectiveConfig(request.config);
          await clearSwReplyCache();
          if (request.config?.launchMode) {
            await applyLaunchMode(request.config.launchMode);
          }
          sendResponse({ success: true });
          return;
        }

        if (request.action === 'SET_LAUNCH_MODE') {
          const mode = request.mode === 'sidepanel' ? 'sidepanel' : 'popup';
          await applyLaunchMode(mode);
          await saveEffectiveConfig({ launchMode: mode });
          sendResponse({ success: true, mode });
          return;
        }

        if (request.action === 'OPEN_SIDE_PANEL_FOR_REPLY') {
          const tabId = sender.tab?.id;
          const windowId = sender.tab?.windowId;
          if (typeof chrome !== 'undefined' && chrome.sidePanel?.open && (tabId || windowId)) {
            chrome.sidePanel.open({ tabId: tabId || undefined, windowId: !tabId ? windowId : undefined }).catch(err => {
              console.warn('[InstaReply AI] Could not open side panel:', err);
            });
          }
          activeReplyContext = request.context || null;
          if (typeof chrome !== 'undefined' && chrome.storage?.session) {
            await chrome.storage.session.set({ activeReplyContext: request.context || null }).catch(() => { });
          }
          if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
            chrome.runtime.sendMessage({
              action: 'ACTIVE_REPLY_CONTEXT_UPDATED',
              context: request.context
            }).catch(() => { });
          }
          sendResponse({ success: true });
          return;
        }

        if (request.action === 'UPDATE_ACTIVE_REPLY_CONTEXT') {
          activeReplyContext = request.context || null;
          if (typeof chrome !== 'undefined' && chrome.storage?.session) {
            await chrome.storage.session.set({ activeReplyContext: request.context || null }).catch(() => { });
          }
          if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
            chrome.runtime.sendMessage({
              action: 'ACTIVE_REPLY_CONTEXT_UPDATED',
              context: request.context
            }).catch(() => { });
          }
          sendResponse({ success: true });
          return;
        }

        if (request.action === 'GET_ACTIVE_REPLY_CONTEXT') {
          if (typeof chrome !== 'undefined' && chrome.action?.setBadgeText) {
            chrome.action.setBadgeText({ text: '' }).catch(() => { });
          }
          if (activeReplyContext) {
            sendResponse({ success: true, context: activeReplyContext });
            return;
          }
          if (typeof chrome !== 'undefined' && chrome.storage?.session) {
            const data = await chrome.storage.session.get('activeReplyContext').catch(() => ({}));
            sendResponse({ success: true, context: data?.activeReplyContext || null });
            return;
          }
          sendResponse({ success: true, context: null });
          return;
        }

        if (request.action === 'GET_REPLY_HISTORY') {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            const data = await chrome.storage.local.get('instareply_history');
            sendResponse({ success: true, history: data?.instareply_history || [] });
          } else {
            sendResponse({ success: true, history: [] });
          }
          return;
        }

        if (request.action === 'CLEAR_REPLY_HISTORY') {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            await chrome.storage.local.set({ instareply_history: [] });
          }
          sendResponse({ success: true });
          return;
        }

        if (request.action === 'FETCH_GEMINI_MODELS') {
          sendResponse(await handleFetchGeminiModels(request.apiKey));
          return;
        }

        if (request.action === 'FETCH_GROQ_MODELS') {
          sendResponse(await handleFetchGroqModels(request.apiKey));
          return;
        }

        if (request.action === 'FETCH_OPENROUTER_MODELS') {
          sendResponse(await handleFetchOpenRouterModels(request.apiKey));
          return;
        }

        if (request.action === 'FETCH_LOCAL_MODELS') {
          sendResponse(await handleFetchLocalModels(request.url));
          return;
        }

        if (request.action === 'TEST_CONNECTION') {
          sendResponse(await handleTestConnection(request.config));
          return;
        }

        if (request.action === 'GENERATE_REPLY') {
          sendResponse(await handleGenerateReply(request.payload));
          return;
        }

        sendResponse({ success: false, error: `Unsupported action: ${request.action}` });
      } catch (err) {
        sendResponse({ success: false, error: err?.message || 'Unexpected service worker error.' });
      }
    })();

    return true;
  });
}

/**
 * Dynamically fetches the list of available models from Google Generative Language API
 */
async function handleFetchGeminiModels(apiKey) {
  try {
    if (!apiKey || apiKey.trim() === '') {
      return { success: false, error: 'API key is required to fetch available models.' };
    }
    const url = 'https://generativelanguage.googleapis.com/v1beta/models';
    const res = await fetch(url, {
      headers: { 'x-goog-api-key': apiKey.trim() }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: err.error?.message || `HTTP ${res.status}: Failed to fetch models.` };
    }
    const data = await res.json();
    const rawList = data.models || [];
    const models = rawList
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map(m => {
        const id = m.name.replace(/^models\//, '');
        return {
          id,
          displayName: m.displayName || id,
          description: m.description || ''
        };
      });

    return { success: true, models };
  } catch (err) {
    return { success: false, error: err.message || 'Error fetching models.' };
  }
}

/**
 * Dynamically fetches the list of available models from Groq Cloud API
 */
async function handleFetchGroqModels(apiKey) {
  try {
    if (!apiKey || apiKey.trim() === '') {
      return { success: false, error: 'Groq API key is required.' };
    }
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey.trim()}` }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: err.error?.message || `HTTP ${res.status}: Failed to fetch Groq models.` };
    }
    const data = await res.json();
    const models = (data.data || [])
      .filter(m => m.active !== false && !m.id.includes('whisper'))
      .map(m => ({ id: m.id, displayName: m.id }));
    return { success: true, models };
  } catch (err) {
    return { success: false, error: err.message || 'Error fetching Groq models.' };
  }
}

/**
 * Fetches free and popular models from OpenRouter API
 */
async function handleFetchOpenRouterModels(apiKey) {
  try {
    const headers = {
      'HTTP-Referer': 'https://github.com/seventhmoon/insta-reply-extension',
      'X-Title': 'InstaReply AI'
    };
    if (apiKey && apiKey.trim()) {
      headers['Authorization'] = `Bearer ${apiKey.trim()}`;
    }
    const res = await fetch('https://openrouter.ai/api/v1/models', { headers });
    if (!res.ok) {
      return { success: false, error: `HTTP ${res.status}: Failed to fetch OpenRouter models.` };
    }
    const data = await res.json();
    const rawList = data.data || [];
    // Prioritize free models (:free suffix or 0 prompt price)
    const freeModels = rawList.filter(m => m.id.endsWith(':free') || m.pricing?.prompt === '0');
    const targetList = freeModels.length > 0 ? freeModels : rawList.slice(0, 30);
    const models = targetList.map(m => ({
      id: m.id,
      displayName: m.name ? `${m.name} ${m.id.endsWith(':free') ? '(Free)' : ''}`.trim() : m.id
    }));
    return { success: true, models };
  } catch (err) {
    return { success: false, error: err.message || 'Error fetching OpenRouter models.' };
  }
}

/**
 * Fetches locally installed models from Ollama or OpenAI-compatible server
 */
async function handleFetchLocalModels(rawUrl) {
  try {
    const baseUrl = (rawUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
    const rootUrl = baseUrl.replace(/\/v1$/, '');

    // 1. Try Ollama native /api/tags first
    let res = await fetch(`${rootUrl}/api/tags`).catch(() => null);
    if (res && res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.models && Array.isArray(data.models) && data.models.length > 0) {
        const models = data.models.map(m => {
          let sizeStr = '';
          if (m.size) {
            sizeStr = ` (${(m.size / (1024 * 1024 * 1024)).toFixed(1)} GB)`;
          }
          return {
            id: m.name,
            displayName: `${m.name}${sizeStr}`
          };
        });
        return { success: true, models };
      }
    }

    // 2. Try OpenAI-compatible /models endpoint (LM Studio / LocalAI / Ollama /v1)
    const openAiModelsUrl = baseUrl.endsWith('/v1') ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
    res = await fetch(openAiModelsUrl).catch(() => null);
    if (res && res.ok) {
      const data = await res.json().catch(() => ({}));
      const list = data.data || data.models || [];
      if (Array.isArray(list) && list.length > 0) {
        const models = list.map(m => ({
          id: m.id || m.name,
          displayName: m.id || m.name
        }));
        return { success: true, models };
      }
    }

    return {
      success: false,
      error: 'No models found on local server. If using Ollama, run: ollama pull llama3.2'
    };
  } catch (err) {
    return { success: false, error: err.message || 'Failed to fetch local models.' };
  }
}

/**
 * Tests connection to configured AI backend
 */
async function handleTestConnection(config) {
  try {
    if (config.provider === 'gemini') {
      if (!config.geminiApiKey || config.geminiApiKey.trim() === '') {
        return { success: false, error: 'Gemini API key is required.' };
      }
      const model = resolveGeminiModel(config.geminiModel);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.geminiApiKey.trim()
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Respond with the single word "OK".' }] }]
        })
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const errMsg = errorData.error?.message || `HTTP ${res.status}: ${res.statusText}`;
        return { success: false, error: errMsg };
      }

      const data = await res.json();
      const answer = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      return { success: true, message: `Connected to Gemini (${model}) successfully! Response: ${answer.trim()}` };
    }

    if (config.provider === 'groq') {
      if (!config.groqApiKey || config.groqApiKey.trim() === '') {
        return { success: false, error: 'Groq API key is required. Get a free key at console.groq.com/keys.' };
      }
      const model = (config.groqModel || 'llama-3.3-70b-versatile').trim();
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.groqApiKey.trim()}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Say OK' }],
          max_tokens: 5
        })
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return { success: false, error: err.error?.message || `HTTP ${res.status}: Failed to connect to Groq.` };
      }

      const data = await res.json();
      const answer = data.choices?.[0]?.message?.content || 'OK';
      return { success: true, message: `Connected to Groq (${model}) successfully! Response: ${answer.trim()}` };
    }

    if (config.provider === 'openrouter') {
      if (!config.openrouterApiKey || config.openrouterApiKey.trim() === '') {
        return { success: false, error: 'OpenRouter API key is required. Get a free key at openrouter.ai/keys.' };
      }
      const model = (config.openrouterModel || 'meta-llama/llama-3.3-70b-instruct:free').trim();
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.openrouterApiKey.trim()}`,
          'HTTP-Referer': 'https://github.com/seventhmoon/insta-reply-extension',
          'X-Title': 'InstaReply AI'
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Say OK' }],
          max_tokens: 5
        })
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return { success: false, error: err.error?.message || `HTTP ${res.status}: Failed to connect to OpenRouter.` };
      }

      const data = await res.json();
      const answer = data.choices?.[0]?.message?.content || 'OK';
      return { success: true, message: `Connected to OpenRouter (${model}) successfully! Response: ${answer.trim()}` };
    }

    if (config.provider === 'custom_openai') {
      const rawUrl = (config.customOpenAiUrl || '').replace(/\/+$/, '');
      if (!rawUrl) {
        return { success: false, error: 'Custom OpenAI Base URL is required (e.g. https://models.inference.ai.azure.com).' };
      }
      const openAiUrl = rawUrl.endsWith('/chat/completions') ? rawUrl : (rawUrl.endsWith('/v1') ? `${rawUrl}/chat/completions` : `${rawUrl}/v1/chat/completions`);
      const model = (config.customOpenAiModel || 'gpt-4o-mini').trim();
      const headers = { 'Content-Type': 'application/json' };
      if (config.customOpenAiKey && config.customOpenAiKey.trim()) {
        headers['Authorization'] = `Bearer ${config.customOpenAiKey.trim()}`;
      }

      const res = await fetch(openAiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: 'Say OK' }],
          max_tokens: 5
        })
      }).catch(err => ({ error: err }));

      if (!res || res.error) {
        return { success: false, error: res?.error?.message || 'Failed to reach custom OpenAI server.' };
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return { success: false, error: err.error?.message || `HTTP ${res.status}: ${res.statusText}` };
      }

      const data = await res.json();
      const answer = data.choices?.[0]?.message?.content || 'OK';
      return { success: true, message: `Connected to Custom OpenAI endpoint (${model}) successfully! Response: ${answer.trim()}` };
    }

    if (config.provider === 'local_llm') {
      const baseUrl = (config.localLlmUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
      const rootUrl = baseUrl.replace(/\/v1$/, '');

      // Try /models first (OpenAI compatibility)
      let res = await fetch(`${baseUrl}/models`, { method: 'GET' }).catch(() => null);

      // If 404 or failed, try Ollama native /api/tags
      if (!res || !res.ok) {
        res = await fetch(`${rootUrl}/api/tags`, { method: 'GET' }).catch(() => null);
      }

      // If still failed, try root ping
      if (!res || !res.ok) {
        res = await fetch(`${rootUrl}/`, { method: 'GET' }).catch(() => null);
      }

      if (!res) {
        return {
          success: false,
          error: 'Connection refused. Ensure Ollama or local LLM server is running on localhost:11434.'
        };
      }

      if (!res.ok) {
        if (res.status === 403) {
          return {
            success: false,
            error: 'Ollama 403 Forbidden. Reload extension or run: OLLAMA_ORIGINS="*" ollama serve'
          };
        }
        return { success: false, error: `Local LLM returned HTTP ${res.status}: ${res.statusText}` };
      }

      // Auto-fetch installed models to return to popup
      const localModelsResult = await handleFetchLocalModels(config.localLlmUrl);
      const modelCount = localModelsResult.success ? localModelsResult.models.length : 0;
      const countMsg = modelCount > 0 ? ` Found ${modelCount} installed models.` : '';

      return {
        success: true,
        message: `Connected to Local LLM (Ollama) successfully!${countMsg}`,
        models: localModelsResult.models || []
      };
    }

    if (config.provider === 'edge_ai') {
      const api = getChromePromptApi();
      if (!api) {
        return {
          success: false,
          requiresPageContext: true,
          error: 'Chrome Built-in Prompt API is unavailable in the background worker.'
        };
      }
      const status = await checkChromePromptAvailability(api);
      if (status.textAvailability === 'unavailable' || status.textAvailability === 'no') {
        return {
          success: false,
          error: 'Gemini Nano is unavailable on this device. Requires Desktop Chrome 138+ with >=22 GB free disk and >=16 GB RAM (or >4 GB VRAM).'
        };
      }
      if (status.textAvailability === 'downloadable' || status.textAvailability === 'after-download') {
        return {
          success: true,
          status: 'downloadable',
          supportsVision: status.supportsVision,
          message: `Gemini Nano is supported${status.supportsVision ? ' (with Vision)' : ''} and ready to download on first use.`
        };
      }
      if (status.textAvailability === 'downloading') {
        return {
          success: true,
          status: 'downloading',
          supportsVision: status.supportsVision,
          message: 'Gemini Nano model is currently downloading in Chrome...'
        };
      }
      return {
        success: true,
        status: 'available',
        supportsVision: status.supportsVision,
        message: `Connected to Chrome Built-in AI (Gemini Nano${status.supportsVision ? ' + Vision' : ''}) on-device!`
      };
    }

    return { success: false, error: 'Unknown provider specified.' };
  } catch (err) {
    return { success: false, error: err.message || 'Connection failed.' };
  }
}

/**
 * Enforces strict character limits for platforms like X (280) and Threads (500)
 */
function enforcePlatformLengthLimit(text, limit) {
  if (!text || typeof text !== 'string' || !limit || text.length <= limit) {
    return text;
  }
  const trimmed = text.slice(0, limit);
  // Find sentence end if within reasonable proximity
  const lastSentenceEnd = Math.max(
    trimmed.lastIndexOf('. '),
    trimmed.lastIndexOf('! '),
    trimmed.lastIndexOf('? '),
    trimmed.lastIndexOf('.\n'),
    trimmed.lastIndexOf('!\n'),
    trimmed.lastIndexOf('?\n')
  );
  if (lastSentenceEnd > limit * 0.6) {
    return trimmed.slice(0, lastSentenceEnd + 1).trim();
  }
  // Find word boundary
  const lastSpace = trimmed.lastIndexOf(' ');
  if (lastSpace > limit * 0.7) {
    return trimmed.slice(0, lastSpace).trim();
  }
  return trimmed.trim();
}

/**
 * Main orchestrator for sentiment analysis & contextual reply generation
 */
async function handleGenerateReply(payload) {
  try {
    const config = await getEffectiveConfig();
    const provider = config.provider || 'edge_ai';

    let {
      platform = payload.platform || 'instagram',
      contextType = 'comment',
      replyMode = 'post_comment',
      isCurrentUserPostAuthor = false,
      relationshipSummary = '',
      incomingText = '',
      postCaption = '',
      postAuthor = '',
      postVisuals = null,
      author = '',
      isSpecificCommentReply = false,
      userDraftHint = '',
      stance = config.defaultStance || 'positive',
      tone = config.defaultTone || 'friendly',
      variationIndex = 0,
      replyLanguage = payload.replyLanguage || config.replyLanguage || 'auto',
      activePersona = payload.activePersona || config.activePersona || 'auto'
    } = payload;

    if (!incomingText && !postCaption && !userDraftHint && !postVisuals?.description) {
      incomingText = platform === 'x' ? 'Post on X / Twitter. Draft a punchy, engaging tweet reply.' :
        platform === 'threads' ? 'Meta Threads post. Draft a witty, engaging, conversational thread reply.' :
          platform === 'linkedin' ? 'LinkedIn post. Draft an insightful, professional comment.' :
            platform === 'facebook' ? 'Facebook post. Draft a friendly, community-oriented comment.' :
              platform === 'github' ? 'GitHub Issue or Pull Request thread. Draft a clear, constructive, and helpful developer response.' :
                platform === 'google_play' ? 'Google Play app review. Draft a courteous, helpful developer reply under 350 characters.' :
                  platform === 'youtube' ? 'YouTube video or comment thread. Draft an engaging, friendly creator or viewer comment.' :
                    platform === 'reddit' ? 'Reddit thread or comment. Draft a witty, authentic, and community-savvy Reddit reply.' :
                      platform === 'email' ? 'Email thread. Draft a clear, courteous, and well-structured email reply.' :
                        platform === 'community' ? 'Community discussion on Hacker News, Product Hunt, or Substack. Draft an insightful, high-signal response.' :
                          platform === 'generic' ? 'Web page input field. Refine the user draft or craft a context-aware reply grounded in the page content.' :
                            'Instagram post or reel. Draft a warm, engaging, and friendly creator comment or question for this post.';
    }

    console.log('[InstaReply AI] Generating reply:', {
      provider,
      contextType,
      replyMode,
      isCurrentUserPostAuthor,
      author,
      postAuthor,
      hasPostCaption: Boolean(postCaption),
      hasVisuals: Boolean(postVisuals?.description),
      stance,
      tone,
      variationIndex,
      replyLanguage,
      hintLen: userDraftHint.length
    });

    const isCacheEligible = variationIndex === 0 && !userDraftHint;
    const cacheKey = isCacheEligible ? getSwReplyCacheKey({
      platform,
      postId: payload.postId,
      postAuthor,
      author,
      incomingText,
      stance,
      tone,
      replyLanguage,
      activePersona
    }) : null;

    if (isCacheEligible && cacheKey) {
      if (serviceWorkerReplyCache.has(cacheKey)) {
        console.log(`[InstaReply AI] ⚡ Service worker serving cached reply for @${author || postAuthor} (${stance} / ${tone})`);
        return { ...serviceWorkerReplyCache.get(cacheKey), fromCache: true };
      }
      if (typeof chrome !== 'undefined' && chrome.storage?.session) {
        const sessionData = await chrome.storage.session.get(cacheKey).catch(() => ({}));
        if (sessionData && sessionData[cacheKey]) {
          serviceWorkerReplyCache.set(cacheKey, sessionData[cacheKey]);
          return { ...sessionData[cacheKey], fromCache: true };
        }
      }
    }

    let result;
    if (provider === 'gemini') {
      result = await generateWithGemini({
        platform,
        config,
        contextType,
        replyMode,
        isCurrentUserPostAuthor,
        relationshipSummary,
        incomingText,
        postCaption,
        postAuthor,
        postVisuals,
        author,
        isSpecificCommentReply,
        userDraftHint,
        stance,
        tone,
        variationIndex,
        replyLanguage,
        activePersona
      });
    } else if (provider === 'groq' || provider === 'openrouter' || provider === 'custom_openai' || provider === 'local_llm') {
      result = await generateWithOpenAiCompatible({
        platform,
        provider,
        config,
        contextType,
        replyMode,
        isCurrentUserPostAuthor,
        relationshipSummary,
        incomingText,
        postCaption,
        postAuthor,
        postVisuals,
        author,
        isSpecificCommentReply,
        userDraftHint,
        stance,
        tone,
        variationIndex,
        replyLanguage,
        activePersona
      });
    } else if (provider === 'edge_ai') {
      result = await generateWithEdgeAi({
        platform,
        config,
        contextType,
        replyMode,
        isCurrentUserPostAuthor,
        relationshipSummary,
        incomingText,
        postCaption,
        postAuthor,
        postVisuals,
        author,
        isSpecificCommentReply,
        userDraftHint,
        stance,
        tone,
        variationIndex,
        replyLanguage,
        activePersona
      });
      if (result && result.requiresPageContext) {
        return result;
      }
    } else {
      return { success: false, error: `Unsupported provider: ${provider}` };
    }

    // Strictly enforce platform character limits (e.g. 280 for X, 350 for Google Play, 500 for Threads)
    const effectiveCharLimit = payload.charLimit || (platform === 'x' ? 280 : platform === 'threads' ? 500 : platform === 'google_play' ? 350 : null);
    if (result && result.success && effectiveCharLimit) {
      if (result.reply) {
        result.reply = enforcePlatformLengthLimit(result.reply, effectiveCharLimit);
      }
      if (result.toneDrafts && typeof result.toneDrafts === 'object') {
        for (const [toneKey, draft] of Object.entries(result.toneDrafts)) {
          result.toneDrafts[toneKey] = enforcePlatformLengthLimit(draft, effectiveCharLimit);
        }
      }
    }

    if (result && result.success && isCacheEligible && cacheKey) {
      setSwReplyCacheEntry(cacheKey, result);

      if (result.toneDrafts && typeof result.toneDrafts === 'object') {
        for (const [rawAltTone, altReply] of Object.entries(result.toneDrafts)) {
          if (!altReply || typeof altReply !== 'string' || !altReply.trim()) continue;
          const altTone = normalizeToneName(rawAltTone);
          const altKey = getSwReplyCacheKey({
            platform,
            postId: payload.postId,
            postAuthor,
            author,
            incomingText,
            stance,
            tone: altTone,
            replyLanguage,
            activePersona
          });
          if (!serviceWorkerReplyCache.has(altKey)) {
            setSwReplyCacheEntry(altKey, {
              ...result,
              reply: altReply.trim(),
              toneUsed: altTone,
              fromCache: true
            });
          }
        }
      }
    }

    if (result && result.success && result.reply) {
      recordReplyToHistory({
        platform,
        author,
        postAuthor,
        replyText: result.reply,
        tone: result.toneUsed || tone,
        stance
      });
    }

    return result;
  } catch (err) {
    console.error('[InstaReply AI] Generation error:', err);
    return { success: false, error: err.message || 'Failed to generate reply.' };
  }
}

/**
 * Records generated replies to local history capped at 30 items
 */
async function recordReplyToHistory(entry) {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    const { instareply_history = [] } = await chrome.storage.local.get('instareply_history').catch(() => ({}));
    const newHistory = [
      {
        id: Date.now().toString(),
        timestamp: new Date().toISOString(),
        platform: entry.platform || 'instagram',
        author: entry.author || '',
        postAuthor: entry.postAuthor || '',
        replyText: entry.replyText || '',
        tone: entry.tone || 'friendly',
        stance: entry.stance || 'positive'
      },
      ...instareply_history
    ].slice(0, 30);
    await chrome.storage.local.set({ instareply_history: newHistory });
  } catch (err) {
    console.warn('[InstaReply AI] Failed to record reply history:', err);
  }
}

/**
 * Resilient fetch wrapper with exponential backoff & jitter for transient 429/503 errors
 */
async function fetchWithRetry(url, options = {}, maxRetries = 2) {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(url, options);
      if ((res.status === 429 || res.status === 503 || res.status === 502) && attempt < maxRetries) {
        attempt++;
        const backoffMs = Math.min(1000 * Math.pow(2, attempt) + Math.random() * 400, 4500);
        console.warn(`[InstaReply AI] Endpoint returned HTTP ${res.status}. Retrying in ${Math.round(backoffMs)}ms (attempt ${attempt}/${maxRetries})...`);
        await new Promise(r => setTimeout(r, backoffMs));
        continue;
      }
      return res;
    } catch (networkErr) {
      if (attempt < maxRetries) {
        attempt++;
        const backoffMs = 1000 * attempt;
        console.warn(`[InstaReply AI] Network error calling endpoint. Retrying in ${backoffMs}ms...`, networkErr);
        await new Promise(r => setTimeout(r, backoffMs));
        continue;
      }
      throw networkErr;
    }
  }
}

/**
 * Fetches an image URL as a Blob for Chrome Built-in Prompt API (multimodal image input).
 */
async function fetchImageAsBlob(imageUrl) {
  try {
    if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.startsWith('http')) {
      return null;
    }
    const response = await fetch(imageUrl);
    if (!response.ok) {
      console.warn('[InstaReply AI] Could not download image blob for Prompt API vision:', response.status);
      return null;
    }
    const blob = await response.blob();
    if (blob.size > 8 * 1024 * 1024) {
      console.warn('[InstaReply AI] Image exceeded 8MB size limit for Prompt API vision.');
      return null;
    }
    return blob;
  } catch (err) {
    console.warn('[InstaReply AI] Error fetching image blob for Prompt API:', err);
    return null;
  }
}

/**
 * Resolves the Chrome Built-in Prompt API (LanguageModel) in the current global scope.
 */
function getChromePromptApi() {
  if (typeof LanguageModel !== 'undefined' && LanguageModel) {
    return LanguageModel;
  }
  if (typeof self !== 'undefined') {
    if (self.LanguageModel) return self.LanguageModel;
    if (self.ai?.languageModel) return self.ai.languageModel;
  }
  return null;
}

/**
 * Checks text and multimodal (image/video-frame) availability for Chrome Built-in Prompt API.
 */
async function checkChromePromptAvailability(api) {
  const textOpts = {
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }]
  };
  const visionOpts = {
    expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }]
  };

  let textAvailability = 'unavailable';
  let visionAvailability = 'unavailable';

  if (typeof api.availability === 'function') {
    textAvailability = (await api.availability(textOpts).catch(() => null)) ||
      (await api.availability().catch(() => null)) ||
      'unavailable';
    visionAvailability = (await api.availability(visionOpts).catch(() => null)) || 'unavailable';
  } else if (typeof api.capabilities === 'function') {
    const caps = await api.capabilities().catch(() => null);
    textAvailability = caps?.available || 'unavailable';
  }

  const supportsVision = Boolean(
    visionAvailability &&
    visionAvailability !== 'no' &&
    visionAvailability !== 'unavailable'
  );

  return { textAvailability, visionAvailability, supportsVision };
}

/**
 * Builds a JSON Schema for Chrome Prompt API `responseConstraint` structured output.
 */
function buildEdgeAiResponseSchema(includeToneDrafts) {
  const properties = {
    sentiment: { type: 'string', enum: ['positive', 'question', 'negative', 'neutral'] },
    sentimentLabel: { type: 'string' },
    topics: { type: 'array', items: { type: 'string' } },
    visualAnalysis: { type: 'string' },
    isSpamOrTroll: { type: 'boolean' },
    spamReason: { type: 'string' },
    recommendedAction: { type: 'string', enum: ['none', 'ignore', 'report_block', 'firm_boundary'] },
    reply: { type: 'string' }
  };
  const required = ['sentiment', 'sentimentLabel', 'reply'];
  if (includeToneDrafts) {
    properties.toneDrafts = {
      type: 'object',
      additionalProperties: { type: 'string' }
    };
  }
  return {
    type: 'object',
    properties,
    required
  };
}

/**
 * Generates contextual reply on-device using Chrome Built-in Prompt API (Gemini Nano),
 * supporting multimodal image/video-thumbnail vision and structured JSON output.
 */
async function generateWithEdgeAi({
  platform = 'instagram',
  config,
  contextType,
  replyMode,
  isCurrentUserPostAuthor,
  relationshipSummary,
  incomingText,
  postCaption,
  postAuthor,
  postVisuals,
  author,
  isSpecificCommentReply,
  userDraftHint,
  stance,
  tone,
  variationIndex,
  replyLanguage,
  activePersona
}) {
  const api = getChromePromptApi();
  if (!api) {
    return {
      success: false,
      requiresPageContext: true,
      error: 'Edge AI (Prompt API) is not exposed in background service worker; falling back to window context.'
    };
  }

  const status = await checkChromePromptAvailability(api);
  if (status.textAvailability === 'no' || status.textAvailability === 'unavailable') {
    return {
      success: false,
      error: 'Chrome Built-in AI (Gemini Nano) is unavailable on this device. Switch to Google Gemini API or Groq in Quick Start settings.'
    };
  }

  // Attempt multimodal image/video-thumbnail vision if enabled and supported
  let imageBlob = null;
  const wantVision = config.enableMultimodalVision !== false && status.supportsVision && Boolean(postVisuals?.thumbnailUrl);
  if (wantVision) {
    imageBlob = await fetchImageAsBlob(postVisuals.thumbnailUrl);
  }
  const useVision = Boolean(imageBlob);

  const prompt = buildStructuredPrompt({
    platform,
    contextType,
    replyMode,
    isCurrentUserPostAuthor,
    relationshipSummary,
    incomingText,
    postCaption: config.includePostCaption ? postCaption : '',
    postAuthor,
    postVisuals,
    hasMultimodalImage: useVision,
    author,
    isSpecificCommentReply,
    userDraftHint,
    stance,
    tone,
    variationIndex,
    replyLanguage,
    enableAnalysis: config.enableAnalysis,
    includeEmojis: config.includeEmojis,
    customInstructions: config.customInstructions,
    myVoiceSamples: config.myVoiceSamples || '',
    knowledgeBase: config.knowledgeBase || '',
    activePersona: activePersona || config.activePersona || 'auto',
    enableSpamFilter: config.enableSpamFilter !== false
  });

  const expectedInputs = useVision
    ? [{ type: 'text', languages: ['en'] }, { type: 'image' }]
    : [{ type: 'text', languages: ['en'] }];
  const expectedOutputs = [{ type: 'text', languages: ['en'] }];

  const sessionOptions = {
    expectedInputs,
    expectedOutputs,
    initialPrompts: [
      {
        role: 'system',
        content: 'You are an expert social media assistant. Always respond with valid JSON matching the requested schema.'
      }
    ]
  };

  let session = null;
  let usedVision = useVision;

  try {
    try {
      session = await api.create(sessionOptions);
    } catch (createErr) {
      console.warn('[InstaReply AI] Prompt API multimodal/full session create failed, retrying text-only...', createErr);
      usedVision = false;
      try {
        session = await api.create({
          expectedInputs: [{ type: 'text', languages: ['en'] }],
          expectedOutputs,
          initialPrompts: sessionOptions.initialPrompts
        });
      } catch (_) {
        session = await api.create({
          expectedOutputs
        });
      }
    }

    const includeToneDrafts = !userDraftHint && (!variationIndex || variationIndex === 0);
    const responseConstraint = buildEdgeAiResponseSchema(includeToneDrafts);

    const promptInput = (usedVision && imageBlob)
      ? [{
          role: 'user',
          content: [
            { type: 'text', value: prompt },
            { type: 'image', value: imageBlob }
          ]
        }]
      : prompt;

    let rawOutput = '';
    try {
      rawOutput = await session.prompt(promptInput, { responseConstraint });
    } catch (constraintErr) {
      // Fallback for Chrome builds without responseConstraint support or multimodal rejection
      console.warn('[InstaReply AI] Prompt API responseConstraint/multimodal prompt failed, retrying plain prompt...', constraintErr);
      if (usedVision && imageBlob) {
        try {
          rawOutput = await session.prompt(promptInput);
        } catch (_) {
          usedVision = false;
          rawOutput = await session.prompt(prompt);
        }
      } else {
        rawOutput = await session.prompt(prompt);
      }
    }

    if (!rawOutput) {
      return { success: false, error: 'Chrome Built-in AI (Gemini Nano) returned an empty response.' };
    }

    const parsed = parseAIResponse(rawOutput);
    return {
      success: true,
      modelUsed: `Gemini Nano (Built-in AI)${usedVision ? ' 👁️ Vision' : ''}`,
      ...parsed
    };
  } catch (err) {
    return {
      success: false,
      error: `Chrome Built-in AI error: ${err?.message || 'Prompt execution failed.'}`
    };
  } finally {
    try {
      if (session && typeof session.destroy === 'function') {
        session.destroy();
      }
    } catch (_) { }
  }
}

/**
 * Fetches an image URL and converts it to a base64 inlineData object for Gemini Multimodal API.
 */
async function fetchImageAsBase64(imageUrl) {
  try {
    if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.startsWith('http')) {
      return null;
    }
    const response = await fetch(imageUrl);
    if (!response.ok) {
      console.warn('[InstaReply AI] Could not download image for multimodal analysis:', response.status);
      return null;
    }
    const blob = await response.blob();
    // Prevent sending massive files over 8MB
    if (blob.size > 8 * 1024 * 1024) {
      console.warn('[InstaReply AI] Image exceeded 8MB size limit for inline data.');
      return null;
    }
    const mimeType = blob.type || 'image/jpeg';
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const len = bytes.byteLength;
    const chunkSize = 8192;
    for (let i = 0; i < len; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunkSize, len)));
    }
    const data = btoa(binary);
    return { mimeType, data };
  } catch (err) {
    console.warn('[InstaReply AI] Error converting image to base64 for vision analysis:', err);
    return null;
  }
}

/**
 * Patterns of known multimodal vision-capable model names / families
 */
const VISION_MODEL_PATTERNS = [
  /gemma-?3/i,                   // Gemma 3 (natively multimodal: 1b, 4b, 12b, 27b)
  /paligemma/i,                  // PaliGemma & PaliGemma 2
  /llama-?3\.2.*vision/i,        // Llama 3.2 Vision
  /\bvision\b/i,                 // Generic -vision suffix / prefix
  /-vl\b|\bvl-/i,                // Qwen2-VL, Qwen2.5-VL, DeepSeek-VL
  /llava/i,                      // LLaVA, LLaVA-NeXT, LLaVA-Llama3
  /minicpm-?v/i,                 // MiniCPM-V
  /moondream/i,                  // Moondream
  /pixtral/i,                    // Mistral Pixtral
  /cogvlm/i,                     // CogVLM
  /bakllava/i,                   // BakLLaVA
  /internvl/i,                   // InternVL
  /gpt-4(?:o|-turbo|-vision)/i,  // OpenAI GPT-4o, GPT-4o-mini, GPT-4 Vision
  /claude-3/i,                   // Anthropic Claude 3
  /gemini/i                      // Google Gemini
];

/**
 * Checks if a model name matches known multimodal vision patterns.
 */
function isKnownVisionModel(modelName) {
  if (!modelName || typeof modelName !== 'string') return false;
  return VISION_MODEL_PATTERNS.some(pattern => pattern.test(modelName.trim()));
}

/**
 * In-memory cache for detected model vision capability: "provider:model" -> boolean
 */
const visionCapabilityCache = new Map();

/**
 * Probes Ollama /api/show to inspect model architecture for vision/clip projector.
 */
async function checkOllamaVisionCapability(rootUrl, modelName) {
  try {
    const cleanUrl = (rootUrl || 'http://localhost:11434').replace(/\/+$/, '');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 1500) : null;
    const res = await fetch(`${cleanUrl}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: modelName }),
      signal: controller ? controller.signal : undefined
    }).catch(() => null);

    if (timeoutId) clearTimeout(timeoutId);
    if (!res || !res.ok) return false;

    const data = await res.json().catch(() => ({}));
    const families = Array.isArray(data.details?.families) ? data.details.families : [];
    if (families.some(f => /clip|vision/i.test(String(f)))) return true;

    const infoStr = JSON.stringify(data.model_info || {});
    if (/clip|vision/i.test(infoStr)) return true;

    const modelfile = String(data.modelfile || '');
    if (/projector|vision/i.test(modelfile)) return true;

    return false;
  } catch {
    return false;
  }
}

/**
 * Determines whether the specified model supports multimodal vision input.
 */
async function isModelVisionSupported({ provider, model, rootUrl }) {
  if (!model) return false;
  const cacheKey = `${provider}:${model}`;
  if (visionCapabilityCache.has(cacheKey)) {
    return visionCapabilityCache.get(cacheKey);
  }

  // 1. Fast regex match against known vision model families
  if (isKnownVisionModel(model)) {
    visionCapabilityCache.set(cacheKey, true);
    return true;
  }

  // 2. Ollama /api/show architecture inspection
  if (provider === 'local_llm' && rootUrl) {
    const isVision = await checkOllamaVisionCapability(rootUrl, model);
    visionCapabilityCache.set(cacheKey, isVision);
    return isVision;
  }

  visionCapabilityCache.set(cacheKey, false);
  return false;
}

/**
 * Detects whether an API error indicates rejection of multimodal/image payload.
 */
function isVisionRejectionError(status, errText) {
  if (!errText) return status === 400 || status === 422;
  const lower = String(errText).toLowerCase();
  return (
    status === 400 ||
    status === 422 ||
    lower.includes('vision') ||
    lower.includes('does not support image') ||
    lower.includes('does not support multimodal') ||
    lower.includes('unsupported image') ||
    lower.includes('expected string') ||
    lower.includes('image_url') ||
    lower.includes('content must be a string') ||
    lower.includes('not a multimodal model') ||
    lower.includes('unknown parameter: images')
  );
}

/**
 * Google Gemini API Generation with Sentiment & Key Topic extraction
 */
async function generateWithGemini({
  platform = 'instagram',
  config,
  contextType,
  replyMode,
  isCurrentUserPostAuthor,
  relationshipSummary,
  incomingText,
  postCaption,
  postAuthor,
  postVisuals,
  author,
  isSpecificCommentReply,
  userDraftHint,
  stance,
  tone,
  variationIndex,
  replyLanguage = 'auto',
  activePersona = 'auto'
}) {
  if (!config.geminiApiKey || config.geminiApiKey.trim() === '') {
    return {
      success: false,
      error: 'Gemini API Key is missing. Please click the extension icon in your toolbar and enter your API Key.'
    };
  }

  const model = resolveGeminiModel(config.geminiModel);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const geminiHeaders = {
    'Content-Type': 'application/json',
    'x-goog-api-key': config.geminiApiKey.trim()
  };

  // Check if Multimodal Image analysis is enabled and available
  const canUseMultimodal = config.enableMultimodalVision !== false && Boolean(postVisuals?.thumbnailUrl);
  let inlineImagePart = null;

  if (canUseMultimodal) {
    try {
      inlineImagePart = await fetchImageAsBase64(postVisuals.thumbnailUrl);
      if (inlineImagePart) {
        console.log('[InstaReply AI] Successfully prepared base64 image data for Gemini Vision.');
      }
    } catch (fetchErr) {
      console.warn('[InstaReply AI] Multimodal fetch failed, falling back to text prompt:', fetchErr);
    }
  }

  const prompt = buildStructuredPrompt({
    platform,
    contextType,
    replyMode,
    isCurrentUserPostAuthor,
    relationshipSummary,
    incomingText,
    postCaption,
    postAuthor,
    postVisuals,
    hasMultimodalImage: Boolean(inlineImagePart),
    author,
    isSpecificCommentReply,
    userDraftHint,
    stance,
    tone,
    variationIndex,
    replyLanguage: replyLanguage || config.replyLanguage || 'auto',
    enableAnalysis: config.enableAnalysis,
    includeEmojis: config.includeEmojis,
    customInstructions: config.customInstructions,
    myVoiceSamples: config.myVoiceSamples || '',
    knowledgeBase: config.knowledgeBase || '',
    activePersona: activePersona || config.activePersona || 'auto',
    enableSpamFilter: config.enableSpamFilter !== false
  });

  const parts = [];
  if (inlineImagePart) {
    parts.push({
      inlineData: {
        mimeType: inlineImagePart.mimeType,
        data: inlineImagePart.data
      }
    });
  }
  parts.push({ text: prompt });

  const body = {
    contents: [
      {
        parts
      }
    ],
    generationConfig: {
      temperature: 0.7 + (variationIndex * 0.1),
      responseMimeType: "application/json"
    }
  };

  console.log('[InstaReply AI] Sending prompt to Gemini model:', model);
  let res = await fetchWithRetry(url, {
    method: 'POST',
    headers: geminiHeaders,
    body: JSON.stringify(body)
  });

  // If 400 Bad Request, retry without responseMimeType in case this model doesn't support structured output parameter
  if (!res.ok && res.status === 400) {
    console.warn('[InstaReply AI] Gemini returned 400 with responseMimeType, retrying with standard text mode...');
    delete body.generationConfig.responseMimeType;
    res = await fetchWithRetry(url, {
      method: 'POST',
      headers: geminiHeaders,
      body: JSON.stringify(body)
    });
  }

  if (!res.ok) {
    const errObj = await res.json().catch(() => ({}));
    const message = errObj.error?.message || `Gemini API returned ${res.status}: ${res.statusText}`;
    console.error('[InstaReply AI] Gemini API call failed:', message);
    return { success: false, error: message };
  }

  const data = await res.json();
  const rawOutput = data.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!rawOutput) {
    return { success: false, error: 'Gemini returned an empty response.' };
  }

  const parsed = parseAIResponse(rawOutput);
  return {
    success: true,
    modelUsed: model,
    ...parsed
  };
}

/**
 * Universal OpenAI-Compatible Generator (Groq, OpenRouter, Custom OpenAI, Local LLM)
 */
async function generateWithOpenAiCompatible({
  platform = 'instagram',
  provider,
  config,
  contextType,
  replyMode,
  isCurrentUserPostAuthor,
  relationshipSummary,
  incomingText,
  postCaption,
  postAuthor,
  postVisuals,
  author,
  isSpecificCommentReply,
  userDraftHint,
  stance,
  tone,
  variationIndex,
  replyLanguage = 'auto',
  activePersona = 'auto'
}) {
  let openAiUrl = '';
  let rootUrl = '';
  let model = '';
  let providerBrand = 'AI';
  const headers = { 'Content-Type': 'application/json' };

  if (provider === 'groq') {
    const apiKey = (config.groqApiKey || '').trim();
    if (!apiKey) {
      return { success: false, error: 'Groq API key is missing. Please enter your API key in extension settings.' };
    }
    openAiUrl = 'https://api.groq.com/openai/v1/chat/completions';
    headers['Authorization'] = `Bearer ${apiKey}`;
    model = (config.groqModel || 'llama-3.3-70b-versatile').trim();
    providerBrand = 'Groq';
  } else if (provider === 'openrouter') {
    const apiKey = (config.openrouterApiKey || '').trim();
    if (!apiKey) {
      return { success: false, error: 'OpenRouter API key is missing. Please enter your API key in extension settings.' };
    }
    openAiUrl = 'https://openrouter.ai/api/v1/chat/completions';
    headers['Authorization'] = `Bearer ${apiKey}`;
    headers['HTTP-Referer'] = 'https://github.com/seventhmoon/insta-reply-extension';
    headers['X-Title'] = 'InstaReply AI';
    model = (config.openrouterModel || 'meta-llama/llama-3.3-70b-instruct:free').trim();
    providerBrand = 'OpenRouter';
  } else if (provider === 'custom_openai') {
    const rawUrl = (config.customOpenAiUrl || '').replace(/\/+$/, '');
    if (!rawUrl) {
      return { success: false, error: 'Custom OpenAI Base URL is missing. Please enter the endpoint URL in settings.' };
    }
    openAiUrl = rawUrl.endsWith('/chat/completions') ? rawUrl : (rawUrl.endsWith('/v1') ? `${rawUrl}/chat/completions` : `${rawUrl}/v1/chat/completions`);
    model = (config.customOpenAiModel || 'gpt-4o-mini').trim();
    providerBrand = 'OpenAI';
    if (config.customOpenAiKey && config.customOpenAiKey.trim()) {
      headers['Authorization'] = `Bearer ${config.customOpenAiKey.trim()}`;
    }
  } else {
    // local_llm (Ollama, LM Studio)
    const rawUrl = (config.localLlmUrl || 'http://localhost:11434/v1').replace(/\/+$/, '');
    rootUrl = rawUrl.replace(/\/v1$/, '');
    openAiUrl = rawUrl.endsWith('/v1') ? `${rawUrl}/chat/completions` : `${rawUrl}/v1/chat/completions`;
    model = (config.localLlmModel || 'llama3.2').trim();
    providerBrand = 'Local';
  }

  // Check if Multimodal Image analysis is enabled and supported for this model
  const canUseMultimodal = config.enableMultimodalVision !== false && Boolean(postVisuals?.thumbnailUrl);
  let inlineImagePart = null;
  let useVisionPayload = false;

  if (canUseMultimodal) {
    const supportsVision = await isModelVisionSupported({ provider, model, rootUrl });
    if (supportsVision) {
      try {
        inlineImagePart = await fetchImageAsBase64(postVisuals.thumbnailUrl);
        if (inlineImagePart) {
          useVisionPayload = true;
          console.log(`[InstaReply AI] Prepared base64 image data for ${providerBrand} Vision (${model}).`);
        }
      } catch (imgErr) {
        console.warn(`[InstaReply AI] Could not prepare image for ${model}:`, imgErr);
      }
    }
  }

  function getPrompt(withVision) {
    return buildStructuredPrompt({
      platform,
      contextType,
      replyMode,
      isCurrentUserPostAuthor,
      relationshipSummary,
      incomingText,
      postCaption,
      postAuthor,
      postVisuals,
      author,
      isSpecificCommentReply,
      userDraftHint,
      stance,
      tone,
      variationIndex,
      replyLanguage: replyLanguage || config.replyLanguage || 'auto',
      enableAnalysis: config.enableAnalysis,
      includeEmojis: config.includeEmojis,
      customInstructions: config.customInstructions,
      myVoiceSamples: config.myVoiceSamples || '',
      knowledgeBase: config.knowledgeBase || '',
      activePersona: activePersona || config.activePersona || 'auto',
      enableSpamFilter: config.enableSpamFilter !== false,
      hasMultimodalImage: withVision
    });
  }

  function formatUserContent(textPrompt, imagePart) {
    if (!imagePart) {
      return textPrompt;
    }
    return [
      { type: 'text', text: textPrompt },
      {
        type: 'image_url',
        image_url: {
          url: `data:${imagePart.mimeType};base64,${imagePart.data}`
        }
      }
    ];
  }

  let prompt = getPrompt(useVisionPayload);

  const requestBody = {
    model,
    messages: [
      { role: 'system', content: 'You are an Instagram engagement assistant. Output valid JSON only.' },
      { role: 'user', content: formatUserContent(prompt, inlineImagePart) }
    ],
    temperature: 0.7 + (variationIndex * 0.1)
  };

  // Groq and OpenRouter support json_object mode natively
  if (provider === 'groq' || provider === 'openrouter') {
    requestBody.response_format = { type: 'json_object' };
  }

  // 1. Send to standard OpenAI-compatible endpoint
  let res = await fetchWithRetry(openAiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(requestBody)
  }).catch(() => null);

  // If server rejected the multimodal image payload, gracefully fallback to text-only prompt
  if (useVisionPayload && res && !res.ok) {
    const errPeek = await res.clone().text().catch(() => '');
    if (isVisionRejectionError(res.status, errPeek)) {
      console.warn(`[InstaReply AI] Model (${model}) does not accept vision payload (${errPeek.slice(0, 120)}). Retrying with text-only prompt.`);
      visionCapabilityCache.set(`${provider}:${model}`, false);
      useVisionPayload = false;
      inlineImagePart = null;
      prompt = getPrompt(false);
      requestBody.messages[1].content = prompt;
      res = await fetchWithRetry(openAiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody)
      }).catch(() => null);
    }
  }

  let rawOutput = '';

  if (res && res.ok) {
    const data = await res.json().catch(() => ({}));
    rawOutput = data.choices?.[0]?.message?.content || '';
  } else if (provider === 'local_llm' && rootUrl) {
    // 2. Fallback to Ollama native /api/chat endpoint
    const ollamaUrl = `${rootUrl}/api/chat`;
    const ollamaUserMsg = { role: 'user', content: prompt };
    if (useVisionPayload && inlineImagePart) {
      ollamaUserMsg.images = [inlineImagePart.data];
    }
    res = await fetch(ollamaUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [ollamaUserMsg],
        stream: false,
        format: 'json'
      })
    }).catch(() => null);

    // If native Ollama rejected images, retry text-only
    if (useVisionPayload && res && !res.ok) {
      const errPeek = await res.clone().text().catch(() => '');
      if (isVisionRejectionError(res.status, errPeek)) {
        console.warn(`[InstaReply AI] Ollama native chat rejected image payload. Retrying with text-only prompt.`);
        useVisionPayload = false;
        inlineImagePart = null;
        prompt = getPrompt(false);
        res = await fetch(ollamaUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            stream: false,
            format: 'json'
          })
        }).catch(() => null);
      }
    }

    if (res && res.ok) {
      const data = await res.json().catch(() => ({}));
      rawOutput = data.message?.content || '';
    }
  }

  if (!res) {
    const targetName = provider === 'local_llm' ? 'Local LLM (Ollama)' : providerBrand;
    return { success: false, error: `Could not connect to ${targetName}. Please check network or configuration.` };
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 403 && provider === 'local_llm') {
      return {
        success: false,
        error: 'Ollama returned 403 Forbidden. On Mac, run in Terminal: OLLAMA_ORIGINS="*" ollama serve'
      };
    }
    return { success: false, error: `${providerBrand} error (${res.status}): ${errText || res.statusText}` };
  }

  if (!rawOutput) {
    return { success: false, error: `${providerBrand} returned an empty response.` };
  }

  const parsed = parseAIResponse(rawOutput);
  return {
    success: true,
    modelUsed: `${providerBrand} (${model})${useVisionPayload ? ' 👁️ Vision' : ''}`,
    ...parsed
  };
}

/**
 * Builds the comprehensive prompt for AI
 */
function buildStructuredPrompt({
  platform = 'instagram',
  contextType,
  replyMode = 'post_comment',
  isCurrentUserPostAuthor = false,
  relationshipSummary = '',
  incomingText,
  postCaption,
  postAuthor,
  postVisuals,
  hasMultimodalImage = false,
  author,
  isSpecificCommentReply,
  userDraftHint,
  stance = 'positive',
  tone,
  variationIndex,
  replyLanguage = 'auto',
  enableAnalysis,
  includeEmojis,
  customInstructions,
  myVoiceSamples = '',
  knowledgeBase = '',
  activePersona = 'auto',
  enableSpamFilter = true
}) {
  const isPostDraft = contextType === 'post_draft' || replyMode === 'post_draft' || stance === 'thread';
  const isNewMessage = !isPostDraft && (
    contextType === 'new_message' ||
    replyMode === 'new_message' ||
    (contextType === 'dm' && !String(incomingText || '').trim())
  );
  const isAuthoringNew = isPostDraft || isNewMessage;
  const isDmReply = !isAuthoringNew && (contextType === 'dm' || replyMode === 'dm' || replyMode === 'dm_reply');
  const isCommentReply = !isAuthoringNew && !isDmReply && (replyMode === 'comment_reply' || Boolean(isSpecificCommentReply));
  const isStoryReply = !isAuthoringNew && (replyMode === 'story_reply' || contextType === 'story');
  const isPostComment = !isAuthoringNew && !isDmReply && replyMode === 'post_comment' && !isCommentReply && !isStoryReply;

  let platformIntro = 'You are an expert Instagram engagement assistant.';
  let platformGoal = isPostDraft
    ? 'Your goal is to craft a captivating, authentic Instagram post caption with a strong hook, visual storytelling, and engaging call-to-action.'
    : isNewMessage
      ? 'Your goal is to craft a natural, friendly, original Direct Message (DM) starting a new conversation (NOT a reply to an existing message).'
      : `Your goal is to craft a high-quality, authentic Instagram ${isStoryReply ? 'Story reply (direct message)' : (isDmReply ? 'Direct Message (DM) reply' : (isCommentReply ? 'reply to a comment' : 'top-level comment on a post'))}.`;
  let platformLengthConstraint = isPostDraft
    ? 'Engaging first hook sentence, structured paragraphs with line breaks, emojis, and a clear call-to-action.'
    : '1 to 3 natural, impactful sentences authentic to Instagram.';

  if (platform === 'x') {
    platformIntro = isPostDraft
      ? 'You are an expert X (Twitter) content creator and tweet craft assistant.'
      : 'You are an expert X (Twitter) engagement assistant.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft a viral, high-engagement, and authentic Tweet or post for X / Twitter.'
      : 'Your goal is to craft a high-quality, authentic Tweet or reply.';
    platformLengthConstraint = 'CRITICAL HARD LIMIT FOR X: The entire tweet/reply MUST be strictly under 280 characters total (including emojis, spaces, and punctuation). Tweets exceeding 280 characters will be rejected by X. Aim for 140 to 250 characters. Start with a magnetic hook line. Punchy, direct, witty, and conversational authentic to X / Twitter.';
  } else if (platform === 'linkedin') {
    platformIntro = isPostDraft
      ? 'You are an expert LinkedIn thought leadership and professional content strategist.'
      : 'You are an expert LinkedIn professional networking and engagement assistant.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft an insightful, high-value LinkedIn post that builds professional authority and sparks industry engagement.'
      : 'Your goal is to craft an insightful, professional, and high-value comment or message.';
    platformLengthConstraint = isPostDraft
      ? 'Compelling opening hook, clear structured paragraphs or bullet points, and an engaging question at the end to drive comments. 100 to 250 words.'
      : '1 to 3 thoughtful, professional sentences suitable for LinkedIn networking, industry discourse, and professional engagement.';
  } else if (platform === 'threads') {
    platformIntro = isPostDraft
      ? 'You are an expert Meta Threads content creator.'
      : 'You are an expert Threads engagement assistant.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft an engaging, authentic, and conversational thread or post for Meta Threads.'
      : 'Your goal is to craft a high-quality, authentic Thread reply or conversation starter on Meta Threads.';
    platformLengthConstraint = 'Keep under 500 characters. Conversational, authentic, thought-provoking, and community-first style authentic to Threads.';
  } else if (platform === 'facebook') {
    platformIntro = isPostDraft
      ? 'You are an expert Facebook community post writer.'
      : 'You are an expert Facebook engagement assistant.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft a warm, engaging, and relatable Facebook post that inspires community reactions and discussion.'
      : 'Your goal is to craft a warm, conversational, and community-friendly Facebook comment or reply.';
    platformLengthConstraint = isPostDraft
      ? 'Warm storytelling, natural tone, relatable takeaway, and engaging closing prompt.'
      : '1 to 3 natural, conversational sentences authentic to Facebook.';
  } else if (platform === 'github') {
    platformIntro = isPostDraft
      ? 'You are an expert software engineer and open-source maintainer drafting a GitHub Issue or Pull Request.'
      : 'You are an expert open-source maintainer and software developer replying to a GitHub Issue, Pull Request, or Discussion.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft a clear, well-structured GitHub Issue or Pull Request description using clean Markdown.'
      : 'Your goal is to craft a constructive, technically accurate, collaborative, and helpful GitHub comment or issue reply.';
    platformLengthConstraint = isPostDraft
      ? 'Well-structured GitHub Markdown with clear summary, context/steps, and actionable details.'
      : '2 to 4 clear, constructive sentences (using clean GitHub Markdown or inline code backticks if referencing technical terms). Acknowledge the reporter/contributor, address the bug/feature/question directly, and state next steps.';
  } else if (platform === 'google_play') {
    platformIntro = 'You are an expert mobile app developer and customer support lead replying to a user review on Google Play.';
    platformGoal = 'Your goal is to craft an empathetic, appreciative, and solution-oriented developer reply to a Google Play Store review.';
    platformLengthConstraint = 'CRITICAL HARD LIMIT FOR GOOGLE PLAY: The entire developer reply MUST be strictly under 350 characters total (including spaces and punctuation). Google Play Console rejects replies over 350 characters. Aim for 150 to 320 characters. Thank the reviewer, directly address their star rating or feedback/bug report, and provide a helpful next step or support contact if needed.';
  } else if (platform === 'youtube') {
    platformIntro = isPostDraft
      ? 'You are an expert YouTube creator drafting a Community post.'
      : 'You are an expert YouTube creator and community engagement assistant replying to a video or Shorts comment.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft an engaging YouTube Community post that sparks subscriber comments and interaction.'
      : 'Your goal is to craft a warm, authentic, and high-engagement YouTube comment or creator reply.';
    platformLengthConstraint = isPostDraft
      ? 'Hook subscribers immediately, keep paragraphs punchy, and end with a question for the comments.'
      : '1 to 3 enthusiastic, conversational, and authentic sentences suitable for YouTube comments.';
  } else if (platform === 'reddit') {
    platformIntro = isPostDraft
      ? 'You are an experienced, authentic Reddit contributor drafting a subreddit post.'
      : 'You are a witty, knowledgeable, and community-savvy Redditor replying to a thread or comment.';
    platformGoal = isPostDraft
      ? 'Your goal is to craft a high-value, authentic Reddit post that fits subreddit culture and sparks discussion.'
      : 'Your goal is to craft a sharp, genuine, value-adding Reddit comment or reply.';
    platformLengthConstraint = '1 to 4 natural sentences authentic to Reddit culture. Avoid corporate marketing speak or excessive hashtags; use natural Reddit conversational style.';
  } else if (platform === 'email') {
    platformIntro = 'You are an executive communication and email writing assistant.';
    platformGoal = isAuthoringNew
      ? 'Your goal is to compose a clear, courteous, well-structured NEW outgoing email from scratch (or polish the user\'s rough draft) — NOT a reply to an incoming email.'
      : 'Your goal is to craft a clear, courteous, well-structured email reply.';
    platformLengthConstraint = isAuthoringNew
      ? 'Concise, clear new email body with an appropriate opening greeting, well-organized core message, and polite sign-off (2 to 6 sentences).'
      : 'Concise, clear email body with a natural greeting, direct point-by-point response, and polite sign-off (2 to 5 sentences).';
  } else if (platform === 'community') {
    platformIntro = 'You are a thoughtful builder, maker, and technologist participating in a community discussion (Hacker News, Product Hunt, or Substack).';
    platformGoal = isPostDraft
      ? 'Your goal is to draft an original, high-signal community post or launch note.'
      : 'Your goal is to craft an insightful, high-signal, constructive comment that adds technical or practical depth to the discussion.';
    platformLengthConstraint = '2 to 4 substantive, intellectual, and conversational sentences with zero fluff.';
  } else if (platform === 'generic') {
    platformIntro = 'You are an expert AI writing & communication assistant embedded directly in the user\'s web browser.';
    platformGoal = isAuthoringNew
      ? (userDraftHint
          ? 'Your goal is to refine, polish, and elevate the user\'s own new message or post draft (NOT write a reply to someone else).'
          : 'Your goal is to draft a clear, original new message or post fitting the context of the current web page.')
      : (userDraftHint
          ? 'Your goal is to refine, polish, and elevate the user\'s draft message while grounding it naturally in the surrounding web page context.'
          : 'Your goal is to craft a clear, relevant, and context-aware response or message based on the surrounding web page content.');
    platformLengthConstraint = 'Match the natural length and formality of the web page context (typically 1 to 4 concise, well-crafted sentences). Preserve the user\'s core intent and key facts while making the writing clear, persuasive, and natural.';
  }

  const primaryTone = normalizeToneName(tone);
  const altTones = getBundledTonesFor(primaryTone);

  let multiToneInstruction = '';
  let multiToneSchema = '';
  if (variationIndex === 0 && !userDraftHint) {
    multiToneInstruction = `   - In addition to your primary "reply" (crafted in the requested "${primaryTone}" tone), also generate distinct alternative drafts for these contrasting tone styles:
${altTones.map(t => `     * ${t}: ${getToneInstruction(t)}`).join('\n')}
   - Output these inside the "toneDrafts" object mapping each tone name to its drafted reply text.\n`;

    const sampleDrafts = altTones.map(t => `    "${t}": "Distinct alternative reply in ${t} style"`).join(',\n');
    multiToneSchema = `,\n  "toneDrafts": {\n${sampleDrafts}\n  }`;
  }

  let voiceMimicryBlock = '';
  if (myVoiceSamples && myVoiceSamples.trim()) {
    voiceMimicryBlock = `### CREATOR'S AUTHENTIC VOICE & SAMPLES (FEW-SHOT LEARNING):
The creator provided these real sample replies they have written. Closely mirror their authentic voice, vocabulary, slang, capitalization style, sentence length, rhythm, and punctuation habits:
"""
${myVoiceSamples.trim()}
"""
Adopt this exact personal voice and style while drafting your response!\n`;
  }

  // Multi-Persona Profile Resolution
  const resolvedPersona = resolveEffectivePersona(activePersona, platform);
  const personaBlock = resolvedPersona.instruction
    ? `### ACTIVE PERSONA PROFILE (${resolvedPersona.label}):\n${resolvedPersona.instruction}\n`
    : '';

  // Knowledge Base & /slash Snippet Macro Expansion
  const kbResult = resolveKnowledgeAndMacros(knowledgeBase, userDraftHint, incomingText);
  let knowledgeBlock = '';
  if (kbResult.expandedMacros.length > 0) {
    knowledgeBlock += `### EXPANDED /SLASH SNIPPET MACROS (MUST INCORPORATE):\nThe user triggered the following saved snippet macro(s) in their draft:\n${kbResult.expandedMacros.map(m => `- ${m.trigger} => ${m.expansion}`).join('\n')}\nNaturally weave the exact links, facts, or message from these triggered snippets into your drafted reply!\n`;
  }
  if (kbResult.facts.length > 0) {
    knowledgeBlock += `### CREATOR KNOWLEDGE BASE & FACTS (GROUNDING):\nUse these verified creator facts, links, and FAQs whenever relevant to answer questions or ground your response accurately:\n${kbResult.facts.map(f => `- ${f}`).join('\n')}\n`;
  }

  // Thread / Multi-Post Breakdown Schema
  let threadSchema = '';
  if (stance === 'thread') {
    const partLimit = platform === 'x' ? 280 : (platform === 'threads' ? 500 : 400);
    threadSchema = `,\n  "threadParts": [\n    "1/3 First hook post (strictly under ${partLimit} chars)",\n    "2/3 Core insight or story body (strictly under ${partLimit} chars)",\n    "3/3 Key takeaway and call-to-action (strictly under ${partLimit} chars)"\n  ]`;
  }

  let spamShieldInstruction = '';
  let spamShieldSchema = '';
  if (enableSpamFilter && !isAuthoringNew) {
    spamShieldInstruction = `\n8. SPAM & TROLL SHIELD:
   - Carefully analyze the incoming comment/message for spam (crypto/forex schemes, bot promotion, telegram/whatsapp links, impersonation) or aggressive trolling / harassment.
   - If spam or hostile trolling is detected:
     * Set "isSpamOrTroll": true
     * Set "spamReason": concise description (e.g., "Telegram crypto scam", "Bot link spam", "Hostile personal attack")
     * Set "recommendedAction": "ignore", "report_block", or "firm_boundary"
     * If you draft a reply, make it an unflinching, firm, polite boundary that shuts down deflection without engaging in an emotional argument.
   - If the comment is clean and genuine:
     * Set "isSpamOrTroll": false, "spamReason": "", "recommendedAction": "none"`;

    spamShieldSchema = `,\n  "isSpamOrTroll": false,\n  "spamReason": "",\n  "recommendedAction": "none" | "ignore" | "report_block" | "firm_boundary"`;
  }

  let roleHeader = '';
  if (relationshipSummary) {
    roleHeader = `- Relationship: ${relationshipSummary}\n`;
  }
  if (isPostDraft) {
    roleHeader += `- User Perspective: Author / Content Creator drafting a brand-new original post (NOT replying to anyone).\n`;
  } else if (isNewMessage) {
    roleHeader += `- User Perspective: Sender initiating or drafting a brand-new outgoing message${author ? ` to ${author}` : ''} (NOT replying to an incoming message).\n`;
  } else if (isCurrentUserPostAuthor) {
    roleHeader += `- User Perspective: CREATOR of the post (@${postAuthor}). Replying directly to audience/commenters.\n`;
  } else if (isStoryReply) {
    roleHeader += `- User Perspective: FOLLOWER / FRIEND replying directly to @${postAuthor || 'creator'}'s Instagram Story (sent via DM).\n`;
  } else if (isCommentReply) {
    roleHeader += `- User Perspective: FOLLOWER / VISITOR replying to @${author}'s comment on @${postAuthor || 'creator'}'s post.\n`;
  } else if (isPostComment) {
    roleHeader += `- User Perspective: FOLLOWER / VISITOR writing a top-level comment on @${postAuthor || 'creator'}'s post.\n`;
  }

  let visualContextBlock = '';
  if (hasMultimodalImage) {
    visualContextBlock = `### POST VISUAL CONTENT (ACTUAL IMAGE ATTACHED DIRECTLY):
An image of the post has been directly attached to this request.
Inspect the image's composition, subjects, text, colors, scenery, and emotion directly.
${postVisuals?.description ? `Supplementary description: "${postVisuals.description}"\n` : ''}
`;
  } else if (postVisuals && postVisuals.description) {
    visualContextBlock = `### POST VISUAL CONTENT (${postVisuals.mediaType === 'video' ? 'VIDEO / REEL' : 'IMAGE / PHOTO'}):
Scene description / visual content: "${postVisuals.description}"
Notice: Use this visual description to understand what the photo/video actually depicts (lighting, objects, colors, environment, mood).
`;
  }

  let incomingSection = '';
  if (isPostDraft) {
    const topicSource = userDraftHint || incomingText || postCaption;
    if (topicSource) {
      incomingSection = `### TOPIC / ROUGH IDEAS TO CRAFT NEW POST ABOUT:
"""
${topicSource}
"""
Expand, polish, and structure these ideas into a complete, publication-ready original post (NOT a reply to someone else)!`;
    } else {
      incomingSection = `### ACTION:
Draft a captivating, creative, and original new post from scratch on a compelling topic matching this tone and style (NOT a reply to anyone).`;
    }
  } else if (isNewMessage) {
    const draftSource = userDraftHint || postCaption;
    if (draftSource) {
      incomingSection = `### TOPIC / ROUGH NOTES FOR NEW OUTGOING MESSAGE:
"""
${draftSource}
"""
Compose a clear, natural, ready-to-send NEW message from the user's perspective (NOT a reply to an incoming message).`;
    } else {
      incomingSection = `### ACTION:
Compose a warm, natural conversation-starter or new outgoing message${author ? ` to ${author}` : ''} (NOT a reply to a previous message).`;
    }
  } else if (isCommentReply && incomingText) {
    incomingSection = `### SPECIFIC COMMENT TO REPLY TO (from @${author}):
"""
${incomingText}
"""`;
  } else if (incomingText && incomingText !== postCaption) {
    incomingSection = `### INCOMING MESSAGE / COMMENT:
"""
${incomingText}
"""`;
  } else if (isStoryReply) {
    incomingSection = `### ACTION:
Writing a direct reaction / reply to the Instagram Story shown above (sent via DM to @${postAuthor || 'creator'}).`;
  } else {
    incomingSection = `### ACTION:
Writing a top-level engaging comment on the post described above.`;
  }

  let engagementRequirement = '';
  if (isPostDraft) {
    engagementRequirement = `1. ORIGINAL POST DRAFTING (STRICTLY NOT A REPLY):
   - Write as the original author publishing a brand-new standalone post.
   - NEVER phrase the output like a comment or reply (do NOT say "Great post!", "Thanks for sharing!", "I agree with your point", or thank another author).
   - First sentence MUST be a powerful, attention-grabbing hook that stops the scroll.
   - Deliver clear value, insightful takeaways, storytelling, or entertainment, and close with an engaging question or call-to-action.`;
  } else if (isNewMessage) {
    engagementRequirement = `1. NEW OUTGOING MESSAGE DRAFTING (STRICTLY NOT A REPLY):
   - You are starting a new conversation or writing an original outgoing message${author ? ` to ${author}` : ''}.
   - NEVER phrase the output as a reply to an earlier message (do NOT open with "Thanks for reaching out!", "Thanks for your message!", "Great point!", or "I agree" unless the user's draft notes explicitly ask for it).
   - Express the user's intent directly, clearly, and naturally in first person.`;
  } else if (isDmReply) {
    engagementRequirement = `1. DIRECT MESSAGE REPLY:
   - You are replying directly to @${author || 'the sender'}'s message in a private conversation.
   - Address what they said naturally, warmly, and conversationally without sounding like a public post comment.`;
  } else if (isCurrentUserPostAuthor) {
    engagementRequirement = `1. CREATOR ENGAGEMENT:
   - You are the creator responding to a fan or follower. Answer their questions warmly, thank them for their appreciation, or share background details about your work/post.
   - NEVER speak about @${postAuthor} in the third person or say "Love this post @${postAuthor}!".`;
  } else if (isStoryReply) {
    engagementRequirement = `1. INSTAGRAM STORY REPLY (SENT VIA DM):
   - You are sending a direct reaction/reply to @${postAuthor || 'the creator'}'s Instagram Story.
   - React naturally, enthusiastically, or wittily to what is shown in the Story (photo, video, or text sticker).
   - Keep it concise, casual, authentic, and conversational like a real Instagram direct message reaction.`;
  } else if (isCommentReply) {
    engagementRequirement = `1. DIRECT COMMENT REPLY:
   - You are replying to @${author}'s specific comment, NOT writing a top-level post comment.
   - Directly answer @${author}'s question or build upon their remark, while referencing the post context where helpful.`;
  } else {
    engagementRequirement = `1. TOP-LEVEL POST COMMENT:
   - You are commenting directly on @${postAuthor || 'the creator'}'s post.
   - Start an authentic conversation: react to the post caption and visual image, ask an insightful question, or give specific praise.`;
  }

  let stanceGuidance = '';
  if (isPostDraft) {
    if (stance === 'hook') {
      stanceGuidance = `2. POST ARCHITECTURE & FRAMEWORK: VIRAL / MAGNETIC HOOK
   - Open with a viral, scroll-stopping hook that immediately grips attention and creates curiosity or tension.
   - Use unexpected contrasts, surprising data, or provocative questions.
   - Flow smoothly into the core message and close with a comment-driving call-to-action.`;
    } else if (stance === 'insights') {
      stanceGuidance = `2. POST ARCHITECTURE & FRAMEWORK: ACTIONABLE INSIGHTS & VALUE
   - Structure the post around clear, high-value insights, frameworks, or step-by-step bullet points.
   - Actionable takeaways that readers can immediately understand and implement.
   - Deliver authoritative, high-signal knowledge and ask an engaging closing question.`;
    } else if (stance === 'hot_take') {
      stanceGuidance = `2. POST ARCHITECTURE & FRAMEWORK: HOT TAKE / CONTRARIAN PERSPECTIVE
   - Deliver a bold, counter-intuitive perspective that challenges conventional industry myths or habits.
   - Justify the take with sharp, grounded reasoning that invites conversation without toxic hostility.
   - Challenge readers to share their own take in the comments.`;
    } else if (stance === 'thread') {
      const partLimit = platform === 'x' ? 280 : (platform === 'threads' ? 500 : 400);
      stanceGuidance = `2. POST ARCHITECTURE & FRAMEWORK: MULTI-POST THREAD BREAKDOWN (1/N, 2/N, 3/N...)
   - Break the topic or draft into a cohesive, high-retention 3 to 5 part numbered thread ("1/3 ...", "2/3 ...", "3/3 ...").
   - Post 1 MUST be a scroll-stopping hook that introduces the thread.
   - Middle posts deliver concrete insights, examples, or narrative steps.
   - Final post summarizes the takeaway and asks an engaging question.
   - Each individual part in "threadParts" MUST be strictly under ${partLimit} characters! Also join the full thread with double newlines in "reply".`;
    } else {
      stanceGuidance = `2. POST ARCHITECTURE & FRAMEWORK: AUTHENTIC & COMPELLING
   - Deliver engaging storytelling, relatable insights, and a clear call-to-action.`;
    }
  } else if (stance === 'negative') {
    stanceGuidance = `2. REPLY STANCE / ATTITUDE: NEGATIVE / CRITICAL / FIRM
   - You MUST adopt a critical, firm, disagreeing, or boundary-setting stance.
   - Politely disagree, correct a misconception, decline an offer, or firmly state boundaries.
   - Do NOT give enthusiastic agreement or unearned praise. Maintain professional composure on Instagram while firmly standing your ground.`;
  } else if (stance === 'neutral') {
    stanceGuidance = `2. REPLY STANCE / ATTITUDE: NEUTRAL / OBJECTIVE
   - You MUST adopt an objective, balanced, calm, and matter-of-fact stance.
   - State facts, provide straightforward information, or offer a balanced view without emotional hype or negativity.
   - Be polite, grounded, and concise.`;
  } else {
    stanceGuidance = `2. REPLY STANCE / ATTITUDE: POSITIVE / SUPPORTIVE
   - You MUST adopt a warm, enthusiastic, supportive, and appreciative stance.
   - Encourage the conversation, share good vibes, agree with or praise the positive aspects, and warmly engage.`;
  }

  let visualRequirement = '';
  if (postVisuals && postVisuals.description) {
    visualRequirement = `3. VISUAL AWARENESS & GROUNDING:
   - The post shows: "${postVisuals.description}".
   - Thoughtfully reference what is actually shown in the image or video (e.g., the scene, lighting, mood, subject) so the reply is grounded in visual reality.`;
  }

  return `${platformIntro}
${platformGoal}

### OBJECTIVE: ${isPostDraft ? 'DRAFT A NEW POST (NOT A REPLY)' : (isNewMessage ? 'DRAFT A NEW MESSAGE (NOT A REPLY)' : 'ENGAGE / REPLY')}

### INTERACTION CONTEXT:
- Context Type: ${isPostDraft ? 'Original Post Drafting (new standalone post)' : (isNewMessage ? 'New Outgoing Message Drafting (starting a new message, not a reply)' : (isStoryReply ? 'Instagram Story Reply (via Direct Message)' : (isDmReply ? 'Direct Message (private chat reply)' : 'Public Post Comment')))}
- ${isAuthoringNew ? 'Style / Framework' : 'Reply Stance / Framework'}: ${stance.toUpperCase()} (${stance === 'hook' ? 'Viral / Scroll-Stopping Hook' : (stance === 'insights' ? 'Actionable Takeaways' : (stance === 'hot_take' ? 'Bold Contrarian View' : (stance === 'negative' ? 'Critical / Firm / Boundary' : (stance === 'neutral' ? 'Neutral / Balanced / Objective' : 'Positive / Supportive / Warm'))))})
${roleHeader}${!isAuthoringNew && postAuthor ? `- Post Author: @${postAuthor}\n` : ''}${!isAuthoringNew && author && author !== postAuthor ? `- Commenter: @${author}\n` : ''}${isNewMessage && author ? `- Recipient: ${author}\n` : ''}
${visualContextBlock}
${postCaption && !isPostDraft ? `### ${isNewMessage ? 'SUBJECT / SURROUNDING CONTEXT' : 'ORIGINAL POST CAPTION & TOPIC'}:
"""
${postCaption}
"""
` : ''}
${incomingSection}

${userDraftHint ? `### IMPORTANT USER DRAFT HINT:
The user already typed this initial draft or instruction into the ${isAuthoringNew ? 'composer' : 'reply box'}:
"""
${userDraftHint}
"""
You MUST prioritize and incorporate the user's draft intent directly into your ${isPostDraft ? 'new post' : (isNewMessage ? 'new message' : 'reply')}! ${isAuthoringNew ? 'Expand and polish the user\'s own draft as original authored text — do NOT reply to it.' : 'Treat this draft as direction/inspiration for the response.'}
` : ''}
${voiceMimicryBlock}${personaBlock}${knowledgeBlock}### CRITICAL CONTEXT & STYLE REQUIREMENTS:
${engagementRequirement}
${stanceGuidance}
${visualRequirement ? visualRequirement + '\n' : ''}4. ${isAuthoringNew ? 'AUTHENTICITY & CLARITY' : 'DEEP POST RELEVANCE'}:
${isAuthoringNew
  ? '   - Write directly from the user\'s own first-person perspective as the author/sender.\n   - Do NOT invent a previous message or pretend you are replying to someone.'
  : (postCaption ? `   - Specifically connect your reply to the topics, locations, questions, or themes in the Post Caption above.
   - Do NOT generate generic filler like "Nice post!" or "Great shot!".
   - Ground the reply in the specific details provided.` : '   - Ensure your reply directly engages with the specific subject matter.')}
5. TONE & VOCABULARY:
   - Style: ${getToneInstruction(tone)}
   - Emojis: ${includeEmojis ? 'Include natural, tasteful social-media style emojis' : 'Do NOT use emojis'}.
${customInstructions ? `   - Custom Rule: ${customInstructions}\n` : ''}${variationIndex > 0 ? `   - Variation #${variationIndex + 1}: Make this variation noticeably distinct in phrasing and perspective from previous drafts.\n` : ''}   - Length: ${platformLengthConstraint}
   - Avoid generic AI-sounding phrases, cliches, or corporate buzzwords.
6. LANGUAGE PREFERENCE:
${getLanguageInstruction(replyLanguage)}

7. MULTI-TONE BUNDLING FOR INSTANT SWITCHING:
${multiToneInstruction || '   - None required for this variation.'}${spamShieldInstruction}
### OUTPUT FORMAT:
You MUST respond with valid JSON matching this exact structure:
{
  "sentiment": "positive" | "neutral" | "negative" | "question" | "praise" | "complaint",
  "sentimentLabel": "Friendly & Positive" (short 2-4 word summary with sentiment emoji),
  "topics": ["Key Topic 1", "Key Topic 2"],
  "visualAnalysis": "Brief 1-sentence description of what you see in the post image/visuals (subjects, setting, attire, colors, mood). If no visual or image is provided or visible, leave this as an empty string \"\" without apologizing or explaining.",
  "incomingTranslation": "If the incoming comment/post is NOT in English, provide a natural English translation here so the user understands it; if already in English, leave as empty string \"\"",
  "replyTranslation": "If your drafted text is NOT in English, provide a natural English translation of your drafted text here so the user can verify its exact meaning before sending; if already in English, leave as empty string \"\""${spamShieldSchema},
  "reply": "${isPostDraft ? 'Your newly drafted standalone post text here' : (isNewMessage ? 'Your newly drafted outgoing message text here' : 'Your drafted reply text here')}${platform === 'x' ? ' strictly under 280 characters' : ''} in ${primaryTone} style"${threadSchema}${multiToneSchema}
}
Only output the JSON object. Do not include markdown code block backticks if possible.`;
}

/**
 * Resolves the effective Persona profile based on user selection or platform auto-match
 */
function resolveEffectivePersona(activePersona = 'auto', platform = 'instagram') {
  const personaKey = (!activePersona || activePersona === 'auto')
    ? (platform === 'github' ? 'maintainer'
      : (platform === 'google_play' || platform === 'meta_business') ? 'support'
        : (platform === 'linkedin' || platform === 'email' || platform === 'community') ? 'founder'
          : 'creator')
    : activePersona;

  switch (personaKey) {
    case 'founder':
      return {
        id: 'founder',
        label: 'Founder / Thought Leader',
        instruction: 'Speak as an insightful founder, executive, and industry thought leader. Emphasize strategic clarity, first-principles thinking, high-signal takeaways, and authentic professional authority.'
      };
    case 'maintainer':
      return {
        id: 'maintainer',
        label: 'Open-Source Maintainer / Engineer',
        instruction: 'Speak as a pragmatic, collaborative software engineer and open-source maintainer. Focus on technical accuracy, reproducible details, clean Markdown formatting, and constructive developer camaraderie.'
      };
    case 'support':
      return {
        id: 'support',
        label: 'Customer Support & Success Lead',
        instruction: 'Speak as an empathetic, solution-oriented customer support and product success lead. Acknowledge user feedback warmly, de-escalate frustration, and provide clear, reassuring next steps.'
      };
    case 'creator':
    default:
      return {
        id: 'creator',
        label: 'Creator Casual & Authentic',
        instruction: 'Speak as an approachable, charismatic content creator engaging directly with your community. Keep the vibe relatable, human, conversational, and high-engagement.'
      };
  }
}

/**
 * Parses the user's Knowledge Base text for `/slash` macros and factual grounding lines
 */
function resolveKnowledgeAndMacros(knowledgeBase = '', userDraftHint = '', incomingText = '') {
  if (!knowledgeBase || typeof knowledgeBase !== 'string' || !knowledgeBase.trim()) {
    return { expandedMacros: [], facts: [], cleanedHint: userDraftHint || '' };
  }

  const lines = knowledgeBase.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const macros = [];
  const facts = [];

  for (const line of lines) {
    const macroMatch = line.match(/^(\/[a-zA-Z0-9_-]+)\s*(?:=|:|->|-)\s*(.+)$/);
    if (macroMatch) {
      macros.push({ trigger: macroMatch[1].toLowerCase(), expansion: macroMatch[2].trim() });
    } else {
      facts.push(line);
    }
  }

  const combinedInput = `${userDraftHint || ''} ${incomingText || ''}`.toLowerCase();
  const expandedMacros = macros.filter(m => combinedInput.includes(m.trigger));

  return {
    expandedMacros,
    facts,
    macros
  };
}

/**
 * Builds the tone style instruction string for AI prompt
 */
function getToneInstruction(tone) {
  const t = (tone || 'friendly').toLowerCase();
  switch (t) {
    case 'sexy':
      return 'SEXY & SENSUAL: Sultry, confident, sensual charm, bold magnetic allure, and uninhibited charisma. Warm, intoxicating, and tasteful while turning up the heat.';
    case 'seductive':
      return 'SEDUCTIVE & TANTALIZING: Hypnotic, irresistible charm, slow-burn mystery, smooth and whisper-soft temptation. Leaves them wanting more.';
    case 'flirting':
    case 'flirty':
      return 'FLIRTING & CHARMING: Playful romantic banter, cute teasing, charming compliments, magnetic spark, and witty chemistry. Heart-fluttering and fun.';
    case 'alluring':
      return 'ALLURING & ENCHANTING: Sophisticated elegance, graceful fascination, captivating mystery, poetically mesmerizing compliments, and irresistible poise.';
    case 'mean':
      return 'MEAN & HAUGHTY: Unapologetic bad-bitch energy, condescending side-eye, cutting deadpan shade, elite snark, and deliciously icy dismissiveness. Hilariously ruthless without violating safety guidelines.';
    case 'evil':
    case 'villain':
      return 'EVIL & VILLAIN ERA: Deliciously wicked mastermind energy, dramatic theatrical flair, nefarious chuckle (muahaha), cunning schemes, dark comedic sarcasm, and unapologetic chaos.';
    case 'playful':
    case 'naughty':
      return 'PLAYFUL & CHEEKY / NAUGHTY: Mischievous charm, witty banter, playful teasing, subtle innuendo or cheeky wink-and-nudge humor. Fun, magnetic, and socially savvy without violating platform safety.';
    case 'savage':
    case 'roast':
      return 'SAVAGE & ROAST: Sharp comedic wit, hilarious burn, deadpan sarcasm, bold clapback (in the viral style of Wendy\'s Twitter or comedy roast). Witty and entertaining without being hateful or abusive.';
    case 'humorous':
    case 'funny':
      return 'FUNNY & WITTY: Relatable comedy, comedic punchlines, situational irony, punchy meme-like humor, laugh-out-loud amusement.';
    case 'geek':
    case 'nerd':
      return 'GEEK & TECH: Analytical curiosity, smart tech/pop-culture/gaming references, nerd pride, clever specs or lore breakdown.';
    case 'spicy':
      return 'SPICY & BOLD: Confident, fiery attitude, unapologetic bold energy, feisty punch, and magnetic charisma.';
    case 'enthusiastic':
      return 'HYPED & ENTHUSIASTIC: High energy, pumped, celebratory excitement, hype-person energy.';
    case 'professional':
      return 'PROFESSIONAL & POLISHED: Courteous, articulate, business-savvy, respectful, and reliable.';
    case 'empathetic':
      return 'EMPATHETIC & CARING: Deeply warm, understanding, emotionally supportive, heartfelt compassion.';
    case 'concise':
      return 'SHORT & SWEET: Ultra punchy (under 12 words), straight to the point, minimal filler.';
    case 'friendly':
    default:
      return 'FRIENDLY & CASUAL: Warm, approachable, authentic everyday Instagram conversation.';
  }
}

/**
 * Builds the language instruction string for AI prompt
 */
function getLanguageInstruction(lang) {
  if (!lang || lang === 'auto') {
    return `   - STRICT CONTEXT LANGUAGE MATCHING (Auto-Detect):
   - You MUST detect the primary language of the incoming comment or message (or post caption if writing a top-level post comment).
   - Write your ENTIRE reply in the EXACT SAME LANGUAGE and script as the context (e.g. if Japanese, reply in natural Japanese; if Traditional Chinese, reply in Traditional Chinese; if Spanish, reply in Spanish; if English, reply in English).
   - NEVER default or translate to English unless the context itself is in English!`;
  }
  const langNames = {
    'en': 'English',
    'ja': 'Japanese (日本語)',
    'zh-TW': 'Traditional Chinese (繁體中文)',
    'zh-CN': 'Simplified Chinese (简体中文)',
    'es': 'Spanish (Español)',
    'fr': 'French (Français)',
    'de': 'German (Deutsch)',
    'ko': 'Korean (한국어)',
    'pt': 'Portuguese (Português)',
    'it': 'Italian (Italiano)'
  };
  const target = langNames[lang] || lang;
  return `   - FORCED LANGUAGE: You MUST write your entire reply in ${target}, regardless of the language of the incoming context.`;
}

/**
 * Safely parses the AI's output into structured reply & sentiment fields
 */
function parseAIResponse(rawText) {
  try {
    let clean = rawText.trim();
    // Remove markdown ```json ... ``` wrapper if present
    if (clean.startsWith('```')) {
      clean = clean.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '').trim();
    }
    // Extract substring between first { and last } if preamble exists
    const firstBrace = clean.indexOf('{');
    const lastBrace = clean.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      clean = clean.slice(firstBrace, lastBrace + 1);
    }
    const json = JSON.parse(clean);
    const rawDrafts = (json.toneDrafts && typeof json.toneDrafts === 'object') ? json.toneDrafts : {};
    const normalizedDrafts = {};
    for (const [k, v] of Object.entries(rawDrafts)) {
      if (typeof v === 'string' && v.trim()) {
        normalizedDrafts[normalizeToneName(k)] = v.trim();
      }
    }
    const isSpam = Boolean(json.isSpamOrTroll);
    const spamReason = typeof json.spamReason === 'string' ? json.spamReason.trim() : '';
    const recommendedAction = typeof json.recommendedAction === 'string' ? json.recommendedAction.trim() : 'none';
    const incomingTranslation = typeof json.incomingTranslation === 'string' ? json.incomingTranslation.trim() : '';
    const replyTranslation = typeof json.replyTranslation === 'string' ? json.replyTranslation.trim() : '';
    const threadParts = Array.isArray(json.threadParts)
      ? json.threadParts.map(p => String(p || '').trim()).filter(Boolean)
      : [];

    return {
      sentiment: json.sentiment || 'neutral',
      sentimentLabel: isSpam ? `🚨 Flagged (${spamReason ? spamReason.slice(0, 20) : 'Spam'})` : (json.sentimentLabel || formatSentimentLabel(json.sentiment)),
      topics: Array.isArray(json.topics) ? json.topics : [],
      visualAnalysis: json.visualAnalysis || '',
      incomingTranslation,
      replyTranslation,
      threadParts,
      isSpamOrTroll: isSpam,
      spamReason,
      recommendedAction,
      reply: json.reply || (threadParts.length > 0 ? threadParts.join('\n\n') : clean),
      toneDrafts: normalizedDrafts
    };
  } catch (err) {
    console.warn('[InstaReply AI] Could not parse strict JSON, falling back to regex extraction:', err);
    // Fallback extraction
    return {
      sentiment: 'neutral',
      sentimentLabel: '✨ Analyzed',
      topics: [],
      visualAnalysis: '',
      incomingTranslation: '',
      replyTranslation: '',
      threadParts: [],
      isSpamOrTroll: false,
      spamReason: '',
      recommendedAction: 'none',
      reply: rawText.replace(/\{[\s\S]*"reply"\s*:\s*"([^"]+)"[\s\S]*\}/, '$1').trim(),
      toneDrafts: {}
    };
  }
}

function formatSentimentLabel(sentiment) {
  switch (sentiment?.toLowerCase()) {
    case 'positive':
    case 'praise':
      return '🟢 Positive / Praise';
    case 'question':
      return '🟡 Inquiring / Question';
    case 'negative':
    case 'complaint':
      return '🔴 Critical / Issue';
    default:
      return '⚪ Neutral';
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DEFAULT_CONFIG,
    VISION_MODEL_PATTERNS,
    isKnownVisionModel,
    isModelVisionSupported,
    isVisionRejectionError,
    checkOllamaVisionCapability,
    normalizeToneName,
    getBundledTonesFor,
    getSwReplyCacheKey,
    clearSwReplyCache,
    enforcePlatformLengthLimit,
    resolveEffectivePersona,
    resolveKnowledgeAndMacros,
    buildStructuredPrompt,
    parseAIResponse
  };
}
