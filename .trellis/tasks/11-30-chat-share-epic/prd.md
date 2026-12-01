# 对话分享（总任务）

## Goal

让用户把 Pika Chat 里的对话带出应用：导出成文件、生成只读公开链接，并在后续扩展更多分享形态。本任务是父任务，持有整体需求、任务映射和跨期验收；实现都在子任务里完成。

## Task Map

| 子任务 | 范围 | 状态 |
|---|---|---|
| `11-30-chat-share`（第一期） | P0 导出（复制 Markdown、下载 `.md` / `.html`）+ P1 公开快照链接（`/s/<id>`、分享占住文件、有效期、「我的分享」） | 已完成并归档；提交在 `feat/chat-share`（`a8481d7` feat、`c33445b` docs） |
| `11-30-chat-share-p2`（第二期） | P2 扩展：图片长卡片、复刻继续对话、密码 / 仅实例内可见、浏览次数、OG 链接预览、JSON / ZIP / PDF 导出、二维码、系统分享面板、按翻译语言分享 | 规划中，未开始 |

顺序：第二期依赖第一期的数据表（`shares` / `share_file_refs`）、内容过滤函数（`buildShareMessages`，白名单）、只读渲染组件（`SharedConversation`）和多选模式。父子关系不是依赖系统，具体依赖写在第二期的 `prd.md` 里。

## Cross-Phase Decisions（第一期已确认，第二期默认沿用，变更需重新确认）

- 分享内容是创建时的**快照**，不随原对话变化。
- 分享**占住文件**：被有效分享引用的文件不会被清理，仍计入分享者配额。
- 不带分享者名字、推理过程、时间戳、用量、错误信息；用户上传的附件由开关控制，默认关闭。
- 内容规则只有一处定义（`buildShareMessages`，白名单）；任何新的分享形态都必须经过它。
- 不检测本地模式；不做全站开关。
- Demo 访客可以分享，有效期固定 7 天；访客数据被清理时其分享随之删除。
- 快照里的消息 id / 文件 id（UUIDv7）不做替换。

## Cross-Phase Acceptance Criteria

- [ ] 所有分享形态（导出、链接，以及第二期新增的形态）对同一选择产出的内容一致，都遵守上面的内容规则。
- [ ] 第二期不破坏第一期的公开链接：已创建的 `/s/<id>` 继续可访问，`share_file_refs` 的文件占住语义不变。
- [ ] 每期完成时 `pnpm lint`、`pnpm typecheck`、`pnpm test` 通过，`.trellis/spec/backend/chat-share.md` 同步更新。

## Integration Review（父任务收尾时执行）

- 两期子任务都归档后，对照本文件的 Cross-Phase Acceptance Criteria 做一次整体复核，再归档父任务。
- 所有子任务都在 `feat/chat-share` 分支上开发；是否、何时合并回 `main` 由用户决定。
