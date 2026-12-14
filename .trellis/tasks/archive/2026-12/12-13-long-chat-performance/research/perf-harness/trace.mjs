// Records a Chrome trace for one scenario and prints renderer-main-thread
// self time per trace event name.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";

const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url)));
const BASE = "http://localhost:3101";
const TURNS = Number(process.env.TURNS ?? 400);
const SCENARIO = process.env.SCENARIO ?? "scroll";
const tid = seeded.topics[TURNS];
const expected = TURNS * 2;

const browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
await context.addCookies(seeded.cookie.split("; ").map((p) => { const i = p.indexOf("="); return { name: p.slice(0, i), value: p.slice(i + 1), domain: "localhost", path: "/" }; }));
const page = await context.newPage();
const url = (t) => `${BASE}/assistant/${seeded.assistantId}/${t}`;
const rendered = (n) => page.waitForFunction((k) => document.querySelectorAll("[data-message-key]").length >= k, n, { timeout: 180000, polling: 100 });

await page.goto(url(SCENARIO === "switch" ? seeded.topics[10] : tid));
await rendered(SCENARIO === "switch" ? 20 : expected);
await page.waitForTimeout(3000);
const categories = ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink", "cc", "input", "toplevel", "v8.execute", "disabled-by-default-devtools.timeline.invalidationTracking"];
await browser.startTracing(page, { categories });
const t0 = Date.now();
if (SCENARIO === "switch") {
  await page.locator(`a[href$="/${tid}"]`).first().click();
  await rendered(expected);
  await page.waitForTimeout(2500);
} else if (SCENARIO === "stream") {
  await page.locator("textarea").first().fill("Stream test please");
  const before = await page.evaluate(() => document.querySelectorAll("[data-message-key]").length);
  await page.keyboard.press("Enter");
  await rendered(before + 2);
  await page.waitForFunction(() => !document.querySelector('[aria-live="polite"]')?.textContent, null, { timeout: 180000, polling: 200 });
} else if (SCENARIO === "type") {
  await page.locator("textarea").first().click();
  await page.keyboard.type("measuring input latency in a long topic", { delay: 40 });
} else {
  const b = await page.locator("[data-message-key]").last().boundingBox();
  await page.mouse.move(b.x + 50, 400);
  for (let i = 0; i < 160; i += 1) {
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(16);
  }
}
const buf = await browser.stopTracing();
const wall = Date.now() - t0;
await browser.close();
writeFileSync(new URL(`./trace-${SCENARIO}-${TURNS}.json`, import.meta.url), buf);

const { traceEvents } = JSON.parse(buf.toString());
const mainTid = traceEvents.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain" && traceEvents.some((x) => x.pid === e.pid && x.name === "FunctionCall"));
const evs = traceEvents.filter((e) => e.pid === mainTid.pid && e.tid === mainTid.tid && e.ph === "X" && e.dur !== undefined).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
const self = new Map();
const stack = [];
for (const e of evs) {
  while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
  const parent = stack.at(-1);
  if (parent) self.set(parent.name, (self.get(parent.name) ?? 0) - e.dur);
  self.set(e.name, (self.get(e.name) ?? 0) + e.dur);
  stack.push(e);
}
const tasks = evs.filter((e) => e.name === "ThreadControllerImpl::RunTask" || e.name === "RunTask");
const busy = tasks.reduce((a, e) => a + e.dur, 0) / 1000;
// Style invalidation reasons (what made the browser restyle).
const inv = new Map();
for (const e of traceEvents) {
  if (e.name === "StyleRecalcInvalidationTracking" || e.name === "StyleInvalidatorInvalidationTracking") {
    const reason = `${e.name.replace("InvalidationTracking", "")}: ${e.args?.data?.reason ?? e.args?.data?.changedClass ?? e.args?.data?.changedAttribute ?? "?"} ${e.args?.data?.nodeName ?? ""}`;
    inv.set(reason, (inv.get(reason) ?? 0) + 1);
  }
}
const top = [...self].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${(v / 1000).toFixed(0).padStart(7)}ms  ${k}`);
const out = [`scenario=${SCENARIO} turns=${TURNS} wall=${wall}ms mainBusy=${busy.toFixed(0)}ms`, ...top, "-- style invalidations --", ...[...inv].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${String(v).padStart(7)}  ${k}`)].join("\n");
console.log(out);
writeFileSync(new URL(`./trace-${SCENARIO}-${TURNS}.txt`, import.meta.url), out);
