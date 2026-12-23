/* Uses the dashboard's authenticated request, modal and button helpers. */
window.Outcomes = (() => {
  const dollars = new Set(["ai_cost", "api_cost", "revenue"]);
  const pending = new WeakMap();
  const money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
  const fmt = (k, n) =>
    dollars.has(k) ? money.format(n) : n.toLocaleString("en-US");
  const label = (k) => k.replace("_", " ");
  const fields = (values) =>
    Object.entries(values)
      .map(([k, n]) => `${fmt(k, n)} ${label(k)}`)
      .join(" · ");

  function render(snapshot) {
    const manual = Object.fromEntries(metrics.map((k) => [k, 0]));
    const imported = { ...manual };
    let count = 0;
    for (const item of snapshot.items) {
      if (Object.keys(item.imported || {}).length) count++;
      for (const key of metrics) {
        if (item.imported?.[key] != null) imported[key] += item.imported[key];
        else manual[key] += item[key];
      }
    }
    return `<section class="panel">
      <div class="spread"><h2>Revenue attribution</h2>${btn("outcomes-open", "Import CSV", "primary")}</div>
      <p>${count} of ${snapshot.items.length} conversations have imported data. Imported totals take priority for each metric.</p>
      <details><summary>Imported · ${money.format(imported.revenue)} revenue · ${fmt("visits", imported.visits)} visits · ${money.format(imported.api_cost + imported.ai_cost)} spend</summary><p>${fields(imported)}</p></details>
      <details><summary>Manual · ${money.format(manual.revenue)} revenue · ${fmt("visits", manual.visits)} visits · ${money.format(manual.api_cost + manual.ai_cost)} spend</summary><p>${fields(manual)}</p></details>
    </section>
    <p>Lifetime totals in USD · ROI excludes time and hardware. Results depend on your source data.</p>`;
  }

  function detail(item) {
    const imported = Object.entries(item.imported || {});
    return `<p>utm_content · <code>${esc(item.id)}</code></p>
      ${
        imported.length
          ? `<b>Imported totals</b>${imported
              .map(
                ([k, n]) =>
                  `<p>${label(k)} · ${fmt(k, n)} · ${new Date(item.imported_at[k] * 1000).toLocaleDateString()}</p>`,
              )
              .join("")}
      <p>Editing these manual values keeps the imports active. To switch a metric back, import the word manual in its cell.</p>`
          : ""
      }
      <b>Manual totals</b>`;
  }

  function template() {
    // Only opaque IDs and constant metric names leave the app.
    const rows = state.items
      .slice(0, 2000)
      .map((i) => i.id + ",".repeat(metrics.length));
    const contents =
      [["utm_content", ...metrics].join(","), ...rows].join("\r\n") + "\r\n";
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([contents], { type: "text/csv;charset=utf-8" }),
    );
    link.download = "replydesk-attribution.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }

  function open() {
    modal(
      "Import lifetime totals",
      `<section id="outcomes-import">
      <p>Match ${esc(state.brand.name)} conversations by the utm_content ID in each tracked website link. Import aggregate data only.</p>
      ${btn("outcomes-template", "Download CSV template")}
      <p>Up to 2,000 rows per file${state.items.length > 2000 ? " · Template includes the first 2,000 conversations in score order" : ""}. Leave unused cells blank. Use <code>manual</code> to restore a manual value.</p>
      <details><summary>Accepted columns</summary><p><code>utm_content,${metrics.join(",")}</code></p>
        <p>Include one or more metrics. Use one row per ID with whole counts or USD amounts with up to four decimal places.</p></details>
      <label>UTF-8 CSV file<input type="file" id="outcomes-file" accept=".csv,text/csv"></label>
      <label>Or paste CSV<textarea id="outcomes-text" maxlength="500000" placeholder="utm_content,visits,conversions,revenue"></textarea></label>
      ${btn("outcomes-preview", "Preview changes", "primary")}
      <div id="outcomes-review" aria-live="polite"></div></section>`,
    );
    const host = $("#outcomes-import");
    host.oninput = () => {
      pending.delete(host);
      $("#outcomes-review").replaceChildren();
    };
  }

  function review(preview) {
    const { changes, summary, rows } = preview;
    if (!changes.length)
      return `<p>All ${rows} rows already match. No updates needed.</p>`;
    return `<h3>${changes.length} of ${rows} conversations will change</h3>
      <p>Totals for affected cells only</p>
      ${Object.entries(summary)
        .map(
          ([k, [before, after]]) =>
            `<p>${label(k)} · ${fmt(k, before)} → ${fmt(k, after)}</p>`,
        )
        .join("")}
      <details><summary>Review individual changes</summary>${changes
        .map(
          (c) =>
            `<p><b>Line ${c.line} · ${esc(c.id)}</b></p>${Object.entries(
              c.fields,
            )
              .map(
                ([k, f]) =>
                  `<p>${label(k)} · ${fmt(k, f.before)} (${f.manual_before ? "manual" : "CSV"}) → ${fmt(k, f.after)} (${f.manual_after ? "manual" : "CSV"})</p>`,
              )
              .join("")}`,
        )
        .join("")}</details>
      ${btn("outcomes-apply", "Apply changes", "primary")}`;
  }

  async function action(a) {
    if (a === "outcomes-open") return open();
    if (a === "outcomes-template") return template();
    const host = $("#outcomes-import");
    if (!host) return;
    const id = state.brand.id;
    const url = base() + "/outcomes";
    const active = () =>
      host.isConnected && dialog.open && state.brand.id === id;
    host.inert = true;
    try {
      if (a === "outcomes-preview") {
        pending.delete(host);
        const area = $("#outcomes-review");
        area.replaceChildren();
        const file = $("#outcomes-file").files[0];
        const text = $("#outcomes-text").value;
        if (!!file === !!text.trim())
          throw Error("Choose one file or paste CSV.");
        if (file?.size > 500000) throw Error("Choose a CSV under 500 KB.");
        const csv = file ? await file.text() : text;
        if (!active()) return;
        const result = await request(url, { csv });
        if (!active()) return;
        pending.set(host, { csv, confirm: result.token });
        area.innerHTML = review(result);
        area.scrollIntoView({ block: "nearest" });
      }
      if (a === "outcomes-apply") {
        const payload = pending.get(host);
        if (!payload) throw Error("Preview your changes first.");
        const result = await request(url, payload);
        if (!active()) return;
        dialog.close();
        await load(id);
        toast(result.updated + " conversations updated");
      }
    } finally {
      host.inert = false;
    }
  }
  return { render, detail, action };
})();
