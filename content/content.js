// InstaReply AI - Content Script for Instagram Comments & Direct Messages

(function () {
  'use strict';

  // State
  let activeCard = null;
  let cardAbortController = null;
  let activeInputTarget = null;
  let lastContextMenuTarget = null;
  let currentTone = 'friendly';
  let currentStance = 'positive';
  let currentLanguage = 'auto';
  let currentPersona = 'auto';
  let currentVariation = 0;
  let triageCandidateNodes = [];
  let lastContextData = null;
  let lastActiveCommentContext = null;
  let cachedConfig = null;
  let isQuickReplyActive = false;

  // In-memory predictive cache for instant comment replies
  const replyCache = new Map();
  let prefetchTimer = null;
  let stancePrefetchTimer = null;
  let currentGenerationId = 0;
  let activeGenerationContext = null;
  const BRIDGE_AUTH_TOKEN = 'ir_' + Math.random().toString(36).substring(2) + Date.now().toString(36);

  function setReplyCacheEntry(key, value) {
    if (replyCache.size >= 250) {
      const oldestKey = replyCache.keys().next().value;
      if (oldestKey) replyCache.delete(oldestKey);
    }
    replyCache.set(key, value);
  }

  /**
   * Generates a unique post identifier (shortcode or unique caption snippet)
   * to strictly scope cached replies and pre-fetches to the current post
   */
  function extractPostIdentifier(container, postAuthor = '', postCaption = '') {
    const bannedCodes = new Set(['videos', 'audio', 'reels', 'reel', 'explore', 'direct', 'stories', 'create', 'tv']);

    // 1. Direct page route on dedicated /p/, /reel/, or /reels/ URL (authoritative)
    const path = window.location.pathname;
    const pathMatch = path.match(/\/(p|reel|reels)\/([A-Za-z0-9_-]+)/);
    if (pathMatch && pathMatch[2] && !bannedCodes.has(pathMatch[2].toLowerCase())) {
      return pathMatch[2];
    }

    // 2. Feed post, active reel, or modal post link
    const searchRoots = [container];
    try {
      const activeReel = findActiveReelContainer();
      if (activeReel && !searchRoots.includes(activeReel)) searchRoots.push(activeReel);
    } catch (_) { }

    for (const root of searchRoots) {
      if (!root) continue;
      const links = root.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        const match = href.match(/\/(p|reel|reels)\/([A-Za-z0-9_-]+)/);
        if (match && match[2] && !bannedCodes.has(match[2].toLowerCase())) {
          return match[2];
        }
      }
    }

    const cleanCap = (postCaption || '').replace(/\[Author Comment #[0-9]+\]:?/g, '').trim().slice(0, 40);
    return `${postAuthor || 'reel'}_${cleanCap}`;
  }

  /**
   * Helper to check if current page is a dedicated post or reel URL:
   * Matches /p/<id>/, /reel/<id>/, /reels/<id>/, and /<username>/p/<id>/, /<username>/reel/<id>/
   */
  function isDedicatedPostOrReelRoute() {
    const path = window.location.pathname;
    const match = path.match(/\/(p|reel|reels)\/([A-Za-z0-9_-]+)/);
    const bannedCodes = new Set(['videos', 'audio', 'reels', 'reel', 'explore', 'direct', 'stories', 'create', 'tv']);
    return Boolean(match && match[2] && !bannedCodes.has(match[2].toLowerCase()));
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
   * Determines the exact cluster of alternative tones bundled with this primary tone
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

  function getReplyCacheKey(postId, postAuthor, incomingAuthor, incomingText, stance, tone, language, persona = 'auto') {
    const textSnippet = (incomingText || '').trim().toLowerCase().slice(0, 80);
    const cleanTone = normalizeToneName(tone);
    const cleanStance = (stance || 'positive').toLowerCase().trim();
    const cleanLang = (language || 'auto').toLowerCase().trim();
    const cleanPostId = (postId || 'post').trim();
    const cleanPostAuthor = (postAuthor || '').toLowerCase().trim();
    const cleanInAuthor = (incomingAuthor || '').toLowerCase().trim();
    const cleanPersona = (persona || 'auto').toLowerCase().trim();
    return `${cleanPostId}|${cleanPostAuthor}|${cleanInAuthor}|${textSnippet}|${cleanStance}|${cleanTone}|${cleanLang}|${cleanPersona}`;
  }

  const SPARKLE_SVG = `
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 2L14.39 8.26L21 9.27L16.2 13.97L17.5 20.5L12 17.27L6.5 20.5L7.8 13.97L3 9.27L9.61 8.26L12 2Z" fill="white"/>
      <circle cx="19" cy="5" r="2" fill="#FFE082"/>
    </svg>
  `;

  // Initialize observer on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init() {
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    setupGlobalClickListener();
    setupFocusListener();
    setupKeyboardShortcuts();

    // On generic websites, run in zero-clutter passive mode:
    // listen for right-click context menu & Alt+Q shortcut without running DOM observers
    if (activePlat === 'generic') {
      return;
    }

    ensurePageBridgeInjected();
    scanAndInjectShortcuts();
    setupMutationObserver();
    setupNavigationListener();

    // Staggered retries to guarantee button injection on cold direct post loads (React client hydration)
    [300, 800, 1500, 3000].forEach(delay => {
      setTimeout(scanAndInjectShortcuts, delay);
    });
  }

  /**
   * Listens for SPA route transitions (such as flipping Story slides or switching DM conversations)
   */
  function setupNavigationListener() {
    let lastUrl = window.location.href;
    const checkUrlChange = () => {
      const currentUrl = window.location.href;
      if (currentUrl !== lastUrl) {
        const wasInDm = lastUrl.includes('/direct');
        const nowInDm = currentUrl.includes('/direct');
        if (activeCard && (wasInDm || nowInDm)) {
          closeCard();
        }
        lastUrl = currentUrl;
        setTimeout(scanAndInjectShortcuts, 150);
        setTimeout(scanAndInjectShortcuts, 600);
      }
    };

    window.addEventListener('popstate', () => {
      const currentUrl = window.location.href;
      if (activeCard && (currentUrl.includes('/direct') || lastUrl.includes('/direct'))) {
        closeCard();
      }
      lastUrl = currentUrl;
      setTimeout(scanAndInjectShortcuts, 50);
      setTimeout(scanAndInjectShortcuts, 250);
    });
    setInterval(checkUrlChange, 1000);
  }

  /**
   * Listens for focus/interaction on inputs to immediately inject shortcuts if newly mounted
   */
  function setupFocusListener() {
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!el) return;
      if (
        (el.matches && el.matches('textarea, div[contenteditable="true"], div[role="textbox"], input')) &&
        !el.closest('.instareply-card-overlay') &&
        !el.closest('.instareply-card')
      ) {
        scanAndInjectShortcuts();
      }
    }, true);

    // Close any open split-chip micro menus when clicking outside
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.instareply-chip-group')) {
        document.querySelectorAll('.instareply-chip-menu:not(.hidden)').forEach(m => m.classList.add('hidden'));
      }
    });

    // Track right-clicked editable element for Universal Context Menu fallback
    document.addEventListener('contextmenu', (e) => {
      const el = e.target;
      if (!el) return;
      const editable = el.closest
        ? el.closest('textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), [contenteditable="true"], [role="textbox"]')
        : null;
      if (editable && !editable.closest('.instareply-card-overlay') && !editable.closest('.instareply-card')) {
        lastContextMenuTarget = editable;
      }
    }, true);
  }

  /**
   * Helper: Detect whether an input belongs to comment, story, or direct message
   */
  function detectContextType(inputEl) {
    if (!inputEl) return 'comment';
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';
    if (activePlat !== 'instagram') {
      return activePlat === 'meta_business' ? 'dm' : 'comment';
    }
    if (window.location.pathname.includes('/direct') || (inputEl.closest && inputEl.closest('.ig-dm-composer, div[role="main"] form[action=""]'))) {
      return 'dm';
    }
    const ariaLabel = (inputEl.getAttribute?.('aria-label') || '').toLowerCase();
    const placeholder = (inputEl.getAttribute?.('placeholder') || '').toLowerCase();
    const ariaPlaceholder = (inputEl.getAttribute?.('aria-placeholder') || '').toLowerCase();
    const isStory = window.location.pathname.includes('/stories') ||
      Boolean(inputEl.closest?.('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]')) ||
      ariaLabel.includes('reply to') ||
      placeholder.includes('reply to') ||
      ariaPlaceholder.includes('reply to') ||
      ariaLabel.includes('responder a') ||
      placeholder.includes('responder a');
    if (isStory) return 'story';
    return 'comment';
  }

  /**
   * Listens for Alt+Q / Option+Q keyboard shortcut to trigger instant 1-click Quick Reply
   */
  function setupKeyboardShortcuts() {
    window.addEventListener('keydown', async (e) => {
      // Trigger on Alt + Q (or Option + Q on macOS)
      if (e.altKey && (e.code === 'KeyQ' || e.key?.toLowerCase() === 'q' || e.key === 'œ')) {
        const config = await getConfig();
        if (config.enableQuickReply === false) return;

        // Find active element or visible input
        let targetInput = document.activeElement;
        const isEligibleInput = targetInput && (
          (typeof targetInput.matches === 'function' && targetInput.matches('textarea, div[contenteditable="true"], div[role="textbox"], input[type="text"]'))
        ) && !targetInput.closest('.instareply-card') && !targetInput.closest('.instareply-card-overlay');

        if (!isEligibleInput) {
          targetInput = document.querySelector(`
            form div[role="textbox"][contenteditable="true"],
            div[role="textbox"][contenteditable="true"],
            div[contenteditable="true"][aria-label*="comment" i],
            div[contenteditable="true"][data-lexical-editor="true"],
            .ig-dm-composer div[contenteditable="true"],
            form textarea,
            textarea
          `);
        }

        if (!targetInput) return;

        e.preventDefault();
        e.stopPropagation();

        const contextType = detectContextType(targetInput);
        const container = targetInput.closest('form') || targetInput.parentElement;
        const triggerBtn = container ? container.querySelector('.instareply-quick-reply-btn') : null;

        await generateQuickReply({
          targetInput,
          contextType,
          triggerBtn
        });
      }
    }, true);
  }

  /**
   * Authenticates with the MAIN world bridge (and injects script fallback only if Edge AI needs it)
   */
  function ensurePageBridgeInjected(forceScriptFallback = false) {
    window.postMessage({ type: 'INSTAREPLY_INIT_BRIDGE_AUTH', token: BRIDGE_AUTH_TOKEN }, '*');
    if (
      document.getElementById('instareply-page-bridge') ||
      window.__INSTAREPLY_BRIDGE_ACTIVE__ ||
      document.documentElement?.getAttribute('data-instareply-bridge') === 'ready' ||
      !forceScriptFallback
    ) {
      return;
    }
    try {
      const script = document.createElement('script');
      script.id = 'instareply-page-bridge';
      script.src = chrome.runtime.getURL('content/page-bridge.js');
      script.addEventListener('load', () => {
        window.postMessage({ type: 'INSTAREPLY_INIT_BRIDGE_AUTH', token: BRIDGE_AUTH_TOKEN }, '*');
      }, { once: true });
      (document.head || document.documentElement).appendChild(script);
      window.postMessage({ type: 'INSTAREPLY_INIT_BRIDGE_AUTH', token: BRIDGE_AUTH_TOKEN }, '*');
    } catch (_) { }
  }

  /**
   * Observe DOM mutations to catch dynamically loaded posts, modals, and DM threads
   */
  function setupMutationObserver() {
    let debounceTimer = null;
    const observer = new MutationObserver((mutations) => {
      let shouldScan = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          shouldScan = true;
          break;
        }
        if (mutation.removedNodes.length > 0) {
          for (let i = 0; i < mutation.removedNodes.length; i++) {
            const node = mutation.removedNodes[i];
            if (node.nodeType === 1 && (node.classList?.contains('instareply-shortcut-btn') || node.querySelector?.('.instareply-shortcut-btn'))) {
              shouldScan = true;
              break;
            }
          }
          if (shouldScan) break;
        }
      }
      if (shouldScan) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(scanAndInjectShortcuts, 100);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  /**
   * Scan for Instagram Comment, DM, and Story input fields
   */
  function scanAndInjectShortcuts() {
    // 0. Clean up any accidental duplicate buttons first
    pruneDuplicateShortcutButtons();

    const activePlatform = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : (window.location.hostname.includes('twitter.com') || window.location.hostname.includes('x.com') ? 'x' :
        window.location.hostname.includes('linkedin.com') ? 'linkedin' :
          window.location.hostname.includes('threads.net') ? 'threads' :
            window.location.hostname.includes('facebook.com') || window.location.hostname.includes('fb.com') ? 'facebook' : 'instagram');

    if (activePlatform === 'instagram') {
      // 1. Instagram Stories Reply Inputs
      const storyInputs = findStoryInputElements();
      storyInputs.forEach((el) => {
        if (
          el.closest('.instareply-card-overlay') ||
          el.closest('.instareply-card') ||
          el.classList.contains('instareply-textarea') ||
          el.id === 'instareply-output-text'
        ) {
          return;
        }
        injectShortcutButton(el, 'story');
      });

      // 2. Instagram Direct Message (DM) Composers
      const dmInputs = findDmInputElements();
      dmInputs.forEach((el) => {
        if (
          el.closest('.instareply-card-overlay') ||
          el.closest('.instareply-card') ||
          el.classList.contains('instareply-textarea') ||
          el.id === 'instareply-output-text'
        ) {
          return;
        }
        injectShortcutButton(el, 'dm');
      });

      // 3. Instagram Post & Modal Comment Inputs
      const commentCandidates = document.querySelectorAll(`
        form textarea,
        article textarea,
        main textarea,
        div[role="main"] textarea,
        section form textarea,
        form div[role="textbox"],
        form div[contenteditable="true"],
        article div[role="textbox"],
        article div[contenteditable="true"],
        main div[role="textbox"],
        div[role="main"] div[role="textbox"],
        .ig-post-card div[role="textbox"],
        .ig-post-card div[contenteditable="true"],
        textarea[aria-label*="comment" i],
        textarea[placeholder*="comment" i],
        textarea[aria-label*="留言" i],
        textarea[placeholder*="留言" i],
        textarea[aria-label*="評論" i],
        textarea[placeholder*="評論" i],
        textarea[aria-label*="评论" i],
        textarea[placeholder*="评论" i],
        textarea[aria-label*="コメント" i],
        textarea[placeholder*="コメント" i],
        textarea[aria-label*="coment" i],
        textarea[placeholder*="coment" i],
        div[role="textbox"][aria-label*="comment" i],
        div[role="textbox"][placeholder*="comment" i],
        div[role="textbox"][aria-placeholder*="comment" i],
        div[role="textbox"][aria-label*="留言" i],
        div[role="textbox"][aria-label*="評論" i],
        div[role="textbox"][aria-label*="评论" i],
        div[role="textbox"][aria-label*="コメント" i],
        div[role="textbox"][aria-label*="coment" i],
        div[contenteditable="true"][aria-label*="comment" i],
        div[contenteditable="true"][placeholder*="comment" i],
        div[contenteditable="true"][aria-placeholder*="comment" i],
        div[contenteditable="true"][aria-label*="留言" i],
        div[contenteditable="true"][aria-label*="評論" i],
        div[contenteditable="true"][aria-label*="评论" i],
        div[contenteditable="true"][aria-label*="コメント" i]
      `);

      commentCandidates.forEach((el) => {
        if (
          el.closest('.instareply-card-overlay') ||
          el.closest('.instareply-card') ||
          el.closest('header, nav, [role="navigation"]') ||
          el.classList.contains('instareply-textarea') ||
          el.id === 'instareply-output-text'
        ) {
          return;
        }

        const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
        const placeholder = (el.getAttribute('placeholder') || '').toLowerCase();
        const ariaPlaceholder = (el.getAttribute('aria-placeholder') || '').toLowerCase();

        // Strictly exclude Stories
        if (
          window.location.pathname.includes('/stories') ||
          el.closest('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]')
        ) {
          return;
        }

        // Exclude DM inputs
        if (
          ariaLabel.includes('message') ||
          placeholder.includes('message') ||
          ariaPlaceholder.includes('message') ||
          el.closest('.ig-dm-composer') ||
          (window.location.pathname.includes('/direct') && !el.closest('article, [role="article"]'))
        ) {
          return;
        }

        injectShortcutButton(el, 'comment');
      });

      // 5. Inline Comment "✨ AI Reply" buttons
      scanAndInjectCommentActionButtons();

      // 6. Inline DM Message "✨ AI Reply" chips
      scanAndInjectDmMessageReplyButtons();
      return;
    }

    // 4. Multi-Platform Composers via Unified PlatformRegistry / SocialPlatformDetector
    // Skip auto-injecting buttons on generic websites (triggered via right-click context menu or Alt+Q)
    if (activePlatform === 'generic') {
      return;
    }

    const activeAdapter = (typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
      ? SocialPlatformDetector.getAdapter(activePlatform)
      : null;

    if (activeAdapter && typeof activeAdapter.findComposerElements === 'function') {
      const defaultCtxType = activePlatform === 'meta_business' || activePlatform === 'email' ? 'dm' : 'comment';
      const platformInputs = activeAdapter.findComposerElements();
      platformInputs.forEach((el) => {
        if (
          el.closest('.instareply-card-overlay') ||
          el.closest('.instareply-card') ||
          el.classList.contains('instareply-textarea') ||
          el.id === 'instareply-output-text'
        ) return;

        // Fast-path: skip expensive full-DOM extractContext if shortcut button is already mounted in toolbar
        if (el.dataset.instareplyInjected === 'true' && typeof activeAdapter.findToolbarContainer === 'function') {
          const existingTb = activeAdapter.findToolbarContainer(el);
          if (existingTb && existingTb.querySelector('.instareply-shortcut-btn')) {
            return;
          }
        }

        const cachedCtxType = el.dataset.instareplyCtxType;
        const resolvedCtxType = cachedCtxType ||
          ((activeAdapter.extractContext ? activeAdapter.extractContext(el)?.contextType : null) || defaultCtxType);
        el.dataset.instareplyCtxType = resolvedCtxType;
        injectShortcutButton(el, resolvedCtxType);
      });
    }
  }

  /**
   * Detects if an element is inside an Instagram PIP / floating mini-window chat
   */
  function isInsideFloatingChat(el) {
    if (!el) return false;

    // Explicitly exclude any InstaReply UI elements
    if (
      el.closest('.instareply-card-overlay') ||
      el.closest('.instareply-card') ||
      el.closest('.instareply-shortcut-btn') ||
      el.classList.contains('instareply-textarea') ||
      el.id === 'instareply-output-text'
    ) {
      return false;
    }

    // Explicitly exclude comment forms, articles, post cards, and comments dialogs
    if (el.closest('form') || el.closest('article') || el.closest('.ig-post-card')) {
      return false;
    }

    const dialog = el.closest('div[role="dialog"]');
    if (dialog) {
      // Check if dialog is a comments dialog or post modal
      const heading = dialog.querySelector('h1, h2, [role="heading"]');
      const headingText = (heading?.textContent || '').toLowerCase();
      if (
        headingText.includes('comment') ||
        dialog.querySelector('textarea, div[aria-label*="comment" i], div[placeholder*="comment" i]')
      ) {
        return false;
      }
    }

    // Check for explicit DM floating widget markers
    if (el.closest && el.closest('.ig-pip-window, .ig-dm-card, .ig-dm-composer')) {
      return true;
    }

    let curr = el;
    while (curr && curr !== document.body) {
      if (curr.classList && (curr.classList.contains('ig-pip-window') || curr.classList.contains('ig-dm-card') || curr.classList.contains('ig-dm-composer'))) {
        return true;
      }
      if (window.getComputedStyle) {
        const s = window.getComputedStyle(curr);
        if (
          (s.position === 'fixed' || s.position === 'absolute') &&
          parseInt(s.bottom, 10) <= 80 &&
          curr.offsetWidth >= 220 && curr.offsetWidth <= 550 &&
          curr.offsetHeight >= 200 &&
          !curr.querySelector('div[aria-label*="comment" i], textarea[aria-label*="comment" i]')
        ) {
          return true;
        }
      }
      curr = curr.parentElement;
    }

    return false;
  }

  /**
   * Discovers all active DM inputs across Fullscreen DMs, PIP floating dialogs, and test harness
   */
  function findDmInputElements() {
    const results = [];
    const isDirectRoute = window.location.pathname.includes('/direct');

    const candidates = document.querySelectorAll(`
      .ig-dm-composer div[contenteditable="true"],
      .ig-dm-composer textarea,
      div[role="textbox"][contenteditable="true"],
      div[contenteditable="true"][data-lexical-editor="true"],
      div[contenteditable="true"],
      textarea
    `);

    candidates.forEach((el) => {
      // 0. Exclude any element inside InstaReply card or overlay
      if (
        el.closest('.instareply-card-overlay') ||
        el.closest('.instareply-card') ||
        el.closest('.instareply-shortcut-btn') ||
        el.closest('.instareply-dm-reply-chip') ||
        el.closest('.instareply-comment-reply-chip') ||
        el.classList.contains('instareply-textarea') ||
        el.id === 'instareply-output-text'
      ) {
        return;
      }

      // 1. Exclude if inside an article (post card on feed or post page)
      if (el.closest('article') || el.closest('.ig-post-card')) {
        return;
      }

      // 2. Exclude post comment forms and comment dialogs
      const form = el.closest('form');
      if (form) {
        const formText = (form.textContent || '').toLowerCase();
        if (formText.includes('post') || form.querySelector('button[type="submit"], .ig-post-btn')) {
          return;
        }
      }

      const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
      const placeholder = (el.getAttribute('placeholder') || '').toLowerCase();
      const ariaPlaceholder = (el.getAttribute('aria-placeholder') || '').toLowerCase();

      // Exclude comment dialogs and comment inputs
      if (
        ariaLabel.includes('comment') ||
        placeholder.includes('comment') ||
        ariaPlaceholder.includes('comment') ||
        el.closest('div[role="dialog"]')?.querySelector('h1, h2, [role="heading"]')?.textContent?.toLowerCase().includes('comment')
      ) {
        return;
      }

      // Exclude story inputs and story viewer
      if (
        window.location.pathname.includes('/stories') ||
        el.closest('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]') ||
        ariaLabel.startsWith('reply to') ||
        placeholder.startsWith('reply to') ||
        ariaPlaceholder.startsWith('reply to')
      ) {
        return;
      }

      // 3. Positive identification for DM:
      // Walk up ancestors up to 6 levels to catch Lexical editor placeholder text
      let ancestor = el.parentElement;
      let ancestorText = '';
      for (let i = 0; i < 6 && ancestor && ancestor !== document.body; i++) {
        ancestorText += ' ' + (ancestor.textContent || '');
        ancestor = ancestor.parentElement;
      }
      ancestorText = ancestorText.toLowerCase();

      const hasMessageCue =
        ariaLabel.includes('message') ||
        placeholder.includes('message') ||
        ariaPlaceholder.includes('message') ||
        ancestorText.includes('message...') ||
        ancestorText.includes('mensaje') ||
        ancestorText.includes('nachricht') ||
        ancestorText.includes('訊息') ||
        ancestorText.includes('消息') ||
        ancestorText.includes('メッセージ');

      // Detect PIP / floating mini-window dialog
      const isFloatingChat = isInsideFloatingChat(el);

      const isDm = hasMessageCue || (isDirectRoute && !form) || isFloatingChat;

      if (isDm) {
        // Deduplicate nested contenteditables: keep innermost
        const isChildOfExisting = results.some((existing) => existing.contains(el));
        if (!isChildOfExisting) {
          for (let i = results.length - 1; i >= 0; i--) {
            if (el.contains(results[i])) {
              results.splice(i, 1);
            }
          }
          results.push(el);
        }
      }
    });

    return results;
  }

  /**
   * Prunes duplicate shortcut buttons across forms, post containers, and DM composer bars
   */
  function pruneDuplicateShortcutButtons() {
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    if (activePlat === 'instagram') {
      // Check all comment forms and post containers (avoid wiping buttons in div[role="dialog"])
      document.querySelectorAll('form, article, .ig-post-card').forEach((container) => {
        const btns = container.querySelectorAll('.instareply-shortcut-btn');
        if (btns.length > 1) {
          for (let i = 1; i < btns.length; i++) {
            btns[i].remove();
          }
        }
      });

      // Check individual DM composer bars (fullscreen /direct/ AND floating PIP mini-windows)
      const dmPruneScopes = new Set();
      document.querySelectorAll('.ig-dm-composer, div[role="main"] div[contenteditable="true"]').forEach((el) => {
        const row = el.closest('.ig-dm-composer') || findDmPillContainer(el) || el.closest('form') || el.parentElement;
        if (row) dmPruneScopes.add(row);
      });
      findDmInputElements().forEach((el) => {
        const pill = findDmPillContainer(el);
        if (pill) dmPruneScopes.add(pill);
      });
      dmPruneScopes.forEach((row) => {
        const wrappers = Array.from(row.querySelectorAll('.instareply-composer-actions'));
        if (wrappers.length > 1) {
          for (let i = 1; i < wrappers.length; i++) {
            wrappers[i].remove();
          }
        }
        const btns = row.querySelectorAll('.instareply-shortcut-btn');
        if (btns.length > 1) {
          for (let i = 1; i < btns.length; i++) {
            const w = btns[i].closest('.instareply-composer-actions');
            (w || btns[i]).remove();
          }
        }
      });

      // Check individual Story composer bars
      document.querySelectorAll('.ig-story-composer, .ig-story-viewer').forEach((row) => {
        const btns = row.querySelectorAll('.instareply-shortcut-btn');
        if (btns.length > 1) {
          for (let i = 1; i < btns.length; i++) {
            btns[i].remove();
          }
        }
      });
    } else {
      // For multi-platform (X, LinkedIn, Facebook, Threads):
      // Only prune duplicates within the EXACT same composer actions container or toolbar
      document.querySelectorAll('.instareply-composer-actions').forEach((actions) => {
        const btns = actions.querySelectorAll('.instareply-shortcut-btn');
        if (btns.length > 1) {
          for (let i = 1; i < btns.length; i++) {
            btns[i].remove();
          }
        }
      });
      document.querySelectorAll('div[data-testid="toolBar"], .msg-form__left-actions, .comments-comment-box__button-group').forEach((tb) => {
        const btns = tb.querySelectorAll('.instareply-shortcut-btn');
        if (btns.length > 1) {
          for (let i = 1; i < btns.length; i++) {
            btns[i].remove();
          }
        }
      });
    }

    // Purge any button mistakenly placed in dialog headers or next to close buttons
    document.querySelectorAll('.instareply-shortcut-btn').forEach((btn) => {
      if (
        btn.closest('h1, h2, h3, header') ||
        btn.parentElement?.querySelector('svg[aria-label*="Close" i], svg[aria-label*="close" i]')
      ) {
        btn.remove();
      }
    });

    // Purge any button mistakenly placed inside the InstaReply assistant card itself
    document.querySelectorAll('.instareply-card-overlay .instareply-shortcut-btn, .instareply-card-overlay .instareply-dm-reply-chip, .instareply-card-overlay .instareply-comment-reply-chip').forEach((btn) => {
      btn.remove();
    });

    // Purge any reply chip mistakenly placed inside or near follow buttons, notification items, or on non-Instagram platforms
    document.querySelectorAll('.instareply-dm-reply-chip, .instareply-comment-reply-chip, .instareply-chip-group').forEach((chip) => {
      const parentButton = chip.closest('button:not(.instareply-dm-reply-chip):not(.instareply-comment-reply-chip)');
      const followContainer = chip.closest('[data-testid*="follow" i], [data-testid*="UserCell" i], aside, [aria-label*="follow" i]');
      const followText = chip.parentElement?.textContent?.match(/follow/i);
      if (
        activePlat !== 'instagram' ||
        parentButton ||
        followContainer ||
        followText ||
        chip.parentElement?.textContent?.match(/started following you|liked your post/i) ||
        chip.closest('h1, h2, h3, header')
      ) {
        chip.remove();
      }
    });
  }

  /**
   * Helper to check if text is a UI metadata token (timestamp, like count, action label, separator)
   */
  function isCommentMetadata(text, rawAuthor = '') {
    if (!text) return true;
    const t = text.trim();
    if (!t) return true;
    if (t === '•' || t === '·' || t === '-' || t === '|' || t === '—') return true;

    const lower = t.toLowerCase();
    if (rawAuthor) {
      const cleanRaw = rawAuthor.toLowerCase().replace(/^@/, '');
      if (lower === cleanRaw || lower === `@${cleanRaw}`) return true;
    }

    // Common UI action buttons / labels
    const exactActions = [
      'reply', 'ai reply', 'like', 'likes', 'liked', 'share', 'view replies', 'hide replies',
      'see translation', 'see original', 'view more comments', 'view all comments',
      'author', 'creator', 'verified', 'pinned', 'follow', 'following', 'follow back',
      'requested', 'message', 'view profile', 'edited', 'just now', 'yesterday',
      'translate', 'report', 'start the conversation', 'no comments yet'
    ];
    if (exactActions.includes(lower)) return true;

    // Timestamps: e.g. "2h", "3d", "5m", "1w", "2 h", "3 days ago", "45m ago", "1s"
    if (/^\d+\s*[smhdwy]$/i.test(t)) return true;
    if (/^\d+\s*(?:sec|second|min|minute|hr|hour|day|wk|week|mo|month|yr|year)s?(?:\s*ago)?$/i.test(t)) return true;

    // Like counts: e.g. "14 likes", "1 like", "2,415 likes"
    if (/^[\d,.]+\s*likes?$/i.test(t)) return true;

    // Reply counts: e.g. "View 4 replies", "Hide 2 replies"
    if (/^(?:view|hide)\s+(?:all\s+)?\d+\s+repl(?:y|ies)$/i.test(t)) return true;

    return false;
  }

  function cleanCommentString(text, author = '') {
    if (!text) return '';
    let cleaned = text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n').trim();
    if (author) {
      const cleanAuthor = author.trim().replace(/^@/, '');
      cleaned = cleaned.replace(new RegExp(`^@?${cleanAuthor}\\s*`, 'i'), '');
    }
    return cleaned.trim();
  }

  /**
   * Extracts clean, complete comment text from a comment row/container element
   */
  /**
   * Helper to check if an element is an Instagram native reply button
   */
  function isNativeReplyButton(el) {
    if (!el) return false;
    if (el.closest('.instareply-card-overlay, .instareply-comment-reply-chip, .instareply-chip-group, .instareply-shortcut-btn')) {
      return false;
    }
    const t = el.textContent?.trim()?.toLowerCase() || '';
    const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').toLowerCase();
    return (
      t === 'reply' || t === '回覆' || t === '回复' || t === '返信' ||
      t === 'responder' || t === 'répondre' || t === 'antworten' || t === 'rispondi' ||
      t === '답글 달기' || t === '답글' ||
      aria.includes('reply to') || aria.includes('responder a') || aria.includes('antworten an') ||
      aria.includes('répondre à') || aria.includes('rispondi a') || aria.includes('回覆') ||
      aria.includes('回复') || aria.includes('返信') || aria.includes('답글')
    );
  }

  /**
   * Counts distinct native reply buttons inside a container
   */
  function countNativeReplyButtons(container) {
    if (!container) return 0;
    const candidates = container.querySelectorAll('button, [role="button"], span');
    const seen = new Set();
    for (const c of candidates) {
      if (isNativeReplyButton(c)) {
        const btn = c.closest('button, [role="button"]') || c;
        seen.add(btn);
      }
    }
    return seen.size;
  }

  function extractCommentTextFromContainer(commentItem, rawAuthor = '', replyBtn = null) {
    if (!commentItem) return '';

    const cleanAuthor = (rawAuthor || '').trim().replace(/^@/, '');

    // 1. Try dedicated Instagram dir="auto" elements (Instagram's standard for comment text)
    let dirAutoElements = Array.from(commentItem.querySelectorAll('span[dir="auto"], div[dir="auto"], p[dir="auto"]'));

    // If replyBtn is provided, prioritize elements preceding replyBtn in document order
    if (replyBtn) {
      const preceding = dirAutoElements.filter(el => (el.compareDocumentPosition(replyBtn) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (preceding.length > 0) {
        dirAutoElements = preceding.reverse();
      }
    }

    for (const el of dirAutoElements) {
      // Ensure element is not an author link or header
      if (
        (cleanAuthor && el.closest(`a[href*="/${cleanAuthor}"]`)) ||
        el.closest('a[role="link"]') ||
        el.closest('a[href^="/"]') ||
        el.closest('h2') ||
        el.closest('h3') ||
        el.closest('header')
      ) {
        continue;
      }
      // Ensure element is not inside an action row or button
      if (el.closest('button, [role="button"], .instareply-comment-reply-chip, .instareply-shortcut-btn')) {
        continue;
      }
      const text = el.innerText?.trim() || el.textContent?.trim() || '';
      if (text && !isCommentMetadata(text, cleanAuthor) && text.length > 1) {
        return cleanCommentString(text, cleanAuthor);
      }
    }

    // 2. Clone the comment element and strip non-comment sub-trees
    try {
      const clone = commentItem.cloneNode(true);

      // Strip InstaReply injected buttons
      clone.querySelectorAll('.instareply-shortcut-btn, .instareply-comment-reply-chip, .instareply-chip-group').forEach(n => n.remove());

      // Strip buttons, roles, SVGs, images
      clone.querySelectorAll('button, [role="button"], img, svg, canvas').forEach(n => n.remove());

      // Strip author link if present
      if (cleanAuthor) {
        clone.querySelectorAll(`a[href*="${cleanAuthor}"], a[role="link"], a[href^="/"]`).forEach(n => n.remove());
        clone.querySelectorAll('h2, h3, header').forEach(n => {
          if (n.textContent.toLowerCase().includes(cleanAuthor.toLowerCase())) {
            n.remove();
          }
        });
      }

      // Strip metadata nodes (timestamps, likes, etc.)
      const nodes = clone.querySelectorAll('span, div, p, time');
      for (const node of nodes) {
        const txt = node.textContent?.trim() || '';
        if (isCommentMetadata(txt, cleanAuthor)) {
          node.remove();
        }
      }

      const cloneText = clone.innerText?.trim() || clone.textContent?.trim() || '';
      if (cloneText && !isCommentMetadata(cloneText, cleanAuthor) && cloneText.length > 1) {
        return cleanCommentString(cloneText, cleanAuthor);
      }
    } catch (_) { }

    // 3. Fallback: Search all spans for valid candidate texts and pick the richest/longest
    const candidates = [];
    const spans = commentItem.querySelectorAll('span, div, p');
    for (const span of spans) {
      if (span.children.length > 1) continue; // prefer leaf nodes
      if (span.closest('button, [role="button"], a[href*="/"], a[role="link"], header, h2, h3')) continue;

      const txt = span.innerText?.trim() || span.textContent?.trim() || '';
      if (txt && !isCommentMetadata(txt, cleanAuthor) && txt.length > 1) {
        candidates.push(txt);
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.length - a.length);
      return cleanCommentString(candidates[0], cleanAuthor);
    }

    return '';
  }

  /**
   * Accurately locates a single comment row container from any element inside it.
   * Isolates threaded replies and stops before enclosing lists or parent threads.
   */
  function findCommentContainer(node) {
    if (!node) return null;

    // 1. Walk up ancestors looking for the tightest container holding this specific comment
    let curr = node.parentElement;
    let candidate = null;

    while (curr && curr !== document.body && curr.tagName !== 'ARTICLE' && curr.tagName !== 'MAIN') {
      if (curr.getAttribute('role') === 'dialog' && curr.querySelector('h1, h2, [role="heading"]')) {
        break;
      }

      // If an ancestor contains MORE than 1 native reply button, it encloses sibling comments
      // (e.g. parent comment + nested replies, or a virtual list batch). Stop immediately!
      const replyCount = countNativeReplyButtons(curr);
      if (replyCount > 1) {
        break;
      }

      // Check if this sub-tree has an author profile link or avatar
      const authorLinks = curr.querySelectorAll('a[href^="/"]:not([href*="/p/"]):not([href*="/reel/"]):not([href*="/explore/"]):not([href*="/stories/"])');
      const hasAvatar = curr.querySelector('img[alt*="profile picture" i], img[alt*="的大頭貼照" i], img[alt*="的头像" i]') !== null;
      const hasTimeOrReply = curr.querySelector('time, button, [role="button"]') !== null;

      if ((authorLinks.length >= 1 || hasAvatar) && hasTimeOrReply) {
        candidate = curr;
      }

      // If this element is a semantic listitem or comment container and only has 1 reply button,
      // it is the authoritative comment container
      if (
        (curr.tagName === 'LI' || curr.getAttribute('role') === 'listitem' || curr.classList?.contains('ig-comment')) &&
        replyCount <= 1
      ) {
        return curr;
      }

      curr = curr.parentElement;
    }

    if (candidate) {
      return candidate;
    }

    // 2. Semantic fallback if no other candidate found
    const semantic = node.closest('li, [role="listitem"], .ig-comment');
    if (semantic && !semantic.closest('header')) {
      return semantic;
    }

    const ulDiv = node.closest('ul > div');
    if (ulDiv && !ulDiv.closest('header')) {
      return ulDiv;
    }

    return node.parentElement;
  }

  /**
   * Helper to extract the comment author handle specifically for a given reply button
   */
  function extractAuthorForReplyButton(replyBtn, commentContainer) {
    const banned = new Set(['explore', 'p', 'reel', 'reels', 'stories', 'direct', 'developer', 'about', 'legal', 'emails']);

    // 1. Check aria-label / title on replyBtn, parent, or children
    if (replyBtn) {
      const candidates = [
        replyBtn,
        replyBtn.parentElement,
        ...Array.from(replyBtn.querySelectorAll('[aria-label], [title]'))
      ];
      for (const el of candidates) {
        if (!el) continue;
        const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
        if (!aria) continue;
        const match = aria.match(/(?:reply to|responder a|antworten an|répondre à|rispondi a|回覆|回复|返信|답글(?:\s*달기)?)\s+@?([a-zA-Z0-9._]+)/i) ||
          aria.match(/@?([a-zA-Z0-9._]+)(?:님에게\s*답글|에게\s*답글|에\s*답글|に返信)/i) ||
          aria.match(/@([a-zA-Z0-9._]+)/);
        if (match && match[1] && !banned.has(match[1].toLowerCase())) {
          return match[1];
        }
      }
    }

    // 2. Search commentContainer
    if (commentContainer) {
      // 2a. Check avatar img alt e.g. "username's profile picture"
      const imgs = commentContainer.querySelectorAll('img[alt*="profile picture" i], img[alt*="的大頭貼照" i], img[alt*="的头像" i], img[alt*="のプロフィール写真" i]');
      for (const img of imgs) {
        if (replyBtn && !(img.compareDocumentPosition(replyBtn) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          continue;
        }
        const alt = img.getAttribute('alt') || '';
        const match = alt.match(/^([a-zA-Z0-9._]+)['’]s profile picture/i) ||
          alt.match(/^([a-zA-Z0-9._]+) 的大頭貼照/i) ||
          alt.match(/^([a-zA-Z0-9._]+) 的头像/i) ||
          alt.match(/^([a-zA-Z0-9._]+)のプロフィール写真/i);
        if (match && match[1] && !banned.has(match[1].toLowerCase())) {
          return match[1];
        }
      }

      // 2b. Profile links preceding replyBtn
      const allLinks = Array.from(commentContainer.querySelectorAll('a[href^="/"]'));
      const precedingLinks = replyBtn
        ? allLinks.filter(l => (l.compareDocumentPosition(replyBtn) & Node.DOCUMENT_POSITION_FOLLOWING))
        : allLinks;

      // Filter out links inside comment body (e.g. mentions inside span[dir="auto"])
      const authorLinks = precedingLinks.filter(l => {
        if (l.closest('span[dir="auto"], div[dir="auto"], p[dir="auto"]')) return false;
        const href = l.getAttribute('href') || '';
        const m = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
        return m && m[1] && !banned.has(m[1].toLowerCase());
      });

      if (authorLinks.length > 0) {
        // Pick the closest author link preceding replyBtn (the last in document order)
        const chosen = authorLinks[authorLinks.length - 1];
        const m = (chosen.getAttribute('href') || '').match(/^\/([a-zA-Z0-9._]+)\/?$/);
        if (m && m[1]) return m[1];
      }

      // 2c. Fallback across precedingLinks in reverse order
      for (let i = precedingLinks.length - 1; i >= 0; i--) {
        const link = precedingLinks[i];
        const href = link.getAttribute('href') || '';
        const m = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
        if (m && m[1] && !banned.has(m[1].toLowerCase())) {
          return m[1];
        }
      }
    }

    return extractAuthorFromCommentContainer(commentContainer);
  }

  /**
   * Helper to extract the comment author handle from a comment container
   */
  function extractAuthorFromCommentContainer(commentContainer) {
    if (!commentContainer) return '';
    const banned = new Set(['explore', 'p', 'reel', 'reels', 'stories', 'direct', 'developer', 'about', 'legal', 'emails']);

    // 1. Search for profile links
    const links = commentContainer.querySelectorAll('a[href^="/"]');
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const match = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
      if (match && match[1] && !banned.has(match[1].toLowerCase())) {
        return match[1];
      }
    }

    // 2. Fallback to existing selectors: a[href*="/"] strong, a[href*="/"] span, a[role="link"], strong, h3
    const authorEl = commentContainer.querySelector('a[href*="/"] strong, a[href*="/"] span, a[role="link"], strong, h3');
    if (authorEl) {
      const txt = authorEl.textContent?.trim().replace(/^@/, '') || '';
      if (txt && !banned.has(txt.toLowerCase())) {
        return txt;
      }
    }

    return '';
  }

  /**
   * Helper to locate the active comment input element across forms and modals
   */
  function findActiveCommentInput(root = document) {
    const scope = root || document;
    return scope.querySelector(`
      form div[role="textbox"][contenteditable="true"],
      div[role="textbox"][contenteditable="true"],
      div[contenteditable="true"][aria-label*="comment" i],
      div[contenteditable="true"][aria-placeholder*="comment" i],
      div[contenteditable="true"][data-lexical-editor="true"],
      form textarea,
      textarea[placeholder*="comment" i]
    `) || document.querySelector(`
      form div[role="textbox"][contenteditable="true"],
      div[role="textbox"][contenteditable="true"],
      div[contenteditable="true"][aria-label*="comment" i],
      div[contenteditable="true"][aria-placeholder*="comment" i],
      div[contenteditable="true"][data-lexical-editor="true"],
      form textarea,
      textarea[placeholder*="comment" i]
    `);
  }

  /**
   * Detects the recipient author from Instagram's native reply state
   * (input value with @username or "Replying to @username" banner)
   */
  function detectAuthorFromInstagramReplyState(root = document, commentInput = null) {
    const banned = new Set(['explore', 'p', 'reel', 'reels', 'stories', 'direct', 'developer', 'about', 'legal', 'emails']);

    // 1. Check if commentInput currently contains an @mention
    if (commentInput) {
      const val = (getElementValue(commentInput) || '').trim();
      const match = val.match(/^@([a-zA-Z0-9._]+)(?:\s|$)/);
      if (match && match[1] && !banned.has(match[1].toLowerCase())) {
        return match[1];
      }
    }

    // 2. Check for "Replying to @username" banner or cancel reply button
    const searchArea = root || document;
    const candidates = searchArea.querySelectorAll(`
      [aria-label*="reply" i],
      [aria-label*="replying" i],
      [aria-label*="回覆" i],
      [aria-label*="回复" i],
      [aria-label*="返信" i],
      [aria-label*="답글" i],
      div[role="button"],
      span,
      div,
      p
    `);

    for (const el of candidates) {
      if (el.closest('.instareply-card-overlay, .instareply-chip-group, .instareply-card')) continue;

      const aria = el.getAttribute('aria-label') || '';
      if (aria) {
        const ariaMatch = aria.match(/(?:replying to|reply to|responder a|antworten an|répondre à|rispondi a|回覆|回复|返信|답글(?:\s*달기)?)\s+@?([a-zA-Z0-9._]+)/i) ||
          aria.match(/@?([a-zA-Z0-9._]+)(?:님에게\s*답글|에게\s*답글|에\s*답글|に返信)/i);
        if (ariaMatch && ariaMatch[1] && !banned.has(ariaMatch[1].toLowerCase())) {
          return ariaMatch[1];
        }
      }

      if (el.children.length <= 2) {
        const txt = el.textContent?.trim() || '';
        if (txt.length > 0 && txt.length < 60) {
          const txtMatch = txt.match(/(?:replying to|responder a|antworten an|répondre à|rispondi a|回覆|回复|返信|답글(?:\s*달기)?)\s+@?([a-zA-Z0-9._]+)/i) ||
            txt.match(/@?([a-zA-Z0-9._]+)(?:님에게\s*답글|에게\s*답글|에\s*답글|に返信)/i);
          if (txtMatch && txtMatch[1] && !banned.has(txtMatch[1].toLowerCase())) {
            return txtMatch[1];
          }
        }
      }
    }

    return '';
  }

  /**
   * Finds the comment text for a given author inside a post article or dialog
   */
  function findCommentByAuthor(article, targetAuthor) {
    if (!article || !targetAuthor) return { author: targetAuthor, incomingText: '', commentItem: null };

    const clean = targetAuthor.trim().replace(/^@/, '');

    // 1. Check if we recently cached this exact comment from a native "Reply" button click
    const currentPostId = extractPostIdentifier(article);
    if (
      lastActiveCommentContext &&
      lastActiveCommentContext.incomingText &&
      lastActiveCommentContext.commentItem &&
      document.contains(lastActiveCommentContext.commentItem) &&
      (!lastActiveCommentContext.postId || !currentPostId || lastActiveCommentContext.postId === currentPostId) &&
      (Date.now() - lastActiveCommentContext.timestamp < 45000)
    ) {
      if (
        clean &&
        lastActiveCommentContext.author.toLowerCase() === clean.toLowerCase()
      ) {
        return {
          author: lastActiveCommentContext.author,
          incomingText: lastActiveCommentContext.incomingText,
          commentItem: lastActiveCommentContext.commentItem
        };
      }
    }

    // 2. Search for the comment item in the article/post container
    const authorMatches = article.querySelectorAll(`
      a[href*="/${clean}/"],
      a[href*="/${clean}"],
      strong,
      h3,
      span[role="link"]
    `);

    for (const el of authorMatches) {
      const text = el.textContent?.trim().replace(/^@/, '') || '';
      const href = el.getAttribute('href') || '';
      const matchesAuthor = text.toLowerCase() === clean.toLowerCase() ||
        href.toLowerCase().includes(`/${clean.toLowerCase()}`);

      if (!matchesAuthor) continue;

      // Ensure this is a comment and NOT the post author header
      const commentItem = findCommentContainer(el) ||
        el.closest('li') ||
        el.closest('.ig-comment') ||
        el.closest('ul > div');

      if (!commentItem) continue;

      // Skip if this is the post header (e.g., article > header)
      if (commentItem.closest('header') || commentItem.tagName.toLowerCase() === 'header') {
        continue;
      }

      const commentText = extractCommentTextFromContainer(commentItem, clean);
      if (commentText) {
        return {
          author: clean,
          incomingText: commentText,
          commentItem
        };
      }
    }

    return { author: clean, incomingText: '', commentItem: null };
  }

  /**
   * Scans for individual comment rows and injects an inline "✨ AI Reply" button next to "Reply"
   */
  function scanAndInjectCommentActionButtons() {
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';
    if (activePlat !== 'instagram') return;

    // Performance optimization: Target interactive button or role="button" elements,
    // strictly avoiding expensive scans of thousands of text spans on infinite feeds
    const replyElements = document.querySelectorAll('button, [role="button"]');

    replyElements.forEach((el) => {
      if (
        el.closest('.instareply-card-overlay') ||
        el.closest('.instareply-shortcut-btn') ||
        el.closest('.instareply-comment-reply-chip')
      ) {
        return;
      }

      const text = el.textContent?.trim() || '';
      const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
      const lowerText = text.toLowerCase();
      const isReplyBtn = (
        lowerText === 'reply' ||
        lowerText === '回覆' ||
        lowerText === '回复' ||
        lowerText === '返信' ||
        lowerText === 'responder' ||
        lowerText === 'répondre' ||
        lowerText === 'antworten' ||
        lowerText === 'rispondi' ||
        lowerText === '답글 달기' ||
        lowerText === '답글' ||
        ariaLabel.includes('reply to') ||
        ariaLabel.includes('回覆') ||
        ariaLabel.includes('回复') ||
        ariaLabel.includes('返信') ||
        ariaLabel.includes('rispondi') ||
        ariaLabel.includes('답글')
      );

      if (!isReplyBtn) return;

      // Never match inside a follow button, user recommendation card, notifications panel, or header
      if (
        el.closest('[data-testid*="follow" i], [data-testid*="UserCell" i], aside, [aria-label*="follow" i]') ||
        el.closest('button')?.textContent?.match(/follow/i) ||
        el.textContent?.match(/^\s*follow\b/i) ||
        el.closest('header, nav')
      ) {
        return;
      }

      // Target the outermost interactive button element (avoid duplicate injection on both <button> and <span>)
      const targetReplyBtn = el.closest('button, [role="button"]') || el;

      // Allow re-injection if React unmounted the chip during reconciliation
      if (targetReplyBtn.dataset.instareplyCommentInjected) {
        const existingChip = targetReplyBtn.parentElement?.querySelector('.instareply-comment-reply-chip');
        if (existingChip) {
          return;
        }
        delete targetReplyBtn.dataset.instareplyCommentInjected;
        delete el.dataset.instareplyCommentInjected;
      }

      // Ensure this element is inside a comment row / container
      const commentItem = findCommentContainer(targetReplyBtn);
      if (!commentItem) return;

      // Reject notification items
      if (commentItem.textContent?.match(/started following you|liked your post/i)) {
        return;
      }

      // Extract comment author specifically for this reply button
      const rawAuthor = extractAuthorForReplyButton(targetReplyBtn, commentItem) || extractAuthorFromCommentContainer(commentItem);
      if (!rawAuthor) return;

      targetReplyBtn.dataset.instareplyCommentInjected = 'true';
      el.dataset.instareplyCommentInjected = 'true';

      // Listen for native Instagram "Reply" clicks to capture context immediately
      targetReplyBtn.addEventListener('click', () => {
        try {
          const currentContainer = findCommentContainer(targetReplyBtn) || commentItem;
          const author = extractAuthorForReplyButton(targetReplyBtn, currentContainer) || rawAuthor;
          const commentText = extractCommentTextFromContainer(currentContainer, author, targetReplyBtn);
          const postCont = currentContainer.closest('article') || currentContainer.closest('div[role="dialog"]') || findPostContainer(currentContainer);
          const postId = extractPostIdentifier(postCont);
          lastActiveCommentContext = {
            author,
            incomingText: commentText,
            commentItem: currentContainer,
            postId,
            timestamp: Date.now()
          };
        } catch (_) { }
      });

      async function resolveCommentContext() {
        const currentContainer = findCommentContainer(targetReplyBtn) || commentItem;
        let author = extractAuthorForReplyButton(targetReplyBtn, currentContainer) || rawAuthor;

        try {
          targetReplyBtn.click();
        } catch (_) { }

        await new Promise(r => setTimeout(r, 60));

        const article = currentContainer.closest('article') || currentContainer.closest('div[role="dialog"]') || document.querySelector('article') || document;
        const commentInput = findActiveCommentInput(article);

        const detectedAuthor = detectAuthorFromInstagramReplyState(article, commentInput);
        if (detectedAuthor) {
          author = detectedAuthor;
        }

        const commentText = extractCommentTextFromContainer(currentContainer, author, targetReplyBtn);
        const postCont = currentContainer.closest('article') || currentContainer.closest('div[role="dialog"]') || findPostContainer(currentContainer);
        const postId = extractPostIdentifier(postCont);

        lastActiveCommentContext = {
          author,
          incomingText: commentText,
          commentItem: currentContainer,
          postId,
          timestamp: Date.now()
        };

        return { author, commentText, postId, commentInput };
      }

      // Unified Split-Chip Group: [✨ AI Reply | ▾]
      const commentBtnMode = cachedConfig?.commentButtonMode || 'auto';
      const actionRow = targetReplyBtn.parentElement;
      const hasTranslation = actionRow && Boolean(actionRow.textContent?.match(/translation|翻譯|翻译|翻訳|번역|tradu/i));
      const hasManyActions = actionRow && actionRow.querySelectorAll('button, time, [role="button"]').length >= 3;
      const isNarrowContainer = Boolean(
        (actionRow && actionRow.clientWidth > 0 && actionRow.clientWidth < 320) ||
        targetReplyBtn.closest('.ig-reel-comments-drawer, div[role="dialog"] [role="list"], .ig-virtual-comments-stream') ||
        (typeof window !== 'undefined' && window.innerWidth <= 768)
      );
      const isCompact = commentBtnMode === 'icon' || commentBtnMode === 'icon_only' || (commentBtnMode === 'auto' && (hasTranslation || hasManyActions || isNarrowContainer));
      const hideCaret = commentBtnMode === 'icon_only';

      const chipGroup = document.createElement('div');
      chipGroup.className = 'instareply-chip-group' + (isCompact ? ' instareply-compact-group' : '');

      const mainChip = document.createElement('button');
      mainChip.type = 'button';
      mainChip.className = 'instareply-comment-reply-chip instareply-main-chip instareply-quick-chip' + (isCompact ? ' instareply-icon-only' : '') + (hideCaret ? ' instareply-single-icon' : '');
      mainChip.title = `✨ AI Reply to @${rawAuthor}: Click to draft reply (Shift+Click for Assistant Dialog)`;
      mainChip.innerHTML = `<span class="instareply-chip-sparkle">✨</span><span class="instareply-chip-label"> AI Reply</span>`;

      const caretBtn = document.createElement('button');
      caretBtn.type = 'button';
      caretBtn.className = 'instareply-chip-caret' + (hideCaret ? ' hidden' : '');
      caretBtn.title = 'Select quick reply tone';
      caretBtn.innerHTML = '▾';

      const menu = document.createElement('div');
      menu.className = 'instareply-chip-menu hidden';
      menu.innerHTML = `
        <div class="instareply-menu-header">Quick Tones</div>
        <button type="button" class="instareply-menu-item" data-tone="friendly">😊 Friendly</button>
        <button type="button" class="instareply-menu-item" data-tone="humorous">😄 Witty & Funny</button>
        <button type="button" class="instareply-menu-item" data-tone="savage">😏 Savage Roast</button>
        <button type="button" class="instareply-menu-item" data-tone="concise">⚡ Short & Sweet</button>
        <div class="instareply-menu-divider"></div>
        <button type="button" class="instareply-menu-item instareply-menu-dialog" data-action="dialog">🪟 Full Assistant Card...</button>
      `;

      caretBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        document.querySelectorAll('.instareply-chip-menu:not(.hidden)').forEach(m => {
          if (m !== menu) m.classList.add('hidden');
        });
        menu.classList.toggle('hidden');
      });

      menu.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const item = e.target.closest('.instareply-menu-item');
        if (!item) return;
        menu.classList.add('hidden');

        const { author, commentText, postId, commentInput } = await resolveCommentContext();

        if (item.dataset.action === 'dialog') {
          openAssistantCard(commentInput, 'comment', mainChip, {
            incomingText: commentText,
            author,
            postId
          });
        } else if (item.dataset.tone) {
          await generateQuickReply({
            targetInput: commentInput,
            contextType: 'comment',
            triggerBtn: mainChip,
            explicitTone: item.dataset.tone,
            explicitContext: {
              incomingText: commentText,
              author,
              postId,
              isSpecificCommentReply: true
            }
          });
        }
      });

      mainChip.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        menu.classList.add('hidden');

        const { author, commentText, postId, commentInput } = await resolveCommentContext();

        const cfg = await getConfig();
        if (cfg.shortcutClickAction === 'quick') {
          if (e.shiftKey) {
            openAssistantCard(commentInput, 'comment', mainChip, {
              incomingText: commentText,
              author,
              postId
            });
          } else {
            await generateQuickReply({
              targetInput: commentInput,
              contextType: 'comment',
              triggerBtn: mainChip,
              explicitContext: {
                incomingText: commentText,
                author,
                postId,
                isSpecificCommentReply: true
              }
            });
          }
        } else {
          if (e.shiftKey) {
            await generateQuickReply({
              targetInput: commentInput,
              contextType: 'comment',
              triggerBtn: mainChip,
              explicitContext: {
                incomingText: commentText,
                author,
                postId,
                isSpecificCommentReply: true
              }
            });
          } else {
            openAssistantCard(commentInput, 'comment', mainChip, {
              incomingText: commentText,
              author,
              postId
            });
          }
        }
      });

      chipGroup.appendChild(mainChip);
      chipGroup.appendChild(caretBtn);
      chipGroup.appendChild(menu);

      targetReplyBtn.insertAdjacentElement('afterend', chipGroup);
    });
  }

  /**
   * Helper to locate the rounded pill / capsule container of a DM composer
   */
  function findDmPillContainer(inputEl) {
    if (!inputEl) return null;
    if (
      inputEl.closest('.instareply-card-overlay') ||
      inputEl.closest('.instareply-card') ||
      inputEl.classList.contains('instareply-textarea') ||
      inputEl.id === 'instareply-output-text'
    ) {
      return null;
    }

    // 1. Test harness mock
    const mock = inputEl.closest('.ig-dm-composer');
    if (mock) return mock;

    let curr = inputEl.parentElement;
    let bestPill = null;

    // 2. Walk up looking for the rounded pill container (typically has border-radius >= 14px or border)
    for (let i = 0; i < 8 && curr && curr !== document.body; i++) {
      if (
        curr.getAttribute('role') === 'main' ||
        curr.tagName === 'FORM' ||
        curr.classList.contains('instareply-card-overlay') ||
        curr.classList.contains('instareply-card')
      ) {
        break;
      }
      if (window.getComputedStyle) {
        const s = window.getComputedStyle(curr);
        const rTL = parseFloat(s.borderTopLeftRadius) || 0;
        const rTR = parseFloat(s.borderTopRightRadius) || 0;
        const rBL = parseFloat(s.borderBottomLeftRadius) || 0;
        const rBR = parseFloat(s.borderBottomRightRadius) || 0;
        const maxR = Math.max(rTL, rTR, rBL, rBR, parseFloat(s.borderRadius) || 0);

        const bT = parseFloat(s.borderTopWidth) || 0;
        const bR = parseFloat(s.borderRightWidth) || 0;
        const bB = parseFloat(s.borderBottomWidth) || 0;
        const bL = parseFloat(s.borderLeftWidth) || 0;
        const hasBorder = (bT > 0 || bR > 0 || bB > 0 || bL > 0) && s.borderStyle !== 'none';

        const h = curr.offsetHeight;
        const maxAllowedHeight = Math.min(420, Math.round((window.innerHeight || 900) * 0.55));
        // Instagram DM composer pill: rounded corners (>=14px) and height ~28px-420px (supports multi-line + photo attachments)
        if (maxR >= 14 && h >= 28 && h <= maxAllowedHeight) {
          bestPill = curr;
          break;
        }
        if (hasBorder && h >= 28 && h <= maxAllowedHeight) {
          if (!bestPill) bestPill = curr;
        }
      }
      curr = curr.parentElement;
    }

    return bestPill || inputEl.parentElement?.parentElement || inputEl.parentElement;
  }

  /**
   * Locates the immediate comment input bar container or form
   * (e.g., in Reels or post modals without a <form> tag)
   */
  function findCommentInputContainer(inputEl) {
    if (!inputEl) return null;
    if (
      inputEl.closest('.instareply-card-overlay') ||
      inputEl.closest('.instareply-card') ||
      inputEl.classList.contains('instareply-textarea') ||
      inputEl.id === 'instareply-output-text'
    ) {
      return null;
    }
    const form = inputEl.closest('form');
    if (form) return form;

    // In Reels or dialogs without <form>, find the immediate comment row or pill
    let curr = inputEl.parentElement;
    let pillContainer = curr;

    while (curr && curr !== document.body) {
      if (
        curr.getAttribute('role') === 'dialog' ||
        curr.tagName.toLowerCase() === 'article' ||
        curr.classList.contains('instareply-card-overlay') ||
        curr.classList.contains('instareply-card')
      ) {
        break;
      }
      // Check if curr is a container holding the input and action icons (⚡, 😊, Post)
      const actions = curr.querySelectorAll('button, [role="button"], svg');
      const hasExternalActions = Array.from(actions).some(a => !inputEl.contains(a) && !a.closest('.instareply-shortcut-btn'));
      if (hasExternalActions) {
        pillContainer = curr;
        break;
      }
      if (curr.clientHeight > 0 && curr.clientHeight < 120) {
        pillContainer = curr;
      } else if (curr.clientHeight >= 120) {
        break;
      }
      curr = curr.parentElement;
    }

    return pillContainer;
  }

  /**
   * Inserts the shortcut button into a comment input bar (Feed, Post modal, or Reels)
   * Sits cleanly on the horizontal row before the action icons (lightning/emoji/post),
   * ensuring it NEVER stacks vertically, overlaps buttons, or escapes to dialog headers.
   */
  function insertShortcutIntoComment(btn, inputEl) {
    if (!inputEl || inputEl.closest('.instareply-card-overlay') || inputEl.closest('.instareply-card')) return;

    // Platform-specific toolbar injection via Unified PlatformRegistry
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    const activeAdapter = (activePlat !== 'instagram' && typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
      ? SocialPlatformDetector.getAdapter(activePlat)
      : null;

    if (activeAdapter) {
      if (activeAdapter.attachToToolbar) {
        activeAdapter.attachToToolbar(btn, inputEl);
      } else if (activeAdapter.findToolbarContainer) {
        const tb = activeAdapter.findToolbarContainer(inputEl);
        if (tb && !tb.querySelector('.instareply-shortcut-btn')) {
          tb.appendChild(btn);
        }
      }
      return;
    }

    const container = findCommentInputContainer(inputEl);
    if (!container) {
      inputEl.insertAdjacentElement('afterend', btn);
      return;
    }

    // Guard against duplicates
    const existingActions = container.querySelector('.instareply-composer-actions');
    if (existingActions) {
      if (!container.querySelector('.instareply-shortcut-btn')) {
        existingActions.remove();
      } else {
        return;
      }
    } else if (container.querySelector('.instareply-shortcut-btn')) {
      return;
    }

    // Reset any DM-specific absolute styles so it functions as an inline flex-row sibling
    btn.classList.remove('instareply-dm-shortcut-btn', 'instareply-dm-actions');
    btn.style.position = 'relative';
    btn.style.transform = 'none';

    // 1. Locate the top-level input column/container inside the container
    let inputColumn = inputEl;
    while (inputColumn.parentElement && inputColumn.parentElement !== container && !inputColumn.parentElement.contains(container)) {
      inputColumn = inputColumn.parentElement;
    }

    // 2. Ensure input column and inputEl retain healthy minimum width and flex growth so it NEVER collapses into a slit
    if (inputColumn && inputColumn.style) {
      inputColumn.style.minWidth = '140px';
      inputColumn.style.flex = '1 1 auto';
    }
    if (inputEl && inputEl.style) {
      inputEl.style.minWidth = '120px';
    }

    // 3. Find any action buttons or icons in the container (Post, Emoji, etc.)
    const allActions = Array.from(container.querySelectorAll('button, [role="button"], svg'))
      .filter(b => b !== btn && !inputEl.contains(b) && !b.closest('.instareply-shortcut-btn') && !b.closest('.instareply-composer-actions'));

    // Check if there is an existing submit/post button
    let postBtn = null;
    for (const b of allActions) {
      if (b.tagName === 'BUTTON' && (b.type === 'submit' || b.classList.contains('ig-post-btn'))) {
        postBtn = b;
        break;
      }
    }
    if (!postBtn) {
      for (const b of allActions) {
        const txt = (b.innerText || b.textContent || '').trim().toLowerCase();
        if (txt === 'post' || txt === '發佈' || txt === '发布' || txt === '投稿' || txt === 'publicar' || txt === 'publier' || txt === 'posten' || txt === 'condividi') {
          postBtn = b;
          break;
        }
      }
    }

    // 4. If postBtn is strictly positioned AFTER inputColumn, insert immediately before it
    if (postBtn && inputColumn && inputColumn.parentElement) {
      let actionColumn = postBtn;
      while (
        actionColumn.parentElement &&
        actionColumn.parentElement !== container &&
        !actionColumn.parentElement.contains(inputEl)
      ) {
        actionColumn = actionColumn.parentElement;
      }

      if (actionColumn && actionColumn !== container && actionColumn.parentElement) {
        // Only insert before actionColumn if it is strictly positioned AFTER inputColumn in the DOM
        if (inputColumn.compareDocumentPosition(actionColumn) & Node.DOCUMENT_POSITION_FOLLOWING) {
          actionColumn.insertAdjacentElement('beforebegin', btn);
          return;
        }
      }
    }

    // 5. Default: place immediately AFTER the input's column on the right
    if (inputColumn && inputColumn !== container && inputColumn.parentElement) {
      inputColumn.insertAdjacentElement('afterend', btn);
    } else {
      inputEl.insertAdjacentElement('afterend', btn);
    }
  }

  /**
   * Inserts the shortcut button into a DM composer (fullscreen or PIP / mini-window)
   * Absolutely positions it inside the input pill, vertically centered on the far right
   */
  function insertShortcutIntoDm(btn, inputEl) {
    if (!inputEl || inputEl.closest('.instareply-card-overlay') || inputEl.closest('.instareply-card')) return;

    // Delegate multi-platform to their adapters
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    if (activePlat === 'x' && typeof window.XAdapter !== 'undefined') {
      if (window.XAdapter.attachToToolbar) {
        window.XAdapter.attachToToolbar(btn, inputEl);
        return;
      }
    } else if (activePlat === 'linkedin' && typeof window.LinkedInAdapter !== 'undefined') {
      if (window.LinkedInAdapter.attachToToolbar) {
        window.LinkedInAdapter.attachToToolbar(btn, inputEl);
        return;
      }
    } else if (activePlat === 'threads' && typeof window.ThreadsAdapter !== 'undefined') {
      if (window.ThreadsAdapter.attachToToolbar) {
        window.ThreadsAdapter.attachToToolbar(btn, inputEl);
        return;
      }
    } else if (activePlat === 'facebook' && typeof window.FacebookAdapter !== 'undefined') {
      if (window.FacebookAdapter.attachToToolbar) {
        window.FacebookAdapter.attachToToolbar(btn, inputEl);
        return;
      }
    }

    const pill = findDmPillContainer(inputEl);
    if (!pill) {
      inputEl.insertAdjacentElement('afterend', btn);
      return;
    }

    // Guard against duplicates
    const existingActions = pill.querySelector('.instareply-composer-actions');
    if (existingActions) {
      if (!pill.querySelector('.instareply-shortcut-btn')) {
        existingActions.remove();
      } else {
        return;
      }
    } else if (pill.querySelector('.instareply-shortcut-btn')) {
      return;
    }

    btn.classList.add('instareply-dm-actions');

    // Ensure pill has relative positioning so our absolute button anchors cleanly inside it
    if (window.getComputedStyle) {
      const pos = window.getComputedStyle(pill).position;
      if (pos === 'static' || !pos) {
        pill.style.position = 'relative';
      }
    } else {
      pill.style.position = 'relative';
    }

    // Add right padding to input so typed message text doesn't collide with the button
    if (inputEl) {
      inputEl.style.paddingRight = '72px';
    }

    // Check if there are other buttons/icons inside the pill (e.g. Send button or action icons)
    const otherButtons = Array.from(pill.querySelectorAll('button:not(.instareply-shortcut-btn):not(.instareply-quick-reply-btn), [role="button"]:not(.instareply-shortcut-btn):not(.instareply-quick-reply-btn), svg'))
      .filter(el => !inputEl.contains(el) && !el.closest('.instareply-shortcut-btn') && !el.closest('.instareply-composer-actions'));

    if (activePlat === 'x') {
      btn.style.setProperty('right', '28px', 'important');
    } else if (otherButtons.length > 0) {
      let rightOffset = 14;
      const pRect = pill.getBoundingClientRect();
      if (pRect.width > 0) {
        otherButtons.forEach(b => {
          const bRect = b.getBoundingClientRect();
          // Only offset away from right-side action buttons (Send, Mic, Like, Gallery) — ignore left Emoji or top-left attachment close (×) buttons
          const isOnRightSide = bRect.left >= pRect.left + pRect.width * 0.55;
          if (bRect.width > 0 && bRect.height > 0 && isOnRightSide) {
            const fromRight = pRect.right - bRect.left + 8;
            if (fromRight > rightOffset && fromRight < pRect.width * 0.45) {
              rightOffset = Math.round(fromRight);
            }
          }
        });
        // When the DM composer expands (multi-line text or photo attachment), anchor cleanly to the bottom action bar
        if (pRect.height > 76) {
          btn.style.setProperty('top', 'auto', 'important');
          btn.style.setProperty('bottom', '10px', 'important');
          btn.style.setProperty('transform', 'none', 'important');
        }
      }
      btn.style.setProperty('right', `${Math.max(rightOffset, 14)}px`, 'important');
    } else {
      btn.style.setProperty('right', '14px', 'important');
    }

    pill.appendChild(btn);
  }

  /**
   * Discovers all active Story reply inputs across Story viewers, route URLs, and test harnesses
   */
  function findStoryInputElements() {
    const results = [];
    const isStoriesRoute = window.location.pathname.includes('/stories');

    // Candidate inputs matching story reply composer
    const candidates = document.querySelectorAll(`
      .ig-story-composer textarea,
      .ig-story-composer input,
      .ig-story-composer div[contenteditable="true"],
      .ig-story-viewer textarea,
      .ig-story-viewer input,
      .ig-story-viewer div[contenteditable="true"],
      [data-testid="story-viewer"] textarea,
      [data-testid="story-viewer"] input,
      textarea[placeholder*="reply" i],
      input[placeholder*="reply" i],
      textarea[placeholder*="message" i],
      input[placeholder*="message" i],
      textarea[placeholder*="send" i],
      input[placeholder*="send" i],
      textarea[placeholder*="responder" i],
      input[placeholder*="responder" i],
      textarea[aria-label*="reply" i],
      input[aria-label*="reply" i],
      textarea[aria-label*="message" i],
      input[aria-label*="message" i],
      textarea[aria-label*="send" i],
      input[aria-label*="send" i],
      textarea[aria-label*="responder" i],
      input[aria-label*="responder" i],
      div[contenteditable="true"][aria-label*="reply" i],
      div[role="textbox"][aria-label*="reply" i],
      div[contenteditable="true"][aria-label*="message" i],
      div[role="textbox"][aria-label*="message" i],
      div[contenteditable="true"][aria-label*="send" i],
      div[role="textbox"][aria-label*="send" i],
      div[contenteditable="true"][placeholder*="reply" i],
      div[role="textbox"][placeholder*="reply" i]
    `);

    candidates.forEach((el) => {
      if (
        el.closest('.instareply-card-overlay') ||
        el.closest('.instareply-card') ||
        el.closest('.instareply-shortcut-btn') ||
        el.closest('.instareply-dm-reply-chip') ||
        el.closest('.instareply-comment-reply-chip') ||
        el.classList.contains('instareply-textarea') ||
        el.id === 'instareply-output-text'
      ) {
        return;
      }

      // Exclude regular post comment forms and articles
      if (el.closest('article') || el.closest('.ig-post-card')) {
        return;
      }

      // Exclude fullscreen DM chats (unless clearly a story viewer)
      if (
        (window.location.pathname.startsWith('/direct/t/') || window.location.pathname.startsWith('/direct/inbox/')) &&
        !el.closest('.ig-story-viewer, [data-testid="story-viewer"]') &&
        !window.location.pathname.includes('/stories')
      ) {
        return;
      }

      if (!results.includes(el)) {
        results.push(el);
      }
    });

    // Scan any input in active story containers or on /stories/ route
    const storyContainers = document.querySelectorAll('.ig-story-viewer, [data-testid="story-viewer"], .ig-story-composer');
    const scanParents = Array.from(storyContainers);
    if (isStoriesRoute) {
      scanParents.push(document.body);
    }

    scanParents.forEach((parent) => {
      const inputs = parent.querySelectorAll(`
        textarea,
        input[type="text"],
        input:not([type]),
        div[role="textbox"][contenteditable="true"],
        div[contenteditable="true"]
      `);

      inputs.forEach((el) => {
        if (
          el.closest('.instareply-card-overlay') ||
          el.closest('.instareply-card') ||
          el.closest('.instareply-shortcut-btn') ||
          el.closest('nav') ||
          el.closest('header') ||
          el.closest('article') ||
          el.classList.contains('instareply-textarea') ||
          el.id === 'instareply-output-text'
        ) {
          return;
        }

        const placeholder = (el.getAttribute('placeholder') || '').toLowerCase();
        const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
        const ariaPlaceholder = (el.getAttribute('aria-placeholder') || '').toLowerCase();
        if (placeholder.includes('search') || ariaLabel.includes('search')) {
          return;
        }

        // Exclude comment inputs on feed
        if (
          (placeholder.includes('comment') || ariaLabel.includes('comment') || ariaPlaceholder.includes('comment')) &&
          !el.closest('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]')
        ) {
          return;
        }

        const isStoryCue =
          placeholder.includes('reply') ||
          placeholder.includes('message') ||
          placeholder.includes('responder') ||
          placeholder.includes('enviar') ||
          placeholder.includes('返信') ||
          placeholder.includes('回复') ||
          placeholder.includes('回覆') ||
          placeholder.includes('訊息') ||
          placeholder.includes('消息') ||
          placeholder.includes('nachricht') ||
          placeholder.includes('antworten') ||
          ariaLabel.includes('reply') ||
          ariaLabel.includes('message') ||
          ariaLabel.includes('responder') ||
          ariaLabel.includes('enviar') ||
          ariaLabel.includes('返信') ||
          ariaLabel.includes('回复') ||
          ariaLabel.includes('回覆') ||
          ariaLabel.includes('訊息') ||
          ariaLabel.includes('消息') ||
          ariaLabel.includes('nachricht') ||
          ariaLabel.includes('antworten') ||
          el.closest('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]');

        if (isStoryCue && !results.includes(el)) {
          results.push(el);
        }
      });
    });

    return results;
  }

  /**
   * Helper to locate the rounded pill / capsule container of a Story composer
   */
  function findStoryPillContainer(inputEl) {
    if (!inputEl) return null;
    if (
      inputEl.closest('.instareply-card-overlay') ||
      inputEl.closest('.instareply-card') ||
      inputEl.classList.contains('instareply-textarea') ||
      inputEl.id === 'instareply-output-text'
    ) {
      return null;
    }

    // 1. Test harness mock
    const mock = inputEl.closest('.ig-story-composer');
    if (mock) return mock;

    let curr = inputEl.parentElement;
    let bestPill = null;

    // 2. Walk up looking for rounded pill capsule
    for (let i = 0; i < 8 && curr && curr !== document.body; i++) {
      if (
        curr.getAttribute('role') === 'dialog' ||
        curr.getAttribute('role') === 'main' ||
        curr.tagName === 'SECTION' ||
        curr.classList.contains('instareply-card-overlay') ||
        curr.classList.contains('instareply-card')
      ) {
        break;
      }

      if (window.getComputedStyle) {
        const s = window.getComputedStyle(curr);
        const rTL = parseFloat(s.borderTopLeftRadius) || 0;
        const rTR = parseFloat(s.borderTopRightRadius) || 0;
        const rBL = parseFloat(s.borderBottomLeftRadius) || 0;
        const rBR = parseFloat(s.borderBottomRightRadius) || 0;
        const maxR = Math.max(rTL, rTR, rBL, rBR, parseFloat(s.borderRadius) || 0);

        const bT = parseFloat(s.borderTopWidth) || 0;
        const bR = parseFloat(s.borderRightWidth) || 0;
        const bB = parseFloat(s.borderBottomWidth) || 0;
        const bL = parseFloat(s.borderLeftWidth) || 0;
        const hasBorder = (bT > 0 || bR > 0 || bB > 0 || bL > 0) && s.borderStyle !== 'none';

        const h = curr.offsetHeight;
        // Story composer pill: rounded corners (>=14px) and height ~28px-100px
        if (maxR >= 14 && h >= 28 && h <= 100) {
          bestPill = curr;
          break;
        }
        if (hasBorder && h >= 28 && h <= 80) {
          if (!bestPill) bestPill = curr;
        }
      }
      curr = curr.parentElement;
    }

    return bestPill || inputEl.parentElement?.parentElement || inputEl.parentElement;
  }

  /**
   * Inserts the shortcut button into a Story composer pill
   * Anchors it cleanly on the far right inside the pill without colliding with action icons
   */
  function insertShortcutIntoStory(btn, inputEl) {
    if (!inputEl || inputEl.closest('.instareply-card-overlay') || inputEl.closest('.instareply-card')) return;

    const pill = findStoryPillContainer(inputEl);
    if (!pill) {
      inputEl.insertAdjacentElement('afterend', btn);
      return;
    }

    // Guard against duplicates
    const existingActions = pill.querySelector('.instareply-composer-actions');
    if (existingActions) {
      if (!pill.querySelector('.instareply-shortcut-btn')) {
        existingActions.remove();
      } else {
        return;
      }
    } else if (pill.querySelector('.instareply-shortcut-btn')) {
      return;
    }

    btn.classList.add('instareply-story-actions');

    // Ensure pill has relative positioning
    if (window.getComputedStyle) {
      const pos = window.getComputedStyle(pill).position;
      if (pos === 'static' || !pos) {
        pill.style.position = 'relative';
      }
    } else {
      pill.style.position = 'relative';
    }

    // Add right padding to input so typed message doesn't collide with the button
    if (inputEl && inputEl.style) {
      inputEl.style.paddingRight = '72px';
    }

    // Check for other buttons/icons inside the pill (Heart, Like, Send, Quick reactions)
    const otherButtons = Array.from(pill.querySelectorAll('button:not(.instareply-shortcut-btn):not(.instareply-quick-reply-btn), [role="button"]:not(.instareply-shortcut-btn):not(.instareply-quick-reply-btn), svg'))
      .filter(el => !inputEl.contains(el) && !el.closest('.instareply-shortcut-btn') && !el.closest('.instareply-composer-actions'));

    if (otherButtons.length > 0) {
      let rightOffset = 14;
      const pRect = pill.getBoundingClientRect();
      if (pRect.width > 0) {
        otherButtons.forEach(b => {
          const bRect = b.getBoundingClientRect();
          if (bRect.width > 0 && bRect.height > 0 && bRect.left >= pRect.left + pRect.width * 0.4) {
            const fromRight = pRect.right - bRect.left + 8;
            if (fromRight > rightOffset && fromRight < Math.min(120, pRect.width - 40)) {
              rightOffset = Math.round(fromRight);
            }
          }
        });
      }
      btn.style.setProperty('right', `${rightOffset}px`, 'important');
    } else {
      btn.style.setProperty('right', '14px', 'important');
    }

    pill.appendChild(btn);
  }

  /**
   * Finds active story slide container or dialog
   */
  function findActiveStoryContainer(el = null) {
    if (el) {
      // 1. Explicit test harness container
      const mockContainer = el.closest('.ig-story-viewer, [data-testid="story-viewer"]');
      if (mockContainer) return mockContainer;

      // 2. Walk up from el to locate the single active slide container
      let curr = el.parentElement;
      let bestCandidate = null;

      while (curr && curr !== document.body && curr !== document.documentElement) {
        const headers = curr.querySelectorAll('header');
        const hasMedia = curr.querySelector('video') ||
          Array.from(curr.querySelectorAll('img')).some((img) => {
            if (img.closest('header')) return false;
            const alt = (img.alt || '').toLowerCase();
            if (alt.includes('profile picture') || alt.includes('icon') || alt.includes('logo')) return false;
            const w = img.offsetWidth || img.naturalWidth || parseInt(img.getAttribute('width') || '0', 10);
            const h = img.offsetHeight || img.naturalHeight || parseInt(img.getAttribute('height') || '0', 10);
            return (w >= 120 || h >= 120);
          });

        if (hasMedia || headers.length > 0) {
          if (headers.length <= 1) {
            return curr;
          } else {
            // We reached the outer carousel with multiple headers/slides
            if (bestCandidate) return bestCandidate;
            break;
          }
        }

        bestCandidate = curr;
        const tag = curr.tagName.toLowerCase();
        if (tag === 'section' || tag === 'article' || curr.getAttribute('role') === 'dialog') {
          break;
        }

        curr = curr.parentElement;
      }

      if (bestCandidate) return bestCandidate;
      const fallback = el.closest('section, div[role="dialog"]');
      if (fallback) return fallback;
    }

    // Fallbacks if el is not provided or detached
    const mockViewer = document.querySelector('.ig-story-viewer, [data-testid="story-viewer"]');
    if (mockViewer) return mockViewer;

    const storyComposer = document.querySelector('.ig-story-composer, form textarea[placeholder*="reply" i], form input[placeholder*="reply" i]');
    if (storyComposer && storyComposer !== el) {
      return findActiveStoryContainer(storyComposer);
    }

    return document.querySelector('div[role="dialog"]') || document.querySelector('section') || document.body;
  }

  /**
   * Extracts author handle of the active Story
   */
  function extractStoryAuthor(storyContainer, inputEl = null) {
    // 1. URL route (highest priority: /stories/<username>/...)
    const urlMatch = window.location.pathname.match(/\/stories\/([a-zA-Z0-9._]+)/);
    if (urlMatch && urlMatch[1]) {
      const u = urlMatch[1].replace(/^@/, '').trim();
      const banned = new Set(['explore', 'direct', 'reels', 'reel', 'p', 'stories', 'highlights', 'settings', 'accounts']);
      if (u && !banned.has(u.toLowerCase())) {
        return u;
      }
    }

    // 2. Input placeholder / aria-label cue (e.g. "Reply to username..." or "Responder a username...")
    if (inputEl) {
      const p = (inputEl.getAttribute('placeholder') || '').trim();
      const a = (inputEl.getAttribute('aria-label') || '').trim();
      const ap = (inputEl.getAttribute('aria-placeholder') || '').trim();
      for (const text of [p, a, ap]) {
        if (!text) continue;
        const m = text.match(/(?:reply to|responder a|nachricht an|mensaje a|mensagem para|enviar a)\s+@?([a-zA-Z0-9._]+)/i);
        if (m && m[1]) {
          const clean = m[1].replace(/\.+$/, '').trim();
          const banned = new Set(['explore', 'direct', 'reels', 'reel', 'p', 'stories', 'highlights', 'settings', 'accounts']);
          if (clean && !banned.has(clean.toLowerCase())) return clean;
        }
      }
    }

    if (!storyContainer) return '';

    // 3. Test harness mock
    const mockAuthor = storyContainer.querySelector('.ig-story-author, [data-testid="story-author"]');
    if (mockAuthor) {
      const txt = (mockAuthor.innerText || mockAuthor.textContent || '').replace(/^@/, '').trim();
      if (txt) return txt;
    }

    // 4. Header link or span
    const header = storyContainer.querySelector('header');
    if (header) {
      const link = header.querySelector('a[role="link"], a[href^="/"]');
      if (link) {
        const href = link.getAttribute('href') || '';
        const m = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
        if (m && m[1]) {
          const banned = new Set(['explore', 'direct', 'reels', 'reel', 'p', 'stories', 'highlights']);
          if (!banned.has(m[1].toLowerCase())) return m[1];
        }
        const txt = (link.innerText || link.textContent || '').replace(/^@/, '').trim();
        if (txt) return txt;
      }
      const avatar = header.querySelector('img[alt*="profile picture" i]');
      if (avatar) {
        const m = avatar.alt.match(/([a-zA-Z0-9._]+)'s profile picture/i);
        if (m && m[1]) return m[1];
      }
    }

    // 5. Any profile links in the top region of the story container
    const profileLinks = Array.from(storyContainer.querySelectorAll('a[href^="/"]')).filter((a) => {
      if (a.closest('.ig-story-composer') || a.closest('form')) return false;
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
      if (!m || !m[1]) return false;
      const banned = new Set(['explore', 'direct', 'reels', 'reel', 'p', 'stories', 'highlights', 'settings', 'accounts', 'legal']);
      return !banned.has(m[1].toLowerCase());
    });
    if (profileLinks.length > 0) {
      const m = profileLinks[0].getAttribute('href').match(/^\/([a-zA-Z0-9._]+)\/?$/);
      if (m && m[1]) return m[1];
    }

    // 6. Any avatar with profile picture alt in storyContainer
    const avatar = storyContainer.querySelector('img[alt*="profile picture" i]');
    if (avatar) {
      const m = avatar.alt.match(/([a-zA-Z0-9._]+)'s profile picture/i);
      if (m && m[1]) return m[1];
    }

    return '';
  }

  /**
   * Extracts visual info (photo/video) from the active Story slide
   */
  function extractStoryVisuals(storyContainer) {
    if (!storyContainer) {
      return { description: '', thumbnailUrl: '', mediaType: 'image' };
    }

    // Check for shared Reel or Post in this Story slide
    const sharedMediaLink = storyContainer.querySelector('a[href*="/reel/"], a[href*="/p/"], [data-testid*="reel"]');
    let sharedReelAuthor = '';
    let isSharedReel = false;
    let isSharedPost = false;
    if (sharedMediaLink) {
      const href = sharedMediaLink.getAttribute('href') || '';
      isSharedReel = href.includes('/reel/');
      isSharedPost = href.includes('/p/');

      // Look for original creator mention or link inside/near the shared card
      const authorMatch = sharedMediaLink.textContent?.match(/@([a-zA-Z0-9._]+)/);
      if (authorMatch && authorMatch[1]) {
        sharedReelAuthor = authorMatch[1];
      } else {
        const handleEl = sharedMediaLink.querySelector('strong, span[dir="auto"], a[href^="/"]');
        const candidate = (handleEl?.textContent || '').trim().replace(/^@/, '');
        if (candidate && !/^(watch|view|play|see|reel|post)\b/i.test(candidate)) {
          sharedReelAuthor = candidate;
        }
      }
    }

    // 1. Check for video story
    const video = storyContainer.querySelector('video');
    if (video) {
      const poster = video.getAttribute('poster') || '';
      let desc = 'Instagram Story video';
      if (isSharedReel) {
        desc = sharedReelAuthor
          ? `Instagram Story sharing a Reel by @${sharedReelAuthor}`
          : 'Instagram Story sharing a Reel';
      }
      return {
        mediaType: 'video',
        thumbnailUrl: poster,
        description: desc
      };
    }

    // 2. Check for photo story
    const images = Array.from(storyContainer.querySelectorAll('img')).filter((img) => {
      const alt = (img.getAttribute('alt') || '').toLowerCase();
      if (alt.includes('profile picture') || alt.includes('icon') || alt.includes('logo')) return false;
      if (img.closest('header')) return false;
      const w = img.naturalWidth || img.width || img.offsetWidth || 0;
      if (w > 0 && w < 120) return false;
      return true;
    });

    if (images.length > 0) {
      let bestImg = images[0];
      let maxArea = 0;
      for (const img of images) {
        const area = (img.naturalWidth || img.width || 1) * (img.naturalHeight || img.height || 1);
        if (area > maxArea) {
          maxArea = area;
          bestImg = img;
        }
      }

      const alt = bestImg.getAttribute('alt') || '';
      const cleanDesc = alt.replace(/^May be an? (image|illustration|graphic) of\s*/i, '').trim();

      let desc = cleanDesc || alt || 'Instagram Story photo';
      if (isSharedReel) {
        desc = sharedReelAuthor
          ? `Instagram Story sharing a Reel by @${sharedReelAuthor}`
          : 'Instagram Story sharing a Reel';
      } else if (isSharedPost) {
        desc = sharedReelAuthor
          ? `Instagram Story sharing a post by @${sharedReelAuthor}`
          : 'Instagram Story sharing a post';
      }

      return {
        mediaType: 'image',
        thumbnailUrl: bestImg.currentSrc || bestImg.src || '',
        description: desc
      };
    }

    if (isSharedReel) {
      return {
        description: sharedReelAuthor
          ? `Instagram Story sharing a Reel by @${sharedReelAuthor}`
          : 'Instagram Story sharing a Reel',
        thumbnailUrl: '',
        mediaType: 'video'
      };
    }

    return { description: 'Instagram Story', thumbnailUrl: '', mediaType: 'image' };
  }

  /**
   * Extracts text stickers / overlay caption from the active Story slide
   */
  function extractStoryCaption(storyContainer, storyAuthor = '') {
    if (!storyContainer) return '';

    const textElements = storyContainer.querySelectorAll('div[dir="auto"], span[dir="auto"], p, h1, h2, h3');
    const seenTexts = new Set();
    const captionLines = [];

    const bannedWords = new Set([
      (storyAuthor || '').toLowerCase(),
      'reply', 'send message', 'responder', '返信', '回复', '回覆', 'story',
      'quick reactions', 'quick reaction', 'reactions', 'reaction',
      'reacciones rápidas', 'reacción rápida', 'reações rápidas', 'reação rápida',
      'schnelle reaktionen', 'schnelle reaktion', 'réactions rapides', 'réaction rapide',
      'reazioni rapide', 'reazione rapida', 'クイックリアクション',
      '快捷回覆', '快捷回复', '快速反應', '快速反应', '빠른 공감',
      'emoji', 'emojis', 'like', 'send',
      // Reel & Video Share CTAs (system navigation buttons on shared stories)
      'watch full reel', 'watch reel', 'watch full video', 'watch video', 'watch on instagram', 'play reel', 'view reel',
      'ver reel completo', 'ver reel', 'ver video completo', 'ver en instagram',
      'regarder le reel', 'regarder la vidéo complète', 'regarder sur instagram',
      'reel ansehen', 'vollständiges reel ansehen', 'auf instagram ansehen',
      'guarda il reel', 'guarda il reel completo', 'guarda su instagram',
      'assista ao reel completo', 'assistir ao reel', 'assistir no instagram',
      'リールをすべて見る', 'リールを見る',
      '觀看完整連續短片', '觀看連續短片', '觀看完整影片',
      '观看完整 reels', '观看完整短片', '观看完整视频',
      '전체 릴스 보기', '릴스 보기',
      // Post & Photo Share CTAs
      'view post', 'see post', 'view photo', 'view full post', 'view on instagram',
      'ver publicación', 'ver post', 'ver foto',
      'voir la publication', 'voir le post',
      'beitrag ansehen', 'post ansehen',
      'visualizza il post', 'vedi post',
      '投稿を見る', '写真を見る',
      '查看帖子', '查看貼文', '查看照片',
      '게시물 보기',
      // Link, Shopping, and Interactive Stickers
      'view product', 'view products', 'visit shop', 'shop now', 'view shop',
      'visit website', 'open link', 'visit link', 'tap link', 'learn more',
      'add yours', 'tu turno', 'du bist dran', 'tocca a te', 'sua vez', 'お題', '輪到你了', '轮到你了',
      'ask me a question', 'hazme una pregunta', 'posez-moi une question', 'stelle mir eine frage'
    ]);

    textElements.forEach((el) => {
      if (
        el.closest('header') ||
        el.closest('footer') ||
        el.closest('.ig-story-composer') ||
        el.closest('.instareply-card-overlay') ||
        el.closest('.instareply-card') ||
        el.closest('form') ||
        el.closest('button') ||
        el.closest('[role="button"]') ||
        el.closest('[role="toolbar"]') ||
        el.closest('a') ||
        el.closest('[role="link"]') ||
        el.closest('[aria-label*="reaction" i]') ||
        el.closest('[data-testid*="reaction" i]') ||
        el.closest('[aria-label*="reacciones" i]') ||
        el.closest('[aria-label*="réactions" i]') ||
        el.closest('[aria-label*="emoji" i]') ||
        el.closest('[data-testid*="emoji" i]') ||
        el.closest('[class*="reaction" i]') ||
        el.closest('[class*="Reaction" i]')
      ) {
        return;
      }

      const txt = (el.innerText || el.textContent || '').trim();
      if (!txt || txt.length < 2) return;

      // Filter out timestamp patterns like "3h", "12m", "2d"
      if (/^[0-9]+[smhd]$/i.test(txt)) return;

      const lower = txt.toLowerCase();
      if (bannedWords.has(lower)) return;
      if (
        lower.startsWith('reply to') ||
        lower.startsWith('responder a') ||
        lower.startsWith('send message') ||
        lower.startsWith('send a message') ||
        lower.startsWith('enviar mensaje') ||
        lower.includes('reaction') ||
        lower.includes('reacción') ||
        lower.includes('réaction') ||
        lower.includes('reaktion') ||
        lower.includes('reazione') ||
        lower.includes('reação') ||
        lower.includes('リアクション') ||
        lower.includes('reacciones rápidas') ||
        lower.includes('réactions rapides') ||
        lower.includes('schnelle reaktionen') ||
        lower.includes('快捷回覆') ||
        lower.includes('快捷回复') ||
        lower.includes('快速反應') ||
        lower.includes('快速反应') ||
        lower.includes('avatar') ||
        lower.includes('swipe up') ||
        lower.includes('tap to')
      ) {
        return;
      }

      // Filter out Reel / Post / Video share CTA banners and link buttons
      if (
        /^(watch|play|see|view)\s+(full\s+)?(reel|video|post|photo|clip)(\s+on\s+instagram)?$/i.test(lower) ||
        /^(ver|regarder|guarda|assistir|assista)\s+(el\s+|le\s+|il\s+|ao\s+)?(reel|video|vidéo|post|publicación|publicacao)(\s+completo|\s+complet|\s+completa)?$/i.test(lower) ||
        /^(vollständiges\s+)?(reel|beitrag)\s+ansehen$/i.test(lower) ||
        /^(リール|動画|投稿)を(すべて)?見る$/i.test(lower) ||
        /^(觀看|观看)(完整)?(連續短片|短片|视频|影片|reels?)$/i.test(lower) ||
        /^(查看)(帖子|貼文|照片)$/i.test(lower) ||
        /^(전체\s+)?(릴스|게시물)\s+보기$/i.test(lower) ||
        /^(view|visit)\s+(shop|product|products|store|link|website)$/i.test(lower) ||
        /^(shop\s+now|swipe\s+up|tap\s+here|tap\s+link|tap\s+to\s+view|tap\s+to\s+watch|learn\s+more)$/i.test(lower) ||
        /^(add\s+yours|tu\s+turno|du\s+bist\s+dran|tocca\s+a\s+te|sua\s+vez|お題|輪到你了|轮到你了)$/i.test(lower) ||
        /^(ask\s+me\s+a\s+question|hazme\s+una\s+pregunta|posez-moi\s+une\s+question|stelle\s+mir\s+eine\s+frage)$/i.test(lower)
      ) {
        return;
      }

      // Filter out pure emoji reaction buttons / emoji sequences from reaction tray
      if (/^[\p{Extended_Pictographic}\s]+$/u.test(txt)) {
        return;
      }

      if (!seenTexts.has(lower)) {
        seenTexts.add(lower);
        captionLines.push(txt);
      }
    });

    return captionLines.join('\n');
  }

  /**
   * Generates a unique story identifier to scope cached replies
   */
  function extractStoryIdentifier(inputEl, storyAuthor = '') {
    const path = window.location.pathname;
    const match = path.match(/\/stories\/([a-zA-Z0-9._]+)(?:\/([0-9]+))?/);
    if (match) {
      const user = match[1];
      const storyId = match[2];
      const banned = new Set(['explore', 'direct', 'reels', 'reel', 'p', 'stories', 'highlights']);
      if (!banned.has(user.toLowerCase())) {
        return storyId ? `story_${user}_${storyId}` : `story_${user}_active`;
      }
    }
    return `story_${storyAuthor || 'user'}_active`;
  }

  /**
   * Injects the InstaReply shortcut button into/near the target input
   */
  function injectShortcutButton(inputEl, contextType) {
    if (!inputEl) return;
    if (
      inputEl.closest('.instareply-card-overlay') ||
      inputEl.closest('.instareply-card') ||
      inputEl.classList.contains('instareply-textarea') ||
      inputEl.id === 'instareply-output-text'
    ) {
      return;
    }

    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    if (activePlat === 'instagram') {
      // Check if the parent comment container or form already has an InstaReply button
      const commentContainer = findCommentInputContainer(inputEl);
      if (commentContainer) {
        if (!commentContainer.querySelector('.instareply-shortcut-btn')) {
          commentContainer.querySelectorAll('.instareply-composer-actions').forEach(el => el.remove());
        } else {
          const existingBtns = commentContainer.querySelectorAll('.instareply-shortcut-btn');
          if (existingBtns.length > 0) {
            // Prune any extra duplicates
            for (let i = 1; i < existingBtns.length; i++) {
              existingBtns[i].remove();
            }
            inputEl.dataset.instareplyInjected = 'true';
            return;
          }
        }
      }

      // Check if DM composer pill already has an InstaReply button
      if (contextType === 'dm') {
        const dmRow = findDmPillContainer(inputEl) || inputEl.closest('.ig-dm-composer') || inputEl.parentElement;
        if (dmRow) {
          if (!dmRow.querySelector('.instareply-shortcut-btn')) {
            dmRow.querySelectorAll('.instareply-composer-actions').forEach(el => el.remove());
          } else {
            const existingWrappers = Array.from(dmRow.querySelectorAll('.instareply-composer-actions'));
            for (let i = 1; i < existingWrappers.length; i++) {
              existingWrappers[i].remove();
            }
            const existingBtns = dmRow.querySelectorAll('.instareply-shortcut-btn');
            if (existingBtns.length > 0) {
              for (let i = 1; i < existingBtns.length; i++) {
                const w = existingBtns[i].closest('.instareply-composer-actions');
                (w || existingBtns[i]).remove();
              }
              inputEl.dataset.instareplyInjected = 'true';
              return;
            }
          }
        }
      }

      // Check if Story composer pill already has an InstaReply button
      if (contextType === 'story') {
        const storyRow = findStoryPillContainer(inputEl) || inputEl.closest('.ig-story-composer') || inputEl.parentElement;
        if (storyRow) {
          if (!storyRow.querySelector('.instareply-shortcut-btn')) {
            storyRow.querySelectorAll('.instareply-composer-actions').forEach(el => el.remove());
          } else {
            const existingBtns = storyRow.querySelectorAll('.instareply-shortcut-btn');
            if (existingBtns.length > 0) {
              for (let i = 1; i < existingBtns.length; i++) {
                existingBtns[i].remove();
              }
              inputEl.dataset.instareplyInjected = 'true';
              return;
            }
          }
        }
      }

      if (inputEl.dataset.instareplyInjected === 'true') {
        let stillHasBtn = false;
        if (contextType === 'story') {
          const storyRow = findStoryPillContainer(inputEl) || inputEl.closest('.ig-story-composer') || inputEl.parentElement;
          if (storyRow && storyRow.querySelector('.instareply-shortcut-btn')) {
            stillHasBtn = true;
          }
        } else if (contextType === 'dm') {
          const dmRow = findDmPillContainer(inputEl) || inputEl.closest('.ig-dm-composer') || inputEl.parentElement;
          if (dmRow && dmRow.querySelector('.instareply-shortcut-btn')) {
            stillHasBtn = true;
          }
        } else {
          const commentRow = findCommentInputContainer(inputEl) || inputEl.closest('form') || inputEl.parentElement;
          if (commentRow && commentRow.querySelector('.instareply-shortcut-btn')) {
            stillHasBtn = true;
          }
        }

        if (stillHasBtn) {
          return;
        }
        delete inputEl.dataset.instareplyInjected;
      }
    } else {
      // Multi-Platform via Unified PlatformRegistry:
      // Check if this input's toolbar already has an InstaReply button
      const adapter = (typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
        ? SocialPlatformDetector.getAdapter(activePlat)
        : null;
      if (adapter && adapter.findToolbarContainer) {
        const tb = adapter.findToolbarContainer(inputEl);
        if (tb && tb.querySelector('.instareply-shortcut-btn')) {
          inputEl.dataset.instareplyInjected = 'true';
          return;
        }
      }

      if (inputEl.dataset.instareplyInjected === 'true') {
        const parentScope = inputEl.closest('form, div[role="dialog"], article, .feed-shared-update-v2, .comments-comment-box') || inputEl.parentElement;
        if (parentScope && parentScope.querySelector('.instareply-shortcut-btn')) {
          return;
        }
        delete inputEl.dataset.instareplyInjected;
      }
    }

    inputEl.dataset.instareplyInjected = 'true';

    // 1. ⚡ Quick Reply Button (Ultra-compact 26px circular icon)
    const quickBtn = document.createElement('button');
    quickBtn.type = 'button';
    quickBtn.className = 'instareply-quick-reply-btn';
    quickBtn.dataset.contextType = contextType;
    quickBtn.title = '⚡ 1-Click Quick Reply: Generate & insert directly into box (No dialog)';
    quickBtn.innerHTML = '<span class="instareply-btn-icon">⚡</span>';

    quickBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const activeContextType = quickBtn.dataset.contextType || contextType;
      const activeInput = findActiveInput(quickBtn, activeContextType) || inputEl;
      await generateQuickReply({ targetInput: activeInput, contextType: activeContextType, triggerBtn: quickBtn });
    });

    // 2. ✨ Customize / Smart AI Button (26px circular icon)
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'instareply-shortcut-btn';
    btn.dataset.contextType = contextType;
    if (contextType === 'story') {
      btn.classList.add('instareply-story-shortcut-btn');
    }
    const contextLabel = contextType === 'story' ? 'Story Reply' : contextType === 'dm' ? 'DM Reply' : (contextType === 'post_draft' ? 'Draft Post' : 'Comment');
    btn.title = `⚡ 1-Click Quick Reply (${contextLabel}): Generate & insert directly into box (Shift+Click for Assistant Dialog)`;
    btn.innerHTML = SPARKLE_SVG;

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const activeContextType = btn.dataset.contextType || contextType;
      const activeInput = findActiveInput(btn, activeContextType) || inputEl;

      const cfg = await getConfig();
      const isDual = cfg && cfg.composerButtonMode === 'dual' && cfg.enableQuickReply !== false;
      if (isDual) {
        // In dual-button mode, quickBtn (⚡) handles Quick Reply, so btn (✨) ALWAYS opens the Assistant Dialog
        openAssistantCard(activeInput, activeContextType, btn);
        return;
      }

      if (cfg.shortcutClickAction === 'quick') {
        if (e.shiftKey) {
          openAssistantCard(activeInput, activeContextType, btn);
        } else {
          await generateQuickReply({ targetInput: activeInput, contextType: activeContextType, triggerBtn: btn });
        }
      } else {
        if (e.shiftKey) {
          await generateQuickReply({ targetInput: activeInput, contextType: activeContextType, triggerBtn: btn });
        } else {
          openAssistantCard(activeInput, activeContextType, btn);
        }
      }
    });

    // Wrap in actions container
    const actionsWrapper = document.createElement('div');
    actionsWrapper.className = 'instareply-composer-actions';
    if (contextType === 'story') {
      actionsWrapper.classList.add('instareply-story-actions');
    } else if (contextType === 'dm') {
      actionsWrapper.classList.add('instareply-dm-actions');
    }

    // Determine layout: 'smart' (single 26px button) vs 'dual' (compact 26px + 26px icon pair)
    quickBtn.classList.add('instareply-hidden');
    quickBtn.style.display = 'none'; // Default hidden in smart mode to keep edittext area maximum width
    (async () => {
      try {
        const cfg = await getConfig();
        const isDual = cfg && cfg.composerButtonMode === 'dual' && cfg.enableQuickReply !== false;
        if (isDual) {
          quickBtn.classList.remove('instareply-hidden');
          quickBtn.style.display = 'inline-flex';
          btn.title = `✨ Customize ${contextLabel}: Open full AI Assistant dialog`;
        } else {
          quickBtn.classList.add('instareply-hidden');
          quickBtn.style.display = 'none';
          if (cfg && cfg.shortcutClickAction === 'dialog') {
            btn.title = `✨ Open Assistant Dialog (${contextLabel}) (Shift+Click for 1-Click Quick Reply)`;
          } else {
            btn.title = `⚡ 1-Click Quick Reply (${contextLabel}): Generate & insert directly (Shift+Click for Assistant Dialog)`;
          }
        }
      } catch (_) { }
    })();

    actionsWrapper.appendChild(quickBtn);
    actionsWrapper.appendChild(btn);

    const activeAdapter = (activePlat !== 'instagram' && typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
      ? SocialPlatformDetector.getAdapter(activePlat)
      : null;

    if (activeAdapter && typeof activeAdapter.attachToToolbar === 'function') {
      const ok = activeAdapter.attachToToolbar(actionsWrapper, inputEl);
      if (!ok) {
        delete inputEl.dataset.instareplyInjected;
      }
      bindDynamicActivation(inputEl, activePlat, contextType);
      return;
    }

    if (contextType === 'comment' || contextType === 'post_draft') {
      insertShortcutIntoComment(actionsWrapper, inputEl);
    } else if (contextType === 'story') {
      insertShortcutIntoStory(actionsWrapper, inputEl);
    } else {
      insertShortcutIntoDm(actionsWrapper, inputEl);
    }
  }

  /**
   * Listens for user focus or click on dynamic composer inputs so that
   * single-page apps (X, LinkedIn, Facebook, Threads, Meta Business) that mount toolbars lazily on focus
   * will immediately have the AI button attached.
   */
  function bindDynamicActivation(inputEl, platform, contextType) {
    if (!inputEl || inputEl.dataset.instareplyActivationBound) return;
    inputEl.dataset.instareplyActivationBound = 'true';

    const trigger = () => {
      [80, 250, 600].forEach(delay => {
        setTimeout(() => {
          if (!document.body.contains(inputEl)) return;
          const adapter = (typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
            ? SocialPlatformDetector.getAdapter(platform)
            : null;
          if (adapter) {
            const tb = adapter.findToolbarContainer ? adapter.findToolbarContainer(inputEl) : null;
            if (tb && !tb.querySelector('.instareply-shortcut-btn')) {
              injectShortcutButton(inputEl, contextType);
            } else if (!tb) {
              injectShortcutButton(inputEl, contextType);
            }
          }
        }, delay);
      });
    };

    inputEl.addEventListener('focus', trigger, { passive: true });
    inputEl.addEventListener('click', trigger, { passive: true });
  }

  /**
   * Finds current active input in the composer form
   */
  function findActiveInput(btn, contextType) {
    if (!btn) return null;
    if (contextType === 'comment') {
      const form = btn.closest('form');
      if (form) {
        return form.querySelector('div[role="textbox"][contenteditable="true"]') ||
          form.querySelector('textarea:not([aria-hidden="true"])') ||
          form.querySelector('textarea');
      }
      const container = btn.closest('article') || btn.closest('div[role="dialog"]');
      if (container) {
        return container.querySelector('form div[role="textbox"][contenteditable="true"], form textarea');
      }
    } else if (contextType === 'story') {
      const storyContainer = btn.closest('.ig-story-composer') ||
        findStoryPillContainer(btn) ||
        findActiveStoryContainer(btn) ||
        btn.parentElement;
      if (storyContainer) {
        return storyContainer.querySelector('textarea:not([aria-hidden="true"])') ||
          storyContainer.querySelector('input[type="text"]') ||
          storyContainer.querySelector('input:not([type])') ||
          storyContainer.querySelector('div[role="textbox"][contenteditable="true"]') ||
          storyContainer.querySelector('div[contenteditable="true"]') ||
          storyContainer.querySelector('textarea') ||
          storyContainer.querySelector('input');
      }
    } else if (contextType === 'dm') {
      const dmContainer = btn.closest('.ig-dm-composer') ||
        findDmPillContainer(btn) ||
        findChatContainerForElement(btn) ||
        btn.parentElement;
      if (dmContainer) {
        return dmContainer.querySelector('div[role="textbox"][contenteditable="true"]') ||
          dmContainer.querySelector('div[contenteditable="true"]') ||
          dmContainer.querySelector('textarea');
      }
    }
    return null;
  }

  /**
   * Helper to verify if a container is actually a DM chat thread
   * (and NOT a notifications drawer, activity flyout, or comments modal)
   */
  function isRealDmChatContainer(container) {
    if (!container) return false;

    // Reject notifications panel, activity drawer, comments list, post modals
    if (
      container.closest('aside') ||
      container.querySelector('nav, header')?.textContent?.match(/notifications|activity/i)
    ) {
      return false;
    }

    const headings = container.querySelectorAll('h1, h2, h3, [role="heading"]');
    for (const h of headings) {
      const ht = (h.textContent || '').trim().toLowerCase();
      if (ht.includes('notifications') || ht.includes('activity') || ht === 'comments') {
        return false;
      }
    }

    // Must have DM composer, DM markers, or be in /direct/ route main container
    const isDirectMain = window.location.pathname.includes('/direct') && (container.getAttribute('role') === 'main' || container.closest('div[role="main"]'));
    const hasComposer = !!container.querySelector(
      '.ig-dm-composer, div[data-lexical-editor="true"], [aria-label*="message" i], [placeholder*="message" i]'
    );
    const isExplicitDm = !!(
      container.classList.contains('ig-dm-card') ||
      container.classList.contains('ig-dm-messages') ||
      container.classList.contains('ig-pip-window')
    );

    return isDirectMain || hasComposer || isExplicitDm || isInsideFloatingChat(container);
  }

  /**
   * Generates a deterministic, unique identifier for a DM conversation or message
   */
  function extractDmIdentifier(el, partnerAuthor = '') {
    // 1. URL pathname on /direct/t/<threadId>
    const path = window.location.pathname;
    const threadMatch = path.match(/\/direct\/t\/([A-Za-z0-9_-]+)/);
    if (threadMatch && threadMatch[1]) {
      return `dm_t_${threadMatch[1]}`;
    }

    // 2. Active inbox item matching URL or active state
    try {
      const activeLink = document.querySelector('a[href*="/direct/t/"][aria-current="page"], a[href*="/direct/t/"][tabindex="0"]');
      if (activeLink) {
        const hrefMatch = (activeLink.getAttribute('href') || '').match(/\/direct\/t\/([A-Za-z0-9_-]+)/);
        if (hrefMatch && hrefMatch[1]) {
          return `dm_t_${hrefMatch[1]}`;
        }
      }
    } catch (_) { }

    // 3. Floating PIP chat window or thread partner fallback
    const cleanAuthor = (partnerAuthor || '').trim().toLowerCase().replace(/^@/, '');
    if (cleanAuthor) {
      return `dm_${cleanAuthor}`;
    }

    return 'dm_thread';
  }

  /**
   * Finds the active DM conversation pane, strictly isolating it from the inbox sidebar
   */
  function findActiveDmThreadContainer(el) {
    if (!el) return document.querySelector('div[role="main"]') || document.body;

    // 1. Floating PIP chat dialog or mini-window
    const dialog = el.closest('div[role="dialog"]');
    if (dialog && isRealDmChatContainer(dialog)) return dialog;
    const pip = el.closest('.ig-dm-card, .ig-pip-window, .ig-dm-messages');
    if (pip) return pip;

    // 2. In fullscreen /direct/, find the active thread column inside div[role="main"]
    const main = el.closest('div[role="main"]') || document.querySelector('div[role="main"]');
    if (main) {
      let curr = el;
      while (curr && curr !== main && curr !== document.body) {
        const parent = curr.parentElement;
        if (!parent) break;
        if (parent === main || parent.parentElement === main) {
          // Verify that this column does not contain the multi-item inbox list
          const hasMultipleInboxLinks = curr.querySelectorAll('a[href*="/direct/t/"]').length > 3;
          if (!hasMultipleInboxLinks) {
            return curr;
          }
        }
        curr = parent;
      }
    }

    return el.closest('section') || el.closest('div[role="main"]') || document.body;
  }

  function findChatContainerForElement(el) {
    return findActiveDmThreadContainer(el);
  }

  /**
   * Extracts the chat partner's username/handle in the active DM conversation
   */
  function extractDmPartner(threadContainer, inputEl) {
    const bannedUsernames = new Set([
      'direct', 'inbox', 'messages', 'chat', 'instagram', 'search',
      'explore', 'notifications', 'activity', 'settings', 'legal', 'accounts',
      'post', 'reels', 'stories', 'create'
    ]);

    // 1. Check for Instagram's native reply quote banner near inputEl: "Replying to @username"
    if (inputEl) {
      const nearArea = inputEl.closest('.ig-dm-composer, form') || inputEl.parentElement?.parentElement;
      if (nearArea) {
        const textEls = nearArea.querySelectorAll('div, span, p');
        for (const tEl of textEls) {
          const txt = (tEl.textContent || '').trim();
          const match = txt.match(/^Replying to\s+@?([a-zA-Z0-9._]+)/i);
          if (match && match[1] && !bannedUsernames.has(match[1].toLowerCase())) {
            return match[1];
          }
        }
      }
    }

    // 2. Check input placeholder / aria-label: "Message @username..." or "Message username..."
    if (inputEl) {
      const ariaLabel = inputEl.getAttribute('aria-label') || '';
      const placeholder = inputEl.getAttribute('placeholder') || '';
      const match = (ariaLabel + ' ' + placeholder).match(/(?:message|send message to|responder a|nachricht an)\s+@?([a-zA-Z0-9._]+)/i);
      if (match && match[1]) {
        const clean = match[1].replace(/\.+$/, '').trim();
        if (clean && !bannedUsernames.has(clean.toLowerCase())) {
          return clean;
        }
      }
    }

    // 3. Check active thread header inside threadContainer (excluding /direct/ navigation links)
    if (threadContainer) {
      // Look for partner profile link: e.g. <a href="/janedoe/" role="link">
      const profileLinks = threadContainer.querySelectorAll(`
        header a[href^="/"]:not([href*="/direct/"]):not([href*="/explore/"]):not([href*="/stories/"]):not([href*="/p/"]):not([href*="/reel/"]),
        a[role="link"][href^="/"]:not([href*="/direct/"]):not([href*="/explore/"]):not([href*="/stories/"]):not([href*="/p/"]):not([href*="/reel/"])
      `);
      for (const link of profileLinks) {
        const href = (link.getAttribute('href') || '').replace(/^\/+/, '').split('/')[0].split('?')[0].trim();
        if (href && !bannedUsernames.has(href.toLowerCase()) && !href.includes('&')) {
          return href;
        }
      }

      // Look for display name / heading text in header
      const header = threadContainer.querySelector('header, .ig-post-header, [role="heading"]');
      if (header) {
        const textElements = header.querySelectorAll('strong, h1, h2, h3, h4, span[dir="auto"]');
        for (const tEl of textElements) {
          const raw = (tEl.textContent || '').trim().replace(/^@/, '');
          if (raw && !bannedUsernames.has(raw.toLowerCase()) && raw.length < 30 && !raw.includes('\n')) {
            return raw;
          }
        }
      }
    }

    // 4. Check active conversation link in the left sidebar
    try {
      const activeInboxLink = document.querySelector('a[href*="/direct/t/"][aria-current="page"], a[href*="/direct/t/"][tabindex="0"]');
      if (activeInboxLink) {
        const nameEl = activeInboxLink.querySelector('strong, span[dir="auto"], h2, h3');
        const name = (nameEl?.textContent || '').trim().replace(/^@/, '');
        if (name && !bannedUsernames.has(name.toLowerCase()) && name.length < 30) {
          return name;
        }
      }
    } catch (_) { }

    // 5. Check document.title: e.g. "Jane Doe (@janedoe) • Direct" or "janedoe • Direct"
    if (document.title && document.title.includes('Direct')) {
      const titleMatch = document.title.match(/^([^•]+?)(?:\s*\(@?([a-zA-Z0-9._]+)\))?\s*•\s*Direct/i);
      if (titleMatch) {
        const handle = (titleMatch[2] || titleMatch[1]).trim().replace(/^@/, '');
        if (handle && !bannedUsernames.has(handle.toLowerCase())) {
          return handle;
        }
      }
    }

    return '';
  }

  /**
   * Extracts recent incoming message text in the active DM conversation
   */
  function extractDmIncomingText(threadContainer, inputEl, userDraftHint = '') {
    // 1. Check if user clicked Instagram's native reply arrow on a message
    if (inputEl) {
      const nearArea = inputEl.closest('.ig-dm-composer, form') || inputEl.parentElement?.parentElement;
      if (nearArea) {
        const banner = nearArea.querySelector('[aria-label*="reply" i], .ig-reply-banner, div[role="button"] ~ div');
        if (banner) {
          const text = banner.textContent?.trim();
          if (text && !text.toLowerCase().startsWith('replying to') && text.length > 1) {
            return text;
          }
        }
      }
    }

    // 2. Scan incoming message bubbles inside the active thread container
    if (threadContainer) {
      const candidateBubbles = threadContainer.querySelectorAll('div[dir="auto"]');
      const recentMessages = [];

      for (let i = candidateBubbles.length - 1; i >= 0 && recentMessages.length < 3; i--) {
        const bubble = candidateBubbles[i];
        if (
          bubble.closest('header, nav, footer, .ig-dm-composer, form') ||
          bubble.closest('.instareply-card-overlay') ||
          bubble.closest('.instareply-shortcut-btn') ||
          bubble.closest('.instareply-dm-reply-chip')
        ) {
          continue;
        }

        // Stop scanning backwards once we reach the user's previous outgoing message:
        // we only want new incoming messages received SINCE our last response!
        if (isOutgoingDmBubble(bubble)) {
          if (recentMessages.length > 0) {
            break;
          }
          continue;
        }

        const text = (bubble.innerText || bubble.textContent || '').trim();
        if (
          text &&
          text !== userDraftHint &&
          text.length > 1 &&
          !isCommentMetadata(text) &&
          !text.match(/^(active\s|seen|delivered|sent|typing)/i)
        ) {
          recentMessages.unshift(text);
        }
      }

      if (recentMessages.length > 0) {
        return recentMessages.join('\n');
      }
    }

    return '';
  }

  /**
   * Scans for incoming DM messages and injects an inline "✨ AI Reply" chip
   * Handles both fullscreen direct chat and PIP / floating mini-windows
   */
  function scanAndInjectDmMessageReplyButtons() {
    // Collect all candidate chat thread containers (fullscreen + floating dialogs + mock)
    const chatContainers = new Set();
    if (window.location.pathname.includes('/direct')) {
      const main = document.querySelector('div[role="main"]');
      if (main && isRealDmChatContainer(main)) {
        const activeThread = findActiveDmThreadContainer(main);
        chatContainers.add(activeThread || main);
      }
    }
    document.querySelectorAll('div[role="dialog"], .ig-dm-card, .ig-dm-messages').forEach((el) => {
      if (isRealDmChatContainer(el)) {
        chatContainers.add(el);
      }
    });
    // Check for any floating chat containers
    document.querySelectorAll('div').forEach((el) => {
      if (isInsideFloatingChat(el)) {
        chatContainers.add(el);
      }
    });

    chatContainers.forEach((chatContainer) => {
      const candidateBubbles = chatContainer.querySelectorAll('.ig-msg-received, div[dir="auto"]');

      candidateBubbles.forEach((bubble) => {
        if (
          bubble.dataset.instareplyDmInjected ||
          bubble.closest('.instareply-card-overlay') ||
          bubble.closest('.instareply-shortcut-btn') ||
          bubble.closest('.instareply-dm-reply-chip') ||
          bubble.closest('.instareply-comment-reply-chip') ||
          bubble.closest('button, [role="button"]') ||
          bubble.closest('a[role="link"], a[href^="/"]') ||
          bubble.closest('header, nav, footer') ||
          bubble.closest('.ig-dm-composer') ||
          bubble.closest('form') ||
          bubble.getAttribute('contenteditable') === 'true' ||
          bubble.closest('[contenteditable="true"]')
        ) {
          return;
        }

        // Check if outgoing message
        if (isOutgoingDmBubble(bubble)) return;

        const text = bubble.innerText?.trim() || bubble.textContent?.trim() || '';
        if (
          !text ||
          text.length < 2 ||
          isCommentMetadata(text) ||
          text.match(/^(follow|follow back|following|requested|message|view profile)$/i)
        ) {
          return;
        }

        bubble.dataset.instareplyDmInjected = 'true';

        // Unified DM Split-Chip Group: [✨ AI Reply | ▾]
        const dmBtnMode = cachedConfig?.commentButtonMode || 'auto';
        const isCompactDm = dmBtnMode === 'icon' || dmBtnMode === 'icon_only' || (typeof window !== 'undefined' && window.innerWidth <= 768);
        const hideDmCaret = dmBtnMode === 'icon_only';

        const chipGroup = document.createElement('div');
        chipGroup.className = 'instareply-chip-group instareply-dm-chip-group' + (isCompactDm ? ' instareply-compact-group' : '');

        const mainChip = document.createElement('button');
        mainChip.type = 'button';
        mainChip.className = 'instareply-dm-reply-chip instareply-main-chip instareply-quick-chip' + (isCompactDm ? ' instareply-icon-only' : '') + (hideDmCaret ? ' instareply-single-icon' : '');
        mainChip.title = '✨ AI Reply: Click to draft reply (Shift+Click for Assistant Dialog)';
        mainChip.innerHTML = '<span class="instareply-chip-sparkle">✨</span><span class="instareply-chip-label"> AI Reply</span>';

        const caretBtn = document.createElement('button');
        caretBtn.type = 'button';
        caretBtn.className = 'instareply-chip-caret' + (hideDmCaret ? ' hidden' : '');
        caretBtn.title = 'Select quick reply tone';
        caretBtn.innerHTML = '▾';

        const menu = document.createElement('div');
        menu.className = 'instareply-chip-menu hidden';
        menu.innerHTML = `
          <div class="instareply-menu-header">Quick Tones</div>
          <button type="button" class="instareply-menu-item" data-tone="friendly">😊 Friendly</button>
          <button type="button" class="instareply-menu-item" data-tone="humorous">😄 Witty & Funny</button>
          <button type="button" class="instareply-menu-item" data-tone="savage">😏 Savage Roast</button>
          <button type="button" class="instareply-menu-item" data-tone="concise">⚡ Short & Sweet</button>
          <div class="instareply-menu-divider"></div>
          <button type="button" class="instareply-menu-item instareply-menu-dialog" data-action="dialog">🪟 Full Assistant Card...</button>
        `;

        function resolveDmContext() {
          const threadContainer = findActiveDmThreadContainer(mainChip);
          const dmInput = threadContainer.querySelector(`
            .ig-dm-composer div[contenteditable="true"],
            .ig-dm-composer textarea,
            div[contenteditable="true"][data-lexical-editor="true"],
            div[contenteditable="true"][role="textbox"],
            div[contenteditable="true"],
            textarea
          `) || document.querySelector('div[role="main"] div[contenteditable="true"]') || document.querySelector('div[contenteditable="true"]');
          const partnerAuthor = extractDmPartner(threadContainer, dmInput);
          return { threadContainer, dmInput, partnerAuthor };
        }

        caretBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          document.querySelectorAll('.instareply-chip-menu:not(.hidden)').forEach(m => {
            if (m !== menu) m.classList.add('hidden');
          });
          menu.classList.toggle('hidden');
        });

        menu.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const item = e.target.closest('.instareply-menu-item');
          if (!item) return;
          menu.classList.add('hidden');

          const { dmInput, partnerAuthor } = resolveDmContext();

          if (item.dataset.action === 'dialog') {
            openAssistantCard(dmInput, 'dm', mainChip, {
              incomingText: text,
              author: partnerAuthor || 'Chat partner'
            });
          } else if (item.dataset.tone) {
            await generateQuickReply({
              targetInput: dmInput,
              contextType: 'dm',
              triggerBtn: mainChip,
              explicitTone: item.dataset.tone,
              explicitContext: {
                incomingText: text,
                author: partnerAuthor || 'Chat partner'
              }
            });
          }
        });

        mainChip.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          menu.classList.add('hidden');

          const { dmInput, partnerAuthor } = resolveDmContext();
          const cfg = await getConfig();

          if (cfg.shortcutClickAction === 'quick') {
            if (e.shiftKey) {
              openAssistantCard(dmInput, 'dm', mainChip, {
                incomingText: text,
                author: partnerAuthor || 'Chat partner'
              });
            } else {
              await generateQuickReply({
                targetInput: dmInput,
                contextType: 'dm',
                triggerBtn: mainChip,
                explicitContext: {
                  incomingText: text,
                  author: partnerAuthor || 'Chat partner'
                }
              });
            }
          } else {
            if (e.shiftKey) {
              await generateQuickReply({
                targetInput: dmInput,
                contextType: 'dm',
                triggerBtn: mainChip,
                explicitContext: {
                  incomingText: text,
                  author: partnerAuthor || 'Chat partner'
                }
              });
            } else {
              openAssistantCard(dmInput, 'dm', mainChip, {
                incomingText: text,
                author: partnerAuthor || 'Chat partner'
              });
            }
          }
        });

        chipGroup.appendChild(mainChip);
        chipGroup.appendChild(caretBtn);
        chipGroup.appendChild(menu);

        bubble.insertAdjacentElement('afterend', chipGroup);
      });
    });
  }

  function isOutgoingDmBubble(bubble) {
    if (bubble.classList.contains('ig-msg-sent') || bubble.closest('.ig-msg-sent')) {
      return true;
    }
    if (bubble.classList.contains('ig-msg-received') || bubble.closest('.ig-msg-received')) {
      return false;
    }

    let curr = bubble;
    while (curr && curr !== document.body && curr.getAttribute('role') !== 'main') {
      const style = window.getComputedStyle ? window.getComputedStyle(curr) : null;
      if (style) {
        if (style.alignSelf === 'flex-end' || style.justifyContent === 'flex-end') {
          return true;
        }
        if (style.marginLeft === 'auto' && style.marginRight !== 'auto') {
          return true;
        }
      }
      curr = curr.parentElement;
    }
    return false;
  }

  /**
   * Helper to check if an element is inside a comments drawer, comments dialog, or comment list
   */
  function isInsideCommentsSection(el) {
    if (!el) return false;
    if (el.closest && (el.closest('.instareply-card-overlay') || el.closest('.instareply-card'))) return false;

    // Direct comments drawer or modal dialog (without video)
    const dialog = el.closest ? el.closest('div[role="dialog"]') : null;
    if (dialog) {
      const heading = dialog.querySelector('h1, h2, h3, [role="heading"]');
      const headingText = (heading?.textContent || '').trim().toLowerCase();
      if (['comments', '留言', 'コメント', 'comentarios', 'kommentare', 'commentaires'].some(k => headingText.includes(k))) {
        return true;
      }
      // If dialog has comment inputs but NO video element, it's a comments drawer
      if (dialog.querySelector('textarea, div[contenteditable="true"]') && !dialog.querySelector('video')) {
        return true;
      }
    }

    // Check parent comment list structures
    if (el.closest) {
      if (
        el.closest('ul') ||
        el.closest('ol') ||
        el.closest('.ig-comments-section') ||
        el.closest('.ig-comment') ||
        el.closest('form')
      ) {
        return true;
      }

      // Element in close proximity to a "Reply" button inside a comment row
      const parentRow = el.closest('div[role="button"]')?.parentElement || el.parentElement;
      if (parentRow) {
        const hasReplyBtn = Array.from(parentRow.querySelectorAll('button, [role="button"], span')).some(b => {
          const t = (b.textContent || '').trim().toLowerCase();
          return t === 'reply' || t === '回复' || t === '返信' || t === 'responder';
        });
        if (hasReplyBtn && !el.matches('button, [role="button"]')) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Helper to check if a specific post container is a Reel (and NOT an image/photo post)
   */
  function isReelContainer(container) {
    if (!container) return false;
    if (container.dataset?.instareplyReel === 'true') return true;
    if (window.location.pathname.startsWith('/reel/') || window.location.pathname.startsWith('/reels/')) return true;

    // Check if THIS specific container actually contains a video element
    if (container.querySelector && container.querySelector('video')) return true;

    return false;
  }

  /**
   * Finds the currently visible active Reel video element on the page
   */
  function findActiveReelVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return null;
    if (videos.length === 1) return videos[0];

    // 1. First priority: video that is actively playing (not paused and has played frames)
    const playingVideos = videos.filter(v => {
      try {
        return !v.paused && v.currentTime > 0;
      } catch (_) {
        return false;
      }
    });

    if (playingVideos.length === 1) return playingVideos[0];
    const candidateList = playingVideos.length > 1 ? playingVideos : videos;

    // 2. Pick video with largest visible area intersecting the viewport
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1200;

    let bestVideo = null;
    let maxVisibleArea = -1;

    for (const v of candidateList) {
      try {
        const r = v.getBoundingClientRect();
        const visibleWidth = Math.max(0, Math.min(r.right, viewportWidth) - Math.max(r.left, 0));
        const visibleHeight = Math.max(0, Math.min(r.bottom, viewportHeight) - Math.max(r.top, 0));
        const visibleArea = visibleWidth * visibleHeight;

        if (visibleArea > maxVisibleArea) {
          maxVisibleArea = visibleArea;
          bestVideo = v;
        }
      } catch (_) { }
    }

    return bestVideo || candidateList[0] || videos[0];
  }

  /**
   * Finds the active Reel item container enclosing the video and its overlay metadata
   */
  function findActiveReelContainer(activeVideo) {
    const video = activeVideo || findActiveReelVideo();
    if (!video) return null;

    let curr = video.parentElement;
    let bestContainer = null;

    while (curr && curr !== document.body) {
      if (isInsideCommentsSection(curr)) {
        curr = curr.parentElement;
        continue;
      }

      // Look for author profile link inside this ancestor (excluding reel permalinks)
      const hasAuthor = curr.querySelector('a[href^="/"]:not([href*="/reel/"]):not([href*="/reels/"]):not([href*="/explore/"]):not([href*="/direct/"]):not([href*="/audio/"])');
      const hasButtons = curr.querySelector('button, [role="button"]');

      if (hasAuthor && hasButtons) {
        bestContainer = curr;
        if (
          curr.tagName.toLowerCase() === 'article' ||
          curr.getAttribute('role') === 'region' ||
          curr.getAttribute('role') === 'dialog' ||
          curr.classList.contains('ig-post-card') ||
          curr.classList.contains('reel-item-container')
        ) {
          return curr;
        }
      }

      if (curr.getAttribute('role') === 'main' || curr.tagName.toLowerCase() === 'main') {
        return bestContainer || curr;
      }

      curr = curr.parentElement;
    }

    return bestContainer || video.parentElement;
  }

  /**
   * Extracts post author from an active Reel container
   */
  function extractReelAuthor(reelContainer) {
    // 1. If on dedicated /reel/ or /reels/ URL, check canonical title/og/JSON-LD first
    const isDedicatedRoute = window.location.pathname.startsWith('/reel/') ||
      (window.location.pathname.startsWith('/reels/') && !window.location.pathname.startsWith('/reels/videos'));
    if (isDedicatedRoute) {
      const canonical = extractPostAuthor(reelContainer);
      if (canonical) return canonical;
    }

    const root = reelContainer || findActiveReelContainer() || document.querySelector('article, div[role="region"]') || document.body;

    const bannedRoutes = new Set([
      'explore', 'reels', 'reel', 'direct', 'stories', 'p', 'tv', 'audio', 'videos',
      'accounts', 'developer', 'about', 'help', 'privacy', 'terms', 'api', 'notifications', 'create'
    ]);

    // 2. Avatar profile picture alt text on Reel overlay (reliable creator handle cue)
    const avatarImgs = Array.from(root.querySelectorAll('img[alt*="profile picture" i], img[alt*="的照片" i], img[alt*="大头贴" i], img[alt*="プロフィール写真" i]'));
    for (const avatarImg of avatarImgs) {
      if (isInsideCommentsSection(avatarImg) || avatarImg.closest('.instareply-card-overlay')) continue;
      const alt = avatarImg.getAttribute('alt') || '';
      const m = alt.match(/([a-zA-Z0-9._]+)(?:'s profile picture|的(?:大头贴|照片)|のプロフィール写真)/i);
      if (m && m[1] && !bannedRoutes.has(m[1].toLowerCase())) {
        return m[1];
      }
    }

    // 3. Check for author profile link near Follow button (strictly outside comments)
    const anchors = Array.from(root.querySelectorAll('a[href^="/"]'));
    for (const a of anchors) {
      if (isInsideCommentsSection(a) || a.closest('nav, aside') || a.closest('.instareply-card-overlay')) continue;
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
      if (m && m[1]) {
        const handle = m[1];
        if (!bannedRoutes.has(handle.toLowerCase())) {
          // Check for nearby follow button
          const parent = a.closest('div, header, span');
          const hasFollowNearby = parent && Array.from(parent.parentElement?.querySelectorAll('button, [role="button"]') || []).some(btn => {
            const t = (btn.textContent || '').trim().toLowerCase();
            return ['follow', 'following', 'requested', '关注', '已关注', 'フォロー', 'suivre'].some(k => t.includes(k));
          });
          if (hasFollowNearby) {
            return handle;
          }
        }
      }
    }

    // 4. Any valid profile link on reel overlay matching anchor text
    for (const a of anchors) {
      if (isInsideCommentsSection(a) || a.closest('nav, aside') || a.closest('.instareply-card-overlay')) continue;
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
      if (m && m[1]) {
        const handle = m[1];
        if (!bannedRoutes.has(handle.toLowerCase())) {
          const text = (a.textContent || '').trim().replace(/^@/, '');
          if (text && (text.toLowerCase() === handle.toLowerCase() || a.querySelector('strong, span'))) {
            return handle;
          }
        }
      }
    }

    return extractPostAuthor(root);
  }

  /**
   * Extracts post caption from an active Reel container
   */
  function extractReelCaption(reelContainer, postAuthor = '') {
    // 1. If on dedicated /reel/ or /reels/ URL, check canonical h1/og:desc/title/JSON-LD first
    const isDedicatedRoute = window.location.pathname.startsWith('/reel/') ||
      (window.location.pathname.startsWith('/reels/') && !window.location.pathname.startsWith('/reels/videos'));
    if (isDedicatedRoute) {
      const canonical = extractPostCaption(reelContainer, postAuthor);
      if (canonical) return canonical;
    }

    const root = reelContainer || findActiveReelContainer() || document.querySelector('article, div[role="region"]') || document.body;

    // 2. Candidate caption spans on the Reel video overlay (strictly outside comments)
    const candidateSpans = Array.from(root.querySelectorAll('h1[dir="auto"], span[dir="auto"], div[dir="auto"], h1, p'));
    for (const el of candidateSpans) {
      if (
        isInsideCommentsSection(el) ||
        el.closest('button, [role="button"]') ||
        el.closest('.instareply-card-overlay') ||
        el.closest('form') ||
        el.closest('svg') ||
        el.closest('nav, aside')
      ) {
        continue;
      }

      if (el.closest('a') && !el.textContent.includes('#')) {
        continue;
      }

      const raw = cleanCaptionText(el.textContent || '').trim();
      if (!raw || raw.length < 3) continue;

      if (postAuthor && (raw.toLowerCase() === postAuthor.toLowerCase() || raw.toLowerCase() === `@${postAuthor.toLowerCase()}`)) {
        continue;
      }

      const lower = raw.toLowerCase();
      if (['follow', 'following', 'requested', 'original audio', 'audio', 'like', 'comment', 'share', 'save', 'verified', 'comments'].includes(lower)) {
        continue;
      }

      if (lower.startsWith('原声') || lower.startsWith('original audio') || lower.startsWith('audio -')) {
        continue;
      }

      if (raw.includes('#') || (raw.length >= 3 && !/^\d+[\s,.]?\d*[KkMm]?$/.test(raw))) {
        if (isValidCaption(raw, postAuthor)) {
          return raw;
        }
      }
    }

    return extractPostCaption(root, postAuthor);
  }

  /**
   * Extracts video visuals & poster for an active Reel
   */
  function extractReelVisuals(reelContainer, activeVideo) {
    const root = reelContainer || findActiveReelContainer() || document.body;
    const video = activeVideo || root.querySelector('video') || findActiveReelVideo();
    let thumbnailUrl = '';
    let description = '';

    // 1. Check meta tags (authoritative for dedicated /reel/ and /reels/ routes)
    const ogImage = document.querySelector('meta[property="og:image"]')?.content ||
      document.querySelector('meta[name="twitter:image"]')?.content;
    if (ogImage && ogImage.startsWith('http')) {
      thumbnailUrl = ogImage;
    }

    const ogDesc = document.querySelector('meta[property="og:description"]')?.content || '';
    const imgAltMatch = ogDesc.match(/(?:Photo|Video) (?:by|shared by) .+?: (.+)$/i);
    if (imgAltMatch && imgAltMatch[1] && imgAltMatch[1].length > 8) {
      description = imgAltMatch[1].trim();
    }

    // 2. Video element poster
    if (video) {
      const poster = video.getAttribute('poster') || video.poster;
      if (poster && poster.startsWith('http')) {
        thumbnailUrl = poster;
      }
    }

    // 3. Fallback to large image in reel root outside comments
    if (!thumbnailUrl && root) {
      const img = root.querySelector('img[src*="cdninstagram.com"]:not([alt*="profile"]):not([alt*="avatar"]):not([alt*="大头贴"])');
      if (img && img.src && !isInsideCommentsSection(img) && !img.closest('.instareply-card-overlay')) {
        thumbnailUrl = img.src;
      }
    }

    return {
      mediaType: 'video',
      thumbnailUrl,
      description: description || 'Instagram Reel video'
    };
  }

  /**
   * Finds the closest Instagram post or dialog container for a given element
   */
  function findPostContainer(el) {
    if (el && el.closest) {
      // 1. Direct parent article / feed post (highest priority when interacting with feed post)
      const parentArticle = el.closest('article') || el.closest('.ig-post-card');
      if (parentArticle) return parentArticle;

      // 2. Direct comments drawer or modal dialog
      const parentModal = el.closest('div[role="dialog"]');
      if (parentModal) {
        const modalArticle = parentModal.querySelector('article, .ig-post-card');
        if (modalArticle) return modalArticle;

        const heading = parentModal.querySelector('h1, h2, h3, [role="heading"]');
        const headingText = (heading?.textContent || '').trim().toLowerCase();
        const isCommentsDrawer = (
          headingText === 'comments' ||
          headingText === '留言' ||
          headingText === 'コメント' ||
          headingText === 'comentarios' ||
          !parentModal.querySelector('video')
        );

        if (isCommentsDrawer || window.location.pathname.startsWith('/reel') || window.location.pathname.startsWith('/reels')) {
          const activeVideo = findActiveReelVideo();
          if (activeVideo) {
            const activeReel = findActiveReelContainer(activeVideo);
            if (activeReel) return activeReel;
          }
        }

        return parentModal;
      }

      // 3. On reel routes, resolve to active Reel container
      if (window.location.pathname.startsWith('/reel') || window.location.pathname.startsWith('/reels')) {
        const activeVideo = findActiveReelVideo();
        if (activeVideo) {
          const activeReel = findActiveReelContainer(activeVideo);
          if (activeReel) return activeReel;
        }
      }

      // 4. Direct parent main container on dedicated post route
      if (isDedicatedPostOrReelRoute()) {
        const pageArticle = document.querySelector('article');
        if (pageArticle) return pageArticle;
        const parentMain = el.closest('main') || el.closest('div[role="main"]');
        if (parentMain) return parentMain;
      }
    }

    // 5. Active Reel on screen if on /reel/ or /reels/ route
    if (window.location.pathname.includes('/reel') || window.location.pathname.includes('/reels')) {
      const activeVideo = findActiveReelVideo();
      if (activeVideo) {
        const activeReel = findActiveReelContainer(activeVideo);
        if (activeReel) return activeReel;
      }
    }

    // 6. Check if an active modal dialog is open
    const openModal = document.querySelector('div[role="dialog"] article') || document.querySelector('div[role="dialog"]');
    if (openModal && openModal.querySelector('video, article, .ig-post-card, img')) {
      return openModal.querySelector('article') || openModal;
    }

    // 7. Fallback on dedicated single-post or reel URL
    if (isDedicatedPostOrReelRoute()) {
      return document.querySelector('article') ||
        document.querySelector('main') ||
        document.querySelector('div[role="main"]') ||
        document.querySelector('.ig-post-card') || null;
    }

    return null;
  }

  /**
   * Validates if a text string is a real Instagram post caption and not a username, handle, or button label
   */
  function isValidCaption(text, author = '') {
    if (!text) return false;
    const trimmed = text.trim();

    // Must have at least 3 characters
    if (trimmed.length < 3) return false;

    // Must not be the post author handle or current user
    if (author) {
      const cleanAuthor = author.toLowerCase().replace(/^@/, '');
      const cleanTrimmed = trimmed.toLowerCase().replace(/^@/, '');
      if (cleanTrimmed === cleanAuthor) return false;
    }

    // Must not be a single username handle or single token without spaces/emojis/punctuation
    if (/^@?[a-zA-Z0-9._]{1,35}$/.test(trimmed)) {
      return false;
    }

    // Must not be an Instagram UI or navigation label
    const lower = trimmed.toLowerCase();
    const banned = [
      'instagram', 'follow', 'following', 'message', 'view profile',
      'posts', 'reels', 'tagged', 'verified', 'switch accounts',
      'log in', 'sign up', 'search', 'explore', 'notifications',
      'reply', 'ai reply', 'add a comment',
      'quick reactions', 'quick reaction', 'reactions', 'reaction',
      'reacciones rápidas', 'reacción rápida', 'reações rápidas',
      'schnelle reaktionen', 'réactions rapides', 'reazioni rapide',
      'クイックリアクション', '快捷回覆', '快捷回复', '快速反應', '快速反应', '빠른 공감',
      'watch full reel', 'watch reel', 'watch full video', 'watch video', 'watch on instagram',
      'play reel', 'view post', 'see post', 'view full post'
    ];
    if (banned.includes(lower)) return false;

    if (
      lower.startsWith('view all') ||
      lower.startsWith('liked by') ||
      lower.endsWith('likes') ||
      lower.endsWith('others') ||
      lower.includes('view more comments') ||
      lower.includes('see translation') ||
      lower.includes('quick reaction') ||
      lower.includes('reacciones rápidas') ||
      /^(watch|play|see|view)\s+(full\s+)?(reel|video|post|photo|clip)(\s+on\s+instagram)?$/i.test(lower) ||
      /^(view|visit)\s+(shop|product|products|store|link|website)$/i.test(lower)
    ) {
      return false;
    }

    const hasSpaces = /\s/.test(trimmed);
    const isCjk = /[\u4e00-\u9fff\u3040-\u30ff]/.test(trimmed);
    const hasEmoji = /\p{Extended_Pictographic}/u.test(trimmed);
    if (!hasSpaces && !hasEmoji && (!isCjk || trimmed.length < 3)) {
      if (/^[a-zA-Z0-9._]+$/.test(trimmed)) return false;
    }

    return true;
  }

  /**
   * Scans all comments in the post/reels comment thread and extracts all comments authored by the creator.
   * Creators frequently share context across their first comment, pinned notes, and follow-up replies.
   */
  function extractAllAuthorComments(container, postAuthor = '') {
    if (!container) return [];
    const cleanAuthor = (postAuthor || extractPostAuthor(container) || '').trim().replace(/^@/, '');
    if (!cleanAuthor) return [];

    const foundComments = [];
    const seenTexts = new Set();

    // Check candidate roots: the post container and any active comments dialog
    const roots = [container];
    const commentsDialog = document.querySelector('div[role="dialog"]');
    if (commentsDialog && commentsDialog !== container) {
      roots.push(commentsDialog);
    }

    for (const root of roots) {
      // 1. Find all author links in the comments area outside header/form
      const authorLinks = root.querySelectorAll(`
        a[href*="/${cleanAuthor}/"],
        a[href*="/${cleanAuthor}"],
        a[href$="/${cleanAuthor}"]
      `);

      for (const link of authorLinks) {
        if (
          link.closest('header') ||
          link.closest('.ig-post-header') ||
          link.closest('form') ||
          link.closest('.instareply-card-overlay')
        ) {
          continue;
        }

        const commentItem = findCommentContainer(link) ||
          link.closest('li') ||
          link.closest('.ig-comment') ||
          link.closest('ul > div');

        if (!commentItem) continue;

        const commentText = extractCommentTextFromContainer(commentItem, cleanAuthor);
        if (commentText && commentText.length > 2 && !isCommentMetadata(commentText, cleanAuthor)) {
          const lower = commentText.toLowerCase();
          if (!seenTexts.has(lower)) {
            seenTexts.add(lower);
            foundComments.push(commentText);
          }
        }
      }

      // 2. Scan root comment rows (where Instagram caption row or pinned comments might lack explicit username anchor)
      const topItems = root.querySelectorAll(
        'ul > div, ul > li, .ig-comments-section > div, .ig-comments-section > li'
      );

      for (let i = 0; i < Math.min(topItems.length, 6); i++) {
        const item = topItems[i];
        if (
          item.closest('header') ||
          item.closest('.ig-post-header') ||
          item.closest('form') ||
          item.closest('.instareply-card-overlay')
        ) {
          continue;
        }

        const authorEl = item.querySelector('a[href*="/"] strong, a[href*="/"] span, a[role="link"], strong');
        const itemAuthor = authorEl ? authorEl.textContent.trim().replace(/^@/, '') : '';

        const isAuthorMatch = itemAuthor && (
          itemAuthor.toLowerCase() === cleanAuthor.toLowerCase() ||
          itemAuthor.toLowerCase().includes(cleanAuthor.toLowerCase())
        );

        const hasReplyBtn = Boolean(
          Array.from(item.querySelectorAll('button, [role="button"], span')).some(b => {
            const t = b.textContent?.trim().toLowerCase();
            return t === 'reply';
          })
        );

        if (isAuthorMatch || (!hasReplyBtn && i === 0)) {
          const text = extractCommentTextFromContainer(item, itemAuthor || cleanAuthor);
          if (text && text.length > 2 && !isCommentMetadata(text, cleanAuthor)) {
            const lower = text.toLowerCase();
            if (!seenTexts.has(lower)) {
              seenTexts.add(lower);
              if (!hasReplyBtn && i === 0) {
                foundComments.unshift(text);
              } else {
                foundComments.push(text);
              }
            }
          }
        }
      }
    }

    return foundComments;
  }

  function extractAuthorFirstComment(container, postAuthor = '') {
    const all = extractAllAuthorComments(container, postAuthor);
    return all.length > 0 ? all[0] : '';
  }

  /**
   * Robust multi-layer extraction of the Instagram post caption and all author comments
   */
  function extractPostCaption(container, knownAuthor = '') {
    if (!container) return '';
    const author = (knownAuthor || extractPostAuthor(container) || '').trim().replace(/^@/, '');
    const isDedicatedPost = isDedicatedPostOrReelRoute();

    let standardCaption = '';

    // 1. Instagram SEO & Accessibility heading (<h1 dir="auto">)
    // On dedicated post pages and modal dialogs, Instagram renders the canonical post caption as an <h1>
    const articleEl = container.matches && container.matches('article, div[role="dialog"]') ? container : (container.querySelector('article, div[role="dialog"]') || container);
    const h1 = articleEl.querySelector('h1[dir="auto"], h1');
    if (h1 && !h1.closest('header') && !h1.closest('.ig-post-header')) {
      const h1Text = cleanCaptionText(h1.textContent?.trim() || '');
      if (isValidCaption(h1Text, author)) {
        standardCaption = h1Text;
      }
    }

    // 2. Open Graph description & document.title on dedicated post/reel URLs (authoritative)
    if (!standardCaption && isDedicatedPost) {
      const ogDesc = document.querySelector('meta[property="og:description"]')?.content ||
        document.querySelector('meta[name="description"]')?.content || '';
      if (ogDesc) {
        // IG format: "1,234 likes, 56 comments - user on Date: \"Caption here\""
        const quoteMatch = ogDesc.match(/:\s*[“"']([^”"']{3,})[”"']/);
        if (quoteMatch && quoteMatch[1]) {
          const cleaned = cleanCaptionText(quoteMatch[1]);
          if (isValidCaption(cleaned, author)) {
            standardCaption = cleaned;
          }
        } else {
          const descMatch = ogDesc.match(/-\s*[^:]+:\s*(.+)$/) || ogDesc.match(/shared a post on Instagram:\s*(.+)$/);
          if (descMatch && descMatch[1]) {
            const cleaned = cleanCaptionText(descMatch[1]);
            if (isValidCaption(cleaned, author)) {
              standardCaption = cleaned;
            }
          }
        }
      }

      if (!standardCaption && document.title) {
        const titleQuote = document.title.match(/:\s*[“"']([^”"']{3,})[”"']/);
        if (titleQuote && titleQuote[1]) {
          const cleaned = cleanCaptionText(titleQuote[1]);
          if (isValidCaption(cleaned, author)) {
            standardCaption = cleaned;
          }
        }
      }

      // Try JSON-LD structured data on direct post/reel pages
      if (!standardCaption) {
        try {
          const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
          for (const script of jsonLdScripts) {
            const data = JSON.parse(script.textContent || '{}');
            const cap = data.headline || data.articleBody || data.caption || data.description;
            if (cap && typeof cap === 'string') {
              const cleaned = cleanCaptionText(cap);
              if (isValidCaption(cleaned, author)) {
                standardCaption = cleaned;
                break;
              }
            }
          }
        } catch (_) { }
      }
    }

    // 3. Feed post caption structure (right after the author username link)
    if (!standardCaption) {
      const authorLinks = articleEl.querySelectorAll('a[role="link"], header a, .ig-post-header strong');
      for (const link of authorLinks) {
        // Exclude comment items and modal overlays
        if (link.closest('ul') || link.closest('li') || link.closest('.instareply-card-overlay')) continue;

        // Verify that this link belongs to the post author
        const href = link.getAttribute('href') || '';
        const match = href.match(/(?:instagram\.com|^)\/([a-zA-Z0-9._]+)\/?$/);
        const linkHandle = (match ? match[1] : (link.textContent || '')).replace(/^@/, '').trim().toLowerCase();
        if (author && linkHandle && linkHandle !== author.toLowerCase()) {
          continue;
        }

        const parentContainer = link.parentElement;
        if (parentContainer && !parentContainer.closest('header') && !parentContainer.closest('.ig-post-header')) {
          const captionSpan = parentContainer.querySelector('span[dir="auto"], span');
          if (captionSpan) {
            const txt = cleanCaptionText(captionSpan.textContent?.trim() || '');
            if (isValidCaption(txt, author)) {
              standardCaption = txt;
              break;
            }
          }
        }
      }
    }

    // 4. Scan content spans inside article (filtering out metadata, comments, forms, and buttons)
    if (!standardCaption) {
      const dirSpans = articleEl.querySelectorAll('span[dir="auto"]');
      for (const span of dirSpans) {
        if (
          span.closest('form') ||
          span.closest('ul') ||
          span.closest('li') ||
          span.closest('.instareply-card-overlay') ||
          span.closest('button') ||
          span.closest('header')
        ) {
          continue;
        }
        const txt = cleanCaptionText(span.textContent?.trim() || '');
        if (
          isValidCaption(txt, author) &&
          !txt.startsWith('View all') &&
          !txt.startsWith('Liked by') &&
          !txt.endsWith('likes') &&
          !txt.endsWith('others') &&
          !txt.includes('See translation')
        ) {
          standardCaption = txt;
          break;
        }
      }
    }

    // 5. Post main image alt text fallback
    if (!standardCaption) {
      const imgAlt = articleEl.querySelector('img[alt]')?.getAttribute('alt');
      if (imgAlt && imgAlt.length > 25) {
        const captionMatch = imgAlt.match(/Caption:\s*(.+)$/i) || imgAlt.match(/Photo (?:shared|by) [^.]+.\s*(.+)$/i);
        if (captionMatch && captionMatch[1]) {
          const cleaned = cleanCaptionText(captionMatch[1]);
          if (isValidCaption(cleaned, author)) {
            standardCaption = cleaned;
          }
        }
      }
    }

    // 6. Scan and append any genuine additional author comments (excluding the caption itself)
    const authorComments = extractAllAuthorComments(articleEl, author);
    const uniqueAuthorComments = authorComments.filter(c => {
      if (!standardCaption) return true;
      const lowerC = c.trim().toLowerCase();
      const lowerStd = standardCaption.trim().toLowerCase();
      return lowerC !== lowerStd && !lowerStd.includes(lowerC) && !lowerC.includes(lowerStd);
    });

    if (uniqueAuthorComments.length === 0) {
      return standardCaption || (authorComments[0] || '');
    }

    if (!standardCaption) {
      if (uniqueAuthorComments.length === 1) {
        return uniqueAuthorComments[0];
      }
      return uniqueAuthorComments.map((c, idx) => `[Author Comment #${idx + 1}]:\n${c}`).join('\n\n');
    }

    if (uniqueAuthorComments.length === 1) {
      return `${standardCaption}\n\n[Author's Comment]:\n${uniqueAuthorComments[0]}`;
    }

    const commentsBlock = uniqueAuthorComments.map((c, idx) => `[Author Comment #${idx + 1}]:\n${c}`).join('\n\n');
    return `${standardCaption}\n\n${commentsBlock}`;
  }

  /**
   * Extracts post author username from post header or metadata
   */
  function extractPostAuthor(container) {
    if (!container) container = document.querySelector('article') || document.querySelector('main') || document.querySelector('div[role="main"]') || document.body;

    const bannedRoutes = new Set([
      'explore', 'reels', 'reel', 'direct', 'stories', 'p', 'tv',
      'accounts', 'developer', 'about', 'help', 'privacy', 'terms', 'api', 'notifications', 'create'
    ]);

    const isDedicatedPost = isDedicatedPostOrReelRoute();

    const cleanCandidate = (handle) => {
      if (!handle) return '';
      const clean = handle.replace(/^@/, '').trim();
      if (/^[a-zA-Z0-9._]+$/.test(clean) && !bannedRoutes.has(clean.toLowerCase())) {
        return clean;
      }
      return '';
    };

    // 0. Extract author directly from /<username>/p/<id>/ or /<username>/reel/<id>/ URL
    const userPathMatch = window.location.pathname.match(/^\/([a-zA-Z0-9._]+)\/(?:p|reel|reels)\//);
    if (userPathMatch && userPathMatch[1]) {
      const c = cleanCandidate(userPathMatch[1]);
      if (c) return c;
    }

    // 1. On dedicated post/reel URLs, document.title and Open Graph title are authoritative and unpolluted
    const pageTitle = (document.title || '').trim();
    const ogTitle = document.querySelector('meta[property="og:title"]')?.content ||
      document.querySelector('meta[name="twitter:title"]')?.content || '';

    // Instagram title formats:
    // - "Name (@handle) on Instagram: ..."
    // - "handle on Instagram: ..."
    // - "handle • Instagram photos and videos"
    for (const titleCandidate of [pageTitle, ogTitle]) {
      if (!titleCandidate) continue;
      // Match (@handle) before "on Instagram" or ":"
      const parenMatch = titleCandidate.match(/^.+?\(@([a-zA-Z0-9._]+)\)/);
      if (parenMatch && parenMatch[1]) {
        const c = cleanCandidate(parenMatch[1]);
        if (c) return c;
      }
      // Match "handle on Instagram"
      const onIgMatch = titleCandidate.match(/^([a-zA-Z0-9._]+)\s+on\s+Instagram/i);
      if (onIgMatch && onIgMatch[1]) {
        const c = cleanCandidate(onIgMatch[1]);
        if (c) return c;
      }
      // Match "handle • Instagram"
      const dotIgMatch = titleCandidate.match(/^([a-zA-Z0-9._]+)\s*•\s*Instagram/i);
      if (dotIgMatch && dotIgMatch[1]) {
        const c = cleanCandidate(dotIgMatch[1]);
        if (c) return c;
      }
    }

    // 2. Try JSON-LD structured data on direct post/reel page
    try {
      const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (const script of jsonLdScripts) {
        const data = JSON.parse(script.textContent || '{}');
        const authorObj = data.author || data.creator;
        if (authorObj) {
          const handle = authorObj.identifier?.value || authorObj.alternateName || authorObj.name;
          const c = cleanCandidate(handle);
          if (c) return c;
        }
      }
    } catch (_) { }

    // 3. Try post header links inside container or article (strictly inside header)
    const headerLinks = container.querySelectorAll(
      'header a[href^="/"], .ig-post-header a[href^="/"], header a[role="link"], .ig-post-header a'
    );
    for (const link of headerLinks) {
      if (link.closest('.instareply-card-overlay') || link.closest('li') || link.closest('.ig-comment')) continue;
      const href = link.getAttribute('href') || '';
      const match = href.match(/(?:instagram\.com|^)\/([a-zA-Z0-9._]+)\/?$/);
      if (match && match[1]) {
        const c = cleanCandidate(match[1]);
        if (c) return c;
      }
    }

    // 4. Feed post fallback: only scan links outside comment lists and forms
    if (!isDedicatedPost) {
      const allLinks = container.querySelectorAll('a[role="link"][href^="/"], a[href^="/"]');
      for (const link of allLinks) {
        if (
          link.closest('.instareply-card-overlay') ||
          link.closest('li') ||
          link.closest('ul') ||
          link.closest('form') ||
          link.closest('.ig-comment')
        ) continue;
        const href = link.getAttribute('href') || '';
        const match = href.match(/(?:instagram\.com|^)\/([a-zA-Z0-9._]+)\/?$/);
        if (match && match[1]) {
          const c = cleanCandidate(match[1]);
          if (c) return c;
        }
      }
    }

    return '';
  }

  function cleanCaptionText(text) {
    if (!text) return '';
    return text
      .replace(/\s*…\s*more$/i, '')
      .replace(/\s*more$/i, '')
      .replace(/\s*See translation$/i, '')
      .trim();
  }

  /**
   * Extracts visual context from the post (photo alt text, scene tags, video type, thumbnail)
   */
  function extractPostVisuals(container) {
    const isDedicatedPost = isDedicatedPostOrReelRoute();

    // Find the closest article or media root
    let target = container ? (container.closest('article') || (container.matches && container.matches('article') ? container : null)) : null;
    if (!target && isDedicatedPost) {
      target = document.querySelector('article') || document.querySelector('main') || document.querySelector('div[role="main"]') || document.body;
    }
    if (!target) target = container || document.body;

    let description = '';
    let thumbnailUrl = '';
    let mediaType = 'image';

    const currentPostId = extractPostIdentifier(target);

    // 1. Check for video or reel
    const video = target.querySelector('video') || (isDedicatedPost ? document.querySelector('article video, video') : null);
    if (video) {
      mediaType = 'video';
      if (video.poster) thumbnailUrl = video.poster;
    }

    // 2. Scan media images for visual descriptions and thumbnails
    const images = Array.from(target.querySelectorAll('img')).filter(img => {
      if (img.closest('.instareply-card-overlay')) return false;

      // Filter out images inside suggested post links ("More posts from...")
      const parentLink = img.closest('a[href*="/p/"], a[href*="/reel/"]');
      if (parentLink) {
        const href = parentLink.getAttribute('href') || '';
        if (currentPostId && !href.includes(currentPostId)) return false;
      }

      const alt = (img.getAttribute('alt') || '').toLowerCase();
      if (alt.includes('profile picture') || alt.includes('avatar')) return false;
      if (!img.src || img.src.startsWith('data:image/svg')) return false;
      // Filter out small action icons
      if (img.clientWidth > 0 && img.clientWidth < 80 && img.clientHeight > 0 && img.clientHeight < 80) return false;
      return true;
    });

    if (images.length > 0) {
      // Sort images by rendered/natural area to prioritize the main post photo over icons
      const sorted = [...images].sort((a, b) => {
        const areaA = (a.naturalWidth || a.clientWidth || 50) * (a.naturalHeight || a.clientHeight || 50);
        const areaB = (b.naturalWidth || b.clientWidth || 50) * (b.naturalHeight || b.clientHeight || 50);
        return areaB - areaA;
      });

      if (!thumbnailUrl && sorted[0]?.src) {
        thumbnailUrl = sorted[0].src;
      }

      // Check all candidate images for auto-generated alt text (multi-language support)
      for (const img of sorted) {
        const alt = img.getAttribute('alt') || '';
        if (alt) {
          // English: "May be an image of..."
          // Japanese: "画像に含まれている可能性があるもの:..." or "写真:..."
          // Chinese: "可能包含：..."
          // Spanish: "Puede ser una imagen de..."
          const match = alt.match(/(?:May be an? (?:image|photo|graphic|video) of|画像に含まれている可能性があるもの:?|可能包含：?|Puede ser una imagen de)\s*([^.]+)/i);
          if (match && match[1]) {
            description = match[1].trim();
            break;
          } else if (alt.length > 12 && !alt.toLowerCase().includes('profile picture')) {
            const cleanAlt = alt.replace(/^Photo (?:shared|by) [^.]+?\s*(?:on [^.]+?\.)?\s*/i, '').trim();
            if (cleanAlt.length > 5) {
              description = cleanAlt;
            } else {
              description = alt.trim();
            }
            break;
          }
        }
      }
    }

    // 3. Fallback: Open Graph meta tags (essential for dedicated /p/ or /reel/ URLs)
    if (isDedicatedPost || !thumbnailUrl) {
      if (!thumbnailUrl) {
        const ogImage = document.querySelector('meta[property="og:image"]')?.content ||
          document.querySelector('meta[name="twitter:image"]')?.content;
        if (ogImage && ogImage.startsWith('http')) {
          thumbnailUrl = ogImage;
        }
      }
      if (!description) {
        const ogDesc = document.querySelector('meta[property="og:description"]')?.content || '';
        const imgAltMatch = ogDesc.match(/(?:Photo|Video) (?:by|shared by) .+?: (.+)$/i);
        if (imgAltMatch && imgAltMatch[1] && imgAltMatch[1].length > 8) {
          description = imgAltMatch[1].trim();
        }
      }
    }

    // 4. Check aria-label descriptions
    if (!description) {
      const imgRole = target.querySelector('[role="img"][aria-label]');
      if (imgRole) {
        const label = imgRole.getAttribute('aria-label') || '';
        if (label && label.length > 12 && !label.toLowerCase().includes('profile')) {
          description = label.trim();
        }
      }
    }

    return {
      description,
      thumbnailUrl,
      mediaType
    };
  }

  /**
   * Attempts to detect the currently logged in Instagram user's username
   */
  function detectCurrentUser() {
    try {
      const profileLinks = document.querySelectorAll('a[href^="/"][role="link"], nav a[href^="/"]');
      for (const link of profileLinks) {
        const href = link.getAttribute('href') || '';
        if (
          href === '/' ||
          href.startsWith('/explore') ||
          href.startsWith('/reels') ||
          href.startsWith('/direct') ||
          href.startsWith('/notifications') ||
          href.startsWith('/create')
        ) {
          continue;
        }
        const avatarImg = link.querySelector('img[alt*="profile picture" i]');
        if (avatarImg) {
          const matched = href.match(/^\/([a-zA-Z0-9._]+)\/?$/);
          if (matched && matched[1]) {
            return matched[1];
          }
        }
      }
    } catch (_) { }
    return '';
  }

  /**
   * Determines the precise interaction role and relationship:
   * - Commenting directly on someone's post vs replying to an individual comment
   * - Whether the current user is the post creator or an outside visitor
   */
  function determineReplyRelationship({ contextType, isSpecificCommentReply, author, postAuthor, incomingText = '' }) {
    const currentUsername = detectCurrentUser();
    const isCurrentUserPostAuthor = Boolean(
      currentUsername &&
      postAuthor &&
      currentUsername.toLowerCase() === postAuthor.toLowerCase()
    );

    let replyMode = 'post_comment'; // 'post_draft' | 'new_message' | 'post_comment' | 'comment_reply' | 'dm' | 'story_reply'
    let relationshipSummary = '';
    let target = '';

    if (contextType === 'post_draft') {
      replyMode = 'post_draft';
      target = 'New Post';
      relationshipSummary = 'Drafting a new original post';
    } else if (contextType === 'new_message' || (contextType === 'dm' && !String(incomingText || '').trim())) {
      replyMode = 'new_message';
      target = author || 'Recipient';
      relationshipSummary = author ? `Drafting a new message to ${author}` : 'Drafting a new message';
    } else if (contextType === 'story') {
      replyMode = 'story_reply';
      target = postAuthor || author || 'Story Author';
      if (isCurrentUserPostAuthor) {
        relationshipSummary = `Replying to your own Story (@${postAuthor})`;
      } else if (postAuthor) {
        relationshipSummary = `Replying to @${postAuthor}'s Story (sent via DM)`;
      } else {
        relationshipSummary = `Replying to Story (sent via DM)`;
      }
    } else if (contextType === 'dm') {
      replyMode = 'dm';
      relationshipSummary = author ? `Direct Message with @${author}` : 'Direct Message Conversation';
      target = author || 'Chat partner';
    } else if (isSpecificCommentReply) {
      replyMode = 'comment_reply';
      target = author;
      if (isCurrentUserPostAuthor) {
        relationshipSummary = `Replying as Creator (@${postAuthor}) to @${author}`;
      } else if (postAuthor && postAuthor !== author) {
        relationshipSummary = `Replying to @${author}'s comment on @${postAuthor}'s post`;
      } else {
        relationshipSummary = `Replying to @${author}'s comment`;
      }
    } else {
      replyMode = 'post_comment';
      target = postAuthor || 'Post';
      if (isCurrentUserPostAuthor) {
        relationshipSummary = `Commenting on your own post (@${postAuthor})`;
      } else if (postAuthor) {
        relationshipSummary = `Commenting on @${postAuthor}'s post`;
      } else {
        relationshipSummary = `Commenting on this post`;
      }
    }

    return {
      replyMode,
      currentUsername,
      isCurrentUserPostAuthor,
      relationshipSummary,
      target
    };
  }

  /**
   * Opens or toggles the AI Reply Assistant Card
   */
  async function openAssistantCard(inputEl, contextType, triggerBtn, specificComment = null) {
    const currentPostId = contextType === 'story'
      ? extractStoryIdentifier(inputEl || triggerBtn, specificComment?.author)
      : (contextType === 'dm'
        ? extractDmIdentifier(inputEl || triggerBtn, specificComment?.author)
        : extractPostIdentifier(findPostContainer(inputEl || triggerBtn)));

    // If card is already open on this input/comment for the SAME post/thread, toggle it closed
    if (
      activeCard &&
      activeInputTarget === inputEl &&
      !specificComment &&
      lastContextData &&
      lastContextData.postId === currentPostId
    ) {
      closeCard();
      return;
    }

    closeCard();
    activeInputTarget = inputEl;
    currentVariation = 0;

    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    // Auto-detect and correct contextType if interacting with an Instagram Story
    const ariaLabel = (inputEl?.getAttribute?.('aria-label') || '').toLowerCase();
    const placeholder = (inputEl?.getAttribute?.('placeholder') || '').toLowerCase();
    const ariaPlaceholder = (inputEl?.getAttribute?.('aria-placeholder') || '').toLowerCase();
    const isStoryContext = activePlat === 'instagram' && (
      contextType === 'story' ||
      triggerBtn?.dataset?.contextType === 'story' ||
      triggerBtn?.classList?.contains('instareply-story-shortcut-btn') ||
      window.location.pathname.includes('/stories') ||
      Boolean(inputEl?.closest?.('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]')) ||
      Boolean(triggerBtn?.closest?.('.ig-story-composer, .ig-story-viewer, [data-testid="story-viewer"]')) ||
      ariaLabel.includes('reply to') ||
      placeholder.includes('reply to') ||
      ariaPlaceholder.includes('reply to') ||
      ariaLabel.includes('responder a') ||
      placeholder.includes('responder a')
    );

    if (isStoryContext) {
      contextType = 'story';
    }

    // Fetch Initial Config first so we know user preferences
    const config = await getConfig();
    currentTone = config.defaultTone || 'friendly';
    currentStance = config.defaultStance || 'positive';
    currentLanguage = config.replyLanguage || 'auto';
    currentPersona = config.activePersona || 'auto';
    const shouldIncludeCaption = config.includePostCaption !== false;

    // 1. Locate standard post container (feed post, photo modal, reels, etc.) or story
    let postContainer = null;
    let postAuthor = '';
    let postCaption = '';
    let postVisuals = { description: '', thumbnailUrl: '', mediaType: 'image' };

    if (activePlat !== 'instagram') {
      const adapter = (typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
        ? SocialPlatformDetector.getAdapter(activePlat)
        : null;
      postContainer = (shouldIncludeCaption && adapter && typeof adapter.findPostContainer === 'function')
        ? adapter.findPostContainer(inputEl || triggerBtn)
        : null;
    } else if (contextType === 'story') {
      const storyContainer = findActiveStoryContainer(inputEl || triggerBtn);
      postAuthor = extractStoryAuthor(storyContainer, inputEl || triggerBtn);
      postCaption = extractStoryCaption(storyContainer, postAuthor);
      postVisuals = extractStoryVisuals(storyContainer);
      postContainer = storyContainer;

      // Pause story playback: focus input and pause any active video
      try {
        if (inputEl && typeof inputEl.focus === 'function') {
          inputEl.focus();
        }
        const activeVideo = storyContainer?.querySelector('video');
        if (activeVideo && !activeVideo.paused) {
          activeVideo.pause();
          activeVideo.dataset.instareplyPaused = 'true';
        }
      } catch (_) { }
    } else if (contextType === 'dm') {
      const threadContainer = findActiveDmThreadContainer(inputEl || triggerBtn);
      postAuthor = extractDmPartner(threadContainer, inputEl);
      postContainer = threadContainer;
    } else {
      postContainer = shouldIncludeCaption ? findPostContainer(inputEl || triggerBtn) : null;
      if (postContainer) {
        const isReel = isReelContainer(postContainer);

        if (isReel) {
          const activeReel = findActiveReelContainer() || postContainer;
          postAuthor = extractReelAuthor(activeReel) || extractReelAuthor(postContainer);
          postCaption = extractReelCaption(activeReel, postAuthor) || extractReelCaption(postContainer, postAuthor);
          postVisuals = extractReelVisuals(activeReel, findActiveReelVideo());
        } else {
          postAuthor = extractPostAuthor(postContainer);
          postCaption = extractPostCaption(postContainer, postAuthor);
          postVisuals = extractPostVisuals(postContainer);
        }
      }

      // Direct page fallbacks for dedicated /p/, /reel/, and /reels/ routes
      if (isDedicatedPostOrReelRoute()) {
        if (!postVisuals.thumbnailUrl || !postVisuals.description || postVisuals.description === 'Instagram Reel video') {
          const canonicalVisuals = extractPostVisuals(postContainer || document.querySelector('main, article, div[role="main"]') || document.body);
          if (canonicalVisuals.thumbnailUrl && !postVisuals.thumbnailUrl) postVisuals.thumbnailUrl = canonicalVisuals.thumbnailUrl;
          if (canonicalVisuals.description && (!postVisuals.description || postVisuals.description === 'Instagram Reel video')) {
            postVisuals.description = canonicalVisuals.description;
          }
        }
        if (!postAuthor) {
          postAuthor = extractPostAuthor(postContainer || document.querySelector('main, article, div[role="main"]') || document.body);
        }
        if (!postCaption) {
          postCaption = extractPostCaption(postContainer || document.querySelector('main, article, div[role="main"]') || document.body, postAuthor);
        }
      }

      // 2. Scan author comments across the thread or comments drawer if caption is still missing
      if (!postCaption && postContainer && postAuthor) {
        const authorComments = extractAllAuthorComments(postContainer, postAuthor);
        if (authorComments.length > 0) {
          postCaption = authorComments.map((c, idx) => `[Author Comment #${idx + 1}]:\n${c}`).join('\n\n');
        }
      }
    }

    const postId = contextType === 'story'
      ? extractStoryIdentifier(inputEl || triggerBtn, postAuthor)
      : (contextType === 'dm'
        ? extractDmIdentifier(inputEl || triggerBtn, specificComment?.author || postAuthor)
        : extractPostIdentifier(postContainer, postAuthor, postCaption));

    // Extract Context
    let context;
    if (specificComment) {
      const rawDraft = getElementValue(inputEl).trim();
      let cleanDraft = rawDraft.replace(new RegExp(`^@${specificComment.author}\\s*`, 'i'), '').trim();
      if (/^@?[a-zA-Z0-9._]+$/.test(cleanDraft) && cleanDraft.toLowerCase() === specificComment.author.toLowerCase()) {
        cleanDraft = '';
      }
      const userDraftHint = cleanDraft;

      const rel = determineReplyRelationship({
        contextType: contextType || 'comment',
        isSpecificCommentReply: contextType !== 'dm',
        author: specificComment.author,
        postAuthor: postAuthor || specificComment.author
      });

      let scopedPostId = postId;
      if (contextType === 'dm' && specificComment.incomingText) {
        const textHash = specificComment.incomingText.slice(0, 30).replace(/[^a-zA-Z0-9]/g, '_');
        scopedPostId = `${postId}_${textHash}`;
      }

      context = {
        contextType: contextType || 'comment',
        postId: scopedPostId,
        incomingText: specificComment.incomingText,
        author: specificComment.author,
        postCaption,
        postAuthor: postAuthor || specificComment.author,
        postVisuals,
        ...rel,
        isSpecificCommentReply: contextType !== 'dm',
        userDraftHint
      };
    } else {
      context = extractContext(inputEl, contextType, postContainer);
      const resolvedContextType = context.contextType || contextType || 'comment';
      context.contextType = resolvedContextType;
      context.postId = (resolvedContextType === 'dm' && activePlat === 'instagram')
        ? extractDmIdentifier(inputEl || triggerBtn, context.author)
        : (context.postId || postId || extractPostIdentifier(postContainer, context.postAuthor, context.postCaption));
      if (!context.postCaption) context.postCaption = postCaption;
      if (!context.postAuthor) context.postAuthor = postAuthor || context.author;
      if (!context.postVisuals) context.postVisuals = postVisuals;

      const rel = determineReplyRelationship({
        contextType: resolvedContextType,
        isSpecificCommentReply: resolvedContextType === 'post_draft' || resolvedContextType === 'new_message' ? false : Boolean(context.isSpecificCommentReply),
        author: context.author,
        postAuthor: context.postAuthor,
        incomingText: context.incomingText || ''
      });
      Object.assign(context, rel);
      contextType = resolvedContextType;
    }

    if (contextType === 'post_draft' || context.replyMode === 'post_draft') {
      currentStance = 'hook';
    }

    lastContextData = { ...context, contextType, postId: context.postId || postId };

    // If launchMode is sidepanel, open or update Chrome Side Panel instead of in-page card
    if (config.launchMode === 'sidepanel') {
      try {
        chrome.runtime.sendMessage({
          action: 'OPEN_SIDE_PANEL_FOR_REPLY',
          context: lastContextData
        });
        return;
      } catch (err) {
        console.warn('[InstaReply AI] Failed to dispatch to side panel, falling back to card:', err);
      }
    }

    // Broadcast context to side panel if already open side-by-side
    try {
      chrome.runtime.sendMessage({
        action: 'UPDATE_ACTIVE_REPLY_CONTEXT',
        context: lastContextData
      });
    } catch (_) { }

    // Create & Position Card
    activeCard = createCardDOM(context);
    document.body.appendChild(activeCard);
    positionCard(activeCard, triggerBtn, inputEl);

    // Highlight initial tone chip, stance, and language
    setCardActiveTone(activeCard, currentTone);
    setCardActiveStance(activeCard, currentStance);
    setCardActiveLanguage(activeCard, currentLanguage);

    // Trigger AI Generation
    executeReplyGeneration();
  }

  /**
   * Extracts Context: Incoming comment / post caption / DM messages, and user's draft hint
   */
  function extractContext(inputEl, contextType, postContainer = null) {
    // Read user's existing draft text in the input
    const userDraftHint = getElementValue(inputEl).trim();

    // Multi-platform Context Extraction via Unified PlatformRegistry
    const activePlat = typeof SocialPlatformDetector !== 'undefined'
      ? SocialPlatformDetector.detectPlatform()
      : 'instagram';

    const activeAdapter = (activePlat !== 'instagram' && typeof SocialPlatformDetector !== 'undefined' && typeof SocialPlatformDetector.getAdapter === 'function')
      ? SocialPlatformDetector.getAdapter(activePlat)
      : null;

    if (activeAdapter && typeof activeAdapter.extractContext === 'function') {
      const platContext = activeAdapter.extractContext(inputEl, postContainer);
      const resolvedPlatContextType = platContext.contextType || contextType || 'comment';
      const isDraftingNew = resolvedPlatContextType === 'post_draft' ||
        resolvedPlatContextType === 'new_message' ||
        (resolvedPlatContextType === 'dm' && !String(platContext.incomingText || '').trim());
      return {
        ...platContext,
        contextType: resolvedPlatContextType,
        replyMode: platContext.replyMode || (resolvedPlatContextType === 'post_draft' ? 'post_draft' : (isDraftingNew ? 'new_message' : undefined)),
        author: platContext.author || '',
        incomingText: platContext.incomingText || '',
        postCaption: platContext.postCaption || '',
        postAuthor: platContext.postAuthor || '',
        postVisuals: platContext.postVisuals || { description: '', thumbnailUrl: '', mediaType: 'image' },
        isSpecificCommentReply: isDraftingNew
          ? false
          : (typeof platContext.isSpecificCommentReply === 'boolean'
            ? platContext.isSpecificCommentReply
            : Boolean(platContext.incomingText && platContext.author && resolvedPlatContextType === 'comment')),
        userDraftHint: userDraftHint,
        platform: activePlat
      };
    }

    let incomingText = '';
    let author = '';
    let postCaption = '';
    let postAuthor = '';
    let postVisuals = { description: '', thumbnailUrl: '', mediaType: 'image' };

    if (contextType === 'story') {
      const storyContainer = (postContainer && !postContainer.closest?.('article'))
        ? postContainer
        : findActiveStoryContainer(inputEl);
      postAuthor = extractStoryAuthor(storyContainer, inputEl);
      postCaption = extractStoryCaption(storyContainer, postAuthor);
      postVisuals = extractStoryVisuals(storyContainer);
      author = postAuthor;
      incomingText = '';
    } else if (contextType === 'comment') {
      const article = postContainer || findPostContainer(inputEl);
      if (article) {
        const isReel = isReelContainer(article);

        if (isReel) {
          const activeReel = findActiveReelContainer() || article;
          postAuthor = extractReelAuthor(activeReel) || extractPostAuthor(article);
          postCaption = extractReelCaption(activeReel, postAuthor) || extractPostCaption(article, postAuthor);
          postVisuals = extractReelVisuals(activeReel, findActiveReelVideo());
        } else {
          postAuthor = extractPostAuthor(article);
          postCaption = extractPostCaption(article, postAuthor);
          postVisuals = extractPostVisuals(article);
        }
      }

      // Also fallback to canonical page metadata on dedicated post/reel routes
      if (isDedicatedPostOrReelRoute()) {
        if (!postVisuals.thumbnailUrl || !postVisuals.description || postVisuals.description === 'Instagram Reel video') {
          const canonicalVisuals = extractPostVisuals(article || document.querySelector('main, article, div[role="main"]') || document.body);
          if (canonicalVisuals.thumbnailUrl && !postVisuals.thumbnailUrl) postVisuals.thumbnailUrl = canonicalVisuals.thumbnailUrl;
          if (canonicalVisuals.description && (!postVisuals.description || postVisuals.description === 'Instagram Reel video')) {
            postVisuals.description = canonicalVisuals.description;
          }
        }
        if (!postAuthor) {
          postAuthor = extractPostAuthor(article || document.querySelector('main, article, div[role="main"]') || document.body);
        }
        if (!postCaption) {
          postCaption = extractPostCaption(article || document.querySelector('main, article, div[role="main"]') || document.body, postAuthor);
        }
      }

      // 1. Check if there is an author tagged in the input (e.g., "@username hello")
      const mentionMatch = userDraftHint.match(/^@([a-zA-Z0-9._]+)/);
      if (mentionMatch) {
        author = mentionMatch[1];
      }

      // 2. Check for Instagram's reply banner or input state near the form: e.g. "Replying to @username"
      if (!author && article) {
        const detected = detectAuthorFromInstagramReplyState(article, inputEl);
        if (detected) {
          author = detected;
        }
      }

      // 3. Resolve specific comment text from either searching article or recently cached active comment
      const currentPostId = extractPostIdentifier(article);
      if (author) {
        const found = findCommentByAuthor(article, author);
        if (found && found.incomingText) {
          incomingText = found.incomingText;
          author = found.author;
        }
      } else if (
        lastActiveCommentContext &&
        lastActiveCommentContext.incomingText &&
        lastActiveCommentContext.commentItem &&
        document.contains(lastActiveCommentContext.commentItem) &&
        (!lastActiveCommentContext.postId || !currentPostId || lastActiveCommentContext.postId === currentPostId) &&
        (Date.now() - lastActiveCommentContext.timestamp < 45000)
      ) {
        // If no @mention was in the box, but user recently clicked "Reply" on a comment in THIS post
        author = lastActiveCommentContext.author;
        incomingText = lastActiveCommentContext.incomingText;
      }

      // Fallback: If author still not found, check post author
      if (!author) {
        author = postAuthor;
      }

      if (!incomingText) {
        incomingText = '';
      }
    } else if (contextType === 'dm') {
      const threadContainer = findActiveDmThreadContainer(inputEl);
      author = extractDmPartner(threadContainer, inputEl);
      incomingText = extractDmIncomingText(threadContainer, inputEl, userDraftHint);
      postAuthor = author;
    }

    // Clean userDraftHint by removing leading @author mention or bare handle
    let cleanHint = userDraftHint;
    if (author) {
      cleanHint = cleanHint.replace(new RegExp(`^@${author}\\s*`, 'i'), '').trim();
    }
    if (/^@?[a-zA-Z0-9._]+$/.test(cleanHint) && author && cleanHint.toLowerCase() === author.toLowerCase()) {
      cleanHint = '';
    }

    const isReplyingToComment = Boolean(incomingText && author);

    return {
      platform: 'instagram',
      contextType,
      incomingText,
      author,
      postCaption,
      postAuthor,
      postVisuals,
      isSpecificCommentReply: isReplyingToComment,
      userDraftHint: cleanHint
    };
  }

  /**
   * Floating notification toast for Quick Reply events
   */
  function showQuickReplyToast(msg) {
    try {
      const existing = document.querySelector('.instareply-quick-toast');
      if (existing) existing.remove();
      const toast = document.createElement('div');
      toast.className = 'instareply-quick-toast';
      toast.textContent = msg;
      document.body.appendChild(toast);
      setTimeout(() => {
        toast.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(12px)';
        setTimeout(() => toast.remove(), 300);
      }, 2200);
    } catch (_) { }
  }

  /**
   * Trims text to fit platform length constraints (e.g. 280 for X, 500 for Threads)
   */
  function enforcePlatformLengthLimit(text, limit) {
    if (!text || typeof text !== 'string' || !limit || text.length <= limit) {
      return text;
    }
    const trimmed = text.slice(0, limit);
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
    const lastSpace = trimmed.lastIndexOf(' ');
    if (lastSpace > limit * 0.7) {
      return trimmed.slice(0, lastSpace).trim();
    }
    return trimmed.trim();
  }

  /**
   * ⚡ 1-Click Quick Reply (Direct Insert, No Popup Dialog)
   * Referencing ChatGPT AI for Instagram (MailMagic)
   * Generates AI reply in background and directly inserts into target input field.
   */
  async function generateQuickReply({ targetInput = null, contextType = 'comment', triggerBtn = null, explicitContext = null, explicitTone = null } = {}) {
    if (isQuickReplyActive) {
      console.log('[InstaReply AI] Quick reply already in-flight, skipping duplicate trigger.');
      return;
    }
    isQuickReplyActive = true;

    const originalContent = triggerBtn ? triggerBtn.innerHTML : null;
    let isIconOnly = false;

    try {
      if (!targetInput) {
        targetInput = document.querySelector(`
          form div[role="textbox"][contenteditable="true"],
          div[role="textbox"][contenteditable="true"],
          div[contenteditable="true"][aria-label*="comment" i],
          div[contenteditable="true"][data-lexical-editor="true"],
          .ig-dm-composer div[contenteditable="true"],
          form textarea,
          textarea
        `);
      }

      if (!targetInput) {
        if (triggerBtn) {
          triggerBtn.classList.add('is-error');
          setTimeout(() => triggerBtn.classList.remove('is-error'), 1500);
        }
        showQuickReplyToast('⚠️ Could not locate reply field.');
        return;
      }

      // Save initial button state for visual feedback
      isIconOnly = triggerBtn ? (
        triggerBtn.classList.contains('instareply-shortcut-btn') ||
        triggerBtn.classList.contains('instareply-icon-only') ||
        triggerBtn.classList.contains('instareply-single-icon') ||
        Boolean(triggerBtn.closest('.instareply-compact-group')) ||
        !triggerBtn.querySelector('.instareply-chip-label')
      ) : false;

      if (triggerBtn) {
        triggerBtn.classList.remove('is-success', 'is-error');
        triggerBtn.classList.add('is-loading');
        triggerBtn.disabled = true;
        if (isIconOnly) {
          triggerBtn.innerHTML = '<span class="instareply-btn-spinner"></span>';
        } else {
          triggerBtn.innerHTML = '<span class="instareply-btn-spinner"></span> <span>Drafting...</span>';
        }
      }
      const config = await getConfig();
      const extracted = extractContext(targetInput, contextType);

      // Merge explicitContext if provided (e.g. from comment row chip click)
      const contextData = {
        ...extracted,
        ...(explicitContext || {})
      };

      const resolvedQuickContextType = contextData.contextType || contextType || 'comment';
      const isQuickDraftingNew = resolvedQuickContextType === 'post_draft' ||
        resolvedQuickContextType === 'new_message' ||
        (resolvedQuickContextType === 'dm' && !String(contextData.incomingText || '').trim());
      const resolvedQuickReplyMode = contextData.replyMode || (
        resolvedQuickContextType === 'post_draft' ? 'post_draft'
          : isQuickDraftingNew ? 'new_message'
            : resolvedQuickContextType === 'story' ? 'story_reply'
              : resolvedQuickContextType === 'dm' ? 'dm'
                : 'post_comment'
      );

      // Synchronize lastContextData with active context
      lastContextData = {
        ...contextData,
        contextType: resolvedQuickContextType,
        replyMode: resolvedQuickReplyMode,
        isSpecificCommentReply: isQuickDraftingNew ? false : (contextData.isSpecificCommentReply || Boolean(contextData.author && resolvedQuickContextType === 'comment')),
        timestamp: Date.now()
      };

      const quickTone = normalizeToneName(explicitTone || config.quickReplyTone || config.defaultTone || 'friendly');
      const quickStance = resolvedQuickContextType === 'post_draft'
        ? 'hook'
        : (config.defaultStance || 'positive').toLowerCase().trim();
      const replyLanguage = config.replyLanguage || 'auto';

      let replyText = '';

      // Cache lookup
      const quickPersona = config.activePersona || 'auto';
      const cacheKey = getReplyCacheKey(
        contextData.postId || 'post',
        contextData.postAuthor || '',
        contextData.author || '',
        contextData.incomingText || '',
        quickStance,
        quickTone,
        replyLanguage,
        quickPersona
      );

      if (!contextData.userDraftHint && replyCache.has(cacheKey)) {
        const cached = replyCache.get(cacheKey);
        replyText = cached.reply;
        console.log('[InstaReply AI] ⚡ Quick Reply served from instant cache!');
      } else {
        const activePlat = contextData.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
        const effectiveLimit = contextData.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : undefined);

        const payload = {
          platform: activePlat,
          charLimit: effectiveLimit,
          contextType: resolvedQuickContextType,
          replyMode: resolvedQuickReplyMode,
          isCurrentUserPostAuthor: Boolean(contextData.isCurrentUserPostAuthor),
          relationshipSummary: contextData.relationshipSummary || '',
          incomingText: contextData.incomingText || '',
          postCaption: contextData.postCaption || '',
          postAuthor: contextData.postAuthor || '',
          postVisuals: contextData.postVisuals || { description: '', thumbnailUrl: '', mediaType: 'image' },
          author: contextData.author || '',
          isSpecificCommentReply: Boolean(lastContextData.isSpecificCommentReply),
          userDraftHint: contextData.userDraftHint || '',
          stance: quickStance,
          tone: quickTone,
          variationIndex: 0,
          postId: contextData.postId || 'post',
          replyLanguage,
          activePersona: config.activePersona || 'auto',
          myVoiceSamples: config.myVoiceSamples || '',
          knowledgeBase: config.knowledgeBase || '',
          enableMultimodalVision: config.enableMultimodalVision !== false,
          enableSpamFilter: config.enableSpamFilter !== false
        };

        let response = null;
        response = await chrome.runtime.sendMessage({
          action: 'GENERATE_REPLY',
          payload
        });
        if (config.provider === 'edge_ai' && response?.requiresPageContext) {
          response = await generateQuickReplyViaEdgeAI(payload, cacheKey);
        }

        if (response && response.success && response.reply) {
          replyText = response.reply;
          if (response.isSpamOrTroll && response.recommendedAction === 'firm_boundary') {
            showQuickReplyToast('🛡️ Anti-Troll Shield: Firm boundary reply drafted');
          }
          if (cacheKey && !payload.userDraftHint) {
            setReplyCacheEntry(cacheKey, response);
          }
        } else if (response && response.reply) {
          replyText = response.reply;
        } else {
          throw new Error(response?.error || 'Failed to generate quick reply.');
        }
      }

      if (replyText) {
        // Enforce strict limit for X (280), Google Play (350), and Threads (500)
        const activePlat = contextData.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
        const effectiveLimit = contextData.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : null);
        if (effectiveLimit && replyText.length > effectiveLimit) {
          replyText = enforcePlatformLengthLimit(replyText, effectiveLimit);
        }

        // Direct insertion into input without any popup dialog!
        insertTextIntoInstagramInput(targetInput, replyText);

        // Ensure focus on input so user can review or press Enter to post
        try {
          targetInput.focus();
        } catch (_) { }

        // Success indicator
        if (triggerBtn) {
          triggerBtn.classList.remove('is-loading');
          triggerBtn.classList.add('is-success');
          if (isIconOnly) {
            triggerBtn.innerHTML = '✓';
          } else {
            triggerBtn.innerHTML = '✓ Inserted!';
          }
        }

        showQuickReplyToast(`⚡ Reply inserted for @${contextData.author || 'comment'}`);

        setTimeout(() => {
          if (triggerBtn) {
            triggerBtn.classList.remove('is-success');
            triggerBtn.disabled = false;
            if (originalContent) triggerBtn.innerHTML = originalContent;
          }
        }, 1600);
      }
    } catch (err) {
      console.error('[InstaReply AI] Quick Reply error:', err);
      if (triggerBtn) {
        triggerBtn.classList.remove('is-loading');
        triggerBtn.classList.add('is-error');
        if (isIconOnly) {
          triggerBtn.innerHTML = '⚠️';
        } else {
          triggerBtn.innerHTML = '⚠️ Failed';
        }
        setTimeout(() => {
          triggerBtn.classList.remove('is-error');
          triggerBtn.disabled = false;
          if (originalContent) triggerBtn.innerHTML = originalContent;
        }, 2000);
      }
      showQuickReplyToast(`⚠️ Quick Reply: ${err.message || 'Error generating reply'}`);
    } finally {
      isQuickReplyActive = false;
    }
  }

  /**
   * Quick Reply helper for Edge AI Prompt API
   */
  async function generateQuickReplyViaEdgeAI(payload, cacheKey) {
    ensurePageBridgeInjected(true);
    const requestId = 'edge_quick_' + Math.random().toString(36).substring(2, 10);
    return new Promise((resolve, reject) => {
      let timeoutId = setTimeout(() => {
        window.removeEventListener('message', handleBridgeResponse);
        reject(new Error('Edge AI request timed out.'));
      }, 10000);

      function handleBridgeResponse(event) {
        if (
          event.source !== window ||
          !event.data ||
          event.data.type !== 'INSTAREPLY_PROMPT_API_RESPONSE' ||
          event.data.requestId !== requestId
        ) {
          return;
        }

        clearTimeout(timeoutId);
        window.removeEventListener('message', handleBridgeResponse);
        if (event.data.success) {
          if (cacheKey && !payload.userDraftHint) {
            setReplyCacheEntry(cacheKey, event.data);
          }
          resolve(event.data);
        } else {
          reject(new Error(event.data.error || 'Edge AI generation failed.'));
        }
      }

      window.addEventListener('message', handleBridgeResponse);
      window.postMessage({
        type: 'INSTAREPLY_RUN_PROMPT_API',
        requestId,
        payload,
        token: BRIDGE_AUTH_TOKEN
      }, '*');
    });
  }

  /**
   * Main generator execution: sends message to service worker
   */
  async function executeReplyGeneration() {
    if (!activeCard || !lastContextData) return;

    let requestPromise = null;
    const thisGenId = ++currentGenerationId;

    const topicInput = activeCard ? activeCard.querySelector('.instareply-topic-input') : null;
    if (topicInput && topicInput.value.trim()) {
      lastContextData.draftNotes = topicInput.value.trim();
      lastContextData.userDraftHint = topicInput.value.trim();
      if (lastContextData.contextType === 'post_draft' || lastContextData.replyMode === 'post_draft') {
        lastContextData.incomingText = topicInput.value.trim();
      }
    }

    const normalizedTone = normalizeToneName(currentTone);
    const normalizedStance = (currentStance || 'positive').toLowerCase().trim();

    const activePlat = lastContextData.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
    const effectiveLimit = lastContextData.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : undefined);

    const payload = {
      platform: activePlat,
      charLimit: effectiveLimit,
      contextType: lastContextData.contextType,
      replyMode: lastContextData.replyMode || 'post_comment',
      isCurrentUserPostAuthor: Boolean(lastContextData.isCurrentUserPostAuthor),
      relationshipSummary: lastContextData.relationshipSummary || '',
      incomingText: lastContextData.incomingText || '',
      postCaption: lastContextData.postCaption || '',
      postAuthor: lastContextData.postAuthor || '',
      postVisuals: lastContextData.postVisuals || { description: '', thumbnailUrl: '', mediaType: 'image' },
      author: lastContextData.author || '',
      isSpecificCommentReply: Boolean(lastContextData.isSpecificCommentReply),
      userDraftHint: lastContextData.userDraftHint || '',
      stance: normalizedStance,
      tone: normalizedTone,
      variationIndex: currentVariation,
      postId: lastContextData.postId || 'post'
    };

    const effectivePersona = currentPersona || cachedConfig?.activePersona || 'auto';

    const cacheKey = getReplyCacheKey(
      lastContextData.postId,
      lastContextData.postAuthor,
      lastContextData.author,
      lastContextData.incomingText,
      normalizedStance,
      normalizedTone,
      currentLanguage,
      effectivePersona
    );

    // 1. Instant Cache Hit: Return cached reply immediately without spinner flash if user hasn't asked for a new variation or custom draft
    if (currentVariation === 0 && !lastContextData.userDraftHint && replyCache.has(cacheKey)) {
      const cached = replyCache.get(cacheKey);
      console.log(`[InstaReply AI] ⚡ Instant reply served from cache for @${lastContextData.author} (${normalizedStance} / ${normalizedTone})`);
      renderAIResult(cached, true);
      schedulePrefetchForAlternativeStances();
      schedulePrefetchForVisibleComments();
      return;
    }

    // 2. In-Flight Bundling Reuse: If an active primary request is already computing that bundles this requested tone, wait on it instead of duplicating network call
    if (
      currentVariation === 0 &&
      !lastContextData.userDraftHint &&
      activeGenerationContext &&
      activeGenerationContext.postId === lastContextData.postId &&
      activeGenerationContext.author === lastContextData.author &&
      activeGenerationContext.stance === normalizedStance &&
      (activeGenerationContext.persona || 'auto') === effectivePersona &&
      Array.isArray(activeGenerationContext.bundledTones) &&
      activeGenerationContext.bundledTones.includes(normalizedTone)
    ) {
      console.log(`[InstaReply AI] ⏳ Waiting on in-flight bundled generation for '${normalizedTone}'...`);
      showCardLoading(activeCard, true);
      await activeGenerationContext.promise.catch(() => null);

      if (thisGenId !== currentGenerationId) return;

      if (replyCache.has(cacheKey)) {
        const cached = replyCache.get(cacheKey);
        renderAIResult(cached, true);
        schedulePrefetchForAlternativeStances();
        schedulePrefetchForVisibleComments();
        return;
      }
    }

    showCardLoading(activeCard, true);

    try {
      const config = await getConfig();
      payload.replyLanguage = currentLanguage || config.replyLanguage || 'auto';
      payload.activePersona = currentPersona || config.activePersona || 'auto';
      payload.myVoiceSamples = config.myVoiceSamples || '';
      payload.knowledgeBase = config.knowledgeBase || '';
      payload.enableMultimodalVision = config.enableMultimodalVision !== false;
      payload.enableSpamFilter = config.enableSpamFilter !== false;

      const currentBundled = getBundledTonesFor(normalizedTone);

      requestPromise = chrome.runtime.sendMessage({
        action: 'GENERATE_REPLY',
        payload
      });

      if (currentVariation === 0 && !lastContextData.userDraftHint) {
        activeGenerationContext = {
          promise: requestPromise,
          postId: lastContextData.postId,
          author: lastContextData.author,
          stance: normalizedStance,
          persona: payload.activePersona || effectivePersona,
          bundledTones: currentBundled
        };
      }

      const response = await requestPromise;

      if (activeGenerationContext && activeGenerationContext.promise === requestPromise) {
        activeGenerationContext = null;
      }

      // If Edge AI is unavailable in background service worker, fall back to Main World page bridge (also supports live <video> frames)
      if (config.provider === 'edge_ai' && response?.requiresPageContext) {
        await generateViaEdgeAI(payload, cacheKey, thisGenId);
        return;
      }

      if (response && response.success) {
        if (!lastContextData.userDraftHint) {
          const finalPrimaryKey = getReplyCacheKey(
            lastContextData.postId,
            lastContextData.postAuthor,
            lastContextData.author,
            lastContextData.incomingText,
            normalizedStance,
            normalizedTone,
            payload.replyLanguage || currentLanguage,
            payload.activePersona || effectivePersona
          );
          setReplyCacheEntry(finalPrimaryKey, response);

          // Ingest any bundled alternative tone drafts into cache for instant switching
          if (response.toneDrafts && typeof response.toneDrafts === 'object') {
            for (const [rawAltTone, altReply] of Object.entries(response.toneDrafts)) {
              if (!altReply || typeof altReply !== 'string' || !altReply.trim()) continue;
              const canonicalAltTone = normalizeToneName(rawAltTone);
              const altKey = getReplyCacheKey(
                lastContextData.postId,
                lastContextData.postAuthor,
                lastContextData.author,
                lastContextData.incomingText,
                normalizedStance,
                canonicalAltTone,
                payload.replyLanguage || currentLanguage,
                payload.activePersona || effectivePersona
              );
              if (!replyCache.has(altKey)) {
                setReplyCacheEntry(altKey, {
                  ...response,
                  reply: altReply.trim(),
                  toneUsed: canonicalAltTone
                });
                console.log(`[InstaReply AI] ⚡ Pre-cached bundled tone '${canonicalAltTone}' for instant switching`);
              }
            }
          }
        }

        // Stale check: Discard rendering if a newer user click arrived while waiting
        if (thisGenId !== currentGenerationId) {
          console.log(`[InstaReply AI] Discarding outdated generation response (#${thisGenId} vs current #${currentGenerationId})`);
          return;
        }

        renderAIResult(response, false);
        schedulePrefetchForAlternativeStances();
        schedulePrefetchForVisibleComments();
      } else {
        if (thisGenId !== currentGenerationId) return;
        renderAIError(response?.error || 'Failed to generate reply. Check your API settings.');
      }
    } catch (err) {
      if (thisGenId !== currentGenerationId) return;
      renderAIError(err.message || 'Error communicating with AI service.');
    } finally {
      if (activeGenerationContext && requestPromise && activeGenerationContext.promise === requestPromise) {
        activeGenerationContext = null;
      }
    }
  }

  /**
   * Edge AI on-device generation via Main World Bridge (Prompt API / Gemini Nano)
   */
  async function generateViaEdgeAI(payload, cacheKey, genId) {
    ensurePageBridgeInjected(true);
    const requestId = 'edge_ai_' + Math.random().toString(36).substring(2, 10);

    return new Promise((resolve) => {
      let timeoutId = setTimeout(() => {
        window.removeEventListener('message', handleBridgeResponse);
        if (!genId || genId === currentGenerationId) {
          renderAIError('Edge AI request timed out. Chrome Prompt API may not be enabled (visit chrome://flags/#prompt-api-for-gemini-nano) or model is still downloading.');
        }
        resolve();
      }, 12000);

      function handleBridgeResponse(event) {
        if (
          event.source !== window ||
          !event.data ||
          event.data.type !== 'INSTAREPLY_PROMPT_API_RESPONSE' ||
          event.data.requestId !== requestId
        ) {
          return;
        }

        clearTimeout(timeoutId);
        window.removeEventListener('message', handleBridgeResponse);

        if (event.data.success) {
          if (cacheKey && !lastContextData?.userDraftHint) {
            setReplyCacheEntry(cacheKey, event.data);

            if (event.data.toneDrafts && typeof event.data.toneDrafts === 'object') {
              for (const [rawAltTone, altReply] of Object.entries(event.data.toneDrafts)) {
                if (!altReply || typeof altReply !== 'string' || !altReply.trim()) continue;
                const canonicalAltTone = normalizeToneName(rawAltTone);
                const altKey = getReplyCacheKey(
                  lastContextData.postId,
                  lastContextData.postAuthor,
                  lastContextData.author,
                  lastContextData.incomingText,
                  payload.stance || currentStance,
                  canonicalAltTone,
                  currentLanguage
                );
                if (!replyCache.has(altKey)) {
                  setReplyCacheEntry(altKey, {
                    ...event.data,
                    reply: altReply.trim(),
                    toneUsed: canonicalAltTone
                  });
                }
              }
            }
          }
          if (!genId || genId === currentGenerationId) {
            renderAIResult(event.data, false);
            schedulePrefetchForAlternativeStances();
            schedulePrefetchForVisibleComments();
          }
        } else {
          if (!genId || genId === currentGenerationId) {
            renderAIError(event.data.error || 'Edge AI generation failed.');
          }
        }
        resolve();
      }

      window.addEventListener('message', handleBridgeResponse);

      // Post message to page bridge in main world
      window.postMessage({
        type: 'INSTAREPLY_RUN_PROMPT_API',
        requestId,
        payload,
        token: BRIDGE_AUTH_TOKEN
      }, '*');
    });
  }

  /**
   * Proactively pre-fetches alternative reply stances (neutral, negative/firm)
   * and their bundled tone styles for the current comment/post in the background.
   * Runs conservatively after a 1.2s idle delay and executes sequentially to protect rate limits.
   */
  function schedulePrefetchForAlternativeStances() {
    clearTimeout(stancePrefetchTimer);
    if (!lastContextData || lastContextData.userDraftHint) return;

    // Freeze current context parameters
    const snapshot = { ...lastContextData };
    const baseTone = normalizeToneName(currentTone);
    const baseStance = (currentStance || 'positive').toLowerCase().trim();
    const baseLang = currentLanguage;

    stancePrefetchTimer = setTimeout(async () => {
      try {
        if (activeGenerationContext) return;
        const allStances = ['positive', 'neutral', 'negative'];
        const remainingStances = allStances.filter(s => s !== baseStance);

        for (const altStance of remainingStances) {
          // If user moved to another comment/post or initiated new generation, abort
          if (activeGenerationContext) return;
          if (!lastContextData || lastContextData.postId !== snapshot.postId || lastContextData.author !== snapshot.author) {
            return;
          }

          const altKey = getReplyCacheKey(
            snapshot.postId,
            snapshot.postAuthor,
            snapshot.author,
            snapshot.incomingText,
            altStance,
            baseTone,
            baseLang
          );
          if (replyCache.has(altKey)) continue;

          const prefetchPayload = {
            contextType: snapshot.contextType || 'comment',
            replyMode: snapshot.replyMode || 'comment_reply',
            isCurrentUserPostAuthor: Boolean(snapshot.isCurrentUserPostAuthor),
            relationshipSummary: snapshot.relationshipSummary || '',
            incomingText: snapshot.incomingText || '',
            postCaption: snapshot.postCaption || '',
            postAuthor: snapshot.postAuthor || '',
            postVisuals: snapshot.postVisuals || null,
            author: snapshot.author || '',
            isSpecificCommentReply: Boolean(snapshot.isSpecificCommentReply),
            userDraftHint: '',
            stance: altStance,
            tone: baseTone,
            variationIndex: 0,
            replyLanguage: baseLang,
            postId: snapshot.postId || 'post'
          };

          const res = await chrome.runtime.sendMessage({
            action: 'GENERATE_REPLY',
            payload: prefetchPayload
          }).catch(() => null);

          if (res && res.success) {
            setReplyCacheEntry(altKey, res);

            // Ingest any bundled tone drafts for this stance as well
            if (res.toneDrafts && typeof res.toneDrafts === 'object') {
              for (const [bundledTone, bundledReply] of Object.entries(res.toneDrafts)) {
                if (!bundledReply || typeof bundledReply !== 'string' || !bundledReply.trim()) continue;
                const canonicalBundledTone = normalizeToneName(bundledTone);
                const bundledKey = getReplyCacheKey(
                  snapshot.postId,
                  snapshot.postAuthor,
                  snapshot.author,
                  snapshot.incomingText,
                  altStance,
                  canonicalBundledTone,
                  baseLang
                );
                if (!replyCache.has(bundledKey)) {
                  setReplyCacheEntry(bundledKey, {
                    ...res,
                    reply: bundledReply.trim(),
                    toneUsed: canonicalBundledTone
                  });
                }
              }
            }
            console.log(`[InstaReply AI] ⚡ Pre-cached stance '${altStance}' + tone drafts for @${snapshot.author}`);
          }
        }
      } catch (err) {
        console.debug('[InstaReply AI] Stance prefetch skipped:', err);
      }
    }, 1200);
  }

  /**
   * Proactively pre-fetches suggested replies for visible comments in the thread
   * so that when the creator moves to reply to the next comment, it loads instantly.
   * Debounced to 2000ms idle and capped at 1 item sequentially to prevent rate limiting.
   */
  function schedulePrefetchForVisibleComments() {
    clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(async () => {
      try {
        if (activeGenerationContext) return;
        if (!lastContextData || !lastContextData.postAuthor) return;

        // Check if there is an active comments container (drawer or feed post)
        const commentsContainer = (activeInputTarget ? findPostContainer(activeInputTarget) : null) ||
          document.querySelector('div[role="dialog"]');
        if (!commentsContainer) return;

        const seenItems = new Set();
        const commentItems = [];
        const replyButtons = commentsContainer.querySelectorAll('button, div[role="button"], span[role="button"], span');
        for (const b of replyButtons) {
          const t = b.textContent?.trim()?.toLowerCase() || '';
          if (t === 'reply' || t === '回覆' || t === '回复' || t === '返信' || t === 'responder' || t === 'répondre' || t === 'antworten') {
            const cont = findCommentContainer(b);
            if (cont && !seenItems.has(cont)) {
              seenItems.add(cont);
              commentItems.push(cont);
            }
          }
        }
        if (commentItems.length === 0) {
          commentsContainer.querySelectorAll('.ig-comment, li, ul > div').forEach(c => commentItems.push(c));
        }

        const queue = [];
        const canonicalTone = normalizeToneName(currentTone);
        const canonicalStance = (currentStance || 'positive').toLowerCase().trim();

        for (const item of commentItems) {
          if (queue.length >= 1) break; // Limit to 1 comment to prevent rate limit starvation
          if (
            item.closest('.instareply-card-overlay') ||
            item.closest('form') ||
            item.closest('header')
          ) {
            continue;
          }

          const author = extractAuthorFromCommentContainer(item);
          if (!author || author === lastContextData.postAuthor || author === lastContextData.author) continue;

          const commentText = extractCommentTextFromContainer(item, author);
          if (!commentText || commentText.length < 2 || isCommentMetadata(commentText, author)) continue;

          const key = getReplyCacheKey(lastContextData.postId, lastContextData.postAuthor, author, commentText, canonicalStance, canonicalTone, currentLanguage);
          if (!replyCache.has(key)) {
            queue.push({ author, commentText, key });
          }
        }

        if (queue.length === 0) return;

        console.log(`[InstaReply AI] ⚡ Background predictive pre-fetching for ${queue.length} visible comment...`);

        for (const item of queue) {
          if (activeGenerationContext) return;
          const prefetchPayload = {
            contextType: 'comment',
            replyMode: 'comment_reply',
            isCurrentUserPostAuthor: Boolean(lastContextData.isCurrentUserPostAuthor),
            relationshipSummary: `Replying to @${item.author}'s comment`,
            incomingText: item.commentText,
            postCaption: lastContextData.postCaption || '',
            postAuthor: lastContextData.postAuthor || '',
            postVisuals: lastContextData.postVisuals || null,
            author: item.author,
            isSpecificCommentReply: true,
            userDraftHint: '',
            stance: canonicalStance,
            tone: canonicalTone,
            variationIndex: 0,
            replyLanguage: currentLanguage,
            postId: lastContextData.postId || 'post'
          };

          const res = await chrome.runtime.sendMessage({
            action: 'GENERATE_REPLY',
            payload: prefetchPayload
          }).catch(() => null);

          if (res && res.success) {
            setReplyCacheEntry(item.key, res);

            // Ingest bundled tone drafts for visible comments as well
            if (res.toneDrafts && typeof res.toneDrafts === 'object') {
              for (const [bundledTone, bundledReply] of Object.entries(res.toneDrafts)) {
                if (!bundledReply || typeof bundledReply !== 'string' || !bundledReply.trim()) continue;
                const canonicalBundledTone = normalizeToneName(bundledTone);
                const bundledKey = getReplyCacheKey(
                  lastContextData.postId,
                  lastContextData.postAuthor,
                  item.author,
                  item.commentText,
                  canonicalStance,
                  canonicalBundledTone,
                  currentLanguage
                );
                if (!replyCache.has(bundledKey)) {
                  setReplyCacheEntry(bundledKey, {
                    ...res,
                    reply: bundledReply.trim(),
                    toneUsed: canonicalBundledTone
                  });
                }
              }
            }
            console.log(`[InstaReply AI] ⚡ Pre-cached instant reply + tone drafts for @${item.author}`);
          }
        }
      } catch (err) {
        console.debug('[InstaReply AI] Background prefetch skipped:', err);
      }
    }, 2000);
  }

  /**
   * Helper: Updates active variation dots (• • •) in the card footer
   */
  function updateVariationDots(card, index) {
    if (!card) return;
    const dots = card.querySelectorAll('.instareply-dot');
    if (dots.length > 0) {
      const activeIdx = Math.abs(index) % dots.length;
      dots.forEach((dot, i) => {
        dot.classList.toggle('active', i === activeIdx);
      });
    }
  }

  /**
   * Renders AI response details: Sentiment pill, Topics, and Reply textarea
   */
  function renderAIResult(data, isFromCache = false) {
    if (!activeCard) return;

    showCardLoading(activeCard, false);

    const insightBar = activeCard.querySelector('.instareply-insight-bar');
    const outputArea = activeCard.querySelector('.instareply-output-textarea');
    const errorContainer = activeCard.querySelector('.instareply-error-container');
    const modelBadge = activeCard.querySelector('.instareply-model-badge');

    if (errorContainer) errorContainer.classList.add('hidden');
    if (outputArea) {
      outputArea.classList.remove('hidden');
      let text = data.reply || '';
      const activePlat = lastContextData?.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
      const limit = lastContextData?.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : null);
      if (limit && text.length > limit) {
        text = enforcePlatformLengthLimit(text, limit);
      }
      outputArea.value = text;
      outputArea.focus();
      updateVariationDots(activeCard, currentVariation);
      updateCardCharCount(activeCard);
    }

    // Inline Bilingual Translation Preview
    const translationBox = activeCard.querySelector('.instareply-translation-box');
    if (translationBox) {
      const inTrans = (data.incomingTranslation || '').trim();
      const outTrans = (data.replyTranslation || '').trim();
      if (inTrans || outTrans) {
        translationBox.classList.remove('hidden');
        translationBox.innerHTML = `
          ${inTrans ? `<div class="instareply-trans-row"><span class="instareply-trans-badge">🌐 Incoming meaning:</span> <span class="instareply-trans-text">${escapeHTML(inTrans)}</span></div>` : ''}
          ${outTrans ? `<div class="instareply-trans-row"><span class="instareply-trans-badge">🔍 Draft meaning:</span> <span class="instareply-trans-text">${escapeHTML(outTrans)}</span></div>` : ''}
        `;
      } else {
        translationBox.classList.add('hidden');
        translationBox.innerHTML = '';
      }
    }

    // Multi-Post Thread Breakdown Parts List
    const threadListEl = activeCard.querySelector('.instareply-thread-parts-list');
    if (threadListEl) {
      if (Array.isArray(data.threadParts) && data.threadParts.length > 0) {
        threadListEl.classList.remove('hidden');
        threadListEl.innerHTML = data.threadParts.map((part, idx) => `
          <div class="instareply-thread-part-item">
            <div class="instareply-thread-part-header">
              <span class="instareply-thread-part-num">🧵 Part ${idx + 1}/${data.threadParts.length} (${part.length} chars)</span>
              <div class="instareply-thread-part-actions">
                <button type="button" class="instareply-thread-copy-btn" data-part-idx="${idx}">📋 Copy</button>
                <button type="button" class="instareply-thread-insert-btn" data-part-idx="${idx}">↵ Insert</button>
              </div>
            </div>
            <div class="instareply-thread-part-body">${escapeHTML(part)}</div>
          </div>
        `).join('');

        threadListEl.querySelectorAll('.instareply-thread-copy-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const pIdx = parseInt(btn.dataset.partIdx || '0', 10);
            const partText = data.threadParts[pIdx] || '';
            if (partText) {
              navigator.clipboard.writeText(partText);
              btn.textContent = '✓ Copied';
              setTimeout(() => { btn.textContent = '📋 Copy'; }, 1400);
            }
          });
        });

        threadListEl.querySelectorAll('.instareply-thread-insert-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            const pIdx = parseInt(btn.dataset.partIdx || '0', 10);
            const partText = data.threadParts[pIdx] || '';
            if (partText && activeInputTarget) {
              insertTextIntoInstagramInput(activeInputTarget, partText);
              btn.textContent = '✓ Inserted';
              setTimeout(() => { btn.textContent = '↵ Insert'; }, 1400);
            }
          });
        });
      } else {
        threadListEl.classList.add('hidden');
        threadListEl.innerHTML = '';
      }
    }

    if (modelBadge) {
      let baseModel = data.modelUsed || 'AI Assistant';
      // Beautify long model names for badge display
      baseModel = baseModel
        .replace('meta-llama/llama-3.3-70b-instruct:free', 'Llama 3.3 70B')
        .replace('meta-llama/llama-3.1-8b-instruct:free', 'Llama 3.1 8B')
        .replace('llama-3.3-70b-versatile', 'Llama 3.3 70B')
        .replace('llama-3.1-8b-instant', 'Llama 3.1 8B')
        .replace('deepseek/deepseek-r1:free', 'DeepSeek R1')
        .replace('qwen/qwen-2.5-72b-instruct:free', 'Qwen 2.5 72B')
        .replace('mistralai/mistral-7b-instruct:free', 'Mistral 7B')
        .replace(':free', '');
      const safeModel = escapeHTML(baseModel);
      modelBadge.innerHTML = isFromCache ? `${safeModel} &bull; <span style="color: #34d399; font-weight: 600;">⚡ Instant</span>` : safeModel;
    }

    // Sentiment Pill
    let sentimentClass = 'positive';
    if (data.sentiment === 'neutral') sentimentClass = 'neutral';
    if (data.sentiment === 'question') sentimentClass = 'question';
    if (data.sentiment === 'negative' || data.sentiment === 'complaint') sentimentClass = 'negative';

    let pillsHTML = `
      <span class="instareply-sentiment-pill ${sentimentClass}">
        ${escapeHTML(data.sentimentLabel || '✨ Analyzed')}
      </span>
      ${isFromCache ? `<span class="instareply-sentiment-pill" style="background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3);" title="Loaded instantly from predictive reply cache">⚡ Instant Cache</span>` : ''}
    `;

    // Key Topics
    if (data.topics && data.topics.length > 0) {
      pillsHTML += data.topics.map(t => `<span class="instareply-topic-tag">#${escapeHTML(t)}</span>`).join('');
    }

    if (lastContextData?.postVisuals?.thumbnailUrl || lastContextData?.postVisuals?.description) {
      pillsHTML += `
        <span class="instareply-inspector-pill visual-pill" title="AI Vision: ${escapeHTML(lastContextData.postVisuals.description || 'Photo analyzed')}">
          ${lastContextData.postVisuals.thumbnailUrl ? `<img src="${escapeHTML(lastContextData.postVisuals.thumbnailUrl)}" class="instareply-mini-thumb" alt="thumb">` : '👁️'}
          <span class="pill-text">Photo</span>
        </span>
      `;
    }
    if (lastContextData?.userDraftHint) {
      pillsHTML += `
        <span class="instareply-inspector-pill hint-pill" title="Draft Hint: ${escapeHTML(lastContextData.userDraftHint)}">
          💡 <span class="pill-text">Hint</span>
        </span>
      `;
    }

    if (insightBar) {
      insightBar.innerHTML = pillsHTML;
    }

    // Update or dynamically insert AI Visual Analysis ("What does the AI see in this post")
    const isGenericFallback = !data.visualAnalysis ||
      /no visual provided|no image provided|assuming a high-quality|lacks visual details/i.test(data.visualAnalysis);

    if (data.visualAnalysis && !isGenericFallback) {
      const visionTextEl = activeCard.querySelector('.instareply-vision-text');
      if (visionTextEl) {
        visionTextEl.textContent = `"${data.visualAnalysis}"`;
      } else {
        const cardBody = activeCard.querySelector('.instareply-card-body');
        const insightBarEl = activeCard.querySelector('.instareply-insight-bar');
        if (cardBody) {
          const banner = document.createElement('div');
          banner.className = 'instareply-context-banner instareply-visual-banner';
          banner.title = 'Post Image & AI Vision Analysis';
          banner.innerHTML = `
            ${lastContextData?.postVisuals?.thumbnailUrl ? `
              <img src="${escapeHTML(lastContextData.postVisuals.thumbnailUrl)}" class="instareply-visual-thumb" alt="Post thumbnail">
            ` : `<span class="instareply-banner-icon">👁️</span>`}
            <div class="instareply-context-text">
              <strong style="color: #a78bfa;">👁️ AI Vision:</strong> <span class="instareply-vision-text">"${escapeHTML(data.visualAnalysis)}"</span>
            </div>
            <button type="button" class="instareply-unbind-btn" id="instareply-unbind-visual" title="Unbind image context">&times;</button>
          `;
          if (insightBarEl && insightBarEl.nextSibling) {
            cardBody.insertBefore(banner, insightBarEl.nextSibling);
          } else {
            cardBody.prepend(banner);
          }
          setupUnbindButtons(activeCard);
        }
      }
    } else if (!lastContextData?.postVisuals?.description && !lastContextData?.postVisuals?.thumbnailUrl) {
      const existingBanner = activeCard.querySelector('.instareply-visual-banner');
      if (existingBanner) existingBanner.remove();
    }

    // Anti-Troll & Spam Shield Warning Banner
    const existingSpamBanner = activeCard.querySelector('.instareply-spam-banner');
    if (existingSpamBanner) existingSpamBanner.remove();

    if (data.isSpamOrTroll) {
      const cardBody = activeCard.querySelector('.instareply-card-body');
      const insightBarEl = activeCard.querySelector('.instareply-insight-bar');
      if (cardBody) {
        const spamBanner = document.createElement('div');
        spamBanner.className = 'instareply-spam-banner';
        spamBanner.innerHTML = `
          <div class="instareply-spam-badge-top">
            <span class="instareply-spam-icon">🚫</span>
            <span class="instareply-spam-title">Potential Spam / Troll Detected</span>
            ${data.recommendedAction === 'report_block' ? `<span class="instareply-spam-action-tag">🛡️ Suggested: Ignore / Block</span>` : ''}
          </div>
          <div class="instareply-spam-desc">${escapeHTML(data.spamReason || 'Suspicious bot promotion, scam, or hostile comment')}</div>
          ${(data.recommendedAction === 'firm_boundary' || currentStance !== 'negative') ? `
            <div class="instareply-spam-actions">
              <button type="button" class="instareply-spam-boundary-btn" title="Switch to firm boundary stance and generate a protective deflection">
                🛑 Switch to Firm Boundary Stance
              </button>
            </div>
          ` : ''}
        `;

        const boundaryBtn = spamBanner.querySelector('.instareply-spam-boundary-btn');
        if (boundaryBtn) {
          boundaryBtn.addEventListener('click', () => {
            currentStance = 'negative';
            setCardActiveStance(activeCard, 'negative');
            currentVariation = 0;
            executeReplyGeneration();
          });
        }

        if (insightBarEl && insightBarEl.nextSibling) {
          cardBody.insertBefore(spamBanner, insightBarEl.nextSibling);
        } else {
          cardBody.prepend(spamBanner);
        }
      }
    }
  }

  /**
   * Renders Error banner in the card
   */
  function renderAIError(errorMessage) {
    if (!activeCard) return;

    showCardLoading(activeCard, false);

    const insightBar = activeCard.querySelector('.instareply-insight-bar');
    const errorContainer = activeCard.querySelector('.instareply-error-container');
    const outputArea = activeCard.querySelector('.instareply-output-textarea');

    if (insightBar) {
      insightBar.innerHTML = `<span class="instareply-sentiment-pill negative">⚠️ Generation Error</span>`;
    }

    if (outputArea) {
      outputArea.classList.add('hidden');
    }

    if (errorContainer) {
      errorContainer.classList.remove('hidden');
      errorContainer.innerHTML = `
        <div class="instareply-error-banner">
          ⚠️ <strong>Notice:</strong> ${escapeHTML(errorMessage)}
          <div style="margin-top: 6px; font-size: 11px; color: #e5e7eb;">
            💡 Open the <strong>InstaReply AI</strong> icon in your Chrome toolbar to verify your API Key and Model settings.
          </div>
        </div>
      `;
    }
  }

  /**
   * Sets up or refreshes event listeners on context unbind buttons (visual, post caption, comment target)
   */
  function setupUnbindButtons(card) {
    if (!card) return;

    // Unbind Visual Context button
    const unbindVisualBtn = card.querySelector('#instareply-unbind-visual');
    if (unbindVisualBtn && !unbindVisualBtn._hasClickListener) {
      unbindVisualBtn._hasClickListener = true;
      unbindVisualBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lastContextData) {
          lastContextData.postVisuals = { description: '', thumbnailUrl: '', mediaType: 'image' };
        }
        const banner = unbindVisualBtn.closest('.instareply-context-banner');
        if (banner) {
          banner.style.opacity = '0';
          banner.style.transform = 'translateY(-4px)';
          setTimeout(() => banner.remove(), 180);
        }
        currentVariation = 0;
        executeReplyGeneration();
      });
    }

    // Unbind Post Context button
    const unbindPostBtn = card.querySelector('#instareply-unbind-post');
    if (unbindPostBtn && !unbindPostBtn._hasClickListener) {
      unbindPostBtn._hasClickListener = true;
      unbindPostBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lastContextData) {
          lastContextData.postCaption = '';
          lastContextData.postAuthor = '';
          lastContextData.postId = 'unbound_' + Date.now();
        }
        const banner = unbindPostBtn.closest('.instareply-context-banner');
        if (banner) {
          banner.style.opacity = '0';
          banner.style.transform = 'translateY(-4px)';
          setTimeout(() => banner.remove(), 180);
        }
        currentVariation = 0;
        executeReplyGeneration();
      });
    }

    // Unbind Comment Context button
    const unbindCommentBtn = card.querySelector('#instareply-unbind-comment');
    if (unbindCommentBtn && !unbindCommentBtn._hasClickListener) {
      unbindCommentBtn._hasClickListener = true;
      unbindCommentBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lastContextData) {
          lastContextData.incomingText = '';
          lastContextData.author = '';
          lastContextData.isSpecificCommentReply = false;
        }
        const banner = unbindCommentBtn.closest('.instareply-context-banner');
        if (banner) {
          banner.style.opacity = '0';
          banner.style.transform = 'translateY(-4px)';
          setTimeout(() => banner.remove(), 180);
        }
        currentVariation = 0;
        executeReplyGeneration();
      });
    }
  }

  /**
   * Constructs the Floating AI Card DOM
   */
  function createCardDOM(context) {
    if (cardAbortController) {
      cardAbortController.abort();
    }
    cardAbortController = new AbortController();
    const cardSignal = cardAbortController.signal;

    const card = document.createElement('div');
    card.className = 'instareply-card-overlay';

    // Auto-detect Instagram theme (Light vs Dark mode)
    const isLightTheme = document.documentElement.classList.contains('theme-light') ||
      document.body.classList.contains('theme-light') ||
      (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches && !document.documentElement.classList.contains('theme-dark'));
    if (isLightTheme) {
      card.classList.add('instareply-theme-light');
    }

    const hasHint = Boolean(context.userDraftHint);
    const isPostDraft = context.contextType === 'post_draft' || context.replyMode === 'post_draft';
    const isStory = context.contextType === 'story' || context.replyMode === 'story_reply';
    const hasVisual = Boolean(context.postVisuals?.thumbnailUrl || context.postVisuals?.description);
    const hasPostCaption = Boolean(context.postCaption);
    const hasCommentText = Boolean(context.incomingText && context.incomingText !== context.postCaption);
    const hasDetails = hasVisual || hasPostCaption || hasCommentText || hasHint;

    card.innerHTML = `
      <!-- Minimized Bar (Visible only when minimized) -->
      <div class="instareply-minimized-bar" title="Click to expand InstaReply AI">
        <div class="instareply-minimized-left">
          <span class="instareply-drag-handle">⠿</span>
          <span class="instareply-title">${isPostDraft ? '✨ Post Drafter' : '✨ InstaReply'}</span>
          <span class="instareply-minimized-pill">Ready</span>
        </div>
        <div class="instareply-header-actions">
          <a href="https://github.com/sponsors/seventhmoon" target="_blank" rel="noopener noreferrer" class="instareply-header-sponsor-btn" title="Sponsor InstaReply AI on GitHub">💖</a>
          <button type="button" class="instareply-expand-btn" title="Expand Assistant Window">&#x26F6;</button>
          <button type="button" class="instareply-close-min-btn" title="Close">&times;</button>
        </div>
      </div>

      <div class="instareply-card-header" title="Drag by header to reposition">
        <div class="instareply-header-left">
          <span class="instareply-drag-handle">⠿</span>
          <span class="instareply-title">${isPostDraft ? '✨ Draft New Post' : 'InstaReply AI'}</span>
          <span class="instareply-model-badge">${isPostDraft ? (context.platform ? context.platform.toUpperCase() : 'Post') : 'AI Assistant'}</span>
        </div>
        <div class="instareply-header-actions">
          <a href="https://github.com/sponsors/seventhmoon" target="_blank" rel="noopener noreferrer" class="instareply-header-sponsor-btn" title="Sponsor InstaReply AI on GitHub">💖</a>
          <button type="button" class="instareply-minimize-btn" title="Minimize / Collapse window">&minus;</button>
          <button type="button" class="instareply-close-btn" title="Close">&times;</button>
        </div>
      </div>

      <div class="instareply-card-body">
        <!-- Context Inspector Header Bar (Spacious 2-Row Header Layout) -->
        <div class="instareply-context-inspector">
          <div class="instareply-inspector-header">
            <div class="instareply-inspector-target">
              ${isPostDraft ? `
                <span class="instareply-inspector-pill role-pill">
                  <span class="pill-icon">🚀</span>
                  <span class="pill-text">Drafting ${(context.platform ? context.platform.toUpperCase() : 'Social')} Post</span>
                </span>
              ` : (context.relationshipSummary ? `
                <span class="instareply-inspector-pill role-pill" title="${escapeHTML(context.relationshipSummary)}">
                  <span class="pill-icon">${context.replyMode === 'comment_reply' ? '💬' : (isStory ? '📸' : context.contextType === 'dm' ? '✉️' : '📝')}</span>
                  <span class="pill-text">${escapeHTML(context.relationshipSummary)}</span>
                </span>
              ` : `
                <span class="instareply-inspector-pill role-pill">
                  <span class="pill-icon">✨</span>
                  <span class="pill-text">AI Reply Assistant</span>
                </span>
              `)}
            </div>

            ${hasDetails ? `
              <button type="button" class="instareply-inspector-toggle" title="Show/Hide referenced context details">
                <span class="toggle-label">Details</span>
                <span class="toggle-caret">▾</span>
              </button>
            ` : ''}
          </div>

          <!-- Intelligence & Metadata Sub-Row (Plenty of horizontal room) -->
          <div class="instareply-insight-bar">
            <!-- Sentiment Pill -->
            <span class="instareply-sentiment-pill" title="Status">${isPostDraft ? '💡 Post Crafting' : '🔍 Analyzing...'}</span>

            <!-- AI Vision Mini Pill -->
            ${hasVisual ? `
              <span class="instareply-inspector-pill visual-pill" title="AI Vision: ${escapeHTML(context.postVisuals.description || 'Photo analyzed')}">
                ${context.postVisuals.thumbnailUrl ? `<img src="${escapeHTML(context.postVisuals.thumbnailUrl)}" class="instareply-mini-thumb" alt="thumb">` : '👁️'}
                <span class="pill-text">Photo Analyzed</span>
              </span>
            ` : ''}

            <!-- Hint Pill -->
            ${hasHint && !isPostDraft ? `
              <span class="instareply-inspector-pill hint-pill" title="Draft Hint: ${escapeHTML(context.userDraftHint)}">
                💡 <span class="pill-text">Draft Hint</span>
              </span>
            ` : ''}
          </div>
        </div>

        ${(isPostDraft || context.platform === 'generic') ? `
          <!-- Topic / Ideas or Draft Refine Input -->
          <div class="instareply-draft-topic-wrapper">
            <div class="instareply-control-header">
              <span class="instareply-control-label">${isPostDraft ? '💡 Topic / Rough Ideas' : '✍️ Your Draft / Message to Refine'}</span>
              <span class="instareply-topic-hint">Press Cmd+Enter to ${isPostDraft ? 'draft' : 'refine'}</span>
            </div>
            <textarea class="instareply-topic-input" placeholder="${isPostDraft ? 'e.g. Share 3 actionable prompt engineering techniques for AI creators...' : 'Type your rough message or instructions to refine with full page context...'}">${escapeHTML(isPostDraft ? (context.draftNotes || context.incomingText || context.userDraftHint || '') : (context.userDraftHint || context.draftNotes || ''))}</textarea>
          </div>
        ` : ''}

        <!-- Collapsible Context Detail Drawer (Hidden by default to keep card ultra-compact) -->
        <div class="instareply-context-drawer hidden">
          <!-- Detected Image/Video Visual Context Banner -->
          ${hasVisual ? `
            <div class="instareply-context-banner instareply-visual-banner" title="Post Image & AI Vision Analysis">
              ${context.postVisuals.thumbnailUrl ? `
                <img src="${escapeHTML(context.postVisuals.thumbnailUrl)}" class="instareply-visual-thumb" alt="Post thumbnail">
              ` : `<span class="instareply-banner-icon">👁️</span>`}
              <div class="instareply-context-text">
                <strong style="color: #a78bfa;">👁️ AI Vision:</strong> <span class="instareply-vision-text">${context.postVisuals.description ? `"${escapeHTML(context.postVisuals.description)}"` : 'Analyzing post visual content...'}</span>
              </div>
              <button type="button" class="instareply-unbind-btn" id="instareply-unbind-visual" title="Unbind image context">&times;</button>
            </div>
          ` : ''}

          <!-- Post Caption / Story Text Banner -->
          ${hasPostCaption ? `
            <div class="instareply-context-banner instareply-post-banner" title="${isStory ? 'Referenced Story Sticker Text' : 'Referenced Post Caption'}">
              <span class="instareply-banner-icon">${isStory ? '📸' : '📌'}</span>
              <div class="instareply-context-text">
                <strong>${isStory ? 'Story Text:' : 'Post:'}</strong> "${escapeHTML(context.postCaption)}"
              </div>
              <button type="button" class="instareply-unbind-btn" id="instareply-unbind-post" title="${isStory ? 'Unbind / Remove story text' : 'Unbind / Remove post context'}">&times;</button>
            </div>
          ` : ''}

          <!-- Specific Comment / DM Message Target Banner -->
          ${hasCommentText ? `
            <div class="instareply-context-banner instareply-comment-banner" style="border-left-color: ${isStory ? '#f43f5e' : context.contextType === 'dm' ? '#8b5cf6' : '#ec4899'}; background: ${isStory ? 'rgba(244, 63, 94, 0.08)' : context.contextType === 'dm' ? 'rgba(139, 92, 246, 0.08)' : 'rgba(236, 72, 153, 0.08)'}; color: ${isStory ? '#fecdd3' : context.contextType === 'dm' ? '#ddd6fe' : '#fbcfe8'};" title="${isStory ? 'Replying to Story' : context.contextType === 'dm' ? 'Replying to DM Message' : 'Replying to Comment'}">
              <span class="instareply-banner-icon">${isStory ? '📸' : context.contextType === 'dm' ? '✉️' : '💬'}</span>
              <div class="instareply-context-text">
                <strong>${context.author ? `@${escapeHTML(context.author)}` : (isStory ? 'Story' : context.contextType === 'dm' ? 'Incoming Message' : 'Replying')}:</strong> "${escapeHTML(context.incomingText)}"
              </div>
              <button type="button" class="instareply-unbind-btn" id="instareply-unbind-comment" title="Unbind / Remove message context">&times;</button>
            </div>
          ` : ''}

          <!-- User Draft Hint Banner -->
          ${hasHint && !isPostDraft ? `
            <div class="instareply-hint-banner">
              <span>💡</span>
              <div><strong>Using Draft Hint:</strong> "${escapeHTML(context.userDraftHint)}"</div>
            </div>
          ` : ''}
        </div>

        <!-- Reply Stance or Post Framework -->
        <div class="instareply-stance-wrapper">
          <div class="instareply-control-header">
            <span class="instareply-control-label">${isPostDraft ? 'Post Framework' : 'Reply Stance'}</span>
            <span class="instareply-stance-hint" id="instareply-stance-hint">${isPostDraft ? 'Attention Hook & Value' : 'Encouraging & warm'}</span>
          </div>
          <div class="instareply-stance-row">
            ${isPostDraft ? `
              <button type="button" class="instareply-stance-btn" data-stance="positive" title="Hook & Story: Scroll-stopping opening with authentic narrative">
                💡 Hook
              </button>
              <button type="button" class="instareply-stance-btn" data-stance="neutral" title="Key Insights: Clear bullet points and actionable takeaways">
                📊 Insights
              </button>
              <button type="button" class="instareply-stance-btn" data-stance="negative" title="Contrarian / Debate: Bold take or thought-provoking discussion">
                🔥 Hot Take
              </button>
              <button type="button" class="instareply-stance-btn" data-stance="thread" title="Thread Composer: Split long ideas into numbered multi-post thread parts (1/N, 2/N...)">
                🧵 Thread
              </button>
            ` : `
              <button type="button" class="instareply-stance-btn" data-stance="positive" title="Positive: Warm, supportive, agreeable">
                🟢 Positive
              </button>
              <button type="button" class="instareply-stance-btn" data-stance="neutral" title="Neutral: Balanced, factual, objective">
                ⚪ Neutral
              </button>
              <button type="button" class="instareply-stance-btn" data-stance="negative" title="Negative: Disagree, decline, or set firm boundaries">
                🔴 Negative
              </button>
            `}
          </div>
        </div>

        <!-- Tone Selector (Ribbon with Desktop Chevrons + Grid View Toggle + Mouse Wheel) -->
        <div class="instareply-tones-wrapper">
          <div class="instareply-control-header">
            <div class="instareply-control-header-left">
              <span class="instareply-control-label">Tone Style</span>
              <span class="instareply-tones-hint" id="instareply-active-tone-name">😊 Friendly</span>
            </div>
            <div class="instareply-tones-nav">
              <button type="button" class="instareply-tone-nav-btn" id="instareply-tone-prev" title="Scroll left (or use mouse wheel)">‹</button>
              <button type="button" class="instareply-tone-nav-btn" id="instareply-tone-next" title="Scroll right (or use mouse wheel)">›</button>
              <button type="button" class="instareply-tone-view-btn" id="instareply-tone-toggle-view" title="Toggle Grid / Ribbon view">⊞ Grid</button>
            </div>
          </div>
          <div class="instareply-tones-ribbon" title="Click & drag, or scroll mouse wheel to browse all tones">
            <div class="instareply-tones-row">
              <button type="button" class="instareply-tone-chip" data-tone="friendly" title="Friendly & Casual">😊 Friendly</button>
              <button type="button" class="instareply-tone-chip" data-tone="flirting" title="Flirting & Romantic">😘 Flirty</button>
              <button type="button" class="instareply-tone-chip" data-tone="sexy" title="Sexy & Sensual">💋 Sexy</button>
              <button type="button" class="instareply-tone-chip" data-tone="seductive" title="Seductive & Tantalizing">🥀 Seductive</button>
              <button type="button" class="instareply-tone-chip" data-tone="alluring" title="Alluring & Enchanting">✨ Alluring</button>
              <button type="button" class="instareply-tone-chip" data-tone="humorous" title="Witty & Funny">😄 Funny</button>
              <button type="button" class="instareply-tone-chip" data-tone="playful" title="Playful & Naughty / Cheeky">😈 Playful</button>
              <button type="button" class="instareply-tone-chip" data-tone="savage" title="Savage & Roast / Sarcastic Clapback">😏 Savage</button>
              <button type="button" class="instareply-tone-chip" data-tone="mean" title="Mean & Haughty / Elite Snark">💅 Mean</button>
              <button type="button" class="instareply-tone-chip" data-tone="evil" title="Evil & Villain Era / Wicked Mastermind">🦹 Evil</button>
              <button type="button" class="instareply-tone-chip" data-tone="geek" title="Geek & Tech / Nerd Culture">🤓 Geek</button>
              <button type="button" class="instareply-tone-chip" data-tone="spicy" title="Spicy & Bold / Charismatic">🌶️ Spicy</button>
              <button type="button" class="instareply-tone-chip" data-tone="enthusiastic" title="Enthusiastic & Hyped">🔥 Hyped</button>
              <button type="button" class="instareply-tone-chip" data-tone="professional" title="Professional & Polished">💼 Professional</button>
              <button type="button" class="instareply-tone-chip" data-tone="empathetic" title="Empathetic & Caring">❤️ Empathetic</button>
              <button type="button" class="instareply-tone-chip" data-tone="concise" title="Short & Punchy">⚡ Short</button>
            </div>
          </div>
        </div>

        <!-- Reply Language & Persona Profile Row -->
        <div class="instareply-lang-wrapper">
          <div class="instareply-control-header">
            <span class="instareply-control-label">Language & Persona</span>
            <span class="instareply-lang-hint" id="instareply-lang-hint">Auto (Match Context)</span>
          </div>
          <div class="instareply-lang-row" style="display: flex; gap: 6px;">
            <select class="instareply-lang-select" id="instareply-card-lang" title="Reply language preference" style="flex: 1;">
              <option value="auto">🌐 Match Context Language (Auto-Detect)</option>
              <option value="en">🇺🇸 English</option>
              <option value="ja">🇯🇵 Japanese (日本語)</option>
              <option value="zh-TW">🇹🇼 Traditional Chinese (繁體中文)</option>
              <option value="zh-CN">🇨🇳 Simplified Chinese (简体中文)</option>
              <option value="es">🇪🇸 Spanish (Español)</option>
              <option value="fr">🇫🇷 French (Français)</option>
              <option value="de">🇩🇪 German (Deutsch)</option>
              <option value="ko">🇰🇷 Korean (한국어)</option>
              <option value="pt">🇧🇷 Portuguese (Português)</option>
              <option value="it">🇮🇹 Italian (Italiano)</option>
            </select>
            <select class="instareply-lang-select instareply-persona-select" id="instareply-card-persona" title="Active Persona Profile" style="flex: 1;">
              <option value="auto">🎭 Auto Persona (By Platform)</option>
              <option value="creator">🎨 Creator Casual</option>
              <option value="founder">🚀 Founder / Exec</option>
              <option value="maintainer">🛠️ OSS Maintainer</option>
              <option value="support">🎧 Customer Support</option>
            </select>
          </div>
        </div>

        <!-- Textarea & Loading State with Shimmer Skeleton -->
        <div class="instareply-output-wrapper">
          <div class="instareply-loading-container hidden">
            <div class="instareply-pulse-ring"></div>
            <div class="instareply-shimmer-box">
              <div class="instareply-shimmer-line" style="width: 88%;"></div>
              <div class="instareply-shimmer-line" style="width: 95%;"></div>
              <div class="instareply-shimmer-line" style="width: 65%;"></div>
            </div>
            <span class="instareply-loading-text">Crafting authentic AI reply...</span>
          </div>
          <div class="instareply-error-container hidden"></div>
          <div class="instareply-translation-box hidden"></div>
          <textarea class="instareply-output-textarea" placeholder="${isPostDraft ? 'Drafting post...' : 'Drafting reply...'}"></textarea>
          <div class="instareply-thread-parts-list hidden"></div>
        </div>
      </div>

      <div class="instareply-card-footer">
        <div class="instareply-footer-left">
          <button type="button" class="instareply-btn instareply-btn-regen" title="Generate another variation">
            🔄 Regen
          </button>
          <button type="button" class="instareply-btn instareply-btn-copy" title="Copy to clipboard">
            📋 Copy
          </button>
          <div class="instareply-char-badge" id="instareply-char-badge" title="Character count">0/280</div>
          <button type="button" class="instareply-btn instareply-btn-trim hidden" id="instareply-btn-trim" title="Trim cleanly to fit platform limit">✂️ Trim</button>
          <div class="instareply-var-dots" id="instareply-var-dots" title="Variation indicators">
            <span class="instareply-dot active"></span>
            <span class="instareply-dot"></span>
            <span class="instareply-dot"></span>
          </div>
        </div>
        <button type="button" class="instareply-btn instareply-btn-insert" title="Insert directly into composer (Enter)">
          ${isPostDraft ? 'Insert Post ↵' : 'Insert Reply ↵'}
        </button>
      </div>
      <div class="instareply-resize-grip" title="Drag to resize assistant window"></div>
    `;

    // Connect Collapsible Context Drawer Toggle
    const toggleBtn = card.querySelector('.instareply-inspector-toggle');
    const drawer = card.querySelector('.instareply-context-drawer');
    if (toggleBtn && drawer) {
      toggleBtn.addEventListener('click', () => {
        const isHidden = drawer.classList.toggle('hidden');
        const caret = toggleBtn.querySelector('.toggle-caret');
        if (caret) caret.textContent = isHidden ? '▾' : '▴';
      });
    }

    // Connect Topic Input listeners for post drafting / generic message refinement
    const topicInput = card.querySelector('.instareply-topic-input');
    if (topicInput) {
      topicInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          if (lastContextData) {
            lastContextData.draftNotes = topicInput.value.trim();
            lastContextData.userDraftHint = topicInput.value.trim();
            if (lastContextData.contextType === 'post_draft' || lastContextData.replyMode === 'post_draft') {
              lastContextData.incomingText = topicInput.value.trim();
            }
          }
          currentVariation = 0;
          executeReplyGeneration();
        }
      });
      topicInput.addEventListener('input', () => {
        if (lastContextData) {
          lastContextData.draftNotes = topicInput.value.trim();
          lastContextData.userDraftHint = topicInput.value.trim();
          if (lastContextData.contextType === 'post_draft' || lastContextData.replyMode === 'post_draft') {
            lastContextData.incomingText = topicInput.value.trim();
          }
        }
      });
    }

    // Setup unbind context buttons
    setupUnbindButtons(card);

    // Stance button clicks
    card.querySelectorAll('.instareply-stance-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextStance = btn.dataset.stance;
        if (currentStance === nextStance) return;
        currentStance = nextStance;
        setCardActiveStance(card, currentStance);
        currentVariation = 0;
        executeReplyGeneration();
      });
    });

    // Tone navigation & desktop controls (Chevrons, Mouse Wheel, Drag-to-Scroll, Grid Toggle)
    const tonesRibbon = card.querySelector('.instareply-tones-ribbon');
    const tonesWrapper = card.querySelector('.instareply-tones-wrapper');
    const prevToneBtn = card.querySelector('#instareply-tone-prev');
    const nextToneBtn = card.querySelector('#instareply-tone-next');
    const viewToggleBtn = card.querySelector('#instareply-tone-toggle-view');

    if (tonesRibbon) {
      // 1. Mouse wheel horizontal scrolling
      tonesRibbon.addEventListener('wheel', (e) => {
        if (tonesWrapper && tonesWrapper.classList.contains('is-grid')) return;
        if (e.deltaY !== 0) {
          e.preventDefault();
          tonesRibbon.scrollLeft += e.deltaY;
        }
      }, { passive: false });

      // 2. Desktop Click-and-Drag / Grab-to-Scroll (abortable via cardSignal to prevent window listener leaks)
      let isDraggingTone = false;
      let toneStartX = 0;
      let toneStartScroll = 0;
      let toneDragDist = 0;
      tonesRibbon.dataset.dragDist = '0';

      tonesRibbon.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (tonesWrapper && tonesWrapper.classList.contains('is-grid')) return;
        isDraggingTone = true;
        toneDragDist = 0;
        toneStartX = e.pageX;
        toneStartScroll = tonesRibbon.scrollLeft;
        tonesRibbon.classList.add('is-dragging');
      });

      window.addEventListener('mousemove', (e) => {
        if (!isDraggingTone || !tonesRibbon) return;
        const deltaX = e.pageX - toneStartX;
        toneDragDist += Math.abs(deltaX);
        tonesRibbon.scrollLeft = toneStartScroll - deltaX;
        tonesRibbon.dataset.dragDist = String(toneDragDist);
      }, { signal: cardSignal });

      window.addEventListener('mouseup', () => {
        if (isDraggingTone) {
          isDraggingTone = false;
          if (tonesRibbon) tonesRibbon.classList.remove('is-dragging');
        }
        setTimeout(() => {
          if (tonesRibbon) tonesRibbon.dataset.dragDist = '0';
        }, 120);
      }, { signal: cardSignal });

      // 3. Arrow buttons (‹ and ›)
      if (prevToneBtn) {
        prevToneBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          tonesRibbon.scrollBy({ left: -160, behavior: 'smooth' });
        });
      }
      if (nextToneBtn) {
        nextToneBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          tonesRibbon.scrollBy({ left: 160, behavior: 'smooth' });
        });
      }

      // 4. Grid vs Ribbon View Toggle
      if (viewToggleBtn && tonesWrapper) {
        viewToggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const isGrid = tonesWrapper.classList.toggle('is-grid');
          viewToggleBtn.textContent = isGrid ? '↔ Ribbon' : '⊞ Grid';
          viewToggleBtn.title = isGrid ? 'Switch to 1-row scrollable ribbon' : 'Switch to expanded grid view';
          try {
            localStorage.setItem('instareply_tone_view', isGrid ? 'grid' : 'ribbon');
          } catch (_) { }
        });

        // Restore saved view preference
        try {
          if (localStorage.getItem('instareply_tone_view') === 'grid') {
            tonesWrapper.classList.add('is-grid');
            viewToggleBtn.textContent = '↔ Ribbon';
          }
        } catch (_) { }
      }
    }

    // Tone chip clicks
    card.querySelectorAll('.instareply-tone-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        if (tonesRibbon && parseInt(tonesRibbon.dataset.dragDist || '0', 10) > 6) {
          return; // Dragged, suppress click
        }
        if (currentTone === chip.dataset.tone) return;
        currentTone = chip.dataset.tone;
        setCardActiveTone(card, currentTone);
        currentVariation = 0;
        executeReplyGeneration();
      });
    });

    // Language select change
    const langSelect = card.querySelector('#instareply-card-lang');
    if (langSelect) {
      langSelect.value = currentLanguage;
      setCardActiveLanguage(card, currentLanguage);
      langSelect.addEventListener('change', () => {
        const nextLang = langSelect.value;
        if (currentLanguage === nextLang) return;
        currentLanguage = nextLang;
        setCardActiveLanguage(card, currentLanguage);
        try {
          chrome.storage?.sync?.set({ replyLanguage: currentLanguage });
        } catch (_) { }
        currentVariation = 0;
        executeReplyGeneration();
      });
    }

    // Persona select change
    const personaSelect = card.querySelector('#instareply-card-persona');
    if (personaSelect) {
      personaSelect.value = currentPersona || 'auto';
      personaSelect.addEventListener('change', () => {
        currentPersona = personaSelect.value;
        try {
          chrome.storage?.sync?.set({ activePersona: currentPersona });
        } catch (_) { }
        currentVariation = 0;
        executeReplyGeneration();
      });
    }

    // Regen button
    card.querySelector('.instareply-btn-regen').addEventListener('click', () => {
      currentVariation += 1;
      updateVariationDots(card, currentVariation);
      executeReplyGeneration();
    });

    // Copy button
    const copyBtn = card.querySelector('.instareply-btn-copy');
    copyBtn.addEventListener('click', () => {
      const text = card.querySelector('.instareply-output-textarea')?.value || '';
      if (text) {
        navigator.clipboard.writeText(text);
        const originalText = copyBtn.innerHTML;
        copyBtn.innerHTML = '✓ Copied!';
        setTimeout(() => { copyBtn.innerHTML = originalText; }, 1800);
      }
    });

    // Insert button
    card.querySelector('.instareply-btn-insert').addEventListener('click', () => {
      const text = card.querySelector('.instareply-output-textarea')?.value || '';
      if (text && activeInputTarget) {
        insertTextIntoInstagramInput(activeInputTarget, text);
        closeCard();
      }
    });

    // Close button
    card.querySelector('.instareply-close-btn')?.addEventListener('click', closeCard);

    // Minimize & Expand controls
    const minBtn = card.querySelector('.instareply-minimize-btn');
    const expandBtn = card.querySelector('.instareply-expand-btn');
    const minBar = card.querySelector('.instareply-minimized-bar');
    const minCloseBtn = card.querySelector('.instareply-close-min-btn');

    function toggleMinimize(minimize) {
      if (minimize) {
        card.classList.add('is-minimized');
      } else {
        card.classList.remove('is-minimized');
      }
    }

    if (minBtn) {
      minBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleMinimize(true);
      });
    }

    if (expandBtn) {
      expandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleMinimize(false);
      });
    }

    if (minBar) {
      minBar.addEventListener('click', (e) => {
        if (!e.target.closest('button')) {
          toggleMinimize(false);
        }
      });
    }

    if (minCloseBtn) {
      minCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeCard();
      });
    }

    // Real-time character limit and counter listeners
    const outputTextarea = card.querySelector('.instareply-output-textarea');
    if (outputTextarea) {
      outputTextarea.addEventListener('input', () => {
        updateCardCharCount(card);
      });
    }

    const trimBtn = card.querySelector('#instareply-btn-trim');
    if (trimBtn) {
      trimBtn.addEventListener('click', () => {
        const textarea = card.querySelector('.instareply-output-textarea');
        if (!textarea) return;
        const activePlat = lastContextData?.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
        const limit = lastContextData?.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : 280);
        textarea.value = enforcePlatformLengthLimit(textarea.value, limit);
        updateCardCharCount(card);
      });
    }

    // Make card draggable across screen
    makeCardDraggable(card);

    // Make card resizable with corner grip
    makeCardResizable(card);

    // Initialize character counter
    updateCardCharCount(card);

    return card;
  }

  /**
   * Updates live character counter badge and auto-trim button on assistant card
   */
  function updateCardCharCount(card) {
    if (!card) return;
    const textarea = card.querySelector('.instareply-output-textarea');
    const badge = card.querySelector('#instareply-char-badge');
    const trimBtn = card.querySelector('#instareply-btn-trim');
    if (!textarea || !badge) return;

    const text = textarea.value || '';
    const charCount = text.length;
    const activePlat = lastContextData?.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
    const charLimit = lastContextData?.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : null);

    badge.classList.remove('is-near-limit', 'is-over-limit');

    if (charLimit) {
      if (charCount > charLimit) {
        badge.classList.add('is-over-limit');
        badge.textContent = `${charCount}/${charLimit} (+${charCount - charLimit})`;
        if (trimBtn) trimBtn.classList.remove('hidden');
      } else if (charCount >= charLimit - 30) {
        badge.classList.add('is-near-limit');
        badge.textContent = `${charCount}/${charLimit}`;
        if (trimBtn) trimBtn.classList.add('hidden');
      } else {
        badge.textContent = `${charCount}/${charLimit}`;
        if (trimBtn) trimBtn.classList.add('hidden');
      }
    } else {
      badge.textContent = `${charCount} chars`;
      if (trimBtn) trimBtn.classList.add('hidden');
    }
  }

  /**
   * Sets active visual state on stance buttons
   */
  function setCardActiveStance(card, stance) {
    if (!card) return;
    card.querySelectorAll('.instareply-stance-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.stance === stance);
    });
    const hintEl = card.querySelector('#instareply-stance-hint');
    if (hintEl) {
      if (stance === 'thread') {
        hintEl.textContent = 'Numbered multi-post thread (1/N, 2/N...)';
      } else if (stance === 'negative') {
        hintEl.textContent = 'Polite decline & firm boundary';
      } else if (stance === 'neutral') {
        hintEl.textContent = 'Objective, balanced & factual';
      } else {
        hintEl.textContent = 'Encouraging, supportive & warm';
      }
    }
  }

  /**
   * Sets active visual state on tone chips
   */
  function setCardActiveTone(card, tone) {
    if (!card) return;
    const cleanTone = normalizeToneName(tone);
    card.querySelectorAll('.instareply-tone-chip').forEach(chip => {
      const isActive = chip.dataset.tone === cleanTone;
      chip.classList.toggle('active', isActive);
      if (isActive) {
        // Auto-scroll active chip into view inside ribbon
        const ribbon = card.querySelector('.instareply-tones-ribbon');
        const wrapper = card.querySelector('.instareply-tones-wrapper');
        if (ribbon && (!wrapper || !wrapper.classList.contains('is-grid'))) {
          setTimeout(() => {
            const chipRect = chip.getBoundingClientRect();
            const ribbonRect = ribbon.getBoundingClientRect();
            if (chipRect.left < ribbonRect.left || chipRect.right > ribbonRect.right) {
              chip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
            }
          }, 60);
        }
        // Update active tone name label in header
        const hint = card.querySelector('#instareply-active-tone-name');
        if (hint) {
          hint.textContent = chip.textContent.trim();
        }
      }
    });
  }

  /**
   * Sets active visual state on language select and hint
   */
  function setCardActiveLanguage(card, lang) {
    if (!card) return;
    const select = card.querySelector('#instareply-card-lang');
    if (select && select.value !== lang) {
      select.value = lang;
    }
    const hintEl = card.querySelector('#instareply-lang-hint');
    if (hintEl) {
      const langNames = {
        auto: 'Auto (Match Context)',
        en: 'English',
        ja: 'Japanese (日本語)',
        'zh-TW': 'Trad. Chinese (繁體中文)',
        'zh-CN': 'Simp. Chinese (简体中文)',
        es: 'Spanish (Español)',
        fr: 'French (Français)',
        de: 'German (Deutsch)',
        ko: 'Korean (한국어)',
        pt: 'Portuguese (Português)',
        it: 'Italian (Italiano)'
      };
      hintEl.textContent = langNames[lang] || lang;
    }
  }

  /**
   * Shows/hides loading spinner in output wrapper
   */
  function showCardLoading(card, isLoading) {
    if (!card) return;
    const loadingEl = card.querySelector('.instareply-loading-container');
    const errorEl = card.querySelector('.instareply-error-container');
    const textarea = card.querySelector('.instareply-output-textarea');
    const insightBar = card.querySelector('.instareply-insight-bar');

    if (isLoading) {
      if (loadingEl) loadingEl.classList.remove('hidden');
      if (errorEl) errorEl.classList.add('hidden');
      if (textarea) textarea.classList.add('hidden');
      if (insightBar) {
        insightBar.innerHTML = `<span class="instareply-sentiment-pill">🔍 Analyzing sentiment & context...</span>`;
      }
    } else {
      if (loadingEl) loadingEl.classList.add('hidden');
    }
  }

  /**
   * Injects drafted text into Instagram React inputs (ContentEditable or Textarea)
   */
  function insertTextIntoInstagramInput(element, text, contextOverride = null) {
    if (!element) {
      element = document.querySelector('form textarea, div[role="textbox"][contenteditable="true"]');
    }
    if (!element) return;

    const ctx = contextOverride || lastContextData;

    // Prepend or correct @author mention ONLY on platforms that use flat @handle replies (Instagram & Threads)
    // and only when targetAuthor is a valid single-token handle (prevents '@Full Name • Title' corruption on LinkedIn/Email/Reddit/Google Play)
    const activePlat = ctx?.platform || (typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram');
    let textToInsert = text;
    const isHandleMentionPlatform = typeof InstaReplyUtils !== 'undefined' && typeof InstaReplyUtils.shouldAutoPrependMention === 'function'
      ? InstaReplyUtils.shouldAutoPrependMention(activePlat, ctx?.author)
      : ((activePlat === 'instagram' || activePlat === 'threads') && Boolean(ctx?.author && /^[a-zA-Z0-9._-]+$/.test(ctx.author.trim().replace(/^@/, ''))));

    if (ctx?.author && ctx.contextType === 'comment' && isHandleMentionPlatform) {
      const targetAuthor = ctx.author.trim().replace(/^@/, '');
      const authorMention = `@${targetAuthor}`;
      const shouldPrepend = Boolean(ctx.isSpecificCommentReply) ||
        Boolean(ctx.postAuthor && targetAuthor.toLowerCase() !== ctx.postAuthor.trim().replace(/^@/, '').toLowerCase() && activePlat === 'instagram');

      if (shouldPrepend) {
        // If text already begins with an @mention, ensure it matches targetAuthor
        const leadingMentionMatch = textToInsert.match(/^@([a-zA-Z0-9._-]+)\s*/);
        if (leadingMentionMatch) {
          if (leadingMentionMatch[1].toLowerCase() !== targetAuthor.toLowerCase()) {
            // Replace mismatched handle with the correct target author
            textToInsert = textToInsert.replace(/^@[a-zA-Z0-9._-]+\s*/, `${authorMention} `);
          }
        } else {
          textToInsert = `${authorMention} ${textToInsert}`;
        }
      }
    }

    // Strictly enforce platform character limit on insertion (e.g. 280 on X, 350 on Google Play, 500 on Threads)
    const effectiveLimit = ctx?.charLimit || (activePlat === 'x' ? 280 : activePlat === 'threads' ? 500 : activePlat === 'google_play' ? 350 : null);
    if (effectiveLimit && textToInsert.length > effectiveLimit) {
      textToInsert = enforcePlatformLengthLimit(textToInsert, effectiveLimit);
    }

    element.focus();

    const tag = (element.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'input') {
      // Standard input or textarea
      // Use correct prototype descriptor for the specific element type
      try {
        const proto = tag === 'textarea'
          ? window.HTMLTextAreaElement?.prototype
          : window.HTMLInputElement?.prototype;
        const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;

        if (nativeSetter) {
          nativeSetter.call(element, textToInsert);
        } else {
          element.value = textToInsert;
        }
      } catch (err) {
        element.value = textToInsert;
      }

      // Update React internal value tracker if present
      if (element._valueTracker) {
        try {
          element._valueTracker.setValue('');
        } catch (_) { }
      }

      // Dispatch InputEvent with data
      try {
        const inputEvent = new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: textToInsert
        });
        element.dispatchEvent(inputEvent);
      } catch (_) { }

      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
      // ContentEditable insertion (React, Draft.js, Lexical)
      let execSuccess = false;
      try {
        if (window.getSelection && document.createRange && (element.textContent || '').trim().length > 0) {
          const range = document.createRange();
          range.selectNodeContents(element);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
        execSuccess = document.execCommand('insertText', false, textToInsert);
      } catch (_) { }

      // Only fall back to innerText if execCommand explicitly failed/returned false
      // to avoid duplicating text in Lexical / Draft.js editors
      if (!execSuccess) {
        try {
          element.innerText = textToInsert;

          // Dispatch input events
          const inputEvent = new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: textToInsert
          });
          element.dispatchEvent(inputEvent);

          // Move cursor to end
          const range = document.createRange();
          const sel = window.getSelection();
          range.selectNodeContents(element);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        } catch (_) { }
      }
    }

    element.focus();

    // Scroll comment input into view smoothly
    try {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (_) { }
  }

  /**
   * Helper to check if element is inside a position:fixed container
   */
  function isFixedElement(el) {
    let curr = el;
    while (curr && curr !== document.body) {
      if (window.getComputedStyle && window.getComputedStyle(curr).position === 'fixed') {
        return true;
      }
      curr = curr.parentElement;
    }
    return false;
  }

  /**
   * Helper to locate the outer floating mini-window / dialog container
   */
  function findFloatingChatContainer(el) {
    if (!el) return null;
    if (el.closest) {
      const modal = el.closest('.ig-pip-window, .ig-dm-card');
      if (modal) return modal;
    }
    let curr = el;
    while (curr && curr !== document.body) {
      if (curr.classList && (curr.classList.contains('ig-pip-window') || curr.classList.contains('ig-dm-card') || curr.classList.contains('ig-dm-composer'))) {
        return curr;
      }
      if (window.getComputedStyle) {
        const s = window.getComputedStyle(curr);
        if (
          (s.position === 'fixed' || s.position === 'absolute') &&
          parseInt(s.bottom, 10) <= 80 &&
          curr.offsetWidth >= 220 && curr.offsetWidth <= 550 &&
          curr.offsetHeight >= 200 &&
          !curr.querySelector('div[aria-label*="comment" i], textarea[aria-label*="comment" i]')
        ) {
          return curr;
        }
      }
      curr = curr.parentElement;
    }
    return null;
  }

  /**
   * Position the floating card directly above, below, or beside the trigger
   */
  function positionCard(card, triggerBtn, inputEl) {
    if (card && card.dataset.userDragged === 'true') {
      return;
    }
    const target = triggerBtn || inputEl;
    const rect = target.getBoundingClientRect();
    const cardWidth = card.offsetWidth || 390;
    const cardHeight = card.offsetHeight || 330;

    const inFloatingChat = isInsideFloatingChat(target);
    const isFixed = inFloatingChat || isFixedElement(target);

    if (inFloatingChat) {
      // For PIP floating mini-window: position to the LEFT of the mini-window so the chat is never covered!
      const floatingChat = findFloatingChatContainer(target);
      const chatRect = floatingChat ? floatingChat.getBoundingClientRect() : rect;

      card.style.position = 'fixed';
      let left = chatRect.left - cardWidth - 12;
      let top = chatRect.bottom - cardHeight;

      // If screen is too narrow to fit side-by-side on the left, try placing above the chat window
      if (left < 10) {
        if (chatRect.top - cardHeight - 12 >= 10) {
          top = chatRect.top - cardHeight - 12;
          left = Math.max(10, Math.min(chatRect.right - cardWidth, window.innerWidth - cardWidth - 16));
        } else {
          left = 10;
        }
      }

      // Vertical viewport boundary checks
      if (top < 10) {
        top = 10;
      }
      if (top + cardHeight > window.innerHeight - 10) {
        top = window.innerHeight - cardHeight - 10;
      }

      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    } else if (isFixed) {
      card.style.position = 'fixed';
      let top = rect.top - cardHeight - 12;
      let left = rect.left;

      if (top < 10) {
        top = rect.bottom + 10;
      }
      if (left < 10) {
        left = 10;
      }
      if (left + cardWidth > window.innerWidth - 16) {
        left = window.innerWidth - cardWidth - 16;
      }
      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    } else {
      card.style.position = 'absolute';
      let top = window.scrollY + rect.top - cardHeight - 12;
      let left = window.scrollX + rect.left;

      // Boundary check for top edge
      if (top < window.scrollY + 10) {
        top = window.scrollY + rect.bottom + 10;
      }

      // Boundary check for left edge
      if (left < 10) {
        left = 10;
      }

      // Boundary check for right edge
      if (left + cardWidth > window.innerWidth - 16) {
        left = window.innerWidth - cardWidth - 16;
      }

      card.style.top = `${top}px`;
      card.style.left = `${left}px`;
    }
  }

  /**
   * Closes the active card
   */
  function closeCard() {
    clearTimeout(prefetchTimer);
    clearTimeout(stancePrefetchTimer);
    currentGenerationId++;
    activeGenerationContext = null;

    if (cardAbortController) {
      cardAbortController.abort();
      cardAbortController = null;
    }

    // Resume video if paused by InstaReply
    try {
      const pausedVideo = document.querySelector('video[data-instareply-paused="true"]');
      if (pausedVideo) {
        delete pausedVideo.dataset.instareplyPaused;
        pausedVideo.play().catch(() => { });
      }
    } catch (_) { }

    if (activeCard && activeCard.parentNode) {
      activeCard.parentNode.removeChild(activeCard);
    }
    activeCard = null;
    activeInputTarget = null;
  }

  /**
   * Global click listener to close card on outside click
   */
  function setupGlobalClickListener() {
    document.addEventListener('click', (e) => {
      if (activeCard && !activeCard.contains(e.target) && !e.target.closest('.instareply-shortcut-btn')) {
        closeCard();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeCard) {
        closeCard();
      }
    });
  }

  /**
   * Enables free dragging of the assistant card across the viewport by its header
   */
  function makeCardDraggable(card) {
    const header = card.querySelector('.instareply-card-header');
    const minBar = card.querySelector('.instareply-minimized-bar');
    if (!header) return;

    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let cardStartX = 0;
    let cardStartY = 0;

    function onPointerDown(e) {
      if (e.target.closest('button') || e.target.closest('select') || e.target.closest('input') || e.target.closest('a')) {
        return;
      }
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;

      const rect = card.getBoundingClientRect();
      cardStartX = rect.left;
      cardStartY = rect.top;

      card.style.position = 'fixed';
      card.style.left = `${cardStartX}px`;
      card.style.top = `${cardStartY}px`;
      card.style.right = 'auto';
      card.style.bottom = 'auto';
      card.dataset.userDragged = 'true';
      card.classList.add('is-dragging');

      const moveOpts = cardAbortController ? { passive: false, signal: cardAbortController.signal } : { passive: false };
      const upOpts = cardAbortController ? { once: true, signal: cardAbortController.signal } : { once: true };
      document.addEventListener('pointermove', onPointerMove, moveOpts);
      document.addEventListener('pointerup', onPointerUp, upOpts);
      e.preventDefault();
    }

    function onPointerMove(e) {
      if (!isDragging) return;
      e.preventDefault();
      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      let newLeft = cardStartX + deltaX;
      let newTop = cardStartY + deltaY;

      const cardWidth = card.offsetWidth || 390;
      const cardHeight = card.offsetHeight || 200;
      const maxLeft = Math.max(10, window.innerWidth - cardWidth - 10);
      const maxTop = Math.max(10, window.innerHeight - cardHeight - 10);

      newLeft = Math.max(10, Math.min(newLeft, maxLeft));
      newTop = Math.max(10, Math.min(newTop, maxTop));

      card.style.left = `${newLeft}px`;
      card.style.top = `${newTop}px`;
    }

    function onPointerUp() {
      isDragging = false;
      card.classList.remove('is-dragging');
      document.removeEventListener('pointermove', onPointerMove);
    }

    header.addEventListener('pointerdown', onPointerDown);
    if (minBar) {
      minBar.addEventListener('pointerdown', onPointerDown);
    }
  }

  /**
   * Enables free resizing of the assistant card using a corner grip handle
   */
  function makeCardResizable(card) {
    const grip = card.querySelector('.instareply-resize-grip');
    if (!grip) return;

    let isResizing = false;
    let startX = 0;
    let startY = 0;
    let startW = 0;
    let startH = 0;

    // Restore previously saved width & height
    try {
      const savedWidth = localStorage.getItem('instareply_card_width');
      const savedHeight = localStorage.getItem('instareply_card_height');
      if (savedWidth) {
        const w = parseInt(savedWidth, 10);
        if (w >= 340 && w <= Math.min(850, window.innerWidth - 20)) {
          card.style.width = `${w}px`;
        }
      }
      if (savedHeight) {
        const h = parseInt(savedHeight, 10);
        if (h >= 300 && h <= Math.min(900, window.innerHeight - 20)) {
          card.style.height = `${h}px`;
        }
      }
    } catch (_) { }

    function onPointerDown(e) {
      isResizing = true;
      startX = e.clientX;
      startY = e.clientY;
      startW = card.offsetWidth;
      startH = card.offsetHeight;

      card.classList.add('is-resizing');
      const moveOpts = cardAbortController ? { passive: false, signal: cardAbortController.signal } : { passive: false };
      const upOpts = cardAbortController ? { once: true, signal: cardAbortController.signal } : { once: true };
      document.addEventListener('pointermove', onPointerMove, moveOpts);
      document.addEventListener('pointerup', onPointerUp, upOpts);
      e.preventDefault();
      e.stopPropagation();
    }

    function onPointerMove(e) {
      if (!isResizing) return;
      e.preventDefault();
      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      const minW = 340;
      const maxW = Math.min(850, window.innerWidth - 20);
      const minH = 300;
      const maxH = Math.min(900, window.innerHeight - 20);

      const newWidth = Math.max(minW, Math.min(startW + deltaX, maxW));
      const newHeight = Math.max(minH, Math.min(startH + deltaY, maxH));

      card.style.width = `${newWidth}px`;
      card.style.height = `${newHeight}px`;
    }

    function onPointerUp() {
      if (!isResizing) return;
      isResizing = false;
      card.classList.remove('is-resizing');
      document.removeEventListener('pointermove', onPointerMove);

      try {
        localStorage.setItem('instareply_card_width', String(card.offsetWidth));
        localStorage.setItem('instareply_card_height', String(card.offsetHeight));
      } catch (_) { }
    }

    grip.addEventListener('pointerdown', onPointerDown);
  }

  /**
   * Helper to get value from either textarea or contenteditable element
   */
  function getElementValue(el) {
    if (!el) return '';
    if (el.tagName.toLowerCase() === 'textarea' || el.tagName.toLowerCase() === 'input') {
      return el.value || '';
    }
    return el.innerText || el.textContent || '';
  }

  /**
   * Helper: Escape HTML string
   */
  function escapeHTML(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Helper: Fetch config from service worker
   */
  async function getConfig() {
    try {
      const cfg = await chrome.runtime.sendMessage({ action: 'GET_CONFIG' }) || {};
      cachedConfig = cfg;
      return cfg;
    } catch {
      return cachedConfig || {};
    }
  }

  // Pre-load configuration into memory and invalidate local reply cache when persona/voice/KB settings change
  (async () => {
    try {
      const cfg = await getConfig();
      if (cfg?.activePersona) currentPersona = cfg.activePersona;
    } catch (_) { }
  })();
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes) => {
        if (
          changes &&
          (changes.activePersona || changes.myVoiceSamples || changes.knowledgeBase || changes.customInstructions || changes.provider)
        ) {
          replyCache.clear();
          if (changes.activePersona?.newValue) {
            currentPersona = changes.activePersona.newValue;
          }
        }
        getConfig();
      });
    }
  } catch (_) { }

  /**
   * Scans the current page for visible comments, reviews, or discussion items for Inbox Zero Triage Mode
   */
  function scanPageForTriageQueue() {
    const activePlat = typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram';
    triageCandidateNodes = [];
    const results = [];
    const seenTexts = new Set();

    const selectors = [
      'ul li',
      '.ig-comment',
      'ytd-comment-thread-renderer',
      'ytcp-comment-thread',
      'shreddit-comment',
      '.timeline-comment',
      '.review-body',
      '[data-testid="tweet"]',
      '.commtext'
    ];

    const nodes = Array.from(document.querySelectorAll(selectors.join(', ')));
    for (const node of nodes) {
      if (results.length >= 15) break;
      if (node.closest('.instareply-card-overlay') || node.closest('header, nav')) continue;

      let author = '';
      let text = '';

      if (activePlat === 'instagram') {
        author = extractAuthorFromCommentContainer(node) || '';
        text = extractCommentTextFromContainer(node, author) || '';
      } else {
        const authorEl = node.querySelector('#author-text, .author, .hnuser, a[href*="/user/"], a[href^="/@"], strong, h3');
        author = authorEl ? (authorEl.textContent || '').trim().replace(/^[@u/]+/, '') : '';
        const bodyEl = node.querySelector('#content-text, .comment-body, [slot="comment"], [data-testid="tweetText"], p, span[dir="auto"]');
        text = bodyEl ? (bodyEl.textContent || '').trim() : (node.textContent || '').trim();
      }

      text = text.replace(/\s+/g, ' ').trim();
      if (!text || text.length < 4 || text.length > 600) continue;
      const dedupeKey = `${author}:${text.slice(0, 60)}`.toLowerCase();
      if (seenTexts.has(dedupeKey)) continue;
      seenTexts.add(dedupeKey);

      const index = triageCandidateNodes.length;
      triageCandidateNodes.push({ node, author: author || 'commenter', text });
      results.push({
        index,
        platform: activePlat,
        author: author || 'commenter',
        text: text.slice(0, 240)
      });
    }

    return results;
  }

  // Listener for messages from Side Panel or Popup
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.action === 'INSERT_REPLY_FROM_SIDEPANEL') {
        const target = activeInputTarget || document.querySelector('form textarea, div[role="textbox"][contenteditable="true"]');
        if (target) {
          insertTextIntoInstagramInput(target, message.text, message.context || lastContextData);
          if (typeof target.focus === 'function') target.focus();
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false, error: 'Target input field not found on page' });
        }
        return true;
      }

      if (message.action === 'GET_PAGE_REPLY_CONTEXT') {
        sendResponse({ success: true, context: lastContextData || null });
        return true;
      }

      if (message.action === 'SCAN_UNANSWERED_COMMENTS') {
        const items = scanPageForTriageQueue();
        sendResponse({ success: true, items });
        return true;
      }

      if (message.action === 'SELECT_TRIAGE_ITEM') {
        const idx = typeof message.index === 'number' ? message.index : -1;
        const entry = triageCandidateNodes[idx];
        if (entry && entry.node && document.body.contains(entry.node)) {
          try {
            entry.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
            const origOutline = entry.node.style.outline;
            entry.node.style.outline = '2px solid #8b5cf6';
            setTimeout(() => { entry.node.style.outline = origOutline; }, 1800);
          } catch (_) { }
        }
        const activePlat = typeof SocialPlatformDetector !== 'undefined' ? SocialPlatformDetector.detectPlatform() : 'instagram';
        const baseCtx = entry ? {
          platform: activePlat,
          contextType: 'comment',
          author: entry.author || 'user',
          incomingText: entry.text || '',
          postCaption: lastContextData?.postCaption || document.title || '',
          postAuthor: lastContextData?.postAuthor || '',
          isSpecificCommentReply: true
        } : (lastContextData || null);
        if (baseCtx) {
          lastContextData = baseCtx;
        }
        sendResponse({ success: true, context: baseCtx });
        return true;
      }

      if (message.action === 'CONTEXT_MENU_TRIGGER') {
        const activeEl = document.activeElement;
        const isEditableActive = activeEl && (
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'INPUT' ||
          activeEl.isContentEditable ||
          activeEl.getAttribute?.('contenteditable') === 'true' ||
          activeEl.getAttribute?.('role') === 'textbox'
        ) && !activeEl.closest?.('.instareply-card-overlay');

        const targetInput = (lastContextMenuTarget && document.body.contains(lastContextMenuTarget))
          ? lastContextMenuTarget
          : (isEditableActive ? activeEl : document.querySelector('textarea, [contenteditable="true"], div[role="textbox"], input[type="text"]'));

        if (targetInput) {
          if (message.selectionText && !getElementValue(targetInput).trim()) {
            insertTextIntoInstagramInput(targetInput, message.selectionText);
          }
          const ctxType = detectContextType(targetInput);
          if (message.mode === 'quick') {
            showQuickReplyToast('✨ InstaReply AI: Refining your message with page context...');
            generateQuickReply({
              targetInput,
              contextType: ctxType,
              triggerBtn: null,
              explicitTone: message.tone || null
            });
          } else {
            openAssistantCard(targetInput, ctxType, targetInput);
          }
          sendResponse({ success: true });
        } else {
          showQuickReplyToast('⚠️ Click inside a text field first, then right-click to use InstaReply AI.');
          sendResponse({ success: false, error: 'No editable input found' });
        }
        return true;
      }
    });
  }

})();
