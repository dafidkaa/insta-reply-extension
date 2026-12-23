/* No provider reads on arrival except the selected local model inventories.
   Keep every async result scoped to this brand and this visit. */
window.Connections = (() => {
  const graphics = {
    social:
      "M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 7 M17 14a5 5 0 0 1 5 5v1",
    postiz: "M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 15l3 3 5-5",
    ai: "M5 5h14v14H5z M9 9h6v6H9z M9 2v3M15 2v3M9 19v3M15 19v3 M2 9h3M2 15h3M19 9h3M19 15h3",
    mcp: "M7 17L4 14l3-3 M17 7l3 3-3 3 M14 4l-4 16",
    browser:
      "M9 4a3 3 0 0 1 6 0v2h5v5h-1a3 3 0 0 0 0 6h1v4H4v-5h1a3 3 0 0 0 0-6H4V6h5z",
  };
  const names = {
    social: "Social accounts",
    postiz: "Postiz",
    ai: "Local AI",
    mcp: "AI assistants (MCP)",
    browser: "Browser extension",
  };
  const button = (cmd, label, primary = false, index = "") =>
    `<button type="button" class="${primary ? "primary" : ""}" data-cmd="${cmd}" data-index="${index}">${label}</button>`;
  const external = (url, label) =>
    `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} ${icon("M7 17L18 6 M8 6h10v10")}</a>`;
  const hostOnly =
    "<p>Open ReplyDesk on the host PC to manage this connection.</p>";
  const needBrand = `<p>First create a brand for this connection.</p>`;
  const count = (n, word) => n + " " + word + (n === 1 ? "" : "s");

  function mount(host, b) {
    const id = b?.id;
    const path = "postiz/" + id,
      brandPath = "brands/" + id;
    const lookup = (s) => host.querySelector(s);
    const labels = () => [
      ...new Set(
        (b?.accounts || "")
          .split("\n")
          .map((a) => a.trim())
          .filter(Boolean),
      ),
    ];
    const section = (key) => lookup("#connect-" + key);
    const content = (key) => section(key).querySelector(".connection-body");
    const result = (key, note = "", error = false) => {
      const box = section(key).querySelector("[role=status]");
      box.textContent = note;
      box.classList.toggle("problem", error);
    };
    let service,
      mcp,
      postiz,
      links = [],
      directory,
      channels,
      sessions = 0,
      expiry;
    const pending = new Set();
    const inventories = new Map();
    const selected = () => b?.model || service.defaultModel;
    const activeProvider = () =>
      b?.model ? b.ai_provider || "Ollama" : service.defaultProvider;
    const paired = () =>
      labels().some((a) => service.capture.includes(platformFor(a)));
    const brandName = esc(b?.name);
    host.innerHTML = `<div class="connect-intro">${b ? `<p>Choose what to use with <strong>${brandName}</strong>. You review every reply before it goes anywhere.</p>` : `<p>Set up workspace tools now, or create a brand to add accounts.</p>${btn("new", "Create brand", "primary")}`}</div>
    <div class="connections" aria-busy="true">${Object.keys(names)
      .map(
        (key) => `<section class="connection" id="connect-${key}">
      <button type="button" aria-expanded="false" aria-controls="body-${key}" data-open="${key}" class="connection-head" disabled>
      <span class="symbol">${icon(graphics[key])}</span>
      <span class="description"><b>${names[key]}</b><span></span></span>
      <span class="connection-state">Checking…</span>${icon("M6 9l6 6 6-6")}</button>
      <div id="body-${key}" hidden><div class="connection-body"></div><p role="status"></p></div>
    </section>`,
      )
      .join("")}</div><p id="background" role="status"></p>`;

    function summary(key, description, status, good = false) {
      const row = section(key),
        badge = row.querySelector(".connection-state");
      row.querySelector(".description span").textContent = description;
      badge.textContent = status;
      badge.classList.toggle("ready", good);
      row.querySelector(".connection-head").disabled = false;
    }
    function expand(key, force = false) {
      const open = force || lookup("#body-" + key).hidden;
      for (const row of host.querySelectorAll(".connection-head")) {
        const show = open && row.dataset.open === key;
        row.setAttribute("aria-expanded", String(show));
        lookup("#body-" + row.dataset.open).hidden = !show;
      }
      if (key !== "postiz" || !open) {
        const input = lookup("[name=postizKey]");
        if (input) input.value = "";
      }
      const target = section(key).querySelector(".connection-head");
      target.focus({ preventScroll: true });
      if (open && target.getBoundingClientRect().top < 0)
        target.scrollIntoView({ block: "start" });
    }
    function socialView() {
      const accounts = labels();
      const all = [...new Set([...accounts, ...links.map((x) => x.account)])];
      summary(
        "social",
        accounts.length
          ? accounts.slice(0, 3).join(" · ") + (accounts.length > 3 ? " …" : "")
          : "Add a channel from Postiz or track a profile manually.",
        !b
          ? "Create a brand"
          : !accounts.length
            ? "Add account"
            : count(accounts.length, "account"),
        accounts.length > 0,
      );
      if (!b) {
        content("social").innerHTML = needBrand;
        return;
      }
      content("social").innerHTML = `
      ${all
        .map((account, i) => {
          const link = links.find((c) => c.account === account);
          return `<div class="connection-line"><div><b>${esc(account)}</b><span>${link ? `Postiz · ${esc(link.name)}${accounts.includes(account) ? "" : " · Label removed"}` : "Manual · No login"}</span></div>
        ${link ? button("unlink", "Unlink", false, links.indexOf(link)) : button("remove", "Remove", false, i)}</div>`;
        })
        .join("")}
      ${
        desktop
          ? `<div class="connection-actions">${button("to-postiz", postiz.connected ? "Import from Postiz" : "Use Postiz", true)}${external(directory.postiz + "/launches", "Add channel in Postiz")}</div>
      <p>To sign in to a new social account, choose Add Channel in Postiz. Then import it here.</p>`
          : ""
      }
      <form data-setup="manual"><h3>Track a profile manually</h3><p>Use a label for drafts and browser capture. This does not sign you in.</p>
      <div class="manual-fields">${select("platform", "Platform", service.platforms, "X")}
      <label>Handle or page name<input name="handle" placeholder="@example" required maxlength="250" autocomplete="off"></label>
      <button>Add account</button></div></form>`;
    }
    function aiView(provider = activeProvider()) {
      const active = activeProvider();
      const ready = inventories.get(active)?.includes(selected());
      const models = inventories.get(provider) || [];
      const current =
        provider === active
          ? selected()
          : provider === service.defaultProvider
            ? service.defaultModel
            : models[0];
      summary(
        "ai",
        active + " · " + selected(),
        ready ? "Model available" : "Check " + active,
        !!ready,
      );
      const modes = {
        auto: "Automatic GPU or CPU",
        cpu: "CPU only",
        gpu: "GPU enabled",
      };
      const note =
        provider === "Basalt"
          ? "Basalt manages GPU memory. The first reply can take longer while a model loads."
          : modes[service.gpu_mode] + ".";
      content("ai").innerHTML = `
      <p>${b?.model ? "Saved for " + esc(b.name) + ". " : ""}Workspace default · ${esc(service.defaultProvider)} · ${esc(service.defaultModel)}</p>
      <div class="model-fields">${select("ai_provider", "Local provider", ["Basalt", "Ollama"], provider)}
      ${models.length ? select("model", provider + " model", models, current) : ""}</div>
      <p>${models.length ? note + " Test with a sample printing question." : "Start " + esc(provider) + " on this PC with a text model, then refresh."}</p>
      <div class="connection-actions">
      ${models.length ? button("test-ai", "Test AI", true) + (b ? button("save-model", "Save model") : "") + (desktop ? button("default-model", "Set workspace default") : "") : ""}
      ${b?.model ? button("reset-model", "Use workspace default") : ""}
      ${button("load-models", "Refresh models")}</div>`;
      lookup("[name=ai_provider]").onchange = () => run("ai", "load-models");
      const picker = lookup("[name=model]");
      if (!picker) return;
      if (!models.includes(current)) {
        picker.prepend(new Option("Choose a model", ""));
        picker.value = "";
      }
      picker.onchange = () => {
        const same =
          provider === service.defaultProvider &&
          picker.value === service.defaultModel;
        const workspace = lookup("[data-cmd=default-model]");
        if (workspace) workspace.hidden = same || !picker.value;
        const changed = provider !== active || picker.value !== selected();
        result(
          "ai",
          !picker.value
            ? "The saved model is unavailable. Choose a model."
            : b && changed
              ? "Save model to use it for " + b.name + "."
              : "",
        );
      };
      picker.onchange();
    }
    function mcpView() {
      summary(
        "mcp",
        "Use ReplyDesk tools in Codex or another local AI client.",
        !desktop
          ? "Desktop only"
          : mcp.configured
            ? "Codex configured"
            : mcp.can_install
              ? "Set up"
              : "Check setup",
        mcp?.configured,
      );
      content("mcp").innerHTML = !desktop
        ? hostOnly
        : `<p>Trusted clients can read and edit brands, find opportunities, draft replies and check analytics. They cannot publish.</p>
      ${mcp.reason ? `<p>${esc(mcp.reason)}</p>` : ""}
      ${mcp.configured ? "<p>Restart Codex and open a new chat. Try asking it to list your ReplyDesk brands.</p>" : ""}
      <div class="connection-actions">${mcp.can_install ? button("install", "Connect Codex", true) : ""}${mcp.available ? button("probe", "Test MCP") : ""}</div>
      ${
        mcp.available
          ? `<details><summary>Other AI clients</summary><p>Merge this entry into your local client settings. It uses this PC’s paths and has no workspace key.</p>
      <div class="connection-actions">${button("json", "Copy JSON")}${button("toml", "Copy TOML")}</div>
      <pre>${esc(mcp.json)}</pre></details>`
          : ""
      }`;
    }
    function postizView() {
      const configured = postiz.connected;
      summary(
        "postiz",
        configured
          ? postiz.drafts
            ? "Channel import and approved draft export."
            : "Channel import only. Draft export is off."
          : "Connect your social channels and optionally save drafts.",
        !desktop
          ? "Desktop only"
          : !configured
            ? "Connect"
            : channels
              ? "Verified"
              : postiz.saved
                ? "Key saved"
                : postiz.managed
                  ? "Server key"
                  : "Session key",
        !!channels,
      );
      const settings = () =>
        external(
          directory.postiz + "/settings?tab=agents",
          "Open Postiz settings",
        );
      content("postiz").innerHTML = !desktop
        ? hostOnly
        : !configured
          ? `
      <form data-setup="connect" autocomplete="off">
      <p>${settings()} and copy the API key from Agents / Dev.</p>
      ${postiz.error ? `<p>${esc(postiz.error)}</p>` : ""}
      <label>Postiz API key<input name="postizKey" type="password" maxlength="4096" required autocomplete="off" spellcheck="false" placeholder="Paste API key"></label>
      ${postiz.windows ? `<label class="row"><input type="checkbox" name="remember">Remember securely for this Windows user</label>` : "<p>This key lasts until the service restarts.</p>"}
      <button class="primary">Connect Postiz</button>
      <p>Checks the key and loads channel names. Draft export starts off.</p></form>`
          : `<div class="connection-actions">${button("channels", "Load channels", true)}${external(directory.postiz + "/launches", "Add channel in Postiz")}</div>
      ${!b ? needBrand : channels ? channelView() : "<p>Load available channels, then choose which ones belong to this brand.</p>"}
      ${
        postiz.managed
          ? "<p>Managed by the server’s environment settings.</p>"
          : `<hr><label class="row"><input type="checkbox" id="allow-drafts" ${postiz.drafts ? "checked" : ""}>Allow approved drafts in Postiz for this workspace</label>
      <p>Each export needs your confirmation. Text drafts stay unscheduled and separate from the original thread.</p>
      <div class="connection-actions">${button("disconnect", "Disconnect Postiz")}<span>${postiz.saved ? "Saved for this Windows user" : "Until ReplyDesk restarts"}</span></div>`
      }`;
    }
    function channelView() {
      if (!channels.length)
        return "<p>No supported channels found. Add one in Postiz, then load channels again.</p>";
      return `<h3>Channels for ${brandName}</h3>${channels
        .map((c, i) => {
          const linked = links.find((x) => x.id === c.id);
          const duplicate = channels.some(
            (x) =>
              x.id !== c.id && x.name === c.name && x.platform === c.platform,
          );
          const manual = labels().filter(
            (a) =>
              !links.some((l) => l.account === a) &&
              (!platformFor(a) || platformFor(a) === c.platform),
          );
          return `<div class="connection-line"><div><b>${esc(c.platform)} · ${esc(c.name)}</b>
        <span>${esc(c.provider)}${duplicate ? " · " + esc(c.id) : ""} · ${c.draftable ? "Text drafts supported" : "Account label only"}</span>
        ${!linked && postiz.drafts && c.draftable && manual.length ? `<details><summary>Link an existing label</summary><label>Account<select id="existing-${i}">${manual.map((a) => option(a)).join("")}</select></label>${button("map", "Link label", false, i)}</details>` : ""}</div>
        ${linked && labels().includes(linked.account) ? '<strong class="ready">Added</strong>' : button("import", "Add to brand", false, i)}</div>`;
        })
        .join("")}`;
    }
    function browserView() {
      summary(
        "browser",
        "Save selected text from a web page to your inbox.",
        !desktop
          ? "Desktop only"
          : !b
            ? "Create a brand"
            : sessions
              ? count(sessions, "session")
              : !paired()
                ? "Add account"
                : "Pair browser",
        sessions > 0,
      );
      content("browser").innerHTML = !b
        ? needBrand
        : !desktop
          ? hostOnly
          : `
      <p>${count(sessions, "active connection")} · Expires after eight hours or a server restart.</p>
      ${
        !paired()
          ? `<p>First add a supported social account, such as X, Instagram or LinkedIn.</p>${button("to-social", "Add a social account", true)}`
          : `<ol><li>In <code>chrome://extensions</code>, turn on Developer mode, then choose Load unpacked. ${button("folder", "Copy folder path")}</li>
      <li>Open ReplyDesk in the InstaReply extension and paste your one-time code.</li></ol>
      <div class="connection-actions">${button("issue", "Create pairing code", true)}${button("check-pair", "Check pairing")}</div>
      <div id="pairing"></div>`
      }
      ${button("revoke", "Revoke all for this brand")}`;
    }
    function redraw() {
      socialView();
      postizView();
      browserView();
      clearTimeout(expiry);
    }
    async function run(key, command, index, form) {
      const group = ["social", "postiz", "browser"].includes(key)
        ? "accounts"
        : key;
      if (pending.has(group)) return;
      pending.add(group);
      const panels =
        group === "accounts"
          ? ["social", "postiz", "browser"].map(content)
          : [content(key)];
      panels.forEach((panel) => (panel.inert = true));
      const waiting = {
        "test-ai": "Generating a local sample…",
        "load-models": "Checking local models…",
        probe: "Starting the local MCP server…",
        install: "Testing the server before connecting…",
        connect: "Checking your key with Postiz…",
        channels: "Loading channels…",
      };
      result(key, waiting[command] || "");
      try {
        let reply;
        const settings = () => {
          const model = lookup("[name=model]")?.value;
          if (!model) throw Error("Choose a model first.");
          return { ai_provider: lookup("[name=ai_provider]").value, model };
        };
        switch (command) {
          case "to-social":
            return expand("social", true);
          case "to-postiz":
            return expand("postiz", true);
          case "manual":
          case "remove": {
            const label = labels()[index];
            if (
              command === "remove" &&
              !confirm(
                "Remove " +
                  label +
                  " from " +
                  b.name +
                  "? Past conversations will keep their label.",
              )
            )
              return;
            reply = await request(
              brandPath + "/accounts",
              form
                ? {
                    action: "add",
                    platform: form.elements.platform.value,
                    name: form.elements.handle.value,
                  }
                : { action: "remove", account: label },
            );
            b.accounts = reply.accounts;
            redraw();
            result(key, form ? "Manual account added." : "Account removed.");
            break;
          }
          case "load-models": {
            const provider = lookup("[name=ai_provider]").value;
            inventories.delete(provider);
            try {
              reply = await request("ai/models/" + provider);
              inventories.set(provider, reply.models);
            } finally {
              aiView(provider);
            }
            break;
          }
          case "test-ai":
            reply = await request("ai/test", settings());
            result(
              key,
              reply.ai_provider +
                " · " +
                reply.model +
                " replied in " +
                reply.seconds +
                "s. “" +
                reply.sample +
                "”",
            );
            break;
          case "default-model": {
            const choice = settings();
            if (
              b &&
              !confirm(
                "Use " +
                  choice.ai_provider +
                  " · " +
                  choice.model +
                  " for all brands without a saved model? Brands with a saved model keep it.",
              )
            )
              return;
            Object.assign(service, await request("ai/default", choice));
            aiView();
            result(
              key,
              "Workspace default saved." +
                (b?.model ? " " + b.name + " still uses its saved model." : ""),
            );
            break;
          }
          case "reset-model":
          case "save-model":
            reply = await request(
              brandPath,
              command === "reset-model"
                ? { model: "", ai_provider: "" }
                : settings(),
            );
            b.ai_provider = reply.ai_provider;
            b.model = reply.model;
            aiView();
            result(
              key,
              b.model
                ? "Saved " + b.model + " for " + b.name + "."
                : b.name + " now uses the workspace default.",
            );
            break;
          case "install":
            if (
              !confirm(
                "Connect Codex to all ReplyDesk brands? This adds a local server to your Codex settings and backs up any existing config file.",
              )
            ) {
              result(key);
              return;
            }
            mcp = await request("mcp/install", { confirm: "connect-codex" });
            mcpView();
            result(
              key,
              "Codex configuration verified. Restart Codex to load ReplyDesk.",
            );
            break;
          case "probe":
            reply = await request("mcp/probe", {});
            result(
              key,
              "MCP test passed. " +
                count(reply.tools.length, "tool") +
                " available. Workspace authentication succeeded.",
            );
            break;
          case "json":
          case "toml":
          case "folder":
          case "copy":
            await navigator.clipboard.writeText(
              command === "folder"
                ? directory.extension
                : command === "copy"
                  ? lookup("[aria-label='Pairing code']").value
                  : mcp[command],
            );
            result(
              key,
              command === "folder"
                ? "Folder path copied. Paste into the Chrome folder picker."
                : "Copied.",
            );
            break;
          case "connect":
          case "channels":
          case "disconnect":
          case "drafts": {
            if (
              command === "disconnect" &&
              !confirm(
                "Forget the Postiz key for this workspace? Saved account labels and links will remain.",
              )
            )
              return;
            const data = { action: command === "channels" ? "check" : command };
            if (form) {
              data.key = form.elements.postizKey.value.trim();
              form.elements.postizKey.value = "";
              data.remember = !!form.elements.remember?.checked;
              data.drafts = false;
            }
            if (command === "drafts")
              data.drafts = lookup("#allow-drafts").checked;
            if (command !== "drafts") channels = null;
            reply = await request("postiz/setup", data);
            postiz = reply;
            if (reply.channels) channels = reply.channels;
            postizView();
            socialView();
            result(
              key,
              command === "disconnect"
                ? "Postiz key removed."
                : command === "drafts"
                  ? reply.drafts
                    ? "Draft export enabled."
                    : "Draft export disabled."
                  : "Key verified. " +
                    count(channels.length, "supported channel") +
                    " found.",
            );
            break;
          }
          case "import":
          case "map": {
            const c = channels[index];
            const data = { id: c.id, name: c.name, provider: c.provider };
            if (command === "map")
              data.account = lookup("#existing-" + index).value;
            reply = await request(path + "/" + command, data);
            if (command === "map") links = reply;
            else {
              links = reply.links;
              b.accounts = [...new Set([...labels(), reply.account])].join(
                "\n",
              );
            }
            redraw();
            result(
              key,
              (reply.account || data.account) + " linked to " + b.name + ".",
            );
            break;
          }
          case "unlink": {
            const link = links[index];
            if (
              !confirm(
                "Unlink " +
                  link.account +
                  " from Postiz? The profile label stays on this brand.",
              )
            )
              return;
            links = await request(path + "/unmap", {
              id: link.id,
              account: link.account,
            });
            redraw();
            result(key, "Postiz link removed.");
            break;
          }
          case "issue": {
            const { code } = await request(brandPath + "/extension", {
              action: "issue",
            });
            const target = lookup("#pairing");
            target.innerHTML = `<p>Paste this code within two minutes.</p><input readonly aria-label="Pairing code" value="${esc(code)}">${button("copy", "Copy code")}`;
            target.querySelector("input").onclick = (e) => e.target.select();
            clearTimeout(expiry);
            expiry = setTimeout(
              () =>
                (target.textContent =
                  "Code expired. Create a new code if needed."),
              120000,
            );
            break;
          }
          case "check-pair":
          case "revoke":
            reply = await request(
              brandPath + "/extension",
              command === "revoke" ? { action: "revoke" } : undefined,
            );
            sessions = reply.sessions;
            browserView();
            result(
              key,
              command === "revoke"
                ? "All pairings revoked for " + b.name + "."
                : sessions
                  ? "Browser paired."
                  : "No active pairing yet.",
            );
            break;
        }
      } catch (e) {
        if (["drafts", "channels", "connect"].includes(command)) postizView();
        result(key, e.message, true);
      } finally {
        panels.forEach((panel) => (panel.inert = false));
        pending.delete(group);
      }
    }
    host.onclick = (e) => {
      const row = e.target.closest("[data-open]");
      if (row) return expand(row.dataset.open);
      const target = e.target.closest("button[data-cmd]");
      if (target)
        run(
          target.closest(".connection").id.slice(8),
          target.dataset.cmd,
          Number(target.dataset.index),
        );
    };
    host.onsubmit = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const f = e.target;
      run(f.closest(".connection").id.slice(8), f.dataset.setup, 0, f);
    };
    host.onchange = (e) => {
      if (e.target.id === "allow-drafts") run("postiz", "drafts");
    };
    async function init() {
      const [status, credentials, info, paths, mappings, extension] =
        await Promise.all([
          request("status"),
          request("postiz/setup"),
          desktop && request("mcp"),
          desktop && request("desktop/links"),
          b ? request(path) : [],
          b ? request(brandPath + "/extension") : { sessions: 0 },
        ]);
      if (!host.isConnected) return;
      service = status;
      inventories.set(service.defaultProvider, service.models);
      postiz = credentials;
      mcp = info;
      directory = paths;
      links = mappings;
      sessions = extension.sessions;
      redraw();
      aiView();
      if (!inventories.has(activeProvider())) await run("ai", "load-models");
      mcpView();
      lookup(".connections").setAttribute("aria-busy", "false");
      lookup("#background").textContent =
        "Background checks · " +
        service.worker +
        "    /    Latest backup · " +
        (service.backup || "Pending");
    }
    init().catch((e) => {
      if (host.isConnected)
        host.innerHTML = `<p role="alert">${esc(e.message)}</p>${btn("refresh", "Try again")}`;
    });
  }
  return { mount };
})();
