/* Desktop pairing and brand-specific daily review. */
async function extensionSettings(host, brand) {
  const area = document.createElement("section");
  area.className = "panel";
  area.innerHTML = `<h3>Browser extension · ${esc(brand.name)}</h3>
  <p>Pair this brand with the unpacked InstaReply extension on this PC. Select public text, right-click and choose Review selection in ReplyDesk.</p>
  <div class="row"><button id="issue-code">Create pairing code</button><button id="revoke-token">Revoke all for this brand</button></div>
  <p role="status"></p>`;
  host.prepend(area);
  const path = "brands/" + brand.id + "/extension";
  const status = area.querySelector("[role=status]");
  let expiry;
  async function update(action) {
    try {
      area.inert = true;
      const data = await request(path, action ? { action } : undefined);
      if (!area.isConnected) return;
      clearTimeout(expiry);
      if (data.code) {
        status.textContent =
          "Single use · Valid for two minutes. Paste into the ReplyDesk window in the extension.";
        const code = document.createElement("input");
        code.value = data.code;
        code.readOnly = true;
        code.setAttribute("aria-label", "Pairing code");
        code.onclick = () => code.select();
        status.append(code);
        expiry = setTimeout(() => {
          status.textContent = "Code expired. Create a new code if needed.";
        }, 120000);
      } else
        status.textContent =
          data.sessions +
          " active connections · Each lasts up to eight hours or until the service restarts.";
    } catch (e) {
      status.textContent = e.message;
    } finally {
      area.inert = false;
    }
  }
  area.querySelector("#issue-code").onclick = () => update("issue");
  area.querySelector("#revoke-token").onclick = () => update("revoke");
  await update();
}
function voiceSummary(s) {
  const note = s.examples
    ? `${s.examples} approved · ${s.edited} edited · ${s.median_words} words per reply (median) · ${s.question_percent}% end with a question`
    : "Approve replies to give this brand examples of your writing.";
  return `<section class="panel"><h3>Learned voice</h3><p>${note}</p><small>Up to three relevant examples guide each draft. Your edits and handwritten replies take priority.</small></section>`;
}
function dueForReview(i) {
  return (
    i.date &&
    i.date <= new Date().toLocaleDateString("sv-SE") &&
    !["Archived", "Published"].includes(i.stage) &&
    !i.blocked
  );
}
function dailyReview({ daily, items }) {
  const due = items.filter(dueForReview).length;
  const counts = [
    ["High intent", daily.high_intent, "intent"],
    [
      "Drafts to review",
      items.filter((i) => i.stage === "Draft" && !i.blocked).length,
      "toReview",
    ],
    [
      "Active leads",
      items.filter((i) => ["Lead", "Contacted"].includes(i.lead)).length,
      "leads",
    ],
    ["Due today or earlier", due, "due"],
  ];
  return `<section class="strip"><div><small>LAST 24 HOURS</small><h2>${daily.count} new opportunit${daily.count === 1 ? "y" : "ies"}</h2><p>${esc(
    Object.entries(daily.topics)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, n]) => k + " · " + n)
      .join("   /   ") || "Add a conversation or check Discovery for matches.",
  )}</p></div>${daily.top.length ? btn("item" + daily.top[0], "Review top match →") : btn("page1", "Explore discovery →")}</section>
  <div class="daily">${counts.map(([label, count, action]) => btn(action, `<b>${count}</b><span>${label}</span>`)).join("")}</div>
  ${
    daily.trends.length
      ? `<section class="panel"><h3>Rising topics</h3><p>Unique discussions over the last 24 hours vs. the previous day</p>${daily.trends
          .slice(0, 5)
          .map(
            (t) =>
              `<div class="spread"><b>${esc(t.topic)}</b><span>${t.current} vs. ${t.previous}</span></div><progress value="${t.current}" max="${daily.trends[0].current}"></progress>`,
          )
          .join("")}</section>`
      : ""
  }`;
}
