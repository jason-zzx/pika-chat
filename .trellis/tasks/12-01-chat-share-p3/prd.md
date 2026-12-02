# 对话分享第三期（JSON 导入导出与复刻）

> 状态：规划中，尚未进行需求讨论。从 `11-30-chat-share-p2` 拆出（2026-12-01），开工前走一遍 `trellis-brainstorm`。

## Goal

让分享出去的对话能重新进入某个用户的账号继续使用：导出可重新导入的 JSON，以及实例内登录用户把分享链接复刻成自己的话题继续聊。

## Scope（已确认纳入）

- JSON 导出 + 重新导入（原候选 #9）。
- 复刻后继续对话（原候选 #10）。

两者是同一条写入链路：分享格式的消息 → 某用户名下的新话题（消息写入、文件复制并计入该用户配额）。JSON 格式即导入契约，导出与导入一起设计。

## Depends On

- 第一期：`shares` / `share_file_refs`、`buildShareMessages`（白名单）、`SharedConversation`、`/s/[id]`；契约见 `.trellis/spec/backend/chat-share.md`。
- 第二期 `11-30-chat-share-p2`：先完成。其「仅本实例登录用户可见」规则决定本期「谁可以复刻」。
- 父任务 `11-30-chat-share-epic` 的 Cross-Phase Decisions 默认沿用。

## Known Constraints（来自第二期评估）

- 项目没有任何话题导入功能，需要新做导入端点。
- 快照已被裁剪：无推理、`tool-fetchPage` 的 `output.content` 为空、`data-attachment-omitted` 不在存储 schema（`chatStoredPartSchema`，`src/lib/schemas/chat.ts`）里，写回存储前需要决定如何转换。
- 快照文件属于分享者；复刻需复制文件并计入复刻者配额。

## Acceptance Criteria

- [ ] 待需求讨论后补齐。
