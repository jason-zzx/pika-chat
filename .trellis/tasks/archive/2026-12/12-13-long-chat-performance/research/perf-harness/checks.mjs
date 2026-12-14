// Real-browser checks of the scroll contracts and the tail window.
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { swipeDown } from "./swipe.mjs";

const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url)));
const BASE = process.env.BASE ?? "http://localhost:3101";
const ONLY = (process.env.ONLY ?? "").split(",").filter(Boolean);
const quoteInfo = JSON.parse(process.env.QUOTE ?? "{}");
const topicUrl = (n) => `${BASE}/assistant/${seeded.assistantId}/${seeded.topics[n]}`;
const browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` });
const cookies = seeded.cookie.split("; ").map((pair) => { const i = pair.indexOf("="); return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "localhost", path: "/" }; });

async function newPage(mobile = false) {
  const context = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "zh-CN" }
    : { viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  await context.addCookies(cookies);
  await context.addInitScript(() => {
    window.__lt = [];
    new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__lt.push({ start: e.startTime, dur: e.duration }); }).observe({ type: "longtask", buffered: true });
  });
  if (process.env.NOCV) await context.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { const st = document.createElement("style"); st.textContent = "[data-message-key]{content-visibility:visible !important}"; document.head.append(st); }); });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("  [pageerror]", e.message));
  return page;
}
const SCROLLER = `(() => { const el = document.querySelector("[data-message-key]"); let n = el; while (n && !(n.scrollHeight > n.clientHeight && getComputedStyle(n).overflowY === "auto")) n = n.parentElement; return n; })()`;
const rows = (page) => page.evaluate(() => document.querySelectorAll("[data-message-key]").length);
const dist = (page) => page.evaluate(`(() => { const s = ${SCROLLER}; return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight); })()`);
async function open(page, n, query = "") {
  await page.goto(topicUrl(n) + query);
  await page.waitForFunction(() => document.querySelectorAll("[data-message-key]").length >= 20, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
}
const results = [];
async function check(name, fn) {
  if (ONLY.length && !ONLY.includes(name)) return;
  try {
    const detail = await fn();
    console.log(`PASS ${name}`, detail ? JSON.stringify(detail) : "");
    results.push([name, true, detail]);
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`);
    results.push([name, false, e.message]);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

await check("entry-lands-at-bottom", async () => {
  const page = await newPage();
  await open(page, 400);
  const d1 = await dist(page);
  await page.waitForTimeout(3000); // idle highlighting + layout settling
  const d2 = await dist(page);
  const n = await rows(page);
  assert(n === 40, `rows ${n}`);
  assert(d1 < 32 && d2 < 32, `distance ${d1}/${d2}`);
  await page.context().close();
  return { rows: n, d1, d2 };
});

await check("scroll-up-expansion-stable", async () => {
  const page = await newPage();
  await open(page, 400);
  await page.mouse.move(1415, 450);
  await page.mouse.wheel(0, -5); // a real gesture releases the follow pin
  await page.waitForTimeout(300);
  // Scroll up 100px per frame (instant, so every anchor shift is layout, not input)
  // and track the article at a fixed viewport line: its on-screen movement must equal the scroll.
  const out = await page.evaluate(`(async () => {
    const el = document.querySelector("[data-message-key]"); let s = el;
    while (s && !(s.scrollHeight > s.clientHeight && getComputedStyle(s).overflowY === "auto")) s = s.parentElement;
    const STEP = 100; const dev = []; let anchor = null, last = 0, frames = 0, expansions = 0, lastRows = document.querySelectorAll("[data-message-key]").length;
    const pick = () => { const r = s.getBoundingClientRect(); const arts = [...document.querySelectorAll("[data-message-key]")]; return arts.find((x) => { const b = x.getBoundingClientRect(); return b.top <= r.top + 300 && b.bottom >= r.top + 300; }) ?? arts[0]; };
    await new Promise((resolve) => {
      const tick = () => {
        if (frames > 0) dev.push(anchor.getBoundingClientRect().top - last - STEP);
        const r = s.getBoundingClientRect(); const b = anchor ? anchor.getBoundingClientRect() : null;
        if (!anchor || b.bottom < r.top + 80 || b.top > r.bottom - 80) { anchor = pick(); if (frames > 0) dev.pop(); }
        last = anchor.getBoundingClientRect().top;
        s.scrollBy(0, -STEP);
        const n = document.querySelectorAll("[data-message-key]").length;
        if (n !== lastRows) { expansions += 1; lastRows = n; }
        frames += 1;
        if (frames > 1200 || s.scrollTop <= 0 || expansions >= 8) resolve(); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const bad = dev.filter((x) => Math.abs(x) > 3);
    return { frames, expansions, rows: lastRows, jumps: bad.length, vals: bad.slice(0, 8).map(Math.round), max: Math.round(Math.max(0, ...dev.map(Math.abs)) * 10) / 10 };
  })()`);
  assert(out.expansions >= 5, "no expansions " + JSON.stringify(out));
  assert(out.jumps === 0, "content jumped " + JSON.stringify(out));
  await page.context().close();
  return out;
});

await check("expansion-batch-long-tasks-mobile", async () => {
  const page = await newPage(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await open(page, 400);
  const t0 = await page.evaluate(() => performance.now());
  let batches = 0, last = await rows(page);
  for (let i = 0; i < 400 && batches < 8; i += 1) {
    await swipeDown(cdp, 500);
    await page.waitForTimeout(250);
    const n = await rows(page);
    if (n !== last) { batches += 1; last = n; }
  }
  const lt = await page.evaluate((since) => window.__lt.filter((e) => e.start >= since).map((e) => Math.round(e.dur)), t0);
  assert(batches >= 5, "no batches " + JSON.stringify({ batches, last }));
  const max = Math.max(0, ...lt);
  assert(max <= 400, `long task ${max}`);
  await page.context().close();
  return { batches, rows: last, longTasks: lt, max };
});

await check("send-to-top-follow-unpin-drain", async () => {
  const page = await newPage();
  await open(page, Number(process.env.SEND_TURNS ?? 25));
  const sampleUser = () => page.evaluate(`(() => { const s = ${SCROLLER}; const us = [...document.querySelectorAll('article[aria-label]')].filter((a) => a.querySelector("[data-quote-body]") && a.classList.contains("items-end")); const u = us.at(-1); return { top: Math.round(u.getBoundingClientRect().top - s.getBoundingClientRect().top), scrollTop: Math.round(s.scrollTop), d: Math.round(s.scrollHeight - s.scrollTop - s.clientHeight) }; })()`);
  await page.locator("textarea").first().fill("Send positioning check");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  const early = await sampleUser();
  assert(Math.abs(early.top - 16) <= 4, "sent message not at viewport top: " + JSON.stringify(early));
  // follow: wait until the reply outgrows the reserve; view should hold the tail
  await page.waitForTimeout(2500);
  const mid = await sampleUser();
  // wheel up unpins while streaming
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(100);
  const afterWheel = await sampleUser();
  await page.waitForTimeout(1500);
  const afterStream = await sampleUser();
  assert(afterStream.scrollTop <= afterWheel.scrollTop + 4, `view dragged back down ${JSON.stringify({ afterWheel, afterStream })}`);
  await page.waitForFunction(() => !document.querySelector('[aria-live="polite"]')?.textContent, null, { timeout: 60000 });
  // reserve drain: scroll up on a completed turn shrinks reply min-height by the scrolled distance
  const reserve = () => page.evaluate(() => { const a = [...document.querySelectorAll("article")].filter((x) => x.classList.contains("items-start")).at(-1); return parseFloat(a.style.minHeight) || 0; });
  await page.evaluate(`${SCROLLER}.scrollTop = ${SCROLLER}.scrollHeight`);
  await page.waitForTimeout(300);
  const r0 = await reserve();
  await page.mouse.wheel(0, -150);
  await page.waitForTimeout(500);
  const r1 = await reserve();
  await page.context().close();
  return { url: page.url().slice(-16), early, mid, afterWheel, afterStream, reserveBefore: r0, reserveAfter: r1 };
});

await check("viewport-resize-at-bottom (soft keyboard)", async () => {
  const page = await newPage(true);
  await open(page, 25);
  const d = [];
  d.push(await dist(page));
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(500);
  d.push(await dist(page));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  d.push(await dist(page));
  // scrolled up: must not be re-landed
  await page.mouse.move(195, 400);
  await page.mouse.wheel(0, -1500);
  await page.waitForTimeout(300);
  const before = await page.evaluate(`${SCROLLER}.scrollTop`);
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(500);
  const after = await page.evaluate(`${SCROLLER}.scrollTop`);
  assert(d.every((x) => x < 32), "not at bottom " + JSON.stringify(d));
  assert(Math.abs(after - before) < 40, `scrolled-up view moved ${before}->${after}`);
  await page.context().close();
  return { distances: d, scrolledUp: [before, after] };
});

await check("jump-chat-map", async () => {
  const page = await newPage();
  await open(page, 100);
  const before = await rows(page);
  await page.getByRole("button", { name: "聊天地图" }).click();
  const items = page.locator('[role=dialog] li button');
  const count = await items.count();
  assert(count > 100, "chat map count " + count);
  await items.nth(10).click();
  await page.waitForTimeout(2500);
  const info = await page.evaluate(`(() => { const s = ${SCROLLER}; const cTop = s.getBoundingClientRect().top; const first = [...document.querySelectorAll("[data-message-key]")]; const vis = first.find((a) => a.getBoundingClientRect().top >= cTop - 2); return { rows: first.length, topOffset: Math.round(vis.getBoundingClientRect().top - cTop), idx: first.indexOf(vis) }; })()`);
  assert(info.rows > before, "window did not expand");
  assert(Math.abs(info.topOffset - 16) <= 6, "landing off " + JSON.stringify(info));
  await page.context().close();
  return { before, ...info, mapRows: count };
});

await check("jump-deep-link-m", async () => {
  const page = await newPage();
  // pick a hidden message id from the DB list via the API
  const key = process.env.EARLY_KEY;
  await open(page, 100, `?m=${key}`);
  await page.waitForTimeout(800);
  const info = await page.evaluate((k) => {
    const el = [...document.querySelectorAll("[data-message-key]")].find((a) => a.dataset.messageKey === k);
    if (!el) return { found: false };
    const s = el.parentElement.closest("div.overflow-y-auto") ?? document.body;
    return { found: true, highlighted: el.className.includes("ring-primary/50"), top: Math.round(el.getBoundingClientRect().top - s.getBoundingClientRect().top), url: location.search };
  }, key);
  assert(info.found, "target not rendered");
  assert(info.highlighted, "not highlighted");
  await page.waitForTimeout(2600);
  const gone = await page.evaluate((k) => ![...document.querySelectorAll("[data-message-key]")].find((a) => a.dataset.messageKey === k).className.includes("ring-primary/50"), key);
  assert(gone, "highlight not cleared");
  await page.context().close();
  return info;
});

await check("jump-search-hit-nav", async () => {
  const page = await newPage();
  await open(page, 100);
  const ids = JSON.parse(process.env.EARLY_KEYS);
  await page.evaluate(([topic, hits]) => {
    sessionStorage.setItem("pika:search-hit-queue", JSON.stringify({ topicId: topic, hits, current: hits[1] }));
    window.next.router.push(location.pathname + "?m=" + hits[1]);
  }, [seeded.topics[100], ids]);
  await page.waitForTimeout(1200);
  const state = () => page.evaluate(`(() => { const hl = [...document.querySelectorAll("[data-message-key]")].find((a) => a.className.includes("ring-primary/50")); const nav = document.body.innerText.match(/(\\d+)\\s*\\/\\s*(\\d+)/); return { hl: hl?.dataset.messageKey, rows: document.querySelectorAll("[data-message-key]").length }; })()`);
  const s1 = await state();
  assert(s1.hl === ids[1], "first hit not highlighted " + JSON.stringify(s1));
  await page.getByRole("button", { name: "上一条" }).click();
  await page.waitForTimeout(900);
  const s2 = await state();
  await page.getByRole("button", { name: "下一条" }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "下一条" }).click();
  await page.waitForTimeout(900);
  const s3 = await state();
  assert(s2.hl === ids[0] && s3.hl === ids[2], "nav targets " + JSON.stringify({ s1, s2, s3, ids }));
  await page.context().close();
  return { s1, s2, s3 };
});

await check("jump-quote", async () => {
  const page = await newPage();
  await open(page, 100);
  const before = await rows(page);
  const card = page.getByRole("button", { name: /^(Jump|跳转)/ }).first();
  const count = await card.count();
  assert(count > 0, "no quote card");
  await card.click();
  await page.waitForTimeout(2200 - 1700);
  await page.waitForTimeout(100);
  const info = await page.evaluate(`(() => { const s = ${SCROLLER}; const flash = [...document.querySelectorAll(".animate-quote-flash")]; const a = [...document.querySelectorAll("[data-message-key]")].find((x) => x.dataset.messageKey === ${JSON.stringify(quoteInfo.quoteTarget)}); return { rows: document.querySelectorAll("[data-message-key]").length, flashCount: flash.length, articleFound: !!a, flashTop: flash[0] ? Math.round(flash[0].getBoundingClientRect().top - s.getBoundingClientRect().top) : null, viewport: s.clientHeight }; })()`);
  assert(info.articleFound && info.flashCount > 0, "no flash " + JSON.stringify(info));
  assert(info.flashTop > 0 && info.flashTop < info.viewport, "flash off screen " + JSON.stringify(info));
  await page.waitForTimeout(600);
  const align = await page.evaluate(`(() => { const a = [...document.querySelectorAll("[data-message-key]")].find((x) => x.dataset.messageKey === ${JSON.stringify(quoteInfo.quoteTarget)}); const needle = ${JSON.stringify(quoteInfo.quoteText ?? "")}.slice(0, 8); const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(needle); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + needle.length); const t = r.getBoundingClientRect(); const f = document.querySelector(".animate-quote-flash")?.getBoundingClientRect(); return f ? { textTop: Math.round(t.top), flashTop: Math.round(f.top), diff: Math.round(f.top - t.top) } : { noFlash: true }; } } return { noText: true }; })()`);
  info.align = align;
  await page.context().close();
  return { before, ...info };
});

await browser.close();
const failed = results.filter((r) => !r[1]);
console.log(failed.length ? `${failed.length} FAILED` : "ALL PASSED");
