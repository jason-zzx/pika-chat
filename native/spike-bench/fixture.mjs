// Deterministic content: every run and every shell renders exactly the same conversation.
const code = (n) => `\`\`\`ts
export function step${n}(input: readonly number[]): number {
  const total = input.reduce((sum, value) => sum + value * ${n}, 0);
  if (total > ${n * 100}) {
    return Math.round(total / ${n + 1});
  }
  return total;
}
\`\`\``;
const math = (n) => `Inline $x_{${n}}^2 + y^2 = r^2$ and a block:

$$
\\int_0^{${n}} \\frac{\\sin(kx)}{x}\\,dx = \\sum_{i=1}^{${n}} \\frac{(-1)^i}{i!}
$$`;
const table = (n) => `| Item | Value | Note |
|---|---:|---|
${Array.from({ length: 6 }, (_, i) => `| Row ${n}.${i} | ${n * i} | 表格内容 ${i} |`).join("\n")}`;
const mermaid = (n) => `\`\`\`mermaid
flowchart LR
  A${n}[Start] --> B${n}{Check}
  B${n} -->|yes| C${n}[Run step ${n}]
  B${n} -->|no| D${n}[Stop]
  C${n} --> D${n}
\`\`\``;
const prose = (n) => `第 ${n} 段说明文字，用来模拟普通回答。This paragraph mixes **bold**, *italic*, \`inline code\` and a [link](https://example.com/${n}). `.repeat(3);

const answer = (n) =>
  [`## Section ${n}`, prose(n), code(n), ...(n % 2 ? [math(n)] : [table(n)]), ...(n % 10 === 0 ? [mermaid(n)] : []), `1. First ${n}\n2. Second ${n}\n   - Nested ${n}`].join("\n\n");

export const conversation = {
  format: "pika-chat.conversation",
  version: 1,
  title: "Bench conversation",
  messages: Array.from({ length: 60 }, (_, i) => [
    { id: `u${i}`, role: "user", parts: [{ type: "text", text: `Question ${i + 1}: 请解释第 ${i + 1} 步。` }] },
    { id: `a${i}`, role: "assistant", parts: [{ type: "text", text: answer(i + 1) }] },
  ]).flat(),
};

export const streamAnswer = [101, 102, 103, 110, 111, 112].map(answer).join("\n\n");
