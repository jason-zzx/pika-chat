// CPU-profiles one scenario and attributes self time to npm packages /
// source files through the production source maps.
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "node:fs";
import { SourceMapConsumer } from "source-map-js";

const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url)));
const BASE = "http://localhost:3101";
const TURNS = Number(process.env.TURNS ?? 200);
const SCENARIO = process.env.SCENARIO ?? "switch"; // switch | stream | scroll
const THROTTLE = Number(process.env.THROTTLE ?? 1);
const tid = seeded.topics[TURNS];
const expected = TURNS * 2;

const browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
await context.addCookies(seeded.cookie.split("; ").map((p) => { const i = p.indexOf("="); return { name: p.slice(0, i), value: p.slice(i + 1), domain: "localhost", path: "/" }; }));
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
if (THROTTLE > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
const url = (t) => `${BASE}/assistant/${seeded.assistantId}/${t}`;
const rendered = (n) => page.waitForFunction((k) => document.querySelectorAll("[data-message-key]").length >= k, n, { timeout: 180000, polling: 100 });

await page.goto(url(SCENARIO === "switch" ? seeded.topics[10] : tid));
await rendered(SCENARIO === "switch" ? 20 : expected);
await page.waitForTimeout(3000);
await cdp.send("Profiler.enable");
await cdp.send("Profiler.setSamplingInterval", { interval: 250 });
await cdp.send("Profiler.start");
const t0 = Date.now();
if (SCENARIO === "switch") {
  await page.locator(`a[href$="/${tid}"]`).first().click();
  await rendered(expected);
  await page.waitForTimeout(2500);
} else if (SCENARIO === "stream") {
  const box = page.locator("textarea").first();
  await box.fill("Stream test please");
  const before = await page.evaluate(() => document.querySelectorAll("[data-message-key]").length);
  await page.keyboard.press("Enter");
  await rendered(before + 2);
  await page.waitForFunction(() => !document.querySelector('[aria-live="polite"]')?.textContent, null, { timeout: 180000, polling: 200 });
} else if (SCENARIO === "type") {
  await page.locator("textarea").first().click();
  await page.keyboard.type("measuring input latency in a long topic", { delay: 40 });
} else {
  const el = page.locator("[data-message-key]").last();
  const b = await el.boundingBox();
  await page.mouse.move(b.x + 50, 400);
  for (let i = 0; i < 160; i += 1) {
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(16);
  }
}
const { profile } = await cdp.send("Profiler.stop");
const wall = Date.now() - t0;
await browser.close();

// Self time per node.
const self = new Map();
for (let i = 0; i < profile.samples.length; i += 1) {
  const id = profile.samples[i];
  self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
}
const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);

const maps = new Map();
async function consumer(src) {
  if (!maps.has(src)) {
    const js = await (await fetch(src)).text();
    const ref = js.match(/sourceMappingURL=(\S+)\s*$/)?.[1];
    const res = ref ? await fetch(new URL(ref, src)) : null;
    maps.set(src, res?.ok ? new SourceMapConsumer(await res.json()) : null);
  }
  return maps.get(src);
}
function bucketOf(source) {
  const m = source.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/);
  if (m) return m[1];
  const s = source.match(/src\/(.+)$/);
  return s ? `src/${s[1]}` : source;
}
const byBucket = new Map();
const byFn = new Map();
let total = 0;
for (const [id, ms] of self) {
  total += ms;
  let node = nodes.get(id);
  const ownName = node.callFrame.functionName || node.callFrame.url ? node.callFrame.functionName : "";
  // Native builtins (no url) are charged to the nearest JS caller.
  while (node && !node.callFrame.url && parent.has(node.id) && !["(program)", "(garbage collector)", "(idle)", "(root)"].includes(node.callFrame.functionName)) {
    node = nodes.get(parent.get(node.id));
  }
  let bucket = node.callFrame.functionName || "(anonymous)";
  let fn = bucket;
  if (node.callFrame.url) {
    const c = await consumer(node.callFrame.url);
    const pos = c?.originalPositionFor({ line: node.callFrame.lineNumber + 1, column: node.callFrame.columnNumber });
    bucket = pos?.source ? bucketOf(pos.source) : node.callFrame.url.replace(/.*\//, "");
    fn = `${pos?.name ?? node.callFrame.functionName ?? "?"} @ ${pos?.source ? pos.source.replace(/.*node_modules\//, "").replace(/^.*?src\//, "src/") : bucket}:${pos?.line ?? ""}`;
  }
  byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + ms);
  byFn.set(fn, (byFn.get(fn) ?? 0) + ms);
  void ownName;
}
const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(6)}ms ${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
const out = [`scenario=${SCENARIO} turns=${TURNS} throttle=${THROTTLE} wall=${wall}ms sampled=${total.toFixed(0)}ms`, "-- by package/file --", ...top(byBucket, 30), "-- by function --", ...top(byFn, 40)].join("\n");
console.log(out);
writeFileSync(new URL(`./profile-${SCENARIO}-${TURNS}.txt`, import.meta.url), out);
