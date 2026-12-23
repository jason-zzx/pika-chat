// Runs inside the page in every shell. Needs window.__BENCH__ = { label, path, report }.
(() => {
  const bench = window.__BENCH__;
  if (!bench || window !== window.top || !location.protocol.startsWith("http") || window.__benchStarted) return;
  window.__benchStarted = true;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (check, what, timeout = 30_000) => {
    const end = performance.now() + timeout;
    for (;;) {
      const value = check();
      if (value) return value;
      if (performance.now() > end) throw new Error(`timeout: ${what}`);
      await sleep(20);
    }
  };
  const report = (type, data) =>
    fetch(bench.report, { method: "POST", body: JSON.stringify({ label: bench.label, type, at: Date.now(), ...data }) });

  // Frame gaps as seen by the main thread; `step` runs once per frame until it returns false.
  const frames = (step) =>
    new Promise((resolve, reject) => {
      const gaps = [];
      const stalls = [];
      let last = 0;
      // A covered window gets no frames at all; say so instead of hanging.
      const stalled = setInterval(() => {
        if (performance.now() - last < 5_000) return;
        clearInterval(stalled);
        reject(new Error(`no frames for 5 s, visibility=${document.visibilityState} focus=${document.hasFocus()}`));
      }, 1_000);
      last = performance.now();
      const tick = (now) => {
        gaps.push(now - last);
        if (now - last > 150) stalls.push({ ms: Math.round(now - last), diagrams: document.querySelectorAll('[data-streamdown="mermaid"] svg').length, tail: scroller().innerText.trim().slice(-60) });
        last = now;
        if (step(now)) return requestAnimationFrame(tick);
        clearInterval(stalled);
        gaps.shift();
        gaps.sort((a, b) => a - b);
        const at = (q) => Math.round(gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))] * 10) / 10;
        resolve({ count: gaps.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1), over33: gaps.filter((gap) => gap > 33.4).length, stalls });
      };
      requestAnimationFrame(tick);
    });

  const composer = () => document.querySelector("textarea");
  const scroller = () =>
    [...document.querySelectorAll(".thin-scrollbar.overflow-y-auto")].filter((el) => el.tagName !== "TEXTAREA").sort((a, b) => b.scrollHeight - a.scrollHeight)[0];

  const run = async () => {
    await until(() => document.body, "body");
    if (location.pathname.startsWith("/sign-in")) {
      const res = await fetch("/api/auth/sign-in/username", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "bench", password: "bench-password" }),
      });
      if (!res.ok) throw new Error(`sign-in ${res.status}`);
      await report("signed-in", {});
      location.href = bench.path;
      return;
    }
    await until(composer, "composer");
    if (location.pathname !== bench.path) {
      await report("ready", { path: location.pathname });
      await sleep(1_500);
      location.href = bench.path;
      return;
    }
    await until(() => document.body.innerText.includes("Section 60"), "conversation");
    const loadMs = Math.round(performance.now());
    await sleep(2_500);
    await report("loaded", { loadMs });

    if (bench.css) {
      document.head.append(Object.assign(document.createElement("style"), { textContent: bench.css }));
      await sleep(500);
    }
    const list = scroller();
    list.scrollTop = list.scrollHeight;
    await sleep(500);
    // Distance follows the clock, not the frame count, so a 120 Hz shell does not render more content.
    const from = list.scrollTop;
    const began = performance.now();
    const scroll = await frames((now) => {
      list.scrollTop = from - ((now - began) * 2.4);
      return now - began < 5_000;
    });
    if (bench.quick) {
      await report("result", {
        loadMs, scroll, dpr: devicePixelRatio, size: [innerWidth, innerHeight],
        // Containers next to drawn diagrams, to tell "not drawn" from "counted differently".
        mermaid: [...document.querySelectorAll('[data-streamdown^="mermaid"]')].map((el) => [el.dataset.streamdown, el.querySelectorAll("svg").length, Math.round(el.getBoundingClientRect().height)]),
      });
      return;
    }
    list.scrollTop = list.scrollHeight;
    await sleep(500);

    const input = composer();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "Run the benchmark answer");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(200);
    await report("stream-start", {});
    const submit = [...input.closest("form").querySelectorAll("button")].filter((button) => !button.disabled).at(-1);
    submit.click();
    let changed = performance.now();
    const observer = new MutationObserver(() => (changed = performance.now()));
    observer.observe(list, { childList: true, subtree: true, characterData: true });
    const started = performance.now();
    const stream = await frames((now) => now - started < 40_000 && !(document.body.innerText.includes("Nested 112") && performance.now() - changed > 1_000));
    observer.disconnect();
    await report("stream-end", {});
    await sleep(1_500);

    await report("result", {
      loadMs, scroll, stream,
      streamDone: document.body.innerText.includes("Nested 112"),
      rendered: {
        katex: document.querySelectorAll(".katex").length,
        mermaid: document.querySelectorAll('[data-streamdown="mermaid"] svg, svg[id^="mermaid"], svg[aria-roledescription]').length,
        code: document.querySelectorAll("pre").length,
        tables: document.querySelectorAll("table").length,
      },
      visible: document.visibilityState, focused: document.hasFocus(), dpr: devicePixelRatio, ua: navigator.userAgent,
      size: [innerWidth, innerHeight],
    });
  };
  run().catch((error) => report("error", { message: String(error), path: location.pathname, text: document.body?.innerText.slice(0, 300) }));
})();
