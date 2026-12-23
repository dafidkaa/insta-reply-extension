# InstaReply extension audit

The baseline is Fung Lam's [InstaReply AI](https://github.com/seventhmoon/insta-reply-extension) 1.4.4 at 8c1ae58. Keep LICENSE, LICENSE.md and package.json attribution. The package declares GPL-3.0-or-later. The Chrome Web Store listing refers to the upstream build. Load this fork unpacked to use its changes.

## Execution and data flow

- manifest.json loads a Manifest V3 module worker, a shared popup/side panel, a page-world bridge at document start on selected sites and isolated scripts plus CSS at idle. There is no npm runtime dependency or bundled third-party SDK in the baseline. Chrome APIs, network providers and site markup are runtime dependencies. The screenshot generator and shell packaging script are build utilities. The original CI targets main and runs the Node harness. Release automation builds ZIPs on tags or manual dispatch.
- content/utils/adapter-utils.js handles escaping, mentions and DOM deduplication. content/adapters/platform-detector.js maintains the registry and metadata. Most adapters implement domain detection, composer and toolbar lookup, context extraction and text insertion. Fallback host checks include substring matches. Treat detection as a UI heuristic only.
- content/content.js contains Instagram post, comment, reel, DM and story extraction, DOM observers, SPA navigation hooks, shortcut buttons, keyboard and context-menu handlers, card lifecycle, generation, cache and insertion. popup/popup.js manages settings, provider tests, a visible-page triage queue, live generation and history. Insertion changes the active field. It supplies no publishing receipt.
- background/service-worker.js handles context menu routing, launch mode, settings, prompt construction, model discovery, retries, media retrieval, response parsing, tone variants, spam analysis and history. It supports browser Prompt API by default, Gemini, Groq, OpenRouter, custom OpenAI-compatible servers and local OpenAI-compatible or native Ollama routes. content/page-bridge.js provides an alternative browser-model path and frame capture. The window message token is visible to page JavaScript. Keep secrets and dashboard knowledge out of that channel.

## Existing page adapters

| Surface | Scope |
| --- | --- |
| Instagram | Built into content.js, including dedicated post and thread targeting |
| X / Twitter, Threads | DOM reply composers, default limits 280 and 500 |
| LinkedIn, Facebook, Meta Business Suite | Separate adapters for feeds and messaging contexts |
| YouTube and Studio, Reddit | Comment and discussion composers |
| Community | Product Hunt and Substack. Hacker News parsing remains in source for compatibility, but injection and context-menu fallback are disabled on news.ycombinator.com |
| GitHub, Google Play | Discussions, issues and review replies, with a 350-character Play limit |
| Email | Gmail and Outlook |
| Generic | Editable fields, selection and surrounding page context. No dedicated TikTok, Pinterest or Bluesky connector |

These are page interactions. They do not authenticate social accounts, ingest official feeds, measure reach, schedule posts or discover conversations while the browser is closed. Selectors can drift. No live platform was tested.

## Privacy and permission boundaries

InstaReply still has one effective configuration per browser profile. Non-key preferences including knowledge, instructions and voice examples can sync through Chrome. The worker stores keys and up to 30 generated history items locally. Local storage is not a vault. Popup context and worker cache use session storage. The content script also has a page-local cache. Cache keys use a text prefix and persona. Neither accounts nor independent brands are isolation keys. Never copy multiple brands into this configuration. Keep ReplyDesk records in its separate local store. The [new local handoff](BRIDGE.md) uses explicit account and brand selection, short-lived authorization and a preview of the selected text. Legacy caches and personas remain separate.

This branch restricts local storage to trusted extension contexts and strips provider keys from content-script configuration. Only the extension popup/side panel can use privileged settings, history or provider testing messages. The manifest excludes both dashboard loopback names on port 8765 and Hacker News from script injection. The menu handler rejects those URLs before fallback. Only the page bridge remains web accessible. The ZIP script packages runtime directories and the license to avoid accidentally including the companion app or its files.

The previous two static rules removed Origin broadly on loopback. A session rule now matches this extension's own HTTP loopback XHR to standard model paths only. Custom proxies using a path prefix may require their own CORS configuration. Keep ordinary server authentication and origin checks in place.

Remaining access includes storage for settings, sidePanel and contextMenus for the UI, declarativeNetRequest for local inference compatibility, explicit provider and loopback hosts for model calls and optional HTTPS for custom endpoints. The generic context menu and keyboard shortcut still require broad HTTP and HTTPS content matching in this implementation. A future opt-in per-site script registration flow should precede removing those matches. Restrict site access in Chrome when using sensitive sites. A custom dashboard domain or different port needs its own exclusion.

Review drafts before insertion. After a generation, the legacy card can prefetch alternate stances and visible comments. Opening a side panel with previous context can generate again. A cloud provider may therefore receive additional text or incur charges. Use an isolated extension profile and local model. Treat page text and images as untrusted. Do not route dashboard credentials through DOM, page messages or sync.

## Reproducing checks

Set CHROME_BIN to a Chromium executable and run npm test at repository root. The test runner creates and cleans up a temporary profile. The browser fixture blocks remote images and connections and mocks extension APIs and model output. Without a configured browser or the macOS default path, the harness skips that browser case. Many baseline tests inspect source strings or duplicate small helpers. They complement real browser checks.

On Windows the original quick-reply assertion failed on CRLF. Normalizing the assertion preserves its check. The fixture now pins its base URL before changing browser history. The revised suite passed 138 checks with Chromium including the browser case. A separate intercepted HTTP run passed 28 fixture assertions. An unpacked extension in a fresh Chromium profile loaded the popup and worker, skipped the bridge on both dashboard URLs and a mocked Hacker News page, and retained it on a control loopback page. A temporary loopback HTTP echo server verified that an ordinary page POST retained Origin, the worker POST to /api/chat omitted it and the worker POST to /api/brands retained it. No provider or social account was used.
