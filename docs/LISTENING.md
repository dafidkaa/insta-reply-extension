# Public listening with SearXNG and Bluesky

ReplyDesk can ask a local [SearXNG](https://github.com/searxng/searxng) service for public discussions. This optional open-source integration uses its [HTTP search API](https://docs.searxng.org/dev/search_api.html). It requires no social account, Scrapier credits, Postiz connection or AI key.

The **Bluesky author** source works independently of SearXNG. ReplyDesk sends only the selected public handle and fixed feed options to the [public Bluesky AppView](https://github.com/bluesky-social/bsky-docs/blob/main/docs/advanced-guides/rate-limits.md). It requests a single [author feed](https://github.com/bluesky-social/bsky-docs/blob/main/docs/tutorials/viewing-feeds.mdx) page of up to 25 posts. Reposts, replies, labeled items and posts without a matching author and valid permalink are skipped. This is an experimental read-only integration verified with fixtures. Check the original post before using it. Edits and deletions are not synchronized.

## Start a search

1. Choose the brand and open **Discovery → Listen to public conversations**.
2. For indexed search, select **Check SearXNG**. It reads the local service’s engine configuration without sending a query. If it cannot connect, follow the setup below.
3. Choose a source, enter a public topic such as `python pathlib` and choose how often to check. For **Bluesky author**, enter a public handle instead, such as `creator.bsky.social`. Review the exact search and provider, tick the approval box and select **Save search**.
4. Use **Run now** or let the next background check run it. **Refresh searches** shows the last result and next scheduled check. New matches appear in **Inbox**. Review the original link before responding.

**Local SearXNG forwards your search to external providers.** Use public terms you are comfortable sharing. Only the displayed query, selected engine and search options go to SearXNG. ReplyDesk does not append brand names, competitors, exclusions, account details or credentials. Queries are saved locally for this brand and may also appear in service or provider logs. No searches are enabled by default.

**Pause** stops future checks and discards results from any check still in flight. A request that already left the PC cannot be recalled. **Resume** uses the saved approval and schedule. **Remove** forgets the saved query but keeps previously imported items and the activity record. To change the topic, provider or frequency, remove the search and save a new one.

The author feed shares the search budget and scheduler. Saving a handle authorizes requests to Bluesky even if SearXNG is offline. No profile is followed on the social platform. Match creator handles in the brand's creator list to prioritize those posts in Audience mode.

## Connect a local instance

If SearXNG already runs on the ReplyDesk PC, reuse it. ReplyDesk connects only to `127.0.0.1` on port `8082`. To use a different local port, set the `REPLY_SEARXNG_PORT` environment variable for the ReplyDesk server and restart that server.

For a new installation, use the [SearXNG container guide](https://docs.searxng.org/admin/installation-docker.html). The following PowerShell example uses Docker Desktop, a new configuration directory and a loopback-only port. Skip this step if an instance already exists.

```powershell
$folder = Join-Path $HOME "replydesk-searxng"
New-Item -ItemType Directory -Path $folder
docker run --name replydesk-searxng --detach --restart unless-stopped --publish 127.0.0.1:8082:8080 --volume "${folder}:/etc/searxng" docker.io/searxng/searxng:latest
```

In the service’s `settings.yml`, enable JSON under the existing [search settings](https://docs.searxng.org/admin/settings/settings_search.html). Keep the rest of the configuration. The example above mounts `settings.yml` under `$HOME\replydesk-searxng`.

```yaml
search:
  formats:
    - html
    - json
```

Restart that service after changing its configuration. For the new example container, use `docker restart replydesk-searxng`. Check `http://127.0.0.1:8082/healthz` locally and select **Check connection** in ReplyDesk. A successful connection confirms configuration access. The first approved search checks the JSON response and upstream availability.

## Sources and coverage

| Source | SearXNG engine | Accepted results |
| --- | --- | --- |
| Stack Overflow | `stackoverflow` | Question links. ReplyDesk keeps these for human writing only. |
| Lemmy | `lemmy posts` | Public post URLs on the known instances listed in [listening.py](../desk/listening.py). |
| YouTube | `youtube` | Watch pages for specific videos. |
| Reddit, X, LinkedIn, Bluesky, Threads | `duckduckgo` | Public post or thread links returned for the selected domain. A `site:` restriction appears in the query preview. |

Indexed checks use one engine and the first page of results. SearXNG must report the selected engine as enabled. There is no automatic switch to another provider. Coverage varies with indexing delays, provider availability and result formatting. A search result may refer to a post removed or restricted since indexing. ReplyDesk does not visit the result page, sign in, solve CAPTCHAs or publish anything.

Only validated HTTPS post links and matching titles or snippets are considered. For indexed searches every topic word must appear in the title or snippet. The importer skips duplicates and this brand’s excluded terms. It keeps publication timestamps when the provider supplies a valid date with a time zone. Missing or ambiguous dates stay marked as unknown. Search text and links are untrusted content.

## Local API

Use the authenticated route `GET /api/brands/{id}/listening` for configuration and saved searches. The `GET /api/brands/{id}/listening/health` route omits queries. POST a JSON object to the first path with one of these actions.

- `test` reads the loopback SearXNG engine configuration.
- `add` requires a supported `platform`, a public `query`, an `hours` value of 1, 6, 12 or 24, and `authorized` set to true. Use `Bluesky author` as the platform for a public handle.
- `run`, `pause`, `resume` and `remove` require the saved search `id`.

## Limits and troubleshooting

- Each brand can save 10 searches. The schedule can run hourly, every 6 hours by default, every 12 hours or daily, while the ReplyDesk server is running.
- Each check adds up to 10 new items. The worker starts up to three due checks per pass. The 24 checks per brand per UTC day include manual checks and failures. Removing searches does not reset that counter.
- A successful check with no new matches means no qualifying new links were found. Try fewer words or another source. A connection error, disabled engine, malformed response or upstream block shows a separate error.
- Check the local port and container if the service is unreachable. For HTTP 403, check that JSON search is enabled. After an error the wait doubles from the selected interval, up to seven days. A success restores the original interval. Manual checks cannot bypass that wait, an in-progress check or the daily limit.
- To run the isolated fixture tests from the project root, use `python -m unittest discover -s desk -p test_listening.py`.
