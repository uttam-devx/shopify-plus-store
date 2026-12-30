(() => {
  const ENTITIES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };
  const DAY = { year: "numeric", month: "long", day: "numeric" };
  const decode = (text) =>
    Object.keys(ENTITIES).reduce((out, entity) => out.replaceAll(entity, ENTITIES[entity]), text);
  const rest = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
  const newId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  const posting = (body) => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  function wordsOf(root) {
    let words = {};
    try {
      words = JSON.parse(root.dataset.rvWords);
    } catch {
      words = {};
    }
    return (key) => decode(String(words[key] ?? words.failed ?? ""));
  }

  async function ask(url, init = {}, again = true) {
    const response = await fetch(url, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
    });
    const wait = Number(response.headers.get("Retry-After"));
    if (again && wait > 0) {
      await rest(Math.min(wait, 10) * 1000);
      return ask(url, init, false);
    }
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  async function solve(puzzle) {
    const encoder = new TextEncoder();
    for (let number = 0; number <= puzzle.maxNumber; number += 1) {
      const digest = await crypto.subtle.digest("SHA-256", encoder.encode(puzzle.salt + number));
      const hash = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      if (hash === puzzle.challenge) return { ...puzzle, number };
      if (number % 200 === 199) await rest(0);
    }
    throw new Error("puzzle");
  }

  function dated(time) {
    const date = new Date(time.getAttribute("datetime"));
    if (Number.isNaN(date.getTime())) return;
    try {
      time.textContent = date.toLocaleDateString(document.documentElement.lang || undefined, DAY);
    } catch {
      time.textContent = date.toLocaleDateString(undefined, DAY);
    }
  }

  function drawn(root, review) {
    const item = root.querySelector("[data-rv-blank]").content.firstElementChild.cloneNode(true);
    const part = (name) => item.querySelector(`[data-rv-${name}]`);
    const stars = part("rating");
    stars.style.setProperty("--rv-fill", `${review.rating * 20}%`);
    stars.setAttribute(
      "aria-label",
      stars.getAttribute("aria-label").replace("%{rating}", review.rating),
    );
    part("name").textContent = review.name;
    part("verified").hidden = !review.verified;
    part("posted").setAttribute("datetime", review.posted);
    dated(part("posted"));
    part("body").textContent = review.body;
    part("body").hidden = !review.body;
    part("reply-text").textContent = review.reply;
    part("reply").hidden = !review.reply;
    item.dataset.rvId = review.id;
    return item;
  }

  function start(root) {
    if (root.dataset.rvReady) return;
    root.dataset.rvReady = "1";
    const api = root.dataset.rvApi;
    const product = root.dataset.rvProduct;
    const say = wordsOf(root);
    const find = (name) => root.querySelector(`[data-rv-${name}]`);
    const list = find("list");
    const status = find("status");
    const more = find("more");
    const all = find("all");
    const sort = find("sort");
    const open = find("open");
    const form = find("form");
    const send = find("send");
    const alert = find("alert");
    const bars = [...root.querySelectorAll("[data-rv-stars]")];
    let stars = 0;
    let next = more.hidden ? null : Number(more.dataset.rvFrom) || list.children.length;
    let turn = 0;
    let solved = null;
    // Every try of this form sends the same id, so the store keeps one review for it, whichever
    // puzzle a try carries and whether or not an answer came back.
    const submission = newId();

    const busy = (button, on) => {
      button.disabled = on;
      if (on) button.setAttribute("aria-busy", "true");
      else button.removeAttribute("aria-busy");
    };

    async function load(offset, quiet = false) {
      turn += 1;
      const mine = turn;
      busy(more.firstElementChild, true);
      list.setAttribute("aria-busy", "true");
      let answer = {};
      try {
        const sorted = sort ? sort.value : "recent";
        const last = (offset && list.lastElementChild?.dataset.rvId) || "";
        const after = last ? `&after=${encodeURIComponent(last)}` : "";
        answer = await ask(
          `${api}?product=${product}&sort=${sorted}&stars=${stars}&offset=${offset}${after}`,
        );
      } catch {
        answer = {};
      }
      if (mine !== turn) return;
      busy(more.firstElementChild, false);
      list.removeAttribute("aria-busy");
      find("wait")?.remove();
      const read = answer.kind === "reviews";
      if (read) {
        if (!offset) list.replaceChildren();
        list.append(...answer.reviews.map((review) => drawn(root, review)));
        next = answer.next ?? null;
        more.hidden = next === null;
      }
      const none = list.children.length ? "" : say("none_match");
      status.textContent = read ? none : quiet ? "" : say("load_failed");
      status.hidden = !status.textContent;
    }

    function filter(chosen) {
      stars = chosen;
      bars.forEach((bar) =>
        bar.setAttribute("aria-pressed", String(Number(bar.dataset.rvStars) === stars)),
      );
      all.hidden = !stars;
      void load(0);
    }

    const prepare = () => {
      solved ??= ask(`${api}?part=puzzle`, posting({}))
        .then((answer) => solve(answer.puzzle))
        .catch(() => {
          solved = null;
        });
      return solved;
    };

    async function attempt() {
      const typed = new FormData(form);
      return ask(
        api,
        posting({
          product,
          rating: Number(typed.get("rating")),
          name: typed.get("name"),
          email: typed.get("email"),
          body: typed.get("body"),
          website: typed.get("website"),
          submission,
          puzzle: await prepare(),
        }),
      );
    }

    function thank(answer) {
      if (answer.published) {
        find("none")?.remove();
        void load(0, true);
      }
      find("write").hidden = true;
      if (open) open.hidden = true;
      const done = find("done");
      done.textContent = say(answer.published ? "thanks_shown" : "thanks_waiting");
      done.hidden = false;
      done.focus();
    }

    function refuse(code) {
      const field = [...form.querySelectorAll("[data-rv-field]")].find(
        (candidate) => candidate.dataset.rvField === code,
      );
      if (!field) {
        alert.textContent = say(code);
        alert.hidden = false;
        return;
      }
      const error = field.querySelector("[data-rv-error]");
      error.textContent = say(code);
      error.hidden = false;
      const inputs = field.querySelectorAll("input, textarea");
      inputs.forEach((input) => input.setAttribute("aria-invalid", "true"));
      inputs[0].focus();
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      const label = send.textContent;
      busy(send, true);
      send.textContent = say("sending");
      alert.hidden = true;
      form.querySelectorAll("[data-rv-error]").forEach((error) => {
        error.hidden = true;
      });
      form
        .querySelectorAll("[aria-invalid]")
        .forEach((input) => input.removeAttribute("aria-invalid"));
      let answer = {};
      try {
        answer = await attempt();
        if (answer.code === "puzzle" || answer.code === "expired") {
          solved = null;
          answer = await attempt();
        }
      } catch {
        answer = {};
      }
      busy(send, false);
      send.textContent = label;
      if (answer.kind === "saved") thank(answer);
      else refuse(answer.code);
    });
    ["focusin", "pointerdown"].forEach((touch) =>
      form.addEventListener(touch, prepare, { once: true }),
    );
    bars.forEach((bar) =>
      bar.addEventListener("click", () => {
        const chosen = Number(bar.dataset.rvStars);
        filter(chosen === stars ? 0 : chosen);
      }),
    );
    all?.addEventListener("click", () => {
      filter(0);
      (sort ?? bars[0])?.focus();
    });
    sort?.addEventListener("change", () => load(0));
    more.firstElementChild.addEventListener("click", () => load(next ?? 0));
    root.querySelectorAll("time[datetime]").forEach(dated);
    // Only with the form behind a button.
    open?.addEventListener("click", () => {
      const write = find("write");
      write.hidden = !write.hidden;
      open.setAttribute("aria-expanded", String(!write.hidden));
      if (!write.hidden) form.querySelector("input").focus();
    });
    if (open) open.disabled = false;
    send.disabled = false;
    if (find("wait") && !list.children.length) void load(0, true);
  }

  const begin = () => document.querySelectorAll("[data-rv-api]").forEach(start);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();
  document.addEventListener("shopify:section:load", begin);
})();
