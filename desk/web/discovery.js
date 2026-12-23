/* Every discovery action is bound to the brand that opened this page. */
window.Discovery = (() => {
  const labels = {
    "twitter-post-search": "X posts",
    "reddit-post-search": "Reddit posts",
    "linkedin-post-search": "LinkedIn posts",
    "youtube-comments-scraper": "YouTube comments",
    "youtube-search-full": "YouTube videos",
  };
  function shellView() {
    return '<section id="discovery" class="panel">Checking sources…</section>';
  }
  function runHistory(runs) {
    const rows = runs
      .map(
        (r) =>
          `<li><div><b>${esc(r.source)}</b><small>${new Date(r.at * 1000).toLocaleString()}</small></div><div>${esc(r.status)}<small>${r.added} added ${r.credits ? " · " + r.credits + " credits reserved" : ""}</small></div></li>`,
      )
      .join("");
    return rows
      ? `<details><summary>Recent activity · ${runs.length}</summary><ul class="runlog">${rows}</ul></details>`
      : "";
  }
  async function mount(b) {
    const host = $("#discovery"),
      path = "brands/" + b.id + "/discovery";
    let cfg;
    try {
      cfg = await request(path);
    } catch (e) {
      host.textContent = e.message;
      return;
    }
    if (!host.isConnected || state.brand.id !== b.id) return;
    host.innerHTML = `
    <div class="spread"><div><small>PUBLIC FEEDS</small>
    <h2>${b.recurring ? "Checking hourly" : "On demand"}</h2></div>
    <div class="row">${btn("page6", "Edit sources")}${btn("scan", "Check feeds", "primary")}</div></div>
    <p>${esc([b.keywords, b.competitors].filter(Boolean).join(" · ") || "Set keywords or competitors in Brand profile")}</p>
    <details><summary>Ask HN and ${b.feeds.split("\n").filter(Boolean).length} configured feeds</summary>
    <p>25 recent Ask HN headlines · Human writing only</p>
    <p>YouTube &amp; Substack headlines · Experimental</p><p>YouTube Data API · ${cfg.youtube ? "Selected public videos only" : "Disabled"}</p>
    <p class="quote">${esc(b.feeds || "No additional feeds configured")}</p></details>
    <hr>
    <div class="spread"><div><small>SCRAPIER</small><h2>Social conversations</h2></div>${btn("discover-file", "Import JSON", "primary")}</div>
    <p>X, Reddit and LinkedIn posts, YouTube videos and comments. Only use sources you’re authorized to process.</p>
    <div class="source-grid">
    <div><h3>Saved exports</h3><p>${cfg.watch ? "Checking local folder hourly" : "Manual import · No credits"}</p>
    ${btn("discover-watch", cfg.watch ? "Manage folder" : "Set up folder")}${cfg.watch ? btn("discover-scan", "Check folder") : ""}</div>
    <div><h3>Live search</h3><p>${cfg.allowed.length ? "One approved page per search" : "Disabled · No automatic purchases"}</p>
    ${btn("discover-live", cfg.allowed.length ? "Plan a search" : "View requirements")}</div>
    </div>
    <hr>
    <div class="spread"><div><h3>Local draft preparation</h3><p>${cfg.auto && cfg.cloud ? "Paused · Choose Basalt or Ollama to resume automatic drafting" : cfg.auto ? "Up to " + cfg.auto + (cfg.auto === 1 ? " goal-matched conversation" : " goal-matched conversations") + " per UTC day" : "Off · Draft replies manually"}</p></div>${btn("discover-auto", "Set draft limit")}</div>
    ${runHistory(cfg.runs)}`;
    host.onclick = (e) => {
      const button = e.target.closest("[data-act^=discover-]");
      if (!button) return;
      e.stopPropagation();
      open(button.dataset.act.slice(9), cfg, b, path);
    };
  }
  function picker(choices) {
    return `<label>Source<select id="pick">${choices.map((slug) => `<option value="${esc(slug)}">${esc(labels[slug])}</option>`).join("")}</select></label>`;
  }
  function open(mode, cfg, b, path) {
    const available = Object.keys(cfg.sources);
    const titles = {
      file: "Import saved results",
      watch: "Hourly file import",
      scan: "Check import folder",
      auto: "Prepare local drafts",
      live: "Scrapier live search",
    };
    const live = mode === "live";
    let content = "";
    if (mode === "watch") {
      content = `<p>One authorized JSON page per file. ReplyDesk checks for changes every hour and skips duplicate URLs and brand exclusions. Files stay on this PC.</p>
    <p class="quote">ReplyDeskData/incoming/${b.id}/</p>
    <p>Use these file names</p>${available.map((v) => `<p><code>${esc(v)}.json</code></p>`).join("")}
    <p>Files dropped here will be imported automatically. Protect this folder and remove sensitive raw exports when finished.</p>
    <button id="submit-plan" class="primary">${cfg.watch ? "Stop watching" : "Enable hourly import"}</button>`;
    } else if (mode === "scan") {
      content =
        '<p>Import changed files from this brand’s authorized folder. No network request.</p><button id="submit-plan" class="primary">Import changed files</button>';
    } else if (mode === "auto") {
      content = `<p>Once per hour, prepare two local alternatives for the highest-ranked eligible new conversation. Only fresh matches for an account goal qualify. Sales looks for buying signals, Audience for useful discussions and Support for problems or questions. Each attempt counts toward the daily limit.</p>
    <p>Only Basalt and Ollama run automatically. Choosing Codex or Claude pauses preparation. No approvals, exports or messages. Set zero to turn this off.</p>
    <label>Maximum attempts per UTC day<input id="draft-limit" type="number" min="0" max="24" step="1" value="${cfg.auto}"></label>
    <button id="submit-plan" class="primary">Save draft limit</button>`;
    } else if (live) {
      content = `<p>${cfg.used} of ${cfg.limit} daily workspace credits reserved · Resets at 00:00 UTC</p>
    <p>Catalog estimates per page, including empty results</p>
    ${available.map((v) => `<div class="spread"><b>${esc(labels[v])}</b><span>${cfg.sources[v]} credits</span></div>`).join("")}
    ${cfg.allowed.length ? picker(cfg.allowed) + '<label>Public topic or 11-character video ID for comments<input id="query" maxlength="180"></label><p>Your exact input goes to Scrapier on confirmation. X can take several minutes. No follow-up pages are fetched.</p><button id="submit-plan" class="primary">Review cost</button>' : '<p class="quote">Disabled. A server-side REST key, an approved source list and a daily cap are required. See docs/DISCOVERY.md. The ChatGPT connector does not share its credentials.</p>'}`;
    } else {
      content =
        picker(available) +
        `<p>Import a complete REST or MCP result page. Author profiles and contact fields are discarded. Text may still contain personal details.</p>
    <label>JSON file<input type="file" id="json-file" accept=".json,application/json"></label>
    <label>Or paste JSON<textarea id="json-text" maxlength="800000"></textarea></label>
    <button id="submit-plan" class="primary">Preview import</button>`;
    }
    modal(
      titles[mode],
      `<p><b>${esc(b.name)}</b></p><section id="source-settings">${content}</section><section id="source-preview"></section>`,
    );
    const settings = $("#source-settings"),
      submit = $("#submit-plan"),
      review = $("#source-preview");
    if (!submit) return;
    const valid = () =>
      dialog.open && settings.isConnected && state.brand.id === b.id;
    async function complete(message) {
      if (!valid()) return;
      dialog.close();
      await load(b.id);
      toast(message);
    }
    function task(button, fn) {
      button.type = "button";
      button.onclick = async () => {
        button.disabled = true;
        try {
          await fn();
        } catch (e) {
          if (valid()) {
            $("#notice").textContent = e.message;
            if (button !== submit) {
              settings.inert = false;
              review.replaceChildren();
            }
          }
        } finally {
          button.disabled = false;
        }
      };
    }
    task(submit, async () => {
      $("#notice").textContent = "";
      if (["watch", "auto", "scan"].includes(mode)) {
        const data =
          mode === "auto"
            ? { action: "drafts", per_day: $("#draft-limit").valueAsNumber }
            : mode === "watch"
              ? { action: "watch", enabled: !cfg.watch }
              : { action: "scan" };
        await request(path, data);
        return complete(
          mode === "scan"
            ? "Folder checked. See Recent activity."
            : "Settings saved",
        );
      }
      const source = $("#pick").value;
      let payload;
      if (live) {
        payload = { action: "quote", source, term: $("#query").value };
      } else {
        const file = $("#json-file").files[0];
        if (file && file.size > 800000)
          throw Error(
            "Choose a page smaller than 800 KB or use hourly import.",
          );
        const raw = file ? await file.text() : $("#json-text").value;
        if (!valid()) return;
        try {
          payload = { action: "preview", source, page: JSON.parse(raw.trim()) };
        } catch {
          throw Error("Choose a complete JSON response");
        }
      }
      const r = await request(path, payload);
      if (!valid()) return;
      if (!live && !r.count) {
        $("#notice").textContent =
          "No new conversations · " + r.skipped + " skipped";
        return;
      }
      settings.inert = true;
      review.innerHTML = live
        ? `<h3>${esc(labels[r.source])} · ${r.credits} credits</h3><p class="quote">${esc(r.term)}</p><p>One page. This will use credits even if the page is empty. Failed or uncertain runs retain their budget reservation.</p>`
        : `<h3>${r.count} ready · ${r.skipped} skipped</h3>${r.samples.map((t) => `<p class="quote">${esc(t)}</p>`).join("")}${r.more ? "<p>More pages exist. Only this page will be imported.</p>" : ""}`;
      review.insertAdjacentHTML(
        "beforeend",
        `<label class="row"><input type="checkbox" id="source-consent">I’m authorized to use these public results for this brand.</label>
      <button id="commit-import" class="primary">${live ? "Spend " + r.credits + " credits and import" : "Import " + r.count + " conversations"}</button>`,
      );
      const commit = $("#commit-import");
      commit.disabled = true;
      $("#source-consent").onchange = (e) =>
        (commit.disabled = !e.target.checked);
      task(commit, async () => {
        if (!valid() || !$("#source-consent").checked) return;
        $("#notice").textContent = live
          ? "Fetching one page. Do not retry until confirmed."
          : "Importing…";
        const result = await request(path, {
          action: live ? "search" : "import",
          confirm: r.confirm,
          authorized: true,
        });
        await complete(
          result.added +
            (result.added === 1
              ? " conversation added"
              : " conversations added") +
            (result.more ? " · More results available" : ""),
        );
      });
      commit.scrollIntoView({ block: "nearest" });
    });
  }
  return { shellView, mount };
})();
