// Injected by notify-test.mjs. Sends one message per step, then leaves the last (long) turn running.
(() => {
  const plan = window.__PLAN__;
  if (window !== window.top || !location.protocol.startsWith("http") || window.__planStarted) return;
  window.__planStarted = true;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (check, what) => {
    const end = Date.now() + 40_000;
    for (;;) {
      const value = check();
      if (value) return value;
      if (Date.now() > end) throw new Error(`timeout: ${what}`);
      await sleep(50);
    }
  };
  const report = (type, data) => fetch(plan.report, { method: "POST", body: JSON.stringify({ label: plan.label, type, at: Date.now(), ...data }) });
  const run = async () => {
    await until(() => document.body, "body");
    if (location.pathname.startsWith("/sign-in")) {
      await fetch("/api/auth/sign-in/username", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "bench", password: "bench-password" }) });
      location.href = "/";
      return;
    }
    const index = Number(sessionStorage.getItem("step") ?? 0);
    const step = plan.steps[index];
    if (!step) return;
    if (location.pathname !== `/assistant/${step.assistantId}`) {
      location.href = `/assistant/${step.assistantId}`;
      return;
    }
    await until(() => document.querySelector("textarea"), "composer");
    await sleep(1_000);
    if (step.temporary) {
      (await until(() => [...document.querySelectorAll("button")].find((el) => el.textContent.trim() === "Temporary"), "temporary toggle")).click();
      await sleep(300);
    }
    // Looked up only now: switching to a temporary chat replaces the composer.
    const input = document.querySelector("textarea");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, `Notify ${step.name}`);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(300);
    [...input.closest("form").querySelectorAll("button")].filter((button) => !button.disabled).at(-1).click();
    if (index === 0) {
      const internals = window.__TAURI_INTERNALS__;
      void internals.invoke("plugin:window|close", { label: internals.metadata.currentWindow.label });
    }
    // Loading the next page earlier would drop the reply before its id arrives.
    // A temporary chat keeps its URL, so wait for the sent message and give the turn time to end.
    await until(() => (step.temporary ? document.body.innerText.includes(`Notify ${step.name}`) : location.pathname.split("/").length === 4), "turn announced");
    if (step.temporary) await sleep(12_000);
    sessionStorage.setItem("step", index + 1);
    await report("sent", { name: step.name, visible: document.visibilityState });
    if (plan.steps[index + 1]) location.href = `/assistant/${plan.steps[index + 1].assistantId}`;
  };
  run().catch((error) => report("error", { message: String(error), path: location.pathname, text: document.body?.innerText.slice(-400) }));
})();
