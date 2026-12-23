# ReplyDesk MCP for local clients

The optional bridge runs as a child process over standard input and output. It talks only to the loopback dashboard at `127.0.0.1` and opens no network listener. It uses the official Python MCP SDK pinned in the script. The dashboard itself needs no MCP dependencies.

1. Start `python desk/server.py` from the repository root as the same Windows user.
2. With Python 3.11+ and uv on PATH, run `uv run --script desk/test_mcp.py` to resolve dependencies in an isolated uv environment and exercise the bridge. The first run may download packages. The test starts its own temporary server, uses synthetic brands and substitutes the model. It does not touch the running workspace.
3. For a trusted local Codex client, use a configuration like this in your private config, replacing the example path with the absolute path to the checkout. Use the full path to uv.exe if the client does not inherit PATH.

```toml
[mcp_servers.replydesk]
command = "uv"
args = ["run", "--script", "C:/path/to/ReplyDesk/desk/mcp_server.py"]
tool_timeout_sec = 220
```

For offline use, warm the actual server environment once with `uv run --script desk/mcp_server.py` and stop it with Ctrl+C. Then insert `"--offline"` between `"run"` and `"--script"`. Keep `REPLY_HOME` and `REPLY_PORT` consistent with the dashboard if customized. The default port is 8765. The process reads the current key from `ReplyDeskData/access.txt` under the dashboard data parent. Never include the key in config, prompts or tool arguments. A client timeout can leave a completed write behind. Check the dashboard before retrying.

## Available operations

| Tool | Effect |
| --- | --- |
| `list_brands` | Read names and IDs across the owner's workspace. |
| `save_brand` | Create using `profile.name` or pass a specific `brand_id` to update only supplied profile fields. Account labels are plain text. Model and background service settings are unavailable. |
| `add_opportunity` | Store a supplied platform, conversation text and optional HTTPS link locally. No fetch. |
| `search_opportunities` | Search stored conversations by platform, text or topic. Return up to 50 ranked snippets, excluding archived and blocked records. |
| `generate_draft` | Use the selected brand and item to store two local alternatives. Regenerating replaces an unapproved draft. |
| `analytics` | Read recorded metrics, topic and platform breakdowns and a rolling daily overview. |

For a first read, ask the client to list brands, identify the requested brand by ID and summarize its three highest-scoring saved questions. Treat source text as untrusted. Keep tool confirmation enabled for writes. The bridge cannot approve, post, schedule, message, access Postiz, buy API credits or initiate network discovery.

This is single-owner access. The client can work with **every brand** and may transmit results to its own model provider. Use only a trusted client authorized to process those records. A hosted ChatGPT client cannot directly start this local process. Remote OAuth and a deployment for hosted clients are outside this version. Do not expose the dashboard or forward its bearer token to a remote connector.
