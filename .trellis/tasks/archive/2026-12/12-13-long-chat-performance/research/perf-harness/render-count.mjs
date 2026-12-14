// Counts which React components actually re-render per commit during a
// scenario, via a stub React DevTools hook (works on production builds).
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";

const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url)));
const TURNS = Number(process.env.TURNS ?? 100);
const SCENARIO = process.env.SCENARIO ?? "stream";
const tid = seeded.topics[TURNS];

const browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
await context.addCookies(seeded.cookie.split("; ").map((p) => { const i = p.indexOf("="); return { name: p.slice(0, i), value: p.slice(i + 1), domain: "localhost", path: "/" }; }));
await context.addInitScript(() => {
  const seen = new WeakMap();
  window.__counts = new Map();
  window.__commits = 0;
  window.__countOn = false;
  const nameOf = (t) => (typeof t === "function" ? t.displayName || t.name : t && (t.displayName || nameOf(t.type) || nameOf(t.render))) || null;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(),
    supportsFiber: true,
    isDisabled: false,
    inject(r) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; },
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
    onCommitFiberRoot(_id, root) {
      if (!window.__countOn) return;
      const priming = !window.__primed;
      window.__primed = true;
      if (!priming) window.__commits += 1;
      const per = { t: Math.round(performance.now() - (window.__t0 ?? 0)) };
      window.__per = window.__per ?? [];
      if (!priming) window.__per.push(per);
      const stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        if (typeof f.type === "function" || (f.type && typeof f.type === "object")) {
          const prev = seen.get(f) ?? (f.alternate && seen.get(f.alternate));
          const rendered = prev ? prev[0] !== f.memoizedProps || prev[1] !== f.memoizedState : f.alternate !== null;
          seen.set(f, [f.memoizedProps, f.memoizedState]);
          if (rendered && !priming) {
            const n = nameOf(f.type) ?? "?";
            window.__counts.set(n, (window.__counts.get(n) ?? 0) + 1);
            if (n === "MessageItem" || n === "Block" || n === "MessageRow" || n === "MessageTimestamp" || n === "ChatView") per[n] = (per[n] ?? 0) + 1;
          }
        }
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
      }
    },
  };
});
const page = await context.newPage();
await page.goto(`http://localhost:3101/assistant/${seeded.assistantId}/${tid}`);
await page.waitForFunction((k) => document.querySelectorAll("[data-message-key]").length >= k, Math.min(TURNS * 2, 40), { timeout: 180000 });
await page.waitForTimeout(3000);
// Prime the WeakMap with the settled tree so the first measured commit is accurate.
await page.evaluate(() => { window.__countOn = true; });
await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
const rows = await page.evaluate(() => document.querySelectorAll("[data-message-key]").length);
if (SCENARIO === "stream") {
  await page.locator("textarea").first().fill("Stream test please");
  await page.evaluate(() => { window.__counts.clear(); window.__commits = 0; window.__per = []; window.__t0 = performance.now(); });
  await page.keyboard.press("Enter");
  await page.waitForFunction((k) => document.querySelectorAll("[data-message-key]").length >= k, rows + 2, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('[aria-live="polite"]')?.textContent, null, { timeout: 180000, polling: 200 });
} else {
  await page.locator("textarea").first().click();
  await page.evaluate(() => { window.__counts.clear(); window.__commits = 0; window.__per = []; });
  await page.keyboard.type("abcdefghijklmnopqrst", { delay: 60 });
}
const out = await page.evaluate(() => ({ per: window.__per, commits: window.__commits, top: [...window.__counts].sort((a, b) => b[1] - a[1]).slice(0, 40) }));
console.log(`scenario=${SCENARIO} turns=${TURNS} rows=${rows} commits=${out.commits}`);
console.log("max per commit:", JSON.stringify(["MessageRow","MessageItem","ChatView","Block","MessageTimestamp"].map((k) => [k, Math.max(0, ...out.per.map((p) => p[k] ?? 0)), out.per.reduce((a, p) => a + (p[k] ?? 0), 0)])));
console.log("full passes (MessageItem > 50):", out.per.map((p, i) => ({ i, ...p })).filter((p) => (p.MessageItem ?? 0) > 5).map((p) => JSON.stringify(p)).join(" "));
console.log("rows/commit while streaming:", out.per.slice(10, 15).map((p) => JSON.stringify(p)).join(" "));
for (const [n, c] of out.top) console.log(`${String(c).padStart(8)}  ${(c / out.commits).toFixed(1).padStart(7)}/commit  ${n}`);
await browser.close();
