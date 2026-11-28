# 聊天通道出图

## Goal

聊天模型（输出模态同时含 `text` 和 `image`）在回复中输出的图片，要能落盘为普通附件，直播和重新加载后都显示在正确位置，并保留"预览 / 编辑这张图"。

承接 `.trellis/tasks/archive/2026-11/11-27-image-gen-fixes` 的 Out of Scope 遗留项"聊天通道出图"，以及它的 Key Decision 8（"可重新评估 gemini-image 族是否改回 `[text,image]`"，本任务决定不改，见 D2）。

## Background（代码证据，完整锚点见 `research/current-state.md`）

现状：聊天通道收到模型图片时，**直播能显示，刷新后消失，base64 残留在库里**。

- SDK 把模型图片转成 data URL 的 `file` / `reasoning-file` UI chunk（`ai` `index.js:3873-3880`），chunk 不带 filename。
- 累加器原样落库 data URL，把 `reasoning-file` 并成 `file`（`generation-stream.ts:288-295`）。这条路径不经过 `uploadFile`、不受配额限制，checkpoint 还会每次重写整段 base64。
- 读取时 `uiPartsFromJson`（`message.service.ts:24-32`）按 `chatFilePartSchema` 的 `/api/files/<id>` 正则（`chat.ts:88-96`）静默丢弃 data URL 的 part。
- google：`runTextTurn` 没有传 `responseModalities`（`generation-turn.ts:773`）。
- openai-compatible：只解析 text/thinking；流式 `delta` 用严格 schema，`images` 字段被剥掉，只能从 raw chunk 读取。
- OpenRouter：文字+图片模型（Gemini 图片模型、gpt-5-image）走 `chat/completions`，请求要带 `modalities: ["image","text"]`，图片放在 `images` 字段里。字段形状尚未在官方文档里确认。
- 前端：图片统一排在内容块之前（`MessageItem.tsx:699`）；只要 assistant 带 file 就隐藏复制和翻译（`MessageItem.tsx:554`）。
- 生图通道已有可复用的范式：`uploadFile(..., { skipSizeLimit: true })`、`downloadImage` 的大小上限和魔数校验（`image/generate.ts:308`）、`<model>-<timestamp>.<ext>` 命名（`image/turn.ts:158-163, 265-282`）。`message_file_refs` 由触发器根据 parts 维护，删除级联和孤儿清理（24h）不需要额外接线。

## Decisions（2026-11-28 用户确认）

- **D1 来源范围**：google 原生，加上 openai-compatible 的 OpenRouter 风格 `images` 字段。正文内的 markdown data URL 不处理。
- **D2 gemini-image 族路由不变**：入库归一化与迁移 `0004` 保持原样，不做新迁移。是否在聊天通道出图，只看输出模态是否同时含 `text` 和 `image`（目录值，或用户在模型编辑弹窗里勾选）。OpenRouter 上的 gemini-image 需要用户手动勾上 text。
- **D3 不回放 assistant 图片**：`attachments.ts:359-363` 的丢弃规则不变，多轮改图沿用"编辑这张图"。不持久化 `providerMetadata` / thoughtSignature。
- **D4 图文交错**：assistant 图片按 part 顺序与文字、推理、工具块交错渲染。复制和翻译只在消息带图且没有非空文字时隐藏。
- **D5 丢弃 `reasoning-file`**：服务端过滤，不推给前端、不落盘、不占配额。
- **D6 配额不足时整轮失败，不做预检**：存图时报 413 `file.quotaExceeded`，本轮以 `failed` 结束，已输出的文字和已存的图保留，图之后的输出放弃。发送前不做配额预检。
- **D7 不提供出图参数**：聊天通道不显示比例、分辨率、张数选择器，用模型默认值。

## Requirements

- **R1 请求侧开启图片输出**：只对文字 turn（`runTextTurn`），且所选模型输出模态含 `image` 时生效。
  - google：`providerOptions.google.responseModalities = ["TEXT","IMAGE"]`。
  - openai-compatible：请求体加 `modalities: ["image","text"]`。
  - claude：不处理。
  - 标题、压缩、翻译等辅助调用一律不开启。
  - 输出模态不含 `image` 的模型，请求体与改动前逐字节一致。
- **R2 openai-compatible 响应解析**（D1）：
  - R1 生效时，读取流式 raw chunk 的 `choices[].delta.images[].image_url.url`，解析出图片，并保持它在文字中的位置：图片前后的文字分成两个 text part。
  - url 走 `downloadImage` 的校验：http(s)/data 协议、50 MiB 上限、按魔数识别。
- **R3 落盘为普通附件**：聊天 turn 产出的每张图片都 `uploadFile`（owner = actor，`skipSizeLimit: true`，仍受存储配额限制）。
  - 推给前端和落库的 file part 都只用 `/api/files/<id>`，`mediaType` 以魔数识别结果为准，带 filename（`<model>-<turn时间>-<n>.<ext>`）。
  - 任何 data URL 都不进入客户端流、checkpoint 或消息 JSON。
- **R4 过滤 `reasoning-file`**（D5）。
- **R5 失败语义**（D6）：
  - 存图时配额不足 → `failed` + `file.quotaExceeded` 文案；图片字节不是图片 → `failed` + `provider.unexpectedResponse`。
  - 两种情况都保留已产出的 parts，并中止对服务商的请求。
  - 不新增发送前预检。
- **R6 回放与编辑**（D3）：
  - assistant 图片仍然不进入模型请求。
  - 对聊天通道生成的图点"编辑这张图"，能作为用户附件正常发送。
- **R7 前端显示**（D4）：
  - assistant file part 按 part 顺序和其他内容块交错渲染。
  - 复制和翻译只在"有 file 且没有非空文字"时隐藏。
  - 生图通道消息的外观不变。
- **R8 生命周期**：
  - 停止时，已存的图随 `stopped` 消息保留。
  - checkpoint 和断线重连的回放都只带规范 URL。
  - 目标在生成中被删除时，已上传的图交给 24h 孤儿清理回收，不另做即时清理。
- **R9 spec 更新**：
  - `image-generation.md`：更新"聊天通道不渲染模型图片"一段，以及 Design Decisions 里"Revisit the gemini families"的结论（D2）。
  - 在合适的 spec 中补充聊天通道出图契约：开关条件、两种来源、落盘、过滤、失败矩阵、显示规则。

## Acceptance Criteria

- [x] AC1（R1）fake provider 断言：
  - openai-compatible `[text,image]` 模型的聊天请求含 `modalities: ["image","text"]`；
  - `[text]` 模型的请求体不含 `modalities`；
  - `[text,image]` 模型的标题生成请求不含 `modalities`。
- [x] AC2（R1）google `[text,image]` 模型的聊天请求含 `generationConfig.responseModalities: ["TEXT","IMAGE"]`；`[text]` 模型不含。
- [x] AC3（R2/R3）openai-compatible 流依次给出"文字 A、`delta.images`（png data URL）、文字 B"：
  - completed 消息的 parts 依次为 `text(A)`、`file(/api/files/<id>, image/png, filename)`、`text(B)`；
  - `files` 行属于 actor，`message_file_refs` 有对应记录；
  - 存库的 parts JSON 不含 `data:`；
  - `listTopicMessages` 重新读取后仍有这条 file part。
- [x] AC4（R3）google 流的 `inlineData` 图片与 AC3 同样落盘、同样能读回。
- [x] AC5（R4）`thought: true` 的 `inlineData`：不发布 chunk，不新增 `files` 行，不进入 parts。
- [x] AC6（R5）配额已满时模型输出图片：
  - 消息为 `failed`，errorMessage 为 `file.quotaExceeded` 文案；
  - 图片之前的文字保留；
  - 不新增 `files` 行；
  - fake provider 记录到连接被中止。
- [x] AC7（R5）图片字节不是图片（例如 HTML）：`failed`，`provider.unexpectedResponse`，不新增 `files` 行。
- [x] AC8（R6）上一轮 assistant 带图时，下一轮发给服务商的请求里没有这张图。
- [x] AC9（R6）用 AC3 生成的 `/api/files/<id>` 作为用户附件再发一条消息：发送成功，并按输入模态路由。
- [x] AC10（R8）图片落盘后停止：消息为 `stopped`，图片 part 和 `files` 行都保留。
- [x] AC11（R7）`MessageItem` 测试：
  - `[text, file, text]` 按顺序渲染；有文字时显示复制和翻译；
  - 纯图片的 assistant 消息隐藏复制和翻译；
  - 生图通道的 `[file, text]` 消息仍然是先图后文。
- [x] AC12 `pnpm test`、`pnpm lint`、`pnpm typecheck`、`pnpm build` 全部通过。
- [ ] AC13（R2）用真实 OpenRouter 请求抓一次流式响应，确认 `delta.images` 的形状与解析一致；不一致时按实测修正 schema 和 fake provider 的数据。需要用户提供 OpenRouter key，或由用户自己执行。

## Out of Scope

- 正文内 markdown data URL 图片（D1）
- gemini-image 族的路由或归一化变更、新迁移（D2）
- assistant 图片回放、thoughtSignature 持久化（D3）
- `reasoning-file` 的显示（D5）
- 发送前配额预检（D6）
- 聊天通道的出图参数（D7）
- openai-compatible 非流式响应的 `message.images`：聊天 turn 一律走流式
- 已经落库的 data URL 旧 part：不迁移，读取时继续被过滤
- 目标被删时的即时清理（交给孤儿清理）
- claude 格式出图

## Deferred（归档时，2026-11-28）

- AC13 未完成：OpenRouter `delta.images` 的字段形状尚未用真实请求验证（命令见 `implement.md` §0）。实测不一致时另开小修复任务，同步修改 `rawImagesSchema`（`src/server/ai/chat-image-output.ts`）和 `src/test-utils/generation-harness.ts` 的 fixture。spec `backend/image-generation.md` 中已有对应的 Warning 注记。
