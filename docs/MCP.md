# ReplyDesk MCP for local clients

## Connect from this PC

1. Open **Connections → AI assistants (MCP)** in the unlocked desktop dashboard.
2. Select **Test MCP**. ReplyDesk starts the pinned local server using uv offline, negotiates a real MCP session, checks all 14 tools and authenticates a read of `replydesk://health`. This checks the dashboard connection without reading any brand records, generating drafts or contacting social services.
3. For Codex, select **Connect Codex** and confirm. The installer retests the bridge, then adds a single `[mcp_servers.replydesk]` section to the current user's Codex configuration. Restart the client and open a fresh conversation. The dashboard can check the registration on disk. Ask your client to list ReplyDesk brands to verify the client loaded it.
4. For another trusted local client, open **Other AI clients**. Copy the generated JSON or TOML and merge the ReplyDesk entry into your client settings. Keep other servers intact. The snippet uses absolute paths unique to this machine. Keep it private.

The [Codex configuration format](https://developers.openai.com/codex/mcp/) supports custom startup and tool timeouts. The generated entry gives the server 30 seconds to start and tools up to 220 seconds to run. The server communicates with the client over standard input and output and contacts only the local dashboard. The configuration supplies the local data directory parent and port. The bridge reads access.txt at runtime. Never paste the workspace key into a client configuration or prompt.

## Install the ReplyDesk skill

The MCP registration supplies the tools. The [skill](../skills/replydesk/SKILL.md) teaches Codex when to use each one. The [user guide](../skills/replydesk/references/guide.md) contains copyable prompts and the corresponding dashboard steps. The skill is optional and contains no credentials.

On a new Windows installation, run the following PowerShell commands in the repository root after setting up MCP. They copy the skill once to the current Codex user's skills folder. If you already have this skill, compare it with the version in the repository and keep any local customizations.

```powershell
$homeDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$skills = Join-Path $homeDir 'skills'
$target = Join-Path $skills 'replydesk'
New-Item -ItemType Directory -Force -Path $skills | Out-Null
if (-not (Test-Path -LiteralPath $target)) {
    Copy-Item -LiteralPath './skills/replydesk' -Destination $target -Recurse
}
uv run --offline --script (Join-Path $target 'scripts/check.py')
```

The optional diagnostic checks a standard enabled ReplyDesk entry, connects to the configured local server, reads its health resource and checks the brand list when available. It reports names of supported tools and a count, omitting brand names and credentials. It does not write to the workspace.

Open a new local Codex chat and try `$replydesk Show my brands and help me review today's queue. Make no changes.` If the skill is missing, restart Codex. The [Codex skills guide](https://developers.openai.com/codex/skills) also describes the personal directory `$HOME/.agents/skills`. Install one copy per user to avoid duplicate entries. The dashboard's **Connect Codex** button registers the server only.

## Troubleshooting

- **Test fails.** Start the dashboard as the same Windows user and check that Python 3.11+ and uv are installed. For a fresh install with no cached dependencies, run `uv run --script desk/mcp_server.py --check` from the checkout root to fetch the pinned SDK and perform the same health check. Set REPLY_HOME and REPLY_PORT in that shell only if you customized them at startup. Use **Test MCP** again. The dashboard probe and generated registration run offline.
- **Existing entry differs.** The installer leaves existing entries intact, including disabled ones. Compare your current entry to the generated TOML. Check the user config under CODEX_HOME, normally `~/.codex/config.toml`, and any project-specific overrides or administrator restrictions.
- **Undo.** Remove only the ReplyDesk section from your user config and restart Codex. When modifying an existing file the installer keeps its previous bytes in a sibling `config.toml.replydesk-*.bak` file. Treat this backup like the original, as it can contain other clients' credentials. Restore an entire backup only if no subsequent changes need preserving.
- **Timed out while writing.** Check the dashboard before retrying. A server may finish after a client timeout.

## Isolated verification

Run `uv run --offline --script desk/test_mcp.py` for the 14 tool contracts. For the setup and health checks, use PowerShell from the repository root after uv has cached the SDK.

```powershell
$env:REPLY_TEST_STDIO = '1'
python -m unittest discover -s desk -p test_client_setup.py
```

These tests use temporary Codex configuration files, a fixture dashboard and a synthetic workspace key. They exercise the actual stdio handshake and verify that an incorrect key fails.

## Change the drafting model

Try “List my ReplyDesk models and tell me which one this brand uses.” Then ask “Set this brand to Basalt using the first loaded model. Leave all other brands alone.” To undo the change, ask “Have this brand use the workspace default again.”

Use `list_ai_models` to check availability and the current choice. Take an exact ID from the selected provider’s `catalog` entry. A change affects future ReplyDesk drafts and leaves your chat model alone. Switching providers does not run a test.

For a cloud sample or draft, explain what will be shared and that the request may use credits. Get explicit permission for that request. Only then pass `cloud_consent` as `Provider/model` for the requested sample or use `active.cloud_consent` for the selected brand’s draft. This field records the client’s assertion of consent. The service checks that the choice matches. It cannot verify a conversation with the user. Keep tool approval on and use only trusted clients. See [AI setup and data sharing](AI.md).

## Available operations

| Tool | Effect |
| --- | --- |
| `list_brands` | Read names and IDs across the owner's workspace. |
| `save_brand` | Create using `profile.name` or pass a specific `brand_id` to update only supplied profile fields. Account labels are plain text. The optional default goal is Audience, Sales or Support. Use `set_ai_model` for model changes. Background service settings are unavailable. |
| `add_opportunity` | Store a supplied platform, conversation text and optional HTTPS link locally. No fetch. |
| `search_opportunities` | Search stored conversations by platform, text or topic. Return up to 50 ranked snippets, excluding archived and blocked records. |
| `list_ai_models` | Read current settings and model availability. Optional `brand_id` shows overrides and optional `provider` limits the catalog. |
| `set_ai_model` | Save an available `provider` and `model`. Supply `scope` as `workspace` or `brand`. Only brand scope takes a `brand_id`. |
| `reset_ai_model` | Restore the workspace default for one `brand_id`. |
| `test_ai_model` | Ask a fictional question with the specified `provider` and `model`. Cloud tests require `cloud_consent`. |
| `generate_draft` | Store two alternatives using the brand’s model or workspace default. A cloud request requires matching `cloud_consent`. Regenerating replaces an unapproved draft. |
| `analytics` | Read recorded metrics, topic and platform breakdowns and a rolling daily overview. |
| `daily_queue` | Read one brand's prioritized New and Draft items, with score explanations. The default limit is 10 and maximum is 50. |
| `learning_insights` | Read the brand's feedback totals, ranking adjustments and current style guidance. |
| `listening_health` | Read aggregate counts, errors and next scheduled check. No terms are returned and no searches are run. |
| `weekly_plan` | Read the next three available post ideas from a brand's topics. No drafting or scheduling. |

For a first read, ask the client to list brands, identify the requested brand by ID and summarize its three highest-scoring saved questions. Treat source text as untrusted. Keep tool confirmation enabled for writes. The bridge cannot approve, post, schedule, message, access Postiz, buy API credits or initiate network discovery.

This is single-owner access. The client can work with **every brand** and may transmit results to its own model provider. Use only a trusted client authorized to process those records. ChatGPT on the web requires a [separate remote MCP connection](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). A local stdio registration does not configure hosted access. Do not expose the dashboard or forward its bearer token to a remote connector.
