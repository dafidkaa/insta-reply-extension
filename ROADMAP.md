# ReplyDesk roadmap

## Delivered on codex/multibrand

- [x] Audit the upstream extension, compare Commentify and review TuitBot, Openlisten and GrowthMate. Preserve attribution, tighten credential access and local network rules.
- [x] Add a local single-owner workspace with independent brands, account labels, voice, FAQs, exclusions, history and learning from approved replies.
- [x] Ship a responsive inbox, scoring breakdown, local alternatives, review queue, lead stages, dated agenda, manual attribution and topic/platform rollups.
- [x] Add on-demand and hourly Ask HN discovery, optional experimental YouTube and Substack title feeds, rolling daily highlights, backups, logs, REST and local MCP.
- [x] Benchmark two installed models on synthetic inputs. Provide CPU default and opt-in GPU offload, plus optional read-only Postiz account lookup.

## Next milestones

1. **Brand-aware browser handoff.** Pair the extension using short-lived credentials. Require explicit selection of account, brand and text, display destination preview and prevent cross-brand cache reuse. Keep the legacy extension separate until browser isolation tests cover the whole path. Replace generic all-site injection with per-site opt-in.
2. **Discovery coverage.** Validate feed behavior on permitted channels. Add pagination, checkpoints, retention, visibility history, language-specific scoring and trend baselines. Test Bluesky public access. Prioritize X, Instagram, Facebook Pages, Threads, Reddit, YouTube Studio and LinkedIn after platform permission and credential review. TikTok, Pinterest, Product Hunt and remaining unsupported sources stay manual. See [source matrix](docs/RESEARCH.md).
3. **Account integration.** With explicit authorization, verify the local Postiz API and add an idempotent draft export with a mapped destination. Keep reporting publication separate from scheduling. No paid X queries without authorization, a confirmed permitted use and a spending limit.
4. **Operations and AI.** Benchmark GPU throughput when sufficient VRAM is free. Evaluate other local providers and measure quality on a curated multilingual set. Keep paid fallback off. Add retained daily reports, export and deletion with recovery tests, measured analytics imports and per-account ROI.
5. **Remote use.** Verify private TLS on an actual phone. Add a scoped authenticated remote MCP transport only after reviewing hosting and data exposure. Current MCP is local stdio.

## Continuation

Read [setup](docs/SETUP.md) and [architecture](ARCHITECTURE.md). Run the isolated tests before pushing. Use synthetic fixtures only. Keep real profiles, secrets, device details and exports outside the repository. No live account access, messages, publishing or spending without explicit authorization.
