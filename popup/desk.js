// Trusted extension page only. No page messages, generic fetch proxy or sync storage.
"use strict";
const el = (id) => document.getElementById(id);
const local = "http://127.0.0.1:8765/bridge/";
const sites = {
  X: ["x.com", "twitter.com"],
  LinkedIn: ["linkedin.com"],
  Reddit: ["reddit.com"],
  "YouTube Studio": ["studio.youtube.com"],
  YouTube: ["youtube.com", "youtu.be"],
  Instagram: ["instagram.com"],
  Threads: ["threads.com", "threads.net"],
  Facebook: ["facebook.com"],
  "Facebook Pages": ["facebook.com"],
  TikTok: ["tiktok.com"],
  Pinterest: ["pinterest.com"],
  Bluesky: ["bsky.app"],
  "Product Hunt": ["producthunt.com"],
  Substack: ["substack.com"],
};
let grants = new Map(),
  active,
  item,
  previous;
function notice(message = "", error = false) {
  el("notice").textContent = message;
  el("notice").classList.toggle("error", error);
}
async function run(fn) {
  if (document.querySelector("main").inert) return;
  document.querySelector("main").inert = true;
  notice();
  try {
    await fn();
  } catch (e) {
    notice(e.message, true);
  } finally {
    document.querySelector("main").inert = false;
  }
}
async function call(action, body, grant) {
  const headers = { "Content-Type": "application/json" };
  if (grant) headers.Authorization = "Bearer " + grant.token;
  let res;
  try {
    res = await fetch(local + action, {
      method: "POST",
      headers,
      redirect: "error",
      credentials: "omit",
      body: JSON.stringify({ ...body, brand: grant?.brand }),
    });
  } catch {
    throw Error(
      "Check that ReplyDesk is running on this PC. Check the inbox before retrying.",
    );
  }
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "ReplyDesk refused this request");
  return result;
}
const storageKey = (id) => "deskGrant-" + id;
function accountOptions() {
  const platform = el("platform").value;
  const names = (active?.accounts || []).filter(
    (label) =>
      Object.keys(sites)
        .sort((a, b) => b.length - a.length)
        .find((p) => label.toLowerCase().startsWith(p.toLowerCase() + " ")) ===
      platform,
  );
  el("account").replaceChildren(
    new Option(names.length ? "Choose account" : "No mapping", ""),
    ...names.map((name) => new Option(name, name)),
  );
  destination();
}
function destination() {
  el("destination").textContent = !active
    ? "Select a paired brand."
    : !el("account").value
      ? "Choose an account. Add profiles in Connections under Social accounts."
      : "Save to " + active.name + "  /  " + el("account").value;
}
async function choose() {
  active = null;
  el("forget").hidden = true;
  accountOptions();
  const grant = grants.get(el("brand").value);
  if (!grant) return;
  el("forget").hidden = false;
  active = { ...grant, ...(await call("profile", {}, grant)) };
  accountOptions();
}
async function refresh(selected = "") {
  const all = await chrome.storage.session.get(null);
  grants = new Map();
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith("deskGrant-")) continue;
    if (v.until * 1000 <= Date.now()) {
      await chrome.storage.session.remove(k);
      continue;
    }
    grants.set(v.brand, v);
  }
  el("pairing").open = !grants.size;
  el("brand").replaceChildren(
    new Option("Choose a brand", ""),
    ...[...grants.values()].map(
      (g) => new Option(g.name + " · " + g.brand.slice(-6), g.brand),
    ),
  );
  el("brand").value = selected;
  await choose();
}
el("connect").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const code = el("code").value.trim();
    el("code").value = "";
    const grant = await call("exchange", { code });
    await chrome.storage.session.set({ [storageKey(grant.brand)]: grant });
    await refresh(grant.brand);
    notice("Connected to " + grant.name);
  });
};
el("brand").onchange = () => run(choose);
el("platform").onchange = accountOptions;
el("account").onchange = destination;
el("forget").onclick = () =>
  run(async () => {
    const grant = grants.get(el("brand").value);
    if (!grant) return;
    try {
      await call("disconnect", {}, grant);
    } finally {
      await chrome.storage.session.remove(storageKey(grant.brand));
      await refresh();
    }
  });
el("capture").onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    if (!active || active.brand !== el("brand").value)
      throw Error("Choose a paired brand");
    const text = el("selection").value.trim(),
      account = el("account").value;
    item = await call(
      "capture",
      {
        text,
        platform: el("platform").value,
        account,
        url: el("source").value.trim(),
      },
      active,
    );
    el("capture").hidden = el("pairing").hidden = el("forget").hidden = true;
    el("saved").hidden = false;
    el("excerpt").textContent = text;
    el("summary").textContent =
      active.name + " · " + account + " · " + item.score + "/100";
    el("drafting").hidden = item.blocked;
    if (item.blocked)
      notice("Excluded by this brand. Generation disabled.", true);
  });
};
el("generate").onclick = () =>
  run(async () => {
    notice("Drafting locally…");
    const { alternatives } = await call(
      "generate",
      { item: item.id, mode: el("goal").value },
      active,
    );
    el("choices").hidden = false;
    el("drafting").hidden = true;
    previous = el("reply").value = alternatives[0];
    el("alternatives").replaceChildren(
      ...alternatives.map((text, n) => {
        const button = document.createElement("button");
        button.className = "light";
        button.textContent = n + 1 + ". " + text;
        button.onclick = () => {
          el("reply").value = text;
        };
        return button;
      }),
    );
    notice("First draft saved. Check facts before copying.");
  });
el("save").onclick = () =>
  run(async () => {
    const draft = el("reply").value.trim();
    await call("edit", { item: item.id, previous, draft }, active);
    previous = draft;
    notice("Draft saved for review.");
  });
el("copy").onclick = () =>
  run(async () => {
    await navigator.clipboard.writeText(el("reply").value);
    notice("Copied. Nothing was posted.");
  });
el("reset").onclick = () =>
  location.replace(chrome.runtime.getURL("popup/desk.html"));
run(async () => {
  el("platform").replaceChildren(
    new Option("Choose platform", ""),
    ...Object.keys(sites).map((v) => new Option(v, v)),
  );
  const key = location.hash.slice(1);
  if (/^deskSelection-[\da-f-]{36}$/.test(key)) {
    const selected = (await chrome.storage.session.get(key))[key];
    await chrome.storage.session.remove(key);
    history.replaceState(null, "", location.pathname);
    if (selected && Date.now() - selected.at < 120000) {
      const url = new URL(selected.url);
      const platform = Object.keys(sites).find((k) =>
        sites[k].some(
          (d) => url.hostname === d || url.hostname.endsWith("." + d),
        ),
      );
      if (platform) {
        el("platform").value = platform;
        el("selection").value = selected.text;
        if (
          /\/(status|posts|comments|p|post|watch|shorts|feed\/update)(\/|$)/.test(
            url.pathname,
          )
        )
          el("source").value = url.href;
      }
    }
  }
  await refresh();
});
