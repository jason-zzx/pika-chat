// Deterministic, realistic-looking chat content: prose (EN/ZH), lists, code
// blocks, tables, math, and the occasional mermaid diagram.
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

const EN = "the request handler validates input before the cache layer returns a stale entry so we add an index on the topic column and measure query latency under load while the worker pool drains the queue each response streams tokens to the client which renders markdown incrementally and keeps the scroll position pinned to the bottom unless the user scrolls up".split(" ");
const ZH = "这个 方案 的 核心 是 先 校验 输入 再 写入 缓存 然后 在 话题 列 上 建立 索引 并 在 高 负载 下 测量 查询 延迟 同时 工作 线程 会 逐步 消费 队列 每次 响应 都 会 把 令牌 流式 推送 到 客户端 客户端 增量 渲染 Markdown 并且 保持 滚动 位置 贴 底".split(" ");

function sentence(r, zh) {
  const words = zh ? ZH : EN;
  const n = 8 + Math.floor(r() * 14);
  const out = Array.from({ length: n }, () => words[Math.floor(r() * words.length)]);
  return zh ? out.join("") + "。" : out.join(" ").replace(/^./, (c) => c.toUpperCase()) + ".";
}
function paragraph(r, zh, k = 3 + Math.floor(r() * 3)) {
  return Array.from({ length: k }, () => sentence(r, zh)).join(zh ? "" : " ");
}

const CODE = {
  ts: (r) => {
    const lines = [];
    const fns = 2 + Math.floor(r() * 3);
    for (let f = 0; f < fns; f += 1) {
      lines.push(`export async function handle${f}(input: Request): Promise<Response> {`);
      lines.push(`  const body = await input.json() as { id: string; items: number[] };`);
      lines.push(`  const total = body.items.reduce((sum, value) => sum + value * ${f + 2}, 0);`);
      lines.push(`  if (total > ${Math.floor(r() * 1000)}) {`);
      lines.push(`    return Response.json({ error: "too large", total }, { status: 400 });`);
      lines.push(`  }`);
      lines.push(`  const rows = await db.select().from(messages).where(eq(messages.topicId, body.id));`);
      lines.push(`  return Response.json({ total, count: rows.length });`);
      lines.push(`}`);
      lines.push("");
    }
    return lines.join("\n");
  },
  python: (r) => {
    const lines = ["import asyncio", "from dataclasses import dataclass", "", "@dataclass", "class Job:", "    id: str", "    weight: float", ""];
    const n = 2 + Math.floor(r() * 3);
    for (let i = 0; i < n; i += 1) {
      lines.push(`async def worker_${i}(queue: asyncio.Queue[Job]) -> float:`);
      lines.push(`    total = 0.0`);
      lines.push(`    while not queue.empty():`);
      lines.push(`        job = await queue.get()`);
      lines.push(`        total += job.weight * ${(r() * 10).toFixed(2)}`);
      lines.push(`        queue.task_done()`);
      lines.push(`    return total`);
      lines.push("");
    }
    return lines.join("\n");
  },
  bash: () => ["#!/usr/bin/env bash", "set -euo pipefail", "for f in logs/*.json; do", "  jq -r '.latency_ms' \"$f\" | sort -n | tail -1", "done", "pnpm run build && pnpm start -p 3101"].join("\n"),
  json: (r) => JSON.stringify({ topicId: "tpc_123", messages: Array.from({ length: 4 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? "assistant" : "user", tokens: Math.floor(r() * 900) })) }, null, 2),
};

function codeBlock(r) {
  const langs = Object.keys(CODE);
  const lang = langs[Math.floor(r() * langs.length)];
  return "```" + lang + "\n" + CODE[lang](r) + "\n```";
}

function table(r, zh) {
  const head = zh ? "| 方案 | 延迟 (ms) | 内存 (MB) | 备注 |" : "| Option | Latency (ms) | Memory (MB) | Notes |";
  const rows = Array.from({ length: 4 + Math.floor(r() * 3) }, (_, i) => `| ${zh ? "方案" : "Option"} ${String.fromCharCode(65 + i)} | ${Math.floor(r() * 500)} | ${Math.floor(r() * 300)} | ${sentence(r, zh).slice(0, 30)} |`);
  return [head, "| --- | ---: | ---: | --- |", ...rows].join("\n");
}

const MATH = "The cost is $O(n \\log n)$ and the expected value is\n\n$$\nE[X] = \\sum_{i=1}^{n} p_i x_i, \\quad \\sigma^2 = \\frac{1}{n}\\sum_{i=1}^{n}(x_i-\\mu)^2\n$$";
const MERMAID = "```mermaid\nflowchart LR\n  A[Client] -->|POST /api/chat| B(Route)\n  B --> C{Admission}\n  C -->|ok| D[Runner]\n  C -->|409| E[Reject]\n  D --> F[(SQLite)]\n  D -->|SSE| A\n```";

/** Assistant answer; `scale` multiplies the number of sections. */
export function assistantMarkdown(seed, scale = 1, opts = {}) {
  const r = rng(seed * 7919 + 13);
  const zh = r() < 0.5;
  const parts = [`## ${zh ? "分析" : "Analysis"} ${seed}`, paragraph(r, zh)];
  const sections = Math.max(1, Math.round((1 + Math.floor(r() * 2)) * scale));
  for (let s = 0; s < sections; s += 1) {
    parts.push(Array.from({ length: 3 + Math.floor(r() * 4) }, () => `- ${sentence(r, zh)}`).join("\n"));
    if (r() < 0.7) parts.push(codeBlock(r));
    parts.push(paragraph(r, zh));
    if (r() < 0.25) parts.push(table(r, zh));
    if (r() < 0.15) parts.push(MATH);
    if (opts.mermaid !== false && r() < 0.05) parts.push(MERMAID);
  }
  parts.push(paragraph(r, zh, 2));
  return parts.join("\n\n");
}

export function reasoningText(seed) {
  const r = rng(seed * 31 + 7);
  return paragraph(r, r() < 0.5, 6 + Math.floor(r() * 8));
}

export function userText(seed) {
  const r = rng(seed * 104729 + 3);
  const zh = r() < 0.5;
  const text = paragraph(r, zh, 1 + Math.floor(r() * 3));
  return r() < 0.15 ? `${text}\n\n\`\`\`ts\nconst x = await fetch("/api/topics/${seed}/messages");\n\`\`\`` : text;
}
