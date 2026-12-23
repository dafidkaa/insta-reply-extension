# ReplyDesk architecture

ReplyDesk is a single-owner companion to Fung Lam's GPL-3.0-or-later InstaReply AI. The extension remains usable on its own. [Extension audit](docs/EXTENSION.md) covers the original data flow and changes. [Research](docs/RESEARCH.md) compares platform access, competing workflows and three open-source projects. No third-party project code was imported.

## Boundaries

- The unpacked MV3 extension uses its existing browser settings and providers. The dashboard never reads those settings or injects company information into websites. A copy operation is the manual handoff. Do not mix independent brands in the extension's shared preferences.
- The dashboard serves bundled HTML, CSS and JavaScript from the Python standard library. The only public routes within the listener serve static UI. JSON requires a bearer key and checks Host, Origin and Fetch Metadata. Browser storage holds the key per tab and theme preference across tabs. The owner has access to every brand. No guest or multi-user roles exist.
- SQLite stores one JSON profile per random ID, a composite brand/item key, and a history table with approved examples. A single physical database, backups and workspace key cover all brands. No application-level encryption. Protect the Windows user profile and disk. Postiz account discovery is an optional owner-wide lookup, separate from account labels.
- Every item read includes the brand. The server supplies identifiers and validates account labels. Calls use a fresh database connection. Writes take an immediate transaction. Generation releases SQLite while waiting for Ollama and compares the brand and item before committing. Ordinary edits use last-write-wins. Refresh when moving between devices.
- The selected profile supplies prompt data, ranked FAQ lines, and recent approvals. Each request is independent. No shared application draft cache or training. One generation at a time, model unload on completion. External content can still manipulate responses. Review copy for private details, experience and factual claims. See [AI evaluation](docs/AI.md).
- Local MCP uses the same REST service with a smaller set of operations. There is no publishing route. Approval makes a reply eligible as a style example. Recording publication requires matching previously approved text. An approval or calendar date never sends anything.
- An hourly thread checks backups and opt-in public discovery. The scheduler fetches recent Ask HN headlines once per pass. Configured channel feeds are isolated per brand. Fixed HTTPS destinations, local keyword filtering and per-brand URL deduplication prevent arbitrary URL fetching. Only titles and metadata are imported. The UI computes a rolling 24-hour brief from recorded additions. No external delivery.
- A failed source leaves successful imports intact. Retry happens on the next pass. The local log records exception classes without message contents, headers or query strings. See [setup](docs/SETUP.md) for recovery.

## Interpretation

Opportunity score is a heuristic. Up to 30 points for keyword or competitor text, 25 for commercial intent, 15 for freshness with a 24-hour half-score, 10 for logarithmic visibility, 10 for audience or creator overlap, and 10 for a potential answer. Manual imports use capture time. HN points are a visibility proxy. English intent patterns and substring matches can miss context. Exclusions block model drafting and approval. Review source rules separately.

Analytics count distinct conversations ever drafted, approved and marked published. A lead is any conversation moved out of Unqualified, including a lost lead. Outcomes and dollar amounts are current owner-entered totals per item. Cost per lead divides reported spend by leads. ROI divides revenue less reported spend by spend. Undefined denominators display a dash. Hardware, staff time and electricity are excluded. UTM links carry the random conversation ID as utm_content. Reconcile visits and sales against your own analytics. No tracking pixel or remote redirect is hosted.

## Scaling limits

Profile and item fields are bounded, with no subscription or record-count cap. Each snapshot reads one brand's full history and inbox. Add pagination, indexed source URLs, retention controls, optimistic edit versions and schema migrations before large imports. The bundled HTTP server is intended for a trusted local machine or a private network with trusted TLS. Do not expose it on the public internet.
