# 聊天通道出图 — 现状证据（2026-11-28）

## SDK 层

- `ai@7.0.181` `dist/index.js:3873-3880`：`toUIMessageStream` 把 `file` / `reasoning-file` 流部件转成 UI chunk，
  `url = data:<mediaType>;base64,<base64>`，并带上 `providerMetadata`。
- UI `file` / `reasoning-file` chunk 只有 `url`、`mediaType`、`providerMetadata` 三个字段（`index.js:2974-2985`），没有 filename。
- 客户端 reducer（`index.js:3405-3413`）把两种 chunk 原样推成 `file` / `reasoning-file` 两种 UI part。
- `@ai-sdk/google@4.0.126`：
  - 流式 `inlineData` → `file`，`thought: true` 的 → `reasoning-file`，带 `thoughtSignature`（`index.js:3885-3910`）。
  - `responseModalities` / `imageConfig` 是 providerOptions（`index.js:1144`、`1232`、`3339-3342`）。
  - 回放时 assistant 的 `file` / `reasoning-file` part 会序列化成 `inlineData`，并带上 `thoughtSignature`（`index.js:849-905`）。
- `@ai-sdk/openai-compatible@3.0.94`：
  - `convertOpenAICompatibleContent` 只认 `text`、`thinking`（`index.js:919-939`）。
  - 流式 `delta` 的 schema 是严格的 `z.object`（`index.js:963-985`），`images` 等非标字段在解析阶段就被剥掉。
  - `includeRawChunks` 会输出 `raw` 部件，内容是原始 chunk JSON（`index.js:748-751`），可在 `experimental_transform` 里读取。
  - `providerOptions[<provider name>]` 中不在已知选项里的键会透传进请求体（`index.js:529-532`）。provider name 即 `endpoint.name`（`provider-factory.ts:59-61`），是用户填的配置名。

## 本项目链路

- `runTextTurn` 的 `providerOptions` 只有 `openaiCompatible.reasoningEffort`（`generation-turn.ts:773`），没有 `responseModalities`。
- 累加器（`generation-stream.ts:288-295`）把 `file` 和 `reasoning-file` 都落成 `{type:"file", url, mediaType}`：data URL 原样保留，`providerMetadata` 丢失。
- `hooks.onChunk` → `applyChunk` 必须同步（`generation-stream.ts:122-126` 注释）。异步上传只能放在 turn 自己的流里，在 `pump` 之前完成。
- 落库 `writeAssistantTurnRow`（`message.service.ts:680`）不做 schema 校验。checkpoint 每 `CHECKPOINT_INTERVAL_MS` 写一次完整 parts（`generation-runner.ts:471-500`）。
- 读取 `uiPartsFromJson`（`message.service.ts:24-32`）逐项过 `chatStoredPartSchema`。`chatFilePartSchema.url` 必须匹配 `^/api/files/[\w-]+$`（`chat.ts:88-96`），所以 data URL 的 file part 在读取时被静默丢弃。
- 文件引用：`message_file_refs` 由 SQLite 触发器根据 `chat_messages.parts` 维护（`schema/file.ts:60-68`）。parts 里写的是 `/api/files/<id>` 时，引用、删除级联和孤儿清理（`ORPHAN_FILE_TTL_MS` 24h，`file.service.ts:90`）都会自动生效。
- 生图通道的落盘范式：`uploadFile(..., { skipSizeLimit: true })` 逐张上传，`file` chunk 写 `/api/files/<id>`，`final.parts` 带 filename；中途失败时清理已上传的文件；`generatedFileUrls` 交给 runner，由它决定是否回收（`image/turn.ts:248-350`，`generation-runner.ts:520-570`）。
- 回放：`attachments.ts:359-363` 丢弃所有 assistant file part；只剩空 parts 的 assistant 消息整条移除（`:405-407`）。
- 前端：
  - `MessageItem.tsx:494` 只取 `type === "file"`，直播中的 `reasoning-file` 不渲染。
  - `MessageItem.tsx:554` 只要 assistant 消息有 file part 就隐藏复制和翻译。
  - `MessageItem.tsx:699` 把所有图片放在内容块之前；`buildContentBlocks`（`:277-310`）不处理 file。
  - `AttachmentCard` 的图片支持预览和"编辑这张图"（`MessageItem.tsx:115-186`）。
- Markdown：streamdown 2.8.1 默认 `allowDataImages: true`、`allowedImagePrefixes: ["*"]`。网关把图片以 `![](data:...)` 塞进文本时，会被当作 markdown 图片渲染，同时整段 base64 落进 text part。

## 外部：OpenRouter（2026-11-28 查询）

- Gemini 图片模型、gpt-5-image 等"文字+图片"模型走 `POST /api/v1/chat/completions`，请求要带 `modalities: ["image","text"]`，可选 `image_config`。
- 返回的图片在 `message.images`（非流式）里。按记忆，每项形如 `{type:"image_url", image_url:{url:"data:image/png;base64,..."}}`，流式在 `choices[].delta.images`。**本次没能在官方文档中确认字段形状，实现前需用真实请求验证。**
- 只出图的模型走 `POST /api/v1/images`（不是 `/images/generations`），返回 `data[].b64_json|url`。
- 推论：OpenRouter 上的 `google/gemini-*-image` 按末段命中族表，会被归一化成 `["image"]` 并路由到 `{baseUrl}/images/generations`，在 OpenRouter 上走不通。

Sources:
- https://openrouter.ai/docs/features/multimodal/image-generation
- https://openrouter.ai/docs/guides/overview/multimodal/image-generation
- https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request
- https://openrouter.ai/blog/insights/every-modality-one-api/
