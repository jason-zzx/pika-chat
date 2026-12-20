# Journal - zzx (Part 1)

> AI development session journal
> Started: 2026-08-31

---



## Session 1: Scaffold Next.js and Postgres
<!-- trellis-session: v=2 fp=d458b74a6b7d3661 -->

**Date**: 2026-08-31
**Task**: Scaffold Next.js and Postgres
**Branch**: `feat/scaffold`

### Summary

Landed the phase-1 scaffold on feat/scaffold: Next.js 16 + Drizzle/PostgreSQL, health slice, migrate-on-boot image, and spec reconciliation. Ponytail pass then cut unused helpers and the empty schema barrel.

### Git Commits

| Hash | Message |
|------|---------|
| `9c2c739` | feat: stand up Next.js 16 scaffold with a verified Postgres path |

### Status

[OK] **Completed**


## Session 2: Auth, users, and immutable super admin
<!-- trellis-session: v=2 fp=1444fae295e45370 -->

**Date**: 2026-08-31
**Task**: Auth, users, and immutable super admin
**Branch**: `feat/scaffold`

### Summary

Landed Better Auth on feat/scaffold: first-run setup mints an immutable super_admin, staff can provision admin/user accounts, registration is a runtime toggle, and Actor accepts cookie or Bearer. A later hierarchy pass closed self-demotion; a ponytail pass then deleted alias schemas, the GET settings duplicate, and one-link wrappers.

### Main Changes

- Better Auth with username, bearer, admin plugins; setup/registration gates; Actor contract
- Three-role hierarchy enforced in a server hook; 0002 backfills the first user to super_admin
- Ponytail cleanup: shared CredentialsForm, no GET /api/admin/settings, inline nav/signup links

### Git Commits

| Hash | Message |
|------|---------|
| `a941495` | feat: add Better Auth identity with an immutable first super admin |

### Testing

- [OK] pnpm lint, typecheck, and 33 vitest tests (unit + integration against pika_chat_test)

### Status

[OK] **Completed**

### Next Steps

- Plan and implement 08-31-app-shell (responsive layout and theming of these screens)


## Session 3: App shell, cookie theming, and settings routes
<!-- trellis-session: v=2 fp=585fb3bb933f51ed -->

**Date**: 2026-09-01
**Task**: App shell, cookie theming, and settings routes
**Branch**: `feat/scaffold`

### Summary

Landed the responsive app shell on feat/scaffold: shadcn sidebar, cookie light/dark/system theming, and settings as routes. A ponytail pass then dropped Zod cookie parsing and unused layout props.

### Main Changes

- AppShell as a component wrapping (app) routes; same nav tree in a mobile Sheet
- Settings tabs are routes (/general, /account, /users); staff check on users layout; retired /account and /admin/users pages
- Hand-rolled pika_theme cookie (mode:resolved); ThemeSync follows OS when mode is system
- Ponytail: unions instead of Zod for the cookie; persistTheme(mode) only; unused className props removed

### Git Commits

| Hash | Message |
|------|---------|
| `862ddad` | feat: add a responsive app shell with cookie theming and settings routes |

### Testing

- [OK] pnpm lint, typecheck, and 43 vitest tests after ponytail
- [OK] Browser login as admin: shell, settings tabs, dark class, collapsed sidebar cookie, mobile drawer close after New chat

### Status

[OK] **Completed**

### Next Steps

- Plan and implement remaining Phase 1 tasks: assistants/topics, providers, then chat streaming


## Session 4: Provider and model configuration
<!-- trellis-session: v=2 fp=5194df291e69061d -->

**Date**: 2026-09-01
**Task**: Provider and model configuration
**Branch**: `feat/scaffold`

### Summary

Landed encrypted OpenAI-compatible provider configs on feat/scaffold: owner/visibility CRUD, endpoint discovery, curated models, and a single resolution query. A ponytail pass then dropped the unused kind/displayName columns and the dead available-models client cache.

### Main Changes

- AES-256-GCM credential envelope; shared configs coerced private for non-staff; non-owners never see baseUrl or key mask
- /settings/providers for every role; Discover sheet plus hand-entered model ids; GET /api/models for later pickers
- Ponytail: no kind enum, no displayName, no unused available-models hook; DELETE uses ?modelId= so slash ids survive

### Git Commits

| Hash | Message |
|------|---------|
| `6dff83f` | feat: add encrypted provider configs so chat can resolve usable models |

### Testing

- [OK] [OK] pnpm lint, typecheck, and 62 vitest tests after ponytail
- [OK] [OK] Browser as admin: create demo-openai, add and remove openai/gpt-4o, share toggle present, mobile stacked layout

### Status

[OK] **Completed**

### Next Steps

- Plan and implement remaining Phase 1 tasks: assistants/topics, then chat streaming


## Session 5: Assistants and Topics
<!-- trellis-session: v=2 fp=6e9005c088ee0726 -->

**Date**: 2026-09-01
**Task**: Assistants and Topics
**Branch**: `feat/scaffold`

### Summary

Landed assistants and topics on feat/scaffold: private assistant CRUD, topics that belong to one assistant, and a LobeChat-style drill-down sidebar. A ponytail pass then dropped unused collapsible, the one-item Delete menu, and duplicated fetch parsers.

### Main Changes

- assistants + topics schema (0005), lazy first assistant, last-assistant floor in a FOR UPDATE transaction
- Drill-down sidebar: assistant list, then back / New topic / Profile / topics; no New chat on level 1
- Ponytail: shared lib/api/parse.ts, update schema via .partial(), Delete as a disabled icon, no collapsible primitive

### Git Commits

| Hash | Message |
|------|---------|
| `3dd0e58` | feat: add assistants and topics so chats group under a private assistant |

### Testing

- [OK] pnpm lint, typecheck, and 80 vitest tests after ponytail
- [OK] Browser as admin: drill-down, back while conversation stays, Profile editor, Delete labelled only Delete

### Status

[OK] **Completed**

### Next Steps

- Plan and implement 08-31-chat-streaming (messages, composer, streaming)


## Session 6: Implement chat streaming with server-side persistence
<!-- trellis-session: v=2 fp=c43f285c697729f7 -->

**Date**: 2026-09-02
**Task**: Implement chat streaming with server-side persistence
**Branch**: `feat/scaffold`

### Summary

Implemented the 08-31-chat-streaming task: POST /api/chat streams via AI SDK v7 streamText with server-authoritative persistence of user/assistant messages (jsonb parts), on-demand topic creation on first send, LLM auto-title with truncation fallback, explicit stop via in-process AbortController registry (/api/chat/stop) persisting partial output, sanitized upstream error surfacing, Streamdown markdown rendering, and assistant-scoped routes /assistant/{assistantId}/{topicId} replacing /t/{topicId} (POST /api/topics deleted). Ran a ponytail review pass that removed dead code and redundant checks. Verified with lint, typecheck, tests, and browser walkthrough.

### Git Commits

| Hash | Message |
|------|---------|
| `32a574c` | feat: add streaming chat so conversations persist server-side and survive stop or refresh |

### Status

[OK] **Completed**


## Session 7: MVP leftover sidebar, composer, and model UX
<!-- trellis-session: v=2 fp=c53598643cff5106 -->

**Date**: 2026-09-03
**Task**: MVP leftover sidebar, composer, and model UX
**Branch**: `feat/mvp-sidebar-composer-model-ux`

### Summary

Landed signed-in chat chrome on feat/mvp-sidebar-composer-model-ux: footer theme and settings, in-box composer, picker-writes-default, independent title HTTP, viewport-locked column, per-topic drafts, and settings as a sidebar pane. A ponytail pass then dropped encode/decode, the claim helper, and the page-theme Tooltip.

### Main Changes

- Sidebar footer: theme cycle, username menu with Sign out only, gear to settings
- Composer send/expand/pickers, muted user bubbles, 840px column, keyed in-memory drafts
- POST /api/topics/:id/title separate from chat stream; Stop no longer waits on titling
- Settings replaces the assistant list; only assistant/topic lists and MessageList scroll

### Git Commits

| Hash | Message |
|------|---------|
| `b12664e` | feat: polish sidebar, composer, and model UX for the signed-in MVP |

### Testing

- [OK] pnpm lint, typecheck, and unit tests; browser-checked chrome, drafts, title timing, and theme cycle

### Status

[OK] **Completed**

### Next Steps

- Open a PR for feat/mvp-sidebar-composer-model-ux when ready to merge


## Session 8: Assistant emoji picker
<!-- trellis-session: v=2 fp=191f7996ca69ca83 -->

**Date**: 2026-09-03
**Task**: Assistant emoji picker
**Branch**: `feat/assistant-emoji-picker`

### Summary

Replaced the assistant emoji text field with a Frimousse picker, raised the icon Zod bound to 32, and slimmed tests after a complexity review.

### Main Changes

- Emoji field in create/edit is a labelled picker button; Save still persists icon.
- Shared createAssistantSchema.icon max is 32 UTF-16 units for ZWJ sequences.

### Git Commits

| Hash | Message |
|------|---------|
| `2120b90` | feat: replace assistant emoji typing with a searchable picker |

### Testing

- [OK] Editor dialog unit tests: no emoji textbox, select updates Save, Enter in search does not submit.
- [OK] createAssistantSchema accepts length 11 and 32, rejects 33.

### Status

[OK] **Completed**

### Next Steps

- Push feat/assistant-emoji-picker and open a PR if this should land.


## Session 9: Model metadata, vendor icons, and reasoning UI
<!-- trellis-session: v=2 fp=a6b381125c847cc3 -->

**Date**: 2026-09-04
**Task**: Model metadata, vendor icons, and reasoning UI
**Branch**: `feat/model-metadata`

### Summary

Provider models became editable cards: context/modality/reasoning/effort/vendor fields filled from models.dev with a deterministic vendor tie-break, lazy backfill, and owner PATCH/reset. Picker gained vendor marks and 1M/vision/reasoning icon cues, the composer an Auto-plus-stored-effort control, and streamed reasoning an auto-following collapsible thinking block. User-review rounds fixed the glm-sensenova vendor mix, full-width full-row reasoning toggle, auto-follow scroll, and a portal popup fix (positionMethod=fixed) that stopped pickers from growing the page; trellis-check, ponytail-review, and frontend spec updates (popup positioning convention) landed with the fix commit.

### Git Commits

| Hash | Message |
|------|---------|
| `226d4d6` | feat: persist model metadata with vendor icons and reasoning UI |
| `2236ed1` | fix: keep portal popups from growing the document scroll area |

### Status

[OK] **Completed**


## Session 10: Chat message meta info
<!-- trellis-session: v=2 fp=811d1d8d9755fdac -->

**Date**: 2026-09-04
**Task**: Chat message meta info
**Branch**: `main`

### Summary

Messages read as transcripts: topic title at 1rem, assistant messages open with emoji+name header (hover-revealed time beside it) and close with the bare model id, every message gets hover-revealed copy and timestamp (relative under a day, dated beyond, exact tooltip), and the reasoning toggle reports Thought (X.Xs). createdAt rides shared ChatMetadata (optimistic client stamp, server stream-start persisted so reloads agree) and a nullable reasoning_ms column stores the server-measured duration emitted early via a message-metadata chunk. Ponytail pass removed ~55 lines (unused className props, unmount timer effect, conditional spread over drizzle undefined-skip, full-shape test asserts). trellis-check PASS; spec updates: frontend hover-reveal convention, backend chat-message-metadata contract.

### Git Commits

| Hash | Message |
|------|---------|
| `581961e` | feat: surface per-message meta in the chat view |

### Status

[OK] **Completed**


## Session 11: Chat message regenerate/delete: versioned answers, action menu, mobile reveal, clipboard fallback
<!-- trellis-session: v=2 fp=07cb92cf5705bd47 -->

**Date**: 2026-09-05
**Task**: Chat message regenerate/delete: versioned answers, action menu, mobile reveal, clipboard fallback
**Branch**: `main`

### Summary

Shipped regenerate-as-versions (group_id/is_selected + selected-version view), delete/select/regenerate endpoints with sendStart id contract, switcher + overflow menu, single-active tap reveal keyed by groupId, immediate Thinking shimmer placeholder, clipboard execCommand fallback, activeTopicId reseed fix. Ponytail shrink pass (z.infer types, ChatView guard helper). Spec: chat-message-versions.md, metadata sendStart fix, component-guidelines reveal/clipboard conventions. 297 tests green.

### Git Commits

| Hash | Message |
|------|---------|
| `7b0a1b7` | feat: regenerate chat answers as switchable versions, with message delete and action menu |

### Status

[OK] **Completed**

---

## 2026-09-08 · chat-renderer-syntax-plugins

### Completed

为聊天渲染器接入 streamdown 四个插件（@streamdown/code 高亮 / math KaTeX / mermaid / cjk），全部动态 import 不进首屏 chunk，mermaid 按围栏条件加载。新增 `chat/Markdown.tsx`（assistant 渲染唯一入口）+ `markdown-plugins.ts`（模块级 promise 缓存保插件身份稳定）。手动验证修复两 bug：streamdown 内建复制按钮在局域网 http 失败 → `lib/clipboard-polyfill.ts`（AppProviders 安装，writeText/write 走 execCommand 兜底）；mermaid 暗色主题混杂 → base + themeVariables 对齐 .dark token，主题切换经 key remount 重渲染。spec 增补 Streamdown 契约章节。

| Commit | Summary |
|---|---|
| `29d0931` | feat: streamdown syntax plugins for chat renderer (highlight/math/mermaid/cjk) |

### Status

[OK] **Completed**


## Session 12: 聊天滚动行为对齐主流 AI 聊天
<!-- trellis-session: v=2 fp=427bf2bcc8d0d8b6 -->

**Date**: 2026-09-07
**Task**: 聊天滚动行为对齐主流 AI 聊天
**Branch**: `main`

### Summary

聊天消息列表滚动行为全面对齐主流 AI 聊天（ChatGPT/LobeHub）：发送后将用户消息钉在视口顶部（流式回复 article 的 min-height reserve，回复在预留区内生长）；ResizeObserver 跟随尾部流式增长（修复 RO effect 依赖 [] 导致首挂载 bail 永不连接的根因）；unpin 仅由用户滚轮/触摸上滑手势触发，re-pin 限向下滚到底；回答结束后上滚等量排干 reserve（同步直写 DOM 消除抖动）；进入 topic 自动落底且异步渲染（mermaid/数学/图片）期间保持吸底。全程浏览器插桩实测（admin + sensenova-6.8-flash-lite），tsc/eslint/115 单测全过。补写任务 prd/design/implement 文档，沉淀 spec/frontend/chat-scroll-behavior.md 滚动契约。

### Git Commits

| Hash | Message |
|------|---------|
| `76661a9` | feat: chat scroll behavior — send-to-top pin, stream follow, reserve drain, topic-entry bottom |
| `c2264ce` | docs(spec): chat scroll behavior contracts |

### Status

[OK] **Completed**


## Session 13: Web 搜索工具与工具调用渲染
<!-- trellis-session: v=2 fp=web-search-tools -->

**Date**: 2026-09-07
**Task**: web-search-tools
**Branch**: `main`

### Summary

为 LLM 接入 Web 搜索（function calling）并在聊天中渲染工具调用。R1-R5 基线：search_provider_settings 表（用户级加密 key、可选 base URL、position 排序）+ /settings/search 页面 + /api/search-providers/**；searchWeb 工具按优先级链 fallback（空结果不 fallback）；composer 三态搜索开关（off/builtin/tool，builtin 经 fetch 包装注入 web_search_options）；SearchToolCall 折叠块按 part 顺序交织渲染。R6-R9 修复多轮工具轮次：每个推理阶段独立计时折叠为 Thought（durationMs 入 parts jsonb）；步预算 5 且末步 prepareStep 强制 toolChoice none + 清空工具 + 指令覆盖；工具间隙显示 thinking shimmer；弱模型泄漏的 <tool_call> 标记经流式 holdback transform + onEnd 双通道清洗。R10-R12：Brave 切 LLM Context 端点（查询驱动、含页面内容块）；新增 fetchPage 工具（Tavily/Exa/Firecrawl 链式 fallback，8000 字符截断，无可抓取供应商时不注册）；FetchToolCall 渲染。R13：FetchToolCall 头部对齐整行展开 + 外链确认弹窗（复刻 Streamdown linkSafety 样式）。R14：正文内联 [n] 来源标注——请求级共享计数器编号、引用指令注入（强制步保留）、AST 级 chip 变换（代码块豁免、点击弹外链确认、无法解析原样显示）。收尾 ponytail 简化：chain 双 runner 合并为泛型 runChain、抽取 ToolCallShell/tool-part 去重、numbering 必填化。全程浏览器实测（admin + sensenova-6.8-flash-lite / gemini-3.8-flash），497 测试全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `fc7d76c` | feat: web search tools, page fetch, tool-call rendering with inline citations |
| `ee6b954` | docs(spec): search tools, message metadata, and component contracts |
| `1ffaf4c` | chore(task): archive 09-07-web-search-tools |

### Status

[OK] **Completed**


## Session 14: Chat message navigation: chat map + scroll-to-latest
<!-- trellis-session: v=2 fp=9d2fd0b7a15ca66d -->

**Date**: 2026-09-09
**Task**: Chat message navigation: chat map + scroll-to-latest
**Branch**: `main`

### Summary

Added two navigation affordances to the chat message area: a floating scroll-to-latest button (aligned to the message content column, shown only when the view is off the bottom) and a chat map — an icon button in the Composer right group opening a centered dialog that lists every rendered message as a one-line truncated bubble, click to jump. Anchors use the version-group key (groupId ?? id), the same granularity as the React key. Jumps release the follow pin before scrolling, otherwise idle-time async growth (mermaid/images) yanks the view back to the bottom; that rule was codified in .trellis/spec/frontend/chat-scroll-behavior.md. A post-jump ring highlight was implemented then removed after visual review.

### Git Commits

| Hash | Message |
|------|---------|
| `d20347d` | feat(chat): chat map overview and scroll-to-latest button |
| `18d5fb3` | docs(spec): jump operations must release the scroll pin |

### Status

[OK] **Completed**


## Session 15: Topic favorites with peer collapsible sidebar sections
<!-- trellis-session: v=2 fp=453512e3c82ce790 -->

**Date**: 2026-09-10
**Task**: Topic favorites with peer collapsible sidebar sections
**Branch**: `main`

### Summary

Implemented topic favorites: topics.is_favorite column + migration 0012, PATCH /api/topics/[id]/favorite, setTopicFavorite service (updatedAt untouched), useSetTopicFavorite optimistic hook, and sidebar restructure into two peer collapsible sections (Favorite above Topics, arrows, localStorage-persisted collapse via useSyncExternalStore). Structure iterated from nested subcategory back to peer sections after user visual review. Spec updates: backend/topic-favorites.md (updatedAt last-active semantics), frontend persisted-UI-chrome and collapsible-label conventions. Ponytail pass applied topicColumns extraction (-22 lines); Zod kept for localStorage parsing after verification showed no shorter cast-free equivalent.

### Git Commits

| Hash | Message |
|------|---------|
| `9074a0b` | feat(assistant): topic favorites with collapsible sidebar sections |
| `7ea35c4` | docs(spec): topic favorites contract and sidebar collapse conventions |

### Status

[OK] **Completed**


## Session 16: i18n-core: locale infrastructure + server error localization
<!-- trellis-session: v=2 fp=c5bc545ea9750827 -->

**Date**: 2026-09-10
**Task**: i18n-core: locale infrastructure + server error localization
**Branch**: `feat/i18n-core`

### Summary

Cookie-based next-intl 4.14.2 (no URL routing): NEXT_LOCALE -> Accept-Language -> en, root-layout provider + dynamic html lang + localized metadata, Settings->General language switcher via server action, layout/common reference slice. AppError now carries messageKey+params; envelope {code,messageKey,params?,details?}; Zod field errors mapped to Validation keys; ~22 client call sites updated; streaming wrappers localized, upstream text verbatim. Check phase fixed vitest discovery gap + Accept-Language q-value parsing; review trimmed 3 speculative additions. 557 tests green; standalone Docker smoke verified without #2339 workaround.

### Git Commits

| Hash | Message |
|------|---------|
| `4c91ba1` | feat(i18n): locale infrastructure and language switcher |
| `90592d1` | feat(api): localize server errors via stable message keys |
| `dc7e9dd` | docs(spec): i18n conventions and error-key contract |

### Status

[OK] **Completed**


## Session 17: i18n-ui: all screens localized (batches 1-6)
<!-- trellis-session: v=2 fp=d2e084714748ea58 -->

**Date**: 2026-09-10
**Task**: i18n-ui: all screens localized (batches 1-6)
**Branch**: `feat/i18n-ui`

### Summary

Migrated every remaining screen to next-intl catalogs in six batches: auth/account, chat+topic, settings/admin/provider/search, Intl-localized timestamps (behavior-preserving getMessageAge descriptor + useNow), assistant dialogs + tree brand, and localized defaults (Chat.newTopic / Assistant.defaultName) with locale-independent sentinels (DEFAULT_TOPIC_TITLES + isDefaultTopicTitle) covering creation, SQL CAS, and the client pre-check. Check phases fixed provider visibility enum leak, spec namespace list, ModelPicker null-owner test; review trimmed speculative additions; zh copy uniformized on 话题 for topics. Gates: 81 files / 566 tests, build green. No commits by agents; 7 work commits on feat/i18n-ui.

### Git Commits

| Hash | Message |
|------|---------|
| `f2a1b48` | feat(i18n): localize auth and account screens |
| `d2eb0c1` | feat(i18n): localize chat and topic UI |
| `c077d5f` | feat(i18n): localize settings, admin, provider, and search screens |
| `dc53040` | feat(i18n): localize message timestamps |
| `3ef20fe` | feat(i18n): localize assistant dialogs and tree brand |
| `da1b2a6` | feat(i18n): localize default assistant name and topic title |
| `f285111` | docs(spec): document assistant, provider, and search namespaces |

### Status

[OK] **Completed**


## Session 18: i18n-guard: ESLint regression guard + integrated verification
<!-- trellis-session: v=2 fp=4b2bd0cf5bf4d13a -->

**Date**: 2026-09-10
**Task**: i18n-guard: ESLint regression guard + integrated verification
**Branch**: `feat/i18n-guard`

### Summary

Final child of the i18n effort. Added eslint-plugin-i18next 6.1.5 flat config (no-literal-string, jsx-only, calibrated excludes for non-copy value classes, test exemption, vendor-marks allowlist, inline disables for select/role wire tokens) and swept the last literal gaps (dialog Close, emoji-picker strings -> Common catalog). Check phase found and fixed a real gap: the value attribute exclude masked renderable submit-button copy; replaced with precise inline disables. Spec finalized with Regression guard + Adding a locale sections (4 registration points, zero component edits, verified by a reverted ja dry-run). Evidence in verification.md: guard demo (lint fails on hardcoded JSX), 81 files / 566 tests, build, standalone smoke (zh header / en cookie precedence both ways / default en), error envelopes (401 auth.required; 400 validation.failed + fieldErrors). Browser-only checks (switcher no-reload, visual pass, live toasts) remain manual for the parent acceptance.

### Git Commits

| Hash | Message |
|------|---------|
| `2c5e187` | feat(i18n): localize the last literal gaps |
| `5f307c6` | chore(lint): fail on hardcoded user-facing strings |
| `513a6f8` | docs(spec): regression guard and adding-a-locale steps |

### Status

[OK] **Completed**


## Session 19: i18n wrap-up: browser acceptance, widget localization fixes, doc audit
<!-- trellis-session: v=2 fp=bc3ea0585de46ae6 -->

**Date**: 2026-09-10
**Task**: i18n wrap-up: browser acceptance, widget localization fixes, doc audit
**Branch**: `feat/i18n-guard`

### Summary

Ran the parent acceptance with agent-browser (headless Chrome, admin session): locale switch re-renders without reload and cookie persists across reloads; zh visual pass over auth/chat/settings/admin/assistant/emoji-picker with no English leftovers; wrong-password error localized; sign-out redirect correct. Found and fixed three widget gaps (Admin role select showed the raw value -> Base UI items label mapping; frimousse search placeholder stayed 'Search…' -> localized placeholder; emoji categories/names stayed English -> locale prop zh). Doc audit updated the frontend spec (generated-file exception list now three entries; i18n spec pitfalls cover both widget gotchas), added an i18n thinking trigger to guides/index, noted the bilingual UI in the README, and ticked the parent AC1-AC8 with evidence pointers. Gates after fixes: lint/typecheck/566 tests/build green. All four Trellis tasks now archived.

### Git Commits

| Hash | Message |
|------|---------|
| `819884f` | fix(i18n): localize role label and emoji picker data |
| `ceedd6d` | docs(spec): record widget i18n gotchas and generated-file exceptions |
| `003755e` | docs: mention the bilingual UI in the README |

### Status

[OK] **Completed**


## Session 20: Optional TOTP two-factor authentication
<!-- trellis-session: v=2 fp=e6960cadfe98feda -->

**Date**: 2026-09-11
**Task**: Optional TOTP two-factor authentication
**Branch**: `feat/totp-2fa`

### Summary

Added opt-in TOTP 2FA on better-auth's twoFactor plugin: two_factors table + users.two_factor_enabled (migration 0013), a project-owned QR Route Handler, enrollment and challenge UI, backup codes, and revoke-other-sessions on enable. Recorded the plugin-registration pattern and the cookie-bound challenge limitation in backend/auth-guidelines.md.

### Git Commits

| Hash | Message |
|------|---------|
| `ccd42da` | feat(auth): add optional TOTP two-factor authentication |
| `e3365a0` | docs(spec): record the Better Auth plugin pattern and TOTP contract |
| `5eb2a24` | chore(trellis): add the CodeBuddy platform integration |

### Status

[OK] **Completed**


## Session 21: 供应商端点格式扩充：支持 Claude 与 Google
<!-- trellis-session: v=2 fp=6094e9c6b09e4aa2 -->

**Date**: 2026-09-12
**Task**: 供应商端点格式扩充：支持 Claude 与 Google
**Branch**: `feat/provider-api-format`

### Summary

把供应商从只支持 OpenAI compatible 扩充为三种可选端点格式（openai-compatible / claude / google），新增 api_format 列与对应迁移，按格式构造 AI SDK provider、适配 Discover 鉴权与解析、按格式注入 builtin 搜索载荷，并在创建/编辑表单加格式下拉。实现期修掉一个 apiKey:null 被误判为沿用存量 key 的缺陷；人工验收时又发现 google 解析把网关返回的显式 null 当成非法响应，改用 .nullish() 修复。经 ponytail 精简 19 行、trellis-check 核验 0 blocker 后提交。

### Git Commits

| Hash | Message |
|------|---------|
| `4aa1690` | feat(provider): support claude and google endpoint formats |

### Status

[OK] **Completed**


## Session 22: 聊天附件上传与解析（一期）：全链路落地、dogfood 修复与 ponytail 瘦身
<!-- trellis-session: v=2 fp=17ddfeb606ddf1bb -->

**Date**: 2026-09-12
**Task**: 聊天附件上传与解析（一期）：全链路落地、dogfood 修复与 ponytail 瘦身
**Branch**: `main`

### Summary

聊天附件一期完整交付：files 表 + 磁盘存储抽象 + 上传时即时抽取缓存（unpdf/mammoth/xlsx，C0 控制字符清洗防 Postgres NUL 崩溃）、按模型 inputModalities 的发送路由（图片/PDF 原生 base64，其余降级 <attachment> 文本）、路由先于 appendUserMessage 防话题卡死、Composer 芯片（选择即上传/粘贴/全聊天区拖拽）与消息附件卡片（图片宽度同步锚点修复幻影间距）。两轮 trellis-check + 修复阻断项；ponytail 评审瘦身：迁移 squash 为单个 0015、删 extractorVersion 死列与零调用函数、合并重复类型定义。质量门 lint/typecheck/768 tests/build 全绿；端到端验证三类附件混合一轮多模态回答。

### Git Commits

| Hash | Message |
|------|---------|
| `83509ef` | feat(chat): file attachments with capability routing and text extraction |

### Status

[OK] **Completed**


## Session 23: 聊天附件二期：pptx/epub 解析、S3 存储、供应商 Files API 与音视频直通

**Date**: 2026-09-13
**Task**: 09-13-chat-attachments-phase2（父任务 + 3 子任务）
**Branch**: `main`

### Summary

父任务三个子任务全部实现完成，代码未提交，待浏览器手测后提交归档。

- **pptx/epub 解析**：新增 `extract/{pptx,epub,result,zip}.ts`（jszip + @xmldom/xmldom）；pptx 按数值页码排序抽 `## Slide N` + speaker notes，epub 走 container.xml → OPF → spine → node-html-markdown（href 相对 OPF 目录）。新增 `ebook` 类别。
- **S3 兼容存储**：`@aws-sdk/client-s3` 的 `S3FileStorage`，key 守卫 `assertValidStorageKey` 两后端共用，promise 缓存的 `ensureBucket()` 自举（失败不缓存以免瞬时错误被永久重放），env 切换；新增 `docker-compose.prod.rustfs.yml` 覆盖文件，基础 compose 不动。业务调用点零改动。
- **Files API 引用传输 + 音视频直通**：migration 0016（files.provider_references jsonb + provider_configs.files_api_unsupported_at）；`provider-files.ts` 惰性上传/引用复用/48h+30min 过期续传/永久-瞬时错误分类负缓存；attachments 三级路由；audio/video 白名单 + 双判定（模态 × apiFormat 序列化表）硬错误 `file.mediaUnsupported`；前端原生播放器。

### 关键实证

- `convertToModelMessages` 确实透传 file part 的 `providerReference`（`ai/dist/index.js:11209`），无需改 `chatFilePartSchema`。
- Google 上传失败抛无 `statusCode` 的 `AISDKError`（状态只在消息里）；Anthropic 抛带 `statusCode` 的 `APICallError`；网络错误无状态。
- 踩坑：错误状态从消息里抓 `/:\s*(\d{3})\b/` 会把连接错误的端口（`10.0.0.1:404`）当成 404，导致健康配置被永久负缓存。已收紧为 `/:\s+(\d{3})\b/` + 100–599 范围。

### 待办

浏览器手测（pptx/epub 上传、S3 全链路、Gemini 附件引用续传、音视频发送与报错）后提交并归档三个子任务与父任务。

### Status

[WIP] **实现完成，待手测与提交**


## Session 24: 附件二期：pptx/epub 解析、S3 存储与 Files API 引用传输
<!-- trellis-session: v=2 fp=b6f45d1f5ff48456 -->

**Date**: 2026-09-13
**Task**: 附件二期：pptx/epub 解析、S3 存储与 Files API 引用传输
**Branch**: `main`

### Summary

落地聊天附件二期三个子任务并拆分四个提交：pptx/epub 抽取管道（jszip+@xmldom 解析幻灯片与演讲备注，epub 按 spine 顺序转文本）；S3 兼容对象存储（S3_BUCKET 切换后端、bucket 惰性自建、启动时 instrumentation.ts 快速失败、rustfs compose overlay 复用 S3_* 变量）；google/claude Files API 引用传输（provider_references 惰性上传、Gemini 48h 过期续传、永久失败负缓存、全路径内联回退不阻塞发送）与音视频原生直通（白名单+模型模态×apiFormat 序列化双判定硬错误）。ponytail-review 精简约 90 行（删 S3_FORCE_PATH_STYLE 开关、epub 路径解析改用 posix.normalize、共享 SDK provider 构建器等）。859/859 测试全绿；四个任务全部归档。

### Git Commits

| Hash | Message |
|------|---------|
| `4517aad` | feat(files): pptx and epub extraction in the attachment pipeline |
| `f5f20b6` | feat(files): S3-compatible attachment storage with rustfs compose variant |
| `e5a1d02` | feat(chat): provider Files API references and native audio/video attachments |
| `71d2be0` | chore(trellis): phase-2 attachment task artifacts, spec updates and journal |

### Status

[OK] **Completed**


## Session 25: 附件三期之子任务 3：管理页（列表/预览/删除/批量）+ 存储 key 后缀 + 测试存储隔离
<!-- trellis-session: v=2 fp=phase3-task3 -->

**Date**: 2026-09-14
**Task**: 09-13-attachment-management-page（父：09-13-chat-attachments-phase3）
**Branch**: `main`

### Summary

落地 /settings/files 管理页并收口三期最后一个子任务。GET /api/files 列表端点（owner 限定、offset 分页 clamp、四分类筛选——谓词与 classifyFile 完全同源含扩展名兜底，42 行等价性测试按 id 比对锁定）；页面 = 用量区块（limits 端点，quotaBytes 0/null 分流）+ 分类筛选 + 加载更多 + 图片对话框预览 + 删除确认/409 兜底 + 批量选择（表头全选仅已加载未引用行、Promise.allSettled 逐条 DELETE 无服务端批量接口、汇总「已删除 X · 跳过 Y」）。check 抓到一个真实缺陷（mediaType-only 筛选漏掉 octet-stream 的 pptx/epub/txt 行，复检以 12 个自造边界输入在真实 DB 独立验证 12/12 一致）。追加三项：R5 批量选择、R6 storageKey 带原始扩展名（<userId>/<fileId>.<ext>，media_type 列仍是 Content-Type 真相）、R7 测试存储 hermetic 化——根因是集成测试只隔离了 TEST_DATABASE_URL 没隔离对象存储，导致数百个 fixture 写进用户真实 rustfs 桶（已清理 388 个残留对象，保留 2 个真实文件）；修法为共享 InMemoryFileStorage 挂集成 setup + afterEach 泄漏断言（泄漏即红）。1039 测试全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `b100771` | feat(attachments): /settings/files management page with list, preview and batch delete |

### Status

[OK] **Completed**（子任务已归档；父任务待收口；浏览器手测项待用户过一遍）

---

## 2026-09-14 · Ponytail cleanup：三期附件代码精简（无任务，评审驱动）

### Context

- 三期 3 子任务全部归档后，对 `993e65e..HEAD` 整段 diff（~10300 行）做 ponytail-review
  （只找可删的复杂度），外加测试代码精简扫描。
- 三路并行评审（backend / frontend / tests lane，pi-subagents reviewer），
  原始报告存 `.trellis/workspace/zzx/ponytail-phase3/result-*.log`。

### Key Events

- 评审共产出 ~50 个发现；采纳 27 项执行，净 **-482 行**（39 文件）。
- 不采纳 2 项：`storageKeyFor` 扩展名（用户拍板功能）、"pending 行 0B"冒烟测试（PRD 验收项）。
- 顺带修复：composer 手写 useEffect+fetch 拉 limits → 共享 `fileKeys.limits()` 查询缓存，
  修复 hook-guidelines "禁止 useEffect+fetch" 违规（`src/hooks/use-file-limits.ts` 由此提升共享）。
- 删除主体：readFileForActor（死代码）、fetchFileLimits 包装、DeleteFileDialog 并入
  BatchDeleteDialog（N=1）、3 处不可达守卫、27 个重复/测 mock 自身/同码路排列的测试。
- spec 同步：frontend/backend chat-attachments.md、frontend/i18n.md（新增 apiErrorCode 契约）。

### Verification

- 1012 测试 / 125 文件全绿；tsc、eslint 干净。
- 遗留观察项：StorageQuotaCard/UserQuotaDialog 的 render-sync 草稿模式重复（-6 行可抽 hook，
  未采纳，留待第二处以上复现再提）。

### Git Commits

| Commit | Message |
|--------|---------|
| `593fc1f` | refactor(attachments): ponytail cleanup — dead code, shared limits query, test dedup |

### Status

[OK] **Completed**（父任务 09-13-chat-attachments-phase3 待用户授权归档）
---

## 2026-09-14 · /settings/files 使用中行的选择框视觉区分

### Context

- 用户反馈：管理页「使用中」文件的 checkbox 只是 disabled 变灰，与可删除行区分度不够。

### Key Events

- 使用中行改渲染虚线锁形占位块（LockIcon，aria-hidden，语义由「使用中」badge 承载），
  可删除行保持原生 Checkbox；删除按钮的 aria-describedby 不动。
- 测试改写（锁占位断言），spec 批量选择契约同步（frontend/chat-attachments.md）。

### Verification

- files 域 20/20 测试、tsc、eslint 全绿；桌面/窄屏视觉待用户确认。

### Status

[OK] **Completed**



## Session 26: 附件三期收口：ponytail 精简 + 使用中行锁形占位 + 父任务归档
<!-- trellis-session: v=2 fp=c74b36dd125e222d -->

**Date**: 2026-09-14
**Task**: 附件三期收口：ponytail 精简 + 使用中行锁形占位 + 父任务归档
**Branch**: `main`

### Summary

三期 3 子任务全归档后做 ponytail-review（3 lane 并行评审，~50 发现采纳 27），净删 482 行：死代码（readFileForActor/DeleteFileDialog 并入批量框/fetchFileLimits）、不可达守卫、27 个重复测试；顺带修复 composer useEffect+fetch 违规改为共享 limits 查询缓存。随后将使用中行的禁用 checkbox 改为虚线锁形占位块。父任务 09-13-chat-attachments-phase3 归档，三期收口。

### Git Commits

| Hash | Message |
|------|---------|
| `593fc1f` | refactor(attachments): ponytail cleanup — dead code, shared limits query, test dedup |
| `44d99db` | feat(files): dashed lock placeholder for in-use rows in batch selection |

### Status

[OK] **Completed**


## Session 27: 主题系统：预设主题 + DB 持久化
<!-- trellis-session: v=2 fp=f7bdab7d009f5752 -->

**Date**: 2026-09-15
**Task**: 主题系统：预设主题 + DB 持久化
**Branch**: `main`

### Summary

从'主题色 vs 配色方案'探讨收敛为 6 套完整预设主题方案。实现：打磨中性默认主题；paper/graphite/ocean/forest/rose/violet 六预设 × 明暗共 12 套静态 token 块（html data-theme 切换，default 不写属性）；check-theme-tokens 脚本保证 token 覆盖完整；主题偏好持久化到 users 表（DB 为登录用户真源，cookie 降级为匿名页 + system 模式 resolved 提示，格式升级三段兼容旧两段）；PATCH /api/account/preferences + useUpdateThemePreference 乐观更新 hook（引入 shadcn toast 做失败反馈）；settings/general 外观区块色板选择器。trellis-check 修 3 处（lib/api 约定、脚本名单同源、bare catch）；ponytail-review 削减约 60 行（response schema、部分补丁 refine、重复解析器、无效 try/catch 等）。新增 spec frontend/theming.md。剩余人工步骤：db:migrate + 视觉/持久化走查。1077 tests 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `f4a7d5a` | feat(theme): add preset themes with DB-backed preference persistence |

### Status

[OK] **Completed**


## Session 28: 服务商启用/禁用 + 发现模型搜索
<!-- trellis-session: v=2 fp=manual -->

**Date**: 2026-09-15
**Task**: 服务商启用/禁用 + 发现模型搜索
**Branch**: `main`

### Summary

无任务轻量改动。服务商启用/禁用：provider_configs 新增 enabled 列（0020，默认 true 覆盖存量），可用性只经 resolveAvailableModels 一处门控（picker/chat/regenerate/助手默认全覆盖），listProviderConfigs 仍返回禁用项以便重新启用；详情头部 base-ui Switch（新建 ui/switch.tsx）乐观切换+失败回滚，列表项禁用态 opacity-60 + danger「已禁用」替代模型计数。发现模型弹窗：搜索框子串过滤；已添加模型渲染勾选+锁定（不进 selected，彻底避免 409）。spec 双端文档同步。ponytail-review 削减约 12 行。1088 tests 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `163f18d` | feat(providers): add enable/disable switch and searchable model discovery |

### Status

[OK] **Completed**


## Session 29: 会话历史压缩与消息翻译
<!-- trellis-session: v=2 fp=0bef1f0b876a8e47 -->

**Date**: 2026-09-17
**Task**: 会话历史压缩与消息翻译
**Branch**: `main`

### Summary

为长对话实现会话历史压缩与滚动摘要能力，并在消息操作区新增提问与回复的 8 语言按需翻译

### Main Changes

- 新增 translation.service：按消息版本进行一次性模型翻译，jsonb 缓存与持久化，MessageActions 增加 8 语言翻译菜单与 MessageItem 可折叠译文展示
- 新增 compression.service：在对话历史超过模型 contextTokens 80% 时自动生成滚动摘要并持久化边界；Composer 提供手动压缩按钮与状态提示
- MessageList 渲染可折叠压缩摘要分隔条并锁定压缩区内的删除与重新生成操作；抽离 CollapseBlock 与 shimmer 共享原语
- 统一模型可用性门校验（requireModelForActor），生成并校验迁移 0021 与 0022

### Git Commits

| Hash | Message |
|------|---------|
| `0d34fdb` | feat(chat): add history compression and message translation services |
| `608844b` | feat(chat): wire compression and translation into the chat UI |
| `195b8ab` | docs(trellis): record compression and translation specs and task plans |

### Testing

- [OK] 全量测试验证：pnpm lint、pnpm typecheck 与 pnpm test（142 测试套件、1201 个用例全部通过，覆盖边界 group 映射、翻译引用映射与归属隔离）

### Status

[OK] **Completed**


## Session 30: 用户级默认模型偏好（聊天/标题/压缩/翻译）
<!-- trellis-session: v=2 fp=4a8169da86e89d33 -->

**Date**: 2026-09-20
**Task**: 用户级默认模型偏好（聊天/标题/压缩/翻译）
**Branch**: `main`

### Summary

新增 users.model_preferences jsonb 存储与 GET/PATCH /api/account/model-preferences（保存时校验可用性，使用时失效静默回退）。标题/翻译/手动压缩的请求模型对改为可选回退，自动压缩在 chat 路由注入偏好 handle（阈值仍按会话模型）；前端 resolveComposerModel 加用户默认第三级、新建助手预填、独立设置页 /settings/models（单项清除 + 全部重置，改即存）。新增 backend/model-preferences.md spec，compression/translation spec 语义修订。check 通过（lint/typecheck/1036 单测），ponytail-review 收紧 -39 行。遗留：集成测试 12 条需本地 Postgres（pnpm db:migrate 应用 0023 后 pnpm test）。

### Git Commits

| Hash | Message |
|------|---------|
| `721a63c` | feat(settings): user-level default model preferences |

### Status

[OK] **Completed**


## Session 31: In-chat image generation
<!-- trellis-session: v=2 fp=26eaebaab12d7253 -->

**Date**: 2026-09-23
**Task**: In-chat image generation
**Branch**: `feat/image-generation`

### Summary

聊天内生图：独立 image service 按 apiFormat 适配 openai-compatible /images/generations 与 google generateContent（claude 早拒），/api/chat 与 regenerate 旁路流式管线并复用 UI message stream 回传完整 assistant 消息；静态能力表覆盖 gpt-image 1/2/2.5、dall-e、gemini、seedream、qwen、wan 各家族参数档位与 freeform 约束（含步进/比例/像素边界），生成图经 file.service 落库（跳过单文件上限、保留配额）并复用附件卡片渲染；composer image 模式（参数弹层、按 draft 的会话参数、发送前 sanitize、模型选择器生图徽标、自定义尺寸规则 tooltip），regenerate 继承当前 composer 参数；title 服务对生图模型短路为截断标题；修复 describeProviderError 吞 AppError、assistant 附件回流污染上下文、Gemini thought 泄漏、4K 图撞 20MiB 上限、批量失败孤儿文件等问题；ponytail-review 收敛（normalize 折回、isSizeAllowed 共享谓词、jsonHeaders 内联）。全量测试/类型/lint 通过，41c7e9a 提交于 feat/image-generation。

### Git Commits

| Hash | Message |
|------|---------|
| `41c7e9a` | feat(chat): in-chat image generation for image-output models |

### Status

[OK] **Completed**

## 2026-09-23 · 09-23-message-clock-skew

**Branch**: `main`

### Summary

消息顺序倒置根因：user 行 created_at 走 DB defaultNow()（Docker Postgres 时钟），assistant 行用应用侧 streamStartedAt/generatedAt（Node 时钟）；WSL2 时钟漂移（实测 ~366ms 反向偏差）打破"回答晚于提问"不变量。修复：appendUserMessage 加可选 createdAt，/api/chat 流式与图片两个调用点传应用时钟的 turn 开始时间，同 topic 时间戳统一单一时钟；spec 补"单时钟规则"；新增集成测试覆盖传入 createdAt 落库。ponytail-review 后内联 turnStartedAt、测试改用 new Date(0)；历史数据不修（非目标）。

### Git Commits

| Hash | Message |
| `227f56d` | fix(chat): unify message createdAt on the app clock |

### Status

[OK] **Completed** (archived)


## Session 32: 聊天内图片编辑（图生图/img2img）
<!-- trellis-session: v=2 fp=64ed3698db32ef1b -->

**Date**: 2026-09-28
**Task**: 聊天内图片编辑（图生图/img2img）
**Branch**: `main`

### Summary

完成 09-24-image-editing：能力表新增 imageInput（max + openAiTransport），/api/chat 与 regenerate 旁路经 resolveImageReferences 做分级 400 校验并解析参考图字节；适配层接入三种编辑 transport（OpenAI /images/edits multipart 已实证、Seedream generations image data-URL、Gemini inlineData，后两者按用户决定带 imageInput 上线、上游 400 兜底）；前端 Composer 按能力放开图像附件（accept=image/*，上限 min(5,max)，draft 必填），新增双入口"编辑这张图"（缩略图悬浮/触摸常驻按钮 + 预览对话框按钮）走 stageReference 复用 file id 不重传。spec 双侧同步，ponytail-review 后收敛 -20 行；150 suites / 1354 tests 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `3b04520` | feat(chat): image editing with reference images (img2img) |

### Status

[OK] **Completed**


## Session 33: 话题与消息全文搜索落地并精简
<!-- trellis-session: v=2 fp=a5490b563f9b08eb -->

**Date**: 2026-09-29
**Task**: 话题与消息全文搜索落地并精简
**Branch**: `main`

### Summary

完成 09-29-topic-message-search：后端 /api/search（ILIKE 字面匹配、isSelected+text-part 过滤、归属 join、20 条上限、非对称摘要窗口），侧边栏搜索行替换树渲染分组结果，消息命中经 ?m=groupId 深链跳转 + --primary 行闪烁 2s + 去参 re-arm。三轮高亮迭代定稿为 preset 原生 --primary 方案（amber token 方案否决）。ponytail-review 后精简：search.service 复用 uiPartsFromJson、开窗逻辑合并为共享 windowAroundMatch、删除 theming.md 矛盾 bullet，净减约 45 行。质量门全绿（152 文件/1373 用例），已提交 8716314。

### Git Commits

| Hash | Message |
|------|---------|
| `8716314` | feat(search): sidebar full-text search for topics and messages |

### Status

[OK] **Completed**

## Session 34: 搜索命令面板弹窗与话题内命中导航
<!-- trellis-session: v=2 fp=09-30-search-command-palette -->

**Date**: 2026-09-30
**Task**: 09-30-search-command-palette
**Branch**: `main`

### Summary

完成 09-30-search-command-palette：搜索从侧栏内嵌改为命令面板弹窗。SearchDialog 挂 AppShell（Zustand open store），Ctrl/Cmd+K 全局唤起、↑/↓+Enter 纯键盘导航、复用 useSearch 数据层与 HighlightedText 迁移；SidebarSearch 退化为只读入口、SearchResults 删除、话题树常驻。话题内「下一条命中」：同话题 ≥2 命中时 sessionStorage 一次性队列（lib/search-hit-queue.ts，consume-once），ChatView 仅在确认跳转分支消费，SearchHitNav 浮动控件 k/n ↑↓× 复用 flashMessage。trellis-check 发现定位问题：bottom-20 相对含 Composer 的外层容器会压到 Composer —— 修复为包在 MessageList 的 relative 消息区容器内，并将该覆盖层定位契约写入 chat-scroll-behavior.md。质量门全绿（154 文件/1387 用例）。未提交（用户保留提交决策）；浏览器两断点人工验证待做（agent-browser 版本过旧本会话不可用）。

### Status

[OK] **Implemented, pending user commit + manual browser verification**

### Session 34 追加：弹窗焦点回路修复

用户浏览器实测发现三症状（点击入口闪开、遮罩无法关闭、选中结果弹窗不消失），同源于入口框 onFocus 打开 + Base UI 焦点管理：(1) 关闭后 finalFocus 回落入口框 → onFocus 重开；(2) mousedown-focus 打开后同次 press 的 trailing click 落在弹窗 outside-press 监听上即关。修复：DialogContent finalFocus={false} + 入口框 onMouseDown preventDefault。契约已写入 component-guidelines.md 与 design.md。质量门全绿。

### Session 34 追加 2：验收与提交

浏览器验收通过后修复两处低危项（Enter 选中不可见旧结果 → listReady 门；flashMessage 定时器未跟踪 → ref 清理）。ponytail-review 结论 lean。按 implement.md 提交计划落两个 commit：628e14d 弹窗主体、fd9fd54 话题内命中导航。


## Session 35: Search command palette modal + in-topic hit navigation
<!-- trellis-session: v=2 fp=1c9de14be3095052 -->

**Date**: 2026-10-07
**Task**: Search command palette modal + in-topic hit navigation
**Branch**: `main`

### Summary

Replaced inline sidebar search with a global command-palette dialog (Ctrl/Cmd+K, sidebar entry, icon-rail button): debounced grouped topic/message results, mark highlighting, full keyboard navigation; topic tree stays mounted. Message jumps with >=2 same-topic hits surface a floating k/n prev/next navigator (consume-once sessionStorage queue, reading order so arrows match visual direction; cleared on topic switch/close). Browser testing surfaced and fixed a Base UI focus-return reopen loop (finalFocus=false + entry onMouseDown preventDefault — contract recorded in component-guidelines.md) and the hit-queue desc order making prev/next feel inverted (reversed to createdAt asc; PRD/design/scroll-spec updated). Final check round fixed two low-severity items: Enter could select invisible stale results (listReady gate) and flash timer was untracked (ref cleanup). Quality gates green: 154 files / 1388 tests.

### Git Commits

| Hash | Message |
|------|---------|
| `628e14d` | feat(search): command palette modal with Ctrl+K entry |
| `fd9fd54` | feat(search): in-topic next-hit navigation |

### Status

[OK] **Completed**


## Session 36: 用户消息就地编辑并重新生成
<!-- trellis-session: v=2 fp=b5f07b14d63ab4f6 -->

**Date**: 2026-10-19
**Task**: 用户消息就地编辑并重新生成
**Branch**: `feat/edit-user-message-regenerate`

### Summary

新增用户消息就地编辑：操作区铅笔图标（版本切换器右侧）+ 下拉菜单「编辑」入口，编辑器支持文本修改与附件增删（复用 composer 上传/校验管线），发送后经 regenerate 端点的可选 edit 负载持久化为同组新选中版本（事务化 deselect+insert），随后用 composer 当前模型重新生成，assistant 回复进入既有版本组。用户行放开版本元数据，版本切换器对用户消息可用。修复验收反馈：编辑图标位置、附件 chip 0B（sizeBytes 可选化 + 发送路径补齐）。ponytail 优化：resolveRegenerateTarget 提取 targetRef。spec/backend/chat-message-versions.md 已同步。1425+5 测试全过。

### Git Commits

| Hash | Message |
|------|---------|
| `e672155` | feat(chat): edit user messages in place and regenerate |

### Status

[OK] **Completed**

## Session 37: 消息版本删除闪烁 + 组位置锚点修复
<!-- trellis-session: v=2 fp=manual -->

**Date**: 2026-10-19
**Task**: （未建任务，用户选择直接修复）
**Branch**: `main`

### Summary

修复两个消息版本相关 bug。(1) 删除非末版本时本地无条件移除整行导致闪烁：handleDelete 改为仅当删除的是组内最后一个版本时才本地移除，其余交给 reseed 原地换内容。(2) 更深的根因：组位置由"最早剩余版本 created_at"隐式锚定，删除早期版本导致组漂移（看起来像整组被删），漂移后 resolveRegenerateTarget 错配，重生成消息脱组排到话题末尾（"出现又消失"）。新增 chat_messages.group_created_at 稳定锚点列（迁移 0024 回填 min(created_at)），版本插入时从事务内兄弟行继承；脱组重生成继承点击消息的组锚点落回原位。ponytail 优化 4 处（-10 行）。spec/backend/chat-message-versions.md 已同步，memory #2 已更新。1438 测试全过。用户话题 tpc_gMOKPSWsSum1 已用 SQL 手动修复（锚点归位 + 脱组消息并入第一组为未选中版本）。

### Git Commits

| Hash | Message |
|------|---------|
| `3f68719` | fix(chat): keep group row mounted when deleting a non-final version |
| 见下 | fix(chat): anchor message group position with group_created_at |

### Status

[OK] **Completed**


## Session 38: 流式恢复：客户端 Chat 池 + 断连即断 provider
<!-- trellis-session: v=2 fp=68a66334b93bc3e2 -->

**Date**: 2026-10-21
**Task**: 流式恢复：客户端 Chat 池 + 断连即断 provider
**Branch**: `main`

### Summary

（未建任务，用户选择直接实现）三件套。(1) 服务端：两流式路由用 withDisconnectAbort 包装响应流，客户端取消（刷新/关标签）即 abortStream 断开 provider 连接，不再空烧 token；SPA 导航不断 fetch，不影响可恢复的后台流。(2) 客户端 Chat 池（chat-pool.ts）：每话题一个长驻 Chat 实例交给 useChat({ chat })，切走保活、切回重订阅累积中的消息与流式状态；draft 在 data-topic 时迁移键；双层回调（模块级：侧栏 streaming store/桥接失效/标题请求；视图级：URL 采纳/附件恢复）；空闲且无视图才驱逐，驱逐延迟到 microtask 以防 StrictMode 同 commit detach/reattach 换出空 chat；播种标记 seededFor 挂在 entry 上随驱逐消失。(3) 侧栏流式话题显示 Loader2（streaming-topics.ts 外置 store，遵守跨域边界）。修复两个回归：a) 播种标记曾是组件 ref，entry 驱逐后标记错位导致 B/A 轮空；b) 后台完成时 invalidateQueries 对 inactive query 只标 stale 不 refetch，下次挂载播种过期缓存且守卫挡住挂载 refetch——桥接对 inactive query 主动 fetchQuery。ponytail 优化落地 4 项（-35 行）：titleRequestedRef 死 Set、sendContext.assistantId 死字段、ChatPoolEntrySnapshot 假门面（直接写字段被 React Compiler immutability 拦截，mutator 函数保留为合法通道）、identity transform。经真实浏览器验证全流程。136 文件 1240 测试全绿。memory #135 已更新。

### Git Commits

| Hash | Message |
|------|---------|
| `c70a919` | feat(chat): resume background streams across topic navigation |
| `2292dc5` | feat(chat): sever provider stream when client disconnects |

### Status

[OK] **Completed**


## Session 39: Server-managed chat generation & stream recovery
<!-- trellis-session: v=2 fp=17492a7b48264d84 -->

**Date**: 2026-11-13
**Task**: Server-managed chat generation & stream recovery
**Branch**: `main`

### Summary

Implemented single-instance server-managed chat generation and SSE current-state stream recovery across send, regenerate, edit-and-regenerate, and image turns; upgraded AI SDK to ai@7.0.170 / @ai-sdk/react@4.0.174; added chat_generations schema/migration, 10s crash checkpoints, request deduplication receipts, account-scoped query/pool boundaries, and lifecycle specs; executed two rounds of complexity simplification and verified unit, integration, and Next build/restart gates.

### Git Commits

| Hash | Message |
|------|---------|
| `721cb1d` | docs: add behavior and code guidelines to AGENTS.md |
| `9848536` | feat(chat): support server-managed generation and stream recovery |

### Status

[OK] **Completed**


## Session 40: Demo site mode
<!-- trellis-session: v=2 fp=ea7cba0fbd52f1d3 -->

**Date**: 2026-11-13
**Task**: Demo site mode
**Branch**: `main`

### Summary

Planned and checked env-gated DEMO_MODE: per-device anonymous guests via better-auth anonymous plugin, operator-inherited models/search, atomic daily counters (model 10, search+fetch 10, uploads 5, 20MB storage, 16k output, 5 guests/IP, 2000 global), CLIENT_IP_HEADER boot check, 7-day inactive guest purge. Implementation by another model; check pass fixed operator-private model fallback for guests and IP-slot burn on repeat sign-in; ponytail simplification -77 lines; full suite 1595 passing. Added backend spec demo-mode.md.

### Git Commits

| Hash | Message |
|------|---------|
| `7fb068a` | feat(demo): add env-gated public demo mode with guest quotas and retention |
| `1481555` | docs(spec): add demo mode contract |

### Status

[OK] **Completed**


## Session 41: Per-message token usage stats
<!-- trellis-session: v=2 fp=60d8e52931004f46 -->

**Date**: 2026-11-15
**Task**: Per-message token usage stats
**Branch**: `feat/message-token-stats`

### Summary

Added per-message token usage on the assistant model row: input/output tokens and TPS inline (TPS only on mobile), hover/tap popover with cache-hit tokens, hit rate, TPS, TTFT and total duration. Captured per model call via AI SDK onLanguageModelCallEnd (TPS excludes TTFT and tool execution; TTFT from first call that produced output). openai-compatible cache hits read from raw usage (cached_tokens / prompt_cache_hit_tokens / top-level cached_tokens), unreported cache hides cache rows. Replaced chat_messages.total_tokens with usage jsonb (migration 0028 backfills). Applied over-engineering review (-51 lines). Spec chat-message-metadata.md updated.

### Git Commits

| Hash | Message |
|------|---------|
| `d8b7a90` | feat(chat): show per-message token usage, cache hit, TTFT and TPS stats |

### Status

[OK] **Completed**


## Session 42: Native apps planning + PWA child
<!-- trellis-session: v=2 fp=570bc5634657148e -->

**Date**: 2026-11-16
**Task**: Native apps planning + PWA child
**Branch**: `feat/native-pwa`

### Summary

Planned native apps (Electron desktop remote+local, Capacitor Android remote-only, iOS via PWA; parent + 4 children). Shipped PWA: manifest/icons, viewport-fit=cover, safe-area padding, theme-color following in-app mode+preset; renamed app to Pika Chat. Android nav bar theming deferred to mobile shell. Pre-existing flaky test: ChatView-pool reconnect retry.

### Git Commits

| Hash | Message |
|------|---------|
| `707bada` | feat(pwa): make the web app installable with safe-area and theme-color support |
| `1bf5d73` | chore(brand): spell the app name "Pika Chat" |
| `9d875a2` | docs(trellis): plan native desktop and mobile apps |

### Status

[OK] **Completed**


## Session 43: Desktop shell remote mode
<!-- trellis-session: v=2 fp=9ebf91828482a4df -->

**Date**: 2026-11-17
**Task**: Desktop shell remote mode
**Branch**: `feat/native-desktop-remote`

### Summary

Planned and shipped the Electron desktop shell (native/ workspace: shell-ui + desktop) for connecting to Pika servers: per-server sessions, no in-app browser windows (files open in OS apps, scripts only revealed), tray/hotkey/close-to-tray, notifications via window.pikaNative, in-page server switcher (sidebar/account menu/auth chip with native popup), electron-updater for Win/AppImage/deb/rpm and macOS prompt; release.yml builds all desktop artifacts; health returns version. Implemented by Sonnet, checked by Opus, ponytail-simplified. Manual verification deferred to an rc release.

### Git Commits

| Hash | Message |
|------|---------|
| `eb2c20a` | feat(web): integrate with the desktop shell (server version, reply notifications, server switcher) |
| `255d04b` | feat(desktop): add Electron desktop app for connecting to Pika servers |
| `470981c` | ci(release): build desktop installers and keep prerelease tags off docker latest |
| `67f8f19` | docs: document the desktop app and native shell contracts |
| `4ccba6d` | docs(trellis): plan desktop shell remote mode |

### Status

[OK] **Completed**


## Session 44: Desktop local mode: PGlite spike, planning, check, ponytail, commit
<!-- trellis-session: v=2 fp=ae028155e2e92842 -->

**Date**: 2026-11-18
**Task**: Desktop local mode: PGlite spike, planning, check, ponytail, commit
**Branch**: `feat/native-desktop-local`

### Summary

Planned 11-16-native-desktop-local. A PGlite spike passed the full integration suite after 5 small fixes and 2 migration breakpoints, so PGlite was chosen over embedded-postgres. User decisions: one installer bundles local mode; a first-run welcome screen, then a pinned 'This computer' row for switching. Implementation was done elsewhere. Two parallel trellis-check agents fixed 17 issues: .env shipped in the local installer, user env leaking into the local server, re-sign-in missing will-redirect/did-navigate-in-page, pnpm flattening picking wrong versions, local admin quota written in the wrong order, and a once() shutdown listener. Ponytail-review cut about 94 lines, including dropping the welcomeDone flag and folding the PGlite CI job into the test job. Verified with root and native lint, typecheck and tests, Postgres and PGlite integration runs, and Linux AppImage plus unpackaged Electron smoke runs. Windows/macOS, CI and release are deferred to an rc tag.

### Git Commits

| Hash | Message |
|------|---------|
| `9e77cb5` | feat(server): run on embedded PGlite and add desktop local mode |
| `158b53a` | feat(desktop): add "This computer" local mode to the desktop app |
| `72a7389` | ci(release): bundle the local server and build macOS installers per arch |
| `87e652e` | docs: document desktop local mode |
| `d8219ea` | docs(trellis): plan desktop local mode |

### Status

[OK] **Completed**


## Session 45: Mobile shell remote mode (Android) & mobile web fixes
<!-- trellis-session: v=2 fp=6561798afdf572bc -->

**Date**: 2026-11-19
**Task**: Mobile shell remote mode (Android) & mobile web fixes
**Branch**: `feat/native-apps`

### Summary

Shipped the Capacitor 8 Android shell (11-16-native-mobile) on top of shared shell-ui: grouped desktop-only host capabilities under optional desktop, added native PikaHostPlugin/RemoteBridge/Updates/MainActivity (origin-scoped window.pikaNative via androidx WebMessageListener and document-start script, live theme-color system bars, IME-aware edge-to-edge layout, OnBackPressedCallback navigation, native server-switch dialog, DownloadManager attachments, completion notifications), hid the desktop shortcut hint on Android, wired CI debug APK and signed release APK builds, and updated docs/specs. Also landed semver update-check comparison, /settings redirect RSC fix, mobile font/spacing improvements, and Trellis agent skills.

### Git Commits

| Hash | Message |
|------|---------|
| `5dbb8ff` | feat(shell-ui): group desktop-only host methods under an optional desktop capability |
| `5128ade` | feat(mobile): add Capacitor Android app for connecting to Pika servers |
| `6ce8ee3` | feat(web): hide the desktop server-switch shortcut hint in the Android shell |
| `324a6e6` | ci(release): build a signed Android APK and attach it to the release |
| `cd4e6bf` | docs: document the Android app and its native shell contracts |
| `ec35ee5` | docs(trellis): plan and record the Android shell |
| `3f6f349` | fix(native): compare semver versions when checking for updates |
| `50bc7c9` | dev(trellis): add common trellis agent skills |
| `a896cdc` | fix(web): avoid RSC redirect error when navigating to settings |
| `79e86e4` | fix(web): improve mobile font sizes and list spacing |

### Status

[OK] **Completed**


## Session 46: Sidebar topic pagination and row UX
<!-- trellis-session: v=2 fp=ebc5451bb29148b5 -->

**Date**: 2026-11-19
**Task**: Sidebar topic pagination and row UX
**Branch**: `feat/native-apps`

### Summary

Paginated the assistant pane's topics: favorites load in full, non-favorites page 20 at a time by microsecond-precise keyset cursor with IntersectionObserver auto-load and retry; the tree now carries topicCount and consumers read topic detail. Rows show a compact last-active label, hover-only overlay actions (gradient, round hover, no width), a truncation-gated popover-token title tooltip, and touch long-press menu with a full-title header. Fixed the Base UI modal menu backdrop leaking outside presses through z-indexed sidebar/sheet (Portal relative z-50). Specs: topic-list-pagination, infinite-query pitfalls, backdrop stacking, sidebar topic rows.

### Git Commits

| Hash | Message |
|------|---------|
| `d97bd1f` | fix(ui): stack dropdown menu backdrop above z-indexed containers |
| `3877fc8` | feat(sidebar): paginate assistant topics and redesign topic rows |
| `d87cccb` | docs(trellis): plan and record sidebar topic pagination |

### Status

[OK] **Completed**


## Session 47: Message text quote
<!-- trellis-session: v=2 fp=d60502b6ca31771b -->

**Date**: 2026-11-19
**Task**: Message text quote
**Branch**: `feat/native-apps`

### Summary

Added message text quoting: select text in an assistant/user message body to show a floating Quote button (above, or below when out of view; larger on touch); one quote per draft as a card above the composer; persisted as a data-quote part (files -> quote -> text), replayed to the model via convertDataPart as <quote> text; clicking a quote card centers and flash-highlights only the quoted lines via overlay rects, offset-first matching, falling back to whole-message flash. Editor can remove a seeded quote. Ponytail-review simplifications applied. Spec: backend/chat-message-quote.md and a quote-jump section in frontend/chat-scroll-behavior.md.

### Git Commits

| Hash | Message |
|------|---------|
| `becad69` | feat(chat): quote selected message text into the composer |
| `cef6c97` | docs(trellis): plan and record message quote |

### Status

[OK] **Completed**


## Session 48: SQLite migration
<!-- trellis-session: v=2 fp=7b26a99fae27e398 -->

**Date**: 2026-11-21
**Task**: SQLite migration
**Branch**: `feat/native-apps`

### Summary

Replaced PostgreSQL (server) and PGlite (desktop local mode) with embedded SQLite (better-sqlite3 + Drizzle sqlite-core). Rewrote 14 transaction sites and helpers to synchronous immediate transactions without .for("update"); ported search (LIKE ESCAPE), file_category UDF, json_set merges, [updatedAtMs, id] keyset cursors, and SQLITE_CONSTRAINT_PRIMARYKEY short-id retries. Added trigger-maintained message_file_refs so deleteTopic/deleteAssistant, orphan sweep, and in-use checks read indexed refs without scanning chat_messages.parts. Added one-time PostgreSQL boot importer (DATABASE_URL or POSTGRES_* -> postgres_import marker), switched Vitest integration tests to per-worker :memory: SQLite, updated Docker/compose/desktop/CI (bundled prebuilds with Electron smoke check), and synced specs and READMEs (leaving CHANGELOGs untouched). Deferred pre-release checks: CI desktop-smoke matrix and manual v0.4.2 PostgreSQL upgrade import.

### Git Commits

| Hash | Message |
|------|---------|
| `4e5d0f4` | chore(db): swap pglite for better-sqlite3 and switch config to DATABASE_PATH |
| `b70daa4` | feat(db): port schema to sqlite-core and generate baseline + refs trigger migrations |
| `785a5fe` | feat(db): switch client and boot migration to better-sqlite3 |
| `cb976bc` | refactor(db): convert transactions to synchronous immediate SQLite tx |
| `5d3ae7a` | refactor(db): port PostgreSQL queries, cursors, and JSON merges to SQLite |
| `dc631aa` | refactor(files): query indexed message_file_refs for file reference checks |
| `d7d9362` | test(db): switch vitest integration harness and suite to :memory: SQLite |
| `2ed41eb` | feat(db): add one-time PostgreSQL to SQLite boot importer |
| `764ab9a` | build(docker): switch containers and compose stacks to SQLite |
| `d4ebb24` | feat(desktop): switch local server to SQLite and rebuild better-sqlite3 for Electron ABI |
| `58905d4` | ci: switch workflows to SQLite and add manual desktop-smoke matrix |
| `5edc06d` | docs: update READMEs, changelogs, and backend specs for SQLite |
| `17980a1` | refactor(db): fold postgres_import into baseline migration and simplify sqlite services |
| `253b05b` | feat(db): support legacy POSTGRES_* vars in boot importer |
| `7047d3b` | test(db): split vitest unit/integration env and streamline SQLite tests |
| `9d819f5` | build(docker,desktop): use better-sqlite3 prebuilds and update deploy/CI configs |
| `eb81439` | docs: revert changelog edits and sync READMEs, specs, and sqlite-migration task |
| `9721bb5` | docs(trellis): update sqlite-migration specs and checklist for v0.4.2 upgrade check |

### Status

[OK] **Completed**


## Session 49: Desktop polish and packaging improvements
<!-- trellis-session: v=2 fp=73088904485549e8 -->

**Date**: 2026-11-22
**Task**: Desktop polish and packaging improvements
**Branch**: `feat/native-apps`

### Summary

Switched Windows installer to an assisted NSIS wizard (custom BMP graphics, directory selection, updater cache auto-cleanup, and optional %AppData% wipe checkbox) alongside a separate Windows x64 portable zip build (sharing %AppData% userData and falling back to release links in updater.ts). Fixed missing RPM desktop icons by supplying 16-512px PNGs under native/desktop/assets/icons/ and linux.icon='icons'. Added frameless 34px theme-synced titlebar (titlebarView) and shell-owned transparent server dropdown (serverMenuView), unified inset sidebar layout across desktop and web without SidebarRail, added minimize/restore white-screen mitigations and append-mode local server logging, moved desktop preferences and 4-category PC storage breakdown to Settings -> General, and gated detached DevTools and desktop.log on a 5-click version trigger without auto-opening DevTools. Deferred CI/target-OS verification: Windows NSIS/zip packaging, Linux RPM build, and interactive Electron window checks.

### Git Commits

| Hash | Message |
|------|---------|
| `584a5f8` | build(desktop,ci): configure NSIS wizard, portable zip, and RPM icons |
| `c9ffd91` | feat(desktop): add custom titlebar, server menu, storage manager, and polish |
| `e242ef2` | feat(web): add desktop settings, storage view, dev trigger, and inset shell |
| `9952e7e` | docs(trellis): sync native-shell specs and track 11-21-native-desktop-polish |

### Status

[OK] **Completed**


## Session 50: Native-like app navigation & shell-ui update check
<!-- trellis-session: v=2 fp=0ec9cb6c5f790e53 -->

**Date**: 2026-11-24
**Task**: Native-like app navigation & shell-ui update check
**Branch**: `feat/native-apps`

### Summary

Implemented 4-layer native-like app navigation across Web (logical stack with Home root, isolated Settings branch, overlay-first Back dismissal, auth/deletion hygiene), Desktop (keep-alive remoteView, unified Back/Forward interception), Android (dual-WebView keeping bridge.webView on shell-ui, predictive Back), and shell-ui (internal sub-screen stack and lossless returnToServer). Also removed automatic launch update checks on Desktop and Android, retired shell-ui's mobile Settings sub-page, and consolidated manual update checks into a unified shell-ui footer.

### Git Commits

| Hash | Message |
|------|---------|
| `a0633a4` | feat(navigation): add logical navigation state, overlay dismissal, and NavigationProvider |
| `cd3d38a` | feat(web): adopt app navigation across sidebar, chat, settings, and auth |
| `1f13200` | feat(native): transactional server switching and native back handling for shell-ui, desktop, and android |
| `473e81f` | docs(spec): document native navigation and dual-webview contracts |
| `eec91a2` | refactor(native): move update check into shell-ui footer and disable launch auto-check |

### Status

[OK] **Completed**


## Session 51: Temporary chat implementation, URL-less refinement, and spec updates
<!-- trellis-session: v=2 fp=456f22315e949a9e -->

**Date**: 2026-11-25
**Task**: Temporary chat implementation, URL-less refinement, and spec updates
**Branch**: `feat/native-apps`

### Summary

Completed temporary chat across server (visibility/mutation filters, no auto-title, 24h idle sweep with file cleanup), web (URL-less lifecycle, leave guard, pre-sign-out and pre-data-topic cleanup, unpersisted temp drafts), desktop and android shells, pruned redundant code and tests, and documented cross-layer contracts in .trellis/spec/.

### Git Commits

| Hash | Message |
|------|---------|
| `d8a5ed2` | feat(chat): add temporary chat across server, web, desktop, and android |
| `1139a60` | docs(spec): document temporary chat contracts across server, web, and native shells |

### Status

[OK] **Completed**


## Session 52: Admin user management: hard delete, super-admin self quota, close unguarded admin endpoints
<!-- trellis-session: v=2 fp=be54b09b982c61c1 -->

**Date**: 2026-11-27
**Task**: Admin user management: hard delete, super-admin self quota, close unguarded admin endpoints
**Branch**: `feat/admin-user-management`

### Summary

Traced why super admin could not set own quota (set-quota inherited the super_admin-target guard) and why users could only be banned (phase-1 deferral). Found that /admin/remove-user, impersonate, revoke-session(s), list-user-sessions and update-user bypassed the role-hierarchy hook. Added DELETE /api/admin/users/[userId] with shared deleteUserAccount (blobs + provider refs before user row, reused by demo purge), typed-username confirm dialog, disabled 7 admin endpoints, allowed super admin self quota. Accepted: narrow delete/upload race; deleting an admin drops their shared provider configs. Spec: auth-guidelines endpoint buckets + deletion contract, database-guidelines cascade approval. Also archived 11-16-native-apps.

### Git Commits

| Hash | Message |
|------|---------|
| `1f8cb35` | feat(admin): add hard user deletion, let super admin set own quota, close unguarded admin endpoints |
| `b3ea230` | docs(spec): document admin endpoint buckets and user deletion contract |

### Status

[OK] **Completed**


## Session 53: Image generation model detection and robustness fixes
<!-- trellis-session: v=2 fp=87f9731213dd731c -->

**Date**: 2026-11-28
**Task**: Image generation model detection and robustness fixes
**Branch**: `fix/image-generation`

### Summary

Audited the image-generation flow (models.dev probe of real fill code) and fixed F1-F10: routing now image-only (isImageGenerationModel, image && !text) so text+image models like openrouter/auto chat; known image families normalized to [image] at catalog fill, migration 0004 backfills existing rows and the PostgreSQL importer re-runs it; ModelEditorDialog output-modality chips + settings icon; URL downloads validated by magic bytes + 50 MiB cap (no address filtering, per self-hosted decision); Gemini text-only answers complete as text, blockReason -> image.blocked, partial n failures keep successes; pre-flight image.promptRequired + full-quota 413 before writes; quote reaches the image prompt; nano-banana/gpt-image-2-5 matcher fixes; timeout 290s (under undici 300s headersTimeout). Implemented by Sonnet sub-agent, checked by Opus (fixed quote-only prompt bug, import order), ponytail pass removed redundant protocol allowlist/content-length check. Spec: image-generation rewritten, provider-configs, database-guidelines (data migrations must re-run after PG import), frontend chat-attachments. Follow-up: separate task for chat-channel image output.

### Git Commits

| Hash | Message |
|------|---------|
| `7e189ef` | fix(image): route only image-only models to the image path and harden generation |
| `b484e45` | docs(spec): document image-only routing, family normalization and image download contract |

### Status

[OK] **Completed**


## Session 54: 聊天通道出图：落盘、交错显示与 OpenRouter images 解析
<!-- trellis-session: v=2 fp=b167bee3003de6c0 -->

**Date**: 2026-11-28
**Task**: 聊天通道出图：落盘、交错显示与 OpenRouter images 解析
**Branch**: `fix/image-generation`

### Summary

核对 11-27 遗留项现状（直播显示、刷新丢失、base64 残留），规划 7 项决策；Sonnet 实施、Opus 检查。text+image 模型的聊天 turn 开启图片输出（google responseModalities / openai-compatible modalities），OpenRouter delta.images 从 raw chunk 解析并切分文字，所有图片先 uploadFile 再发布，reasoning-file 丢弃，配额/校验失败整轮 failed 并中止服务商请求；前端图片按 part 顺序交错渲染，有文字保留复制翻译。检查修复 transform 的 closedByUs 复位 bug、补强 AC1/AC6/AC7/AC11 测试，ponytail 精简状态机与失败路径。AC13（OpenRouter 实测）待用户 key，已记入归档 PRD 的 Deferred。

### Git Commits

| Hash | Message |
|------|---------|
| `93b7a23` | feat(chat): store and render images from text+image chat models |
| `14a173a` | docs(spec): document chat-turn image output contract |

### Status

[OK] **Completed**


## Session 55: Chat share phase 1: export and public snapshot links
<!-- trellis-session: v=2 fp=2cc0d13c4741ff05 -->

**Date**: 2026-11-30
**Task**: Chat share phase 1: export and public snapshot links
**Branch**: `feat/chat-share`

### Summary

Planned and shipped phase 1 of chat sharing (P0 export + P1 public links) on feat/chat-share. Multi-select mode with adjacency pairing (questions/answers deletable independently) and group-key selection resolved server-side to current versions; allowlist content filter shared by export and snapshot (no sharer name, reasoning, timestamps, usage, errors; user attachments behind default-off switch); copy/.md/.html export via live components; immutable snapshots in shares/share_file_refs (migration 0005) holding files through the referenced-file predicate; /s/[id] public page (noindex, no-referrer); 7d/30d/never expiry with guests forced to 7d and owner-delete cascade (guest purge removes shares early); Settings > Shares. Implemented by Sonnet sub-agents, checked by Opus: fixed HTML export dropping link/citation text, fetchPage body leak on parse failure, remount-on-selection-toggle (stable MessageRow wrapper), checked-checkbox double toggle (SVG event target vs instanceof HTMLElement), and an about:blank URL-resolution regression in the export after a ponytail simplification pass. Accepted UUIDv7 id time leak. Restructured into epic 11-30-chat-share-epic with phase-2 child 11-30-chat-share-p2 (planning). 1805 tests passing.

### Git Commits

| Hash | Message |
|------|---------|
| `a8481d7` | feat(share): share chat messages via export and public snapshot links |
| `c33445b` | docs(spec): document chat share contracts and selection-row gotchas |

### Status

[OK] **Completed**


## Session 56: Chat share phase 2: visibility, QR, system share, ZIP and image-card exports
<!-- trellis-session: v=2 fp=499262619106b48b -->

**Date**: 2026-12-02
**Task**: Chat share phase 2: visibility, QR, system share, ZIP and image-card exports
**Branch**: `feat/chat-share`

### Summary

Brainstormed phase 2 of chat-share-epic: scope narrowed to QR, system share sheet, instance-only visibility, ZIP and image-card exports; JSON import/fork split into 12-01-chat-share-p3; view counts/password/OG/PDF/translated shares dropped. Implemented with Sonnet sub-agents (server visibility + migration 0006, sign-in next return, local/demo rules, delivery layer, ZIP, image card, Android/macOS share bridges), checked by Opus. Check found and fixed: Mermaid blank in image card and phase-1 HTML export (Streamdown lazy render off-screen -> in-viewport ExportStage + Mermaid-aware settle), clipped code/table blocks, shrink-to-fit text re-wrapping in captures (width floors via onCloneNode; height relaxation reverted after it broke KaTeX), Android crash on write failure, useless 64 MiB caps. Android saves now go straight to Pictures/Pika Chat and Download/Pika Chat on Android 10+. ponytail-review applied (merged result dialogs, canViewShare, summaryColumns); inline toggle rejected by i18next lint. Verified with Playwright E2E (Chromium/Firefox), Electron ArrayBuffer bridge test, gradle build; macOS ShareMenu untested on device.

### Git Commits

| Hash | Message |
|------|---------|
| `450c77c` | feat(share): link visibility, QR codes, ZIP and image-card exports |
| `9bf0a22` | feat(native): system share sheet and direct save for exports |
| `a97ef54` | docs(spec): document chat share phase-2 contracts and export capture gotchas |
| `6b75b27` | chore(task): plan chat-share phase 2 and split out phase 3 |

### Status

[OK] **Completed**


## Session 57: Chat share phase 3: importable ZIP, import and fork
<!-- trellis-session: v=2 fp=fe2d9c09462d7bf3 -->

**Date**: 2026-12-02
**Task**: Chat share phase 3: importable ZIP, import and fork
**Branch**: `feat/chat-share`

### Summary

Brainstormed phase 3 (researched 9 comparable apps; decisions D1-D6: conversation.json inside the phase-2 ZIP, user-chosen target assistant, signed-in fork with sign-in return, stored attachment-omitted placeholder, own-format single-conversation import only, all-or-nothing file handling). Implemented with Sonnet (fork/import routes, one all-or-nothing write service copying files under the actor, snapshot id = group key, DemoEntry next), checked with Opus (8 fixes incl. post-commit cleanup scope and long-title ZIP regression), ponytail simplification (-35 lines). lint/typecheck/test (1869)/build green. Browser manual checks still pending.

### Git Commits

| Hash | Message |
|------|---------|
| `69885ec` | feat(share): importable ZIP export, conversation import and share fork |
| `c8bc245` | docs(spec): document chat share phase-3 import and fork contracts |
| `e18a928` | chore(task): plan and implement chat-share phase 3 |

### Status

[OK] **Completed**


## Session 58: Keep the composer usable while a reply generates
<!-- trellis-session: v=2 fp=cf0d1ca770644d72 -->

**Date**: 2026-12-03
**Task**: Keep the composer usable while a reply generates
**Branch**: `main`

### Summary

Planned a one-message queue for sends during generation, then narrowed scope at the user's request to typing only. The composer's text, attachments, quote and settings pickers stay usable during a turn; sending still waits (Stop stays, Enter does not send). A model picked mid-turn is saved as the assistant default. A new topic's first send keeps the composer locked until data-topic, because its draft key retires then. Implemented by a Sonnet sub-agent and checked by an Opus sub-agent, which strengthened the tests. A ponytail review then trimmed 33 redundant test lines. Updated spec frontend/chat-attachments.md. Known gaps, not fixed: quoting or 'edit this image' during the roughly 1s new-topic lock still writes under the retiring draft key (behavior that existed before this change); restored attachments after a failed send can exceed the 5-file cap; no test covers saving the model default during a turn.

### Git Commits

| Hash | Message |
|------|---------|
| `5f279eb` | feat(chat): keep the composer usable while a reply generates |

### Status

[OK] **Completed**


## Session 59: P3 minor fixes for the full-project review
<!-- trellis-session: v=2 fp=528bd392f32c2215 -->

**Date**: 2026-12-06
**Task**: P3 minor fixes for the full-project review
**Branch**: `fix/review-bug-fixes`

### Summary

Re-verified all 17 P3 review items (ZIP '?' was already sanitized; '#' and unbalanced parens were the real breakage; admin list hid new users once guests passed 100) and recorded them as Deliverable 4 (D4.1-D4.17). User decisions: admin users list pages 50 newest-first with a demo-only 'show guests' toggle; share-file presigned GETs last 5 min with a 60 s redirect cache. Implemented by three parallel Sonnet implement agents (UI / chat / backend+desktop), checked by an Opus check agent (fixed an empty-last-page pager bug and a vitest glob that never collected src/hooks/**/*.test.tsx; added regression tests for everything except D4.9 post-claim DB fault and D4.17 Electron). Specs updated across 13 files. A ponytail-review pass removed markLastAssistant, replaced the guest-purge keyset cursor with a failed-id exclusion, and dropped a dead theme-store guard (~-50 lines); the chat-pool regen-count clamp was kept (discardChat + re-acquire can otherwise drive it to -1). Final: typecheck/lint clean, 1952/1952 tests, desktop typecheck + 10/10 tests. Remaining deferred item: Android per-server cookie isolation.

### Git Commits

| Hash | Message |
|------|---------|
| `785284d` | fix(search): fold case for non-ASCII letters in global search |
| `b5d0a22` | fix(generation): admit duplicate retries, close turns that fail after claim, stop a deleted user's turns |
| `a249070` | fix(demo): page the admin user list and keep the guest purge moving |
| `d1161dc` | fix(share): shorten share presigned links and encode ZIP file links |
| `6c6d71a` | fix(ui): shared theme preference, reorder from the response, TOTP spaces, role label, IME Escape |
| `0ba01cd` | fix(chat): mark the live answer on a failed reconnect, count regenerations, keep resuming entries |
| `29a2eab` | fix(native): clear the desktop nav state only on a committed navigation |
| `61c624e` | docs(spec): record P3 fix contracts |

### Status

[OK] **Completed**


## Session 60: Second full-project review: 18 fixes
<!-- trellis-session: v=2 fp=64ff8bbb56ac3dfb -->

**Date**: 2026-12-12
**Task**: Second full-project review: 18 fixes
**Branch**: `fix/review-round-2`

### Summary

Ran a second full-project bug review (six parallel area reviews, every finding re-verified by reading code) and confirmed 18 defects; corrected one review claim (Next fills a missing x-forwarded-for with the socket address, so direct exposure has per-client buckets; D2.1 downgraded to P2). Planned task 12-11-review-round-2-fixes with user decisions: CLIENT_IP_HEADER in every mode, kept out of README/.env.example; step-start for new turns only; Docker push waits for every build; reasoning timer survives topic switches only; PDF bound option A. PDF research (prototypes under memory caps after an earlier agent took the machine down via tmpfs): pdf.js decodes Flate through native DecompressionStream and /Contents arrays in parallel, so per-stream caps, raw pre-scans and worker resourceLimits all fail; chose a pnpm patch on unpdf 1.9.1 debiting one process-global 100 MiB budget in both decode paths, serialized sequential extraction stopping at MAX_EXTRACTED_CHARS (measured no slower; long PDFs faster). Implemented by four parallel Sonnet agents, checked by Opus (fixed D3.6 reconnect via the shell, D3.4 long-suffix names, early budget stop), ponytail pass (-11 lines). Specs updated in 16 files. Final: typecheck/lint clean, 1997/1997 tests, desktop typecheck + 10/10, pnpm build standalone. Not verified at runtime: Docker build, D2.3 on device, D3.6 in Electron, D2.4 until next tag. Patch file is ~790 KB (whole minified line); kept pnpm patch by user choice.

### Git Commits

| Hash | Message |
|------|---------|
| `2965f7c` | fix(files): bound PDF extraction with a decoded-size budget |
| `4de61c1` | fix(files): refuse non-ZIP office files and hold deletes while a POST policy is live |
| `ff5c940` | fix(docker): default attachment storage to the data volume |
| `90822f2` | fix(ai): persist step boundaries, share the catalog fetch, cap translation output |
| `f2a4bf9` | fix(demo): drop the uncounted title POST and rate-limit on CLIENT_IP_HEADER in every mode |
| `62df5be` | fix(chat): skip temporary topics with an active turn in the idle purge |
| `9392b3b` | fix(chat): keep the reasoning timer across a remount |
| `22fd3a8` | fix(ui): keep the top safe-area at md and wider, one preference save at a time |
| `1ae4df6` | fix(share): code-point-safe ZIP names and host-sized native titles |
| `30701e3` | fix(native): per-user desktop temp dirs and local mode after a failed update |
| `28b22eb` | ci(release): push the image only with a matching version and every build |
| `16cea25` | docs(spec): record round-2 review fix contracts |

### Status

[OK] **Completed**


## Session 61: FTS5 indexed message search
<!-- trellis-session: v=2 fp=00941cd3b1c2735d -->

**Date**: 2026-12-13
**Task**: FTS5 indexed message search
**Branch**: `feat/fts5-message-search`

### Summary

全局消息搜索从 json_each + casefold 线性扫描（10 万条约 1.9s、阻塞事件循环）改为 FTS5 索引。调研原生分词扩展（wangfenjin/simple：无 musl 构建、glibc 门槛、非 CJK 大小写折叠错误；Signal tokenizer 为 AGPL）后否决，改用内置 unicode61 + JS 侧 CJK 单字切分（search_index_text UDF）。迁移 0009：contentless FTS5 表按 chat_messages.rowid 关联，insert/update-of-parts/delete 三触发器同步并在启动时回填。查询两段式：FTS 短语召回候选（created_at desc）→ 50 条一块用 searchableText 精确 casefold 子串校验至 20 条。决定：D1 非 CJK 按词首匹配 + 精确校验；D2 纯符号查询无消息结果；D3 删除 db:migrate（drizzle-kit 连接无 UDF）；D4 性能目标放宽至约 160ms（95% 命中常见词约 108ms、单字母约 138-158ms，无命中 0.5ms）。check（Opus）修复 NUL 致 500、重写 20 条上限测试、候选查询改 owner topic 子查询；真实库副本试迁移 4-7ms、62/62 行入索引。ponytail-review 删去分块内 Map 重排。spec 更新 search.md / database-guidelines.md（含表重建需重建触发器与索引）。2036 tests 全绿。

### Git Commits

| Hash | Message |
|------|---------|
| `ba317a1` | feat(search): answer message search from an FTS5 index |
| `5dcdd4a` | docs(spec): record the FTS5 message search contract and its migration constraints |

### Status

[OK] **Completed**


## Session 62: 长对话性能优化：尾部窗口、行 memo、content-visibility
<!-- trellis-session: v=2 fp=eb08ee979c247ed2 -->

**Date**: 2026-12-14
**Task**: 长对话性能优化：尾部窗口、行 memo、content-visibility
**Branch**: `main`

### Summary

实测长对话卡点（生产构建 + 独立库 + Playwright/CDP）：桌面约 200 轮、移动约 50 轮开始卡，根因为全量挂载、DOM 体积、每次更新 O(N) React 工作、sidebar :has() 失效。实现 R1–R12：尾部 40 条窗口+上滚自动加载、跳转先同步挂载目标、MessageRow memo、草稿订阅移入 Composer、可用性改走 context、content-visibility、Markdown 插件首帧就绪、Shiki 空闲高亮、Intl 缓存。400 轮桌面切换 3.2s→0.45s、滚动 p95 50→17ms、流式占用 90%→24%；移动切换 10.7s→约 1s。Sonnet 实现、Opus check（修复回到最新被跳转校正拉回的 bug）、ponytail 精简约 80 行。遗留：键盘滚动（PageUp/方向键/Ctrl+F）不解除跟随锁定的原有问题，建议另开任务。

### Git Commits

| Hash | Message |
|------|---------|
| `a4a6877` | feat(chat): keep long conversations smooth to open, scroll, stream and type |
| `ed1e895` | docs(spec): record the tail window, content-visibility rows and message-row memo contracts |

### Status

[OK] **Completed**


## Session 63: 键盘/查找滚动解除跟随锁定，预留空白按距离收缩
<!-- trellis-session: v=2 fp=f442488973004c7a -->

**Date**: 2026-12-14
**Task**: 键盘/查找滚动解除跟随锁定，预留空白按距离收缩
**Branch**: `main`

### Summary

修复长对话中键盘上滚被拉回底部：PageUp/方向键/Home/Ctrl+F/焦点移动只产生 scroll 事件，原先只有滚轮/触摸/滚动条能解除跟随锁定，下一次内容增高（content-visibility 行首次渲染、高亮等）即拉回底部（400 轮话题 PageUp 第 6/14/23 次复现，Home 直接弹回）。handleScroll 改为向上且离底 >1px 即解锁（距离在收缩预留前测量）；超高消息的发送定位会向上落位，发送 effect 写入后同步 prevScrollTopRef。顺带修复键盘收缩预留只按一半速度（Chromium 键盘平滑滚动在 scroll 事件之后步进，被 ResizeObserver 的 prevScrollTopRef 同步吞掉），改为按离底距离收缩。ponytail 精简：删除滚轮/触摸/滚动条各自的解锁（含触摸方向追踪），只保留回到最新/跳转校正的接管；两个滚动条单测换成向上滚解锁/贴底截断不解锁，已做变异验证。生产构建真实浏览器验证：键盘空闲与流式 9 次、查找替身、焦点、触摸滑动与 1px 慢拖、滚动条拖动、超高消息、键盘与滚轮收缩、手机软键盘开合、原有 9 项滚动检查全部通过；lint/typecheck/2054 测试通过。遗留（用户决定暂不修）：打开正在生成回复的话题，回复结束时该行加上 content-visibility 且无记忆高度，强制布局按 400px 占位截断 scrollTop，视图上跳约 1987px 并停住；HEAD 对比构建表现相同，属上一任务遗留；修法为最后一条消息不加 content-visibility。验证脚本在 ~/.cache/pika-perf/tools（chk-fix/chk-gesture/chk-reserve-resize/dbg-overlap）。

### Git Commits

| Hash | Message |
|------|---------|
| `7fed158` | fix(chat): keyboard and find-in-page scrolling no longer snap back to the bottom |
| `da1f66e` | docs(spec): release follow mode on any upward scroll and drain the reserve by distance |

### Status

[OK] **Completed**


## Session 64: 助手级长期记忆一期：对话历史检索与显式记忆
<!-- trellis-session: v=2 fp=68f710fea59f087c -->

**Date**: 2026-12-14
**Task**: 助手级长期记忆一期：对话历史检索与显式记忆
**Branch**: `main`

### Summary

完成四阶段规划及一期实现：按助手保存记忆开关，支持历史检索、来源定位、显式记忆增删改、24 小时撤销及侧栏管理。验证临时对话隔离、断线恢复、分享与导出、旧版回退及真实模型用例，修正记忆更新误拒；主动检索效果仍因模型而异。完成 ponytail-review 精简与独立复核，14 个验收场景、lint、typecheck 和 2,151 项测试均通过。

### Git Commits

| Hash | Message |
|------|---------|
| `163772b` | feat(chat): add assistant-scoped memory and conversation history retrieval |
| `a1994d4` | docs(trellis): record assistant memory roadmap and phase one verification |

### Status

[OK] **Completed**


## Session 65: 助手级长期记忆二期：助手知识库与多关键词搜索
<!-- trellis-session: v=2 fp=da8b67ccf3a88112 -->

**Date**: 2026-12-15
**Task**: 助手级长期记忆二期：助手知识库与多关键词搜索
**Branch**: `main`

### Summary

支持按助手直接上传资料或从普通附件显式入库，独立提取最多 50 万字符，超限整份拒绝。复用 SQLite FTS5，统一站内、历史和知识库的多关键词与精确短语搜索；知识库命中不跨页或章节拼接，合并重复来源卡片并保留原文定位。临时对话按话题授权，私有工具原文不进入后续历史或分享。修复存储删除失败后文件从列表和配额中消失的问题。lint、typecheck 和 2,212 项测试通过；本地并发验证 48 轮均能正常停答并保存，用户反馈真实模型三道原题复测 3/3 正确。真机触控全流程、跨设备交互及真实模型调用轨迹未独立核验。

### Git Commits

| Hash | Message |
|------|---------|
| `7378b6f` | feat(chat): add assistant knowledge bases and multi-keyword search |
| `3445157` | docs(trellis): document assistant knowledge and phase two verification |

### Status

[OK] **Completed**


## Session 66: 助手级长期记忆三期：日常对话中的主动记忆
<!-- trellis-session: v=2 fp=334e85ba2fe78323 -->

**Date**: 2026-12-15
**Task**: 助手级长期记忆三期：日常对话中的主动记忆
**Branch**: `main`

### Summary

由当前对话模型按需保存稳定偏好和非敏感长期事实，不另发后台提取请求。依据用户原话校验更新，保留适用范围，拦截高置信重复；通过助手记忆修订号阻止旧请求在删除或撤销后重新写入。主动变更卡片默认折叠，可追溯并在 24 小时内撤销。优化历史检索时机，在历史和知识库卡片展示搜索词，分享和导出不附带搜索词。lint、typecheck、差异检查及 2,340 项测试通过；用户反馈真实模型用例 2、7、10 通过。未做全量真实模型准确率、用量和延迟对照。

### Git Commits

| Hash | Message |
|------|---------|
| `038c242` | feat(chat): add proactive assistant memory and display search queries |
| `f5ec8be` | docs(trellis): document proactive assistant memory and phase three design |

### Status

[OK] **Completed**


## Session 67: 助手级长期记忆四期：检索质量评估与增强决策
<!-- trellis-session: v=2 fp=0425212852cb4020 -->

**Date**: 2026-12-15
**Task**: 助手级长期记忆四期：检索质量评估与增强决策
**Branch**: `main`

### Summary

用 24 道虚构题复核历史与知识库检索，完成 48 次真实模型首轮作答和 14 次失败复测。20 道有答案题中，Luna 首轮有据答全 14 道，Terra 答全 20 道。Luna 的 6 道漏答均复现未触发检索或查询条件过多、查空后停止。保留 FTS5，优先验证工具触发、缩词与拆查引导，暂不引入向量检索。隔离检查和全量 2340 例测试通过。未改产品代码，总任务待跨期验收。

### Git Commits

| Hash | Message |
|------|---------|
| `8ccb807` | docs(trellis): evaluate assistant memory retrieval quality and recommend retaining FTS5 |

### Status

[OK] **Completed**


## Session 68: 助手级长期记忆五期：检索策略优化与效果验证
<!-- trellis-session: v=2 fp=34040e9e9dadcaea -->

**Date**: 2026-12-16
**Task**: 助手级长期记忆五期：检索策略优化与效果验证
**Branch**: `main`

### Summary

提示词调整仅稳定找回一道历史题，查空线索未证实能稳定找回关键漏题。两轮均增加 token 消耗，已撤回，保留原版 FTS5，暂停专项优化。回退后 24 题离线回放、2,340 项测试、lint 和类型检查通过。总任务待跨期验收。

### Git Commits

| Hash | Message |
|------|---------|
| `a61358d` | docs(trellis): evaluate assistant memory retrieval optimizations and retain baseline |

### Status

[OK] **Completed**


## Session 69: 助手级长期记忆：跨期验收与总任务归档
<!-- trellis-session: v=2 fp=c8c9f075521bf3e6 -->

**Date**: 2026-12-16
**Task**: 助手级长期记忆：跨期验收与总任务归档
**Branch**: `main`

### Summary

双客户端 4 次开关同步及 9/9 个回环请求通过。真实模型 6 次作答（17 个请求、19,825 token）：Luna 主动保存偏好，删除来源后 Terra 换话题沿用，并答对历史决定与资料条款。四个反例通过 3 个；H02 只查知识库而漏查历史，未编造数值。未发现交付阻塞，保留原版 FTS5，暂停专项优化。独立复核、lint、类型和文档校验通过；未修改产品代码。

### Git Commits

| Hash | Message |
|------|---------|
| `eaff35e` | docs(trellis): complete cross-phase acceptance for assistant memory |

### Status

[OK] **Completed**


## Session 70: Demo 访客本地供应商直连与默认模型设置
<!-- trellis-session: v=2 fp=0c905b46e2c2b04a -->

**Date**: 2026-12-17
**Task**: Demo 访客本地供应商直连与默认模型设置
**Branch**: `main`

### Summary

支持浏览器保存并直连模型和搜索供应商，开放四项默认偏好。站点按消息版本保留模型名，直连调用不扣对应站点额度。验收覆盖搜索混用、停止与断开、附件隔离、记忆、知识库和生图。全量测试 2359 项通过，最终精简后 331 项定向测试通过。

### Git Commits

| Hash | Message |
|------|---------|
| `834aea2` | feat(demo): support browser-direct model and search providers for guests |
| `c2936fb` | docs(trellis): document demo browser-direct providers and acceptance results |

### Status

[OK] **Completed**


## Session 71: Assistant memory: compact aliases and model distillation
<!-- trellis-session: v=2 fp=56886bd5998f7863 -->

**Date**: 2026-12-18
**Task**: Assistant memory: compact aliases and model distillation
**Branch**: `feat/memory-distillation`

### Summary

Reviewed the assistant memory system for prompt, category and injection improvements. Shipped R5 (compact m1/m2 alias injection, 4,000-char cap measured on the alias form, usage display in MemoryManager) and the memory-distillation task: model-led fact distillation with server-side write authorization (explicit vs proactive by original text regardless of tool name, delete only on direct non-question requests, sensitive-content and concrete-value checks on each candidate), stable system prompt and tool definitions across phrasing and steps for prompt caching, failure cards only for server-confirmed explicit requests, and error-body redaction limited to memory/retrieval context. Two ponytail-review passes applied; the unknown-alias pre-check was kept because tests pin it as a silent pre-authorization failure. Full suite 2,351 passed before the final simplifications; targeted 267 passed after. Branch feat/memory-distillation is not yet merged or pushed.

### Git Commits

| Hash | Message |
|------|---------|
| `c048ae4` | feat(memory): inject compact memory aliases and show usage in the manager |
| `65a9cad` | feat(memory): let the model distill memories under server-side authorization |
| `f3711e5` | docs(trellis): document memory distillation contracts and evaluation |

### Status

[OK] **Completed**


## Session 72: Skills 与远程 MCP 规划及扩展工具基础
<!-- trellis-session: v=2 fp=99118413dfb39511 -->

**Date**: 2026-12-19
**Task**: Skills 与远程 MCP 规划及扩展工具基础
**Branch**: `main`

### Summary

完成 Skills 与远程 MCP 父子任务规划，交付共享工具循环、动态发现预算、兼容回退和私有卡片投影。预扣失败不强制回答，保留 Claude 思考签名，每步只保留最后一个消息缓存断点；明确执行器结构化错误契约。全量 2,383 项测试、类型检查和 lint 通过。Skills 与 MCP 客户端仍处于规划阶段。

### Git Commits

| Hash | Message |
|------|---------|
| `5860e49` | docs(trellis): plan assistant skills and remote MCP support |
| `1cae1cd` | feat(chat): add shared extension tool loop and private tool cards |

### Status

[OK] **Completed**


## Session 73: 助手 Skills：在线编辑、本轮选择、ZIP 导入与按需读取资料
<!-- trellis-session: v=2 fp=b10c9ea2d3a71d17 -->

**Date**: 2026-12-19
**Task**: 助手 Skills：在线编辑、本轮选择、ZIP 导入与按需读取资料
**Branch**: `main`

### Summary

完成 Skills 2A、2B：支持在线管理、按助手绑定、本轮指定、Agent Skills ZIP 预览与事务导入。资料仅限本轮已加载技能的清单，读取时复查绑定，私有卡片不进入回放、分享或导出。全量 2,465 项测试、类型检查、Lint、桌面与触屏模拟通过；gpt-6.1-terra 周报验证仅按需读取模板。已同步规范与联调样例，GitHub 分页、详情及邮件工具授权留待 MCP 联调。

### Git Commits

| Hash | Message |
|------|---------|
| `208e751` | feat(chat): add assistant skills with on-demand loading and per-turn selection |
| `b0f9c07` | docs(trellis): document assistant skills contracts and 2A acceptance results |
| `0ac9ae9` | feat(skills): add ZIP import and on-demand resource loading |
| `1d4c0d8` | docs(trellis): record Skills 2B design and acceptance results |
| `9a78791` | docs(spec): document skill archive import and resource access contracts |

### Status

[OK] **Completed**


## Session 74: 远程 MCP：按助手授权、按需发现与调用
<!-- trellis-session: v=2 fp=5ced28bacec8f54d -->

**Date**: 2026-12-19
**Task**: 远程 MCP：按助手授权、按需发现与调用
**Branch**: `main`

### Summary

完成 Streamable HTTP 服务管理、凭证加密、助手逐项授权、按需发现与执行、只读重生成及私有调用卡片。验证撤权、写入响应丢失、重复派发防护和预算超限回执；同步规范，精简父子任务研究材料。类型检查、Lint、全量测试（242 文件 / 2,509 例）、本地协议回环与桌面及模拟触屏验收通过。真实模型行为、供应商兼容性与费用、Skills + MCP 综合验收和生产构建留给父任务。

### Git Commits

| Hash | Message |
|------|---------|
| `01614d7` | feat(mcp): add remote servers, assistant grants and deferred tool execution |
| `72e02bb` | docs(trellis): document MCP contracts and streamline task research |

### Status

[OK] **Completed**


## Session 75: Skills 与远程 MCP：真实模型联调和父任务验收
<!-- trellis-session: v=2 fp=43fbfe9224d6a75f -->

**Date**: 2026-12-20
**Task**: Skills 与远程 MCP：真实模型联调和父任务验收
**Branch**: `main`

### Summary

完成 A1–A12 综合验收：8 项通过，A7、A8 接受分层验证。A4 周报链路通过，Terra 未主动查询详情，撤回无明确收益的通用补查提示；A12 三种格式协议回环通过，真实联调仅覆盖 OpenAI 兼容。保留写入结果未知时请用户核对的提示，补测派发后 HTTP 401/403 明确拒绝不重发且同轮其他服务可用。类型检查、Lint、全量测试（242 文件 / 2,511 例）、standalone 生产构建与浏览器、Edge 依赖检查通过。

### Git Commits

| Hash | Message |
|------|---------|
| `7deb7ac` | fix(mcp): prompt users to verify unconfirmed writes before retrying |
| `c9aca22` | docs(trellis): record Skills and MCP acceptance results and Terra retest |

### Status

[OK] **Completed**


## Session 76: 生成日志降噪与 MCP 结构化错误诊断
<!-- trellis-session: v=2 fp=945bb950e017e2df -->

**Date**: 2026-12-20
**Task**: 生成日志降噪与 MCP 结构化错误诊断
**Branch**: `main`

### Summary

去除重复生成日志，关联模型、Skills 与 MCP 故障，隔离远端错误原文；私有卡片与本轮模型共享安全诊断码。修正生产错误名和多层 cause 系统码提取，同步规范。精简后通过 45 项定向测试、218 组等价性对比及 8 组 SDK 本地回环验证。

### Git Commits

| Hash | Message |
|------|---------|
| `c8f9a0f` | feat(chat): reduce generation log noise and add structured tool diagnostics |
| `d59c3eb` | docs(trellis): document generation logging and MCP failure diagnostics |

### Status

[OK] **Completed**
