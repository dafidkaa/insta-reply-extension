// Only explicitly suggested brand fields go into the existing form.
window.Onboarding = {
  mount(host, form) {
    host.innerHTML = `<details id="brand-assist">
      <summary>Start from a website or pasted text</summary>
      <p>Read one public homepage or paste text to work offline. Leave out personal details and secrets.</p>
      <div class="brand-url-row"><label>Website address
        <input id="brand-url" inputmode="url" autocomplete="off" placeholder="example.com" maxlength="280" spellcheck="false">
      </label><button type="button" id="read-site">Read website</button></div>
      <label>Or paste public text
        <textarea id="brand-text" maxlength="16000" placeholder="Paste an About page, product details or FAQs"></textarea>
      </label>
      <button type="button" id="read-text">Use pasted text</button>
    </details>
    <div id="brand-review"><span id="brand-assist-status" role="status"></span>
      <button type="button" id="undo-assist" hidden>Undo suggestions</button>
    </div>`;
    const submit = form.querySelector("button.primary");
    const extras = document.createElement("details");
    extras.id = "brand-extras";
    extras.innerHTML = `<summary>More brand details</summary>
      ${select("goal", "Engagement goal", ["Audience", "Sales", "Support"], "Sales")}
      ${field("website", "Website", "", "text", "https://example.com/")}
      ${field("products", "Products and services", "", "area")}
      ${field("audience", "Who you help")}
      ${field("competitors", "Competitors", "", "text", "Separate names with commas")}
      ${field("style", "Writing style")}
      ${field("knowledge", "Facts and FAQs to verify", "", "area", "One fact per line")}`;
    submit.before(extras);
    const get = (id) => host.querySelector("#" + id);
    const panel = get("brand-assist"),
      status = get("brand-assist-status"),
      undo = get("undo-assist");
    const names = [
      "name",
      "description",
      "keywords",
      "website",
      "products",
      "audience",
      "competitors",
      "style",
      "knowledge",
    ];
    const previous = new Map();
    const edited = new Set();
    for (const key of names) {
      const input = form.elements.namedItem(key);
      if (input.value) edited.add(key);
      input.addEventListener("input", () => edited.add(key));
    }

    function clear() {
      for (const [key, value] of previous) {
        const input = form.elements.namedItem(key);
        if (!edited.has(key) && input.value === value) input.value = "";
      }
      previous.clear();
      undo.hidden = true;
    }
    undo.onclick = () => {
      clear();
      status.textContent = "Suggestions removed. Your edits are unchanged.";
      status.classList.remove("brand-warning");
      extras.open = false;
      form.elements.namedItem("name").focus();
    };

    async function suggest(source) {
      if (submit.disabled) return;
      if (!source.url && !source.text) {
        const website = "url" in source;
        status.textContent = website
          ? "Enter the address of a public homepage."
          : "Paste a short description of the brand.";
        status.classList.add("brand-warning");
        get(website ? "brand-url" : "brand-text").focus();
        return;
      }
      panel.inert = true;
      submit.disabled = true;
      undo.disabled = true;
      status.classList.remove("brand-warning");
      status.textContent = source.url
        ? "Reading the homepage…"
        : "Finding details…";
      try {
        const { profile } = await request("onboarding", source);
        if (!form.isConnected) return;
        clear();
        for (const key of names) {
          const input = form.elements.namedItem(key);
          if (!edited.has(key) && !input.value && profile[key]) {
            input.value = profile[key];
            previous.set(key, input.value);
          }
        }
        undo.hidden = !previous.size;
        panel.open = false;
        extras.open = names.slice(3).some((key) => previous.has(key));
        status.textContent = previous.size
          ? "Review the suggestions before creating this brand. Your edits are kept."
          : "All suggested fields already have your edits.";
        form.elements.namedItem("name").focus();
      } catch (error) {
        status.textContent = error.message;
        status.classList.add("brand-warning");
      } finally {
        panel.inert = false;
        submit.disabled = false;
        undo.disabled = false;
        if (panel.open) get(source.url ? "brand-url" : "brand-text").focus();
      }
    }
    get("read-site").onclick = () =>
      suggest({ url: get("brand-url").value.trim() });
    get("read-text").onclick = () =>
      suggest({ text: get("brand-text").value.trim() });
    get("brand-url").onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        get("read-site").click();
      }
    };
  },
};
