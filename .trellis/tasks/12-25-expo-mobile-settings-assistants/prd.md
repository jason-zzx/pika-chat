# P4 · Expo 移动端设置中心、助手编辑、原生记忆/知识库与嵌入页

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> UI 规格权威文档：[ui-spec.md](../12-25-expo-mobile/research/ui-spec.md)
> 前置依赖：P3（[12-25-expo-mobile-capabilities](../archive/2026-12/12-25-expo-mobile-capabilities/prd.md)）

## Goal

首先禁止 Expo App 连接演示站（服务端 `GET /api/health` 返回 `demo` 标识、客户端连接与添加/编辑服拦截并提示使用浏览器、清理 P2 已有的访客/Demo 代码）；随后完成全部设置与助手管理原生页面（设置中心、5 个原生二级页、助手编辑/全部助手、**原生助手记忆与知识库管理**），并打通剩余 5 个复杂设置页的临时嵌入 WebView 容器（含服务商详情页内返回、聊天内 `/settings/*` 链接承接）及三端 `invalidate` 缓存失效同步。

## Requirements

0. **禁止连接演示站与清理已有访客代码**：
   - 服务端 `src/server/services/health.service.ts` 的 `checkHealth()` 返回体增加 `demo: isDemoMode()`（保留 `mobileApi`，不以省略 `mobileApi` 变相拦截）。
   - App 端 `ServerHealth` 解析 `demo`，在添加/编辑服务器（`ServerFormScreen`）与连接服务器（`connectToServer`）两处拦截 `health.demo === true`，复用现有 `incompatible` 界面结构展示「这是演示站，请用浏览器访问」文案（不显示「需要升级服务端」，允许切换或删除服务器）。
   - 同步清理 P2 在 `native/mobile-expo/` 中遗留的访客与 Demo 用量代码（App 内不再包含访客逻辑；网页端与服务端演示站逻辑保持不变，手机浏览器仍可访问；演示模式不对外公开，不写入 README、`.env.example` 与 changelog，实施时仅同步 `.trellis/spec/backend/demo-mode.md` 与 `.trellis/spec/guides/native-expo.md`）。
1. **原生设置中心与 5 个原生二级页（[ui-spec.md §4.5](../12-25-expo-mobile/research/ui-spec.md#45-原生设置中心与二级页)）**：
   - 设置主菜单：按角色动态过滤（`用户` 仅管理员可见），展示摘要值。
   - **通用**：外观模式 3 段式 SegmentedButton、8 色卡主题网格（`默认` 标注系统取色）、聊天字号滑块与实时预览（仅存 Cookie 与网页共享）、界面语言切换（原生 JS、Kotlin 与网页同步，本地未设置时优先沿用已有 `NEXT_LOCALE` Cookie）、移动端专属开关（通知开关接通 P3、清除网页缓存仅清 `webView.clearCache(true)`）；偏好写入后发送单一 `refresh` 事件（触发网页 `router.refresh()`）实时同步双端。
   - **默认模型**：4 槽位（聊天/标题/压缩/翻译）对接 `/api/account/model-preferences`，复用 P2 紧凑单行原生模型选择 Sheet（含 11 厂商图标），支持「自动」与「全部重置」（加载与保存期间禁用全部选择器），保存后广播 `invalidate(["preferences"])`。
   - **账户**：修改密码表单 + TOTP 2FA 状态、开启（二维码/密钥复制/验证码/恢复码）与关闭。
   - **我的分享**：列表、复制链接、调用 P3 原生分享管线（在 P4 为 `PikaWebViewModule` 补暴露 `shareLink` JS 方法）、公开/仅站内切换、撤销二次确认。
   - **关于**：Pika 品牌头、客户端版本与服务端版本展示、复制版本信息、手动检查 GitHub Release 更新。
2. **助手管理（[ui-spec.md §4.6](../12-25-expo-mobile/research/ui-spec.md#46-助手管理全部助手编辑原生记忆与原生知识库)）**：
   - 全部助手列表、新建/编辑助手表单（Emoji 选择、名称、系统提示词、默认模型、折叠高级参数：Temperature / Top-P / 上下文条数）与删除确认（并在导航页接入 `+` / 全部助手及助手操作 Sheet 的完整菜单项）。
   - **导入对话 ZIP**：从助手操作 Sheet 通过 `expo-file-system` 选择 `.zip` 导出包，原生层直接读取并流式上传 `POST /api/assistants/[id]/topics/import`（multipart `conversation` + `files`，不设读取超时），导入成功后刷新话题列表，用户仍停在导航页或「全部助手」页时自动跳转至新导入话题，否则仅提示「导入成功」。
3. **原生助手记忆管理（对齐 [MemoryManager.tsx](../../../src/components/assistant/MemoryManager.tsx)）**：
   - 对接 `GET /api/assistants/[id]/memories`、`PATCH /api/assistants/[id]/memories/[memoryId]`、`DELETE /api/assistants/[id]/memories/[memoryId]`；展示字符占用百分比进度条与满额提示；支持带 `version` 乐观并发的编辑与删除确认。
   - **来源消息直跳**：点击记忆来源先重校验该记忆与 `messageId` 仍有效，有效则关闭页面并直接驱动常驻聊天 WebView 跳转至 `/assistant/[aid]/[tid]?m=<groupId>&v=<messageId>` 并滑回聊天页。
4. **原生助手知识库管理（对齐 [KnowledgeManager.tsx](../../../src/components/assistant/KnowledgeManager.tsx) 与 [files.ts](../../../src/lib/api/files.ts)）**：
   - 对接 `GET`/`POST`/`DELETE /api/assistants/[id]/knowledge` 与 `GET /api/files/limits`；展示文件名、大小、时间、`coverage` 警告、上传/解析进度与错误提示。
   - **文档上传**：复用 `expo-file-system` 选择与 multipart 上传（客户端校验文件大小并拦截图片/音视频，其余文档类型交由服务端校验），完整支持两路：
     - 服务端代理上传：`POST /api/files`（multipart `file`）；
     - S3 预签名 POST 直传：`POST /api/files/presign` → **`POST` `FormData` 至 `post.url`（先追加全部 `post.fields`，`file` 字段放最后）** → `POST /api/files/complete`（失败时尽力 `DELETE /api/files/<id>` 释放配额预留）；
     完成后调用 `POST /api/assistants/[id]/knowledge`。
   - **查看原文**：复用 P3 Kotlin 层 `PikaFileTransfer.open` 鉴权拉取（3xx 重定向去 Cookie）+ `FileProvider` `ACTION_VIEW` 管线（在 P4 为 `PikaWebViewModule` 补暴露 `openAuthenticatedFile` JS 方法）打开 `/api/assistants/[id]/knowledge/[docId]/file`。
5. **嵌入 WebView 设置页视觉走查与三端缓存失效同步（基于 P2 基础 `embed` 容器）**：
   - 复用 P2 已落地的 `60dp` 原生 `TopAppBar` + 临时 `role="embed"` WebView 容器，从设置主菜单接入：服务商（含服务商详情退回列表）、搜索、技能与 MCP、文件、管理员用户。
   - 补齐临时 `embed` WebView 卸载时（含正常返回、硬件返回与点通知离开）按路由映射向常驻 `chat` WebView 与原生 QueryCache 广播 `invalidate(domains)`（服务商 → `["models"]`、技能与 MCP → `["mcp","skills"]`、搜索 → `["search"]`、文件 → `["files"]`）；原生修改助手/记忆/知识库/偏好时亦广播对应域失效。
   - 逐页真机走查 5 个嵌入设置页，修补任何双顶栏、边距或卡片断层问题。

## Out of Scope

- 替换 `native/mobile` 与删除 Capacitor（归 P5）
- 在 Expo App 中连接或登录演示站（`DEMO_MODE` 仅面向浏览器）

## Acceptance Criteria

- [x] 添加演示站以及连接已保存的演示站均被拦截并展示「请用浏览器访问」提示页（不显示「需要升级服务端」），且可正常切换或删除服务器；P2 遗留的移动端访客与 Demo 用量代码已清理干净。
- [x] 设置主菜单、5 个原生二级页、助手编辑、原生记忆与原生知识库全部验收通过；系统返回严格符合 `细分设置（含服务商详情页内返回）→ 设置页 → 导航页 → 聊天页 → 退出回到桌面`。
- [ ] 在原生记忆页点来源链接能直接跳到常驻聊天页对应消息版本；原生知识库支持代理上传与 S3 POST 表单直传（`file` 放最后，单测覆盖两路及失败清理）并可调用 P3 打开原文。
- [ ] 在嵌入服务商/MCP/搜索/文件页修改配置后通过返回或点通知离开，聊天页与原生缓存即时刷新，且打开/关闭嵌入页绝不覆盖聊天页临时对话或生成状态、切后台不抛错；聊天页点 MCP 重新授权链接由原生容器打开而不带走常驻聊天页。
- [x] 5 个嵌入 WebView 设置页在浅/深色与 `default`（Material You）/ 预设主题下无双顶栏、无色差断层；Web（含 `pnpm check:themes`）与 Expo 全量 `lint`/`typecheck`/`test` 通过。

> 未勾选的 2 项主流程已通过，但仍有未测内容；实测范围与待测项见 [implement.md](implement.md) 第 4 节。
