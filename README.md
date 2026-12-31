<p align="center">
  <img src="src/app/icon.svg" width="96" height="96" alt="Pika Chat logo" />
</p>

<h1 align="center">Pika Chat</h1>

<p align="center">
  <strong>A modern, self-hosted, multimodal AI chat workspace built for speed, privacy, and control.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> •
  <a href="README.zh-CN.md">简体中文</a> •
  <a href="https://pika-demo.jasonzzx.com">Live Demo</a>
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

**Pika Chat** is a privacy-first, self-hosted AI chat platform for individuals and teams. Connect your own LLM providers, generate and edit images, search the web with citations, parse multimodal files, and equip each assistant with long-term memory, a knowledge base, reusable skills, and remote MCP tools — all in a responsive interface for desktop and mobile.

<p align="center">
  <img src="docs/screenshots/chat-conversation.png" alt="Pika Chat conversation with rich Markdown, LaTeX math, and syntax-highlighted code" />
</p>

---

## Live Demo

Try Pika Chat directly in your browser without creating an account: **[https://pika-demo.jasonzzx.com](https://pika-demo.jasonzzx.com)** 

- One-click guest access to preconfigured models and web search with daily quotas.
- Data is scoped to your browser session and purged after 7 days of inactivity (avoid sensitive info).

---

## Screenshots

| 🎨 AI Image Generation & Editing | 🌈 Themes & Text Size |
|:---:|:---:|
| ![AI image generation in a chat conversation](docs/screenshots/image-generation.png) | ![Theme presets and chat text size in settings](docs/screenshots/settings-themes.png) |

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/mobile-chat.png" width="300" alt="A conversation in the Pika Chat Android app" /></td>
    <td align="center"><img src="docs/screenshots/mobile-hub.png" width="300" alt="Topic list in the Pika Chat Android app with assistants, favorites, and recent topics" /></td>
  </tr>
  <tr>
    <td align="center"><sub>📱 Android app: chat with models, attachments, and tools at hand</sub></td>
    <td align="center"><sub>🗂️ Android app: a native hub for assistants, favorites, and topics</sub></td>
  </tr>
</table>

---

## Features

### 💬 Chat & Workflow
- **Background Generation & Resume**: Replies run server-side and survive refreshes, tab closes, and sign-outs — keep drafting, editing, or switching versions while streaming.
- **Slash Commands**: Type `/` to start a new topic (`/new`), compress context (`/compact`), or pick a skill for the current turn.
- **Share, Export & Import**: Export selected messages as Markdown, HTML, ZIP, or PNG cards; publish read-only links; import ZIPs or fork shares into an assistant.
- **HTML & SVG Preview**: Open finished HTML and SVG code blocks in an isolated panel beside the chat, then run them again, copy, or download.
- **Versions, Temp Chats & Drafts**: Edit messages or regenerate replies as switchable versions, start auto-deleting **Temporary** chats, and keep unsent drafts per topic.
- **Quote, Search & Stats**: Quote excerpts and jump to source, browse turns with **Chat map**, search across history (`Ctrl+K`), auto-compress long contexts, translate into 8 languages, and inspect TPS/TTFT/cache hits.

### 🧠 Assistants, Memory & Extensions
- **Long-Term Memory**: Remembers preferences and facts from chat (or on request) and searches past conversations; every change is shown inline and can be undone, edited, or forgotten.
- **Knowledge Base**: Attach documents once and search them across topics with page, slide, sheet, or heading citations.
- **Skills**: Create reusable workflows and templates in **Settings → Skills & MCP** (with ZIP import, in-place updates, resource editing, and export), or draft them in chat with the built-in `skill-creator` and **Save as skill**, for automatic or `/` per-turn use.
- **Remote MCP Servers**: Connect remote MCP servers with optional OAuth sign-in and auto-refresh across Web, Desktop, and Android; grant tools per assistant and require approval for write or unmarked calls with full arguments shown first.
- **Per-Assistant Controls**: Toggle memory, knowledge base, web search, skills, and MCP tools from the composer's **Tools** menu, switch assistants from the sidebar header, and set optional temperature, Top P, or context limits.

### 🎨 Multimodal, Image & Search
- **File Parsing & Replay**: Parse PDF, DOCX, XLSX, PPTX, EPUB, text, image, audio, and video uploads, falling back to extracted text on text-only models, with Gemini and Anthropic Files API support.
- **Image Generation & Editing**: Generate and edit images via OpenAI `gpt-image`, Gemini, Seedream, and Wan / Qwen-Image, reusing chat attachments as references.
- **Web Search**: Multi-provider search and page fetching (`Brave`, `Tavily`, `Exa`, `Firecrawl`) with fallback chains and inline citations.

### 🔐 Providers, Storage & Access
- **Multi-Provider Support**: Connect OpenAI, Anthropic, Gemini, Ollama, OpenRouter, DeepSeek, or any OpenAI-compatible gateway; sync models from `/v1/models`, encrypt keys with AES-256-GCM, and isolate shared vs. personal configs.
- **SQLite & S3 Storage**: Runs on embedded SQLite and local disk out of the box, or switches to S3-compatible storage (AWS S3, MinIO, R2, RustFS) with optional direct uploads (`S3_DIRECT_ACCESS=1`).
- **Access Control & Quotas**: `Super Admin`, `Admin`, and `Member` roles, TOTP 2FA, and per-user/global storage quotas with orphan cleanup.
- **Themes & Clients**: 8 light/dark presets, 4 text sizes, English & Simplified Chinese UI, installable PWA, two Desktop apps (one with a zero-setup local mode, one small and remote-only), and Android 8.0+ apps.

---

## Quick Start

### Option 1: Docker Compose (`docker-compose.yml`, Recommended)

Runs with embedded SQLite (`/data/files/pika-chat.db`) and local disk storage (or optional S3). Migrations run automatically on boot.

```bash
git clone https://github.com/jason-zzx/pika-chat.git && cd pika-chat
cp .env.example .env
# Generate two 32+ char secrets with: openssl rand -base64 48
# Set CREDENTIAL_ENCRYPTION_SECRET and BETTER_AUTH_SECRET in .env
docker compose up -d
```

Open **`http://localhost:3000/setup`** to create the first admin account.

### Option 2: Docker Compose with RustFS (`docker-compose.rustfs.yml`)

Bundles RustFS for S3-compatible attachment storage. Using the same `.env` above:

```bash
docker compose -f docker-compose.rustfs.yml up -d
```

Then open **`http://localhost:3000/setup`**.

### Option 3: Local Development

Requires **Node.js 24.15.0+** (24.x recommended, or 26+) and the **pnpm** version pinned in [`package.json`](./package.json) (Corepack selects it automatically).

```bash
git clone https://github.com/jason-zzx/pika-chat.git && cd pika-chat
pnpm install
cp .env.example .env
# Keep DATABASE_PATH=.data/pika-chat.db and set CREDENTIAL_ENCRYPTION_SECRET / BETTER_AUTH_SECRET
pnpm dev
```

Migrations run automatically on startup. Open **`http://localhost:3000/setup`** to finish setup.

---

## Data, Backups & Upgrades

All data lives in `/data/files` (Docker volume `pika-chat_files_prod_data`): `pika-chat.db` (plus `-wal` / `-shm`) and local attachments. S3 attachments live in your bucket. **Back up `CREDENTIAL_ENCRYPTION_SECRET` too** — without it, saved API keys cannot be decrypted.

### Backups

- **Stopped** (add `-f docker-compose.rustfs.yml` if using RustFS):
  ```bash
  docker compose stop app
  docker run --rm -v pika-chat_files_prod_data:/data -v "$PWD":/backup alpine tar czf /backup/pika-chat-data.tgz -C /data .
  docker compose start app
  ```
- **Running**: run `sqlite3 /data/files/pika-chat.db ".backup <target-file>"` from a host or container mounting the volume (the app image omits `sqlite3`), then copy attachments. Copying only `pika-chat.db` live can miss writes still in `-wal`.

### Upgrading from PostgreSQL

Pre-v1.0.0 instances used PostgreSQL. On first boot, v1.0.0+ imports your data into SQLite automatically:

1. Keep your old compose file and `.env`, pull the new image, and restart (`docker compose -f <old-file> pull && docker compose -f <old-file> up -d`).
2. After import completes, switch to `docker-compose.yml` (or `docker-compose.rustfs.yml`) and run `docker compose up -d --remove-orphans`. Keep the old PostgreSQL volume until verified.

> **Do not switch compose files before importing.** The new files omit PostgreSQL and would start an empty database; if that happens, stop the app, delete `pika-chat.db*`, and restart with the old compose file.

---

## Android App

An Android 8.0+ app for connecting to one or more deployed Pika Chat servers, with native Material 3 screens for assistants, topics, search, and most settings, colors that follow your theme, and notifications for replies that finish in the background. There is no on-device server; use a remote one.

- **Install**: download the APK for your phone from [GitHub Releases](https://github.com/jason-zzx/pika-chat/releases) and install it. Almost every phone needs `Pika-Chat-<version>-arm64-v8a.apk`; `Pika-Chat-<version>-armeabi-v7a.apk` is for old 32-bit phones.
- **Update**: install the new APK over the old app to keep your servers and sign-ins. Update your servers first: the app does not connect to servers of version 1.3.0 or older.
- **Multi-Server**: add and switch between multiple Pika Chat servers anytime, each with its own sign-in session.

On Android 17 and later, allow **Nearby devices** when connecting to a local network server. Public servers do not require this permission.

Developing the Android app: see [`native/mobile/README.md`](native/mobile/README.md).

---

## Desktop App

There are two desktop apps for Windows, macOS, and Linux. Both connect to remote Pika Chat servers and have a system tray, notifications, and a global show/hide hotkey. They keep separate data and can be installed side by side.

| | Pika Chat | Pika Chat Remote |
|---|---|---|
| **Choose it to** | Run Pika Chat on this computer, with or without servers | Only use servers you already have |
| **Download** | 40–80 MB, AppImage about 165 MB | 2–3 MB, AppImage about 95 MB |
| **Files** | `pika-chat-<version>-…` | `pika-chat-remote-<version>-…` |
| **Windows** (x64) | Installer | Installer |
| **macOS** 14 or later (Apple silicon, Intel) | dmg | dmg |
| **Linux** (x64) | deb, rpm, AppImage | deb, rpm, AppImage |

- **Download** both from [GitHub Releases](https://github.com/jason-zzx/pika-chat/releases).
- **Local Mode ("This computer")**, Pika Chat only: choose "Use on this computer" on first launch to run Pika Chat privately on your device with zero setup. Data is stored in the folder `Pika Chat/local` under `%APPDATA%` (Windows), `~/Library/Application Support` (macOS), or `~/.config` (Linux).
- **Remote Servers**: connect to and switch between one or more remote Pika Chat servers anytime, each with an isolated sign-in session.
- **Windows**: builds are unsigned; on the SmartScreen dialog choose "More info" → "Run anyway".
- **macOS**: builds are unsigned; after moving the app to Applications run `xattr -dr com.apple.quarantine "/Applications/Pika Chat.app"` once, or the same with `Pika Chat Remote.app`.
- **Linux**: use the deb on Ubuntu 22.04, Debian 12, or later, and the rpm on Fedora. GNOME needs the AppIndicator extension for the tray icon. Without a tray, relaunching the app shows the window. The global hotkey on Wayland needs a desktop that offers it (GNOME 48 or later).
- **AppImage**: runs on other distributions as well, because it brings its own browser engine; the other packages use the system's. It has no global hotkey on Wayland and does not play mp4 and m4a files inside the app; click the file name to open them in another player.
- **Proxies**: the apps do not support automatic proxy configuration (PAC) scripts or SOCKS proxies on Windows and macOS.

Developing the desktop apps (separate pnpm workspace under `native/`; needs [Rust and the libraries for Tauri](https://tauri.app/start/prerequisites/)):

```bash
pnpm -C native install --frozen-lockfile
pnpm -C native -r typecheck && pnpm -C native -r test

# Pika Chat, which includes the server (needs the .env from above and an official Node.js build from nodejs.org)
DOCKER_BUILD=1 DATABASE_PATH=:memory: pnpm build
node native/desktop/scripts/build-server.mjs
pnpm -C native/desktop start        # run it
pnpm -C native/desktop dist         # build its packages

# Pika Chat Remote
pnpm -C native/desktop start:remote # run it
pnpm -C native/desktop dist:remote  # build its packages
```

On Fedora, building the packages ends with an error at the AppImage. The deb and rpm are ready by then.

---

## Configuration Reference

Configure Pika Chat through environment variables in your `.env` file or deployment container environment:

| Variable | Required | Default | Description |
|---|:---:|:---:|---|
| `DATABASE_PATH` | **Yes** | `/data/files/pika-chat.db` (Docker) | SQLite database file path (`.data/pika-chat.db` in `.env.example`, or `:memory:`). |
| `CREDENTIAL_ENCRYPTION_SECRET` | **Yes** | — | Min 32-char secret for AES-256-GCM encryption of API keys. **Do not lose.** |
| `BETTER_AUTH_SECRET` | **Yes** | — | Min 32-char secret for signing session tokens. |
| `APP_URL` | No | `http://localhost:3000` | Public base URL (recommended behind reverse proxies). |
| `APP_TRUSTED_ORIGINS` | No | — | Extra comma-separated trusted origins (e.g. LAN or custom domains). |
| `FILE_STORAGE_DIR` | No | `.data/files` | Local directory for uploaded attachments when S3 is unset. |
| `FILE_UPLOAD_MAX_MB` | No | `20` | Max attachment size in MiB (`1`–`100`). |
| `S3_BUCKET` | No | — | Enables S3-compatible storage; bucket is auto-created if missing. |
| `S3_ENDPOINT` | No | official AWS | Custom S3 endpoint (non-AWS hosts use path-style addressing). |
| `S3_REGION` | No | `us-east-1` | S3 region. |
| `S3_ACCESS_KEY_ID` | If S3 set | — | S3 access key ID. |
| `S3_SECRET_ACCESS_KEY` | If S3 set | — | S3 secret access key. |
| `S3_DIRECT_ACCESS` | No | off | `1`/`true` enables direct browser presigned POST/GET (requires `S3_BUCKET`). |
| `PIKA_IMAGE` | No | `ghcr.io/jason-zzx/pika-chat:latest` | Docker image tag override. |

**Small hosts**: to run Pika Chat in 512 MB, add `mem_limit: 512m` to the `app` service in the compose file and an empty `NODE_OPTIONS=` to its `environment`. The value built into the image is meant for containers without a limit; without it, Node.js adapts to the limit you set. Also lower `FILE_UPLOAD_MAX_MB`, because a few large images in one message can need more than 512 MB on their own.

---

## Storage Architecture

```
                                  +-----------------------+
                                  |  Local Disk Storage   |
                                  |  (FILE_STORAGE_DIR)   |
                                  +-----------^-----------+
                                              |
+----------+      Upload / Download           | (default)
|  Client  | <=========================> [ App Server ]
+----+-----+                                  |
     |                                        | (if S3_BUCKET set)
     | (if S3_DIRECT_ACCESS=1)                v
     |                             +----------------------+
     +---------------------------> | S3-Compatible Store  |
        Direct Presigned POST/GET  | AWS S3 / MinIO /     |
                                   | RustFS / R2          |
                                   +----------------------+
```

- **Local disk**: Content-addressed files under `FILE_STORAGE_DIR`; persist via volume in Docker.
- **S3**: Set `S3_BUCKET` to store attachments in S3 (auto-created on first access).
- **Direct S3 (`S3_DIRECT_ACCESS=1`)**: Browsers upload/download via presigned URLs. Allow `POST` from your app origin in bucket CORS:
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

## Tech Stack

- **Framework**: [Next.js 16](https://nextjs.org/) (App Router, Standalone output)
- **UI Library**: [React 19](https://react.dev/), [Base UI](https://base-ui.com/), [Tailwind CSS v4](https://tailwindcss.com/), [Lucide React](https://lucide.dev/)
- **AI & Extensions**: [Vercel AI SDK](https://sdk.vercel.ai/) (`ai`, `@ai-sdk/openai-compatible`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/mcp`)
- **Database & ORM**: [SQLite](https://www.sqlite.org/) ([better-sqlite3](https://github.com/WiseLibs/better-sqlite3)), [Drizzle ORM](https://orm.drizzle.team/)
- **Authentication**: [Better Auth](https://better-auth.com/) with TOTP Two-Factor Authentication
- **Content & Markdown**: [Streamdown](https://github.com/streamdown/streamdown), KaTeX, Mermaid, `@streamdown/cjk`, `@streamdown/code`, `@streamdown/math`, `@streamdown/mermaid`
- **Document Extractors**: `unpdf` (PDF), `mammoth` (DOCX), `saxes` + `xlsx` (Excel), `saxes` (PPTX), `node-html-markdown` (EPUB)
- **Export & Sharing**: `jszip`, `modern-screenshot`, `qrcode`
- **Object Storage**: `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/s3-request-presigner`
- **Internationalization**: [next-intl](https://next-intl.dev/)
- **Native Clients**: [Tauri 2](https://tauri.app/) (desktop), [Expo SDK 58](https://expo.dev/) (Android)
- **Testing**: [Vitest](https://vitest.dev/), React Testing Library, `:memory:` SQLite integration test harness

---

## Development & Verification

Before submitting code, ensure all quality gates pass:

```bash
# Code style and linting
pnpm lint

# TypeScript static type check
pnpm typecheck

# Full unit and integration test suite
pnpm test
```

Database schema migrations:
```bash
# Generate new migration files from Drizzle schema changes
# (pending migrations are applied when the app starts)
pnpm db:generate
```

---

## License

This project is licensed under the MIT License.
