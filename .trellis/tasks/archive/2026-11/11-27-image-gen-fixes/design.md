# Design — 生图模型识别与生成链路修复

需求、决策与验收标准见 `prd.md`。本文只写技术设计。

## 1. 模块边界

| 模块 | 改动 | 对应需求 |
|---|---|---|
| `src/lib/image-capabilities.ts` | 新增 `isImageGenerationModel`、`matchImageFamily`；修正 nano-banana / gpt-image-2-5 匹配 | R1 R2 R6 |
| `src/server/ai/model-catalog.ts` | `fillMetadataForModelId(s)` 应用已知族归一化 | R2 |
| `src/server/db/migrations/0004_image_only_models.sql`（custom） | 一次性回填 | R3 |
| `src/server/db/import-postgres.ts` | COMMIT 前执行 0004 的同一份 SQL | R3 |
| `src/server/ai/generation-turn.ts` | 路由改用 R1；配额预检；提示词改用 `imagePromptFromParts` | R1 R8 R10 R11 |
| `src/server/ai/image/turn.ts` | `imagePromptFromParts`；`assertImageGenerationSupported` 增加提示词校验 | R10 R11 |
| `src/server/ai/image/generate.ts` | `downloadImage` 校验；google 适配器的 F5 语义 | R7 R9 |
| `src/server/services/title.service.ts` | 路由改用 R1 | R1 |
| `src/components/chat/{Composer,ChatView,ModelPicker}.tsx` | 路由改用 R1 | R1 |
| `src/components/provider/ModelEditorDialog.tsx` | 输出模态标签 | R4 |
| `src/components/provider/model-capabilities.tsx` | 生图图标 | R5 |
| `messages/{en,zh-CN}.json` | 新增文案 | R12 |

不新增表，不新增列，不新增依赖。

## 2. 路由判定（R1）

```ts
// lib/image-capabilities.ts — client-safe
/** 只输出图片（不含 text）的模型走生图通道；含 text 的走聊天通道。 */
export function isImageGenerationModel(outputModalities: readonly string[]): boolean {
  return outputModalities.includes("image") && !outputModalities.includes("text");
}
```

替换以下调用点，逐一替换，不保留旧写法：
- `generation-turn.ts:200/340/543`
- `Composer.tsx:141/144`
- `ChatView.tsx:407/410/1140`
- `ModelPicker.tsx:199`
- `title.service.ts:108`

替换完成后，`grep -rn 'outputModalities.includes("image")' src` 应只命中 helper 本身。

改动后的行为：
- 存为 `[image,text]` 的 `openrouter/auto`、`deep-research-*` 走聊天通道，不需要迁移；
- 标题服务对这类模型正常调用 LLM。

## 3. 已知族与入库归一化（R2、R6）

```ts
// lib/image-capabilities.ts
/** 命中的族能力；未命中返回 null。imageCapabilityFor 改为 matchImageFamily(id) ?? DEFAULT_IMAGE_CAPABILITY */
export function matchImageFamily(modelId: string): ImageModelCapability | null
```

`model-catalog.ts`：`fillMetadataForModelId` 与 `fillMetadataForModelIds` 原本都是 `lookup ?? defaultModelMetadata()`，改为统一经过一个本地函数：

```ts
function withImageFamilyOutput(modelId: string, hit: ModelMetadataFields | null): ModelMetadataFields {
  const family = matchImageFamily(modelId) !== null;
  if (!hit) {
    return defaultModelMetadata(family ? { outputModalities: ["image"] } : {});
  }
  return family && hit.outputModalities.includes("image")
    ? { ...hit, outputModalities: ["image"] }
    : hit;
}
```

- 目录命中但不含 image（例如 `["video"]`）时，信任目录，不改写。
- 族检测命中、但目录未命中的记录，`metadataSource` 仍为 `"default"`。`hydrateUnsourcedModels` 对 default 行只采纳目录命中，所以这类存量记录不会在读取时改写，由 R3 的迁移负责。
- `addProviderModel` 的 `input.outputModalities ?? fill.outputModalities` 保持不变：用户显式给的值优先。

R6 的匹配修正：

```ts
// gpt-image-2.5 规则
matches: (id) => id.includes("gpt-image-2.5") || id.includes("gpt-image-2-5"),

// 15 比例 + 1K–4K 的 Gemini 规则
matches: (id) =>
  (id.includes("gemini-3.1-flash-image") && !id.includes("lite")) ||
  id.includes("gemini-3-pro-image") ||
  id.includes("nano-banana-pro") ||
  (id.includes("nano-banana-2") && !id.includes("lite")),

// 1K Gemini 规则
matches: (id) =>
  id.includes("nanobanana") || id.includes("nano-banana") ||
  (id.includes("gemini") && id.includes("image")),
```

## 4. 存量回填（R3）

### 4.1 迁移

用 `DATABASE_PATH=<tmp>/gen.db pnpm drizzle-kit generate --custom --name image_only_models` 生成 `0004_image_only_models.sql` 和对应的 journal 条目，先例见 `0001_message_file_refs_triggers.sql`。

```sql
-- One-time snapshot of FAMILY_RULES (src/lib/image-capabilities.ts, 2026-11-27):
-- known image-generation families become image-only so the new routing rule
-- (image without text) keeps them on the image path. Also executed by the
-- PostgreSQL importer, whose rows land after migrations ran.
UPDATE `provider_models`
SET `output_modalities` = '["image"]'
WHERE (
    `model_id` LIKE '%gpt-image%'
    OR `model_id` LIKE '%dall-e-2%'
    OR `model_id` LIKE '%dall-e-3%'
    OR `model_id` LIKE '%nanobanana%'
    OR `model_id` LIKE '%nano-banana%'
    OR (`model_id` LIKE '%gemini%' AND `model_id` LIKE '%image%')
    OR `model_id` LIKE '%seedream%'
    OR `model_id` LIKE '%qwen-image%'
    OR `model_id` LIKE '%wan2.%'
    OR `model_id` LIKE '%wanx%'
  )
  AND (
    `output_modalities` LIKE '%"image"%'
    OR `metadata_source` IS NULL
    OR `metadata_source` = 'default'
  );
```

- SQLite 的 LIKE 对 ASCII 不区分大小写，和 JS 匹配前先转小写的行为一致；以上模式都不含 `_` 通配符。
- JS 规则匹配的是 ID 最后一段，SQL 匹配完整 ID。对现有 ID 形态（`google/gemini-…`）没有差别。
- 含 image 的已知族记录，不论来源都改写，包括 `user`：旧 UI 不能编辑输出模态，所以 `user` 来源的记录也从没由用户选过输出模态。
- `["text"]` 的已知族记录只改 `NULL`/`default` 来源（目录漏收的情况）；`user` 来源的不动，由用户在新 UI 里自行勾选。
- 语句是幂等的。

### 4.2 PostgreSQL 导入

在 `import-postgres.ts` 的 `foreign_key_check` 之后、写入 `postgres_import` 标记和 COMMIT 之前：

```ts
// Rows imported here bypassed migration 0004 (it ran on the empty schema).
sqlite.exec(readFileSync(<migrations folder>/0004_image_only_models.sql, "utf8"));
```

直接读迁移文件，保证只有一份 SQL。迁移目录路径和 `instrumentation.ts:37` 一致（相对 cwd 的 `./src/server/db/migrations`）。drizzle 的 `--> statement-breakpoint` 是 SQL 注释，`exec` 可以直接执行。

### 4.3 兼容与回滚

- 旧代码把 `["image"]` 同样视为生图模型，回滚代码后数据依然兼容。
- 迁移不可逆。被改写的记录可以在新 UI 中手动改回。

## 5. 编辑弹窗与设置页（R4、R5）

`ModelEditorDialog.tsx`：
- 新增 `OUTPUT_MODALITIES = ["text", "image"] as const` 与对应 state，初值为 `model?.outputModalities ?? ["text"]`，dirty 字段名 `outputModalities`。
- 图标用本地映射 `{ text: TypeIcon, image: ImageIcon }`。不复用 `ModalityIcon`：它的 image 是表示视觉输入的 EyeIcon。
- fieldset 下方显示提示文案（只勾 image = 生图模型）。
- 提交时 `outputs.length === 0` → `t("invalidOutputModalities")`。
- 创建模式只在 dirty 时发送 `outputModalities`；编辑模式总是发送。
- `handleReset` 用返回值刷新该 state。
- 不在列表里的 token（如目录给的 `audio`）在保存时被丢弃，与输入模态的现有处理一致。

`model-capabilities.tsx`：`isImageGenerationModel(model.outputModalities)` 为真时追加 ImageIcon。tooltip payload 沿用文件里"token 是数据值"的约定，使用提升出来的常量。早退条件同步纳入该项。

## 6. 提示词组装与预检（R8、R10、R11）

```ts
// image/turn.ts
/** 生图提示词：引用文本在前、用户文本在后，空行分隔。不加 <quote> 标签：图像模型会把标签当成要画的文字。 */
export function imagePromptFromParts(parts: ChatUIMessage["parts"]): string

assertImageGenerationSupported(apiFormat, modelId, image, prompt)
  // 顺序：claude → 400 model.imageUnsupported
  //       prompt.trim() === "" → 400 image.promptRequired
  //       参数 → 400 image.invalidParams
```

调用点：
- `prepareSendTurn`：`imagePromptFromParts(canonicalParts)`；
- `prepareRegenerateTurn`：`imagePromptFromParts(promptParts)`；
- `runGenerationTurn`：`promptMessage ? imagePromptFromParts(promptMessage.parts) : ""`，替换 `generation-turn.ts:570` 的 `textFromMessage`。

配额预检：两个 prepare 的 `isImage` 分支在 `assertImageGenerationSupported` 之后调用 `await assertUploadQuota(actor, 1)`（`src/server/files/quota.ts`）。已用量 + 1 > 配额，或者已满（等于配额），都会抛 413 `file.quotaExceeded`。此时还没有任何写入。

## 7. 下载校验（R7）

```ts
const MAX_DOWNLOADED_IMAGE_BYTES = 50 * 1024 * 1024;
```

`downloadImage(url, signal)`：
1. `fetch(url, { signal })`。协议限制交给平台：Node 自带 fetch 只接受 http(s) 与 `data:`（实测 `file:` → "not implemented"，`ftp:` → "unknown scheme"，均以 `fetch failed` 拒绝），因此不再自建协议白名单（2026-11-28 ponytail-review 精简）。非 2xx 仍走现有的 `APICallError` 路径；
2. 逐块读取 body 并累计字节数，超过上限就中断并返回 `unexpectedResponse()`。不另做 `content-length` 预判，流式计数已覆盖；
3. `sniffImageMediaType(bytes)` 返回 `null` → `unexpectedResponse()`；成功则以魔数结果作为 mediaType，不再参考 Content-Type。

`sniffImageMediaType` 改为返回 `string | null`。b64_json 路径用 `?? FALLBACK_MEDIA_TYPE` 保持现状：b64 内容来自服务商响应本身，不涉及 SSRF。`normalizeMediaType` 只剩 google `inlineData` 一个使用者。

日志不记录 URL，因为 URL 可能是带签名的临时链接。

## 8. Gemini 结果语义（R9）

`googleResponseSchema` 增加两个字段：candidate 的 `finishReason: z.string().nullish()`，以及顶层的 `promptFeedback: z.object({ blockReason: z.string().nullish() }).nullish()`。

`generateGoogleImage` 返回 `{ images, texts, blockReason? }`，不再因为没有图片而抛错：

```ts
blockReason = payload.promptFeedback?.blockReason
  ?? payload.candidates?.find((c) => c.finishReason && c.finishReason !== "STOP")?.finishReason
```

`googleAdapter`：

```ts
const settled = await Promise.allSettled(Array.from({ length: n }, () => generateGoogleImage(...)));
const results = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
const images = results.flatMap((r) => r.images);
const texts = results.flatMap((r) => r.texts);
if (images.length === 0 && texts.length === 0) {
  const rejected = settled.find((r) => r.status === "rejected");
  if (rejected) throw rejected.reason;          // 保留原有错误映射；abort 时所有请求都会 reject
  const reason = results.find((r) => r.blockReason)?.blockReason;
  throw reason
    ? new AppError("PROVIDER_ERROR", 502, "image.blocked", { reason })
    : unexpectedResponse();
}
return { images, ...(texts.length > 0 ? { text: texts.join("\n\n") } : {}) };
```

`ImageGenResult` 的契约变为：`images` 只有在带 `text` 时才可能为空（仅 google）。openai-compatible 适配器仍然在没有图片时抛错。

`runImageTurn` 不需要改：图片为 0 时上传循环不执行，照常写入文字和 finish，结果为 `completed`，parts 为 `[text]`。

`AppError` 经 `describeProviderError` 透传 `messageKey` 和 `params`（`provider-error.ts:243`）。新 key 加进 `Errors` 目录后自动进入 `AppErrorMessageKey` 类型。

## 8.1 生成超时（R14）

`GENERATION_TIMEOUT_MS` 120s → 290s。链路上没有其他更短的限制（runner 只对 queued 行做 sweep，不监控 running 行）；唯一的硬上限是 Node 自带 fetch（undici 7.30.2）默认的 300s `headersTimeout`/`bodyTimeout`。留 10s 余量让 `AbortSignal.timeout` 先触发，错误经 `describeProviderError` 稳定映射为 `provider.timedOut`。Gemini 的 n 张图是并发请求，总耗时约等于单次请求，不随 n 倍增。

## 9. 错误矩阵增量

| 条件 | code | status | messageKey |
|---|---|---|---|
| 提示词（含引用）为空 | `VALIDATION_FAILED` | 400 | `image.promptRequired` |
| 生成前配额已满 | `QUOTA_EXCEEDED` | 413 | `file.quotaExceeded` |
| Gemini 无内容且被拦截 | `PROVIDER_ERROR` | 502（流内 failed） | `image.blocked` `{reason}` |
| 下载超过大小、不是图片 | `PROVIDER_ERROR` | 502（流内 failed） | `provider.unexpectedResponse` |
| 下载 URL 协议非 http(s)/data（fetch 自身拒绝） | — | 502（流内 failed） | `provider.unreachable`（`describeProviderError` 对 `fetch failed` 的既有兜底） |

## 10. 取舍

- **不做地址过滤**：用户决策。内容校验已经关掉回显通道；剩下的盲 GET 与 baseUrl 现有的能力同类。
- **迁移用 SQL 快照，不做启动时 JS 归一化**：启动时归一化会在每次启动时覆盖用户后来的手动选择；SQL 迁移只执行一次，PostgreSQL 导入也只执行一次，两条路径都是一次性的。
- **族检测命中、目录未命中的记录不靠 hydrate 修正**：hydrate 对 default 行的语义是"只采纳目录命中"，不扩大它的职责；存量记录交给迁移。
