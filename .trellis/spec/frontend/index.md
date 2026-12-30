# Frontend Development Guidelines

> Client-side conventions for pika-chat: React 19 in the Next.js App Router,
> Tailwind 4, shadcn/ui, TanStack Query, and Zustand.

---

## Status of this spec

**App shell landed (`08-31-app-shell`).** Source of the original decisions:
`.trellis/tasks/00-bootstrap-guidelines/research/tech-stack-decision.md`.

Divergences from the first draft of this spec:

- shadcn/ui CLI v4 defaulted to Base UI (`@base-ui/react`) rather than Radix.
  `components/ui/` remains generated territory; do not hand-edit those files,
  with recorded exceptions: the shared popup Positioners pass
  `positionMethod="fixed"` so portal popups cannot grow the document scroll
  area, the `dropdown-menu` Portal carries `relative z-50` so the modal menu's
  internal backdrop (no z-index of its own) stacks above z-indexed containers
  like the sidebar and mobile sheet instead of letting outside presses through, the `cursor-default` → `cursor-pointer` edits for pointer-cursor
  affordance ([Component Guidelines](./component-guidelines.md) "Popup
  positioning", "Cursor affordance"), string-only i18n edits swapping
  hardcoded copy for catalog lookups in `sidebar`, `dialog`, `sheet`, and
  `emoji-picker` ([i18n](./i18n.md)), safe-area padding/offsets in `sidebar`
  and `toast` ([Theming](./theming.md)), mobile-first sizing/spacing
  (`text-base md:text-sm`, row height/gap) in `sidebar`, `sheet`,
  `dropdown-menu`, and `select` (desktop `md:` values stay unchanged),
  popover-token styling without an arrow, `delay = 300` default, and
  `SharedTooltip` / `SharedTooltipHost` in `tooltip`, plus removing unused
  `SidebarRail` and wiring `SidebarTrigger` / collapsed rail `delay={0}` in
  `sidebar` ([Component Guidelines](./component-guidelines.md)), and dropping
  the wrapper's `has-data-[variant=inset]:bg-sidebar` in `sidebar`: a `:has()`
  rule on the element that wraps the whole app tree makes every DOM insertion
  re-run its invalidation check (the top style-invalidation cost while
  streaming into a long chat). `AppSidebarProvider` passes `bg-sidebar`
  instead; the app only uses the inset variant.
- AppShell lives at `components/layout/AppShell.tsx`; `(app)/layout.tsx` is the
  session guard that renders it.
- Administration is under `(app)/settings/`, not an `admin/` page route. The
  `/api/admin/*` endpoints are unrelated and stay where they are.

---

## Stack

| Concern | Choice |
|---|---|
| Framework | Next.js 16 App Router, React 19 |
| Styling | Tailwind CSS 4 (config in CSS, not `tailwind.config.js`) |
| Components | shadcn/ui primitives (Base UI under the hood as of CLI v4) |
| Server state | TanStack Query 5 |
| Client state | Zustand 5 |
| Chat streaming | `@ai-sdk/react` `useChat` |
| Validation | Zod, schemas shared with the server |

TanStack Query is not an arbitrary pick. It runs unchanged in React Native, so
the data layer survives into a future mobile client alongside the Route
Handlers it calls.

---

## Guidelines Index

| Guide | Description |
|-------|-------------|
| [Directory Structure](./directory-structure.md) | Where components, hooks, and stores go |
| [Component Guidelines](./component-guidelines.md) | Server/client boundary, composition, responsive layout, cursor affordance, modal backdrop stacking, sidebar topic rows (overlay actions, long press, full-title tooltip), sidebar assistant switcher (name and menu as one card), share selection rows (stable `MessageRow` tree), SVG click-target guard |
| [Assistant Memory & Knowledge](../backend/assistant-memory.md) | Composer switches, account-scoped caches, memory and document management, grouped source cards and exact-version navigation |
| [Remote MCP Tools](../backend/mcp-client.md) | Server editor and credential reuse, assistant tool selection, account-scoped caches, per-call approvals and private call previews |
| [Chat Scroll Behavior](./chat-scroll-behavior.md) | Message-list pin/reserve auto-scroll contracts |
| [Artifact Preview](./artifact-preview.md) | Running HTML and SVG code blocks: iframe isolation, which blocks get the button, the split and covering panel |
| [Chat Attachments](./chat-attachments.md) | Composer staging/upload state machine, chip warnings, attachment cards, the `FileUIPart` send contract, composer image-generation mode |
| [Hook Guidelines](./hook-guidelines.md) | Query hooks, `useChat`, custom hook rules |
| [i18n](./i18n.md) | Catalogs, locale cookie, server/client usage, switcher, error keys |
| [State Management](./state-management.md) | The Zustand / TanStack Query boundary |
| [Theming](./theming.md) | Token system, preset themes, DB-backed theme preference |
| [Type Safety](./type-safety.md) | Shared Zod contracts, inference, forbidden escapes |
| [Quality Guidelines](./quality-guidelines.md) | Lint, tests, accessibility, performance |
| [Native Shell](../guides/native-shell.md) | `window.pikaNative` is optional (native shells only); never assume it exists |

---

## Pre-Development Checklist

- [ ] Can this stay a Server Component? Only add `"use client"` when the
      component genuinely needs state, effects, or event handlers.
- [ ] Is this data server state or client state? Server state goes in TanStack
      Query, never copied into Zustand.
- [ ] Does the request/response type come from a shared Zod schema rather than
      a hand-written interface?
- [ ] Does this render correctly at both the mobile and desktop breakpoints?
      Both layouts are first-class, not one plus a patch.
- [ ] Is there a loading state, an empty state, and an error state? Chat UIs
      spend real time in all three.
- [ ] Is a shadcn/ui primitive already available instead of a new component?
- [ ] Does anything here assume a cookie session in a way a bearer-token client
      would break?

## Quality Check

- [ ] `pnpm lint` and `pnpm typecheck` pass.
- [ ] `pnpm test` passes.
- [ ] No `any`, no `!` assertion, no unchecked `as` added.
- [ ] `"use client"` sits at the narrowest component that needs it, not on a
      page or layout.
- [ ] No server state duplicated into a Zustand store.
- [ ] Verified at both breakpoints, including that the mobile navigation
      actually opens and closes.
- [ ] Interactive elements are keyboard reachable and labelled.
- [ ] No secret, API key, or admin-only data reached a client component's
      props.

---

**Language**: spec files are written in English.
