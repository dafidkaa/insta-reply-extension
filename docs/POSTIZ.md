# Optional Postiz draft export

This handoff saves one approved, standalone text draft in a locally hosted Postiz instance. It cannot attach a reply to an existing thread. The integration never calls a scheduling or publishing operation. ReplyDesk leaves the local item Approved. Check the content and platform-specific settings again before taking any action in Postiz.

## Enable only for authorized accounts

1. Confirm that your trusted Postiz instance provides the public API at `http://127.0.0.1:4007/api/public/v1`. The client ignores proxies and refuses redirects. A different deployment path or port needs a code change.
2. Keep the API key private. Supply `REPLY_POSTIZ_KEY` to the ReplyDesk process for optional account-name lookup. Add `REPLY_POSTIZ_DRAFTS=1` and restart to enable channel mapping and draft exports. Remove the flag and restart to disable exports. Never put keys in a profile, source file, screenshot or shell history.
3. Save an account label under Brand profile. In Services, choose **Find Postiz channels**, pick the label and channel, verify its ID, then select **Link account**. The channel list belongs to the Postiz organization. Each channel can be linked to only one label in one brand. Unlink outdated mappings before reassigning them.
4. Save the matching account on a conversation and approve the exact text. Reopen it and select **Preview Postiz draft**. Confirm the brand, destination and text. **Save draft in Postiz** is a separate manual action that sends the approved text to the local Postiz service. Cancel leaves it in ReplyDesk.
5. Check the returned draft ID in the conversation. Visibility in Postiz follows its organization permissions. Removing a local mapping has no effect on a stored Postiz draft.

Supported text destinations are X, LinkedIn profiles and pages, Facebook, Threads and Bluesky. A mismatch between the saved conversation platform and linked channel blocks export. YouTube, Reddit and other providers with extra settings need a separate workflow. Imported instructions, private notes, customer text, knowledge and prompts are never added to the outgoing payload. The approved text itself still needs human review for private information.

## Reliability and limits

The adapter follows [List Integrations](https://docs.postiz.com/public-api/integrations/list) and [Create Post](https://docs.postiz.com/public-api/posts/create). It rechecks the ID, display name and provider before issuing a single POST with `type=draft`. The API requires a date field even for unscheduled drafts. The adapter supplies the current UTC time. Verify compatibility with your self-hosted version before enabling. Tests use synthetic data and mocked HTTP only.

A local SQLite reservation is committed before the write. A matching Postiz response stores the returned ID. Each conversation has at most one export attempt per database, even after reapproval, remapping or restart. On a timeout, refusal, crash, or ambiguous receipt, ReplyDesk blocks repeat sends. Check the Postiz drafts manually and finish any missing draft there. Restoring an older backup can roll back reservations. Reconcile remote drafts before using exports after restoration.

## Authenticated local API

Use the workspace bearer key described in [setup](SETUP.md). The optional draft routes live under `/api/postiz/{brand}`.

| Method and suffix | Behavior |
| --- | --- |
| GET (no suffix) | Read local links for the selected brand |
| GET /channels | Read eligible organization channels from Postiz on explicit request |
| POST /map | Verify and link `account`, `id`, `name` and `provider` |
| POST /unmap | Remove the local link matching `account` and `id` |
| GET /{item} | Read local readiness, destination or receipt |
| POST /{item} | Use the dashboard confirmation flow. Requires the exact saved `draft`, the full preview `channel` and `confirm` equal to `save-draft` |

No extension, MCP or recurring job should invoke the write endpoint. Run `python -m unittest discover -s desk -p test_postiz.py` from the repository root to verify the contract without contacting Postiz.
