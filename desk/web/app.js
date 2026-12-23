const $ = (s) => document.querySelector(s),
  shell = $("#shell"),
  dialog = $("dialog");

const pages = [
  "Inbox",
  "Discovery",
  "Pipeline",
  "Drafts",
  "Calendar",
  "Analytics",
  "Brand profile",
  "Services",
];

const paths = [
  "M3 14l3-10h12l3 10v6H3z M3 14h5l2 3h4l2-3h5",
  "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M16 8l-3 5-5 3 3-5z",
  "M4 5v14M12 5v9M20 5v5",
  "M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4",
  "M3 6h18v15H3z M3 10h18 M8 3v5 M16 3v5",
  "M4 20V10 M12 20V4 M20 20v-7",
  "M3 5h18v14H3z M7 10h4 M7 14h10",
  "M2 12h5l3-8 4 16 3-8h5",
];

const icon = (p) =>
  `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${p}"/></svg>`;

const logo = `<strong class="logo">${icon("M3 4h18v13H10l-6 4v-4H3z M8 9h8 M8 12h5")}ReplyDesk</strong>`;

const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const btn = (a, t, c = "") =>
  `<button type="button" class="${c}" data-act="${a}">${t}</button>`;

const option = (v, x) =>
  `<option ${v === x ? "selected" : ""}>${esc(v)}</option>`;

const select = (key, label, values, x) =>
  `<label>${label}<select name="${key}">${values.map((v) => option(v, x)).join("")}</select></label>`;

function field(k, l, v = "", type = "text", ph = "") {
  const a = `name="${k}" placeholder="${esc(ph)}" maxlength="16000" ${["name", "text", "key"].includes(k) ? "required" : ""}`;

  return `<label>${l}${type === "area" ? `<textarea ${a}>${esc(v)}</textarea>` : `<input ${a} type="${type}" value="${esc(v)}" ${type === "number" ? 'min="0" step="any"' : ""}>`}</label>`;
}

let token = sessionStorage.keyValue || "",
  brands = [],
  state,
  service = {},
  page = 0,
  timer,
  current,
  generation = 0;

history.replaceState(null, "", "/");

document.documentElement.dataset.theme = localStorage.theme || "light";

function toast(t) {
  const el = dialog.open ? $("#notice") : $("#toast");

  el.textContent = t;

  clearTimeout(timer);

  timer = setTimeout(() => (el.textContent = ""), 6000);
}

async function request(path, data) {
  const r = await fetch("/api/" + path, {
    method: data ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  const res = await r.json();

  if (!r.ok) throw Error(res.error || "Request refused");

  return res;
}

const base = () => "brands/" + state.brand.id;

function login() {
  shell.innerHTML = `<section class="center panel">${logo}<h1>Unlock workspace</h1><p>Use the key in ReplyDeskData/access.txt on your PC.</p><form id="login">${field("key", "Workspace key", "", "password")}<button class="primary">Unlock</button></form></section>`;
}

async function load(id) {
  const g = ++generation;

  const list = await request("brands");

  const key = list.some((x) => x.id === id) ? id : list[0]?.id;

  const next = key ? await request("brands/" + key) : null;

  if (g !== generation) return;

  brands = list;
  state = next;
  sessionStorage.keyValue = token;

  render();
}

function render() {
  const b = state?.brand;

  shell.innerHTML = `<aside>${logo}<div class="row"><select id="brand" aria-label="Active brand">${brands.map((x) => `<option value="${x.id}" ${x.id === b?.id ? "selected" : ""}>${esc(x.name)}</option>`).join("") || "<option>No brands</option>"}</select>${btn("new", "＋", "square")}</div>

 <nav>${pages.map((t, i) => `${i === 6 ? "<small>WORKSPACE</small>" : ""}${btn("page" + i, icon(paths[i]) + t, i === page ? "active" : "")}`).join("")}</nav>

 <footer><span class="dot"></span> Local ${btn("refresh", "Refresh")} ${btn("lock", "Lock")}</footer></aside>

 <main><header><div><small>${esc(b?.name || "Workspace")} &nbsp; / &nbsp; ${pages[page]}</small><h1>${b || page === 7 ? pages[page] : "Welcome to ReplyDesk"}</h1></div><div class="row">${btn("theme", document.documentElement.dataset.theme === "dark" ? "☀ Light" : "☾ Dark")}${b ? btn("add", "＋ Conversation", "primary") : ""}</div></header>

 <article></article></main>`;

  const a = $("article");

  if (page === 7) return services();

  if (!b) {
    a.innerHTML = `<section class="welcome panel"><div><small>GET STARTED</small><h2>Create your first brand</h2><p>Give your assistant a voice, a set of facts and a list of topics to watch. Each brand has its own inbox and drafting history.</p>${btn("new", "＋ Create brand", "primary")}</div><div class="art"><div>✦ &nbsp; What would you recommend?</div><div>↳ &nbsp; Start with your audience.</div></div></section>`;
    return;
  }

  if (page === 6) {
    a.innerHTML = voiceSummary(state.learning) + profile(b);
    return;
  }

  if (page === 5) {
    a.innerHTML = analytics();
    return;
  }

  const intro = [
    dailyReview(state),
    Discovery.shellView(),

    "<p>Qualify leads in a conversation and record follow-ups here.</p>",

    "<p>Review and edit replies before copying them. Approval never sends a message.</p>",

    "<p>Planned replies and follow-ups by date. Nothing posts automatically.</p>",
  ][page];

  a.innerHTML =
    intro +
    `<div class="tools"><input type="search" id="search" placeholder="Search conversations…" aria-label="Search"><select id="filter" aria-label="Filter">${(page === 2 ? ["All leads", "Active", "Lead", "Contacted", "Won", "Lost"] : page === 3 ? ["All drafts", "Needs review", "Draft", "Approved"] : page === 1 ? ["All matches", "High intent"] : ["All stages", ...(page === 4 ? ["Due"] : ["High intent"]), "New", "Draft", "Approved", "Published", "Archived"]).map((v) => option(v)).join("")}</select></div><section id="list"></section>`;

  if (page === 1) Discovery.mount(b);
  $("#search").oninput = list;
  $("#filter").onchange = list;
  list();
}

function list() {
  const q = $("#search").value.toLowerCase(),
    f = $("#filter").value;

  let rows = state.items.filter(
    (i) =>
      [i.text, i.platform, i.author, i.topic, i.account, i.draft, ...i.tags]
        .join(" ")
        .toLowerCase()
        .includes(q) &&
      (f.startsWith("All ") ||
        (f === "Active" && ["Lead", "Contacted"].includes(i.lead)) ||
        (f === "Due" && dueForReview(i)) ||
        (f === "Needs review" && i.stage === "Draft" && !i.blocked) ||
        (f === "High intent" && i.high_intent && i.stage === "New") ||
        f === i[page === 2 ? "lead" : "stage"]),
  );

  rows = rows.filter(
    (i) =>
      [
        f === "All stages" ? i.stage !== "Archived" : true,
        !i.blocked && i.stage === "New",
        i.lead !== "Unqualified",
        ["Draft", "Approved"].includes(i.stage),
        !!i.date,
      ][page],
  );

  if (page === 4) rows.sort((a, b) => a.date.localeCompare(b.date));

  $("#list").innerHTML =
    rows
      .map((i) =>
        btn(
          "item" + i.id,
          `<span class="score ${i.score >= 60 ? "high" : ""}">${i.score}</span><div class="copy"><small>${esc([page === 4 ? i.date : "", i.platform, i.author, i.account].filter(Boolean).join("  ·  "))}</small><b>${esc(page === 3 ? i.draft : i.text)}</b><span>${esc(i.tags.join(" · "))} &nbsp; / &nbsp; ${esc(i.topic)}</span></div><span class="badge">${i.blocked ? "Excluded" : page === 2 ? i.lead : i.high_intent && i.stage === "New" ? "High intent" : i.stage}</span>`,
          "item",
        ),
      )
      .join("") ||
    `<div class="empty panel">${icon(paths[page])}<h3>No matching conversations</h3>${btn("add", "Add a conversation")}</div>`;
}

const sections = [
  [
    "Identity",
    "name",
    "Brand name",
    "website",
    "Website",
    "description",
    "Business description",
    "products",
    "Products, services and offers",
    "audience",
    "Audience and ideal customer",
  ],

  [
    "Voice & knowledge",
    "style",
    "Style and personality",
    "examples",
    "Example replies",
    "knowledge",
    "Knowledge and FAQs · one fact per line",
    "languages",
    "Languages and communication preferences",
    "cta",
    "Calls to action and promotional guidelines",
    "exclusions",
    "Sensitive topics and exclusions · comma separated",
  ],

  [
    "Listening & accounts",
    "keywords",
    "Keywords · comma separated",
    "competitors",
    "Competitors · comma separated",
    "creators",
    "Target creators · comma separated",
    "accounts",
    "Account mappings · one per line, e.g. X @sample or LinkedIn @sample",
    "feeds",
    "Permitted feeds · one per line: youtube:CHANNEL_ID, substack:publication, youtube-comments:VIDEO_ID",
  ],
];

function profile(b) {
  return `<form id="profile">${sections.map(([title, ...pairs]) => `<section class="panel"><h3>${title}</h3>${pairs.map((k, i) => (i % 2 ? "" : field(k, pairs[i + 1], b[k], ["name", "website", "keywords", "creators", "competitors"].includes(k) ? "text" : "area"))).join("")}</section>`).join("")}<label class="row"><input type="checkbox" name="recurring" ${b.recurring ? "checked" : ""}> Check Ask HN and configured feeds hourly</label><button class="primary">Save brand</button></form>`;
}

function modal(title, html) {
  dialog.innerHTML = `<div class="spread"><h2>${title}</h2>${btn("close", "Close")}</div>${html}<div id="notice" role="status"></div>`;

  dialog.showModal();
  dialog.scrollTop = 0;
}

const platforms = [
  "X",
  "Instagram",
  "Facebook",
  "Facebook Pages",
  "Threads",
  "Reddit",
  "YouTube",
  "YouTube Studio",
  "LinkedIn",
  "TikTok",
  "Pinterest",
  "Product Hunt",
  "Hacker News",
  "Substack",
  "Bluesky",
  "Other",
];

const accounts = (x) =>
  select(
    "account",
    "Account",
    [
      ...new Set([
        "",
        ...state.brand.accounts.split("\n").map((s) => s.trim()),
        x || "",
      ]),
    ],
    x,
  );

const metrics = [
  "engagement",
  "responses",
  "visits",
  "conversions",
  "revenue",
  "ai_cost",
  "api_cost",
];

function detail(i) {
  current = i;

  const hn =
    i.platform === "Hacker News" || i.url.includes("news.ycombinator.com");

  modal(
    esc(i.platform) + " · " + i.score + "/100",
    `<p class="quote">${esc(i.text)}</p>${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noreferrer">View source ↗</a>` : ""}

 <p><small>${esc(i.source || "Local inbox")} / ${i.unknown_time ? "Imported" : "Recorded"} ${new Date(i.created * 1000).toLocaleString()}</small></p>
 <p>${esc(i.reasons.join(" / "))}</p><details><summary>Score breakdown</summary><p>${Object.entries(
   i.factors,
 )
   .map(([k, v]) => k + " +" + v)
   .join(" · ")}</p></details>

 <form id="edit">${i.blocked ? "<p>Excluded by brand rules</p>" : hn ? "<p>Hacker News requires human writing.</p>" : ["New", "Draft"].includes(i.stage) ? `<div class="row">${select("mode", "Reply goal", ["Educational", "Personal branding", "Authority", "Conversational", "Support", "Product recommendation", "Qualify lead", "Follow-up"])}${btn("generate", "✦ Generate replies", "primary")}</div>` : ""}

 ${(i.stage === "Published" ? [] : i.alternatives).map((s, n) => btn("alt" + n, esc(s), "alt")).join("")}

 ${i.tracked ? btn("link", "Copy tracked website link") : ""}

 ${field("draft", "Reply", i.draft, "area")}${btn("copy", "Copy reply")}

 <div class="grid">${select("stage", "Status", ["New", "Draft", "Approved", "Published", "Archived"], i.stage)}${select("lead", "Pipeline", ["Unqualified", "Lead", "Contacted", "Won", "Lost"], i.lead)}${field("date", "Plan date", i.date, "date")}${accounts(i.account)}</div>

 <p>Published records a manual action. This app never posts.</p>

 ${field("notes", "Follow-up notes", i.notes, "area")}

 <details><summary>Reported outcomes and costs · USD</summary>${Outcomes.detail(i)}<div class="grid">${metrics.map((k) => field(k, k.replace("_", " "), i[k], "number")).join("")}</div></details>

 <details><summary>Recent activity</summary>${state.history
   .filter((h) => h.item === i.id)
   .map((h) => `<p>${new Date(h.at * 1000).toLocaleString()} · ${h.action}</p>`)
   .join("")}</details>

 <button class="primary">Save changes</button></form>`,
  );

  Postiz.item(dialog, state.brand, i, request);
  if (i.stage === "Published") {
    $("[name=draft]").readOnly = true;
    $("[name=stage]").disabled = true;
  }
}

function analytics() {
  const s = state.analytics;

  const keys = [
    "opportunities",
    "drafted",
    "approved",
    "published",
    "leads",
    ...metrics,
    "cost",
    "cpl",
    "roi",
  ];

  return `${Outcomes.render(state)}<div class="stats">${keys.map((k) => `<div class="panel"><small>${k.replace("_", " ").toUpperCase()}</small><h2>${s[k] == null ? "—" : s[k] + (k === "roi" ? "%" : "")}</h2></div>`).join("")}</div>

 ${Object.entries(state.groups)
   .map(
     ([key, group]) =>
       `<section class="panel"><h3>Performance by ${key}</h3>${
         Object.entries(group)
           .map(
             ([v, n]) =>
               `<details><summary>${esc(v || "Unassigned")} · ${n.opportunities} found · ${n.leads} leads · $${n.revenue}</summary><p>${Object.entries(
                 n,
               )
                 .map(([k, x]) => k + " " + (x ?? "—"))
                 .join(
                   " · ",
                 )}</p></details><progress value="${n.opportunities}" max="${s.opportunities}"></progress>`,
           )
           .join("") || "<p>No data yet</p>"
       }</section>`,
   )
   .join("")}`;
}

async function services() {
  const a = $("article");
  a.textContent = "Checking local services…";

  service = await request("status");

  a.innerHTML = `<section class="panel"><h3>Ollama · ${service.models.length ? "Online" : "No local models detected"}</h3><p>${service.gpu_mode === "auto" ? "Load-aware GPU or CPU" : service.gpu ? "Ollama offload" : "CPU mode"} · No paid fallback · Costs entered per conversation</p>${state ? `<form id="model">${select("model", "Local model for this brand", ["", ...service.models], state.brand.model)}<p>Blank uses qwen3.5:9b</p><button class="primary">Save model</button></form>` : ""}</section>

 <section class="panel"><h3>Background jobs</h3><p>${esc(service.worker)} · Backup ${esc(service.backup || "pending")}</p><p>Hourly public discovery is opt-in per brand.</p></section>

 <section class="panel"><h3>Postiz</h3>${service.postiz ? btn("postiz", "Read account names") : "Read access disabled"}<p id="accounts"></p></section>`;
  if (!a.isConnected) return;
  if (state && service.postizDrafts) Postiz.settings(a, state.brand, request);
  if (state) extensionSettings(a, state.brand);
}

async function action(a) {
  if (a.startsWith("outcomes-")) return Outcomes.action(a);
  if (a === "lock") {
    sessionStorage.removeItem("keyValue");
    location.reload();
    return;
  }

  if (a === "theme") {
    localStorage.theme = document.documentElement.dataset.theme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.querySelector("[data-act=theme]").textContent =
      localStorage.theme === "dark" ? "☀ Light" : "☾ Dark";
    return;
  }

  if (a.startsWith("page")) {
    page = Number(a.slice(4));
    return render();
  }

  if (["toReview", "due", "leads"].includes(a)) {
    const [dest, filter] = {
      toReview: [3, "Needs review"],
      due: [4, "Due"],
      leads: [2, "Active"],
    }[a];
    page = dest;
    render();
    $("#filter").value = filter;
    list();
    return;
  }
  if (a === "intent") {
    $("#filter").value = "High intent";
    $("#search").value = "";
    list();
    return;
  }
  if (a === "refresh") return load(state?.brand.id);

  if (a === "close") return dialog.close();

  if (a === "new")
    return modal("New brand", profile({}).replace('id="profile"', 'id="new"'));

  if (a === "add")
    return modal(
      "Add conversation",
      `<form id="add"><div class="grid">${select("platform", "Platform", platforms)}${accounts()}</div>${field("text", "Conversation", "", "area")}${field("author", "Author")}${field("url", "Source URL", "", "url", "https://…")}${field("reach", "Visibility signal · views or points", 0, "number")}<button class="primary">Add to inbox</button></form>`,
    );

  if (a.startsWith("item"))
    return detail(state.items.find((i) => i.id === a.slice(4)));

  if (a.startsWith("alt")) {
    $("[name=draft]").value = current.alternatives[Number(a.slice(3))];
    return;
  }

  if (a === "link") {
    await navigator.clipboard.writeText(current.tracked);
    return toast("Copied UTM link");
  }

  if (a === "copy") {
    await navigator.clipboard.writeText($("[name=draft]").value);
    return toast("Copied");
  }

  if (a === "postiz") {
    const accountsOutput = $("#accounts");
    accountsOutput.textContent = (await request("postiz"))
      .map((x) => x.platform + " · " + x.name)
      .join(", ");
    return;
  }

  const id = state.brand.id;

  if (a === "scan") {
    const trigger = $('[data-act="scan"]');
    trigger.textContent = "Checking…";
    let res;
    try {
      res = await request(base() + "/discover", {});
    } catch (e) {
      if (state.brand.id === id) await load(id);
      throw e;
    } finally {
      trigger.textContent = "Check feeds";
    }

    if (state.brand.id === id) {
      await load(id);
      toast(res.added + " conversations added");
    }
  }

  if (a === "generate") {
    const form = $("#edit");

    if (
      [...form.elements].some(
        (e) =>
          e.name &&
          e.name !== "mode" &&
          String(current[e.name] ?? "") !== e.value,
      )
    )
      throw Error("Save your changes before generating");

    form.inert = true;

    $("#notice").textContent = "Drafting locally…";

    try {
      const result = await request(
        base() + "/items/" + current.id + "/generate",
        { mode: form.mode.value, revision: current.revision ?? 0 },
      );

      if (state.brand.id === id) {
        await load(id);
        if (state.brand.id === id && form.isConnected && dialog.open)
          detail(result);
      }
    } finally {
      form.inert = false;
    }
  }
}

document.onclick = async (e) => {
  const b = e.target.closest("button[data-act]");

  if (!b) return;

  b.disabled = true;

  try {
    await action(b.dataset.act);
  } catch (err) {
    toast(err.message);
  } finally {
    b.disabled = false;
  }
};

document.onchange = (e) => {
  if (e.target.id === "brand") {
    const old = state.brand.id;

    shell.inert = true;

    page = 0;

    load(e.target.value)
      .catch((err) => {
        e.target.value = old;
        toast(err.message);
      })
      .finally(() => (shell.inert = false));
  }
};

document.onsubmit = async (e) => {
  e.preventDefault();

  const form = e.target,
    d = Object.fromEntries(new FormData(form)),
    kind = form.id;

  const id = state?.brand.id;

  form.inert = true;

  try {
    if (kind === "login") {
      token = d.key.trim();
      await load();
      return;
    }

    if (["new", "profile"].includes(kind)) d.recurring = !!d.recurring;

    if (kind === "add") d.reach = Number(d.reach);

    if (kind === "edit") {
      d.revision = current.revision ?? 0;
      metrics.forEach((k) => (d[k] = Number(d[k])));

      if (d.draft && d.stage === "New") d.stage = "Draft";

      if (
        current.stage === "Approved" &&
        d.draft !== current.draft &&
        d.stage === "Approved"
      )
        d.stage = "Draft";
    }

    const res = await request(
      kind === "new"
        ? "brands"
        : base() +
            (kind === "add"
              ? "/items"
              : kind === "edit"
                ? "/items/" + current.id
                : ""),
      d,
    );

    if (id !== state?.brand.id) return;

    dialog.close();

    if (["new", "add"].includes(kind)) page = 0;

    await load(kind === "new" ? res.id : id);
    toast("Saved");
  } catch (err) {
    toast(err.message);
  } finally {
    form.inert = false;
  }
};

dialog.onclose = () => {
  dialog.innerHTML = "";
  current = null;
};

window.onunhandledrejection = (e) => toast(e.reason.message);

if (token)
  load().catch((e) => {
    login();
    toast(e.message);
  });
else login();
