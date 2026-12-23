/* Local owner only. Opening a conversation never queries Postiz. */
window.Postiz = (() => {
  function node(tag, text = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }

  function button(label, output, run) {
    const b = node("button", label);
    b.type = "button";
    b.onclick = async () => {
      b.disabled = true;
      output.textContent = "";
      try {
        await run();
      } catch (error) {
        output.textContent = error.message;
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }

  function selector(label, options) {
    const field = node("label", label);
    const select = node("select");
    select.append(new Option("Choose…", ""));
    options.forEach(([value, name]) => select.append(new Option(name, value)));
    field.append(select);
    return { field, select };
  }

  const caption = (c) => c.provider + " · " + c.name + " · " + c.id;

  async function settings(container, brand, request) {
    const panel = node("section");
    panel.className = "panel";
    const links = node("div"),
      picker = node("div"),
      status = node("p");
    status.setAttribute("role", "status");
    const path = "postiz/" + brand.id;
    function draw(entries) {
      links.replaceChildren();
      picker.replaceChildren();
      for (const entry of entries) {
        const row = node("div", entry.account + " → " + caption(entry));
        row.className = "spread";
        row.append(
          button("Unlink", status, async () => {
            draw(
              await request(path + "/unmap", {
                account: entry.account,
                id: entry.id,
              }),
            );
          }),
        );
        links.append(row);
      }
    }
    const load = button("Find Postiz channels", status, async () => {
      const accounts = brand.accounts
        .split("\n")
        .map((a) => a.trim())
        .filter(Boolean);
      if (!accounts.length)
        throw Error("Add account labels to this brand first.");
      const choices = await request(path + "/channels");
      if (!choices.length) throw Error("No supported text channels found.");
      const account = selector(
        "Brand account",
        accounts.map((a) => [a, a]),
      );
      const destination = selector(
        "Postiz channel",
        choices.map((c) => [c.id, caption(c)]),
      );
      picker.replaceChildren(
        account.field,
        destination.field,
        button("Link account", status, async () => {
          const channel = choices.find(
            (c) => c.id === destination.select.value,
          );
          if (!channel || !account.select.value)
            throw Error("Choose both accounts.");
          draw(
            await request(path + "/map", {
              ...channel,
              account: account.select.value,
            }),
          );
        }),
      );
    });
    panel.append(
      node("h3", "Draft destinations · " + brand.name),
      node(
        "p",
        "Link a saved label to one text channel. Each export requires separate confirmation.",
      ),
      links,
      load,
      picker,
      status,
    );
    container.append(panel);
    try {
      draw(await request(path));
    } catch (err) {
      status.textContent = err.message;
    }
  }

  async function item(dialog, brand, record, request) {
    if (record.stage !== "Approved" || record.blocked) return;
    const form = dialog.querySelector("#edit");
    if (!form) return;
    const area = node("div"),
      message = node("p");
    message.setAttribute("role", "status");
    form.after(area);
    const path = "postiz/" + brand.id + "/" + record.id;
    function show(result) {
      area.replaceChildren();
      if (result.status === "saved") {
        area.append(node("p", "Saved Postiz draft · " + result.post));
      } else if (result.status === "unconfirmed") {
        area.append(
          node(
            "p",
            "Check Postiz manually. Export unconfirmed and retries blocked.",
          ),
        );
      } else if (result.status === "unmapped") {
        area.append(
          node(
            "p",
            "To export, link a supported account for this platform in Services.",
          ),
        );
      } else if (result.status === "ready") {
        const channel = result.channel;
        if (channel.account !== record.account) {
          area.append(node("p", "Conversation changed. Refresh first."));
          return;
        }
        const check = () => {
          if (
            !form.isConnected ||
            !dialog.open ||
            ["account", "draft", "stage"].some(
              (name) => form.elements.namedItem(name)?.value !== record[name],
            )
          )
            throw Error("Refresh or save and review your changes first.");
        };
        area.append(
          button("Preview Postiz draft", message, () => {
            check();
            const copy = node("p", record.draft);
            copy.className = "quote";
            area.replaceChildren(
              node("h3", "Standalone draft"),
              node(
                "p",
                brand.name + " · " + channel.account + " → " + caption(channel),
              ),
              copy,
              node(
                "p",
                "This creates a separate post draft in Postiz. It stays unscheduled and has no link to the original thread.",
              ),
              button("Save draft in Postiz", message, async () => {
                check();
                const response = await request(path, {
                  confirm: "save-draft",
                  draft: record.draft,
                  channel,
                });
                show(response);
              }),
              button("Cancel", message, () => show(result)),
              message,
            );
          }),
          message,
        );
      }
    }
    try {
      show(await request(path));
    } catch (err) {
      area.append(node("p", err.message));
    }
  }
  return { settings, item };
})();
