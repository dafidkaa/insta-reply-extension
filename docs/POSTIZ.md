# Connect Postiz and add social accounts

1. In your own [Postiz calendar](http://127.0.0.1:4007/launches), choose **Add Channel** and finish signing in with the social network. Skip this step if your channel is already connected. The network handles sign-in. Postiz manages the OAuth tokens.
2. Open [Postiz settings](http://127.0.0.1:4007/settings?tab=agents), select **Agents / Dev** and copy your organization's **API Key**. If your Postiz installation uses a custom domain for sign-in, open those paths on that domain.
3. In ReplyDesk, select your brand and open **Connections** > **Postiz**. Paste the key and choose **Connect Postiz**. ReplyDesk checks the key and loads the organization's enabled channels. Use **Load channels** after adding more accounts in Postiz.
4. Check the channel name and platform, then choose **Add to brand**. This creates a brand account label and links the channel in one step. Adding it again reuses the link. To move it to another brand, unlink it in the first brand.

ReplyDesk can add X, LinkedIn profiles and pages, Facebook Pages, Threads, Bluesky, YouTube, Reddit, TikTok, Instagram and Pinterest. Adding a channel only saves the local account label and link. It does not import posts, comments or messages.

## Key storage and disconnect

By default, the key lasts until the ReplyDesk server stops. On Windows, you can optionally remember it using [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) for your current user. ReplyDesk stores the encrypted key and draft preference in `ReplyDeskData/postiz.dpapi` outside the checkout. Disconnecting forgets the local key and disables draft export. Existing account labels, links, draft receipts and drafts in Postiz remain. Rotate the key in Postiz if you need to revoke it.

The integration uses the trusted local Postiz public API at `http://127.0.0.1:4007/api/public/v1`. The client ignores proxies and refuses redirects. For browser sign-in on a custom domain, put its HTTPS origin in `ReplyDeskData/postiz-url.txt` or set `REPLY_POSTIZ_FRONTEND`. This changes only the links opened by the user. A different API path or port needs a code change. Keep keys out of brand profiles, chats, screenshots, source files and shell history.

Administrators can still supply `REPLY_POSTIZ_KEY` to the server process. It takes precedence over local settings and disables credential changes in the dashboard. For this mode, set `REPLY_POSTIZ_DRAFTS=1` to enable export. Restart the server after changing environment variables. Removing the environment key restores any previously saved local connection.

## Optional draft export

Draft export starts off. Enable it separately in **Connections** > **Postiz** only if you want to send approved standalone text to Postiz. X, LinkedIn profiles and pages, Facebook Pages, Threads and Bluesky support text drafts. The other platforms above support account labels only.

1. Save a matching platform and account on a conversation and approve the exact text. After **Approve reply**, choose **Preview Postiz draft** in the open conversation.
2. Confirm the brand, destination and text. Choose **Save draft in Postiz** to create a standalone draft. Cancel leaves it in ReplyDesk.
3. Check the returned draft ID in the conversation. Visibility in Postiz follows its organization permissions. Removing a local mapping has no effect on a stored Postiz draft.

ReplyDesk leaves the local item Approved. It cannot attach a reply to an existing thread, schedule a post or publish through this integration. A mismatch between the saved conversation platform and linked channel blocks export. Imported instructions, private notes, customer text, knowledge and prompts are never added to the outgoing payload. The approved text itself still needs human review for private information.

## Reliability and limits

The adapter follows [List Integrations](https://docs.postiz.com/public-api/integrations/list) and [Create Post](https://docs.postiz.com/public-api/posts/create). It rechecks the ID, display name and provider before issuing a single POST with `type=draft`. The API requires a date field even for unscheduled drafts. The adapter supplies the current UTC time. Verify compatibility with your self-hosted version before enabling. Tests use synthetic data and mocked HTTP only.

A local SQLite reservation is committed before the write. A matching Postiz response stores the returned ID. Each conversation has at most one export attempt per database, even after reapproval, remapping or restart. On a timeout, refusal, crash, or ambiguous receipt, ReplyDesk blocks repeat sends. Check the Postiz drafts manually and finish any missing draft there. Restoring an older backup can roll back reservations. Reconcile remote drafts before using exports after restoration.

## Authenticated local API

Use the workspace bearer key described in [setup](SETUP.md). `GET /api/postiz/setup` returns the connection status without contacting Postiz or returning the key. `POST /api/postiz/setup` accepts these actions.

| Action | Behavior |
| --- | --- |
| `connect` | Verify `key` and return channels. Optional booleans `remember` and `drafts` default to false |
| `check` | Reload channels with the current connection |
| `drafts` | Set the `drafts` boolean for a local connection |
| `disconnect` | Clear the local connection |

Brand routes live under `/api/postiz/{brand}`.

| Method and suffix | Behavior |
| --- | --- |
| GET (no suffix) | Read local links for the selected brand |
| POST /import | Verify `id`, `name` and `provider`, then create or reuse an account label and link |
| GET /channels | Read eligible organization channels from Postiz on explicit request |
| POST /map | Verify and link `account`, `id`, `name` and `provider` |
| POST /unmap | Remove the local link matching `account` and `id` |
| GET /{item} | Read local readiness, destination or receipt |
| POST /{item} | Use the dashboard confirmation flow. Requires the exact saved `draft`, the full preview `channel` and `confirm` equal to `save-draft` |

No extension, MCP or recurring job should invoke the write endpoint. Run `python -m unittest discover -s desk -p test_postiz.py` from the repository root to verify the contract without contacting Postiz.
