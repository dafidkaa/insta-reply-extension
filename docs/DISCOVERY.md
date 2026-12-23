# Finding conversations in ReplyDesk

Start with a brand and open **Discovery**. Public feeds, imports and local drafting are independent. There is no automatic Scrapier spending. All new work stays in the inbox for human review.

## Choose a source

| Route | What it does | Default |
| --- | --- | --- |
| Check feeds | Reads the latest 25 public Ask HN headlines, configured public YouTube channel and Substack title feeds, and explicitly enabled YouTube comment pages. Matches keywords and competitor names locally. | Manual. Enable hourly checks in Brand profile. |
| Import JSON | Previews one authorized saved Scrapier page, then imports new eligible records. | Available offline |
| Set up folder | Checks fixed filenames for authorized exports and imports changed pages automatically. | Off per brand |
| Plan a search | Uses the optional Scrapier REST adapter for exactly one approved search page. | Disabled without key, source allowlist and daily cap |
| Set draft limit | Prepares two alternatives for one eligible conversation per hourly worker pass. | Zero |

**Recent activity** shows the last ten operations for this brand. Refresh to see changes. Runs happen at startup and roughly hourly while the service is running. An interrupted operation can stay marked Started. The service does not resume a paid call or initiate a follow-up page.

Use only sources you are allowed to collect and process for the intended purpose. A provider listing is not proof of permission. See the [platform review](RESEARCH.md). No account cookies, private messages, author profiles, login flows, scraping scripts or browser automation are required. The dashboard treats source text as untrusted. It may contain personal data, false statements or attempts to direct the model. Check drafts carefully. Never copy sensitive data into prompts.

## Public YouTube comments

The [YouTube Data API](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list) adapter requests the latest 50 public top-level comments per selected video, using one page per check. It needs a server-side `REPLY_YOUTUBE_KEY` and `REPLY_YOUTUBE_VIDEOS` containing the approved 11-character video IDs separated by commas without spaces. The brand also needs one `youtube-comments:VIDEO_ID` line per video in its feeds. Google API quota applies. Do not enable for videos outside the authorized scope. There is no Studio OAuth, moderation or channel-wide crawl. This adapter has fixture coverage only.

## Scrapier sources

Verified against the free [Scrapier catalog](https://api.scrapier.io/api/v2/endpoints) and MCP endpoint schemas. These are advertised prices per successful page, including empty pages. The live path is fixture-tested. It has not been used to buy data.

| Source | REST slug and local filename stem | Input | Credits |
| --- | --- | --- | ---: |
| X posts | twitter-post-search | One topic, latest posts | 10 |
| Reddit posts | reddit-post-search | One topic, newest titles in the last week | 10 |
| LinkedIn posts | linkedin-post-search | One topic, latest public results in the past week | 10 |
| YouTube comments | youtube-comments-scraper | One public video ID, newest comments | 10 |
| YouTube videos | youtube-search-full | One topic, recent video titles | 20 |

One page from each would cost **60 credits**. No dollar conversion is assumed. The adapter disables Reddit body fetching, LinkedIn comment expansion, video enrichment and subtitle downloads. It uses no cursor, cookie or arbitrary URL input. X can be slow. The local REST integration uses its own key and does not inherit ChatGPT's Scrapier connection.

### Free imports

For manual import choose the matching source, then paste or upload a complete page. Accepts the REST success envelope, its data object or a complete MCP results object. The first three new eligible texts are previewed. Review the full source file separately if needed. Click the authorization checkbox and confirm within five minutes. Limits are 500 records and 800 KB for uploaded files, subject to the 1 MB HTTP request cap. Reassemble fragmented responses before import.

For hourly import enable **Set up folder** on the desired brand. The directory appears under `%LOCALAPPDATA%\ReplyDeskData\incoming\<brand-id>\` on Windows with default settings. A trusted local workflow can atomically replace a complete file such as `reddit-post-search.json` there. Use the exact slug plus .json. The worker reads one file per supported source per brand, up to 5 MB each. Use **Check folder** after each replacement if there are multiple pages. It reads no links, never follows a pagination cursor and does not delete the original files. Protect and clean up raw exports yourself. Previously imported permalinks and literal brand exclusions are skipped.

Synthetic Reddit fixture for a free trial of Import JSON, using a disposable test brand:

```json
{"success":true,"data":{"posts":[{"post_id":"abc123","title":"Can you recommend a calendar for a small team?","score":18}],"next_cursor":null}}
```

The importer stores selected text, source, public link, available timing and a numeric visibility proxy. Usernames, bios, avatars and contact fields are omitted. Links can still identify authors. Missing publication times earn zero freshness and are excluded from trends and automatic drafting. Recent-looking X IDs use an estimated creation time from the [Snowflake layout](https://github.com/twitter-archive/snowflake/blob/snowflake-2010/src/main/scala/com/twitter/service/snowflake/IdWorker.scala), marked in the detail view. Relative YouTube comment ages are not treated as exact. With exported pages, provider ranking supplies the candidate set and brand scoring ranks it locally.

### Optional live REST access

A local operator can enable selected sources only after securing authorization. Inject all three settings into the service process privately and restart it. Never add keys to browser code, Git or brand settings.

- `REPLY_SCRAPIER_KEY` is a dedicated [REST key](https://app.scrapier.io/dashboard/api-keys).
- `REPLY_SCRAPIER_SOURCES` is a comma-separated allowlist of approved slugs, without spaces.
- `REPLY_SCRAPIER_DAILY` is a positive integer workspace-wide credit budget per UTC day. Missing or invalid settings disable live access.

The owner reviews the exact term, brand, source and credits, then explicitly confirms. A single-use preview token binds the request for five minutes. The server verifies the public price before sending the term and reserves credits in SQLite before network I/O. It serializes requests, accepts no caller-supplied request options and never passes through raw provider errors. Explicit transient HTTP failures can be retried up to twice. Lost responses, malformed successful pages and ambiguous outcomes are not replayed. A reservation is retained on failure. Confirm actual charges with the provider. This local guard cannot control other clients, changes to provider billing or database rollbacks. Use a provider cap as well when available.

### Local draft preparation

Automatic drafting pauses for brands using Codex or Claude. Choose a [local model](AI.md) to resume or draft manually from the dashboard.

Set a per-brand daily limit from 0 to 24. One attempt per hour targets a fresh, undrafted match for the [account goal](TODAY.md). Sales uses the high-intent rule. Audience and Support use relevant discussions and questions. Unassigned items with multiple possible accounts, unknown publication times, exclusions, already handled discussions, Hacker News and Stack Overflow are skipped. Unsuccessful attempts count. A withheld item is skipped for the rest of the UTC day. The worker never approves or exports. The pipeline uses a local model and [brand-specific examples](RANKING.md).

Use [public listening](LISTENING.md) for separately approved searches and Bluesky creator feeds. These have their own schedule and limits. They never spend Scrapier credits.

## REST additions

All routes below require the owner's bearer key. GET `/api/brands/{b}/discovery` returns the brand's folder setting, draft limit, recent runs and the workspace's credit guard. POST to the same route with one JSON action.

| Action | Additional fields |
| --- | --- |
| preview | source slug and page object |
| import | confirm from preview and authorized true |
| watch | enabled boolean |
| scan | None. Reads enabled local files only. |
| drafts | per_day integer |
| quote | source slug and term |
| search | confirm from quote and authorized true. Can spend credits. |

The extension and local MCP process have no tools for these paid actions.
