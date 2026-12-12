# Research: bounding PDF extraction (D1.1)

Date: 2026-12-11. unpdf 1.9.1 (bundled pdf.js in `node_modules/unpdf/dist/pdfjs.mjs`),
Node 22. Prototypes lived in `/var/tmp/pdfbomb-*` (disk, not tmpfs) and every run
was capped with `systemd-run --user --scope -p MemoryMax=1500M -p MemorySwapMax=0`.

## How pdf.js decodes (verified in the bundle)

- `FlateStream` starts with `#e = true` (isAsync). Page content goes through
  `getContentStream`: an async stream is read whole with `asyncGetBytes()` →
  `asyncGetBytesFromDecompressionStream("deflate")`, which collects every native
  `DecompressionStream` chunk into an array and then copies them into one
  `Uint8Array` (peak ≈ 2 × inflated size). It never touches `ensureBuffer`.
- A `/Contents` array decodes all its async streams in parallel
  (`Promise.all`), so every part is resident at once.
- If the native path throws (inside its own `try`), it falls back to the sync
  pure-JS path (`DecodeStream.ensureBuffer`, doubling, uncapped) — the path
  LZW, RunLength, ASCIIHex/85, Predictor and decryption also use.
- Default `ignoreErrors` is effectively on for text extraction: an error in a
  page's content parsing may only truncate that page's text.
- unpdf's `extractText` reads all pages with `Promise.all`.
- No public option or hook bounds decoded stream size; `definePDFJSModule`
  only swaps the whole build.

## Measurements

Samples: ordinary 3-page PDF; `bomb-300` (1 page, 306 KB → 300 MiB of spaces);
`pages-20x40` (20 pages × 40 MiB, 822 KB); `array-20x40` (1 page, `/Contents`
array of 20 × 40 MiB, 818 KB).

| Variant | Current code (`getDocumentProxy` + `extractText`) | Budget patch + sequential pages + destroy (128 MiB) |
|---|---|---|
| normal | 76 MB RSS, 68 ms | 75 MB, 51 ms, same text |
| bomb-300 | 752 MB RSS, text extracted | 247 MB, 230 ms, refused |
| pages-20x40 | 1189 MB RSS, event loop blocked 1.2 s | 181 MB, 678 ms, lag 232 ms, refused |
| array-20x40 | killed at the 1.5 GB cap (OOM) | 246 MB, 185 ms, refused (budget check) |

Other findings:
- A per-stream cap alone (patching only `ensureBuffer`, 32 MiB) had **no
  effect** on `bomb-300` (752 MB, text extracted): the native async path
  bypasses it. A per-stream cap also cannot bound the `/Contents` array case.
- Worker `resourceLimits` do not bound ArrayBuffers: a worker with a 64 MB old
  generation allocated 768 MiB of `Uint8Array`s and exited 0.
- A sequential page loop alone (no patch) cut `pages-20x40` from 1189 MB to
  235 MB but does nothing for a single huge stream or a `/Contents` array.
- No document leak: two consecutive `bomb-300` extractions end at 601 MB of
  ArrayBuffers, not 1.2 GB; the previous document is collected.

## Speed (unpdf `extractText` vs sequential loop, median of 5)

| Document | Parallel (today) | Sequential | Sequential, stop at 100 000 chars |
|---|---|---|---|
| generated 300-page text PDF | 203 ms | 209 ms | 30 ms |
| 3 MB real document (system font manual) | 83 ms | 82 ms | 83 ms |

pdf.js runs on one thread in Node, so `Promise.all` over pages only
interleaves work. The budget debit is one subtraction per decoded chunk.

## How other projects handle it

- pypdf caps output per stream inside the library (75 MB Flate since 6.0.0,
  CVE-2025-55197; later LZW / RunLength limits); Open WebUI's default engine
  uses pypdf and its docs recommend an external engine (e.g. Tika) in
  production.
- @pdfme/pdf-lib (same `ensureBuffer` design) added a cap in 5.5.10
  (GHSA-vrqm-gvq7-rrwh).
- Apache Tika parses in forked processes with a watchdog that restarts on
  OOM / timeout (default since 2.0; Tika Pipes in 4.x).
- pdf.js upstream has no decoded-size limit or option; LobeChat parses with
  pdfjs-dist on the main thread with no specific guard found.

## Options

1. **Raw-byte pre-scan (zlib, total budget)** — no vendor change, but bypassed
   by owner-password encryption (pdf.js decrypts with the empty user
   password), LZW (≈1000:1), `ASCIIHex`/`ASCII85`-first filter chains and
   `/Filter` indirect references. Closing those means re-implementing pdf.js
   decoding or refusing encrypted PDFs (a regression for "secured" PDFs that
   extract today).
2. **Per-stream cap in pdf.js** — ineffective (see above).
3. **Worker / child process with limits** — memory is not bounded in-process;
   a child-process watchdog needs per-OS memory probes and Next standalone
   worker bundling; rejected.
4. **Process-global inflate budget patched into both decode paths
   (recommended)** — every decoded byte, async or sync, any filter, after
   decryption, debits one budget; exhaustion throws.

## Recommendation

- `pnpm patch unpdf@1.9.1`, two replacements in `dist/pdfjs.mjs`:
  - native path: `for await(let e of n)a.push(e),o+=e.byteLength;` →
    debit `globalThis.__pikaPdfInflateBudget` by `e.byteLength`, throw when
    `< 0`;
  - sync path, `DecodeStream.ensureBuffer`: before `new Uint8Array(n)`, debit
    `n - t.byteLength`, throw when `< 0`.
  With the global unset, `undefined - x` is `NaN` and `NaN < 0` is false, so
  any other pdf.js use is unaffected. pnpm fails the install loudly if unpdf
  changes version or the minified text no longer matches.
- `src/server/files/extract/pdf.ts`:
  - serialize PDF extractions (module-level promise chain), because the
    budget is process-global;
  - set the budget (proposal: 100 MiB, the archive bound) before
    `getDocumentProxy`, so xref and object streams count too;
  - read pages sequentially instead of unpdf's `extractText`, stopping once the
    joined text reaches `MAX_EXTRACTED_CHARS` (we truncate there anyway; keeps
    large legitimate PDFs far from the budget);
  - `loadingTask.destroy()` in `finally`;
  - a budget below 0 after the loop → `failed` with "PDF inflates beyond the
    extraction limit" (the native-path throw is caught inside pdf.js and its
    sync fallback may be swallowed by `ignoreErrors`, so the post-check is what
    makes the outcome deterministic).
- Size: ~35 lines in `pdf.ts` plus a two-hunk patch file and the
  `patchedDependencies` entry.
- Residual risk: worst measured event-loop lag ≈ 230 ms per refused PDF and
  ≤ ~1 s of decode work (bounded by the budget); a vendor patch to maintain
  (fails loudly on upgrade). The encrypted variant was not generated (no
  `qpdf` here) but is covered by construction: decrypted bytes reach
  `FlateStream` and are decoded through the two patched paths.
