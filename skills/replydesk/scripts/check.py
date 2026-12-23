# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==1.30.0"]
# ///
"""Exercise ReplyDesk's registered stdio configuration without printing user data."""

import asyncio
import json
import os
import sys
import tomllib
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

EXPECTED = {
    "list_brands",
    "list_ai_models",
    "set_ai_model",
    "reset_ai_model",
    "test_ai_model",
    "save_brand",
    "add_opportunity",
    "generate_draft",
    "analytics",
    "search_opportunities",
    "weekly_plan",
    "listening_health",
    "learning_insights",
    "daily_queue",
}


def registration():
    root = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    data = tomllib.loads((root / "config.toml").read_text(encoding="utf-8-sig"))
    config = data.get("mcp_servers", {}).get("replydesk")
    if not isinstance(config, dict) or config.get("enabled", True) is not True:
        raise ValueError
    command = Path(config["command"])
    args = config["args"]
    if (
        not command.is_absolute()
        or command.name.lower() not in ("uv", "uv.exe")
        or not command.is_file()
        or len(args) != 4
        or args[:3] != ["run", "--offline", "--script"]
    ):
        raise ValueError
    script = Path(args[3])
    if (
        not script.is_absolute()
        or not script.is_file()
        or script.parts[-2:] != ("desk", "mcp_server.py")
    ):
        raise ValueError
    env = config["env"]
    if (
        set(env) != {"REPLY_HOME", "REPLY_PORT"}
        or not Path(env["REPLY_HOME"]).is_absolute()
        or not 1 <= int(env["REPLY_PORT"]) <= 65535
    ):
        raise ValueError
    visible = EXPECTED.intersection(config.get("enabled_tools", EXPECTED)).difference(
        config.get("disabled_tools", [])
    )
    return StdioServerParameters(command=str(command), args=args, env=env), visible


async def check(params, visible, log):
    async with (
        stdio_client(params, errlog=log) as streams,
        ClientSession(*streams) as client,
    ):
        await client.initialize()
        tools = {item.name for item in (await client.list_tools()).tools}
        health = await client.read_resource("replydesk://health")
        if health.contents[0].text != "ready":
            raise RuntimeError
        result = {
            "connection": "ready",
            "tools": sorted(tools & visible),
            "missing": sorted(visible - tools),
        }
        if "list_brands" in tools & visible:
            listing = await client.call_tool("list_brands", {})
            if listing.isError:
                raise RuntimeError
            data = listing.structuredContent
            if isinstance(data, dict) and isinstance(data.get("result"), list):
                result["brand_count"] = len(data["result"])
            else:
                result["brand_lookup"] = "passed"
        return result


def main():
    try:
        params, visible = registration()
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        print(
            "Check the local ReplyDesk entry in Codex settings and Connections > AI assistants (MCP)."
        )
        return 1
    try:
        with open(os.devnull, "w") as log:
            result = asyncio.run(
                asyncio.wait_for(check(params, visible, log), timeout=40)
            )
    except Exception:  # noqa: BLE001 - prevent local errors and subprocess output from disclosing credentials
        print(
            "Open ReplyDesk on this computer, then use Connections > AI assistants (MCP) > Test MCP."
        )
        return 1
    print(json.dumps(result, indent=2))
    return int(bool(result["missing"]))


if __name__ == "__main__":
    sys.exit(main())
