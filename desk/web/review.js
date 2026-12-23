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
