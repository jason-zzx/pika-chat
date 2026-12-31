<p align="center">
  <img src="src/app/icon.svg" width="96" height="96" alt="Pika Chat logo" />
</p>

<h1 align="center">Pika Chat</h1>

<p align="center">
  <strong>专为速度、隐私与完全自主掌控打造的现代化开源自托管多模态 AI 聊天工作台。</strong>
</p>

<p align="center">
  <a href="README.md">English</a> •
  <a href="README.zh-CN.md">简体中文</a> •
  <a href="https://pika-demo.jasonzzx.com">在线体验</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-61dafb?logo=react" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?logo=tailwindcss" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Drizzle_ORM-SQLite-c5f74f?logo=drizzle" alt="Drizzle ORM" />
  <img src="https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker" alt="Docker Ready" />
</p>

---

**Pika Chat** 是一款注重隐私的自托管多模态 AI 聊天工作台，面向个人与团队。接入你自己的模型服务商，支持生图与修图、带引用的联网搜索、多格式文件解析，并为每个助手配置长期记忆、知识库、可复用技能与远程 MCP 工具，兼顾桌面与移动端体验。

<p align="center">
  <img src="docs/screenshots/chat-conversation.png" alt="Pika Chat 对话界面：富 Markdown、LaTeX 数学公式与代码高亮渲染" />
</p>

---

## 在线体验

无需注册账号，直接在浏览器中体验 Pika Chat：**[https://pika-demo.jasonzzx.com](https://pika-demo.jasonzzx.com)** 

- 一键以访客身份试用已配置模型与联网搜索（受每日额度限制）。
- 数据仅限当前浏览器会话，7 天无活动后自动清理（请勿输入敏感信息）。

---

## 界面预览

| 🎨 AI 图片生成与编辑 | 🌈 主题与字号 |
|:---:|:---:|
| ![对话中的 AI 图片生成](docs/screenshots/image-generation.png) | ![设置中的主题预设与对话字号](docs/screenshots/settings-themes.png) |

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/mobile-chat.png" width="300" alt="Pika Chat Android 应用的对话页" /></td>
    <td align="center"><img src="docs/screenshots/mobile-hub.png" width="300" alt="Pika Chat Android 应用的话题列表：助手、收藏与最近话题" /></td>
  </tr>
  <tr>
    <td align="center"><sub>📱 Android 应用：对话页，模型、附件与工具触手可及</sub></td>
    <td align="center"><sub>🗂️ Android 应用：原生构建的助手、收藏与话题集中页</sub></td>
  </tr>
</table>

---

## 核心功能

### 💬 对话与工作流
- **后台生成与断点恢复**：回复在服务端运行，刷新、关闭标签页或退出登录后仍可接续输出；生成期间也可继续输入、编辑或切换版本。
- **斜杠命令**：输入 `/` 快速新建话题（`/new`）、压缩上下文（`/compact`）或为本轮指定单个技能。
- **分享、导出与导入**：将所选消息导出为 Markdown、HTML、ZIP 或 PNG 图片卡片，发布只读快照链接，并可将 ZIP 或分享导入/复制到助手中。
- **HTML 与 SVG 预览**：在聊天旁的隔离面板中查看完整 HTML 和 SVG 代码块的运行效果，并可重新运行、复制或下载。
- **版本、临时对话与草稿**：支持编辑重发与分支重生成（不截断后续对话）、退出或闲置 24 小时后自动删除的**临时对话**，以及按话题保存的未发送草稿。
- **引用、搜索与统计**：划词**引用**并跳转原文，支持**聊天地图**、`Ctrl+K` 全文搜索、长对话自动压缩、8 种语言翻译与 TPS/TTFT/缓存命中统计。

### 🧠 助手、记忆与扩展
- **长期记忆**：从日常对话或按要求保存偏好与长期事实，并按需检索历史对话；每次变更均在对话中展示，可撤销、编辑或删除。
- **知识库**：一次添加文档，即可在任意话题中按需检索，并标注页码、幻灯片、工作表或标题来源。
- **技能**：在**设置 → 技能与 MCP** 创建可复用流程与模板（支持 ZIP 导入、原地更新、编辑资源与导出），也可在对话中用内置的 `skill-creator` 起草并**存为技能**；按需自动调用或用 `/` 为本轮指定。
- **远程 MCP 服务**：支持 Web、桌面端与 Android 端的 OAuth 授权及自动续期；按助手授予工具，写入类及未标记工具每次调用前需确认并展示完整参数。
- **按助手控制**：在输入框**工具**菜单中开关记忆、知识库、联网搜索、技能与 MCP 工具，从侧边栏顶部切换助手，并可配置温度、Top P 与上下文消息上限。

### 🎨 多模态、生图与联网搜索
- **文件解析与回退**：上传即解析 PDF、DOCX、XLSX、PPTX、EPUB 及音视频；纯文本模型自动回退为提取文本，支持 Gemini 与 Anthropic Files API。
- **AI 生图与修图**：支持 OpenAI `gpt-image`、Gemini、Seedream 与万相 / Qwen-Image，可直接引用已有附件进行编辑。
- **联网搜索**：接入 Brave、Tavily、Exa、Firecrawl 多搜索源与回退链，支持网页抓取与行内引用。

### 🔐 服务商、存储与权限
- **多服务商支持**：兼容主流厂商及 OpenAI 格式网关，支持 `/v1/models` 同步、AES-256-GCM 密钥加密及共享/私有配置隔离。
- **SQLite 与 S3 存储**：开箱即用内置 SQLite 与本地磁盘，或切换至 S3 兼容存储（AWS S3、MinIO、R2、RustFS）并支持客户端直传（`S3_DIRECT_ACCESS=1`）。
- **权限、2FA 与配额**：内置 `Super Admin` / `Admin` / `Member` 角色、TOTP 两步验证、全站/单用户存储配额及孤儿文件清理。
- **主题与客户端**：8 套明暗预设、4 档对话字号、中英双语界面、可安装 PWA，并提供两个桌面端（一个带免配置本地模式，一个小巧、只连接远程服务器）与 Android 8.0+ 客户端。

---

## 快速开始

### 方案 1：Docker Compose（`docker-compose.yml`，推荐）

内置 SQLite（`/data/files/pika-chat.db`）与本地磁盘存储（可选外部 S3），启动时自动执行迁移。

```bash
git clone https://github.com/jason-zzx/pika-chat.git && cd pika-chat
cp .env.example .env
# 用 openssl rand -base64 48 生成两个 32 位以上密钥，
# 填入 .env 中的 CREDENTIAL_ENCRYPTION_SECRET 与 BETTER_AUTH_SECRET
docker compose up -d
```

打开 **`http://localhost:3000/setup`** 创建首位管理员账号。

### 方案 2：Docker Compose + RustFS（`docker-compose.rustfs.yml`）

内置 RustFS 作为 S3 兼容对象存储，沿用上述 `.env` 配置：

```bash
docker compose -f docker-compose.rustfs.yml up -d
```

随后访问 **`http://localhost:3000/setup`**。

### 方案 3：本地开发

需使用 **Node.js 24.15.0+**（推荐 24.x，或 26+）及 [`package.json`](./package.json) 锁定的 **pnpm** 版本（启用 Corepack 会自动选择）。

```bash
git clone https://github.com/jason-zzx/pika-chat.git && cd pika-chat
pnpm install
cp .env.example .env
# 保留 DATABASE_PATH=.data/pika-chat.db，填入两个随机密钥
pnpm dev
```

迁移会在启动时自动执行，打开 **`http://localhost:3000/setup`** 完成初始化。

---

## 数据、备份与升级

所有数据保存在 `/data/files`（Docker 卷名 `pika-chat_files_prod_data`）：`pika-chat.db`（及 `-wal` / `-shm`）与本地附件；S3 附件保存在存储桶中。**请一并备份 `CREDENTIAL_ENCRYPTION_SECRET`**，否则无法解密已存 API Key。

### 数据备份

- **停机备份**（使用 RustFS 时加 `-f docker-compose.rustfs.yml`）：
  ```bash
  docker compose stop app
  docker run --rm -v pika-chat_files_prod_data:/data -v "$PWD":/backup alpine tar czf /backup/pika-chat-data.tgz -C /data .
  docker compose start app
  ```
- **在线备份**：在挂载了数据卷的宿主机或其他容器执行 `sqlite3 /data/files/pika-chat.db ".backup <目标文件>"`（应用镜像不含 `sqlite3`），再备份附件。运行中只复制 `pika-chat.db` 可能漏掉 `-wal` 中的最新写入。

### 从 PostgreSQL 升级

v1.0.0 前使用 PostgreSQL。首次启动 v1.0.0+ 会自动导入 SQLite：

1. 保持原 compose 文件和 `.env` 不变，拉取新镜像并重启（`docker compose -f <原文件> pull && docker compose -f <原文件> up -d`）。
2. 导入完成后再切换到 `docker-compose.yml`（或 `docker-compose.rustfs.yml`），执行 `docker compose up -d --remove-orphans`。确认无误前保留原 PostgreSQL 数据卷。

> **请勿在导入前切换 compose 文件。** 新文件不再包含 PostgreSQL，直接启动会建出空库；如误操作，停止应用并删除 `pika-chat.db*`，再用原文件重启。

---

## Android 应用

Android 客户端要求 Android 8.0 或更高版本，用于连接一个或多个已部署的 Pika Chat 服务器。助手、话题、搜索和大部分设置采用原生 Material 3 界面，配色跟随你的主题，回复在后台完成时会发送通知。应用不内置服务端，需连接远程服务器使用。

- **安装**：前往 [GitHub Releases](https://github.com/jason-zzx/pika-chat/releases) 下载适合手机的 APK 并安装。绝大多数手机选择 `Pika-Chat-<版本>-arm64-v8a.apk`；`Pika-Chat-<版本>-armeabi-v7a.apk` 用于较旧的 32 位手机。
- **更新**：直接覆盖安装新的 APK，服务器列表和登录状态都会保留。请先升级服务器：应用无法连接 1.3.0 及更早版本的服务器。
- **多服务器切换**：可添加多个 Pika Chat 服务器并随时切换，各服务器登录会话相互独立。

在 Android 17 及以上版本中，连接局域网服务器时请允许访问**附近的设备**。连接公网服务器不需要此权限。

开发 Android 应用：见 [`native/mobile/README.md`](native/mobile/README.md)。

---

## 桌面应用

桌面端有两个应用，都支持 Windows、macOS 与 Linux，都能连接远程服务器，并提供系统托盘、通知和全局显示/隐藏快捷键。两者数据相互独立，可以同时安装。

| | Pika Chat | Pika Chat Remote |
|---|---|---|
| **适合** | 在本机运行 Pika Chat，也可以连接服务器 | 只连接已有的服务器 |
| **下载大小** | 40–80 MB，AppImage 约 165 MB | 2–3 MB，AppImage 约 95 MB |
| **文件名** | `pika-chat-<版本>-…` | `pika-chat-remote-<版本>-…` |
| **Windows**（x64） | 安装程序 | 安装程序 |
| **macOS** 14 或更新版本（Apple 芯片、Intel） | dmg | dmg |
| **Linux**（x64） | deb、rpm、AppImage | deb、rpm、AppImage |

- **下载**：两者都在 [GitHub Releases](https://github.com/jason-zzx/pika-chat/releases)。
- **本地模式（“此电脑”）**：仅 Pika Chat 提供。首次启动选择“在此电脑上使用”即可在本机免配置运行。数据保存在 `Pika Chat/local` 文件夹，位于 `%APPDATA%`（Windows）、`~/Library/Application Support`（macOS）或 `~/.config`（Linux）。
- **连接远程服务器**：可随时添加并切换多个远程服务器，各服务器登录会话相互独立。
- **Windows**：安装包未签名，出现 SmartScreen 提示时点击“更多信息” → “仍要运行”。
- **macOS**：应用未签名，拖入“应用程序”后执行一次 `xattr -dr com.apple.quarantine "/Applications/Pika Chat.app"`；Pika Chat Remote 则换成 `Pika Chat Remote.app`。
- **Linux**：deb 适用于 Ubuntu 22.04、Debian 12 或更新版本，rpm 适用于 Fedora。GNOME 需安装 AppIndicator 扩展才能显示托盘图标；没有托盘时，再次启动应用即可显示窗口。Wayland 上的全局快捷键需要桌面环境支持（GNOME 48 或更新版本）。
- **AppImage**：自带浏览器引擎，因此也能在其他发行版上运行；其余安装包使用系统的浏览器引擎。它在 Wayland 上没有全局快捷键，也不能在应用内播放 mp4 和 m4a，点击文件名可用其他播放器打开。
- **代理**：两个应用在 Windows 和 macOS 上都不支持自动配置脚本（PAC）和 SOCKS 代理。

开发桌面应用（`native/` 下为独立的 pnpm 工作区；需要安装 [Rust 和 Tauri 依赖的系统库](https://tauri.app/start/prerequisites/)）：

```bash
pnpm -C native install --frozen-lockfile
pnpm -C native -r typecheck && pnpm -C native -r test

# Pika Chat，内含服务端（需要上文的 .env 和 nodejs.org 的官方 Node.js）
DOCKER_BUILD=1 DATABASE_PATH=:memory: pnpm build
node native/desktop/scripts/build-server.mjs
pnpm -C native/desktop start        # 运行
pnpm -C native/desktop dist         # 打包

# Pika Chat Remote
pnpm -C native/desktop start:remote # 运行
pnpm -C native/desktop dist:remote  # 打包
```

在 Fedora 上，打包到 AppImage 这一步会报错，此时 deb 和 rpm 已经打好。

---

## 环境变量配置说明

Pika Chat 通过根目录 `.env` 文件或容器环境进行配置：

| 变量名称 | 是否必填 | 默认值 | 说明 |
|---|:---:|:---:|---|
| `DATABASE_PATH` | **是** | `/data/files/pika-chat.db`（Docker） | SQLite 文件路径（`.env.example` 为 `.data/pika-chat.db`，临时运行可用 `:memory:`）。 |
| `CREDENTIAL_ENCRYPTION_SECRET` | **是** | — | API Key 的 AES-256-GCM 加密密钥（至少 32 字符），**切勿丢失**。 |
| `BETTER_AUTH_SECRET` | **是** | — | 会话令牌签名密钥（至少 32 字符）。 |
| `APP_URL` | 否 | `http://localhost:3000` | 公网访问地址（反向代理部署建议显式设置）。 |
| `APP_TRUSTED_ORIGINS` | 否 | — | 额外受信任来源（逗号分隔，如局域网或自定义域名）。 |
| `FILE_STORAGE_DIR` | 否 | `.data/files` | 未启用 S3 时的本地附件目录。 |
| `FILE_UPLOAD_MAX_MB` | 否 | `20` | 单文件大小上限（MiB，`1`–`100`）。 |
| `S3_BUCKET` | 否 | — | 配置后切换至 S3 兼容存储，缺失时自动建桶。 |
| `S3_ENDPOINT` | 否 | 官方 AWS | 自定义 S3 端点（非 AWS 自动使用 Path-Style）。 |
| `S3_REGION` | 否 | `us-east-1` | S3 区域。 |
| `S3_ACCESS_KEY_ID` | 使用 S3 时必填 | — | S3 Access Key ID。 |
| `S3_SECRET_ACCESS_KEY` | 使用 S3 时必填 | — | S3 Secret Access Key。 |
| `S3_DIRECT_ACCESS` | 否 | 关闭 | `1`/`true` 开启预签名直传直链（需配合 `S3_BUCKET`）。 |
| `PIKA_IMAGE` | 否 | `ghcr.io/jason-zzx/pika-chat:latest` | Docker 镜像地址与标签覆盖。 |

**小内存主机**：要在 512 MB 内存中运行 Pika Chat，请在 compose 文件的 `app` 服务中添加 `mem_limit: 512m`，并在其 `environment` 中添加空的 `NODE_OPTIONS=`。镜像内置的值适用于不限内存的容器；清空后，Node.js 会根据你设置的上限自行调整。另外请调低 `FILE_UPLOAD_MAX_MB`，因为一条消息附带几张大图就可能占用超过 512 MB。

---

## 存储架构拓扑

```
                                  +-----------------------+
                                  |    本地磁盘物理存储   |
                                  |  (FILE_STORAGE_DIR)   |
                                  +-----------^-----------+
                                              |
+----------+          文件上传 / 下载         | (默认模式)
|  客户端  | <=========================> [ 应用服务器 ]
+----+-----+                                  |
     |                                        | (当配置 S3_BUCKET 时)
     | (当启用 S3_DIRECT_ACCESS=1 时)          v
     |                             +----------------------+
     +---------------------------> | S3 兼容对象存储服务  |
         短期预签名 POST / GET 直传 | AWS S3 / MinIO /     |
                                   | RustFS / Cloudflare  |
                                   +----------------------+
```

- **本地磁盘**：附件按内容哈希存放在 `FILE_STORAGE_DIR`，Docker 部署请挂载数据卷持久化。
- **S3 存储**：配置 `S3_BUCKET` 后自动切换至 S3（首次访问自动建桶）。
- **直传直链（`S3_DIRECT_ACCESS=1`）**：浏览器通过预签名 URL 直连 S3，请在存储桶 CORS 中允许应用域名发起 `POST`：
  ```json
  [
    {
      "AllowedHeaders": ["*"],
      "AllowedMethods": ["POST", "GET", "HEAD"],
      "AllowedOrigins": ["https://your-chat-domain.com"],
      "ExposeHeaders": ["ETag"]
    }
  ]
  ```

---

## 技术选型

- **全栈框架**：[Next.js 16](https://nextjs.org/)（App Router 架构，支持 Standalone 独立输出）
- **前端交互与 UI**：[React 19](https://react.dev/)、[Base UI](https://base-ui.com/)、[Tailwind CSS v4](https://tailwindcss.com/)、[Lucide React](https://lucide.dev/)
- **模型与扩展**：[Vercel AI SDK](https://sdk.vercel.ai/)（`ai`、`@ai-sdk/openai-compatible`、`@ai-sdk/anthropic`、`@ai-sdk/google`、`@ai-sdk/mcp`）
- **数据库与持久化**：[SQLite](https://www.sqlite.org/)（[better-sqlite3](https://github.com/WiseLibs/better-sqlite3)）、[Drizzle ORM](https://orm.drizzle.team/)
- **身份认证体系**：[Better Auth](https://better-auth.com/)（内置 TOTP 两步验证）
- **富文本与公式解析**：[Streamdown](https://github.com/streamdown/streamdown)、KaTeX 数学公式、Mermaid 图表、`@streamdown/cjk`、`@streamdown/code`、`@streamdown/math`、`@streamdown/mermaid`
- **文档提取工具集**：`unpdf` (PDF)、`mammoth` (DOCX)、`saxes` + `xlsx` (Excel)、`saxes` (PPTX)、`node-html-markdown` (EPUB)
- **导出与分享**：`jszip`、`modern-screenshot`、`qrcode`
- **对象存储适配**：`@aws-sdk/client-s3`、`@aws-sdk/s3-presigned-post`、`@aws-sdk/s3-request-presigner`
- **国际化引擎**：[next-intl](https://next-intl.dev/)
- **桌面与移动客户端**：[Tauri 2](https://tauri.app/)（桌面端）、[Expo SDK 58](https://expo.dev/)（Android）
- **测试框架**：[Vitest](https://vitest.dev/)、React Testing Library、`:memory:` SQLite 集成测试套件

---

## 开发与验证规范

每次代码提交前，需通过以下质量门禁：

```bash
# 代码风格校验与静态扫描
pnpm lint

# TypeScript 严格类型检查
pnpm typecheck

# 单元测试与集成测试全量验证
pnpm test
```

数据库结构演进管理：
```bash
# 根据 Drizzle Schema 变动自动生成 SQL 迁移脚本（应用启动时自动执行待应用的迁移）
pnpm db:generate
```

---

## 开源协议

本项目采用 MIT 许可证开源。
