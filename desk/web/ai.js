/* Share one picker across the page header and Connections. Saving never drafts. */
window.DraftAI = (() => {
  const remote = (provider) => ["Codex", "Claude"].includes(provider);
  const settings = (id) => request("ai/settings" + (id ? "/" + id : ""));
  const identity = (choice) => choice.ai_provider + " · " + choice.model;
  const target = () =>
    page === 8 && state ? Today.context() : state?.brand.id;
  let version = 0;

  async function header() {
    const node = $("#ai-switch");
    if (!node) return;
    const revision = ++version;
    try {
      const { active } = await settings(target());
      if (!node.isConnected || revision !== version) return;
      node.querySelector("b").textContent = "AI · " + active.ai_provider;
      node.querySelector("span").textContent = active.model;
      node.title = "Switch AI · " + identity(active);
      node.classList.toggle("cloud", active.cloud);
    } catch {
      if (revision === version)
        node.querySelector("b").textContent = "Switch AI";
    }
  }

  async function consent(id) {
    const { active } = await settings(id);
    if (!active.cloud) return {};
    const name = brands.find((b) => b.id === id)?.name || "this brand";
    if (
      !confirm(
        "Send the conversation or brief, brand facts and writing examples for " +
          name +
          " to " +
          identity(active) +
          "? This uses your account and may consume credits.",
      )
    )
      return null;
    return { cloud_consent: active.cloud_consent };
  }

  function open() {
    if (page === 7) {
      const toggle = $("[data-open=ai]");
      if (!toggle) return;
      if (toggle.disabled) toggle.dataset.openWhenReady = "true";
      else if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
      toggle.scrollIntoView({ block: "start" });
      return;
    }
    modal("Switch drafting AI", '<div id="ai-modal"></div>');
    const host = $("#ai-modal");
    dialog.addEventListener("close", () => host.remove(), { once: true });
    mount(host, target());
  }

  async function mount(host, id, summary) {
    const name = brands.find((b) => b.id === id)?.name;
    const el = (s) => host.querySelector(s);
    let data,
      byBrand = !!id,
      provider,
      inventory,
      busy = false;
    const active = () => (byBrand ? data.active : data.workspace);
    const note = (text, problem = false) => {
      const node = el("[role=status]");
      node.textContent = text;
      node.classList.toggle("problem", problem);
    };
    const button = (cmd, label, cls = "") =>
      `<button type="button" class="${cls}" data-ai="${cmd}">${label}</button>`;
    host.innerHTML =
      '<div class="ai-picker"></div><p class="ai-message" role="status"></p>';
    const panel = el(".ai-picker");

    function render(preferred) {
      const saved = active();
      const cloud = remote(provider);
      const models = inventory.models;
      const ready = inventory.ready !== false && !!models.length;
      const current =
        preferred || (provider === saved.ai_provider ? saved.model : models[0]);
      const unavailable = models.length && !models.includes(current);
      const info = cloud
        ? "Cloud drafts share the conversation, brand facts and examples with " +
          provider +
          ". The dashboard asks before sending. Requests may use credits. Background drafting pauses for this choice." +
          (provider === "Codex"
            ? " Codex may include your global instructions."
            : "")
        : "Drafts run on this PC. " +
          (provider === "Basalt"
            ? "The first request may take longer while Basalt loads the model."
            : "Ollama uses an installed model.");
      const scope = byBrand
        ? esc(name) +
          (data.override ? " · Custom model" : " · Uses workspace default")
        : "Workspace default";
      panel.innerHTML = `
        <div class="ai-scope">
        ${
          id && desktop
            ? `<div role="group" aria-label="Apply model to">
          <button type="button" data-ai="brand" aria-pressed="${byBrand}">This brand</button>
          <button type="button" data-ai="workspace" aria-pressed="${!byBrand}">Workspace</button></div>`
            : ""
        }
        <span>${scope}</span></div>
        <div class="ai-current">In use · ${esc(identity(saved))}</div>
        <div class="ai-providers" role="group" aria-label="AI provider">
        ${data.providers
          .map(
            (
              p,
            ) => `<button type="button" data-ai="provider" data-provider="${esc(p)}" aria-label="${esc(p)}" aria-pressed="${p === provider}">
          <b>${esc(p)}</b><span>${remote(p) ? "Cloud" : "Local"}</span></button>`,
          )
          .join("")}</div>
        <div class="ai-model-head"><label for="draft-model">${esc(provider)} model</label>${button("refresh", "Refresh models", "ai-link")}</div>
        <select id="draft-model" name="model" ${ready ? "" : "disabled"}>
          ${!models.length || unavailable ? '<option value="">Choose a model</option>' : ""}
          ${models.map((m) => `<option value="${esc(m)}" ${m === current ? "selected" : ""}>${esc(m)}</option>`).join("")}
        </select>
        <p class="ai-info ${cloud ? "cloud" : ""}">${esc(info)}</p>
        ${!ready ? `<p class="ai-warning">${esc(inventory.reason || "Start " + provider + " with a text model, then refresh.")} ${inventory.sign_in ? button("login", "Copy sign-in command", "ai-link") : ""}</p>` : ""}
        ${unavailable ? "<p>The saved model is unavailable. Choose another model.</p>" : ""}
        <div class="ai-actions">
          ${byBrand || desktop ? button("save", byBrand ? "Save model" : "Set workspace default", "primary") : ""}
          ${button("test", "Test AI")}
          ${byBrand && data.override ? button("reset", "Use workspace default", "ai-link") : ""}
        </div>`;
      const select = el("[name=model]");
      function toggle() {
        const save = el("[data-ai=save]");
        if (save) save.disabled = !ready || !select.value;
        el("[data-ai=test]").disabled = !ready || !select.value;
        note("");
      }
      select.onchange = toggle;
      toggle();
      if (summary && provider === data.active.ai_provider) {
        const ok = ready && models.includes(data.active.model);
        summary(
          "ai",
          identity(data.active),
          ok ? "Model available" : "Check " + provider,
          ok,
        );
      }
    }

    async function refresh(next, preferred) {
      provider = next;
      note("Checking " + provider + "…");
      try {
        inventory = await request("ai/models/" + provider);
      } catch (e) {
        inventory = { models: [], reason: e.message };
      }
      if (host.isConnected) render(preferred);
    }

    async function run(cmd, next) {
      if (busy) return;
      busy = true;
      panel.inert = true;
      try {
        if (cmd === "init") {
          data = await settings(id);
          return await refresh(active().ai_provider);
        }
        if (cmd === "brand" || cmd === "workspace") {
          data = await settings(id);
          byBrand = cmd === "brand";
          return await refresh(active().ai_provider);
        }
        if (cmd === "provider") return await refresh(next);
        if (cmd === "login") {
          await navigator.clipboard.writeText(inventory.sign_in);
          note("Command copied. Run it in a terminal on the ReplyDesk PC.");
          return;
        }
        const model = el("[name=model]").value;
        if (cmd === "refresh") {
          const previous = identity(active());
          data = await settings(id);
          await header();
          if (previous !== identity(active())) {
            await refresh(active().ai_provider);
            note("The saved choice changed. Showing the current model.");
            return;
          }
          return await refresh(provider, model);
        }
        const choice = { ai_provider: provider, model };
        if (cmd === "test") {
          if (remote(provider)) {
            if (
              !confirm(
                "Send a fictional print question to " +
                  identity(choice) +
                  "? This may use credits. ReplyDesk uses a fictional brand for this test.",
              )
            )
              return;
            choice.cloud_consent = provider + "/" + model;
          }
          note("Generating a sample with " + provider + "…");
          const sample = await request("ai/test", choice);
          note(
            identity(sample) +
              " replied in " +
              sample.seconds +
              "s. “" +
              sample.sample +
              "”",
          );
          return;
        }
        if (
          !byBrand &&
          id &&
          !confirm(
            "Change the workspace default to " +
              identity(choice) +
              " for all brands without a saved model?",
          )
        )
          return;
        const reset = cmd === "reset";
        const result = await request(
          byBrand ? "ai/brand/" + id : "ai/default",
          reset ? { use_default: true } : choice,
        );
        data = id && !byBrand ? await settings(id) : result;
        if (state?.brand.id === id && id) {
          state.brand.ai_provider = data.override
            ? data.active.ai_provider
            : "";
          state.brand.model = data.override ? data.active.model : "";
        }
        await header();
        if (!host.isConnected) return;
        if (summary)
          summary(
            "ai",
            identity(data.active),
            data.active.cloud ? "Cloud" : "Local",
            true,
          );
        await refresh(active().ai_provider);
        note(
          reset
            ? name + " now uses the workspace default."
            : byBrand
              ? "Saved " + model + " for " + name + "."
              : "Workspace default saved." +
                (data.override ? " " + name + " keeps its saved model." : ""),
        );
      } catch (e) {
        note(e.message, true);
        if (!data && summary)
          summary("ai", "Could not load AI settings.", "Refresh");
      } finally {
        busy = false;
        panel.inert = false;
      }
    }
    panel.onclick = (event) => {
      const btn = event.target.closest("[data-ai]");
      if (btn) run(btn.dataset.ai, btn.dataset.provider);
    };
    await run("init");
  }
  window.addEventListener("focus", () => header());
  return { mount, header, open, consent };
})();
