// InstaReply AI - Main World Bridge for Chrome Built-in Prompt API (Gemini Nano)

(function () {
  'use strict';

  let bridgeSecurityToken = null;
  window.__INSTAREPLY_BRIDGE_ACTIVE__ = true;
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-instareply-bridge', 'ready');
    }
  } catch (_) {}

  // Listen for requests from the content script (isolated world)
  window.addEventListener('message', async (event) => {
    if (event.source !== window || !event.data) {
      return;
    }

    // Secure token handshake from isolated content script
    if (event.data.type === 'INSTAREPLY_INIT_BRIDGE_AUTH') {
      if (!bridgeSecurityToken && typeof event.data.token === 'string' && event.data.token.startsWith('ir_')) {
        bridgeSecurityToken = event.data.token;
      }
      return;
    }

    if (event.data.type !== 'INSTAREPLY_RUN_PROMPT_API') {
      return;
    }

    // Guard against cross-context message spoofing: strictly require initialized & matching auth token
    if (!bridgeSecurityToken || !event.data.token || event.data.token !== bridgeSecurityToken) {
      console.warn('[InstaReply AI] Unauthorized Prompt API execution attempt blocked.');
      return;
    }

    const { requestId, payload } = event.data;

    try {
      // 1. Detect any supported Prompt API interface (W3C LanguageModel or legacy window.ai)
      let apiInterface = null;
      let apiKind = '';

      if (typeof LanguageModel !== 'undefined') {
        apiInterface = LanguageModel;
        apiKind = 'LanguageModel';
      } else if (typeof window !== 'undefined' && window.LanguageModel) {
        apiInterface = window.LanguageModel;
        apiKind = 'LanguageModel';
      } else if (typeof window !== 'undefined' && window.ai?.languageModel) {
        apiInterface = window.ai.languageModel;
        apiKind = 'window.ai.languageModel';
      } else if (typeof ai !== 'undefined' && ai?.languageModel) {
        apiInterface = ai.languageModel;
        apiKind = 'ai.languageModel';
      } else if (typeof window !== 'undefined' && window.ai?.assistant) {
        apiInterface = window.ai.assistant;
        apiKind = 'window.ai.assistant';
      }

      if (!apiInterface) {
        window.postMessage({
          type: 'INSTAREPLY_PROMPT_API_RESPONSE',
          requestId,
          success: false,
          error: 'Chrome Built-in AI (Gemini Nano) is not available in this browser. Requires Desktop Chrome 138+ (or switch to Google Gemini API / Groq in Quick Start settings).'
        }, '*');
        return;
      }

      // Helper: resolve visual input (active <video> frame or thumbnail Blob) for Prompt API multimodal vision
      async function resolveVisualInput() {
        if (payload.enableMultimodalVision === false) return null;

        // 1. For videos/reels, try capturing the live <video> element directly (Prompt API accepts HTMLVideoElement)
        if (payload.postVisuals?.mediaType === 'video' && typeof document !== 'undefined') {
          try {
            const videos = Array.from(document.querySelectorAll('video')).filter(v => {
              if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return false;
              const rect = v.getBoundingClientRect();
              return rect.width > 80 && rect.height > 80 && rect.bottom > 0 && rect.top < window.innerHeight;
            });
            if (videos.length > 0) {
              const playing = videos.find(v => !v.paused) || videos[0];
              if (playing) return playing;
            }
          } catch (_) {}
        }

        // 2. Fallback to fetching thumbnail/photo URL as a Blob
        const thumbUrl = payload.postVisuals?.thumbnailUrl;
        if (thumbUrl && typeof thumbUrl === 'string' && thumbUrl.startsWith('http')) {
          try {
            const res = await fetch(thumbUrl);
            if (res.ok) {
              const blob = await res.blob();
              if (blob.size > 0 && blob.size <= 8 * 1024 * 1024) {
                return blob;
              }
            }
          } catch (_) {}
        }

        return null;
      }

      // Shared capability options for Chrome Built-in Prompt API (Gemini Nano)
      const textCapabilityOptions = {
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }]
      };
      const visionCapabilityOptions = {
        expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }]
      };

      // Check availability / capabilities
      let supportsVision = false;
      if (typeof apiInterface.availability === 'function') {
        let avail = await apiInterface.availability(textCapabilityOptions).catch(() => null);
        if (!avail) {
          avail = await apiInterface.availability().catch(() => null);
        }

        if (avail === 'no' || avail === 'unavailable') {
          window.postMessage({
            type: 'INSTAREPLY_PROMPT_API_RESPONSE',
            requestId,
            success: false,
            error: 'Gemini Nano is unavailable on this device. Requires Desktop Chrome 138+ with >=22 GB free disk and >=16 GB RAM (or >4 GB VRAM), or switch to Google Gemini API / Groq in Quick Start.'
          }, '*');
          return;
        }
        if (avail === 'downloading' || avail === 'downloadable' || avail === 'after-download') {
          console.log('[InstaReply AI] Gemini Nano model needs download or is downloading...');
        }

        if (payload.enableMultimodalVision !== false) {
          const visionAvail = await apiInterface.availability(visionCapabilityOptions).catch(() => null);
          supportsVision = Boolean(visionAvail && visionAvail !== 'no' && visionAvail !== 'unavailable');
        }
      } else if (typeof apiInterface.capabilities === 'function') {
        const caps = await apiInterface.capabilities().catch(() => null);
        if (caps && caps.available === 'no') {
          window.postMessage({
            type: 'INSTAREPLY_PROMPT_API_RESPONSE',
            requestId,
            success: false,
            error: 'Gemini Nano returned availability: "no". Please check Chrome requirements or switch to Google Gemini API / Groq in Quick Start.'
          }, '*');
          return;
        }
      }

      const visualInput = supportsVision ? await resolveVisualInput() : null;
      let useVision = Boolean(visualInput);

      const platformName = (payload.platform || 'instagram').replace(/_/g, ' ');
      const systemInstruction = `You are an expert ${platformName} social media assistant. Respond in valid JSON with fields: sentiment (positive, question, negative, neutral), sentimentLabel, topics (string array), visualAnalysis (brief 1-sentence description of what you see in the post visuals), isSpamOrTroll (boolean), spamReason (string), recommendedAction (none, ignore, report_block, firm_boundary), reply (the text to post).`;

      const activeCapabilityOptions = useVision ? visionCapabilityOptions : textCapabilityOptions;
      const sessionOptions = {
        ...activeCapabilityOptions,
        initialPrompts: [
          { role: 'system', content: systemInstruction }
        ]
      };

      let session;
      try {
        session = await apiInterface.create(sessionOptions);
      } catch (createErr) {
        console.warn('[InstaReply AI] Full/multimodal session create failed, attempting text-only fallback...', createErr);
        useVision = false;
        try {
          session = await apiInterface.create({
            ...textCapabilityOptions,
            initialPrompts: [{ role: 'system', content: systemInstruction }]
          });
        } catch (_) {
          try {
            session = await apiInterface.create({
              expectedOutputs: textCapabilityOptions.expectedOutputs,
              systemPrompt: systemInstruction
            });
          } catch (legacyErr) {
            session = await apiInterface.create({
              systemPrompt: systemInstruction
            });
          }
        }
      }

      const isCommentReply = payload.replyMode === 'comment_reply' || Boolean(payload.isSpecificCommentReply);
      const stance = payload.stance || 'positive';
      let stanceRule = '2. Stance: Positive. Be warm, supportive, and encouraging.';
      if (stance === 'negative') {
        stanceRule = '2. Stance: Negative / Firm. Politely disagree, set firm boundaries, or decline respectfully without enthusiasm.';
      } else if (stance === 'neutral') {
        stanceRule = '2. Stance: Neutral. Be objective, calm, and matter-of-fact without emotional hype or negativity.';
      }
      const replyLang = payload.replyLanguage || 'auto';
      let langRule = '5. Language: Strictly match the language of the incoming comment/post (e.g. if Japanese, reply in natural Japanese; if Traditional Chinese, reply in Traditional Chinese; if Spanish, reply in Spanish; if English, reply in English). Do NOT default or translate to English unless context is English!';
      if (replyLang !== 'auto') {
        const langMap = {
          'en': 'English', 'ja': 'Japanese', 'zh-TW': 'Traditional Chinese', 'zh-CN': 'Simplified Chinese',
          'es': 'Spanish', 'fr': 'French', 'de': 'German', 'ko': 'Korean', 'pt': 'Portuguese', 'it': 'Italian'
        };
        langRule = `5. Language: Always write the entire reply in ${langMap[replyLang] || replyLang}.`;
      }

      const includeToneDrafts = !payload.userDraftHint && (!payload.variationIndex || payload.variationIndex === 0);
      const prompt = `${platformName.toUpperCase()} Context:
- Target Reply Stance: ${stance.toUpperCase()}
${payload.relationshipSummary ? `- Relationship: ${payload.relationshipSummary}` : ''}
${payload.isCurrentUserPostAuthor ? `- User Role: POST CREATOR (@${payload.postAuthor}) replying to audience` : (isCommentReply ? `- User Role: Replying to @${payload.author}'s comment` : '- User Role: Writing a top-level post comment')}
${payload.postAuthor ? `- Post Author: @${payload.postAuthor}` : ''}
${payload.postVisuals?.description ? `- Post Visual Content (${payload.postVisuals.mediaType === 'video' ? 'Video' : 'Photo'}): "${payload.postVisuals.description}"` : ''}
${useVision ? '- Visual Input Attached: An image or video frame from this post is attached. Observe it directly and ground your reply in what you see.' : ''}
${payload.postCaption ? `- Original Post Caption: "${payload.postCaption}"` : ''}
${isCommentReply ? `- Comment Being Replied To: "${payload.incomingText}" (by @${payload.author})` : `- Incoming / Post Context: "${payload.incomingText || platformName + ' post'}"`}
${payload.author && !isCommentReply ? `- Author: @${payload.author}` : ''}
${payload.userDraftHint ? `- User Draft Hint: "${payload.userDraftHint}" (incorporate this hint!)` : ''}
${payload.myVoiceSamples ? `- Creator Voice Samples to Mimic: "${payload.myVoiceSamples}" (closely mimic this personal rhythm, vocabulary, and punctuation)` : ''}
${payload.knowledgeBase ? `- Knowledge Base Facts: "${payload.knowledgeBase}"` : ''}
- Tone: ${payload.tone}

CRITICAL RULES:
${payload.isCurrentUserPostAuthor ? '1. You are the CREATOR (@' + payload.postAuthor + '). Speak in first person ("I", "my") and answer or thank your audience.' : (isCommentReply ? '1. Directly answer @' + payload.author + '\'s specific comment while referencing the post context.' : '1. Write an engaging top-level comment on the creator\'s post and visual content.')}
${stanceRule}
${(useVision || payload.postVisuals?.description) ? '3. Visual Grounding: Reference what is depicted in the attached image/video frame or visual description.' : ''}
4. Be authentic, concise (1-2 sentences), and tailored to ${platformName}. Avoid robotic marketing language.
${langRule}
${includeToneDrafts ? '6. Also provide alternative reply drafts for contrasting tone styles inside "toneDrafts".' : ''}
${payload.enableSpamFilter !== false ? '7. If comment is spam or toxic trolling, set "isSpamOrTroll": true, "spamReason": "reason", "recommendedAction": "ignore" | "report_block" | "firm_boundary"; otherwise set "isSpamOrTroll": false.' : ''}

Respond with valid JSON:
{
  "sentiment": "positive",
  "sentimentLabel": "🟢 Positive",
  "topics": ["topic1", "topic2"],
  "visualAnalysis": "Brief 1-sentence description of what you see in the post visuals",
  "isSpamOrTroll": false,
  "spamReason": "",
  "recommendedAction": "none",
  "reply": "Draft reply here in requested tone"${includeToneDrafts ? ',\n  "toneDrafts": {\n    "humorous": "Funny draft",\n    "playful": "Playful draft",\n    "savage": "Savage draft",\n    "concise": "Short draft"\n  }' : ''}
}`;

      const responseConstraint = {
        type: 'object',
        properties: {
          sentiment: { type: 'string', enum: ['positive', 'question', 'negative', 'neutral'] },
          sentimentLabel: { type: 'string' },
          topics: { type: 'array', items: { type: 'string' } },
          visualAnalysis: { type: 'string' },
          isSpamOrTroll: { type: 'boolean' },
          spamReason: { type: 'string' },
          recommendedAction: { type: 'string', enum: ['none', 'ignore', 'report_block', 'firm_boundary'] },
          reply: { type: 'string' },
          ...(includeToneDrafts ? { toneDrafts: { type: 'object', additionalProperties: { type: 'string' } } } : {})
        },
        required: ['sentiment', 'sentimentLabel', 'reply']
      };

      const promptInput = (useVision && visualInput)
        ? [{
            role: 'user',
            content: [
              { type: 'text', value: prompt },
              { type: 'image', value: visualInput }
            ]
          }]
        : prompt;

      let result = '';
      try {
        try {
          result = await session.prompt(promptInput, { responseConstraint });
        } catch (_) {
          if (useVision && visualInput) {
            try {
              result = await session.prompt(promptInput);
            } catch (_visionErr) {
              useVision = false;
              result = await session.prompt(prompt);
            }
          } else {
            result = await session.prompt(prompt);
          }
        }
      } finally {
        try {
          if (session && typeof session.destroy === 'function') {
            session.destroy();
          }
        } catch (_) {}
      }

      let parsed = {
        sentiment: 'positive',
        sentimentLabel: '⚡ On-Device AI',
        topics: [platformName],
        reply: result.trim()
      };

      try {
        let clean = result.trim();
        if (clean.startsWith('```')) {
          clean = clean.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
        }
        const json = JSON.parse(clean);
        parsed = { ...parsed, ...json };
      } catch (_) {}

      // Send result back to content script
      window.postMessage({
        type: 'INSTAREPLY_PROMPT_API_RESPONSE',
        requestId,
        success: true,
        modelUsed: `Gemini Nano (Built-in AI)${useVision ? ' 👁️ Vision' : ''}`,
        ...parsed
      }, '*');
    } catch (err) {
      window.postMessage({
        type: 'INSTAREPLY_PROMPT_API_RESPONSE',
        requestId,
        success: false,
        error: `Edge AI error: ${err.message || 'Prompt execution failed.'}`
      }, '*');
    }
  });

  // Signal that the bridge is active in the page
  window.__INSTAREPLY_BRIDGE_ACTIVE__ = true;
})();
