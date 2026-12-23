# Capture an opportunity in Chrome

1. Run ReplyDesk on the same PC on the default port. In Chrome, open chrome://extensions, enable developer mode and choose Load unpacked and select a runtime folder containing manifest.json or the checkout root. Reload if already installed. An isolated browser profile is recommended. The upstream store build does not have this feature.
2. Under **Connections** open **Social accounts** and choose a platform and handle, or import an existing Postiz channel. Use the same platform when capturing a conversation. Labels identify intended destinations. Verify the signed-in account yourself.
3. In **Connections**, expand **Browser extension** and click **Create pairing code**. Choose **Copy code**. In the extension popup open **ReplyDesk** and paste the single-use code within two minutes. Choose **Connect brand**. Repeat per brand. Never give the extension the workspace key.
4. Select permitted public text on a supported site. Right-click, open InstaReply AI and choose **Review selection in ReplyDesk**. The first 16,000 characters open in a private extension window. Check the selection and optional public source permalink. Choose the exact brand, platform and account, then **Save to inbox**. If Chrome blocks a site's menu, use the same extension window to paste manually.
5. Generate alternatives locally with Basalt or Ollama. If the brand uses Codex or Claude, open the saved conversation in ReplyDesk to confirm a cloud request. Edit and save the draft. Approval lives in the dashboard. Copying is manual. Check the platform rules, text, account and destination before posting yourself. Nothing is inserted or published by the bridge.

## Boundaries

Selection capture does not use a page message, new permission, provider key, shared prompt or browser persona. It keeps temporary selection data in extension session storage under a random key until consumed, with a two-minute read limit. Only the extension page can redeem a pairing code through the dedicated loopback endpoint. The in-memory grant is bound to the extension origin and one brand and expires in eight hours or on server restart. Browser restarts and extension updates clear local grants. Under **Browser extension**, **Revoke all for this brand** invalidates codes and sessions for that brand. Revocation does not erase previously saved items or copy already visible in another window.

The extension only receives paired brand names, IDs, account labels, scores, exclusion state and drafts generated for items it added during that connection. It cannot retrieve history, accept drafts, change services, use paid discovery or access other workspace routes. The model still sees the active brand's shareable knowledge. Never include secrets. As with all local applications, only install trusted builds. Keep legacy InstaReply profiles and providers separate.

## Regression test

Use CHROME_BIN with a Chromium build supporting unpacked extensions, then run `uv run --with playwright python desk/extension_check.py`. A temporary copy changes the test port and exposes the native context menu listener to a synthetic event. All other steps use the extension and dashboard in an isolated profile, with a stub model and temporary database.

To build a clean browser-only directory on Windows from a committed revision, run the following at the repository root using a fresh destination. Reload in Chrome after updating the files.

```powershell
New-Item -ItemType Directory -Force dist
git archive --format=zip --output=dist/ReplyDesk-extension.zip HEAD manifest.json background popup content icons _locales LICENSE
Expand-Archive -LiteralPath dist/ReplyDesk-extension.zip -DestinationPath dist/ReplyDesk-extension
```
