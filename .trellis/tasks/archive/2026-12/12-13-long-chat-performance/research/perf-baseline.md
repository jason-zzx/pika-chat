# Long-conversation performance baseline (2026-12-13, commit f263673)

## Harness

`perf-harness/` (copied from the ad-hoc run under `~/.cache/pika-perf`):

- Production build (`next build --no-mangling`, later with `productionBrowserSourceMaps`) of a
  `git archive HEAD` copy, isolated SQLite DB, `next start -p 3101`.
- `seed.mjs` creates admin/provider/assistant through the API and bulk-inserts topics of
  10/25/50/100/200/400/800 turns (`tpc_perf0010` …). Needs `search_index_text` / `casefold`
  registered on the raw SQLite connection because the FTS triggers call them.
- `content.mjs`: EN/ZH markdown; ~60% of answers carry a code block (ts/python/bash/json),
  25% a table, 15% KaTeX, 5% mermaid, 40% a reasoning part. ~1.1K chars/message avg.
- `fake-llm.mjs`: OpenAI-compatible SSE on :3199 (12 chars / 25 ms ≈ 7 s answer).
- `measure.mjs`: Chromium 156 headless. `PROFILE=desktop` (1440×900) or `mobile`
  (390×844, touch, 4× CPU throttle). Scenarios: `switch` (sidebar click from a 10-turn topic),
  `load` (full navigation), `scroll` (160 × 300 px upward wheel, 16 ms apart), `type`
  (composer typing, Event Timing), `stream` (send + wait for the reply). `VARIANT=cv,nohas`
  injects the experiments below.
- `trace.mjs`: renderer-main-thread self time per trace event + style invalidation reasons.
- `profile.mjs`: CPU profile attributed to packages/files through source maps.
- `render-count.mjs`: stub `__REACT_DEVTOOLS_GLOBAL_HOOK__`, counts re-rendered fibers per commit.

## Desktop

| turns | DOM nodes | heap | switch | switch max LT | scroll frame p50/p95 | type p95 | stream main-thread busy | stream max LT |
|---|---|---|---|---|---|---|---|---|
| 25 | 9k | 64MB | 0.5s | 240ms | 17/17 | 16ms | 28% | 54ms |
| 50 | 16k | 87MB | 0.7s | 371ms | 17/17 | 32ms | 34% | 105ms |
| 100 | 35k | 100MB | 1.1s | 632ms | 17/17 | 16ms | 47% | 190ms |
| 200 | 70k | 185MB | 1.9s | 1.1s | 17/33 | 24ms | 70% | 361ms |
| 400 | 135k | 299MB | 3.2s | 2.0s | 33/50 | 32ms | 90% | 545ms |
| 800 | 266k | 528MB | 6.0s | 3.8s | 50/117 | 64ms | 100% | 1.1s |

## Mobile (4× CPU throttle)

| turns | switch | switch max LT | scroll frame p50/p95 | type p95 | stream busy | stream max LT |
|---|---|---|---|---|---|---|
| 25 | 1.3s | 790ms | 17/17 | 24ms | 75% | 221ms |
| 50 | 2.1s | 1.3s | 17/50 | 32ms | 89% | 365ms |
| 100 | 3.6s | 2.3s | 33/50 | 48ms | 99% | 618ms |
| 200 | 5.6s | 3.5s | 50/67 | 72ms | 100% | 944ms |
| 400 | 10.7s | 6.8s | 117/167 | 128ms | 100% | 1.8s |

## Root causes (400 turns, desktop)

1. **Topic entry mounts everything.** Switch CPU profile: markdown parsing (micromark, mdast,
   unist, streamdown, marked, katex) ≈1.3s; Shiki highlighting ≈0.9s (`findNextMatchSync`
   alone 12.5%); react-dom ≈0.9s; forced layout from the topic-entry
   `container.scrollTop = container.scrollHeight` (MessageList.tsx:402) 233ms;
   per-render `Intl` construction in `localTimeZone` (src/lib/time-zone.ts:2) 80ms and
   `MessageUsage` (MessageUsage.tsx:25) 45ms.
2. **DOM size drives browser pipeline cost.** Scroll trace: HitTest 2.7s (hover re-resolution
   as content moves under the pointer, which also restarts `group-hover/message` opacity
   transitions), CompositingInputs 1.1s, Paint 0.9s, CullRectUpdate 0.7s.
3. **O(N) React work per update.**
   - `ChatView` subscribes to the composer draft (ChatView.tsx:424): every keystroke and every
     50 ms stream flush re-renders ChatView.
   - Each ChatView render re-renders every `MessageRow` (MessageList.tsx:117 — not memoized,
     receives the `MessageItem` element as `children`, MessageList.tsx:900): 820 rows/commit.
   - `ChatMapDialog` maps `previewText` over all messages on every render while closed
     (ChatMapDialog.tsx:59): 367ms over one streamed reply.
   - Full passes: 3 commits at stream start + 1 at stream end re-render every `MessageItem`
     (with actions, menus, tooltips, `MessageTimestamp`, Streamdown root) because
     `onEditSubmit` / `onShare` flip between a callback and `undefined` with
     `canActOnMessages` / `canShare`. These are the 0.5–1.1s long tasks during streaming.
4. **`:has()` style invalidation.** `has-data-[variant=inset]:bg-sidebar` on the sidebar
   wrapper (src/components/ui/sidebar.tsx:145) wraps the whole app; every DOM insertion
   re-checks it ("Affected by :has()" is the top style-invalidation reason while streaming).
   `AppSidebar` always uses `variant="inset"` (AppSidebar.tsx:43).

## Experiments (400 turns, desktop, injected CSS / class removal)

| variant | switch | scroll main-thread | scroll p95 | stream busy | stream style recalc |
|---|---|---|---|---|---|
| baseline | 3.1s | 7.4s | 50ms | 84% | 1043ms |
| `article[data-message-key] { content-visibility: auto; contain-intrinsic-size: auto 600px }` | 2.5s | 1.6s | 17ms | 67% | 1029ms |
| remove the `:has()` class | 3.0s | 7.2s | 50ms | 81% | 364ms |
| both | 2.6s | 1.6s | 17ms | 60% | 330ms |

Remaining stream cost after both is JS (~3s per reply), i.e. root cause 3.

## Other observations

- Streamdown already gives code blocks `content-visibility: auto` and defers mermaid through
  an IntersectionObserver, but Shiki highlighting runs on mount.
- Every turn end invalidates the history query, refetching the whole topic (2.5MB JSON at 800
  turns) and zod-parsing it on the client.

---

# After (2026-12-13, working tree on top of f263673)

Same harness and production build. Changes to the harness for the windowed list: `measure.mjs` /
`render-count.mjs` wait for the newest 40 rows (older rows join while scrolling), the wheel scroll
uses the scroller gutter (a mermaid diagram under the pointer swallows the wheel), and the mobile
scroll scenario now sends real touch events (`swipe.mjs`) instead of `scrollBy` (a programmatic
scroll does not release the follow pin, so the ResizeObserver re-landed the view at the bottom and
the old mobile scroll numbers measured that, not scrolling). `checks.mjs` holds the real-browser
contract checks (ids in it come from the perf DB; `prep-quote.mjs` adds the quote it jumps to).

## Desktop (1440x900)

| turns | metric | before | after | AC |
|---|---|---|---|---|
| 400 | switch (rows rendered) | 3.2s | 0.38s | AC1 <= 1.0s |
| 400 | switch max long task | 2.0s | 183ms | AC1 <= 400ms |
| 400 | scroll frame p50/p95 | 33/50ms | 17/17ms | AC2 p95 <= 20ms |
| 400 | scroll max long task (incl. batches) | 117ms (800) | 63ms | AC2 <= 150ms |
| 400 | stream main-thread busy | 90% | 24% | AC3 <= 40% |
| 400 | stream max long task | 545ms | 0 | AC3 <= 200ms |
| 400 | type Event Timing p95 | 32ms | 16ms | |
| 800 | switch | 6.0s | 0.42s | |
| 800 | scroll frame p50/p95 | 50/117ms | 17/17ms | AC2 p95 <= 20ms |
| 800 | scroll max long task | 117ms | 70ms | AC2 <= 150ms |
| 800 | stream busy / max long task | 100% / 1.1s | 26% / 59ms | |
| 800 | type Event Timing p95 | 64ms | 16ms | AC4 <= 24ms |
| 400/800 | heap after switch | 299MB / 528MB | 67MB / 68MB | |

Full navigation load (400 turns): rendered 0.9s, settled 1.3s, max long task 329ms (800: 0.5s / 0.9s / 173ms).

## Mobile (390x844, touch, 4x CPU)

| turns | metric | before | after | AC |
|---|---|---|---|---|
| 400 | switch | 10.7s | 0.99s | AC5 <= 2.0s |
| 400 | switch max long task | 6.8s | 633ms | (not bounded) |
| 400 | scroll (real touch) frame p95 / max | 133 / 550ms | 33 / 233ms | |
| 400 | scroll long tasks (each batch) | max 239ms, 247 tasks | max 203ms, 15 tasks | AC5 <= 400ms |
| 400 | stream busy | 100% | 62-78% (3 runs) | |
| 400 | stream max long task | 1.8s | 133-155ms (one run 374ms) | AC5 <= 400ms |
| 400 | type Event Timing p95 | 128ms | 24ms | |

The "before" mobile scroll row was re-measured on the baseline build with the real-touch harness;
the original 117/167 figure came from the programmatic scroll described above.

## Render counts (400 turns, desktop)

| scenario | before | after |
|---|---|---|
| typing 20 chars | ChatView + every MessageRow per commit | `ChatView` 2 renders in 56 commits (draft empty <-> non-empty); `MessageRow`/`MessageItem` 0 |
| stream, rows per commit | 820 `MessageRow`; full `MessageItem` passes (3 at start, 1 at end) | max 1 `MessageRow`, max 2 `MessageItem` per commit; no full pass |

## Visual comparison

Baseline vs new build screenshots (desktop and mobile, topic with code blocks, tables, KaTeX,
reasoning): bottom viewport, per-article captures, hover-revealed action row, keyboard focus ring and
the sidebar wrapper differ by at most a few anti-aliased pixels (sidebar 22px, focus ring 22px,
desktop viewport 32px); the mobile bottom viewport is shifted by one device pixel row. Article
heights are identical to the hundredth of a pixel in both builds.

## Real-browser checks (`checks.mjs`, desktop unless noted)

| check | result |
|---|---|
| topic entry lands at bottom (400 turns, also 3s later after idle highlighting) | distance 0 / 0 |
| scroll up 100px/frame through 7 expansions (180 rows) | max on-screen deviation 0.9px, 0 jumps > 3px |
| mobile 4x, 8 expansions by touch | longest task 209-328ms across runs (< 400ms) |
| send positions the message at viewport top | top = 16px; follows once the reply outgrows the reserve |
| wheel up while streaming | view not dragged back (distance grows, scrollTop unchanged) |
| reserve drain after the reply | min-height 583 -> 433 after a 150px wheel up |
| soft keyboard (height 844 -> 500 -> 844, mobile) | bottom view stays at bottom; a scrolled-up view does not move |
| chat map jump to a hidden message | window grows to the target; lands at 16px |
| `?m=` deep link to a hidden message | lands at 16px, row highlighted, highlight clears after 2s |
| search-hit prev/next across hidden messages | each hit highlighted in turn |
| quote jump into the hidden range | text centered; highlight rect top == text top (diff 0px) |
