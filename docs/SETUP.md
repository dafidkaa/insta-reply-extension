# Running ReplyDesk

For a walkthrough from an empty workspace, open **User guide** in the sidebar or [read the guide here](../skills/replydesk/references/guide.md). The same guide is available at [the local guide page](http://127.0.0.1:8765/guide) while the service is running. It works before sign-in. [Install the optional Codex skill](MCP.md#install-the-replydesk-skill) to get the same instructions in local Codex chats.

Use Python 3.11 or newer. From the checkout, run `python desk/desktop.py` to open the dashboard. It starts the service if necessary. On Windows, run `./desk/shortcut.ps1` once in PowerShell to create **dist/Open ReplyDesk.lnk**. Double-click the shortcut for later visits. Keep it on your own PC. The dashboard itself requires only the Python standard library.

1. Choose **Create brand**. Only the name is required. Each new brand opens in **Connections**. On a narrow screen, use **Menu** to change pages.
2. Choose any connections below. All are optional. **Go to inbox** opens the brand's conversations.
3. Choose **Add conversation** and paste a permitted post or question. Select the matching platform and account. Use **Generate replies** or write your own. Select a suggestion and edit it. Generating replaces unapproved copy. Hacker News and Stack Overflow require human writing.
4. Choose **Approve reply** after checking the exact text. Copy it manually or preview a supported Postiz draft. Approval never publishes. Record Published only after verifying a post yourself. Track results under outcomes or [import CSV totals](OUTCOMES.md).
5. Fill in **Brand profile** when ready. Store shareable FAQ facts one per line. Separate keywords, competitor names, creators and literal exclusion terms with commas. Use an HTTPS website to enable tracked links. [Configure Discovery](DISCOVERY.md) for public feeds or authorized Scrapier imports. Hourly checks and draft preparation are opt-in.

## Daily workflow

Optional [website and pasted-text onboarding](ONBOARDING.md) is in **New brand**. Once a brand exists, the next session opens on [Today](TODAY.md). Set the default goal and account overrides in **Brand profile**. To monitor a topic or creator, use **Discovery → Listen to public conversations** and review the [provider and privacy details](LISTENING.md). No listening starts until you approve and save a search.

Use **Give feedback** and **Approve & next** in Today. Check [learning](LEARNING.md) in Brand profile to inspect adjustments, pause, reset or undo a reset. Use Calendar to plan and draft original posts for review.

## Connections

| Open | What to do |
| --- | --- |
| Social accounts | Add a platform and handle for manual tracking, or import a channel from Postiz. Manual labels do not sign in or sync messages. |
| [Postiz](POSTIZ.md) | Choose **Open Postiz settings**, paste the API key and choose **Connect Postiz**. Use **Add to brand** for the selected channel. Text draft export requires a separate opt-in and confirmation. |
| [Drafting AI](AI.md) | Choose Basalt, Codex, Claude or Ollama and a model. **Test AI** asks a fictional question. **Set workspace default** applies to all brands without a saved model. **Save model** applies only to the current brand. |
| [AI assistants (MCP)](MCP.md) | **Test MCP** checks the server and authentication. **Connect Codex** asks before editing local settings. Restart Codex to load it. Other local clients can use the generated JSON or TOML. |
| [Browser extension](BRIDGE.md) | Add an account, load the unpacked extension, then copy and paste a one-time pairing code into its ReplyDesk window. The original popup retains separate provider settings. |

## Unlock and lock

The shortcut and `python desk/server.py --open` use short-lived, single-use desktop sign-in links. A link expires after 60 seconds. Its fragment is cleared on arrival. The tab receives a temporary session that ends after 12 hours, on Lock or on server restart. Reopen the shortcut to sign in again. Avoid sharing links or browser sessions.

You can also run `python desk/server.py` in the foreground and open [the dashboard](http://127.0.0.1:8765/). Enter the key from `%LOCALAPPDATA%\ReplyDeskData\access.txt`. Use **Lock** to forget a manually entered key in this tab. The service binds to loopback by default. Keep the key out of URLs, logs, screenshots and Git.

## Operation

- The data directory is `ReplyDeskData` under LOCALAPPDATA, or the user's home if absent. Override its parent with REPLY_HOME before startup. Use a private path outside Git. Set REPLY_PORT for a separate development instance and use a clean browser profile. Extension exclusions cover the default local port.
- Stop foreground operation with Ctrl+C. For background operation, confirm the listener with `Get-NetTCPConnection -LocalPort 8765 -State Listen` and check its OwningProcess command line before stopping that specific process. Restart after settings changes. A second listener on the same address will fail.
- Optional Windows autostart uses `./desk/startup.ps1` from PowerShell. It registers a user logon task with five retries two minutes apart. It needs pythonw.exe and permission to register a task. It takes effect at the next login. Unregister with `./desk/startup.ps1 -Remove`. The script does not add LAN access.
- SQLite backups are created on the first hourly pass each local calendar day, including startup, and retain 14 snapshots. The first snapshot may be empty. Copy the backups folder to protected independent storage. To restore, stop the listener, preserve the current database and sidecars in a separate folder, copy a verified dated snapshot to desk.sqlite, then restart. Logs rotate at 500 KB. To rotate the access key, stop the service and move access.txt to a protected location before restart. Sign back in on each device.
- Use the [Windows mobile preflight](MOBILE.md) before enabling a second listener. Optional phone access requires a private IPv4 address on the PC and a TLS certificate trusted by the phone with that IP in its subject alternative names. Place the PEM chain and restricted private key in the data directory as cert.pem and key.pem. After stopping the default instance, run for example `python desk/server.py --lan 192.168.1.20` with your own address. Use `https://192.168.1.20:8766/` from the phone and enter the workspace key. Limit firewall access to trusted devices, never forward this port and never bypass certificate warnings. Use a browser without third-party extensions. The script does not create certificates, change trust stores or open firewall ports.
- Keep Basalt and Ollama restricted to trusted callers. Dashboard authentication does not secure a separate inference server.

## REST contract

Use the exact base `http://127.0.0.1:8765/api`, header `Authorization: Bearer <workspace-key>` and JSON objects with Content-Type application/json for POST. Read the token from the local file at runtime. Successful requests return JSON with HTTP 200. Validation errors use 400, invalid authentication 401, foreign origins 403 and unexpected service failures 503. Requests are limited to 1 MB. IDs are lowercase 32-character hex strings.

| Method and path | Behavior |
| --- | --- |
| GET /status | Worker state, latest backup date, `defaultProvider`, `defaultModel`, the default provider's `models` and Ollama GPU policy flags |
| GET /today | Combined owner review queue, alternate brand matches and listening health |
| POST /onboarding | Supply `url` or `text` for editable suggestions only |
| GET /brands/{b}/review | One brand's open queue |
| POST /brands/{b}/review | Supply `item`, integer `revision` and `action` from save, approve, skip, irrelevant, undo or lead. Save and approve accept draft and account |
| GET or POST /brands/{b}/learning | Read adjustments or submit [feedback and controls](LEARNING.md) |
| GET or POST /brands/{b}/listening | Read saved searches or use the actions in [public listening](LISTENING.md) |
| GET /brands/{b}/listening/health | Local summary of this brand's search status |
| GET or POST /brands/{b}/plan | Read ideas or send `action` set to draft with `brief`, `date`, `platform` and optional `account` for a dated local post |
| GET /ai/settings or /ai/settings/{b} | Read providers, workspace default, active choice, brand ID and override status |
| GET /ai/models/{provider} | List models for Basalt, Codex, Claude or Ollama. Cloud responses include `ready`, `reason` and optional `sign_in` guidance |
| POST /ai/brand/{b} | Validate and save `ai_provider` and `model` for one brand or supply `{"use_default":true}` to clear its override |
| POST /ai/test | Generate a fixed synthetic example with `ai_provider` and `model` or the workspace default. Returns provider, model, sample and elapsed seconds |
| POST /ai/default | Desktop only. Validate and save the workspace `ai_provider` and `model` against the selected provider's available models |
| GET /mcp | Desktop only. Read registration status and local client JSON and TOML |
| POST /mcp/probe | Desktop only. Verify the pinned server, tools and health resource |
| POST /mcp/install | Desktop only. Requires `confirm` set to `connect-codex`. Test and register this local server |
| GET /postiz | Optional owner-wide account names and providers from the configured Postiz service |
| GET /postiz/setup | Local connection settings without the key or a channel request |
| POST /postiz/setup | Desktop only. See [Postiz](POSTIZ.md) for connect, check, drafts and disconnect |
| POST /brands/{b}/accounts | Add with `action` set to `add`, `platform` and `name`. Remove with `action` set to `remove` and the full `account` label. Unlink Postiz first. |
| GET /brands | Brand ID and name list |
| POST /brands | Create with required name and optional fields below |
| GET /brands/{b} | Profile, scored items, last 100 activity events, rolling daily brief, totals and group breakdowns |
| POST /brands/{b} | Update supplied fields only. Use `goal` for Audience, Sales or Support, and `goals` for an object mapping exact account labels to those values |
| POST /brands/{b}/discover | Run one public scan with current keywords. Returns added count. Partial imports can survive errors |
| GET /brands/{b}/items | Scored conversations |
| POST /brands/{b}/items | Require text and platform. Optional HTTPS url, author, account and numeric reach |
| GET /brands/{b}/items/{i} | Stored item without computed score |
| POST /brands/{b}/items/{i} | Update draft, stage, account, lead, notes, date (YYYY-MM-DD) and numeric outcomes |
| POST /brands/{b}/items/{i}/generate | Generate two alternatives and persist the first as Draft. Optional mode string |

For cloud requests to `/ai/test`, `/brands/{b}/items/{i}/generate` and `/brands/{b}/plan`, obtain per-request permission for sharing and potential credit use before supplying `cloud_consent` as `Provider/model`. The server compares this field with the selected provider and model. The client must confirm consent with the user. See [drafting AI](AI.md).

Brand strings are name, description, website, products, audience, style, examples, knowledge, keywords, competitors, creators, languages, cta, exclusions, accounts, feeds, ai_provider and model. Use `/ai/brand/{b}` to validate and save a brand override. The profile route still accepts local choices and an empty model to restore the workspace default. Cloud changes require the AI route. The recurring flag is boolean. Stages are New, Draft, Approved, Published and Archived. Lead states are Unqualified, Lead, Contacted, Won and Lost. Nonnegative outcomes are engagement, responses, visits, conversions, revenue, ai_cost and api_cost. Money is in USD.

The item edit and generate routes accept an optional integer `revision` for stale-write detection. Use 0 for older records without that field. GET `/brands/{b}/extension` lists the active connection count. POST with action issue or revoke to create a pairing code or invalidate all grants for the brand. [Discovery](DISCOVERY.md), [CSV attribution](OUTCOMES.md) and [Postiz](POSTIZ.md) describe their additional operations.

See [local MCP instructions](MCP.md) for client integration.

## Verification

Run the following from the repository root. Set CHROME_BIN to an installed Chromium executable for the browser suites, or provision the Playwright browser separately. The optional MCP test is skipped by base unittest when its SDK is absent. The isolated uv command runs it with the pinned SDK.

```powershell
npm.cmd test
python -m unittest discover -s desk
uv run --script desk/test_mcp.py
uv run --with playwright python desk/browser_check.py
uv run --with playwright python desk/extension_check.py
uv run --with playwright python desk/discovery_check.py
uv run --with playwright python desk/connections_check.py
uv run --with playwright python desk/ai_check.py
uv run --with playwright python desk/today_check.py
uv run --with playwright python desk/guide_check.py
```

The test dashboard runs on a temporary port, uses temporary storage and mocks inference. The connection suite requires the pinned MCP SDK cached by uv. It uses a temporary Codex configuration and replaces all Postiz transport. No browser suite requires a real account or saved profile.
