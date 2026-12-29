# Theming

> Token system, preset themes, and the DB-backed theme preference pipeline.
> Landed in `09-15-theme-presets`.

---

## Token system

Tailwind 4 theme tokens are CSS custom properties. The palettes live in
`src/app/theme-tokens.css` (imported by `src/app/globals.css`, whose
`@theme inline` block maps Tailwind colors onto `--background`,
`--foreground`, `--card`, `--primary`, `--muted`, `--accent`, `--border`,
`--ring`, `--success`, `--chart-*`, `--sidebar-*`, etc.). The baseline palettes
are the `:root` (light) and `.dark` blocks — both deliberately near-neutral.

`theme-tokens.css` is also imported by the native `shell-ui`
(`native/shell-ui/src/style.css`), which has no Tailwind: keep it plain CSS
(custom properties only, no `@apply` / `@theme` / Tailwind functions).

Two orthogonal switches on `<html>`:

- `dark` class → light vs dark within a palette family.
- `data-theme="<preset>"` → palette family. **The default preset writes no
  attribute**; tokens fall back to `:root` / `.dark`.

Preset themes are static CSS blocks after the baselines in `theme-tokens.css`:
`[data-theme="paper"]` redefines the full light token set,
`[data-theme="paper"].dark` the full dark set. No runtime color computation.

Rules for editing or adding presets:

- A preset block must declare **exactly the baseline token set** (radius
  tokens excepted). `pnpm check:themes` (`scripts/check-theme-tokens.mjs`)
  fails the build check otherwise — it derives the preset list by parsing
  `THEME_PRESETS` out of `src/lib/theme.ts`, so keep that array's simple
  one-string-per-line shape.
- The preset registry is `THEME_PRESETS` in `src/lib/theme.ts`; picker
  thumbnails mirror a few representative tokens per mode in
  `src/lib/theme-presets.ts` (`THEME_PRESET_PREVIEWS`) and are synced **by
  hand** — the check script does not cover them.
- `--destructive` and `--success` must stay distinguishable from the preset's
  accent (forest shifts `--success` hue for this reason). Body text contrast
  ≥ WCAG AA 4.5:1 in every palette.
- Transient emphasis (search-hit row flash, result `<mark>`) reuses the
  preset's own `--primary` at low alpha (`bg-primary/8`, `ring-primary/50`,
  `text-primary`) rather than introducing palette-external colors — every
  preset's primary is already its attention hue, so the emphasis stays
  theme-fitted without new tokens. The same applies to the selected row in a
  picker list (`ModelPicker`: `bg-primary/12`, hover `bg-primary/20`), the
  shimmer's bright band (`via-primary` in `chat/shimmer.ts`), and hovers on
  neutral floating buttons (scroll-to-latest, quote selection), which mix 15%
  `--primary` into their surface color.
- Presets must be recognizable on their large surfaces, not only on the small
  `--primary` touchpoints: `--sidebar` (the inset frame), `--background`,
  `--sidebar-accent` (selected row), `--sidebar-border` and `--bubble` (user
  message bubble) carry the preset hue at a chroma visibly above the neutral
  baseline. Light-mode sRGB caps chroma hard for blue/violet/rose at UI
  lightness (~0.02 at L 0.96, versus ~0.05 for green/cyan), so a new preset
  belongs on a hue with gamut room that no preset occupies yet (teal sits at
  205 for this reason). `--bubble` equals `--muted` in the neutral baselines.
- Mermaid's dark variables in `chat/Markdown.tsx` are hardcoded neutral-gray
  hex shared by all presets (khroma cannot parse oklch); shiki follows the
  `dark` class via Streamdown's `dark:` classes. Neither is per-preset —
  deliberate trade-off, not a gap.

## Icon color tiers

Icons signal theme and state through three tiers; pick by role, not taste:

| Tier | Class | Use for |
|---|---|---|
| Theme tint | `text-icon` on the `<svg>` | Persistent chrome actions: sidebar menu items (new assistant / topic, import, profile, settings nav), sidebar footer (mode, user, settings), topic-row hover actions, chat header actions (share, temporary chat, mobile new topic), scroll-to-latest |
| State | `text-primary` (+ wash) | Something is on or selected: `TOGGLE_ACTIVE_CLASS` in `chat/ComposerSelectTrigger.tsx` (explicit reasoning effort, composer tools, header temporary chat), favorited star, send and stop buttons |
| Neutral | inherited / `text-muted-foreground` | Structural controls (back, sidebar toggle, search glyph, group chevrons), toggles in their off state, composer toolbar icons (attach, tools, reasoning effort, chat map; a tinted icon beside a toggle reads as switched on), and icons repeated per message or block (message actions, code-block copy/download) |

The composer tools button lights up only for what the user opted into: web
search, any enabled MCP tool, any skill enabled for the assistant, or knowledge
access granted to a temporary chat. Memory and the assistant's knowledge base
are on by default, so counting them would leave it lit in every ordinary chat.

`text-icon` is not a token: `@theme inline` in `globals.css` derives it as
`color-mix(in oklab, var(--primary) 55%, var(--foreground))`, so every preset
gets it for free and the default preset stays near-black. Put the class on the
icon itself rather than on `components/ui/` primitives (generated territory),
and never use full `--primary` for chrome icons — that erases the state tier.

Brand marks keep fixed colors: vendor logos in `provider/vendor-icons/`, and
`PikaMark`, which draws the app icon's green field so its cream fur stays
legible on light surfaces.

## Header band

Below `md` only (`max-md:bg-sidebar max-md:border-sidebar-border`),
`InsetHeader` sits on the sidebar surface for mobile browsers and installed
PWAs: the sidebar is off-canvas there, so this band is what carries the preset.
From `md` up it stays the plain panel header — the visible sidebar frame already
carries the preset. Its actions hover with `bg-sidebar-accent` at every width.
Below `md`, `AppShell` gives `SidebarInset` its top safe-area inset as a
`--sidebar` border (`border-t-[length:env(safe-area-inset-top)]`) instead of
padding, so the band continues under an edge-to-edge status bar, as Android
apps up to 1.3.0 have it. Every mobile page opens with an `InsetHeader` (chat
views, and the settings layout's `md:hidden` one).

In the Expo Android app (`embedded` / `html[data-embed="mobile"]`), `InsetHeader`
instead uses a unified surface header (`min-h-15 bg-background border-b border-border/35`)
matching native `ScreenTopBar` (`60dp`) and `WorkspaceHub`, and `PikaWebView`
passes `topInsetColor={colors.surface}` on both `auth` and `chat`. That keeps
status bar, top bar, canvas, and bottom gesture bar on one seamless `surface`
plane across Hub, Chat, Settings, and Auth while leaving mobile browsers and
PWAs on `max-md:bg-sidebar`.

From `md` up the safe-area border cannot carry the inset:
`md:peer-data-[variant=inset]:border` (later and more specific) resets every
side to 1px, which put `InsetHeader` under the status bar on landscape phones
and tablets. There the floating inset's `m-2` top margin grows instead,
`md:peer-data-[variant=inset]:mt-[calc(env(safe-area-inset-top)+0.5rem)]`, so
the `--sidebar` wrapper fills the status-bar area like the sidebar panel's own
`pt-[env(safe-area-inset-top)]`. The desktop shell keeps
`md:group-data-[chrome=desktop]/sidebar-wrapper:mt-0!` (its inset is 0 and the
card sits flush under the titlebar).

## Preference persistence

Signed-in users: **the DB is the single source of truth** — `users.theme_mode`
(`light`/`dark`/`system`, default `system`) and `users.theme_preset` (default
`default`), read every request by the root layout via
`getUserThemePreference` and rendered into `dark` class + `data-theme`
server-side (no flash). Column values are re-validated on read
(`parseThemeMode`/`parseThemePreset` degrade unknown values to defaults).

The `pika_theme` cookie survives but is demoted to two roles:

1. Theme source for **anonymous pages** (sign-in etc., where there is no
   session).
2. The **resolved hint for `mode=system`** — the server cannot probe the OS
   preference, so the cookie's `resolved` segment decides the first paint.

Format is `mode:resolved:preset`; `parseThemeCookie` still accepts the legacy
two-segment form (preset → `default`). The desktop apps also read it (it must
stay non-httpOnly): their theme observer forwards `mode` / `preset` so the
server list mirrors the last connected server (see `../guides/native-shell.md`).
The native apps write it themselves only for a server that has none yet, so that
its sign-in page matches the app. Every local change rewrites the cookie
so anonymous pages stay consistent after sign-out.

Write path: `useUpdateThemePreference` (`src/hooks/`) over one module-level
zustand store (`useThemeStore`: `preference`, `confirmed`, `writing`) shared by
every control, so no control PATCHes a field another control just changed.
Each change applies optimistically via `persistTheme` (class +
`dataset.theme` + cookie). Writes are serialized: one loop sends `PATCH
/api/account/preferences` with the **full latest preference** (both fields
required; no partial patches) until it equals `confirmed`. A failure while a
newer value is pending is skipped; otherwise the store reverts to `confirmed`
(+ `persistTheme`) with a localized toast (`Errors.actions.updateTheme`).
`router.refresh()` runs once when the loop drains after a success. The server
`initialPreference` prop is ignored while `writing` (a refresh for an older
write would roll the UI back) and synced when it changes afterwards. Tests
that render these controls reset `useThemeStore` in `beforeEach`. `ThemeControl` (sidebar + settings)
and `ThemePresetControl` (settings/general appearance section) both go through
this hook — do not write the cookie or PATCH from anywhere else.

`persistTheme` also writes `--sidebar` (read off `<html>`) into the single
`<meta name="theme-color">` that `RootLayout` renders empty: the top edge of
every app page is sidebar-colored (inset frame on desktop, header band on
mobile), so the status bar continues it. That tag is what the installed PWA's
status bar and the desktop apps' window chrome read, so it follows mode
**and** preset — do
not reintroduce a static `viewport.themeColor` keyed on `prefers-color-scheme`
(it ignores the in-app mode and presets). jsdom tests get the tag from
`vitest.dom.setup.ts`. The manifest's `theme_color` / `background_color` stay
static (`#fafafa`): Android paints the installed app's navigation bar and
window background from them, which is why the PWA's bottom bar does not follow
the theme. The Android app colors its own bars.

Do not add a try/catch fallback around the layout's preference read:
`resolveActor` already hit the DB for the session, so a failure there 500s
first; the extra catch protected a scenario that cannot occur.

## Settings UI

The preset picker lives in `settings/general` (`ThemePresetControl`,
`src/components/settings/`): a grid of swatch-card `<button aria-pressed>`
with inline-styled oklch thumbnails (sanctioned dynamic-value inline style),
following the resolved light/dark mode via `useSyncExternalStore` on
`prefers-color-scheme`. The grid includes `default` so the choice is
reversible.

## Generated-territory note

`src/components/ui/toast.tsx` (shadcn Base-UI toast, added for the failure
toast) carries sanctioned hand edits — the `cn` import points to
`@/lib/utils`, and the close-button `aria-label` is localized via
`useTranslations("Common")`. A shadcn regen silently reverts both; re-apply
after any regen (same status as the dropdown-menu cursor edits).

The same applies to the safe-area edits for the PWA (`viewport-fit=cover`):
`toast.tsx` offsets the viewport by `env(safe-area-inset-bottom)`, and
`sidebar.tsx` widens `--sidebar-width` / `--sidebar-width-icon` by
`env(safe-area-inset-left)` and pads the desktop inner panel and the mobile
sheet with the top/bottom/left insets.
