/* Saved public searches. Terms stay blank until the user supplies them. */
window.Listening = (() => {
  const when = (t) =>
    t
      ? new Date(t * 1000).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "Never";
  const frequency = (h) =>
    h === 1 ? "Hourly" : h === 24 ? "Daily" : "Every " + h + " hours";
  const button = (cmd, label, id = "") =>
    `<button type="button" data-listen="${cmd}" data-id="${esc(id)}">${label}</button>`;
  function watch(w, capped) {
    const status = !w.enabled
      ? "Paused"
      : w.running
        ? "Checking"
        : w.errors
          ? "Retry scheduled"
          : w.last_success
            ? "Active"
            : "Scheduled";
    const next =
      w.next_check * 1000 > Date.now()
        ? when(w.next_check)
        : "Next worker check";
    return `<li class="spread">
      <div><small>${esc(w.platform)} · ${frequency(w.hours)} · ${status}</small>
      <strong>${esc(w.query)}</strong>
      <small>${esc(w.message || "Waiting for the first check.")} ${w.added} added in total</small>
      <small>Last success · ${esc(when(w.last_success))}${w.enabled && !w.running && !capped ? " &nbsp; Next · " + esc(next) : ""}</small></div>
      <div class="row" role="group" aria-label="Manage ${esc(w.query)} on ${esc(w.platform)}">
      ${w.enabled && !w.running && !capped ? button("run", "Run now", w.id) : ""}
      ${w.enabled ? button("pause", "Pause", w.id) : button("resume", "Resume", w.id)}
      ${button("remove", "Remove", w.id)}</div></li>`;
  }
  async function mount(host, b) {
    const path = "brands/" + b.id + "/listening";
    let cfg;
    try {
      cfg = await request(path);
    } catch (e) {
      host.textContent = e.message;
      return;
    }
    if (!host.isConnected || state?.brand?.id !== b.id) return;
    host.innerHTML = `<section class="panel listening">
       <div class="spread"><div><small>SOCIAL LISTENING</small><h2>Listen to public conversations</h2></div>
       <div class="row">${button("test", "Check SearXNG")}${button("refresh", "Refresh searches")}</div></div>
       <p>Find questions, posts and videos with local SearXNG or follow a public Bluesky author directly.</p>
       <div class="listening-count"></div><p role="status"></p>
       <ul></ul>
       <details ${cfg.watches.length ? "" : "open"}><summary>Add a search</summary>
       <form>
        <div class="listening-grid">
         <label>Source<select name="platform">${Object.keys(cfg.sources)
           .map((p) => `<option>${esc(p)}</option>`)
           .join("")}</select></label>
         <label><span class="listen-target">Public topic</span><input name="query" minlength="2" maxlength="100" placeholder="e.g. python pathlib" autocomplete="off" required></label>
         <label>Frequency<select name="hours">${cfg.hours.map((h) => `<option value="${h}" ${h === 6 ? "selected" : ""}>${frequency(h)}</option>`).join("")}</select></label>
        </div>
        <p class="listening-provider"></p>
        <div class="listening-query"></div>
        <div class="spread"><label class="listening-consent"><input type="checkbox" name="authorized" required>
        <span>I approve sharing this search on the selected schedule.</span></label>
        <button class="primary" type="submit">Save search</button></div>
       </form></details>
    </section>`;
    const find = (s) => host.querySelector(s),
      form = find("form"),
      fields = form.elements,
      notice = find("[role=status]");
    function preview() {
      const [engine, domain] = cfg.sources[fields.platform.value];
      const author = fields.platform.value === "Bluesky author";
      find(".listen-target").textContent = author
        ? "Public handle"
        : "Public topic";
      fields.query.placeholder = author
        ? "creator.bsky.social"
        : "e.g. python pathlib";
      find(".listening-provider").textContent = author
        ? "ReplyDesk sends this handle to the Bluesky public API. Only public, original posts from this author are eligible."
        : "Local SearXNG forwards this search to " +
          engine +
          ". Keep private details out." +
          (domain ? " Results depend on web indexing." : "");
      find(".listening-query").textContent =
        (domain ? "site:" + domain + " " : "") +
        (fields.query.value.trim() ||
          (author ? "Your public handle" : "Your public topic"));
      fields.authorized.checked = false;
    }
    function render() {
      const h = cfg.health;
      const capped = h.used >= h.limit;
      find(".listening-count").textContent =
        `${h.active} active · ${h.used} of ${h.limit} daily checks used${capped ? " · Checks resume at midnight UTC" : ""}${h.errors ? " · " + h.errors + " need attention" : ""}`;
      find("ul").innerHTML = cfg.watches.map((w) => watch(w, capped)).join("");
      notice.textContent = cfg.message;
    }
    preview();
    render();
    for (const input of [fields.platform, fields.query, fields.hours])
      input.oninput = preview;
    let busy = false;
    async function send(data) {
      if (busy || state?.brand?.id !== b.id) return;
      busy = true;
      host.setAttribute("aria-busy", "true");
      host
        .querySelectorAll("button,input,select")
        .forEach((el) => (el.disabled = true));
      notice.textContent =
        data?.action === "run" ? "Searching public results…" : "Checking…";
      try {
        cfg = await request(path, data);
        if (!host.isConnected || state?.brand?.id !== b.id) return;
        if (data?.action === "add") {
          form.reset();
          preview();
          find("details").open = false;
        }
        render();
        if (
          data?.action === "run" &&
          !cfg.watches.some((w) => w.id === data.id && w.errors)
        ) {
          await load(b.id);
          if (state?.brand?.id === b.id) toast(cfg.message);
        }
      } catch (e) {
        notice.textContent = e.message;
      } finally {
        busy = false;
        host.removeAttribute("aria-busy");
        host
          .querySelectorAll("button,input,select")
          .forEach((el) => (el.disabled = false));
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      e.stopPropagation();
      send({
        action: "add",
        platform: fields.platform.value,
        query: fields.query.value.trim(),
        hours: Number(fields.hours.value),
        authorized: fields.authorized.checked,
      });
    };
    host.onclick = (e) => {
      const control = e.target.closest("[data-listen]");
      if (!control) return;
      e.preventDefault();
      e.stopPropagation();
      const { listen: action, id } = control.dataset;
      if (
        action === "remove" &&
        !confirm("Remove this search? Existing inbox items will stay.")
      )
        return;
      send(action === "refresh" ? undefined : { action, id });
    };
  }
  return { mount };
})();
