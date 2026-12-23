# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## Unreleased on codex/multibrand

- Added a provider and model switcher to the dashboard and MCP. Codex and Claude Code can draft on request with per-request confirmation. Automatic drafting remains local. The picker shows sign-in help and supports a fictional test before saving.

- Added local Basalt drafting, a persistent workspace AI default and per-brand provider choices for replies and planned posts. Existing saved Ollama models keep their provider.

- Added a searchable user guide with copyable Codex prompts, an optional ReplyDesk skill and a local MCP diagnostic.

- Added the Today review queue, account goals, duplicate approval protection, related conversations, lead suggestions and weekly original post drafts.
- Added editable website or pasted-text onboarding and opt-in SearXNG and public Bluesky author monitoring with a separate background worker.
- Added local feedback and outcome-based ranking, learned writing guidance, pause, reset and restore. Added four read-only MCP tools.

- Added the desktop launcher, single-use sign-in links, shorter brand setup, a mobile menu and direct reply approval.
- Consolidated social accounts, browser pairing, local model tests, MCP verification and optional Codex setup in Connections.
- Added Postiz key verification, optional Windows credential protection, verified channel import and per-platform account filtering.
- Updated local drafting for new brands with no product or FAQ facts and added tests for unsupported service claims.

- Added expiring browser grants, selected-text review, personalized ranking, daily actions, rising topics and GPU-aware drafting.
- Added authorized Scrapier export imports, opt-in local folder checks, bounded manual REST searches, public YouTube comment support and opt-in hourly local drafts.
- Added confirmed Postiz draft handoff, CSV attribution by tracked link, account reporting, stale edit protection and private HTTPS preflight.


- Added ReplyDesk with independent brand profiles, scored inbox, local Ollama drafts, human approval, pipeline, calendar, analytics, REST and optional MCP.
- Added Ask HN research, experimental channel and newsletter feeds, SQLite backups and Windows startup options.
- Restricted extension model rules, credential access, packaging and script injection. Fixed Windows and Chromium fixture checks. See docs/EXTENSION.md for remaining limitations.

## [1.4.4] - 2026-11-30

### Added
- **Universal Right-Click Refine & Reply**: Added Chrome context menu (`✨ InstaReply AI`) with whole-page semantic reader fallback so users can refine drafts or generate replies on any website.
- **Persistent Side Panel & Inbox Zero Triage Queue**: Dock InstaReply AI in Chrome's Side Panel and scan/step through visible unanswered comments, reviews, and threads side-by-side.
- **Knowledge Base, Multi-Persona Profiles & `/slash` Macros**: Auto-switch or select personas (`Creator`, `Founder`, `Maintainer`, `Support`), ground replies with verified FAQs, and expand `/slash` snippet macros.
- **Bilingual Preview, Thread Composer & New Adapters**: Added translation verification previews, numbered multi-part thread generation, and dedicated adapters for Reddit, Email (Gmail/Outlook), and Community forums (Hacker News, Product Hunt, Substack).

### Fixed & Hardened
- **New Post & New Message Drafting**: Fixed `openAssistantCard`, `determineReplyRelationship`, `generateQuickReply`, `EmailAdapter`, `GenericPageAdapter`, and `buildStructuredPrompt` so drafting a new post or new outgoing message never falls back to reply phrasing.
- **Security & Memory Lifecycle**: Escaped dynamic `innerHTML` fields, enforced pre-handshake bridge token checks, moved Gemini test-connection auth to `x-goog-api-key` headers, cleaned up card event listeners via `AbortController`, and isolated reply caches by persona/platform with automatic invalidation on config save.
- **Manifest V3 Polish**: Converted remaining `.then()` chains to `async`/`await`, added context-menu fallback action badge feedback, and generated five `1280×800` Chrome Web Store screenshots.

---

## [1.4.3] - 2026-10-17

### Security
- **Scoped Host Permissions**: Hardened `host_permissions` to trusted endpoints (`generativelanguage.googleapis.com`, `api.groq.com`, `openrouter.ai`) and added dynamic `optional_host_permissions` for custom user endpoints.
- **Local Credential Storage**: Segregated sensitive API keys into `chrome.storage.local` with automatic migration to prevent plain-text profile synchronization.
- **Header-Based Authentication**: Migrated Gemini API authentication to standard `x-goog-api-key` request headers, removing API keys from query strings and network logs.
- **Prompt API Bridge Handshake**: Protected `window.postMessage` bridge communication with a randomized session handshake token (`BRIDGE_AUTH_TOKEN`).

### Performance & Reliability
- **DOM Selector Optimization**: Replaced greedy universal `span` queries in comment action scanner with targeted selector lookups to eliminate scroll stutters.
- **Transient Error Resilience**: Added exponential backoff retry logic (`fetchWithRetry`) for API calls encountering HTTP 429 rate limits and 5xx gateway errors.
- **Session Caching**: Cached prompt responses in `chrome.storage.session` to reduce redundant network round trips during active browsing sessions.

### Added
- **Reply History Tab**: Added dedicated History tab in settings popup with 1-click clipboard copy for previous drafts.
- **Internationalization (i18n)**: Added foundational `_locales/en/messages.json` manifest support.

---

## [1.4.2] - 2026-10-11

### Added
- Chrome Web Store official release links and badges.
- Automated validation tests for Manifest V3 length constraints and formatting.

### Changed
- License updated from MIT to GNU General Public License v3.0 (GPLv3).
- Improved rich-text `contenteditable` insertion across React, Lexical, and Draft.js inputs.

---

## [1.4.1] - 2026-10-10

### Added
- Post drafting detection: Standalone composers classified as new post drafts.
- In-page prompt framework adjustments for fresh post generation vs reply drafting.

### Fixed
- Fixed selector query edge-cases in dynamic toolbar discovery.
- Resolved input boundary spacing on compact message composer fields.

---

## [1.4.0] - 2026-10-09

### Added
- **Multi-Platform Support**: Injected contextual AI assistance across:
  - Meta Threads (`threads.net`, `threads.com`)
  - X / Twitter (`x.com`, `twitter.com`)
  - LinkedIn (`linkedin.com` feed, comments, and InMail)
  - Facebook (`facebook.com`)
  - Meta Business Suite (`business.facebook.com`)
- **Strict Character Limit Enforcement**:
  - 280-character boundary enforcement and badge indicators for X / Twitter.
  - 500-character boundary limits for Meta Threads.
- **Store Graphics & Promo Media**: High-res promotional marquee banner and promotional tiles.

---

## [1.3.0] - 2026-10-06

### Added
- **1-Click Quick Reply**: Press <kbd>Alt</kbd>+<kbd>Q</kbd> (or <kbd>Option</kbd>+<kbd>Q</kbd> on Mac) to insert AI reply directly into target field with zero popup dialog.
- **In-Flight Locking**: Added mutex locks preventing duplicate concurrent API calls during generation.
- **Comment Button Display Modes**: Added *Auto*, *Standard*, and *Icon-Only* compact button modes.

---

## [1.2.0] - 2026-10-04

### Added
- **Resizable UI**: In-page assistant card and popup can be freely resized with boundary math clamping and persistence.
- **Desktop Tone Navigation**: Desktop chevrons, mouse wheel horizontal scroll, grab-to-drag, and grid view toggles.
- **GitHub Sponsors Integration**: Added community sponsorship links and funding configurations.

---

## [1.1.0] - 2026-10-02

### Added
- **Voice Mimicry Prompting**: Added `myVoiceSamples` few-shot training support to match user's personal writing voice.
- **Anti-Troll Shield**: Automatic comment classification for spam, harassment, and bad-faith comments.
- **Draggable & Minimized Card**: In-page assistant can be dragged across viewport and minimized.
- **LRU Response Caching**: Background service worker LRU cache for tone and stance replies.
- **Extended Tone Styles**: Added Flirting, Seductive, Evil, Mean, and Spicy presets.

---

## [1.0.0] - 2026-09-28

### Added
- Initial release of **InstaReply AI**.
- Support for Instagram Comments, Reels, Direct Messages (fullscreen & PIP), and Stories.
- Story auto-pause during drafting and slide isolation.
- Multi-provider support: Google Gemini, Groq Cloud, OpenRouter, Custom OpenAI, and Local LLMs (Ollama / LM Studio).
- Stance controls (Positive, Neutral, Negative) and 10 base tone presets.
- 10+ language translations.
- Manifest V3 architecture with direct client-to-API communication.
