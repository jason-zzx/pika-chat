# 对话分享第二期（P2 扩展）

> 状态：规划中，尚未进行需求讨论。开工前需要走一遍 `trellis-brainstorm`，确定本期实际范围（下面是候选清单，不是已确认的需求）。

## Goal

在第一期（`11-30-chat-share`）的导出和公开快照链接之上，扩展更多分享形态和链接控制能力。

## Depends On（第一期产物，开工前先读）

- 数据：`shares` / `share_file_refs`（`src/server/db/schema/share.ts`，迁移 `0005`）。
- 内容规则：`buildShareMessages` / `isShareable` / `sharesToMarkdown`（`src/lib/share/content.ts`，白名单）。任何新形态都必须复用它，不另写过滤逻辑。
- 渲染：`SharedConversation`（公开页与 HTML 导出共用）、HTML 导出（`src/components/share/export-html.ts`）。
- 交互：多选模式与 `ShareSelectionBar`、`CreateShareLinkDialog`、「我的分享」（`SharesScreen`）。
- 契约与坑：`.trellis/spec/backend/chat-share.md`，以及 `frontend/component-guidelines.md` 的「Share selection mode」一节。
- 父任务 `11-30-chat-share-epic` 的 Cross-Phase Decisions 默认沿用。

## Candidate Scope（待确认）

- 图片长卡片：把选中消息渲染成图片，用于社交媒体分享（难点：KaTeX / Mermaid / 代码高亮的截取）。
- 复刻后继续对话：实例内其他登录用户把分享复制成自己的话题继续聊。
- 链接可见范围：密码访问、仅本实例登录用户可见。
- 浏览次数统计。
- OG 链接预览卡片（注意：聊天软件抓取预览会读到内容，需要可选）。
- 导出格式：JSON（可重新导入）、ZIP（Markdown + 附件）、PDF。
- 二维码。
- 系统分享面板：Web Share API；Android WebView 需要经 `PikaHostPlugin` 加原生分享桥。
- 按翻译语言分享（复用已缓存的翻译）。

## Open Questions（brainstorm 时逐个确认）

- 本期实际纳入哪些候选项，优先级如何。
- 是否需要拆成更细的子任务（例如"导出格式"和"链接控制"相互独立）。

## Acceptance Criteria

- [ ] 待需求讨论后补齐。
