# ReplyDesk roadmap

## Delivered on codex/multibrand

- [x] Audit the upstream extension, compare Commentify and review TuitBot, Openlisten and GrowthMate. Preserve attribution, tighten credential access and local network rules.
- [x] Add a local single-owner workspace with independent brands, account labels, voice, FAQs, exclusions, history and learning from approved replies.
- [x] Ship a responsive inbox, scoring breakdown, local alternatives, review queue, lead stages, dated agenda, manual attribution and topic/platform rollups.
- [x] Add on-demand and hourly Ask HN discovery, optional experimental YouTube and Substack title feeds, rolling daily highlights, backups, logs, REST and local MCP.
- [x] Benchmark two installed models on synthetic inputs. Provide CPU default and opt-in GPU offload, plus optional read-only Postiz account lookup.

## Browser and discovery milestone

- [x] [One-brand extension grants](docs/BRIDGE.md), selection preview, scoped captured-item generation and manual copy. Test revocation in isolated Chromium.
- [x] [Explainable multilingual intent ranking](docs/RANKING.md), daily review filters, topic movement and context-aware examples from approved edits.
- [x] [Scrapier adapters](docs/DISCOVERY.md) for X, Reddit, LinkedIn and YouTube. Provide offline import, folder monitoring, one-page spending controls and opt-in local draft preparation. Add public YouTube comment adapter.
- [x] [Standalone Postiz draft exports](docs/POSTIZ.md), [UTM CSV imports](docs/OUTCOMES.md), account breakdowns and stale item protection.
- [x] [Windows private HTTPS preflight](docs/MOBILE.md) and optional [GPU availability check](docs/AI.md).

## Simplified setup

- [x] [Switch drafting providers and models](docs/AI.md) in the dashboard or through MCP. Check sign-in, test a sample, save a workspace or brand choice and restore inheritance.

- [x] [Local Basalt and Ollama](docs/AI.md) with provider selection, a workspace default, brand overrides and synthetic tests from Connections and MCP.

- [x] Searchable [user guide](skills/replydesk/references/guide.md) in the dashboard and [Codex skill](docs/MCP.md#install-the-replydesk-skill) with an authenticated connection check.

- [x] Reusable Windows launcher, short-lived desktop sign-in, name-only brand creation and mobile menu.
- [x] A single Connections page for profile labels, browser pairing, local AI samples, [MCP verification and Codex registration](docs/MCP.md), [Postiz setup and channel import](docs/POSTIZ.md).
- [x] Isolated desktop and phone-width Chromium tests, temporary Codex config, real stdio negotiation and simulated Postiz authorization, channel selection and draft export.

## Daily engagement and learning

- [x] [Editable onboarding](docs/ONBOARDING.md) from one public homepage or pasted text, with undo before creating a brand.
- [x] [Today](docs/TODAY.md) for all brands, account goals, duplicate checks, edited approvals, lead suggestions, same-brand author history and weekly original post drafts.
- [x] [Local SearXNG and direct public Bluesky author feeds](docs/LISTENING.md), per-search approval, bounded scheduling, visible errors, retry delays and source health.
- [x] [Local adaptation](docs/LEARNING.md) with bounded score adjustments, reviewed examples, writing feedback, pause and reversible reset. Expose read-only queue, listening, learning and planning tools over MCP.

## Next milestones

1. **Validate sources with permission.** Use an authorized public video and a small sample per approved provider. Compare published times, duplicates, quota, cost and retention rules. Verify the local Postiz version with an explicitly authorized test channel. No current live-account tests. GetXAPI remains unevaluated in production.
2. **Discovery coverage.** Explore official X, Meta, Reddit and LinkedIn access. Verify public Bluesky author feeds with an approved test handle and measure indexed search coverage by source. Add deletion support and review retention policies. Remaining platforms use manual entry or browser capture where permitted. See [source matrix](docs/RESEARCH.md).
3. **Scale and review.** Add pagination, versioned schema migrations, per-brand export and deletion with restore tests, and source-specific quality evaluation. Replace generic legacy all-site injection with per-site opt-in.
4. **Operations and remote use.** Benchmark GPU throughput with adequate headroom. Test trusted HTTPS on a phone. Keep LAN off until configured. Hosted ChatGPT needs a separate scoped authenticated MCP deployment. Current MCP is local stdio.

## Continuation

Read [setup](docs/SETUP.md) and [architecture](ARCHITECTURE.md). Run the isolated tests before pushing. Use synthetic fixtures only. Keep real profiles, secrets, device details and exports outside the repository. No live account access, messages, publishing or spending without explicit authorization.
