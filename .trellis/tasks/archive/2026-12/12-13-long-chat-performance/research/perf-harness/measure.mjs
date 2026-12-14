// Drives the perf build with Chromium and records main-thread cost for topic
// entry (SPA switch + full load), wheel scrolling, streaming and typing.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { swipeDown } from "./swipe.mjs";

const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url)));
const BASE = process.env.BASE ?? "http://localhost:3101";
const PROFILE = process.env.PROFILE ?? "desktop"; // desktop | mobile
const THROTTLE = PROFILE === "mobile" ? 4 : 1;
const SIZES = (process.env.SIZES ?? "25,50,100,200,400,800").split(",").map(Number);
const SCENARIOS = (process.env.SCENARIOS ?? "switch,load,scroll,stream,type").split(",");
const SMALL = seeded.topics[10];
const PROFILE_LABEL = process.env.LABEL ?? "";

const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  headless: process.env.HEADED ? false : true,
  args: ["--enable-precise-memory-info", "--js-flags=--expose-gc"],
});
const context = await browser.newContext(
  PROFILE === "mobile"
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: "zh-CN" }
    : { viewport: { width: 1440, height: 900 }, locale: "zh-CN" },
);
await context.addCookies(
  seeded.cookie.split("; ").map((pair) => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "localhost", path: "/" };
  }),
);
// Long tasks, per-frame timing and event timing, buffered from page start.
await context.addInitScript(() => {
  window.__lt = [];
  window.__ev = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__lt.push({ start: e.startTime, dur: e.duration });
  }).observe({ type: "longtask", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__ev.push({ name: e.name, dur: e.duration, start: e.startTime });
  }).observe({ type: "event", durationThreshold: 16, buffered: true });
  window.__frames = null;
  window.__startFrames = () => {
    window.__frames = [];
    let last = performance.now();
    const tick = (now) => {
      if (!window.__frames) return;
      window.__frames.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  window.__stopFrames = () => {
    const f = window.__frames ?? [];
    window.__frames = null;
    return f;
  };
});

const VARIANT = (process.env.VARIANT ?? "").split(",").filter(Boolean);
if (VARIANT.length) {
  await context.addInitScript((variant) => {
    const apply = () => {
      if (variant.includes("cv") && !document.getElementById("__cv")) {
        const style = document.createElement("style");
        style.id = "__cv";
        style.textContent = "article[data-message-key] { content-visibility: auto; contain-intrinsic-size: auto 600px; }";
        document.head.append(style);
      }
      if (variant.includes("nohas")) {
        for (const el of document.querySelectorAll(".group\\/sidebar-wrapper")) el.classList.remove("has-data-[variant=inset]:bg-sidebar");
      }
    };
    document.addEventListener("DOMContentLoaded", () => {
      apply();
      new MutationObserver(apply).observe(document.body, { childList: true });
      setInterval(apply, 500);
    });
  }, VARIANT);
}
if (process.env.NOCV) await context.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "[data-message-key]{content-visibility:visible !important}"; document.head.append(st); }); });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");
if (THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });

async function metrics() {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}
function diff(a, b) {
  const ms = (k) => Math.round((b[k] - a[k]) * 1000);
  return { task: ms("TaskDuration"), script: ms("ScriptDuration"), layout: ms("LayoutDuration"), style: ms("RecalcStyleDuration"), layouts: b.LayoutCount - a.LayoutCount };
}
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]);
};
async function longTasksSince(t) {
  const lt = await page.evaluate((since) => window.__lt.filter((e) => e.start >= since), t);
  return { count: lt.length, sum: Math.round(lt.reduce((a, e) => a + e.dur, 0)), max: Math.round(Math.max(0, ...lt.map((e) => e.dur))), tbt: Math.round(lt.reduce((a, e) => a + Math.max(0, e.dur - 50), 0)) };
}
async function waitQuiet(quietMs = 1500, timeout = 120000) {
  // Settled = no long task started within the last `quietMs`.
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const idle = await page.evaluate((q) => {
      const last = window.__lt.at(-1);
      return !last || performance.now() - (last.start + last.dur) > q;
    }, quietMs);
    if (idle) return;
    await page.waitForTimeout(250);
  }
}
const now = () => page.evaluate(() => performance.now());
const rowCount = () => page.evaluate(() => document.querySelectorAll("[data-message-key]").length);
const domInfo = () =>
  page.evaluate(() => ({ nodes: document.getElementsByTagName("*").length, heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576) }));
const scroller = `(() => { const el = document.querySelector("[data-message-key]"); let n = el; while (n && !(n.scrollHeight > n.clientHeight && getComputedStyle(n).overflowY === "auto")) n = n.parentElement; return n; })()`;

const topicUrl = (tid) => `${BASE}/assistant/${seeded.assistantId}/${tid}`;
const results = [];

for (const turns of SIZES) {
  const tid = seeded.topics[turns];
  // The list mounts only the newest messages; older ones join while scrolling up.
  const expected = Math.min(turns * 2, 40);
  const row = { profile: PROFILE, variant: VARIANT.join("+") || "baseline", turns, messages: expected };

  if (SCENARIOS.includes("load")) {
    await page.goto("about:blank");
    await cdp.send("HeapProfiler.collectGarbage");
    const m0 = await metrics();
    const t0 = Date.now();
    await page.goto(topicUrl(tid));
    await page.waitForFunction((n) => document.querySelectorAll("[data-message-key]").length >= n, expected, { timeout: 180000, polling: 100 });
    const rendered = Date.now() - t0;
    await waitQuiet();
    const m1 = await metrics();
    row.load = { renderedMs: rendered, settledMs: Date.now() - t0 - 1500, ...diff(m0, m1), lt: await longTasksSince(0), ...(await domInfo()) };
  }

  if (SCENARIOS.includes("switch")) {
    await page.goto(topicUrl(SMALL));
    await page.waitForFunction(() => document.querySelectorAll("[data-message-key]").length >= 20, null, { timeout: 60000 });
    await waitQuiet();
    await cdp.send("HeapProfiler.collectGarbage");
    const link = page.locator(`a[href$="/${tid}"]`).first();
    if (PROFILE === "mobile") {
      // Mobile sidebar is a drawer; navigate with the client router instead.
      await page.evaluate((href) => window.next?.router?.push(href), new URL(topicUrl(tid)).pathname);
    }
    const m0 = await metrics();
    const t0p = await now();
    const t0 = Date.now();
    if (PROFILE !== "mobile") await link.click();
    await page.waitForFunction((n) => document.querySelectorAll("[data-message-key]").length >= n, expected, { timeout: 180000, polling: 100 });
    const rendered = Date.now() - t0;
    await waitQuiet();
    const m1 = await metrics();
    row.switch = { renderedMs: rendered, ...diff(m0, m1), lt: await longTasksSince(t0p), ...(await domInfo()) };
  }

  if (!SCENARIOS.some((s) => ["scroll", "stream", "type"].includes(s))) {
    results.push(row);
    console.log(JSON.stringify(row));
    continue;
  }
  if ((await rowCount()) < expected) {
    await page.goto(topicUrl(tid));
    await page.waitForFunction((n) => document.querySelectorAll("[data-message-key]").length >= n, expected, { timeout: 180000 });
    await waitQuiet();
  }

  if (SCENARIOS.includes("scroll")) {
    const box = await page.evaluate(`(() => { const r = ${scroller}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: ${scroller}.scrollHeight }; })()`);
    await page.mouse.move(PROFILE === "mobile" ? box.x : 1415, box.y);
    const m0 = await metrics();
    const t0p = await now();
    await page.evaluate(() => window.__startFrames());
    // ~4s of continuous upward wheel input, 300px per event.
    const steps = 160;
    for (let i = 0; i < steps; i += 1) {
      if (PROFILE === "mobile") await swipeDown(cdp, 300, 195, 150, 4);
      else await page.mouse.wheel(0, -300);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(300);
    const frames = await page.evaluate(() => window.__stopFrames());
    const m1 = await metrics();
    const top = await page.evaluate(`${scroller}.scrollTop`);
    row.scroll = { scrollHeight: box.h, scrolledPx: Math.round(box.h - top), frames: frames.length, p50: pct(frames, 0.5), p95: pct(frames, 0.95), max: Math.round(Math.max(...frames)), jank50: frames.filter((f) => f > 50).length, ...diff(m0, m1), lt: await longTasksSince(t0p) };
    // Jump to the very top (scrollbar drag) and back to the bottom.
    await page.evaluate(() => window.__startFrames());
    const tj = await now();
    await page.evaluate(`${scroller}.scrollTop = 0`);
    await page.waitForTimeout(800);
    await page.evaluate(`${scroller}.scrollTop = ${scroller}.scrollHeight`);
    await page.waitForTimeout(800);
    const jf = await page.evaluate(() => window.__stopFrames());
    row.jump = { max: Math.round(Math.max(...jf)), jank50: jf.filter((f) => f > 50).length, lt: await longTasksSince(tj) };
    await waitQuiet(1000);
  }

  if (SCENARIOS.includes("type")) {
    const box = page.locator("textarea").first();
    await box.click();
    await page.evaluate(() => (window.__ev.length = 0));
    await page.keyboard.type("这是一段用来测量输入延迟的文字 measuring input latency here", { delay: 40 });
    const ev = await page.evaluate(() => window.__ev.filter((e) => ["keydown", "keypress", "keyup", "input", "beforeinput"].includes(e.name)));
    const durs = ev.map((e) => e.dur);
    row.type = { slowEvents: ev.length, p95: pct(durs, 0.95), max: Math.round(Math.max(0, ...durs)) };
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
  }

  if (SCENARIOS.includes("stream")) {
    await page.evaluate(`${scroller}.scrollTop = ${scroller}.scrollHeight`);
    await waitQuiet(800);
    const box = page.locator("textarea").first();
    await box.fill("Stream test please");
    const m0 = await metrics();
    const t0p = await now();
    const t0 = Date.now();
    await page.evaluate(() => window.__startFrames());
    const before = await rowCount();
    if (PROFILE === "mobile") await page.locator('button[aria-label="发送"]').click();
    else await page.keyboard.press("Enter");
    await page.waitForFunction((n) => document.querySelectorAll("[data-message-key]").length >= n, before + 2, { timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('[aria-live="polite"]')?.textContent, null, { timeout: 180000, polling: 200 });
    const dur = Date.now() - t0;
    const frames = await page.evaluate(() => window.__stopFrames());
    const m1 = await metrics();
    const d = diff(m0, m1);
    row.stream = { durMs: dur, busyPct: Math.round((d.task / dur) * 100), p95: pct(frames, 0.95), max: Math.round(Math.max(...frames)), jank50: frames.filter((f) => f > 50).length, ...d, lt: await longTasksSince(t0p) };
    await waitQuiet(1000);
  }
  results.push(row);
  console.log(JSON.stringify(row));
}

writeFileSync(new URL(`./results-${PROFILE}${VARIANT.length ? "-" + VARIANT.join("+") : ""}-${Date.now()}.json`, import.meta.url), JSON.stringify(results, null, 2));
await browser.close();
