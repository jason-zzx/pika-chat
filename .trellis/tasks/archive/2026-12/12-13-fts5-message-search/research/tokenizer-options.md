# FTS5 tokenizer options for CJK message search (2026-12-13)

Throwaway scripts under `/tmp/pika-search-bench/` ran on better-sqlite3 13.x
(bundled SQLite 3.54.1, `ENABLE_FTS5` compiled in), Node 24, Linux x64. The
dataset is synthetic: a mix of Latin words and CJK characters, with user
messages of about 300 chars and assistant messages of about 3,000 chars. The
scripts are not kept; this note records the setup and the numbers.

## Current linear scan (baseline)

The baseline is the query in `search.service.ts`: `json_each(parts)`, then the
`casefold` JS UDF, then `instr`. Each assistant row carries reasoning (1.5k),
text (3k) and a tool output part, so the parsing load is realistic.

| Messages (parts size) | Current | Same with `LIKE` (ASCII fold only) | Precomputed folded text column + `instr` |
|---|---|---|---|
| 20k (59 MB) | ~380 ms | ~80–115 ms | ~63 ms |
| 100k (295 MB) | ~1.9 s | ~400–570 ms | ~320 ms |

- Most of the cost is the `casefold` UDF: every text part round-trips through
  JS. It has been about 4–5× slower than `LIKE` since `700ebc2`.
- better-sqlite3 is synchronous, so a 1.9 s search stalls the whole server.
  The sidebar searches as the user types (debounced), so it runs often.

## Native tokenizer extensions

- better-sqlite3 has no JS API for registering an FTS5 tokenizer. The only
  routes are `db.loadExtension()` with a C/Rust extension, or a better-sqlite3
  fork (Signal's approach). See WiseLibs/better-sqlite3 discussion #1258.
- Signal-FTS5-Extension (`signal_tokenizer`, Rust, UAX #29) is AGPL-3.0, which
  is incompatible with this project's MIT distribution. Rejected.
- wangfenjin/simple v0.7.1 (2026-02-23; MIT or GPL-3.0+; 879 stars):
  - Prebuilt assets exist for linux-ubuntu-22.04/24.04-arm/latest, osx-x64,
    osx-arm64, windows-x64/x86/arm64, android, ios and ohos. There is **no
    musl build**, and our Docker image is `node:22-alpine` for amd64 and arm64.
  - The `ubuntu-latest` `.so` needs GLIBC 2.38 and GLIBCXX 3.4.32, so it fails
    on Debian 12 and Ubuntu 22.04.
  - The `.so` is 912 KB. The jieba dictionary is a further 13 MB and its first
    `jieba_query` takes about 545 ms.
  - Loading under better-sqlite3 works (0.4 ms).
  - CJK text is indexed **per character**; jieba is used only to build query
    expressions. `simple_query('索引')` becomes `"索" AND "引"`, which has no
    adjacency requirement.
  - Other non-ASCII scripts are split into single characters with **no case
    folding**: `МИР` → `М|И|Р`, `Élan` → `É|lan`, `Straße` → `stra|ß|e`. A
    search for `мир` cannot find `МИР`, which regresses `700ebc2`.
  - An FTS table declared with `tokenize='simple'` cannot be written without the
    extension loaded, so the database file depends on it.
- The packaging cost to ship any native extension here:
  - A musl build from source in the Dockerfile, or a base-image switch.
  - A glibc-floor choice for the Linux desktop build.
  - `outputFileTracingIncludes`, plus path resolution in dev, vitest,
    `next build` and Electron.
  - Pinned checksums for binaries from a single-maintainer repository.

## Pure-JS alternative: CJK per-character split + built-in unicode61

- At write time, `text.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/gu, " $1 ")`
  puts every CJK character into its own token. `unicode61` turns the rest into
  words.
- `unicode61` folds Unicode case correctly: `МИР` → `мир`, `Élan` → `élan`
  (with `remove_diacritics 0`), `ŞEHİR` → `şehİr`. It drops emoji and
  punctuation as separators.
- At query time the query is split the same way and sent as a phrase whose last
  token is a prefix: `"数 据 库"*`. CJK then behaves as an exact substring match
  at any length, including 1–2 characters. Latin behaves as word-start matching:
  `plann` → `planners` matches, `lanners` does not.
- `Intl.Segmenter('zh', { granularity: 'word' })` (ICU 78.3) splits on a
  dictionary: `数据|库`, `优|化|器`, `南京市|长江|大|桥`. That loses substring
  recall, and results are time-ordered, so word-level relevance buys nothing.
  Rejected in favour of per-character splitting.

## Index benchmark: 100k messages, 212 MB of indexed text, contentless tables

| Variant | Build | Index size | 火星人 (no hit) | 我们今 | 索引 (2 chars) | 数 (1 char) | planners |
|---|---|---|---|---|---|---|---|
| trigram | 12.2 s | 377 MB | 0.0 ms | 0.0 ms | unsupported | unsupported | 86 ms |
| simple (native) | 2.0 s | 62 MB | 0.0 ms | 18 ms | 18 ms | 34 ms | 34 ms |
| JS split + unicode61 | 4.4 s | 61 MB | 0.0 ms | 19 ms | 19 ms | 35 ms | 36 ms |

- In the "common term" columns, nearly every row matches, so the time goes into
  joining and sorting all hit rowids by `created_at`, not into the FTS lookup.
- A trigram index cannot use the index for queries shorter than 3 characters,
  and 2-character Chinese words are common. Its index is also about 6× the
  size of the per-character index.
