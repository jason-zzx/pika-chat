# Design — 聊天通道出图

需求、决策与验收标准见 `prd.md`，现状锚点见 `research/current-state.md`。本文只写技术设计。

## 1. 模块边界

| 模块 | 改动 | 需求 |
|---|---|---|
| `src/server/ai/require-model.ts` | 新增 `imageOutput?: boolean` 选项；生效条件为 `options.imageOutput && selected.outputModalities.includes("image")` | R1 |
| `src/server/ai/chat-model.ts` | `createChatModelHandle` 透传 `imageOutput`；`ChatModelHandle` 新增 `imageOutput: boolean` | R1 |
| `src/server/ai/provider-factory.ts` | `createLanguageModel` 选项加 `imageOutput`；openai-compatible 下设置 `transformRequestBody` 注入 `modalities` | R1 |
| `src/server/ai/chat-image-output.ts`（新） | `openAiCompatibleImagesTransform`（TextStreamPart 层）与 `persistChatImages`（UI chunk 层） | R2 R3 R4 R5 |
| `src/server/ai/generation-turn.ts` | `runGenerationTurn` 传 `imageOutput: true`；`runTextTurn` 接上 providerOptions、`includeRawChunks`、两个 transform 和内部 AbortController | R1 R2 R3 R5 |
| `src/server/ai/generation-stream.ts` | `ChatChunk` 增加带 filename 的 file chunk；`applyChunk` 复制 filename，删除 `reasoning-file` 分支；`partChunks` 回放 filename | R3 R4 R8 |
| `src/server/ai/image/generate.ts` | 导出 `downloadImage` | R2 R3 |
| `src/server/ai/image/turn.ts` | 命名逻辑提成 `generatedImageFilename`，与聊天通道共用 | R3 |
| `src/components/chat/MessageItem.tsx` | `buildContentBlocks` 加 file 块；移除 assistant 顶部的图片区；改复制/翻译的隐藏条件 | R7 |
| `src/test-utils/generation-harness.ts` | fake provider 支持 `delta.images` 和 google `streamGenerateContent` | AC |
| `.trellis/spec/backend/image-generation.md` 等 | 契约更新 | R9 |

不新增表、列、依赖和 i18n 文案（错误文案复用 `file.quotaExceeded`、`provider.unexpectedResponse`）。

## 2. 开关：一处判定（R1）

```
runGenerationTurn
  requireModelForActor(pair, actor, { builtinSearch, imageOutput: true })
    └─ imageOutput = true && selected.outputModalities.includes("image")
       createChatModelHandle(..., { builtinSearch, imageOutput })
         ├─ handle.imageOutput = imageOutput
         └─ createLanguageModel(endpoint, modelId, { builtinSearch, imageOutput })
              openai-compatible: createOpenAICompatible({ ..., transformRequestBody:
                imageOutput ? (body) => ({ ...body, modalities: ["image", "text"] }) : undefined })
```

- 只有 `runGenerationTurn` 传 `imageOutput: true`。标题、压缩、翻译走各自的 `requireModelForActor` 或 `createChatModelHandle`，默认不开启，所以 AC1 中的"标题请求不含 `modalities`"天然成立。
- 只出图的模型走生图通道，handle 上的 language model 不会被调用，开关对它无副作用。
- 用 `transformRequestBody` 而不是 `providerOptions[<name>]`：后者的键由 SDK 从 `endpoint.name` 推导（`name.split(".")[0].trim()`），依赖内部实现，比较脆弱。`transformRequestBody` 是公开的 provider 级选项。
- google 的 `responseModalities` 是逐次调用的 providerOptions，在 `runTextTurn` 里按 `handle.imageOutput && handle.apiFormat === "google"` 合并：

```ts
providerOptions: {
  ...(reasoningEffort === undefined ? {} : { openaiCompatible: { reasoningEffort } }),
  ...(imageOutput && google ? { google: { responseModalities: ["TEXT", "IMAGE"] } } : {}),
}
// 两者都没有时传 undefined，保持现有请求体不变
```

## 3. 数据流

```
streamText({ includeRawChunks: imageOutput && openai-compatible,
             experimental_transform: [ ...search transform, openAiCompatibleImagesTransform? ],
             abortSignal: AbortSignal.any([hooks.signal, imageAbort.signal]) })
  │  TextStreamPart（google 原生自带 file / reasoning-file；
  │                  openai-compatible 由 transform 从 raw 合成 file）
  ▼
toUIMessageStream(...)            ← file / reasoning-file → data URL UI chunk
  ▼
.pipeThrough(persistChatImages)   ← file: downloadImage(dataUrl) → uploadFile → 规范 URL chunk
  │                                  reasoning-file: 丢弃
  ▼
writer.merge(...) → pump → hooks.onChunk → applyChunk（同步，只见到规范 URL）
```

### 3.1 `openAiCompatibleImagesTransform`（R2）

`StreamTextTransform`，只在 `imageOutput && apiFormat === "openai-compatible"` 时挂上。

- `raw` 部件：在边界用 Zod `safeParse` 解析一次（raw chunk 是未知数据），宽松 schema：`{ choices: [{ delta: { images: [{ image_url: { url } }] } }] }`，字段都用 `.nullish()`。对每个 url 调 `downloadImage(url, signal)`，再 enqueue `{ type: "file", file: new DefaultGeneratedFile({ data: bytes, mediaType }) }`。`raw` 部件本身不下传（`toUIMessageStream` 本来也会忽略它）。
- **文字切分**：openai-compatible provider 整段回复只用一个 text id。transform 记录当前打开的 text id；合成 file 之前，如果 text 还开着，先 enqueue `text-end`。之后同一个 id 的 `text-delta` 改写成新 id，并补发 `text-start`，对应的 `text-end` 也改写成新 id。这样 `applyChunk` 会生成"前文 part / file / 后文 part"，满足 AC3 的顺序。
- `downloadImage` 抛出的 `provider.unexpectedResponse`、下载失败，会作为流错误走现有的失败路径。
- raw chunk 先于同一 chunk 的解析结果到达（`openai-compatible index.js:748-751`），所以图片与文字的相对顺序保持在 chunk 粒度。

### 3.2 `persistChatImages`（R3 R4 R5）

`TransformStream<ChatChunk, ChatChunk>`，挂在 `toUIMessageStream` 的输出上。所有 apiFormat 都挂，这样任何来源的 file chunk 都不会以 data URL 形式漏出去。

```ts
transform: async (chunk, controller) => {
  if (chunk.type === "reasoning-file") return;            // D5
  if (chunk.type !== "file") { controller.enqueue(chunk); return; }
  const image = await downloadImage(chunk.url, signal);   // 解码 data URL、50 MiB 上限、魔数识别
  const uploaded = await uploadFile(
    { filename: generatedImageFilename(modelId, startedAt, ++count, image.mediaType),
      mediaType: image.mediaType, data: image.bytes },
    actor, { skipSizeLimit: true });                      // 配额不足时抛 413 file.quotaExceeded
  controller.enqueue({ type: "file", url: uploaded.url,
    mediaType: uploaded.mediaType, filename: uploaded.filename });
}
```

- 失败时（R5）：transform 先调用 `imageAbort.abort()` 中止服务商请求，再抛出原错误。
  - 抛出后，`createUIMessageStream` 的 merge 会捕获它，经 `failure.describe` 生成 error chunk；`describeProviderError` 对 `AppError` 保留 messageKey（`provider-error.ts:243`）。
  - outcome 由 `hooks.signal.aborted` 决定，内部 abort 不会被误判为 `stopped`。
  - 需要显式 abort 的原因：`void result.consumeStream()` 消费的是 tee 出来的另一支，UI 流出错不会让 SDK 停止读取服务商响应。
- 上传在 `pump` 之前完成，`applyChunk` 保持同步。上传期间后续 chunk 会排队等待，这是预期内的背压。
- 不使用 `generatedFileUrls`：文字通道的 failed/stopped 消息会保留 parts（runner 的 `final.parts ?? checkpointContentOf(...)`），图片仍被引用，不能回收。目标被删时，交给孤儿清理（R8）。

### 3.3 带 filename 的 file chunk（R3 R8）

UI `file` chunk 的 SDK 类型没有 filename，客户端 schema 是 `looseObject`，所以多带一个字段可以通过校验。

```ts
// generation-stream.ts
type StoredFileChunk = { type: "file"; url: string; mediaType: string; filename?: string };
export type ChatChunk = UIMessageChunk<ChatMetadata, ChatDataParts> | StoredFileChunk;

case "file":
  state.message.parts.push({ type: "file", url: chunk.url, mediaType: chunk.mediaType,
    ...("filename" in chunk && chunk.filename ? { filename: chunk.filename } : {}) });
```

- `StoredFileChunk` 结构上兼容 SDK 的 file chunk，`writer.merge` 和发布给客户端都不需要转换。
- 客户端 reducer 只复制 url 和 mediaType，直播时 part 上没有 filename（只影响预览标题和 alt），重新加载后就有。下载文件名来自 `/api/files/<id>` 的 Content-Disposition，不受影响。
- `partChunks` 的 file 分支回放时带上 filename，checkpoint 恢复的条目因此保留它。
- `reasoning-file` 分支从 `applyChunk` 删除：文字通道已在上游过滤，生图通道从不产生它。

### 3.4 命名（R3）

`image/turn.ts` 的 `GENERATED_IMAGE_EXTENSIONS` 和 nameBase 逻辑提成 `generatedImageFilename(modelId, at, index | undefined, mediaType)`。
- 生图通道：批量大于 1 时才带序号，保持原行为。
- 聊天通道：总是带 1 起的序号，因为流式时不知道总张数。

## 4. 前端（R7）

- `buildContentBlocks` 新增 `{ kind: "file", key, part }`，与 text、reasoning、tool 块一样按 part 顺序产出，渲染时用 `AttachmentCard`（带 `onEdit={onEditImage}`）。
- 删除 assistant 分支顶部的 `fileParts` 区块（`MessageItem.tsx:699` 附近）。生图通道的 parts 是 `[file..., text?]`，所以仍然先图后文（AC11）。
- `hasGeneratedImages` 改为 `!isUser && fileParts.length > 0 && !hasAnswer`，`hideCopy` 和 `onTranslate` 沿用这个变量。
- 用户消息分支不改。
- 连续多张图（相邻 file 块）放进同一个 flex-wrap 容器，与现在的横向排列一致。实现方式：在渲染层把相邻的 file 块聚成一组。

## 5. 兼容性与回滚

- 输出模态不含 image 的模型：请求体、流和落库都与改动前一致（AC1、AC2 断言）。
- 已存在的 data URL 旧 part：不迁移，读取时照旧被过滤。
- 回滚点：
  - `runGenerationTurn` 不再传 `imageOutput: true`，即可关闭请求侧开关；
  - `persistChatImages` 是独立的 pipe，可以单独保留，保证不再有 data URL 落库；
  - 前端改动独立。
- 风险：
  - OpenRouter `delta.images` 的形状未经实测（AC13）。
  - 其他 openai-compatible 网关收到未知的 `modalities` 参数可能报 400。只影响用户标了 `[text,image]` 的模型，报错原样透传，用户可以在编辑弹窗里取消 image。
  - google 上不支持 IMAGE 输出、却被目录标为 `[text,image]` 的模型会 400，处理方式同上。

## 6. 测试策略

不用 mock，扩展现有 fake provider（`src/test-utils/generation-harness.ts`，本地 HTTP socket）：
- openai-compatible SSE：可编排 `delta.images` chunk、HTML 字节的 data URL；记录请求体（`modalities`）和连接中止。
- google：新增 `:streamGenerateContent?alt=sse` 路由，可编排 text、`inlineData`、`thought: true` 的 `inlineData`；记录 `generationConfig`。
- 集成测试放在 `generation-execution.integration.test.ts`（或同目录新文件），覆盖 AC1–AC10。
- `generation-stream.test.ts`：filename 透传、`partChunks` 回放 filename。
- `MessageItem.test.tsx`：覆盖 AC11。
