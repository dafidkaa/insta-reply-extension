# Research and integration decisions

Reviewed on 2026-12-23 using public product pages, repository documentation and API terms. No account connection, purchase or live posting was part of this review. These are engineering recommendations. The setup guide and running application determine which features are implemented.

## What to build first

[Commentify](https://www.commentify.co/) markets Jeni for LinkedIn and X. Its extension connects an account. Customers choose a personal branding or sales objective, then specify a voice, audience, topics and target profiles. Sales targeting adds role, geography, company size, competitors and pitch intensity. A queue lets the customer edit and approve comments, with automatic operation also advertised. The vendor describes sensitive-topic filtering, custom rules and growth analytics. Its separate LinkedIn posting product learns from past posts, proposes weekly posts with images or carousels, and offers scheduling.

The strongest feature to reproduce is the short path from a relevant conversation to a considered response. Give each brand its own objectives, examples, exclusions and account mappings. Show why a post ranks highly, provide alternatives, preserve the edit and require a human decision. Treat lead qualification separately from choosing to mention a product. Record approval, actual publication, replies and sales separately. The vendor's growth examples include founders' own posting activity and cannot establish incremental returns from commenting alone.

The [existing extension](../manifest.json) provides in-page assistance on multiple sites, a popup, side panel and a background worker. Its [adapters](../content/adapters/) read page context. Having an adapter neither supplies an authorized background feed nor establishes which account owns a conversation. Keep existing manual workflows available while introducing independent brand storage, cross-platform triage, a durable calendar, cost reporting and a local API. Avoid silently assigning existing browser data to the first brand.

## Open-source reuse

| Reference | Most useful design | Decision |
| --- | --- | --- |
| [TuitBot](https://github.com/aramirez087/TuitBot#architecture) | Rust separates stateless API calls, workflows and scheduling. Composer mode, manual review, idempotent scheduler runs and different MCP profiles are useful boundaries. | Share one implementation of brand checks between HTTP, scheduler and MCP. Omit the scraper, autopost, advertising and DM tools. A whole second application would duplicate the queue and credentials. |
| [Openlisten](https://github.com/Paul-Taiwo/openlisten#features-v1) | Incremental search, source budgets, deduplication, mention labels, daily briefs and a sample workspace with network calls disabled. [Source matrix](https://github.com/Paul-Taiwo/openlisten/blob/main/docs/SOURCES.md) documents connector differences. | Strongest listening reference. Model checkpoints per brand, source and query, advance after durable ingestion, and reserve budget before a paid request. Revisit as a separate feed service if the extra database and worker justify themselves. |
| [GrowthMate](https://github.com/ibrahimahmed/growthmate#features) | Keyboard-driven X review, monitored accounts, a searchable inspiration library and independent scheduler states. | Adopt navigation and explicit draft status. Keep approval deliberate and do not auto-advance across brands. Its X-focused backend and hosted AI setup add little to local inference. |

All three repositories display MIT licenses. This review uses concepts only. Before importing any code, pin a revision, verify file-level licensing, preserve copyright and permission notices, and review dependencies and outbound data paths. Retain the fork's original [license](../LICENSE) and attribution.

## Discovery options and restrictions

Each row describes a possible source, not a claim of working access. Start with manual input or authorized public reads. Require opt-in for each live source, review scope and retention rules, and avoid sending private profile details in search queries.

| Platform | First permitted path to evaluate | Guardrail |
| --- | --- | --- |
| X | [Recent search](https://docs.x.com/x-api/posts/search/introduction) covers seven days. Use precise queries and incremental IDs. | [X automation rules](https://help.x.com/en/rules-and-policies/x-automation) prohibit keyword-triggered unsolicited automatic replies and require prior explicit written approval for AI reply bots. Keep sending manual. |
| Instagram | [Meta's Instagram management guide](https://developers.facebook.com/docs/business-sdk/common-scenarios/instagram-management) for authorized professional accounts and managed media. | Limit retrieval to approved scopes. Do not promise network-wide listening. |
| Facebook and Pages | [Page post comments](https://developers.facebook.com/docs/graph-api/reference/pagepost/comments/) for accessible Page posts. | Check Page permissions. Personal feeds and private groups stay manual. |
| Threads | [Meta keyword search](https://www.postman.com/meta/threads/request/34203612-b3b2c12a-7ce6-4d86-a3c6-6d31e3b66ea1) with an approved app and token. | Verify scope, paging and quota before polling. |
| Reddit | [Data API terms](https://redditinc.com/policies/data-api-terms) require a separate commercial agreement. | Keep automated ingestion off until covered. Review deletion and model-use requirements. |
| YouTube and Studio | [Comment threads](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list) by video or channel. | Use OAuth for restricted moderation views. Keep Studio interactions manual. Handle disabled comments and quota errors. |
| LinkedIn | [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) for approved use cases. | [LinkedIn explicitly disallows automated commenting](https://news.linkedin.com/2026/authentic-content-and-conversations). Require a person to act in LinkedIn. |
| TikTok | Manual review or a separately authorized provider. | [Research Tools](https://developers.tiktok.com/docs/en/research-api-faq/) are unsuitable for commercial prospecting. |
| Pinterest | Evaluate [user Pin search](https://developers.pinterest.com/docs/api/v5/search_user_pins-list/) with consent. | Keep broader [partner search](https://developers.pinterest.com/docs/api/v5/search_partner_pins/) gated on access. |
| Product Hunt | [GraphQL API](https://api.producthunt.com/v2/docs/) by permission. | Obtain business-use permission first. |
| Hacker News | [Official API](https://github.com/HackerNews/API) for recent stories and individual items. Filter locally. | Research only. [HN guidelines](https://news.ycombinator.com/newsguidelines.html) prohibit generated and AI-edited text, including comments. Human review of an AI draft does not resolve that restriction. |
| Substack | [Publisher RSS feeds](https://support.substack.com/hc/en-us/articles/360038239391-Is-there-an-RSS-feed-for-my-publication) where permitted. | Use public post metadata and links. Keep paid content, Notes and private comments outside the feed workflow. |
| Bluesky | Optional [public author feed](LISTENING.md) or an indexed web search via SearXNG. | Author feed tested on fixtures. No account login, write or complete keyword coverage. |

## GetXAPI cost comparison

[GetXAPI's rate card](https://www.getxapi.com/pricing) lists advanced search at $0.001 per request and v2 at $0.0015. One page per hour for ten queries over 30 days yields 7,200 requests, estimated at **$7.20** or **$10.80** respectively. More pages, retries and additional brands can multiply that number. This estimate assumes no discounts and excludes minimum wallet funding. It is not measured spend.

GetXAPI is a third party. Its [terms](https://www.getxapi.com/terms-of-service) alone do not demonstrate that X authorizes the intended collection or downstream processing. Prefer official access. Before enabling a provider, verify data rights, deletion support, query privacy, actual billing and explicit spend approval. Keep the default budget at zero. Compare cost per unique relevant result after deduplication, including empty responses.

## Postiz handoff

The [Postiz API overview](https://docs.postiz.com/public-api/introduction) shows the raw API key in the Authorization header. Validate the self-hosted base URL and version independently of cloud examples. After authorization, let the user map a specific integration ID to a brand. Reject unmapped destinations, cross-brand IDs and redirects. For a requested calendar export, [create a draft](https://docs.postiz.com/public-api/posts/create) using type `draft`, store the returned ID, and reconcile ambiguous timeouts before retrying. Never infer that a scheduled post is a reply to an existing conversation. Keep external writes separate from local approval.

## Local listening choice

ReplyDesk integrates [SearXNG](https://github.com/searxng/searxng) over its [documented JSON API](https://docs.searxng.org/dev/search_api.html). It can reuse a loopback service without adding Python dependencies to the dashboard. The source selector exposes the engine and domain sent upstream. The service must explicitly enable JSON. A public test of the Stack Overflow engine returned usable links with missing dates. An indexed search returned an upstream CAPTCHA. [Listening](LISTENING.md) distinguishes such errors from a completed check with no matches.

[Openlisten's MCP service](https://github.com/Paul-Taiwo/openlisten/blob/main/docs/MCP.md) remains a candidate for deployments already running that service. Adding a separate listening database, workers and credentials is unnecessary for the current schedule and queue. Direct Bluesky author monitoring uses the [public feed interface](https://github.com/bluesky-social/bsky-docs/blob/main/docs/tutorials/viewing-feeds.mdx). Keyword search on X, Reddit, LinkedIn, Threads and Bluesky through a web index is experimental. It does not provide complete coverage of those networks or private conversations.
