/* The owner sees a combined queue. Each write names exactly one brand and revision. */
window.Today = (() => {
  const modes = ["Audience", "Sales", "Support"];
  const button = (cmd, label, cls = "") =>
    `<button type="button" class="${cls}" data-review="${cmd}">${label}</button>`;
  const signed = (n) => (n > 0 ? "+" : "") + n;
  const modeName = (g) => (g === "Audience" ? "Audience growth" : g);
  const unique = (arr) => [...new Set(arr.filter(Boolean))];
  const labels = (b) => unique(b.accounts.split("\n").map((v) => v.trim()));
  const actions = (a, v) =>
    `<button type="button" data-learn="${a}">${v}</button>`;
  let changed = () => false;
  let context = () => "";
  const quantity = (n, word, plural = word + "s") =>
    n + " " + (n === 1 ? word : plural);

  function leave() {
    return !changed() || confirm("Discard the unsaved review edits?");
  }
  window.addEventListener("beforeunload", (e) => {
    if (changed()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  function learning(m, voice) {
    return `<section class="panel learn">
      <div class="spread"><h3>Learning ${m.paused ? "paused" : "from your reviews"}</h3>
      <div class="row">${m.paused ? actions("resume", "Resume learning") : actions("pause", "Pause learning")}
      ${m.can_restore ? actions("restore", "Undo reset") : ""}${m.samples || Object.values(m.counts).some(Boolean) ? actions("reset", "Reset learning") : ""}</div></div>
      <p>${quantity(m.samples, "rated conversation")} · ${quantity(m.approvals, "approval")} · ${m.outcomes} with results</p>
      ${
        m.paused
          ? "<p>Feedback is still saved. Ranking and drafting ignore learned preferences.</p>"
          : `<p>${voice.examples ? `${quantity(voice.examples, "usable writing example")} · ${voice.edited} edited · Median length of ${voice.median_words} words` : "Edit and approve drafts to teach this brand your voice."}</p>
      ${m.guidance ? `<p class="quote">${esc(m.guidance)}</p>` : ""}
      ${
        m.weights.length
          ? `<div class="learn-weights">${m.weights
              .slice(0, 6)
              .map(
                (w) =>
                  `<span>${esc(w.name)} <b>${signed(w.points)}</b> · ${w.samples} reviews</span>`,
              )
              .join("")}</div>`
          : ""
      }`
      }
      <details><summary>How learning works</summary>
      <p>Each topic or platform needs ${m.minimum} reviews to affect ranking. Newer reviews carry more weight. The combined change stays within ${m.limit} points. Accepted edits, responses, conversions and won leads count. Skipping gives no feedback.</p>
      <p>Repeated writing feedback guides new drafts. Up to three writing examples from this brand help set the tone. You always decide what to approve.</p>
      ${Object.entries(m.counts)
        .map(
          ([k, n]) =>
            `<div class="spread"><span>${esc(k)}</span><b>${n}</b></div>`,
        )
        .join("")}</details>
    </section>`;
  }

  function bindLearning(host, b) {
    host.addEventListener("click", async (e) => {
      const control = e.target.closest("[data-learn]");
      if (!control) return;
      const action = control.dataset.learn;
      if (
        action === "reset" &&
        !confirm(
          "Start learning again for this brand? Your history stays saved and you can undo the last reset.",
        )
      )
        return;
      const panel = control.closest(".learn");
      panel.inert = true;
      try {
        await request("brands/" + b.id + "/learning", { action });
        const data = await request("brands/" + b.id);
        if (!panel.isConnected || state?.brand.id !== b.id) return;
        state = data;
        panel.outerHTML = learning(data.adaptation, data.learning);
        toast("Learning updated for " + b.name);
      } catch (err) {
        toast(err.message);
      } finally {
        panel.inert = false;
      }
    });
  }

  function goals(b) {
    return `<section class="panel goals"><h3>Engagement goals</h3>
    <p>Audience prioritizes expertise and creators. Sales looks for people choosing what to buy. Support puts problems and questions first.</p>
    <div class="grid">${select("goal", "Brand goal", modes, b.goal || "Sales")}
    ${labels(b)
      .map(
        (a) =>
          `<label>${esc(a)}<select data-goal-account="${esc(a)}">${["Use brand goal", ...modes].map((v) => option(v, b.goals?.[a] || "Use brand goal")).join("")}</select></label>`,
      )
      .join("")}</div></section>`;
  }

  function relationships(i, items) {
    const key = (x) => x.author.trim().toLowerCase().replace(/^@/, "");
    if (!key(i)) return "";
    const others = items
      .filter(
        (x) =>
          x.platform === i.platform &&
          x.id !== i.id &&
          !x.blocked &&
          key(i) === key(x),
      )
      .sort((a, b) => b.created - a.created);
    if (!others.length) return "";
    return `<details><summary>${others.length} other conversation${others.length === 1 ? "" : "s"} with ${esc(i.author)} on ${esc(i.platform)}</summary>
      ${others
        .slice(0, 5)
        .map(
          (x) =>
            `<p><b>${x.stage} · ${x.lead}</b> · ${new Date(x.created * 1000).toLocaleDateString()}</p><div>${esc(x.text.slice(0, 250))}</div>${x.notes ? `<p>${esc(x.notes.slice(0, 200))}</p>` : ""}`,
        )
        .join("")}
    </details>`;
  }
  function prospects(items) {
    const open = items.filter(
      (i) =>
        i.high_intent &&
        !i.blocked &&
        ["Draft", "New"].includes(i.stage) &&
        i.lead === "Unqualified" &&
        i.feedback !== "Irrelevant" &&
        !i.original_post,
    );
    if (!open.length) return "";
    return `<section class="panel"><h3>Potential leads · ${open.length}</h3><p>Recent buying signals. Review before adding to your pipeline.</p>${open
      .slice(0, 4)
      .map((i) =>
        btn(
          "item" + i.id,
          `<small>${esc(i.platform)} · ${esc(i.tags.join(" · "))}</small><div>${esc(i.text.slice(0, 180))}</div>`,
          "alt",
        ),
      )
      .join("")}</section>`;
  }

  async function plan(host, b) {
    const path = "brands/" + b.id + "/plan";
    let ideas;
    try {
      ({ ideas } = await request(path));
    } catch (e) {
      host.textContent = e.message;
      return;
    }
    if (!host.isConnected) return;
    const available = platforms.filter(
      (v) => !["Hacker News", "Stack Overflow"].includes(v),
    );
    const first =
      labels(b)
        .map(platformFor)
        .find((p) => available.includes(p)) || "X";
    host.innerHTML = `<section class="panel plan"><h3>Plan an original post</h3>
      <p>${ideas.length ? "Choose a topic for the next seven days. The counts come from questions and problems in this brand’s inbox over the past month." : "Add topics in Brand profile or write your own brief below."}</p>
      <div class="ideas">${ideas.map((v, n) => `<button type="button" aria-pressed="${n === 0}" data-idea="${n}"><small>${new Date(v.date + "T12:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} · ${v.questions} question${v.questions === 1 ? "" : "s"}</small>${esc(v.brief)}</button>`).join("")}</div>
      <details ${ideas.length ? "" : "open"}><summary>Customize and draft</summary>
      <label>Post brief<textarea maxlength="500" name="brief">${esc(ideas[0]?.brief || "")}</textarea></label>
      <div class="plan-controls">${field("date", "Plan date", ideas[0]?.date || new Date().toLocaleDateString("sv-SE"), "date")}
      ${select("platform", "Platform", available, first)}<div class="plan-account">${accounts(first)}</div></div>
      <div class="row"><button class="primary" type="button" data-compose>Draft post</button><small>Saved for review. Nothing is scheduled.</small></div>
      </details></section>`;
    const el = (s) => host.querySelector(s),
      fieldEl = (n) => el("[name=" + n + "]");
    const platform = fieldEl("platform");
    function refreshAccounts() {
      const options = labels(b).filter(
        (v) => platformFor(v) === platform.value,
      );
      el(".plan-account").innerHTML = accounts(
        platform.value,
        options.length === 1 ? options[0] : "",
      );
    }
    refreshAccounts();
    platform.onchange = refreshAccounts;
    host.onclick = async (e) => {
      const idea = e.target.closest("[data-idea]");
      if (idea) {
        const v = ideas[Number(idea.dataset.idea)];
        host
          .querySelectorAll("[data-idea]")
          .forEach((x) => x.setAttribute("aria-pressed", x === idea));
        fieldEl("brief").value = v.brief;
        fieldEl("date").value = v.date;
        el("details").open = true;
      }
      const compose = e.target.closest("[data-compose]");
      if (!compose) return;
      host.inert = true;
      compose.textContent = "Drafting…";
      try {
        const data = Object.fromEntries(
          ["date", "brief", "platform", "account"].map((n) => [
            n,
            fieldEl(n).value,
          ]),
        );
        const consent = await DraftAI.consent(b.id);
        if (!consent || !host.isConnected) return;
        const result = await request(path, {
          ...data,
          ...consent,
          action: "draft",
        });
        if (!host.isConnected || state?.brand.id !== b.id) return;
        await load(b.id);
        const row = state?.items.find((i) => i.id === result.id);
        if (row && page === 4 && !dialog.open) detail(row);
      } catch (err) {
        toast(err.message);
      } finally {
        compose.textContent = "Draft post";
        host.inert = false;
      }
    };
  }

  function age(i) {
    if (i.unknown_time) return "Date unknown";
    const mins = Math.max(0, Math.floor((Date.now() / 1000 - i.created) / 60));
    return mins < 1
      ? "Just now"
      : mins < 60
        ? mins + " min ago"
        : mins < 1440
          ? Math.floor(mins / 60) + " hr ago"
          : Math.floor(mins / 1440) + " d ago";
  }
  function editor(i, alternatives) {
    const suggested = i.accounts.includes(i.account)
      ? i.account
      : !i.account && i.accounts.length === 1
        ? i.accounts[0]
        : "";
    const goal = i.goals[suggested] || i.default_goal;
    const label = i.original_post ? "Post" : "Reply";
    return `<section class="td-editor" aria-label="Review conversation">
      <div class="spread td-source"><b>${esc(i.brand_name)} · ${esc(i.platform)}</b>
      ${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noreferrer">View source ↗</a>` : ""}</div>
      <small>${esc([i.author, i.source, age(i)].filter(Boolean).join(" · "))}</small>
      ${alternatives.length ? `<div class="td-matches"><small>Also matched</small>${alternatives.map((other) => `<button type="button" class="td-text" data-switch="${other.brand}" data-id="${other.id}">${esc(other.brand_name)} →</button>`).join("")}</div>` : ""}
      <p class="td-quote">${esc(i.text)}</p>
      <div class="td-signals">${esc(i.tags.join(" · "))}</div>
      ${
        i.original_post
          ? `<small>Planned for ${esc(i.date || "a future date")}</small>`
          : `<details class="td-reasons"><summary>Score ${i.score}/100 ${i.adjustment ? " · " + signed(i.adjustment) + " from reviews" : ""}</summary>
      <p>${esc(i.reasons.join(" · ") || "No strong topic matches yet.")}</p></details>`
      }
      <div class="td-identity">
      ${
        i.accounts.length
          ? `<label>${label} as<select id="td-account"><option value="">Choose account</option>${i.accounts.map((v) => option(v, suggested)).join("")}</select></label>`
          : `<div><b>${esc(i.brand_name)}</b><small>No account assigned</small></div>`
      }
      <span id="td-goal">${modeName(goal)}</span></div>
      <div class="spread td-draft-bar"><label for="td-copy">${label} draft</label>
      ${
        i.manual_only
          ? `<small>Human writing only</small>`
          : button(
              "generate",
              i.draft ? "Draft again" : "Draft with AI",
              "td-text",
            )
      }</div>
      <textarea id="td-copy" maxlength="16000" rows="4" placeholder="Write your ${label.toLowerCase()} here…">${esc(i.draft)}</textarea>
      <div class="spread td-under"><div class="row">${i.alternatives.map((v, n) => button("alt" + n, "Version " + (n + 1), "td-text")).join("")}
      ${button("save", "Save draft", "td-text")}</div>
      <small id="td-length">${i.draft.length} characters</small></div>
      <div class="td-controls">${button("skip", "Skip")}
      ${!i.original_post && i.lead === "Unqualified" ? button("lead", "Add lead") : ""}
      ${button("approve", icon("M5 12l5 5L20 6") + "Approve &amp; next", "primary")}</div>
      <div class="spread td-secondary"><small>Approval saves locally. Nothing is sent.</small>
      ${button("detail", "Open details", "td-text")}</div>
      ${
        i.original_post
          ? ""
          : `<details class="td-feedback" ${i.feedback ? "open" : ""}><summary>${i.feedback ? "Feedback · " + esc(i.feedback) : "Give feedback"}</summary>
      <p>Teach this brand what works. Marking a conversation irrelevant also archives it.</p>
      <div class="row">${["Useful", "Too generic", "Too promotional", "Wrong voice", "Too long", "Irrelevant", ...(i.feedback ? ["Clear feedback"] : [])].map((v) => button("rate", v, i.feedback === v ? "active" : "")).join("")}</div></details>`
      }
    </section>`;
  }

  async function mount(host) {
    let queue,
      scope = "",
      mode = "All",
      chosen = "",
      undo,
      reviewed = 0,
      busy = false;
    const el = (s) => host.querySelector(s);
    host.innerHTML = '<p role="status">Loading your review queue…</p>';
    const dirty = () =>
      !!host.isConnected &&
      !!el("#td-copy") &&
      el("#td-copy").value !== el("#td-copy").defaultValue;
    changed = dirty;
    const variants = (i) => [i, ...Object.values(i.other_matches || {})];
    const current = () =>
      queue?.items.flatMap(variants).find((i) => i.id === chosen);
    context = () => scope || current()?.brand || state.brand.id;
    const selector = $("#brand");
    selector.insertAdjacentHTML(
      "afterbegin",
      `<option value="">All brands (${brands.length})</option>`,
    );
    selector.value = "";
    selector.disabled = true;
    selector.setAttribute("aria-label", "Filter by brand");
    selector.onchange = (e) => {
      e.stopPropagation();
      if (!leave()) {
        selector.value = scope;
        return;
      }
      scope = selector.value;
      chosen = "";
      mode = "All";
      if (queue) draw();
    };
    function draw() {
      if (!host.isConnected) return;
      selector.disabled = false;
      const all = scope
        ? queue.items.flatMap(variants).filter((i) => i.brand === scope)
        : queue.items;
      const visible = all.filter((i) => mode === "All" || i.goal === mode);
      const row = visible.find((i) => i.id === chosen) || visible[0];
      chosen = row?.id;
      DraftAI.header();
      const alternatives = row
        ? variants(
            queue.items.find((i) => variants(i).some((v) => v.id === row.id)),
          ).filter((i) => i.id !== row.id)
        : [];
      const health = scope
        ? queue.brands.find((b) => b.id === scope)?.health || {}
        : queue.listening;
      const errorBrand = queue.brands.find(
        (b) => (!scope || b.id === scope) && b.health.errors,
      );
      const count = visible.length;
      const drafts = all.filter((i) => i.stage === "Draft").length;
      const goals = all.filter((i) => i.priority).length;
      const connections = queue.brands
        .filter((b) => !scope || b.id === scope)
        .reduce((n, b) => n + b.account_count, 0);
      const total = reviewed + queue.items.length;
      host.innerHTML = `<section class="panel td">
      <div class="spread td-head">
        <div><h2>${all.length} to review</h2><p>${quantity(drafts, "draft")} ready · ${quantity(goals, "goal match", "goal matches")}</p></div>
        <small>${scope ? esc(queue.brands.find((b) => b.id === scope)?.name) : quantity(queue.brands.length, "brand")} · ${quantity(connections, "account")}</small>
      </div>
      ${total ? `<div class="row td-progress"><progress value="${reviewed}" max="${total}" aria-label="Review progress"></progress><small>${reviewed} of ${total} reviewed</small></div>` : ""}
      <div class="spread td-group"><div class="row td-tabs" role="group" aria-label="Filter by goal">
        ${["All", ...modes].map((v) => `<button type="button" aria-pressed="${mode === v}" data-mode="${v}">${v} <span>${v === "All" ? all.length : all.filter((i) => i.goal === v).length}</span></button>`).join("")}
      </div>${undo ? button("undo", "Undo skip", "td-text") : ""}</div>
      ${
        row
          ? `<div class="td-layout">
        <div class="td-list" aria-label="Review queue">
          ${visible
            .map(
              (
                i,
              ) => `<button type="button" data-pick="${i.id}" aria-current="${row.id === i.id}">
          <small>${esc([i.platform, i.brand_name].join(" · "))}</small>
          <b>${esc(i.text.slice(0, 160))}</b>
          <span>${i.original_post ? "Post draft" : `${i.stage === "Draft" ? "Draft" : i.priority ? "Goal match" : "New"} · ${i.score}/100`}</span></button>`,
            )
            .join("")}
        </div>
        <label class="td-mobile">Conversation<select id="td-pick">${visible.map((i, n) => `<option value="${i.id}" ${row.id === i.id ? "selected" : ""}>${n + 1}/${count} · ${esc(i.brand_name)} · ${esc(i.text.slice(0, 65))}</option>`).join("")}</select></label>
        ${editor(row, alternatives)}
      </div>`
          : `<div class="empty"><h3>${all.length ? "Nothing in this goal" : "You’re caught up"}</h3>
      <p>${all.length ? "Choose another goal to continue." : "Check public sources or add a conversation when you’re ready."}</p>
      ${all.length ? button("all", "Show all") : button("discovery", "Open discovery")}</div>`
      }
      <div class="spread td-foot"><small>${scope ? "One brand selected" : queue.duplicates ? queue.duplicates + " duplicate or already handled · See individual inboxes" : "Across all brands"}</small>
      <button type="button" class="td-text" data-review="discovery" data-destination="${errorBrand?.id || scope || state.brand.id}">${health.errors ? esc(errorBrand?.name) + " · " + health.errors + " searches need attention" : health.active ? health.active + " active searches" : "Set up listening"} →</button></div>
      </section>`;
      const active = el("[data-pick][aria-current=true]");
      if (
        active &&
        active.offsetTop + active.offsetHeight > active.parentNode.clientHeight
      )
        active.parentNode.scrollTop = active.offsetTop - 8;
      if (row) sync();
    }

    function sync() {
      const text = el("#td-copy").value;
      el("#td-length").textContent = text.length + " characters";
      el("[data-review=approve]").disabled = !text.trim();
      el("[data-review=save]").disabled =
        !text.trim() ||
        (!dirty() && (el("#td-account")?.value || "") === current().account);
      if (el("#td-account"))
        el("#td-goal").textContent = modeName(
          current().goals[el("#td-account").value] || current().default_goal,
        );
    }

    async function refresh() {
      queue = await request("today");
      draw();
    }

    async function go(id, dest, item) {
      if (!leave()) return;
      page = dest;
      await load(id);
      if (item && state?.brand.id === id && page === dest) {
        const row = state.items.find((i) => i.id === item);
        if (row) detail(row);
      }
    }

    host.onchange = (e) => {
      if (e.target.id === "td-pick") {
        if (!leave()) {
          e.target.value = chosen;
          return;
        }
        chosen = e.target.value;
        draw();
      } else if (e.target.id === "td-account") sync();
    };
    host.oninput = (e) => {
      if (e.target.id === "td-copy") sync();
    };

    async function handle(control) {
      const { mode: target, pick, review } = control.dataset;
      if (control.dataset.switch) {
        if (!leave()) return;
        scope = control.dataset.switch;
        selector.value = scope;
        mode = "All";
        chosen = control.dataset.id;
        draw();
        return;
      }
      if (target || pick || review === "all") {
        if (!leave()) return;
        if (pick) chosen = pick;
        else mode = target || "All";
        draw();
        return;
      }
      if (review === "discovery")
        return go(control.dataset.destination || scope || state.brand.id, 1);
      const row = current();
      if (review === "detail")
        return go(row.brand, row.original_post ? 4 : 0, row.id);
      if (review.startsWith("alt")) {
        if (!leave()) return;
        el("#td-copy").value = row.alternatives[Number(review.slice(3))];
        sync();
        return;
      }
      if (review === "undo") {
        if (!leave()) return;
        await request("brands/" + undo.brand + "/review", {
          action: "undo",
          item: undo.id,
          revision: undo.revision,
        });
        chosen = undo.id;
        undo = null;
        reviewed = Math.max(0, reviewed - 1);
        await refresh();
        return;
      }
      const path = "brands/" + row.brand;
      const account = el("#td-account")?.value || "";
      const draft = el("#td-copy").value;
      const payload = { item: row.id, revision: row.revision };
      if (review === "generate") {
        if (dirty()) throw Error("Save your edits before drafting again.");
        if (
          row.draft &&
          !confirm("Replace this saved draft with new alternatives?")
        )
          return;
        if (row.accounts.length > 1 && !account)
          throw Error("Choose an account first.");
        const consent = await DraftAI.consent(row.brand);
        if (!consent || !host.isConnected) return;
        if (account !== row.account) {
          const saved = await request(path + "/review", {
            ...payload,
            action: "save",
            account,
          });
          row.revision = payload.revision = saved.revision;
          row.account = account;
        }
        control.textContent = "Drafting…";
        try {
          await request(path + "/items/" + row.id + "/generate", {
            ...consent,
            revision: payload.revision,
            mode: row.original_post ? "Original post" : "Helpful",
          });
        } finally {
          control.textContent = row.draft ? "Draft again" : "Draft with AI";
        }
        await refresh();
        return;
      }
      if (review === "rate" && control.textContent !== "Irrelevant") {
        const reason =
          control.textContent === "Clear feedback" ? "" : control.textContent;
        await request(path + "/learning", {
          ...payload,
          action: "feedback",
          reason,
        });
        row.feedback = reason;
        el(".td-feedback summary").textContent = reason
          ? "Feedback · " + reason
          : "Give feedback";
        el(".td-feedback .row")
          .querySelectorAll("button")
          .forEach((b) =>
            b.classList.toggle("active", b.textContent === reason),
          );
        if (
          reason &&
          !el(".td-feedback .row").textContent.includes("Clear feedback")
        )
          el(".td-feedback .row").insertAdjacentHTML(
            "beforeend",
            button("rate", "Clear feedback"),
          );
        if (!reason) control.remove();
        toast(
          reason ? "Feedback saved for " + row.brand_name : "Feedback cleared",
        );
        return;
      }
      const action = review === "rate" ? "irrelevant" : review;
      if (["irrelevant", "skip"].includes(action) && !leave()) return;
      const saved = await request(path + "/review", {
        ...payload,
        action,
        account,
        draft,
      });
      if (action === "lead") {
        row.revision = saved.revision;
        row.lead = saved.lead;
        control.remove();
        toast("Added to " + row.brand_name + "’s pipeline");
        return;
      }
      if (["approve", "skip", "irrelevant"].includes(action)) {
        reviewed++;
        undo = action === "approve" ? null : saved;
        chosen = "";
      }
      await refresh();
      if (
        host.isConnected &&
        review !== "save" &&
        el(".td-source")?.getBoundingClientRect().top < 0
      )
        el(".td-source").scrollIntoView({ block: "start" });
      if (host.isConnected)
        toast(
          action === "approve"
            ? "Approved for " + row.brand_name + ". Nothing sent."
            : action === "save"
              ? "Draft saved"
              : action === "skip"
                ? "Skipped without feedback"
                : "Marked irrelevant",
        );
    }
    host.onclick = async (e) => {
      const control = e.target.closest(
        "[data-review],[data-mode],[data-pick],[data-switch]",
      );
      if (!control || busy) return;
      busy = true;
      host.inert = true;
      selector.disabled = true;
      try {
        await handle(control);
      } catch (err) {
        if (host.isConnected) toast(err.message);
      } finally {
        busy = false;
        host.inert = false;
        selector.disabled = false;
      }
    };
    try {
      await refresh();
    } catch (e) {
      selector.disabled = false;
      if (host.isConnected)
        host.innerHTML = `<p role="alert">${esc(e.message)}</p>${btn("refresh", "Try again")}`;
    }
  }
  return {
    mount,
    leave,
    context: () => context(),
    learning,
    bindLearning,
    goals,
    prospects,
    relationships,
    plan,
  };
})();
