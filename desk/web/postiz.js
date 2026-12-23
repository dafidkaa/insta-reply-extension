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

  const caption = (c) => c.provider + " · " + c.name + " · " + c.id;

  async function item(dialog, brand, record, request) {
    if (record.stage !== "Approved" || record.blocked) return;
    const form = dialog.querySelector("#edit");
    if (!form) return;
    const area = node("div"),
      message = node("p");
    message.setAttribute("role", "status");
    form.querySelector("[name=draft]").parentElement.after(area);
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
            "To export, link a supported account for this platform in Connections.",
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
  return { item };
})();
