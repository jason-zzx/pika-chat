# Implement — 聊天通道出图

按顺序执行。每步完成后跑对应的局部测试；全部完成后跑完整校验。设计依据见 `design.md`。

## 0. 前置验证（AC13，可与 1–2 并行）

- [ ] 请用户用真实 OpenRouter key 跑一次流式请求，确认 `choices[].delta.images[]` 的形状：
  ```bash
  curl -N https://openrouter.ai/api/v1/chat/completions \
    -H "Authorization: Bearer $OPENROUTER_API_KEY" -H "Content-Type: application/json" \
    -d '{"model":"google/gemini-2.5-flash-image","stream":true,"modalities":["image","text"],
         "messages":[{"role":"user","content":"draw a red circle and describe it"}]}' | head -c 4000
  ```
- [ ] 实测形状与 `design.md` §3.1 不一致时，先修正 schema，以及步骤 2 中 fake provider 的数据，再继续。

## 1. 请求侧开关（R1）

- [ ] `provider-factory.ts`：`createLanguageModel` 的 options 加 `imageOutput?: boolean`。openai-compatible 下 `imageOutput` 为真时，设置 `transformRequestBody` 注入 `modalities: ["image","text"]`。
- [ ] `chat-model.ts`：`createChatModelHandle` 的 options 加 `imageOutput`，handle 新增 `imageOutput: boolean`。
- [ ] `require-model.ts`：`imageOutput` 选项，生效条件为 `selected.outputModalities.includes("image")`。
- [ ] `generation-turn.ts`：
  - `runGenerationTurn` 的 `requireModelForActor` 传 `imageOutput: true`；
  - `runTextTurn` 合并 google 的 `responseModalities`。两项选项都没有时，providerOptions 保持 `undefined`。

## 2. fake provider 扩展（测试基础）

- [ ] `src/test-utils/generation-harness.ts`：
  - openai-compatible SSE 支持在脚本中插入 `delta.images` chunk；
  - 新增 google `:streamGenerateContent?alt=sse` 路由，可编排 text、`inlineData`、`thought` 的 `inlineData`；
  - 记录请求体和中止次数。
- [ ] 用真实 PNG 字节作为测试图片（魔数校验需要，不能用 `"fake-png"`）。

## 3. 落盘管线（R2 R3 R4 R5）

- [ ] `image/generate.ts`：导出 `downloadImage`。
- [ ] `image/turn.ts`：提取 `generatedImageFilename`，生图通道改用它，命名行为保持不变。
- [ ] 新建 `src/server/ai/chat-image-output.ts`：
  - `openAiCompatibleImagesTransform`：raw 解析、`DefaultGeneratedFile`、文字切分；
  - `persistChatImages`：`downloadImage` → `uploadFile` → 规范 URL chunk，丢弃 `reasoning-file`，失败时先 abort 再抛错。
- [ ] `generation-turn.ts` 的 `runTextTurn`：
  - `includeRawChunks` 和 transform 数组（与 `stripToolCallMarkupTransform` 共存）；
  - `AbortSignal.any([hooks.signal, imageAbort.signal])`；
  - 把 `toUIMessageStream(...)` 的输出 `.pipeThrough(persistChatImages(...))` 后再 merge。
- [ ] `generation-stream.ts`：
  - `StoredFileChunk` 并入 `ChatChunk`；
  - `applyChunk` 复制 filename，删除 `reasoning-file` 分支；
  - `partChunks` 回放 filename。
- [ ] 局部测试：`pnpm vitest run src/server/ai/generation-stream.test.ts src/server/ai/image`

## 4. 集成测试（AC1–AC10）

- [ ] 在 `generation-execution.integration.test.ts`（或同目录新文件 `chat-image-output.integration.test.ts`）中覆盖 AC1–AC10。重点断言：
  - parts 顺序；
  - parts JSON 不含 `data:`；
  - `files` 和 `message_file_refs` 行；
  - `listTopicMessages` 能读回；
  - 中止次数；
  - 下一轮请求体不含图片。
- [ ] 标题服务测试：`[text,image]` 模型的标题请求不含 `modalities`。
- [ ] `pnpm vitest run src/server/ai src/server/services`

## 5. 前端（R7）

- [ ] `MessageItem.tsx`：
  - `buildContentBlocks` 加 file 块，相邻 file 块聚成一组渲染；
  - 删除 assistant 顶部图片区；
  - `hasGeneratedImages` 改为 `!isUser && fileParts.length > 0 && !hasAnswer`。
- [ ] `MessageItem.test.tsx`：覆盖 AC11。
- [ ] `pnpm vitest run src/components/chat`

## 6. 收尾校验

- [ ] `pnpm test && pnpm lint && pnpm typecheck && pnpm build`
- [ ] `grep -rn '"reasoning-file"' src/server` 只命中 `chat-image-output.ts` 的过滤分支。
- [ ] 手动冒烟（可选，需要真实 key）：google 原生或 OpenRouter 上把 gemini-image 勾成 `[text,image]`，发送"画一只猫并描述它"。确认图文交错显示、刷新后仍在、"编辑这张图"可用。

## 风险文件与回滚点

- `generation-turn.ts` 的 `runTextTurn`：改动集中在 streamText 参数和 merge 管线，回滚时整段还原。
- `generation-stream.ts` 的 `ChatChunk` 类型变更会影响所有 chunk 的使用方，以 typecheck 为准。
- 前端改动独立，可以单独回滚。

## Phase 3（完成后）

- [ ] spec 更新（R9）：
  - `backend/image-generation.md`：§3 的"chat pipeline does not render"一段，以及 Design Decisions 里的 gemini 族结论；
  - 在 `backend/chat-attachments.md` 或新增小节写入聊天通道出图契约：开关、两种来源、落盘、`reasoning-file` 过滤、失败矩阵、filename chunk；
  - `frontend/chat-attachments.md`：assistant 图片交错渲染和复制/翻译规则。
