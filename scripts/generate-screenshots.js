#!/usr/bin/env node
/**
 * InstaReply AI - Chrome Web Store Screenshot Generator (1280x800 PNG)
 * Renders crisp, authentic 1280x800 screenshots using Headless Chrome.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const PROMO_DIR = path.join(ROOT_DIR, 'promo');
const ICON_B64 = fs.readFileSync(path.join(ROOT_DIR, 'icons/icon128.png')).toString('base64');
const ICON_DATA_URI = `data:image/png;base64,${ICON_B64}`;

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'google-chrome',
  'chromium',
  'chromium-browser'
];

function findChrome() {
  for (const bin of CHROME_CANDIDATES) {
    if (bin.startsWith('/') && fs.existsSync(bin)) return bin;
  }
  return 'google-chrome';
}

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  html, body {
    width: 1280px;
    height: 800px;
    overflow: hidden;
    background:
      radial-gradient(circle at 14% 18%, rgba(225, 48, 108, 0.24), transparent 44%),
      radial-gradient(circle at 86% 84%, rgba(56, 189, 248, 0.20), transparent 46%),
      radial-gradient(circle at 75% 16%, rgba(168, 85, 247, 0.22), transparent 42%),
      linear-gradient(135deg, #090614 0%, #130b29 48%, #0c1324 100%);
    color: #F3F4F6;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    width: 1280px;
    height: 800px;
    padding: 34px 48px 36px;
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .hero {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }
  .hero-left {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #f472b6;
  }
  .hero h1 {
    font-size: 36px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.15;
    color: #ffffff;
  }
  .hero h1 .grad {
    background: linear-gradient(90deg, #f97316 0%, #ec4899 48%, #a855f7 82%, #38bdf8 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }
  .hero p {
    font-size: 16px;
    color: #cbd5e1;
    font-weight: 400;
  }
  .brand-pill {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px 8px 10px;
    background: rgba(26, 33, 48, 0.85);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 999px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
    flex-shrink: 0;
  }
  .brand-pill img {
    width: 30px;
    height: 30px;
    border-radius: 8px;
  }
  .brand-pill .bp-title {
    font-size: 15px;
    font-weight: 700;
    color: #ffffff;
  }
  .brand-pill .bp-ver {
    font-size: 12px;
    color: #94a3b8;
    font-weight: 600;
  }
  .browser {
    flex: 1;
    background: #0F141C;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 16px;
    box-shadow: 0 28px 70px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(168, 85, 247, 0.14);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .browser-bar {
    height: 40px;
    background: #161C28;
    border-bottom: 1px solid #263042;
    padding: 0 16px;
    display: flex;
    align-items: center;
    gap: 14px;
    flex-shrink: 0;
  }
  .dots { display: flex; gap: 7px; }
  .dot { width: 11px; height: 11px; border-radius: 50%; }
  .dot.r { background: #ef4444; }
  .dot.y { background: #f59e0b; }
  .dot.g { background: #10b981; }
  .url-bar {
    flex: 1;
    max-width: 560px;
    height: 26px;
    background: #0F141C;
    border: 1px solid #2A3548;
    border-radius: 7px;
    display: flex;
    align-items: center;
    padding: 0 12px;
    font-size: 12px;
    color: #94a3b8;
    gap: 7px;
  }
  .url-bar .lock { color: #10b981; font-size: 11px; }
  .toolbar-icons {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .ext-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: rgba(225, 48, 108, 0.16);
    border: 1px solid rgba(225, 48, 108, 0.45);
    color: #fda4af;
    border-radius: 8px;
    padding: 3px 9px;
    font-size: 11px;
    font-weight: 700;
  }
  .ext-btn img { width: 16px; height: 16px; border-radius: 4px; }
  .browser-body {
    flex: 1;
    display: flex;
    position: relative;
    overflow: hidden;
  }
  .ig-grad {
    background: linear-gradient(45deg, #f09433 0%, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888 100%);
  }
  .avatar {
    width: 34px; height: 34px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    font-weight: 800; font-size: 13px; color: #fff; flex-shrink: 0;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 11px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid #2C354A;
    background: #1A2130;
    color: #cbd5e1;
  }
  .chip.active {
    background: linear-gradient(45deg, #f09433 0%, #dc2743 55%, #bc1888 100%);
    border-color: transparent;
    color: #ffffff;
    box-shadow: 0 3px 10px rgba(225, 48, 108, 0.35);
  }
  .btn-primary {
    background: linear-gradient(45deg, #f09433 0%, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888 100%);
    color: #fff;
    border: none;
    border-radius: 9px;
    padding: 10px 16px;
    font-size: 13px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    box-shadow: 0 4px 14px rgba(225, 48, 108, 0.35);
  }
  .btn-secondary {
    background: #1F2937;
    color: #E5E7EB;
    border: 1px solid #374151;
    border-radius: 9px;
    padding: 9px 13px;
    font-size: 13px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
  .badge-green {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid rgba(16, 185, 129, 0.38);
    color: #34d399;
    font-size: 11px;
    font-weight: 700;
  }
  .badge-purple {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(168, 85, 247, 0.16);
    border: 1px solid rgba(168, 85, 247, 0.4);
    color: #d8b4fe;
    font-size: 11px;
    font-weight: 700;
  }
  .badge-blue {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(59, 130, 246, 0.16);
    border: 1px solid rgba(59, 130, 246, 0.38);
    color: #93c5fd;
    font-size: 11px;
    font-weight: 700;
  }
`;

function wrapPage({ eyebrow, titleHtml, subtitle, url, bodyHtml, extraCss = '' }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>${BASE_CSS}\n${extraCss}</style>
</head>
<body>
  <div class="canvas">
    <div class="hero">
      <div class="hero-left">
        <div class="eyebrow">${eyebrow}</div>
        <h1>${titleHtml}</h1>
        <p>${subtitle}</p>
      </div>
      <div class="brand-pill">
        <img src="${ICON_DATA_URI}" alt="InstaReply AI">
        <div>
          <div class="bp-title">InstaReply AI</div>
          <div class="bp-ver">Manifest V3 • v1.4.4</div>
        </div>
      </div>
    </div>
    <div class="browser">
      <div class="browser-bar">
        <div class="dots"><div class="dot r"></div><div class="dot y"></div><div class="dot g"></div></div>
        <div class="url-bar"><span class="lock">🔒</span><span>${url}</span></div>
        <div class="toolbar-icons">
          <div class="ext-btn"><img src="${ICON_DATA_URI}" alt=""> InstaReply AI</div>
        </div>
      </div>
      <div class="browser-body">
        ${bodyHtml}
      </div>
    </div>
  </div>
</body>
</html>`;
}

const SCREENSHOTS = [
  // 1. Comments + Floating Assistant Card
  {
    filename: 'screenshot-1-comments-assistant.png',
    html: wrapPage({
      eyebrow: '✨ Context-Aware Reply Assistant',
      titleHtml: 'Instant Replies with <span class="grad">Visual &amp; Thread Awareness</span>',
      subtitle: 'Click inline ✨ AI Reply chips on comments or DMs to switch stance, tone, and language in one click.',
      url: 'https://www.instagram.com/p/C9xDemoPost/',
      extraCss: `
        .ig-layout { display: grid; grid-template-columns: 470px 1fr; width: 100%; height: 100%; }
        .ig-photo {
          background:
            radial-gradient(circle at 30% 30%, rgba(251, 146, 60, 0.45), transparent 55%),
            radial-gradient(circle at 75% 75%, rgba(168, 85, 247, 0.42), transparent 55%),
            linear-gradient(155deg, #1e1b4b 0%, #312e81 42%, #701a75 100%);
          padding: 28px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          border-right: 1px solid #222B3C;
        }
        .photo-badge {
          align-self: flex-start;
          background: rgba(15, 20, 28, 0.72);
          border: 1px solid rgba(255,255,255,0.16);
          backdrop-filter: blur(8px);
          padding: 6px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          color: #f8fafc;
        }
        .photo-art {
          margin: auto 0;
          background: rgba(15, 20, 28, 0.36);
          border: 1px solid rgba(255,255,255,0.16);
          border-radius: 18px;
          padding: 28px;
          text-align: center;
        }
        .photo-art .big-emoji { font-size: 64px; margin-bottom: 12px; }
        .photo-art h3 { font-size: 22px; font-weight: 800; color: #fff; margin-bottom: 6px; }
        .photo-art p { font-size: 13px; color: #e2e8f0; }
        .ig-comments {
          background: #0F141C;
          padding: 18px 22px;
          display: flex;
          flex-direction: column;
          gap: 14px;
          position: relative;
        }
        .post-head { display: flex; align-items: center; gap: 10px; padding-bottom: 12px; border-bottom: 1px solid #1F2937; }
        .avatar {
          width: 34px; height: 34px; border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          font-weight: 800; font-size: 13px; color: #fff; flex-shrink: 0;
        }
        .comment-row { display: flex; gap: 10px; align-items: flex-start; }
        .comment-body { flex: 1; font-size: 13px; color: #e2e8f0; line-height: 1.45; }
        .comment-body strong { color: #ffffff; margin-right: 6px; }
        .comment-meta { display: flex; align-items: center; gap: 10px; margin-top: 5px; font-size: 11px; color: #94a3b8; }
        .ai-chip-inline {
          display: inline-flex; align-items: center; gap: 4px;
          padding: 2px 9px; border-radius: 999px;
          background: linear-gradient(45deg, rgba(240,148,51,0.18), rgba(225,48,108,0.22));
          border: 1px solid rgba(225,48,108,0.5);
          color: #fda4af; font-weight: 700; font-size: 11px;
        }
        .assistant-card {
          position: absolute;
          right: 22px;
          bottom: 18px;
          width: 520px;
          background: #141B29;
          border: 1px solid #334155;
          border-radius: 16px;
          box-shadow: 0 22px 54px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(225, 48, 108, 0.25);
          overflow: hidden;
        }
        .card-header {
          padding: 11px 15px;
          background: #1A2233;
          border-bottom: 1px solid #2B364D;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .card-header-left { display: flex; align-items: center; gap: 9px; }
        .card-header-left img { width: 22px; height: 22px; border-radius: 6px; }
        .card-header-title { font-weight: 700; font-size: 13px; color: #fff; }
        .card-body { padding: 13px 15px; display: flex; flex-direction: column; gap: 10px; }
        .ctx-box {
          background: #0F1522;
          border: 1px solid #263147;
          border-radius: 10px;
          padding: 9px 11px;
          font-size: 12px;
          color: #cbd5e1;
        }
        .ctx-box-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
        .stance-row { display: flex; gap: 8px; }
        .stance-btn {
          flex: 1; text-align: center; padding: 6px 8px; border-radius: 8px;
          font-size: 12px; font-weight: 600; background: #1A2233; border: 1px solid #2B364D; color: #94a3b8;
        }
        .stance-btn.active { background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.5); color: #34d399; }
        .tones-row { display: flex; gap: 6px; flex-wrap: wrap; }
        .draft-box {
          background: #0B101B;
          border: 1px solid #3B4963;
          border-radius: 10px;
          padding: 11px 12px;
          font-size: 13px;
          line-height: 1.5;
          color: #f8fafc;
        }
        .card-actions { display: flex; align-items: center; gap: 8px; }
      `,
      bodyHtml: `
        <div class="ig-layout">
          <div class="ig-photo">
            <div class="photo-badge">📷 Visual Scene Detected: Sunset rooftop coffee setup &amp; laptop</div>
            <div class="photo-art">
              <div class="big-emoji">☕🌅</div>
              <h3>Shipping v2.0 from the Rooftop</h3>
              <p>Golden hour espresso + final launch checklist before tomorrow's release!</p>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:12px; color:#e2e8f0; opacity:0.9;">
              <span>❤️ 1,482 likes</span>
              <span>💬 64 comments</span>
            </div>
          </div>
          <div class="ig-comments">
            <div class="post-head">
              <div class="avatar ig-grad">SK</div>
              <div>
                <div style="font-weight:700; font-size:13px; color:#fff;">studio.kai</div>
                <div style="font-size:11px; color:#94a3b8;">Creator • 2h ago</div>
              </div>
              <span class="badge-purple" style="margin-left:auto;">Persona: Creator</span>
            </div>

            <div class="comment-row">
              <div class="avatar" style="background:#3b82f6;">ML</div>
              <div class="comment-body">
                <strong>maya.lin</strong> Obsessed with this lighting! What lens did you shoot this on and when does v2.0 drop? 🙌
                <div class="comment-meta">
                  <span>14m</span><span>12 likes</span><span>Reply</span>
                  <span class="ai-chip-inline">✨ AI Reply</span>
                </div>
              </div>
            </div>

            <div class="comment-row" style="opacity:0.7;">
              <div class="avatar" style="background:#10b981;">DR</div>
              <div class="comment-body">
                <strong>dev.ryan</strong> Count me in for the beta waitlist!
                <div class="comment-meta">
                  <span>28m</span><span>Reply</span>
                  <span class="ai-chip-inline">✨ AI Reply</span>
                </div>
              </div>
            </div>

            <div class="assistant-card">
              <div class="card-header">
                <div class="card-header-left">
                  <img src="${ICON_DATA_URI}" alt="">
                  <span class="card-header-title">InstaReply AI</span>
                  <span class="badge-green">🟢 Positive / Question</span>
                </div>
                <span class="badge-blue">gemini-2.5-flash</span>
              </div>
              <div class="card-body">
                <div class="ctx-box">
                  <div class="ctx-box-top">
                    <span style="font-weight:700; color:#f8fafc;">💬 Replying to @maya.lin</span>
                    <span style="font-size:11px; color:#94a3b8;">Vision + Caption active</span>
                  </div>
                  "Obsessed with this lighting! What lens did you shoot this on and when does v2.0 drop? 🙌"
                </div>
                <div class="stance-row">
                  <div class="stance-btn active">🟢 Positive</div>
                  <div class="stance-btn">⚪ Neutral</div>
                  <div class="stance-btn">🔴 Firm / Decline</div>
                </div>
                <div class="tones-row">
                  <span class="chip active">😊 Friendly</span>
                  <span class="chip">😄 Witty</span>
                  <span class="chip">💼 Professional</span>
                  <span class="chip">❤️ Empathetic</span>
                  <span class="chip">⚡ Short</span>
                </div>
                <div class="draft-box">
                  @maya.lin Thank you so much! Golden hour did all the heavy lifting on a 35mm f/1.8 📸✨ v2.0 goes live tomorrow at 9 AM PT — can't wait for you to try it!
                </div>
                <div class="card-actions">
                  <div class="btn-primary" style="flex:1;">🚀 Insert Reply</div>
                  <div class="btn-secondary">🔄 Regenerate</div>
                  <div class="btn-secondary">📋 Copy</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `
    })
  },

  // 2. Side Panel + Inbox Zero Triage Queue
  {
    filename: 'screenshot-2-sidepanel-triage.png',
    html: wrapPage({
      eyebrow: '📑 Persistent Side Panel & Inbox Zero',
      titleHtml: 'Side-by-Side Drafting &amp; <span class="grad">Inbox Zero Triage</span>',
      subtitle: 'Scan unanswered comments, reviews, or threads on the page and step through drafts without losing focus.',
      url: 'https://www.youtube.com/watch?v=LaunchDemo2026',
      extraCss: `
        .split { display: grid; grid-template-columns: 1fr 415px; width: 100%; height: 100%; }
        .page-side {
          padding: 22px 26px;
          background: #0D1119;
          border-right: 1px solid #263042;
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        .video-mock {
          height: 195px;
          border-radius: 14px;
          background: linear-gradient(135deg, #1e1b4b 0%, #312e81 48%, #4c1d95 100%);
          border: 1px solid rgba(255,255,255,0.12);
          padding: 20px 24px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }
        .feed-comment {
          background: #141B29;
          border: 1px solid #253045;
          border-radius: 12px;
          padding: 12px 14px;
          display: flex;
          gap: 12px;
          align-items: flex-start;
        }
        .feed-comment.selected {
          border-color: #a855f7;
          box-shadow: 0 0 0 2px rgba(168, 85, 247, 0.28);
          background: #192136;
        }
        .sidepanel {
          background: #0F141C;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .sp-head {
          padding: 12px 15px;
          background: #1A2130;
          border-bottom: 1px solid #2C354A;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .sp-tabs {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          background: #141B29;
          border-bottom: 1px solid #263042;
          padding: 6px 8px;
          gap: 5px;
        }
        .sp-tab {
          text-align: center; padding: 6px 4px; border-radius: 7px;
          font-size: 11px; font-weight: 600; color: #94a3b8;
        }
        .sp-tab.active { background: #243047; color: #ffffff; }
        .sp-content { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; flex: 1; }
        .sp-card {
          background: #1A2130;
          border: 1px solid #2C354A;
          border-radius: 11px;
          padding: 10px 12px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .triage-item {
          display: flex; align-items: center; justify-content: space-between;
          gap: 8px; padding: 7px 9px; border-radius: 8px;
          background: #111827; border: 1px solid #263147; font-size: 11.5px;
        }
        .triage-item.active { border-color: #a855f7; background: rgba(168, 85, 247, 0.14); }
      `,
      bodyHtml: `
        <div class="split">
          <div class="page-side">
            <div class="video-mock">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <span class="badge-purple">▶ Creator Studio Walkthrough</span>
                <span style="font-size:12px; color:#cbd5e1;">18.4K views • 42 comments</span>
              </div>
              <div>
                <div style="font-size:21px; font-weight:800; color:#fff;">Building Fast Local-First AI Tools in 2026</div>
                <div style="font-size:13px; color:#cbd5e1; margin-top:4px;">Pinned by @alexdev • Demo &amp; benchmark breakdown</div>
              </div>
            </div>

            <div style="font-size:13px; font-weight:700; color:#94a3b8;">UNANSWERED COMMENTS (HIGHLIGHTED BY TRIAGE QUEUE)</div>

            <div class="feed-comment selected">
              <div class="avatar" style="background:#ec4899;">EL</div>
              <div style="flex:1;">
                <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
                  <strong style="font-size:13px; color:#fff;">@elena_codes</strong>
                  <span class="badge-purple">Active in Side Panel #1</span>
                </div>
                <div style="font-size:13px; color:#e2e8f0; line-height:1.45;">
                  Does this work offline with Ollama on Apple Silicon, or does it require a cloud API key?
                </div>
              </div>
            </div>

            <div class="feed-comment">
              <div class="avatar" style="background:#3b82f6;">JT</div>
              <div style="flex:1;">
                <strong style="font-size:13px; color:#fff;">@jules_tech</strong>
                <div style="font-size:13px; color:#cbd5e1; margin-top:3px;">
                  Super clean UI! Would love a tutorial on how you handle streaming latency.
                </div>
              </div>
            </div>

            <div class="feed-comment" style="opacity:0.75;">
              <div class="avatar" style="background:#10b981;">KP</div>
              <div style="flex:1;">
                <strong style="font-size:13px; color:#fff;">@kiran_pm</strong>
                <div style="font-size:13px; color:#cbd5e1; margin-top:3px;">
                  Thanks for sharing the open-source repo link — starred right away!
                </div>
              </div>
            </div>
          </div>

          <div class="sidepanel">
            <div class="sp-head">
              <div style="display:flex; align-items:center; gap:8px;">
                <img src="${ICON_DATA_URI}" style="width:24px; height:24px; border-radius:6px;" alt="">
                <span style="font-weight:800; font-size:14px; color:#fff;">InstaReply AI</span>
              </div>
              <span class="badge-blue">⧉ Side Panel</span>
            </div>
            <div class="sp-tabs">
              <div class="sp-tab active">✨ Reply</div>
              <div class="sp-tab">⚡ Setup</div>
              <div class="sp-tab">🎙️ Persona</div>
              <div class="sp-tab">📜 History</div>
            </div>
            <div class="sp-content">
              <div class="sp-card">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <span style="font-size:12px; font-weight:700; color:#f8fafc;">💬 Replying to @elena_codes</span>
                  <span class="badge-purple">YOUTUBE</span>
                </div>
                <div style="font-size:11.5px; color:#94a3b8; line-height:1.4;">
                  "Does this work offline with Ollama on Apple Silicon, or does it require a cloud API key?"
                </div>
              </div>

              <div class="sp-card">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <span style="font-size:11.5px; font-weight:700; color:#e2e8f0;">AI Reply Draft</span>
                  <span style="font-size:11px; color:#34d399; font-weight:700;">168 chars</span>
                </div>
                <div style="background:#111827; border:1px solid #334155; border-radius:8px; padding:9px 10px; font-size:12px; color:#f8fafc; line-height:1.45;">
                  Yes! It runs 100% offline with Ollama or LM Studio on Apple Silicon — no cloud API key needed. Just pick Local LLM in Settings and you're all set!
                </div>
                <div style="display:flex; gap:6px;">
                  <div class="btn-primary" style="flex:1; padding:8px 10px; font-size:12px;">🚀 Insert into Comment</div>
                  <div class="btn-secondary" style="padding:8px 10px; font-size:12px;">🔄</div>
                  <div class="btn-secondary" style="padding:8px 10px; font-size:12px;">📋</div>
                </div>
              </div>

              <div class="sp-card" style="flex:1;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <span style="font-size:12px; font-weight:700; color:#fff;">📥 Inbox Zero Triage Queue</span>
                  <span style="font-size:11px; color:#c084fc; font-weight:700;">1 / 5</span>
                </div>
                <div class="triage-item active">
                  <span style="color:#fff; font-weight:600;">1. @elena_codes — Offline Ollama?</span>
                  <span style="color:#d8b4fe; font-weight:700;">Active</span>
                </div>
                <div class="triage-item">
                  <span style="color:#cbd5e1;">2. @jules_tech — Streaming latency...</span>
                  <span style="color:#94a3b8;">Queued</span>
                </div>
                <div class="triage-item">
                  <span style="color:#cbd5e1;">3. @kiran_pm — Starred repo link!</span>
                  <span style="color:#94a3b8;">Queued</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      `
    })
  },

  // 3. Universal Right-Click Refine on Any Website
  {
    filename: 'screenshot-3-universal-rightclick.png',
    html: wrapPage({
      eyebrow: '🌐 Works on Any Website',
      titleHtml: 'Right-Click to <span class="grad">Refine &amp; Reply Anywhere</span>',
      subtitle: 'Highlight text or type rough notes in any editable field — right-click for instant page-aware AI rewrites.',
      url: 'https://mail.google.com/mail/u/0/#inbox/FMfcgzDemo',
      extraCss: `
        .mail-wrap { width: 100%; height: 100%; background: #0E131D; padding: 24px 32px; display: flex; flex-direction: column; gap: 16px; position: relative; }
        .mail-thread {
          background: #151C2B; border: 1px solid #263147; border-radius: 14px; padding: 18px 22px;
        }
        .composer-box {
          background: #151C2B; border: 1px solid #3B4963; border-radius: 14px; padding: 18px 22px; flex: 1;
          display: flex; flex-direction: column; gap: 12px; position: relative;
        }
        .draft-raw {
          background: #0B101B; border: 1px solid #334155; border-radius: 10px; padding: 14px 16px;
          font-size: 14px; color: #e2e8f0; line-height: 1.55;
        }
        .highlight {
          background: rgba(59, 130, 246, 0.35);
          border-radius: 4px;
          padding: 1px 4px;
          color: #ffffff;
        }
        .ctx-menu {
          position: absolute;
          top: 256px;
          left: 165px;
          width: 235px;
          background: #1F2430;
          border: 1px solid #3D465A;
          border-radius: 10px;
          padding: 6px;
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
          z-index: 10;
        }
        .ctx-sub {
          position: absolute;
          top: 256px;
          left: 406px;
          width: 315px;
          background: #1F2430;
          border: 1px solid #4C5770;
          border-radius: 10px;
          padding: 6px;
          box-shadow: 0 24px 60px rgba(0, 0, 0, 0.72);
          z-index: 11;
        }
        .menu-item {
          padding: 7px 11px;
          border-radius: 6px;
          font-size: 12.5px;
          color: #e5e7eb;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .menu-item.active {
          background: linear-gradient(90deg, rgba(225, 48, 108, 0.85), rgba(168, 85, 247, 0.85));
          color: #ffffff;
          font-weight: 700;
        }
        .menu-sep { height: 1px; background: #333C4F; margin: 5px 6px; }
        .result-toast {
          position: absolute;
          right: 32px;
          bottom: 24px;
          width: 395px;
          background: #161F31;
          border: 1px solid rgba(16, 185, 129, 0.55);
          border-radius: 14px;
          padding: 14px 16px;
          box-shadow: 0 18px 44px rgba(0,0,0,0.6);
          z-index: 12;
        }
      `,
      bodyHtml: `
        <div class="mail-wrap">
          <div class="mail-thread">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <div style="font-size:16px; font-weight:700; color:#fff;">Re: Q4 Partnership Proposal &amp; Timeline</div>
              <span class="badge-blue">Email / Any Website</span>
            </div>
            <div style="font-size:13px; color:#94a3b8; margin-bottom:6px;">From: Sarah Chen &lt;sarah@acme.io&gt; • 10:14 AM</div>
            <div style="font-size:13.5px; color:#cbd5e1; line-height:1.5;">
              Hi team — could we move our kickoff call to Thursday afternoon and confirm whether annual billing includes priority onboarding?
            </div>
          </div>

          <div class="composer-box">
            <div style="font-size:12px; font-weight:700; color:#94a3b8; text-transform:uppercase; letter-spacing:0.05em;">Your Quick Rough Draft</div>
            <div class="draft-raw">
              <span class="highlight">thursday 2pm works for me, yes annual plan includes priority onboarding and dedicated slack channel</span>
            </div>
            <div style="display:flex; align-items:center; gap:10px; margin-top:auto;">
              <div class="btn-primary" style="padding:8px 18px;">Send</div>
              <span style="font-size:12px; color:#94a3b8;">Tip: Right-click any editable field on any site to refine with page context</span>
            </div>
          </div>

          <div class="ctx-menu">
            <div class="menu-item"><span>Cut</span><span style="color:#94a3b8;">⌘X</span></div>
            <div class="menu-item"><span>Copy</span><span style="color:#94a3b8;">⌘C</span></div>
            <div class="menu-item"><span>Paste</span><span style="color:#94a3b8;">⌘V</span></div>
            <div class="menu-sep"></div>
            <div class="menu-item active"><span>✨ InstaReply AI</span><span>▸</span></div>
            <div class="menu-sep"></div>
            <div class="menu-item"><span>Inspect</span><span style="color:#94a3b8;">⌥⌘I</span></div>
          </div>

          <div class="ctx-sub">
            <div class="menu-item"><span>✨ Refine / Reply with Page Context</span></div>
            <div class="menu-item"><span>⚡ 1-Click Quick Refine &amp; Insert</span></div>
            <div class="menu-sep"></div>
            <div class="menu-item"><span>😊 Refine: Friendly &amp; Casual</span></div>
            <div class="menu-item active"><span>💼 Refine: Professional &amp; Polished</span><span>✓</span></div>
            <div class="menu-item"><span>😄 Refine: Funny &amp; Witty</span></div>
            <div class="menu-item"><span>⚡ Refine: Short &amp; Concise</span></div>
          </div>

          <div class="result-toast">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
              <span class="badge-green">✨ Refined &amp; Inserted</span>
              <span style="font-size:11px; color:#94a3b8;">Professional Tone</span>
            </div>
            <div style="font-size:12.5px; color:#f8fafc; line-height:1.5;">
              "Hi Sarah, Thursday at 2:00 PM works great for our kickoff call. Yes — annual billing includes both priority onboarding and a dedicated Slack channel. Looking forward to connecting!"
            </div>
          </div>
        </div>
      `
    })
  },

  // 4. Multi-Persona, Voice Mimicry, Knowledge Base & /Slash Macros
  {
    filename: 'screenshot-4-personas-knowledge.png',
    html: wrapPage({
      eyebrow: '🎙️ Voice, Personas & Knowledge Base',
      titleHtml: 'Sound Like Yourself with <span class="grad">Personas, Facts &amp; /Macros</span>',
      subtitle: 'Auto-switch personas by platform, teach your writing style, and expand /slash macros into accurate replies.',
      url: 'chrome-extension://instareply-ai/popup/popup.html',
      extraCss: `
        .pk-grid { width: 100%; height: 100%; display: grid; grid-template-columns: 560px 1fr; background: #0E131D; }
        .pk-left {
          padding: 20px 24px; border-right: 1px solid #263042;
          display: flex; flex-direction: column; gap: 12px; background: #101623;
        }
        .pk-right {
          padding: 24px 28px; display: flex; flex-direction: column; gap: 14px; justify-content: center;
        }
        .form-card {
          background: #1A2130; border: 1px solid #2C354A; border-radius: 12px; padding: 12px 14px;
          display: flex; flex-direction: column; gap: 8px;
        }
        .form-label { font-size: 12px; font-weight: 700; color: #f3f4f6; display: flex; justify-content: space-between; }
        .mock-select {
          background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 11px;
          color: #f8fafc; font-size: 12.5px; font-weight: 600; display: flex; justify-content: space-between;
        }
        .mock-textarea {
          background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 9px 11px;
          color: #cbd5e1; font-size: 12px; line-height: 1.5; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .macro-pill {
          display: inline-block; background: rgba(168, 85, 247, 0.22); border: 1px solid rgba(168, 85, 247, 0.5);
          color: #e9d5ff; padding: 2px 7px; border-radius: 6px; font-family: ui-monospace, monospace; font-weight: 700; font-size: 12px;
        }
        .preview-card {
          background: #161F31; border: 1px solid #334155; border-radius: 14px; padding: 18px 20px;
          display: flex; flex-direction: column; gap: 12px;
        }
      `,
      bodyHtml: `
        <div class="pk-grid">
          <div class="pk-left">
            <div style="display:flex; align-items:center; justify-content:space-between;">
              <span style="font-size:15px; font-weight:800; color:#fff;">🎙️ Voice, Persona &amp; Knowledge Base</span>
              <span class="badge-purple">Auto-Sync</span>
            </div>

            <div class="form-card">
              <div class="form-label"><span>Active Persona Profile</span><span style="color:#94a3b8; font-weight:500;">Auto-switches by site</span></div>
              <div class="mock-select"><span>🤖 Auto-Switch by Platform (Founder / Maintainer / Creator)</span><span>▾</span></div>
              <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:2px;">
                <span class="chip active">🚀 Founder</span>
                <span class="chip">🎨 Creator</span>
                <span class="chip">🛠️ Maintainer</span>
                <span class="chip">🎧 Support</span>
              </div>
            </div>

            <div class="form-card">
              <div class="form-label"><span>Knowledge Base &amp; /Slash Snippet Macros</span><span class="badge-green">3 Macros Active</span></div>
              <div class="mock-textarea">
/pricing => Pro starts at $9/mo with a 14-day free trial.<br>
/support => Email support@acme.dev and we reply within 4h.<br>
/docs => Full API guide: https://docs.acme.dev/quickstart<br>
FAQ: Works offline with Ollama &amp; Chrome Built-in AI.
              </div>
            </div>

            <div class="form-card">
              <div class="form-label"><span>Learn My Voice (Few-Shot Examples)</span></div>
              <div class="mock-textarea">
- Appreciate the feedback! Just shipped a fix for that today 🚀<br>
- Great catch — happy to walk through setup if you need a hand!
              </div>
            </div>
          </div>

          <div class="pk-right">
            <div class="preview-card">
              <div style="display:flex; align-items:center; justify-content:space-between;">
                <span style="font-size:13px; font-weight:700; color:#fff;">⚡ Live Macro Expansion + Grounded Facts</span>
                <span class="badge-blue">GitHub / Reddit / Email</span>
              </div>
              <div style="background:#0E1422; border:1px solid #263147; border-radius:10px; padding:12px 14px; font-size:13px; color:#cbd5e1;">
                <div style="font-size:11px; color:#94a3b8; margin-bottom:4px;">Draft hint typed by you:</div>
                Share <span class="macro-pill">/pricing</span> and <span class="macro-pill">/docs</span> — friendly tone
              </div>
              <div style="text-align:center; font-size:12px; font-weight:700; color:#f472b6;">↓ Expanded with Your Voice &amp; Knowledge Base ↓</div>
              <div style="background:#0B101B; border:1px solid rgba(16,185,129,0.5); border-radius:10px; padding:14px 16px; font-size:13.5px; color:#f8fafc; line-height:1.55;">
                Appreciate you checking it out! Pro starts at $9/mo with a 14-day free trial, and you can also run it 100% offline with Ollama. Here's the full API guide to get started: https://docs.acme.dev/quickstart 🚀
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <span class="badge-green">✓ Zero Hallucinated Pricing</span>
                <span class="badge-purple">✓ Matches Your Writing Voice</span>
                <span class="badge-blue">✓ Bilingual Translation Ready</span>
              </div>
            </div>
          </div>
        </div>
      `
    })
  },

  // 5. Multi-Provider Settings & Privacy-First Architecture
  {
    filename: 'screenshot-5-providers-privacy.png',
    html: wrapPage({
      eyebrow: '🔒 Privacy-First & Multi-Provider',
      titleHtml: 'Bring Your Own AI — <span class="grad">Cloud or 100% Local Offline</span>',
      subtitle: 'Connect Google Gemini, Groq, OpenRouter, custom OpenAI servers, or run offline with Ollama & Gemini Nano.',
      url: 'chrome-extension://instareply-ai/popup/popup.html',
      extraCss: `
        .pp-grid { width: 100%; height: 100%; display: grid; grid-template-columns: 440px 1fr; background: #0E131D; }
        .popup-frame {
          margin: 18px 0 18px 26px;
          background: #0F141C;
          border: 1px solid #334155;
          border-radius: 14px;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          box-shadow: 0 20px 48px rgba(0,0,0,0.55);
        }
        .pp-right {
          padding: 26px 34px;
          display: flex;
          flex-direction: column;
          justify-content: center;
          gap: 14px;
        }
        .provider-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
        }
        .prov-card {
          background: #161F31;
          border: 1px solid #2C374E;
          border-radius: 12px;
          padding: 13px 15px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .prov-card.featured {
          border-color: rgba(225, 48, 108, 0.55);
          background: linear-gradient(135deg, rgba(225,48,108,0.12), rgba(168,85,247,0.10));
        }
        .prov-title { font-size: 13.5px; font-weight: 700; color: #ffffff; }
        .prov-desc { font-size: 12px; color: #94a3b8; line-height: 1.4; }
        .privacy-banner {
          background: rgba(16, 185, 129, 0.10);
          border: 1px solid rgba(16, 185, 129, 0.35);
          border-radius: 12px;
          padding: 14px 16px;
          display: flex;
          gap: 12px;
          align-items: flex-start;
        }
      `,
      bodyHtml: `
        <div class="pp-grid">
          <div class="popup-frame">
            <div style="padding:12px 14px; background:#1A2130; border-bottom:1px solid #2C354A; display:flex; align-items:center; justify-content:space-between;">
              <div style="display:flex; align-items:center; gap:9px;">
                <img src="${ICON_DATA_URI}" style="width:28px; height:28px; border-radius:7px;" alt="">
                <div>
                  <div style="font-weight:800; font-size:14px; color:#fff;">InstaReply AI</div>
                  <div style="font-size:10.5px; color:#94a3b8;">Quick Start Settings</div>
                </div>
              </div>
              <span class="badge-blue">v1.4.4</span>
            </div>

            <div style="padding:14px; display:flex; flex-direction:column; gap:11px; flex:1;">
              <div>
                <div style="font-size:11.5px; font-weight:700; color:#cbd5e1; margin-bottom:5px;">AI Provider</div>
                <div style="background:#1A2130; border:1px solid #3B4963; border-radius:8px; padding:9px 11px; font-size:12.5px; font-weight:600; color:#fff; display:flex; justify-content:space-between;">
                  <span>✨ Google Gemini API (Recommended)</span><span>▾</span>
                </div>
              </div>

              <div>
                <div style="font-size:11.5px; font-weight:700; color:#cbd5e1; margin-bottom:5px;">API Key (Stored Locally Only)</div>
                <div style="background:#111827; border:1px solid #2C354A; border-radius:8px; padding:9px 11px; font-size:12px; color:#94a3b8; font-family:ui-monospace, monospace;">
                  AIzaSy••••••••••••••••••••••••••••9xQ
                </div>
              </div>

              <div>
                <div style="font-size:11.5px; font-weight:700; color:#cbd5e1; margin-bottom:5px;">Model</div>
                <div style="background:#1A2130; border:1px solid #2C354A; border-radius:8px; padding:9px 11px; font-size:12.5px; color:#f8fafc; display:flex; justify-content:space-between;">
                  <span>gemini-2.5-flash (Multimodal Vision)</span><span>▾</span>
                </div>
              </div>

              <div style="display:flex; gap:8px; margin-top:4px;">
                <div class="btn-secondary" style="flex:1; padding:9px;">🔌 Test Connection</div>
                <div class="btn-primary" style="flex:1; padding:9px;">💾 Save Settings</div>
              </div>

              <div style="background:rgba(16,185,129,0.14); border:1px solid rgba(16,185,129,0.4); border-radius:8px; padding:9px 11px; font-size:12px; color:#34d399; font-weight:600;">
                ✓ Connected successfully! 12 vision-ready models fetched.
              </div>
            </div>
          </div>

          <div class="pp-right">
            <div style="font-size:13px; font-weight:700; color:#f472b6; letter-spacing:0.05em; text-transform:uppercase;">6 Supported AI Backends</div>
            <div class="provider-grid">
              <div class="prov-card featured">
                <div class="prov-title">✨ Google Gemini API</div>
                <div class="prov-desc">Fast multimodal vision &amp; dynamic model discovery via header auth.</div>
              </div>
              <div class="prov-card">
                <div class="prov-title">⚡ Groq Cloud</div>
                <div class="prov-desc">Ultra-low-latency LPU inference with Llama 3.3 &amp; Mixtral.</div>
              </div>
              <div class="prov-card">
                <div class="prov-title">🌐 OpenRouter &amp; Custom OpenAI</div>
                <div class="prov-desc">Connect any OpenAI-compatible server with on-demand permissions.</div>
              </div>
              <div class="prov-card">
                <div class="prov-title">🏠 Ollama / LM Studio &amp; Gemini Nano</div>
                <div class="prov-desc">100% offline, zero-cost local inference right on your device.</div>
              </div>
            </div>

            <div class="privacy-banner">
              <div style="font-size:22px;">🛡️</div>
              <div>
                <div style="font-size:13.5px; font-weight:700; color:#34d399; margin-bottom:3px;">Direct Browser-to-API Privacy Architecture</div>
                <div style="font-size:12.5px; color:#cbd5e1; line-height:1.45;">
                  No developer proxy servers, no analytics, and no tracking. API keys stay isolated in local browser storage and requests only run when you explicitly trigger a reply.
                </div>
              </div>
            </div>
          </div>
        </div>
      `
    })
  }
];

function main() {
  const chromeBin = findChrome();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'instareply-shots-'));
  fs.mkdirSync(PROMO_DIR, { recursive: true });

  console.log(`Using Chrome: ${chromeBin}`);
  try {
    for (const shot of SCREENSHOTS) {
      const htmlPath = path.join(tmpDir, shot.filename.replace(/\.png$/, '.html'));
      const outPath = path.join(PROMO_DIR, shot.filename);
      fs.writeFileSync(htmlPath, shot.html, 'utf8');

      execFileSync(chromeBin, [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        '--window-size=1280,800',
        `--screenshot=${outPath}`,
        `file://${htmlPath}`
      ], { stdio: 'pipe' });

      console.log(`✓ Generated promo/${shot.filename}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
