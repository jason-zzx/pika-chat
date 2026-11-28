# 生图模型识别与生成链路修复

## Goal

修复 2026-11-27 生图链路审查发现的 F1–F10：
- 常见生图模型能被正确识别，用户也能手动纠正；
- "文字+图片"类模型不再被误旁路到生图通道；
- 堵住服务端图片下载的回显式 SSRF；
- 减少"已被服务商计费却没有结果"和"报错看不懂"的情况。

## Background（代码证据，2026-11-27 审查）

审查方法：通读生图链路代码；用项目真实的 `fillMetadataForModelIds` + `imageCapabilityFor`，喂入当日 models.dev 快照，实测常见模型 ID 的判定结果。

### 现状链路

- **识别**：全项目只有一条判定 `outputModalities.includes("image")`，分布在 `generation-turn.ts:200/340/543`、`Composer.tsx:141/144`、`ChatView.tsx:407/410/1140`、`ModelPicker.tsx:199`、`title.service.ts:108`。`outputModalities` 只来自 models.dev 目录匹配（`model-catalog.ts` `matchScore`/`hitToMetadata`），未命中 → `["text"]` + `metadataSource: "default"`。
- **参数能力**：`src/lib/image-capabilities.ts` 静态族表，按 ID 末段子串匹配，未命中 → `DEFAULT_IMAGE_CAPABILITY`。
- **执行**：`prepareSendTurn`/`prepareRegenerateTurn` 预检 → `runGenerationTurn` → `runImageTurn`（`turn.ts`）→ `generateImageForEndpoint`（`generate.ts`）→ 逐张 `uploadFile`。

### 聊天通道图片输出现状（决定本任务边界）

- AI SDK 会把模型返回的文件转成 `file` chunk，url 为 base64 data URL（`ai@7.0.181` dist `index.js:3873`）。
- google provider 支持 `responseModalities`/`imageConfig`，但 `runTextTurn` 未开启（`generation-turn.ts:759`）。
- openai-compatible provider 只解析 `text`/`thinking`，OpenRouter `message.images` 这类图片会被静默丢弃。
- 累加器把 data URL 原样写进消息 JSON（`generation-stream.ts:288`）：绕过 `uploadFile` 与配额，也不满足 `chatFilePartSchema` 的 `/api/files/<id>` 约束；"编辑这张图"（`ChatView.tsx:1577`）会因此失败。
- `attachments.ts:360` 回放时丢弃所有 assistant file part。
- 结论：聊天通道目前**不支持**显示模型输出的图片。"文字+图片"模型走聊天通道时，只有文字能正常工作。

### 存量数据与升级路径

- 生图功能 2026-09-23 上线（PostgreSQL 时代，0.3.x），gemini-image 等记录在库中存为 `[text,image]`，旧规则下作为生图模型工作。
- 1.0.0（2026-11-25）改为 SQLite，从 PostgreSQL 一次性导入。导入发生在 `migrate()` 之后（`instrumentation.ts:37` → `maybeImportPostgres`）。所以只靠 SQL 迁移，覆盖不到"从 0.4.2 直接升级"的用户导入进来的记录。

## Key Decisions（2026-11-27 用户决策）

1. **范围**：F1–F10 全部做，单任务、不拆子任务。
2. **路由规则**：输出模态含 `image` 且不含 `text` → 生图通道；含 `text` → 聊天通道。取代旧的"含 image 即生图"。
3. **已知生图族入库归一化为 `["image"]`**：能力表 `FAMILY_RULES` 命中的 ID，在目录填充时写成 `["image"]`，前提是目录未命中，或目录结果含 image。理由：这些模型在本系统只能走生图端点。其余模型保留目录原值，例如 `openrouter/auto` 的 `[image,text]` 走聊天。
4. **手动覆盖 UI**：模型编辑弹窗新增"输出模态"标签（text / image），与输入模态并列；只勾 image 即为生图模型。
5. **存量回填**：一次性把已知族记录改写为 `["image"]`，SQLite 存量和 PostgreSQL 导入两条路径都要覆盖。
6. **F3 SSRF 只做内容校验，不按地址过滤**：
   - 自托管场景下访问内网其他服务属正常用法，与 baseUrl 策略一致。
   - 下载结果必须按魔数识别为 png/jpeg/webp/gif 才入库；限制大小。
   - 不拦链路本地地址（用户否决：内容校验已覆盖云元数据）。
7. **F5**：Gemini 只回文字时按正常回答展示；被安全拦截且没有文字时，报带拦截原因的专门错误；n>1 时有一张成功就保留成功的部分，全部失败才报错；多次请求的文字合并。
8. **聊天通道出图另开任务**。该任务落地时，可重新评估 gemini-image 族是否改回 `[text,image]`。

### 待最终评审确认的提议

- 下载协议放行 `http`/`https`/`data`。`data:` 在本地解码、不发网络请求；部分网关在 `url` 字段直接返回 data URL。这一点比决策 6 中"只允许 http/https"的原话多放行了 `data`。（已确认；2026-11-28 精简后由 Node fetch 自身的协议支持执行，不再自建白名单。）
- 下载大小上限 50 MiB（固定常量）。
- 配额预检：已用量 ≥ 配额（`assertUploadQuota(actor, 1)` 不通过）时直接 413；剩余空间大于 0 但不够存下结果的情况不做预估。
- 引用块拼进生图提示词的格式：`引用文本\n\n用户文本`，不加 `<quote>` 标签（生图模型会把标签当成要画的文字）。

## Requirements

- **R1（F2）路由判定集中化**：新增 client-safe 的 `isImageGenerationModel(outputModalities)`（含 image 且不含 text），替换全部 `outputModalities.includes("image")` 调用点（见现状链路列表）。
- **R2（F1/F2）入库归一化**：`fillMetadataForModelId`/`fillMetadataForModelIds` 对已知族 ID 应用决策 3，`hydrateUnsourcedModels`、`addProviderModel`、`syncProviderModels`、`resetFromCatalog` 都走这条路径。用户在添加时显式给的 `outputModalities` 优先。
- **R3（F1/F2）存量回填**：
  - 新增 SQL 数据迁移：已知族 ID 且（输出含 image，或 `metadata_source` 为 NULL/`default`）的记录改为 `["image"]`；
  - PostgreSQL 导入在 COMMIT 前执行同一条语句。
- **R4（F1）编辑弹窗输出模态**：
  - `ModelEditorDialog.tsx:49` 旁新增 `text`/`image` 输出模态标签（图片输出用 ImageIcon，区别于视觉输入的 EyeIcon），附提示"只勾选 image 即为生图模型"；
  - 至少选一项；
  - 创建模式只在用户动过时发送，编辑模式总是发送；
  - "从目录重置"后同步刷新。
- **R5（F9）设置页标识**：`model-capabilities.tsx:54` 的 `ModelCapabilityIcons` 对生图模型显示 ImageIcon。
- **R6（F8）族表匹配修正**（`image-capabilities.ts`）：
  - `nano-banana` / `nano-banana-2-lite` → 1K 规则（L188）；
  - `nano-banana-pro` / `nano-banana-2` → 15 比例 + 1K–4K 规则；
  - `gpt-image-2-5*` → gpt-image-2.5 规则（L87）。
- **R7（F3）下载校验**：`generate.ts:293` `downloadImage`：
  - 协议限 http/https/data（由 Node fetch 自身执行）；
  - 超过 50 MiB 即中止；
  - 魔数识别失败 → 502 `provider.unexpectedResponse`，不入库；
  - mediaType 以魔数结果为准。
- **R8（F4）配额预检**：send/regenerate 的生图分支在任何写入前调用 `assertUploadQuota(actor, 1)`；不通过 → 413 `file.quotaExceeded`。
- **R9（F5）Gemini 结果处理**：
  - `generate.ts:415` 无图但有文字 → 返回空图 + 文字，消息按 completed 落库，只含文字；
  - 无图无文字且有 `promptFeedback.blockReason` 或非 STOP `finishReason` → 502 `image.blocked`（`{reason}`）；
  - `generate.ts:427` 改为容忍部分失败，全部失败时抛第一个错误；
  - `generate.ts:434` 合并所有结果的文字。
- **R10（F6）引用进提示词**：生图提示词 = 引用文本 + 空行 + 用户文本（`generation-turn.ts:570` 现只取 text）。
- **R11（F7）提示词必填**：send/regenerate 预检中，提示词（含引用）trim 后为空 → 400 `image.promptRequired`，先于任何写入。
- **R12 i18n**：新增 `Errors.image.blocked`、`Errors.image.promptRequired`，以及输出模态标签、提示、校验文案；en/zh-CN 同步，不出现硬编码 JSX 字符串。
- **R14 生图超时 120s → 290s**（2026-11-28 用户追加）：`generate.ts:34` `GENERATION_TIMEOUT_MS`。取 290s 而非 300s：Node 24 自带 undici 7.30.2 的默认 `headersTimeout`/`bodyTimeout` 为 300s（`undici/lib/dispatcher/client.js:262-263`），非流式生图端点出图完成才回响应头，290s 保证本端超时先触发，报错稳定为 `provider.timedOut` 而非 `fetch failed`。超过 300s 需自定义 dispatcher，不做。
- **R13（F10）spec 更新**：`.trellis/spec/backend/image-generation.md` 去掉已不存在的 `createImageGenerationResponse`/`imageGenerationResponse`/`executeImageTurn`，补全 `resolveImageReferences` 的 `modelId` 参数，并写入本任务的新契约：路由规则、归一化、下载校验、F5 语义、配额预检、提示词组装、错误矩阵；`provider-configs.md` 同步输出模态的可编辑性。

## Acceptance Criteria

- [x] AC1（R2）用假目录做单测：
  - `doubao-seedream-4-5-251128`（未命中）→ `["image"]`；
  - `gemini-2.5-flash-image`（目录 `[text,image]`）→ `["image"]`；
  - `openrouter/auto`（目录 `[image,text]`）→ 保持原值；
  - `gpt-5.5` → `["text"]`；
  - 族表命中但目录只给 `["video"]` → 保持 `["video"]`。
- [x] AC2（R1）输出为 `[text,image]` 的模型走文本 turn（streamText），`["image"]` 走生图 turn；标题生成对 `[text,image]` 模型正常调用 LLM。
- [x] AC3（R3）迁移语句对预置记录的效果：
  - gemini-image `[text,image]`（任意来源，包括 `user`）→ `["image"]`；
  - doubao-seedream `["text"]` + `default` → `["image"]`；
  - doubao-seedream `["text"]` + `user` → 不变；
  - `openrouter/auto` → 不变；
  - 再执行一次结果不变（幂等）。
- [x] AC4（R3）PostgreSQL 导入：导入进来的 gemini-image `[text,image]` 记录在导入完成后为 `["image"]`。
- [x] AC5（R4）编辑弹窗：
  - 可勾选 text/image；两项都取消时提示错误且不提交；
  - 创建模式未动输出模态时请求体不含 `outputModalities`；
  - 编辑保存后模型按新路由生效；
  - "从目录重置"后标签同步刷新。
- [x] AC6（R5）设置页模型行：`["image"]` 显示生图图标，`[text,image]` 不显示。
- [x] AC7（R6）单测：
  - `nano-banana`、`nano-banana-2-lite` → 1K 规则；
  - `nano-banana-pro`、`nano-banana-2` → 15 比例 + 1K–4K；
  - `gpt-image-2-5-flare` → gpt-image-2.5 规则；
  - 既有族用例不回归。
- [x] AC8（R7）单测：
  - 下载返回 HTML/JSON 字节 → 502 `provider.unexpectedResponse`，不调用 `uploadFile`；
  - 超过 50 MiB → 拒绝；
  - `ftp:`/`file:` URL → 被 fetch 拒绝（`fetch failed`）；
  - `data:image/png;base64,...` → 成功；
  - Content-Type 声称 png、实际是 jpeg → 按 `image/jpeg` 入库。
- [x] AC9（R8）配额已满：send 与 regenerate 都返回 413 `file.quotaExceeded`，不调用服务商，不产生 topic/message 记录。
- [x] AC10（R9）单测：
  - 只回文字 → completed 消息只含该文字，无 file part；
  - `promptFeedback.blockReason: "SAFETY"` 且无内容 → failed，错误文案含 `SAFETY`；
  - n=2 一次成功一次 500 → 消息含 1 张图；
  - n=2 全部失败 → 按第一个错误的映射失败。
- [x] AC11（R10）带引用的生图请求，发给服务商的 prompt 为 `引用文本\n\n用户文本`。
- [x] AC12（R11）纯附件消息、纯空白文本、对纯附件用户消息切换生图模型重新生成 → 400 `image.promptRequired`，无写入。
- [x] AC14（R14）`GENERATION_TIMEOUT_MS` 为 290_000，注释说明低于 undici 300s 默认上限的原因。
- [x] AC13 `pnpm test`、`pnpm lint`、`pnpm typecheck`、`pnpm build` 全部通过。

## Out of Scope

- 聊天通道出图（另开任务）：google `responseModalities`、`file` chunk 落盘、历史回放与 thought signature、openai-compatible 网关私有图片字段解析
- qwen-image-edit / DashScope 原生 transport（沿用 09-24 的二期决策）
- Imagen `:predict` 适配
- 下载地址的 IP/网段过滤
- 按输出尺寸预估配额
- CHANGELOG（发版时另行整理）

## Risks / Deferred

- 迁移的 LIKE 模式是 `FAMILY_RULES` 在 2026-11-27 的一次性快照；之后新增的族只走 R2 的入库归一化，不再回填存量。
- 已知族里如果有记录被目录标为 `[text,image]`、而用户其实想让它走聊天通道（目前没有这种用例），回填后需要用户在 UI 里重新勾上 text。
