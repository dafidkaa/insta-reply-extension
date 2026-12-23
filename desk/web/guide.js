/* Render the same short guide the local skill reads. No workspace API or HTML interpolation. */
(() => {
  const find = (selector) => document.querySelector(selector);
  const chapters = [];
  const prompts = [];
  const status = find("#guide-status");
  const search = find("#find");
  const brand = find("#example-brand");
  const jump = find("#jump");
  const hash = location.hash;
  document.documentElement.dataset.theme = localStorage.theme || "light";

  function add(parent, tag, value) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    parent.append(node);
    return node;
  }

  function putText(parent, line) {
    for (const [i, text] of line.split("**").entries()) {
      if (i % 2) add(parent, "strong", text);
      else parent.append(document.createTextNode(text));
    }
  }

  function example(section, template) {
    const box = add(section, "blockquote");
    const text = add(box, "p", template);
    const copy = add(box, "button", "Copy prompt");
    copy.type = "button";
    const note = add(box, "span");
    note.setAttribute("role", "status");
    let timer;
    copy.onclick = async () => {
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(text.textContent);
        note.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(text);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        note.textContent = "Select Copy on your device";
      }
      timer = setTimeout(() => (note.textContent = ""), 3000);
    };
    prompts.push({ text, template });
  }

  function render(source) {
    let section = find("#intro");
    let list;
    for (const raw of source.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (/^\d+\. /.test(line)) {
        list ||= add(section, "ol");
        putText(add(list, "li"), line.replace(/^\d+\. /, ""));
        continue;
      }
      list = null;
      if (line.startsWith("# ")) add(section, "h1", line.slice(2));
      else if (line.startsWith("## ")) {
        const title = line.slice(3);
        section = add(find("#chapters"), "section");
        section.id = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const link = add(find("nav"), "a", title);
        link.href = "#" + section.id;
        link.onclick = () => highlight(link.hash.slice(1));
        add(section, "h2", title);
        const option = add(jump, "option", title);
        option.value = section.id;
        chapters.push({ section, link, option });
      } else if (line.startsWith("### ")) add(section, "h3", line.slice(4));
      else if (line.startsWith("> ")) example(section, line.slice(2));
      else putText(add(section, "p"), line);
    }
    for (const chapter of chapters) {
      chapter.words = chapter.section.textContent.toLowerCase();
    }
    const start = chapters.find((c) => "#" + c.section.id === hash);
    if (start) start.section.scrollIntoView();
    highlight(start?.section.id || chapters[0]?.section.id);
    status.textContent = "";
  }

  function highlight(id) {
    for (const chapter of chapters) {
      if (chapter.section.id === id)
        chapter.link.setAttribute("aria-current", "location");
      else chapter.link.removeAttribute("aria-current");
    }
  }

  function onScroll() {
    const visible = chapters.filter((c) => !c.section.hidden);
    const chapter =
      visible.findLast((c) => c.section.getBoundingClientRect().top < 115) ||
      visible[0];
    highlight(chapter?.section.id);
  }

  search.oninput = () => {
    const query = search.value.toLowerCase().trim();
    let matches = 0;
    for (const { section, link, option, words } of chapters) {
      const show = query.split(/\s+/).every((part) => words.includes(part));
      section.hidden = link.hidden = option.hidden = !show;
      if (show) matches++;
    }
    status.textContent = matches
      ? ""
      : "No matching chapters. Try a platform, page name or a shorter phrase.";
    find("#intro").hidden = !!query;
    jump.disabled = !matches;
    jump.value = "";
    if (scrollY > 0) window.scrollTo(0, 0);
    onScroll();
  };
  jump.onchange = () => {
    const target = chapters.find((c) => c.section.id === jump.value);
    if (target) {
      location.hash = target.section.id;
      target.section.scrollIntoView();
      jump.value = "";
    }
  };
  brand.oninput = () => {
    const name = brand.value.trim() || "[brand]";
    for (const { text, template } of prompts)
      text.textContent = template.replaceAll("[brand]", () => name);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  fetch("/guide.md", { credentials: "omit" })
    .then((r) => {
      if (!r.ok) throw Error();
      return r.text();
    })
    .then(render)
    .catch(() => {
      status.textContent =
        "The guide could not load. Check that the ReplyDesk installation includes the skill files.";
    });
})();
