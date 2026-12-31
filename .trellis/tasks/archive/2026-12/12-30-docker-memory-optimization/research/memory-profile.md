# Docker Runtime Memory Profile

2026-12-30. Before: `dev-v1.4` (`12d0e69`). After: R1–R6. `node:24-alpine` (Node 24.24.0), Next.js 16.5.3 standalone.

## Method

[memory-bench.mjs](./memory-bench.mjs) starts fresh containers side by side, runs the same workload in each and prints median and range. The model is a mock; the catalog comes from the real `models.dev`.

```bash
podman build -t <image> .
node .trellis/tasks/archive/2026-12/12-30-office-extraction-streaming/research/gen-files.cjs <dir>
B=.trellis/tasks/archive/2026-12/12-30-docker-memory-optimization/research/memory-bench.mjs
node $B <image> <dir>                               # no limit, the image's own NODE_OPTIONS
node $B <image> <dir> 512m ""                       # 512 MB, NODE_OPTIONS emptied
node $B <image> <dir> - "--max-semi-space-size=4"   # no limit, NODE_OPTIONS replaced
```

| Stage | What runs in it |
|---|---|
| boot | until `/api/health` answers, plus 1 s |
| pages | setup, `/`, five settings pages, bootstrap APIs |
| catalog | a provider and `gpt-4o`, which loads the catalog |
| chat | 5 conversations with 3 streamed answers each |
| attachments | a small PNG with thumbnail, a text file and a small PDF, then a chat about them |
| large files | the 5 extreme Office files and a 19 MB PDF, one after another |
| 5 images | five 5 MB PNGs in one message, a 32.8 MB model request |
| 5 uploads | five 10.7 MB spreadsheets at once |
| idle 20 s | nothing |

## Results

MB, median of 3 runs: `VmRSS` at the end of the stage / highest `VmHWM` during it. "Flag" is `--max-semi-space-size=4`, which the new image sets itself.

| Stage | no limit, before | before + flag | **after** | 512 MB, before | before + flag | **after**, flag emptied |
|---|---|---|---|---|---|---|
| boot | 180 / 180 | 156 / 156 | 135 / 135 | 147 / 147 | 152 / 153 | 128 / 128 |
| pages | 264 / 264 | 204 / 212 | 181 / 192 | 195 / 203 | 201 / 210 | 172 / 184 |
| catalog | 333 / 356 | 254 / 254 | 233 / 235 | 228 / 245 | 252 / 258 | 224 / 224 |
| chat | 369 / 369 | 279 / 279 | 255 / 255 | 225 / 240 | 232 / 256 | 202 / 233 |
| attachments | 395 / 400 | 297 / 308 | 279 / 281 | 248 / 249 | 257 / 260 | 220 / 225 |
| large files | 504 / 576 | 394 / 477 | 317 / 379 | 356 / 426 | 372 / 443 | 317 / 346 |
| 5 images | 561 / 633 | 447 / 494 | 439 / 508 | 389 / 478 | 392 / 485 | 410 / 466 |
| 5 uploads | 600 / 699 | 454 / 560 | 364 / 504 | 354 / 465 | 380 / 501 | 341 / 436 |
| idle 20 s | 230 / 604 | 227 / 456 | 198 / 366 | 224 / 353 | 225 / 379 | 196 / 344 |
| **overall peak** | 699 (685–702) | 560 (551–626) | 515 (479–521) | 484 (474–496) | 501 (485–505) | 466 (462–475) |

- Runs of one image differ by at most 5 MB `rss` at boot and idle, but by up to 132 MB in the stages between.
- `--max-semi-space-size=2` was no better: overall peak 641 MB without a limit, 509 MB at 512 MB.
- Scripts loaded at boot fell from 17.9M to 12.2M characters.

### V8 and the container limit

| `--memory` | V8 `heap_size_limit` | Largest `new_space` |
|---|---:|---:|
| none | 4288 MB | 64 MB |
| `1g` | 560 MB | 32 MB |
| `512m` | 259 MB | 2 MB |
| `256m` | 259 MB | not measured |

With the flag, `new_space` is 8 MB everywhere.

### What is left

- Fixed file mappings: the `node` binary about 68 MB, `libvips` 6 MB after the first thumbnail, `better_sqlite3` 2 MB.
- Turbopack bundles server libraries three times, for instrumentation, Route Handlers and SSR. Of those loaded at boot, `better-auth` and `drizzle-orm` remain, 2.8 MB of source in all.
- V8 stores a chunk's source with 2 bytes per character once it contains a single character such as `✅` or `…`.
- Parsers, in the final image: the first docx adds 6.1 MB of heap, the first xlsx after it 0.8 MB. Loading the unbundled `xlsx` package takes 14 MB, which is not what the bundle holds.
- No leak per chat: heap use stayed flat over 15 answers. `mermaid`, `katex` and `shiki` are in the server output but never loaded there.

## Why R6 Was Needed

With R1–R5 alone, five parallel uploads needed more memory than before: 530 MB (495–531) instead of 491 (471–494) at 512 MB, 4 runs each. With less memory the kernel kills the process in that stage or, rarely, in "5 images":

| | Killed at 448 MB | Killed at 480 MB |
|---|---:|---:|
| before | 5 of 24 | 0 of 8 |
| R1–R5 | 11 of 24 | 0 of 8 |
| R1–R6 | 0 of 8 | |

- **Cause**: a smaller live heap makes V8 collect later, so more dead upload buffers pile up. Holding 25 MB of objects in the R1–R5 image nearly brings the old numbers back (peak 512 → 488, before 475).
- **Source**: `request.formData()` and `file.arrayBuffer()` allocate about 6 copies of each upload.
- **R6 beside the old image at 448 MB**: "5 uploads" peak 473 → 428, "large files" peak 442 → 342.
- **Did not help**: dropping the `File` before the extraction (6 of 8 killed at 448 MB).

## Inline Images: Data URLs Stay

Five 5.2 MB images through the real `turn-stream.ts` and `ai` 7.1.15 at 512 MB, growth in MB, 3 runs. All variants send identical requests to the three provider formats.

| Images passed as | Peak, 1 step | Peak, 3 steps with tool calls | Held during the answer |
|---|---:|---:|---:|
| data URL (today) | 237 | 318 | 140 |
| bytes, put in after the conversion | 225–229 | 369–370 | 131 |
| bytes, through `experimental_download` | 225–228 | 332–369 | 131 |
| shared base64 text | 237 | 412–421 | 105 |

Bytes are encoded again for every step, while all steps share the text of a data URL. Shared base64 text holds less but peaks higher, probably because V8 collects later again. Most of the peak is the request body that the SDK builds for each step.
