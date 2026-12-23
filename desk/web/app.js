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
  "Connections",
  "Today",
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
  "M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 15l3 3 5-5",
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
  page = 8,
  timer,
  current,
  generation = 0;

const ticket = new URLSearchParams(location.hash.slice(1)).get("unlock");
const desktop =
  location.hostname === "127.0.0.1" && location.protocol === "http:";
history.replaceState(null, "", "/");

document.documentElement.dataset.theme = localStorage.theme || "light";

function toast(t) {
  const el = dialog.open ? $("#notice") : $("#toast");

  el.textContent = t;

  clearTimeout(timer);

  timer = setTimeout(() => (el.textContent = ""), 6000);
}

async function request(path, data, credential = token) {
  const r = await fetch("/api/" + path, {
    method: data ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + credential,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });

  const res = await r.json();

  if (r.status === 401 && credential === token && state) {
    ++generation;
    dialog.close();
    sessionStorage.removeItem("keyValue");
    token = "";
    state = null;
    login();
  }
  if (!r.ok) throw Error(res.error || "Request refused");

  return res;
}

const base = () => "brands/" + state.brand.id;

function login() {
  shell.innerHTML = `<section class="center panel">${logo}<h1>Unlock workspace</h1>
  <p>${desktop ? "Use the Open ReplyDesk shortcut on this PC to sign in automatically. Or enter your workspace key below." : "Enter the workspace key from your ReplyDesk PC."}</p>
  <form id="login">${field("key", "Workspace key", "", "password")}<button class="primary">Unlock</button></form>
  <details><summary>Where is my key?</summary><p>On Windows, open <code>%LOCALAPPDATA%\\ReplyDeskData\\access.txt</code> in File Explorer. Keep this key private.</p></details><a href="/guide" target="_blank" rel="noopener noreferrer">Read the user guide ↗</a></section>`;
}

async function load(id) {
  const g = ++generation;

  const list = await request("brands");

  const key = list.some((x) => x.id === id) ? id : list[0]?.id;

  const next = key ? await request("brands/" + key) : null;

  if (g !== generation) return;

  brands = list;
  state = next;
  if (!state && page === 8) page = 0;
  sessionStorage.keyValue = token;

  render();
}

function render() {
  const b = state?.brand;
  $("#toast").textContent = "";

  const visible = b ? [8, 0, 1, 2, 3, 4, 5, 6, 7] : [0, 7];
  const heading = b || page === 7 ? pages[page] : "Welcome to ReplyDesk";
  shell.innerHTML = `<aside>${logo}<button id="menu" aria-expanded="false" aria-controls="sections">${icon("M4 6h16M4 12h16M4 18h16")} Menu</button><div class="row"><select id="brand" aria-label="Active brand" ${b ? "" : "disabled"}>${brands.map((x) => `<option value="${x.id}" ${x.id === b?.id ? "selected" : ""}>${esc(x.name)}</option>`).join("") || "<option>No brands</option>"}</select><button class="square" title="New brand" aria-label="New brand" data-act="new">${icon("M12 5v14M5 12h14")}</button></div>
 <nav id="sections">${visible.map((i) => `${i === 6 ? "<small>WORKSPACE</small>" : ""}${btn("page" + i, icon(paths[i]) + (!b && i === 0 ? "Get started" : pages[i]), i === page ? "active" : "")}`).join("")}<a class="user-guide" href="/guide" target="_blank" rel="noopener noreferrer">${icon("M12 6C8 3 4 4 2 5v14c3-1 6-1 10 1 4-2 7-2 10-1V5c-2-1-6-2-10 1zm0 0v14")}User guide</a></nav>
 <footer><span class="dot"></span> Local ${btn("refresh", "Refresh")} ${btn("lock", "Lock")}</footer></aside>
 <main><header><div><h1>${heading}</h1><button id="ai-switch" data-act="ai-switch" aria-label="Switch AI model"><b>Switch AI</b><span></span>${icon("M6 9l6 6 6-6")}</button></div><div class="row">${btn("theme", document.documentElement.dataset.theme === "dark" ? "Light" : "Dark")}${b ? (page === 7 ? btn("page0", "Go to inbox") : btn("add", "Add conversation", "primary")) : ""}</div></header>
 <article></article></main>`;
  DraftAI.header();
  const active = $("nav .active");
  active?.setAttribute("aria-current", "page");
  const menu = $("#menu");
  menu.onclick = () =>
    menu.setAttribute(
      "aria-expanded",
      String(menu.getAttribute("aria-expanded") === "false"),
    );
  const a = $("article");
  if (page === 7) return Connections.mount(a, b);
  if (!b) {
    a.innerHTML = `<section class="welcome panel"><div><h2>Create your first brand</h2><p>Give it a name to start. Each brand has its own inbox, accounts and writing style. You can connect AI and social accounts next.</p>${btn("new", "Create brand", "primary")}</div>
    <ol class="steps"><li><b>Name your brand</b><p>Add your business or a personal profile.</p></li><li><b>Choose your connections</b><p>Choose your drafting AI, connect Codex or add Postiz.</p></li><li><b>Review your first reply</b><p>Paste a conversation and edit the draft yourself.</p></li></ol></section>`;
    return;
  }
  if (page === 8) return Today.mount(a);
  if (page === 0 && !state.items.length) {
    a.innerHTML = `<section class="panel first-inbox"><h2>Start your inbox</h2><p>Paste a conversation to draft a reply, or find relevant discussions in Discovery.</p><div class="row">${btn("page1", "Explore discovery")}${btn("page7", "Set up connections")}</div></section>`;
    return;
  }

  if (page === 6) {
    a.innerHTML =
      `<div class="spread account-hint"><p>Manage social accounts and AI settings in Connections.</p>${btn("page7", "Open connections")}</div>` +
      Today.learning(state.adaptation, state.learning) +
      profile(b);
    Today.bindLearning(a, b);
    return;
  }

  if (page === 5) {
    a.innerHTML = analytics();
    return;
  }

  const intro = [
    dailyReview(state),
    '<div id="listen-panel"></div>' + Discovery.shellView(),

    Today.prospects(state.items) +
      "<p>Qualify leads in a conversation and record follow-ups here.</p>",

    "<p>Review and edit replies before copying them. Approval never sends a message.</p>",

    '<div id="weekly-plan"></div><p>Planned posts, replies and follow-ups by date. Nothing posts automatically.</p>',
  ][page];

  a.innerHTML =
    intro +
    `<div class="tools"><input type="search" id="search" placeholder="Search conversations…" aria-label="Search"><select id="filter" aria-label="Filter">${(page === 2 ? ["All leads", "Active", "Lead", "Contacted", "Won", "Lost"] : page === 3 ? ["All drafts", "Needs review", "Draft", "Approved"] : page === 1 ? ["All matches", "High intent"] : ["All stages", ...(page === 4 ? ["Due"] : ["High intent"]), "New", "Draft", "Approved", "Published", "Archived"]).map((v) => option(v)).join("")}</select></div><section id="list"></section>`;

  if (page === 1) {
    Listening.mount($("#listen-panel"), b);
    Discovery.mount(b);
  }
  if (page === 4) Today.plan($("#weekly-plan"), b);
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
        !i.original_post &&
          (f === "All stages" ? i.stage !== "Archived" : true),
        !i.blocked && !i.original_post && i.stage === "New",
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
          `<span class="score ${i.score >= 60 ? "high" : ""}">${i.original_post ? icon(paths[4]) : i.score}</span><div class="copy"><small>${esc([page === 4 ? i.date : "", i.platform, i.author, i.account].filter(Boolean).join("  ·  "))}</small><b>${esc(page === 3 ? i.draft : i.text)}</b><span>${esc(i.tags.join(" · "))} &nbsp; / &nbsp; ${esc(i.topic)}</span></div><span class="badge">${i.blocked ? "Excluded" : page === 2 ? i.lead : i.high_intent && i.stage === "New" ? "High intent" : i.stage}</span>`,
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
    "Listening",
    "keywords",
    "Keywords · comma separated",
    "competitors",
    "Competitors · comma separated",
    "creators",
    "Target creators · comma separated",
    "feeds",
    "Permitted feeds · one per line: youtube:CHANNEL_ID, substack:publication, youtube-comments:VIDEO_ID",
  ],
];

function profile(b) {
  const groups = sections.map(([title, ...pairs], index) => {
    const inputs = pairs
      .map((k, i) =>
        i % 2
          ? ""
          : field(
              k,
              pairs[i + 1],
              b[k],
              [
                "name",
                "website",
                "keywords",
                "creators",
                "competitors",
              ].includes(k)
                ? "text"
                : "area",
            ),
      )
      .join("");
    return index
      ? `<details class="panel"><summary>${title}</summary>${inputs}</details>`
      : `<section class="panel"><h3>${title}</h3>${inputs}</section>`;
  });
  return `<form id="profile">${Today.goals(b)}${groups.join("")}<label class="row"><input type="checkbox" name="recurring" ${b.recurring ? "checked" : ""}> Check Ask HN and configured feeds hourly</label><button class="primary">Save brand</button></form>`;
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
  "Stack Overflow",
  "Lemmy",
  "Other",
];

function platformFor(account) {
  return platforms.findLast((p) =>
    account.toLowerCase().startsWith(p.toLowerCase() + " "),
  );
}

function accounts(platform, current = "", brand = state.brand) {
  const values = brand.accounts
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && (!platformFor(s) || platformFor(s) === platform));
  if (current && !values.includes(current)) values.push(current);
  return `<label>Account<select name="account"><option value="">Unassigned</option>${values.map((v) => option(v, current)).join("")}</select></label>`;
}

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

  const manual =
    i.manual_only ||
    ["Hacker News", "Stack Overflow"].includes(i.platform) ||
    /^(?:https:\/\/)(?:www\.)?(?:news\.ycombinator\.com|stackoverflow\.com)\//i.test(
      i.url,
    );

  modal(
    esc(i.platform) +
      (i.original_post ? " · Original post" : " · " + i.score + "/100"),
    `<p class="quote">${esc(i.text)}</p>${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noreferrer">View source ↗</a>` : ""}

 <p><small>${esc(i.source || "Local inbox")} / ${i.unknown_time ? "Imported" : "Recorded"} ${new Date(i.created * 1000).toLocaleString()}</small></p>
 <p>${esc(i.reasons.join(" / "))}</p><details><summary>Score breakdown</summary><p>${Object.entries(
   i.factors,
 )
   .map(([k, v]) => k + (v >= 0 ? " +" : " ") + v)
   .join(" · ")}</p></details>

 ${Today.relationships(i, state.items)}
 <form id="edit">${i.blocked ? "<p>Excluded by brand rules</p>" : manual ? "<p>Write this answer yourself. AI drafting is off for this source.</p>" : ["New", "Draft"].includes(i.stage) ? `<div class="row">${select("mode", i.original_post ? "Goal" : "Reply goal", i.original_post ? ["Original post"] : ["Educational", "Personal branding", "Authority", "Conversational", "Support", "Product recommendation", "Qualify lead", "Follow-up"], i.goal === "Support" ? "Support" : i.goal === "Audience" ? "Personal branding" : "Educational")}${btn("generate", i.original_post ? "Draft again" : "✦ Generate replies", "primary")}</div>` : ""}

 ${(i.stage === "Published" ? [] : i.alternatives).map((s, n) => btn("alt" + n, esc(s), "alt")).join("")}

 ${i.tracked ? btn("link", "Copy tracked website link") : ""}

 ${field("draft", i.original_post ? "Post" : "Reply", i.draft, "area")}${btn("copy", i.original_post ? "Copy post" : "Copy reply")}

 <div class="grid">${select("stage", "Status", ["New", "Draft", "Approved", "Published", "Archived"], i.stage)}${select("lead", "Pipeline", ["Unqualified", "Lead", "Contacted", "Won", "Lost"], i.lead)}${field("date", "Plan date", i.date, "date")}${accounts(i.platform, i.account)}</div>

 <p>Published records a manual action. This app never posts.</p>

 ${field("notes", "Follow-up notes", i.notes, "area")}

 <details><summary>Reported outcomes and costs · USD</summary>${Outcomes.detail(i)}<div class="grid">${metrics.map((k) => field(k, k.replace("_", " "), i[k], "number")).join("")}</div></details>

 <details><summary>Recent activity</summary>${state.history
   .filter((h) => h.item === i.id)
   .map((h) => `<p>${new Date(h.at * 1000).toLocaleString()} · ${h.action}</p>`)
   .join("")}</details>

 <div class="row"><button class="primary">Save changes</button>${!i.blocked && ["New", "Draft"].includes(i.stage) ? `<button id="approve" type="submit">Approve ${i.original_post ? "post" : "reply"}</button>` : ""}</div></form>`,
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
    "original_posts",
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

async function action(a) {
  if (
    page === 8 &&
    (a.startsWith("page") || ["new", "add", "refresh"].includes(a)) &&
    !Today.leave()
  )
    return;
  if (a === "ai-switch") return DraftAI.open();
  if (a.startsWith("outcomes-")) return Outcomes.action(a);
  if (a === "lock") {
    sessionStorage.removeItem("keyValue");
    if (desktop) await request("desktop/lock", {}).catch(() => {});
    location.reload();
    return;
  }

  if (a === "theme") {
    localStorage.theme = document.documentElement.dataset.theme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.querySelector("[data-act=theme]").textContent =
      localStorage.theme === "dark" ? "Light" : "Dark";
    return;
  }

  if (a.startsWith("page")) {
    const reload = page === 8;
    page = Number(a.slice(4));
    if (reload) return load(Today.context());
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

  if (a === "new") {
    modal(
      "New brand",
      `<form id="new"><p>Only the name is required. Add more context later in Brand profile.</p>
    <div id="brand-onboarding"></div>
    ${field("name", "Brand name", "", "text", "e.g. Cedar Studio")}
    ${field("description", "What do you do? (optional)", "", "area", "Describe what you offer and who you help.")}
    ${field("keywords", "Topics to watch (optional)", "", "text", "e.g. paper, print design")}
    <button class="primary">Create brand</button></form>`,
    );
    Onboarding.mount($("#brand-onboarding"), $("#new"));
    $("#new [name=name]").focus();
    return;
  }
  if (a === "add") {
    const target = page === 8 ? Today.context() : state.brand.id;
    let chosenBrand = state.brand;
    if (target !== state.brand.id) {
      const host = $("article");
      chosenBrand = (await request("brands/" + target)).brand;
      if (!host.isConnected || dialog.open) return;
    }
    const initial = platformFor(chosenBrand.accounts.split("\n")[0]) || "X";
    modal(
      "Add conversation",
      `<form id="add">${page === 8 ? `<label>Brand<select name="brandId">${brands.map((x) => `<option value="${x.id}" ${x.id === chosenBrand.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>` : ""}<div class="grid">${select("platform", "Platform", platforms, initial)}${accounts(initial, "", chosenBrand)}</div>${field("text", "Conversation", "", "area", "Paste the question or post here")}${field("author", "Author (optional)")}<details><summary>Source link and reach</summary>${field("url", "Source URL", "", "url", "https://")}${field("reach", "Views or points", 0, "number")}</details><button class="primary">Add to inbox</button></form>`,
    );
    $("#add [name=platform]").onchange = (e) => {
      $("#add [name=account]").parentNode.outerHTML = accounts(
        e.target.value,
        "",
        chosenBrand,
      );
    };
    const picker = $("#add [name=brandId]");
    if (picker)
      picker.onchange = async () => {
        const form = $("#add");
        form.inert = true;
        try {
          const data = await request("brands/" + picker.value);
          if (!form.isConnected) return;
          chosenBrand = data.brand;
          const platform = $("#add [name=platform]");
          platform.value =
            platformFor(chosenBrand.accounts.split("\n")[0]) || "X";
          $("#add [name=account]").parentNode.outerHTML = accounts(
            platform.value,
            "",
            chosenBrand,
          );
        } catch (err) {
          picker.value = chosenBrand.id;
          toast(err.message);
        } finally {
          form.inert = false;
        }
      };
    $("#add [name=text]").focus();
    return;
  }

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

    const consent = await DraftAI.consent(id);
    if (!consent || !form.isConnected || !dialog.open) return;
    form.inert = true;

    $("#notice").textContent = "Drafting…";

    try {
      const result = await request(
        base() + "/items/" + current.id + "/generate",
        { ...consent, mode: form.mode.value, revision: current.revision ?? 0 },
      );

      if (state.brand.id === id) {
        await load(id);
        if (state.brand.id === id && form.isConnected && dialog.open)
          detail(state.items.find((i) => i.id === result.id));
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
    if (page === 8 && !Today.leave()) {
      e.target.value = old;
      return;
    }

    shell.inert = true;

    if (page !== 7) page = 0;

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
  const approve = kind === "edit" && e.submitter?.id === "approve";
  const id = state?.brand.id;

  form.inert = true;

  try {
    if (kind === "login") {
      token = d.key.trim();
      await load();
      return;
    }

    if (["new", "profile"].includes(kind)) d.recurring = !!d.recurring;
    if (kind === "profile") {
      d.goals = Object.fromEntries(
        [...form.querySelectorAll("[data-goal-account]")]
          .filter((el) => el.value !== "Use brand goal")
          .map((el) => [el.dataset.goalAccount, el.value]),
      );
    }

    if (kind === "add") d.reach = Number(d.reach);

    if (kind === "edit") {
      if (approve) d.stage = "Approved";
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
        : (kind === "add" && d.brandId ? "brands/" + d.brandId : base()) +
            (kind === "add"
              ? "/items"
              : kind === "edit"
                ? "/items/" + current.id
                : ""),
      d,
    );

    if (id !== state?.brand.id) return;

    if (!approve) dialog.close();

    if (kind === "new") page = 7;
    if (kind === "add") page = 0;

    await load(kind === "new" ? res.id : kind === "add" ? res.brand : id);
    if (approve && state?.brand.id === id && form.isConnected && dialog.open) {
      detail(state.items.find((i) => i.id === res.id));
      toast("Approved. Nothing was sent.");
    } else if (kind !== "new") toast("Saved");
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

async function start() {
  if (ticket && desktop) {
    token = (await request("desktop/session", {}, ticket)).session;
  }
  if (token) await load();
  else login();
}
start().catch((e) => {
  sessionStorage.removeItem("keyValue");
  login();
  toast(
    ticket ? "This sign-in link has expired. Reopen the shortcut." : e.message,
  );
});
