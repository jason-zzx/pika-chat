# Implement — 生图模型识别与生成链路修复

需求见 `prd.md`，设计见 `design.md`。每一步完成后运行该步列出的测试，全部完成后跑完整的验证命令。

## Checklist

1. **能力表与判定 helper**（R1、R6；design §2、§3）
   - [ ] `image-capabilities.ts`：新增 `isImageGenerationModel`、`matchImageFamily`，`imageCapabilityFor` 改为基于 `matchImageFamily`
   - [ ] 按 design §3 修正 nano-banana 与 gpt-image-2-5 的匹配
   - [ ] `image-capabilities.test.ts`：覆盖 AC7，并补充 helper 的真值表（`[image]`、`[text,image]`、`[text]`）
   - 验证：`pnpm vitest run src/lib/image-capabilities.test.ts`

2. **调用点替换**（R1；design §2）
   - [ ] 后端：`generation-turn.ts` 三处、`title.service.ts`
   - [ ] 前端：`Composer.tsx`、`ChatView.tsx`、`ModelPicker.tsx`
   - [ ] `grep -rn 'outputModalities.includes("image")' src` 只命中 helper
   - [ ] 测试：`[text,image]` 模型走文本 turn（`generation-turn.test.ts` 或 chat route 测试）；title 服务对 `[text,image]` 的回退 pair 会调用 LLM（AC2）
   - 验证：`pnpm vitest run src/server/ai src/server/services/title`

3. **入库归一化**（R2；design §3）
   - [ ] `model-catalog.ts`：`withImageFamilyOutput`，接入 `fillMetadataForModelId` 与 `fillMetadataForModelIds`
   - [ ] `model-catalog.test.ts`：覆盖 AC1 的五个用例
   - 验证：`pnpm vitest run src/server/ai/model-catalog.test.ts`

4. **存量回填**（R3；design §4）— 回滚点：迁移文件与 journal 条目
   - [ ] `DATABASE_PATH=$(mktemp -d)/gen.db pnpm drizzle-kit generate --custom --name image_only_models`，写入 design §4.1 的 SQL
   - [ ] `import-postgres.ts`：COMMIT 前执行迁移文件
   - [ ] 测试：在内存库中迁移后预置记录，再执行一次 0004 的 SQL，断言 AC3 的各个用例以及幂等
   - [ ] `import-postgres.test.ts`：新增 AC4 用例
   - 验证：`pnpm vitest run src/server/db`

5. **下载校验与 Gemini 语义**（R7、R9；design §7、§8）
   - [ ] `generate.ts`：`downloadImage` 校验、`sniffImageMediaType` 返回 null、google schema 与适配器改造
   - [ ] `generate.test.ts`：覆盖 AC8、AC10（适配器层）
   - [ ] 生图 turn 测试：只回文字时落库为 completed，只含 text part（AC10）
   - 验证：`pnpm vitest run src/server/ai/image`

6. **提示词与预检**（R8、R10、R11；design §6）
   - [ ] `turn.ts`：`imagePromptFromParts`；`assertImageGenerationSupported` 增加 prompt 参数
   - [ ] `generation-turn.ts`：两个 prepare 接入 prompt 校验与 `assertUploadQuota(actor, 1)`；`runGenerationTurn` 改用 `imagePromptFromParts`
   - [ ] 测试（chat route 与 regenerate route）：AC9、AC11、AC12，断言没有生成 topic/message 记录、没有调用服务商
   - 验证：`pnpm vitest run src/app/api src/server/ai`

7. **UI 与 i18n**（R4、R5、R12；design §5）
   - [ ] `ModelEditorDialog.tsx`：输出模态标签、提示、校验、dirty 逻辑、reset 刷新
   - [ ] `model-capabilities.tsx`：生图图标
   - [ ] `messages/en.json`、`messages/zh-CN.json`：`Errors.image.blocked`、`Errors.image.promptRequired`、`Provider.outputModalitiesLabel`、`Provider.outputModalitiesHint`、`Provider.invalidOutputModalities`
   - [ ] 测试：AC5（新建 `ModelEditorDialog.test.tsx` 或放进 `ProviderConfigsScreen.test.tsx`）、AC6
   - 验证：`pnpm vitest run src/components/provider`

## Validation（AC13）

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Review Gates

- 第 2 步完成后：确认 grep 结果只剩 helper；前端生图模式（Composer/ChatView）与后端路由使用同一个 helper。
- 第 4 步完成后：人工检查 `0004_image_only_models.sql` 的 LIKE 列表与 `FAMILY_RULES` 一一对应；journal 中 `idx: 4` 的条目存在。
- 第 5 步完成后：确认 abort 路径（停止生成）仍然以 stopped 结束，没有被 `allSettled` 吞掉。

## Rollback

- 代码可以按步骤单独回退；数据迁移不可逆，但旧代码同样把 `["image"]` 视为生图模型，所以兼容（design §4.3）。

## Phase 3 Follow-ups

- spec 更新（R13）：`backend/image-generation.md` 修正过时内容并写入新契约；`backend/provider-configs.md` 补充输出模态的可编辑性与入库归一化；`backend/database-guidelines.md` 在 custom migration 一节补上 0004 和 PostgreSQL 导入复用迁移文件的约定。
- 为"聊天通道出图"另开任务。
