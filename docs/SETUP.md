# Running ReplyDesk

From the checkout on Windows, run `python desk/server.py --open` with Python 3.11 or newer. The dashboard uses the Python standard library. The original Chrome extension is optional. No Docker setup is required.

1. Open [the dashboard](http://127.0.0.1:8765/). Enter the key from `%LOCALAPPDATA%\ReplyDeskData\access.txt`. Use Lock to forget it in this tab. The service binds to loopback by default. Keep the key out of URLs, logs, screenshots and Git.
2. Create a brand. Add one account label per line such as `X @sample`. Labels are local mappings. Store shareable FAQ facts one per line. Separate keywords, competitor names, creators and literal exclusion terms with commas. Use an HTTPS website to enable tracked links.
3. [Pair the browser extension](BRIDGE.md) from Services or add a permitted conversation manually. The ReplyDesk link inside the extension opens its own local review flow. The older extension popup still has separate provider settings.
4. [Configure Discovery](DISCOVERY.md). Ask HN uses the public API. Optional feeds include [YouTube Atom](https://developers.google.com/youtube/data/guides/push_notifications) via `youtube:CHANNEL_ID`, [Substack](https://support.substack.com/hc/en-us/articles/360038239391-Is-there-an-RSS-feed-for-my-publication) via `substack:publication` and approved public video comments via `youtube-comments:VIDEO_ID`. One per line, up to 20. The Scrapier importer accepts already authorized results offline. Live REST searches require separate configuration and confirmation.
5. Choose an installed local Ollama model under Services. See [AI settings](AI.md). Open an item, choose a goal, generate or write a reply, edit and save. Generation replaces unapproved copy. Hacker News requires entirely human writing. Set Approved after checking the exact text. Copy manually. Mark Published only after independent verification. Record visits, conversions and expenses under outcomes or [import CSV totals](OUTCOMES.md). The calendar is a dated agenda.
6. [Postiz integration](POSTIZ.md) is optional. Read access requires the server-side `REPLY_POSTIZ_KEY`. Draft export additionally requires `REPLY_POSTIZ_DRAFTS=1`, explicit channel mapping, saved approval and a second confirmation. Exports create independent Postiz drafts. They do not reply to threads or publish.

## Operation

- The data directory is `ReplyDeskData` under LOCALAPPDATA, or the user's home if absent. Override its parent with REPLY_HOME before startup. Use a private path outside Git. Set REPLY_PORT for a separate development instance and use a clean browser profile. Extension exclusions cover the default local port.
- Stop foreground operation with Ctrl+C. For background operation, confirm the listener with `Get-NetTCPConnection -LocalPort 8765 -State Listen` and check its OwningProcess command line before stopping that specific process. Restart after settings changes. A second listener on the same address will fail.
- Optional Windows autostart uses `./desk/startup.ps1` from PowerShell. It registers a user logon task with five retries two minutes apart. It needs pythonw.exe and permission to register a task. It takes effect at the next login. Unregister with `./desk/startup.ps1 -Remove`. The script does not add LAN access.
- SQLite backups are created on the first hourly pass each local calendar day, including startup, and retain 14 snapshots. The first snapshot may be empty. Copy the backups folder to protected independent storage. To restore, stop the listener, preserve the current database and sidecars in a separate folder, copy a verified dated snapshot to desk.sqlite, then restart. Logs rotate at 500 KB. To rotate the access key, stop the service and move access.txt to a protected location before restart. Sign back in on each device.
- Use the [Windows mobile preflight](MOBILE.md) before enabling a second listener. Optional phone access requires a private IPv4 address on the PC and a TLS certificate trusted by the phone with that IP in its subject alternative names. Place the PEM chain and restricted private key in the data directory as cert.pem and key.pem. After stopping the default instance, run for example `python desk/server.py --lan 192.168.1.20` with your own address. Use `https://192.168.1.20:8766/` from the phone and enter the workspace key. Limit firewall access to trusted devices, never forward this port and never bypass certificate warnings. Use a browser without third-party extensions. The script does not create certificates, change trust stores or open firewall ports.
- Check that Ollama itself is restricted to trusted callers. Dashboard authentication does not secure an independently running inference server.

## REST contract

Use the exact base `http://127.0.0.1:8765/api`, header `Authorization: Bearer <workspace-key>` and JSON objects with Content-Type application/json for POST. Read the token from the local file at runtime. Successful requests return JSON with HTTP 200. Validation errors use 400, invalid authentication 401, foreign origins 403 and unexpected service failures 503. Requests are limited to 1 MB. IDs are lowercase 32-character hex strings.

| Method and path | Behavior |
| --- | --- |
| GET /status | Worker state, latest backup date, installed local models and flags |
| GET /postiz | Optional owner-wide account names and providers |
| GET /brands | Brand ID and name list |
| POST /brands | Create with required name and optional fields below |
| GET /brands/{b} | Profile, scored items, last 100 activity events, rolling daily brief, totals and group breakdowns |
| POST /brands/{b} | Update supplied fields only |
| POST /brands/{b}/discover | Run one public scan with current keywords. Returns added count. Partial imports can survive errors |
| GET /brands/{b}/items | Scored conversations |
| POST /brands/{b}/items | Require text and platform. Optional HTTPS url, author, account and numeric reach |
| GET /brands/{b}/items/{i} | Stored item without computed score |
| POST /brands/{b}/items/{i} | Update draft, stage, account, lead, notes, date (YYYY-MM-DD) and numeric outcomes |
| POST /brands/{b}/items/{i}/generate | Generate two alternatives and persist the first as Draft. Optional mode string |

Brand strings are name, description, website, products, audience, style, examples, knowledge, keywords, competitors, creators, languages, cta, exclusions, accounts, feeds and model. The recurring flag is boolean. Stages are New, Draft, Approved, Published and Archived. Lead states are Unqualified, Lead, Contacted, Won and Lost. Nonnegative outcomes are engagement, responses, visits, conversions, revenue, ai_cost and api_cost. Money is in USD.

The item edit and generate routes accept an optional integer `revision` for stale-write detection. Use 0 for older records without that field. GET `/brands/{b}/extension` lists the active connection count. POST with action issue or revoke to create a pairing code or invalidate all grants for the brand. [Discovery](DISCOVERY.md), [CSV attribution](OUTCOMES.md) and [Postiz](POSTIZ.md) describe their additional operations.

See [local MCP instructions](MCP.md) for client integration.

## Verification

Run the following from the repository root. Set CHROME_BIN to an installed Chromium executable for both browser suites, or provision the Playwright browser separately. The optional MCP test is skipped by base unittest when its SDK is absent. The isolated uv command runs it with the pinned SDK.

```powershell
npm.cmd test
python -m unittest discover -s desk
uv run --script desk/test_mcp.py
uv run --with playwright python desk/browser_check.py
uv run --with playwright python desk/extension_check.py
uv run --with playwright python desk/discovery_check.py
```

The test dashboard runs on a temporary port, uses temporary storage and mocks inference. The browser test requires no real account, saved profile or external website.
