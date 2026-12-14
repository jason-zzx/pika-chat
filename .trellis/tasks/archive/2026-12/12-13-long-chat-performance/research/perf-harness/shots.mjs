import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";
const seeded = JSON.parse(readFileSync(new URL("./seeded.json", import.meta.url)));
const BASE = process.env.BASE; const OUT = process.env.OUT; mkdirSync(OUT, { recursive: true });
const MOBILE = !!process.env.MOBILE;
const browser = await chromium.launch({ executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome` });
const context = await browser.newContext(MOBILE
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "zh-CN" }
  : { viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
await context.addCookies(seeded.cookie.split("; ").map((pair) => { const i = pair.indexOf("="); return { name: pair.slice(0, i), value: pair.slice(i + 1), domain: "localhost", path: "/" }; }));
const page = await context.newPage();
await page.emulateMedia({ reducedMotion: "reduce" });
await page.goto(`${BASE}/assistant/${seeded.assistantId}/${seeded.topics[50]}`);
await page.waitForFunction(() => document.querySelectorAll("[data-message-key]").length >= 20);
await page.waitForTimeout(4500);
await page.screenshot({ path: `${OUT}/viewport-bottom.png` });
// Per-article screenshots of the newest rows (tool: code, tables, math).
const arts = page.locator("[data-message-key]");
const n = await arts.count();
for (let k = 1; k <= 8; k += 1) {
  const a = arts.nth(n - k);
  await a.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  await a.screenshot({ path: `${OUT}/article-${k}.png`, animations: "disabled" }).catch((e) => console.log("shot", k, e.message.slice(0, 80)));
}
if (!MOBILE) {
  // hover reveals the action row; a keyboard focus ring lands on an action button
  const asst = page.locator("article.items-start").last();
  await asst.scrollIntoViewIfNeeded();
  await asst.hover();
  await page.waitForTimeout(600);
  await asst.screenshot({ path: `${OUT}/hover-actions.png`, animations: "disabled" });
  await asst.getByRole("button", { name: "复制" }).first().focus();
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/focus-ring.png` });
  await page.locator('[data-slot="sidebar-wrapper"]').screenshot({ path: `${OUT}/sidebar-wrapper.png` });
}
await browser.close();
