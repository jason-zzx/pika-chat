# Component Guidelines

> The server/client boundary, composition, responsive layout, and
> accessibility.

---

## Server Components by default

Every component is a Server Component unless it needs state, effects, event
handlers, or a browser API. `"use client"` is an opt-in, and it is contagious —
everything imported by a client component is pulled into the client bundle too.

**Push the boundary down to the leaf.** A page that is mostly static with one
interactive control should be a Server Component rendering a small client
component, not a client page.

```tsx
// Good — the page stays server-rendered, only the composer ships JS.
export default async function TopicPage({ params }) {
  const topic = await getTopic(params.topicId);
  return (
    <>
      <TopicHeader topic={topic} />
      <MessageList messages={topic.messages} />
      <Composer topicId={topic.id} />   {/* "use client" lives here */}
    </>
  );
}
```

```tsx
// Bad — "use client" at the page drags the whole subtree into the bundle.
"use client";
export default function TopicPage() { /* ... */ }
```

Passing a Server Component as `children` to a client component keeps it on the
server. Use that instead of converting a wrapper's subtree.

---

## Component structure

One component per file, default export, name matching the filename.

Order within a file: types, then the component, then any file-local subcomponent.
Hooks come first inside the component body, then derived values, then handlers,
then the return.

Keep a component in one screenful where practical. When it stops fitting, the
usual cause is one component doing both data orchestration and presentation —
split along that seam.

---

## Props

- Define props with a `type`, not an `interface`, and do not export it unless
  another module genuinely needs it.
- No prop spreading (`{...props}`) onto domain components. It hides the
  contract. Spreading onto a `ui/` primitive wrapper is fine.
- Booleans are named for the state, not the negation: `disabled`, not
  `notEnabled`.
- A component takes data, not fetchers. Data loading belongs in a hook or a
  Server Component above it — see [Hook Guidelines](./hook-guidelines.md).

---

## Styling

Tailwind 4, configured in `globals.css` via `@theme` — there is no
`tailwind.config.js` in v4. Colors, spacing, and fonts are defined as theme
tokens there.

- Compose class names with `cn()` from `lib/utils.ts`. It merges conflicting
  Tailwind classes correctly, which naive template strings do not.
- Use theme tokens, not raw hex values. Dark mode depends on tokens resolving
  differently; a hardcoded color is a dark-mode bug.
- No inline `style` except for genuinely dynamic values a class cannot express.
- Reach for a shadcn/ui primitive before writing a new one.

### Settings surfaces

Every `/settings/*` page composes the shared primitives in
`src/components/settings/` instead of ad-hoc cards:

- `SettingsCard` — the single surface (`rounded-xl border bg-card shadow-xs`);
  padding belongs to the consumer (forms pad the card, row layouts divide
  internally with `divide-y`).
- `SettingsSection` — titled group (`title` + optional `description`) above a
  card or list; replaces bare `<h2>` section headers.
- `SettingsRow` — label/description left, control right; stacks on mobile.
- `SettingsBadge` — status pill where a dot carries the tone (`neutral` /
  `success` / `destructive`); pass `dot={false}` for category tags (roles,
  visibility) that carry no status.

Status color: the theme is deliberately monochrome; `--success` (declared in
`globals.css` for light and dark) is the only status accent, reserved for
"on/open" state dots. Search-hit emphasis (the `?m=` message-row flash and
the sidebar result `<mark>`) uses `--primary` tints — `bg-primary/8` +
`ring-primary/50` for the flash, `font-semibold text-primary underline` for
marks — never a new hue. Do not introduce further status colors without a
spec discussion.

Entity management on settings pages is dialog-first: creation and editing
happen in modal `Dialog`s (`ProviderConfigForm`, `ModelEditorDialog`,
`ProviderFormDialog`, admin user dialogs), never in inline stacked forms.
Lists with per-item detail use a master-detail layout instead of stacked
cards, and destructive actions (delete provider) go through a confirmation
dialog before mutating.

`DialogFooter` is deliberately flat: no top border, no muted background —
the footer is a plain button row on the same surface as the content.

**Dialog form state lives inside `DialogContent`.** Base UI does not call
`onOpenChange(true)` when the parent opens a controlled dialog (`open` driven
by `setEditOpen(true)`), so a "reset on open" branch in `onOpenChange` never
runs: a cancelled, typed API key stayed in the field and the next Save stored
it (`SearchProvidersScreen`). Put the form's `useState`s in a component
rendered inside `DialogContent` (Base UI unmounts the popup when closed), so
every open starts from the stored values.

```tsx
// Wrong: never runs for a parent-driven open
<Dialog open={open} onOpenChange={(next) => { if (next) setApiKey(""); onOpenChange(next); }}>
// Correct: fresh state per open
<Dialog open={open} onOpenChange={onOpenChange}>
  <DialogContent><ProviderForm setting={setting} onSaved={() => onOpenChange(false)} /></DialogContent>
</Dialog>
```

**Enter-to-send ignores IME confirmation** through `shouldSendOnEnter`
(`chat/enter-to-send.ts`): `!nativeEvent.isComposing && nativeEvent.keyCode !== 229`.
Safari fires the candidate-confirming Enter with `isComposing === false` but
`keyCode === 229`. Any new Enter-submits textarea uses this helper. Escape
follows the same rule: `UserMessageEditor` ignores Escape while
`isComposing || keyCode === 229` (the IME uses it to dismiss candidates), and
only a plain Escape closes the editor.

`src/components/ui/checkbox.tsx` is the styled checkbox primitive (base-ui
`Checkbox`); native `<input type="checkbox">` is not used in new UI.

### Providers master-detail

`/settings/providers` is the reference master-detail implementation:

- Full width: the page passes `className="max-w-none md:min-h-0"` to
  `PageContainer`; other settings pages keep `max-w-3xl`.
- Desktop (md+): fixed-height two-column grid
  (`md:grid-cols-[260px_minmax(0,1fr)]`) with an absolute full-height
  divider at `left-[276px]` (260px column + half the 2rem gap). The height
  chain — settings layout scroll container `flex flex-col`, `PageContainer`
  `flex-1`, screen root `flex-1`, grid `md:flex-1`, with `md:min-h-0` at
  every level — keeps the page itself from scrolling; each column scrolls
  internally (`md:overflow-y-auto`). `min-h-0` must stay `md:`-prefixed or
  mobile page scroll breaks.
- Mobile: two real pages. The list route renders the list only; selecting
  an entry `router.push`es `/settings/providers/[configId]`, which renders
  the detail only, with a back link. Column visibility derives from the
  route param (`selectedConfigId` prop) via `hidden md:flex` / `md:hidden`,
  never from a JS media query — desktop selection is local state and does
  not touch the URL.
- Model capability iconography is shared via
  `src/components/provider/model-capabilities.tsx`: eye = vision/image
  input (consistent with the chat `ModelPicker`), `BrainIcon` = reasoning,
  per-modality icons for audio/video/pdf. Reuse `ModalityIcon` /
  `ModelCapabilityIcons` instead of inventing new capability glyphs.
- **Enable/disable switch** (`ownProviderConfigSchema.enabled`): the detail
  header carries a `Switch` (`src/components/ui/switch.tsx`, base-ui) that
  toggles optimistically — snap immediately, resync from the server value
  with the adjust-state-during-render pattern (a `setState`-in-`useEffect`
  violates `react-hooks/set-state-in-effect`), revert on error. A disabled
  own provider renders at `opacity-60` in the list and swaps the
  `{count} models` caption for a `text-destructive` "Disabled" label.
- **Discover models dialog** (`DiscoverModelsDialog`) receives
  `existingModelIds` from the detail card: after discovery, already-added
  models start checked and locked (`disabled`, "Added" suffix) so the list
  shows served-vs-added state and re-adding can never hit the 409 conflict;
  the submit count excludes them. A search input filters served ids by
  case-insensitive substring.

---

## Responsive layout

PC and mobile are both first-class. This is a product requirement, not a
progressive enhancement.

**Mobile-first**: unprefixed classes describe the mobile layout, `md:` and
above adjust for desktop. Writing desktop first and patching mobile with
overrides produces specificity fights.

The two layouts differ structurally, not only in size: desktop shows the topic
sidebar persistently alongside the conversation, mobile puts it behind a
drawer. Express that with a single component tree that reflows where possible.
Rendering two parallel trees and toggling with `hidden md:block` doubles the
DOM, duplicates state, and is where the two layouts start behaving differently.

Where a genuine structural fork is unavoidable, keep the shared state above the
fork so both branches read the same source.

Test both breakpoints before calling a component done, and specifically test
that the mobile drawer opens, closes, and closes again after navigation.

**Safe areas**: the root viewport sets `viewport-fit=cover`, so in an installed
PWA the page extends under the notch, status bar, and home indicator. `AppShell`
insets `SidebarInset` by all four `env(safe-area-inset-*)` values (left only
below `md`; the desktop sidebar pads its own left side; the top is a
`--sidebar` border below `md` and a larger top margin from `md` up — see
[Theming](./theming.md) "Header band"). Any new full-screen
surface (`fixed inset-0`, like `ImagePreviewDialog`) or edge-anchored overlay
(like the toast viewport) must pad or offset by the insets itself. The insets
are 0 in a normal browser tab, so this never changes tab rendering.

---

## Accessibility

- Semantic elements first. A `<div onClick>` is not a button — it is not
  focusable, not keyboard activatable, and not announced.
- Every interactive element is keyboard reachable, with a visible focus style.
- Icon-only buttons need an `aria-label`. The chat UI is full of them.
- The message list needs an accessible live region so streaming responses are
  announced, but throttled — announcing every token is unusable.
- Respect `prefers-reduced-motion` for streaming and transition animations.

---

## Markdown rendering (Streamdown)

Assistant messages render through `chat/Markdown.tsx`, the single entry point
that wraps Streamdown; user bubbles stay plain text. Render markdown only
through that component — do not import `streamdown` elsewhere, except for the
plugins and renderers it passes on (such as `chat/ArtifactCodeBlock.tsx`).

Contracts that are easy to break (from `09-07-chat-renderer-syntax-plugins`):

- **Plugins are opt-in and heavy.** Streamdown core ships GFM only; code
  highlighting (Shiki), math (KaTeX), mermaid, and CJK-friendly emphasis come
  from `@streamdown/*` packages. They are loaded via dynamic `import()` in
  `chat/markdown-plugins.ts` so they never enter the first-load chunk, and
  mermaid loads only when the text contains a mermaid fence. Keep it that way:
  a static plugin import is a bundle-size regression.
- **Plugin identity must be stable.** Streamdown's memo compares the `plugins`
  prop by reference; module-level promise caches in `markdown-plugins.ts`
  hand every message the same object. Creating plugins inline per render
  reparses every block on every render.
- **The memo comparator ignores the `mermaid` prop.** A rendered diagram keeps
  its baked-in theme across a dark/light toggle, so mermaid-containing
  messages pass a theme `key` to force remount. Do not key non-mermaid
  messages — that remounts (and reparses) every block on each theme toggle.
- **Keep the `mermaid` prop's identity stable too.** The comparator ignoring
  it does not make a fresh object free: once `children` changes, Streamdown
  hands the new `config` to each diagram's effect and redraws it. Every
  streamed text update then redrew all finished diagrams of that message,
  restyling the whole document each time. Use the module-level constants.
- Until plugins arrive, Streamdown renders its plain fallback; content stays
  readable and upgrades in place. Preserve that degraded path when touching
  the loader.
- **Inline citations** (landed in `09-07-web-search-tools` R14):
  `MessageItem` collects a `num → source` map from the message's tool
  parts and passes it to `Markdown` as `citations`. The `[n]` → chip
  transform is AST-level only (`remarkCitations` walks mdast text nodes;
  code/inline-code/html carry text in `value` and link/image subtrees are
  explicitly skipped — a whole-string regex would corrupt `a[1]`). Chips
  are `<sup>` buttons (`CitationSup`) opening `ExternalLinkDialog`;
  unresolvable markers render literally. A marker may name several nums in
  one bracket (`[3, 5]` — ASCII/fullwidth/ideographic comma, optional
  spacing): the whole group is one `sup` node and `CitationSup` emits one
  chip per resolvable num, back to back with no separator text between them,
  while unresolvable nums stay as their literal `[n]`. Plugin and renderer
  build their regexes from the single `CITATION_MARKER_SOURCE` in
  `citations.ts`, so they cannot disagree about what a marker is. Three
  non-obvious contracts:
  the remark plugin and components override are module-level constants
  (memo identity); sources travel via React context so late-arriving
  source maps propagate across Streamdown's memo boundary; and the
  remount key gains a `"cited"` segment when citations first appear —
  Streamdown's memo does NOT compare `remarkPlugins`/`components`, so
  without the key segment an already-rendered text block would never
  reparse and its markers would stay literal. The no-citations path keeps
  `key={undefined}` (never remounts) and passes neither the citation plugin nor
  component overrides.
- **Persisted translation blocks** (`MessageItem`'s `TranslationBlock`,
  landed in `09-16-message-translation`) render markdown for the same
  reason, and their `key` must include the language code
  (`translation-${lang}`): Streamdown's memo ignores prop changes, so a
  same-row language switch would otherwise keep the previous language's AST.
  Only the target language's text is passed in; the block is absent when
  `metadata.translations` is empty. They must also receive the message's
  `citations` map, or `[n]` markers in the translation render as literal
  bracket text (a shipped bug from the first cut — see
  [../backend/chat-message-translation.md](../backend/chat-message-translation.md)).
  The block is collapsible (real `<button>` header, `aria-expanded` +
  `aria-controls`, `grid-rows-[1fr]/[0fr]` body, default expanded, one state
  per language) and sits above a shimmering `role="status"` pending block
  while a translation is in flight.
- **HTML export renders real links.** The link-safety dialog keeps a link's
  URL only in its click handler, which a serialized `.html` cannot run.
  `PlainLinksContext` (default `false`) switches `linkSafety` to
  `{ enabled: false }`; only `HtmlExportHost` sets it. Never enable it for
  the live chat or the public share page.

---

## Share selection mode (message rows)

Landed in `11-30-chat-share` (backend contract:
[../backend/chat-share.md](../backend/chat-share.md)).

- **`MessageList` always wraps each `MessageItem` in `MessageRow`**, in and
  out of selection mode; only the checkbox slot
  (`{selection ? <Checkbox/> : null}`, placed before the inner
  `div.min-w-0.flex-1`) and the row's classes/handler change. Swapping
  `selection ? <Row>{item}</Row> : item` changes the element type and
  remounts every item: every Markdown block reparses, expanded
  `ReasoningBlock` / `ToolCallShell` / `CollapseBlock` state resets, and
  every highlight and diagram re-runs (code and mermaid source flash with
  height jumps). Outside selection mode
  the wrapper is classless and inert (no positioning — it would change
  `offsetParent`). A test asserts the `<article>` node survives a toggle.
- Selection keys are version-group keys (`shareKeyOf`); `ChatView` keeps
  `selection ∩ current selectable keys` as the effective set, so rows deleted
  elsewhere drop out without extra syncing. Selectable = `isShareable` and
  not the streaming row. Message-menu entry pre-selects via
  `initialShareSelection` (adjacent, role-complementary, selectable partner
  only).
- While selecting, no message-level interaction callbacks reach
  `MessageItem` (`hideActions`), and `ShareSelectionBar` replaces the
  Composer. The row has no pointer cursor (it would break text-selection
  gestures) and ignores clicks that end a text selection.
- `SharedConversation` is the one read-only renderer for the public page, the
  HTML export and the image card (`variant="card"`); it passes only `message`,
  `assistantName`, `assistantIcon` (+ `hideActions`).
- Export renders (HTML, image card) mount inside `ExportStage` and wait on
  `settle()`, never at `-10000px`; system share of a generated file happens
  from a button in the post-generation dialog (`navigator.share` needs fresh
  user activation). Details and gotchas:
  [../backend/chat-share.md](../backend/chat-share.md) "Export renders and
  delivery".

---

## Message rows: memoized props and availability context

Landed in `12-13-long-chat-performance`. `MessageRow` (in `MessageList.tsx`) is
`memo`ized and builds its own `MessageItem`; its props are primitives, the
message object, refs and **stable callbacks** only. A stream flush replaces just
the streaming message, so every other row skips rendering. Never pass an element
(`children`) or a per-render object/closure into a row, and expand list-level
objects (`selection`) into row-level booleans inside `MessageList`.

Operations whose availability flips with every turn (edit, share, edit image,
translate) are **not** passed as callback-or-`undefined`: that flip re-renders
every `MessageItem` and its Markdown. `ChatView` always passes the stable
callbacks and provides `MessageAvailabilityContext`
(`chat/message-availability.ts`); only the components that render the entries
read it (`MessageActions`, `UserMessageEditor`'s lock, the attachment card's
edit button). A tree without a provider treats everything as available, so
callbacks alone gate there. Composer text works the same way: `Composer` owns
the draft subscription (`draftKey`), and `ChatView` subscribes only to the
derived `draftHasText` flag.

## Code highlighting and Markdown plugins

`markdown-plugins.ts` mirrors loaded plugin objects in a module-level `loaded`
record, and `useStreamdownPlugins` seeds its state from it, so every mount after
the first load renders with plugins on its **first** pass (no plain render
followed by a full reparse). It stays empty in SSR/hydration. The code plugin is
wrapped by `deferHighlighting`: a block not highlighted before renders plain and
is highlighted on `requestIdleCallback` (`setTimeout` fallback), one block per
callback, newest request first (the visible end of a freshly opened list is its
bottom); already-highlighted code and streaming blocks (`isIncomplete`) pass
straight through to the plugin's own cache. Keep the wrapper a module-level
singleton: Streamdown compares `plugins` by reference.

Key the body and translation `Markdown` by **version** (`message.id`, plus
language for translations), but keep the message row keyed by **group**.
Streamdown otherwise retains the previous version's tokens until idle work
finishes. On the first render after switching versions, every code block must
already show the new text, even if uncolored; the article and its reveal and
collapse state must survive.

## Message-list insertions (compression divider)

The history-compression divider (`MessageList`, landed in
`09-16-history-compression`) renders **after** the boundary message, as a
`Fragment` sibling of the message's `MessageRow` wrapper (see Share selection
mode above) — the render loop's `key` is
`metadata.groupId ?? message.id` (versions must not remount), so the divider
cannot be a wrapper element without changing that keying. It is pure
presentation: it takes no part in the pin/reserve/`ResizeObserver` scroll
logic (`chat-scroll-behavior.md`) and must stay that way — a divider that
performs layout effects would fight the scroll bookkeeping. Absent or
unmatched boundary → no divider.

**Match by version GROUP, never by row id.** The server sends
`summaryUpToGroupId` alongside the persisted `summaryUpToMessageId` (the id is
whatever row was selected when the topic was compressed). One predicate
(`matchesCompressionBoundary`, `metadata.groupId ?? id` vs the group id with a
raw-id fallback for boundary rows written before the group was exposed) drives
**both** the divider and the compressed-zone lock, so they cannot disagree with
each other or with the server's clipping. Matching by id alone made the divider
and the lock vanish as soon as the user switched the boundary group's version,
while the server still rejected edits — a visible-入口-but-always-409 state.

**Collapsible summary (R9)**: when the topic detail carries `summaryText`, the
divider becomes a real `<button>` (`aria-expanded` + `aria-controls={useId()}`,
chevron) that reveals the summary through `Markdown`. Default **collapsed**; no
persisted summary → the original non-interactive divider. Still pure
presentational — do not wire it into scroll state.

The collapse mechanics themselves are **not** re-implemented per block:
`CollapseBlock` (`src/components/chat/CollapseBlock.tsx`) owns the real button,
the `aria-expanded`/`aria-controls` pair, the chevron rotation, the
`grid-rows-[1fr]/[0fr]` + inner `min-h-0 overflow-hidden` animation, the
`motion-reduce` opt-out, and the collapsed `aria-hidden` + `inert`. Consumers
pass `label`, `ariaLabel`, `defaultOpen` and their body — today the translation
block (open by default) and this summary panel (closed by default).
`ToolCallShell` and `ReasoningBlock` control their own open state and share
`MessageStep` for disclosure. Keep lazy details inert during exit and revalidate
on reopen. The shimmer text style likewise lives once, in
`src/components/chat/shimmer.ts`, shared by the thinking row, the translation
placeholder, and the compression-in-flight row — callers own their font size
and weight.

**Compressed-zone lock (R10)**: messages at or before the boundary group lose
their delete and regenerate entries (hidden, not disabled — the server returns
`CONFLICT` 409 `message.compressedLocked` as the backstop). Copy, translate,
and version switching stay available.

The manual-compression in-flight row (`compressingHistory`) uses the same
divider visual language at the **end** of the list, with
the existing `animate-thinking-shimmer` text and `role="status"`. It is also
pure presentation, and is only driven by the Composer path — auto-compression
happens server-side and has no client state.

---

## Popup positioning

Base UI `Positioner` defaults to `positionMethod: "absolute"`: the portal
wrapper renders as `position: absolute; top: 0; left: 0` plus
`transform: translate(x, y)`, and its scrollable overflow participates in the
document scroll area. A popup anchored near the bottom of the viewport then
grows `documentElement.scrollHeight` and a page scrollbar appears even though
the popup itself fits — measured on the chat composer, opening the model
picker grew the document from 800 to 806 px.

**Convention**: every shared popup wrapper passes `positionMethod="fixed"` —
`ui/popover.tsx`, `ui/select.tsx`, `ui/dropdown-menu.tsx`, `ui/tooltip.tsx`.
Fixed boxes never contribute to document scroll, and floating-ui keeps them
glued to the trigger while the page scrolls. New popup wrappers must do the
same. This is the one sanctioned hand edit inside the generated
`components/ui/` territory (recorded in the index "Status of this spec").

#### Wrong

```tsx
<PopoverPrimitive.Positioner className="isolate z-50">
```

#### Correct

```tsx
<PopoverPrimitive.Positioner positionMethod="fixed" className="isolate z-50">
```

### Modal backdrop stacking

Modal Base UI popups (Menu by default, Select by default, Popover/Combobox
only with `modal`) render an internal full-screen backdrop
(`<div role="presentation" data-base-ui-inert>`) inside their Portal. It
blocks outside presses. It has **no z-index**, so it paints below any
z-indexed ancestor of the trigger: the desktop sidebar (`z-10`), the mobile
sheet and dialogs (`z-50`). An outside tap on those surfaces then closes the
popup **and** activates whatever was tapped. Reproduced in
`11-19-sidebar-topic-pagination` with Playwright touch and mouse: with a
`z-auto` container the backdrop catches the press; with `z-10` or `z-50` it
falls through.

**Convention**: `ui/dropdown-menu.tsx` gives the Portal `relative z-50`. The
backdrop and positioner then share one z-50 stacking context, appended to
`<body>` after the sidebar/sheet portals. The first outside press only
dismisses. `ui/select.tsx` is deliberately left unchanged: its in-dialog and
settings-page uses were reviewed and accepted as they are. Do not
"fix" an outside-press leak by swallowing the next `click` on `document`: the
dismissal and the click arrive in different phases per input type, and it
treats the symptom.

```tsx
<MenuPrimitive.Portal className="relative z-50">
```

---

## Cursor affordance

Every clickable control must show the pointer cursor. Native `<button>` renders
the default arrow in all major browsers, so a button-only UI reads as
non-interactive — this was the actual state of the chat UI (reasoning toggle,
model/assistant pickers, tool-call headers) until the fix landed.

**Convention** (two layers, in `src/app/globals.css` plus the ui primitives):

1. A `@layer base` rule in `globals.css` maps `cursor: pointer` onto every
   interactive control — `button:not(:disabled)`, plus the ARIA roles Base UI
   renders as divs (`option`, `menuitem`, `menuitemcheckbox`, `menuitemradio`,
   `checkbox`, `radio`, `switch`, `tab`, `combobox`, `button`). New raw
   `<button>`s and role-based items need no per-component cursor class.
2. Where a ui primitive class string carries `cursor-default` (utilities layer
   beats base), it is changed to `cursor-pointer` — currently 4 occurrences in
   `ui/dropdown-menu.tsx` and 3 in `ui/select.tsx` (items + scroll buttons).
   `ui/checkbox.tsx` additionally renders a minus icon for the indeterminate
   state via an Indicator render-prop hand edit. These are hand edits inside
   generated `components/ui/` territory (see "Popup positioning" for the
   first): a `shadcn` regen would silently revert them, so re-apply after any
   regen.

Semantic cursors keep winning: `:not(:disabled)` excludes disabled controls
(`disabled:cursor-not-allowed` on `ui/select.tsx` still applies), and explicit
utilities live in the utilities layer and override the base rule.
Anchors with `href` already point natively. Do **not** put `cursor: pointer` on
large content regions whose click is a secondary affordance (the message
`<article>` tap-to-reveal) — it poisons text-selection gestures.

#### Wrong

```tsx
// hoping the browser shows a pointer
<button type="button" onClick={toggle}>{label}</button>
```

#### Correct

```css
/* globals.css @layer base */
button:not(:disabled),
[role='menuitem']:not(:disabled),
/* ...full role list in globals.css... */ {
  cursor: pointer;
}
```

---

## Hover-reveal rows

Chat message meta rows (timestamps, message actions) are always mounted with a
fixed height and fade in on hover of the whole message — never conditionally
mounted, which shifts the layout under the pointer exactly when the user aims
at the row. Scope the hover to one message with a named group so nested groups
do not collide, and include `group-focus-within` so keyboard users can reach
and see the icon-only buttons (a11y rule above).

**Convention** (from `chat/MessageTimestamp.tsx` / `chat/MessageActions.tsx`,
landed in `09-04-chat-message-meta`): the message `<article>` carries
`group/message`; every reveal row renders unconditionally with

```tsx
"h-5 shrink-0 opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/message:opacity-100 group-focus-within/message:opacity-100 group-data-[revealed=true]/message:opacity-100"
```

The class string is duplicated across the reveal rows on purpose — three
occurrences still beat a shared wrapper here. Content that can be absent (a
message without a recorded timestamp) may return `null`; rows whose existence
is data-driven do not need phantom placeholders.

**Tap reveal (touch has no hover; landed in
`09-04-chat-message-regenerate-delete`)**: tapping a message body reveals its
meta rows by setting `data-revealed` on the article. The state is
*single-active*: `MessageList` owns one `revealedKey` and a tap only ever
sets it — never toggles off — so at most one message is revealed and it stays
revealed until a different message is tapped. Key the state (and the React
element key) by `metadata.groupId ?? message.id`, never by the per-version
message id: switching versions swaps in a different-id row, and id-keying
remounts the item and drops the reveal. Ignore taps on nested
buttons/links and non-collapsed text selections. Opening a portaled dropdown
or showing transient copy feedback must also force the row visible (both
drop focus/hover from the article), so those states lift into the reveal
condition. Desktop hover/focus-within stays instantaneous and independent of
the tap state.

---

### Sidebar topic rows (overlay actions, long press)

Reference: `TopicRow` in `assistant/AssistantTree.tsx`, landed in
`11-19-sidebar-topic-pagination`.

- **Width**: only the title (`flex-1 truncate`) and the age label (`shrink-0`)
  share the link's width. Star + "..." are one absolutely positioned overlay
  at the right edge that takes no width and covers the age label and the end
  of the title. Override `SidebarMenuButton`'s
  `group-has-data-[sidebar=menu-action]/menu-item:pr-9` / `md:…:pr-8` back to
  the left padding, or the right side keeps an empty gap.
- **Overlay look**: `bg-sidebar-accent` plus a `before:` `bg-linear-to-l
  from-sidebar-accent to-transparent` fade. Buttons are `rounded-full` with
  `hover:bg-sidebar-foreground/10` and an icon that darkens from
  `text-sidebar-foreground/60`. The link keeps its hover background through
  `group-hover/menu-item:` and `group-has-aria-expanded/menu-item:`. The
  pointer sits on the overlay, a sibling of the link, so the link's own
  `hover:` drops.
- **Visibility**: `group-hover/menu-item`, `group-has-focus-visible/menu-item`,
  and `has-aria-expanded`. **Not `group-focus-within`**: clicking a row
  focuses its link, which pins the buttons on the selected row. On touch,
  `[@media(hover:none)]:invisible`, not `hidden`, so the "..." trigger keeps
  a box that anchors the long-press menu. `dropdown-menu.tsx` exposes no
  `anchor`.
- **Long press** (touch only, `pointerType === "touch"`): 500 ms timer, cancelled
  by a 10 px move / `pointerup` / `pointercancel`. A `suppressClick` ref eats
  the release click in `onClickCapture`. `onContextMenu` is prevented only
  while a press is active, so desktop right-click stays native. Add
  `[-webkit-touch-callout:none] select-none` under `hover:none`.
  In the native shells the row link also needs `draggable={false}`: Android
  WebView turns a long press on a link or image into a system drag and sends
  `pointercancel`, which clears the timer. Whether the menu still opens then
  depends on the device's touch-and-hold delay (at 300 ms it never does). Browsers
  keep the default so topic links can be dragged to the tab or bookmark bar. Any
  new long press on an `<a>` or `<img>` needs the same guard.
- **Long-press-only header**: the full title is a `DropdownMenuLabel` shown only
  when the menu was opened by long press. Put `line-clamp-3 break-words` on an
  inner zero-padding `<span>` rather than on `DropdownMenuLabel` itself —
  `overflow: hidden` clips at the padding box, so bottom padding on a clamped
  element exposes half of line 4. Clear the flag in
  `onOpenChangeComplete(false)`, not in `onOpenChange(false)`. Clearing on
  close shrinks the menu mid-exit-animation, which reads as a jitter.
- **Full-title tooltip**: shared `Tooltip`, `side="right"`, `delay={500}` on the
  trigger. It opens only when the title overflows: `onOpenChange` calls
  `details.cancel()` when `scrollWidth <= clientWidth`.
- **Tooltips across the app**: `ui/tooltip.tsx` uses popover tokens
  (`bg-popover text-popover-foreground ring-1 ring-foreground/10 shadow-md
  rounded-lg`, arrow removed) and `TooltipProvider` defaults `delay = 300`
  (sidebar collapsed items pass `delay={0}` so the icon rail stays snappy).
  Action buttons and truncated metadata use `SharedTooltipHost` (mounted once in
  `AppProviders`) via `<SharedTooltip payload={...} ... />`
  instead of native HTML `title` attributes, while obvious `✕`
  dismiss/clear/remove buttons carry `aria-label` only (no `title` or tooltip).
  Disabled buttons that still need a hover explanation (e.g. `FilesList` in-use
  delete) wrap the `<Button>` in a non-disabled `<span className="inline-flex">`
  `SharedTooltip`. Every interactive item in the collapsed left sidebar
  carries a tooltip (`side="right"`), except the topic list icon, whose hover
  popover takes that spot.

### Topic list in the icon rail

Reference: `RailTopicList` in `assistant/AssistantTree.tsx`.

- **Queries stay in `AssistantPane`.** The default `staleTime` is 0, so an
  observer mounted with the popover would refetch every loaded page per hover.
- **Rename and Delete close the popover themselves.** Opening the "..." menu
  makes Base UI treat it as click-opened: it ignores mouse leave, sits behind
  the dialog, and outlasts it.

### Sidebar assistant switcher (name and menu as one card)

Reference: `PaneHeader` in `assistant/AssistantTree.tsx`. With at least one
other assistant, the name in the pane header is a `DropdownMenuTrigger`; open,
the name and the menu read as a single card growing out of the header.

- **Surface**: sidebar tokens (`bg-sidebar-accent`, item highlight
  `focus:bg-sidebar-foreground/7`), not the `bg-popover` default. `--popover`
  is near-white / near-black in every preset and looks foreign attached to the
  tinted sidebar. Detached sidebar menus (topic "...", user menu) keep popover.
- **Seam**: `sideOffset={0}`, and each half clips its own ring and shadow at the
  shared edge: `[clip-path:inset(-2px_-2px_0)]` on the open trigger,
  `[clip-path:inset(0_-1rem_-1rem)]` on the popup. Without it the two rings draw
  a line between them. The trigger takes no shadow, or its cut-off edge shows
  as a step. `animate-none!` on the popup, since the default zoom detaches it
  from the name.
- **Translucency**: only the popup is translucent, and it starts opaque at the
  seam (`from-sidebar-accent to-sidebar-accent/40 to-[1.25rem]`). The trigger
  has flat sidebar behind it and the popup has the search box, so making both
  translucent gives them different colors where they meet. `/40` with
  `backdrop-blur-sm` is tuned: at `/70` with `blur-md` the effect is invisible
  over the sidebar's thin text, and at 5-6px of blur that text turns into smudges.
- **Alignment**: trigger `px-3` equals popup `p-1` plus item `px-2`, so icons
  and names share a column. Change them together. The trigger's negative margins
  (`-my-1 -mr-1 -ml-2`) give the card its padding without growing the header row,
  which would push the whole sidebar down.
- **Title width**: `max-w-max flex-1`, so the chevron follows the name and long
  names still truncate. Without `flex-1`, a long plain title (single assistant)
  would wrap under the back button, because the row is `flex-wrap`.
- **Height**: capped at `min(var(--available-height),21.5rem)`, which leaves a
  partly visible last row at both row heights as the scroll hint.
- **Icon rail**: the name is hidden, so the menu is a detached `w-56` popup with
  its own offset, full rounding and the default animation.

Check visual changes here in several presets, light and dark; the neutral
default hides surface mismatches. For the blur, screenshot with GPU compositing:
`chrome-headless-shell` composites in software and leaves unblurred text showing
through near the popup's bottom and right edges.

## Collapsible sidebar group labels

Sidebar sections whose content hides behind a click on the group label
("Favorite" / "Topics", landed in `09-09-topic-favorites`) follow the
`MessageStep` collapse mechanics (`chat/MessageStep.tsx`): chevron
`ChevronDownIcon` with `rotate-180` when open, `transition-transform
duration-200 motion-reduce:transition-none`, `aria-expanded` +
`aria-controls={useId()}`, and the `grid grid-rows-[1fr]`/`grid-rows-[0fr]` +
inner `min-h-0 overflow-hidden` height animation. There is no
`ui/collapsible.tsx` primitive — do not generate one.

Three rules that are easy to get wrong:

- **Render the label as a real button** via `SidebarGroupLabel`'s `render`
  prop (`render={<button type="button" aria-expanded … />}`), not a
  `button`-styled `div`. The label then stays keyboard reachable for free.
- **Re-hide it in icon-collapsed mode**: `SidebarGroupLabel`'s built-in styles
  hide the label in `group-data-[collapsible=icon]` with `-mt-8 opacity-0` —
  visually gone but still keyboard-focusable once it is a button. Any
  label-turned-button must add `group-data-[collapsible=icon]:hidden`
  (found by check in `09-09-topic-favorites`).
- **Peer sections stay peers.** Several sections in one group ("Favorite"
  above "Topics") are siblings with independent collapse scopes — never nest
  one inside another's collapse container, and never indent/subordinate one
  label. Share one local `SectionToggle` component between them
  (`AssistantTree.tsx` is the reference) so the two cannot drift in styling,
  and let each own its `useId` + collapse container. A nested variant with an
  indented sub-label was rejected on visual review.

---

## Testing Base UI popups in jsdom

Base UI's Select / Popover popups open on real pointer events, and jsdom has no
`PointerEvent` implementation. `fireEvent.pointerDown(trigger, …)` therefore
never opens them and an option can never be clicked. Stubbing the usual
suspects (`Element.prototype.hasPointerCapture` / `setPointerCapture` /
`scrollIntoView`) does not help — the event itself is what is missing.

What does work: `fireEvent.keyDown(trigger, { key: "ArrowDown" })` opens the
listbox, so **the option set and its labels are testable**; selecting through
the popup is not.

Consequences:

- Do test: the rendered trigger label, everything derived from props or state
  (placeholders, `required`, disabled, formatting), the option list opened via
  keyboard, and the submit payload.
- Do not try to click an option. Verify the input state by rendering the
  component with different props instead, and cover the pure derivation in a
  `src/lib/**` unit test.
- State reachable *only* by selecting belongs to browser acceptance. Record it
  as such in the task rather than writing a test that asserts nothing, and do
  not grow the shared `vitest.dom.setup.ts` for one component.

## Common Mistakes

- `"use client"` on a layout or page "to make it work". It works, and it ships
  the entire subtree to the browser.
- Fetching in a `useEffect` instead of using a query hook. It loses caching,
  deduplication, and error handling, and it flashes empty content.
- Duplicating server data into local state to make it editable. See
  [State Management](./state-management.md).
- Hardcoded colors that look fine until dark mode is enabled.
- Building the desktop layout first and treating mobile as cleanup, which is
  how mobile ends up with an unreachable control.
- Calling `navigator.clipboard.writeText` directly: the API is absent on
  insecure contexts (http over a LAN IP, e.g. testing from a phone) and the
  copy silently fails. Use `copyTextToClipboard` (`src/lib/clipboard.ts`),
  which falls back to a hidden textarea + `execCommand("copy")` and reports
  failure only when both paths fail. Third-party UI that copies internally
  (Streamdown's code/mermaid/table copy buttons call the Clipboard API
  directly and cannot be given our helper) is covered by
  `lib/clipboard-polyfill.ts`, installed once from `AppProviders`: it defines
  a legacy-backed `navigator.clipboard` only when the native one is absent.
- Assuming `history.replaceState` navigates: it rewrites the URL without
  re-rendering the route, so route props (e.g. `topicId`) stay stale. State
  that depends on the effective id must derive it (`topicId ?? createdId`)
  rather than reading the route prop alone. Two further contracts when
  syncing a session-created topic into the URL this way (`ChatView`):
  - Pass `null` as the state, never `window.history.state`. Next's history
    patch treats state carrying its `__NA` marker as an internal call and
    skips the router sync, leaving `canonicalUrl` (and `usePathname`) stuck
    on the old URL; a later link to that URL then becomes a same-page
    navigation. With `null` the patch copies its internals over itself and
    adopts the new URL.
  - The router still holds the draft route tree afterwards, so navigating
    back to the draft URL (New topic, delete-then-go-draft) diffs to the
    same tree and does not remount the view. `ChatView` watches
    `usePathname` and resets to a clean draft state once the URL leaves the
    session-created topic (`urlShownForCreatedTopic`).
- A search field inside a Dialog `<form>` (`ModelPicker`,
  `AssistantEmojiPicker`): Enter submits Save unless that key is
  `preventDefault`ed on the popover.
- An entry element that opens a Dialog **on focus** (the sidebar search
  box): two compounding traps, both only visible in a real browser.
  (1) Base UI returns focus to the previously focused element on close —
  that is the entry, whose `onFocus` immediately reopens the dialog, so
  overlay-click/Esc/result-select all "fail to close". Pass
  `finalFocus={false}` to `DialogContent` (it forwards to `Popup`).
  (2) A mouse press opens the dialog on `mousedown`-focus, and the
  trailing `click` of the same press then lands on the dialog's
  just-attached outside-press listener (capture-phase `click` on
  `document`), dismissing it instantly — the "flashes open" bug. Add
  `onMouseDown={(e) => e.preventDefault()}` to the entry so the mouse
  path never focuses it and the open happens on `click`, after the click
  has fully dispatched. Keyboard Tab-focus still opens via `onFocus`.
- Copying Radix `PopoverTrigger asChild` from upstream docs. This repo's
  popover is Base UI — use `render={<Button type="button" … />}` like
  `ModelPicker`. Generated `components/ui/emoji-picker.tsx` is Frimousse via
  the shadcn CLI; compose it, do not restyle by hand.
- Guarding a delegated click with `event.target instanceof HTMLElement`.
  Icons are SVG: a click on a lucide glyph (e.g. the checkbox's `CheckIcon`
  indicator, rendered only while checked) targets an `SVGElement`, the guard
  is skipped, and the parent handler runs too. In share selection mode this
  made a checked checkbox toggle twice (checkbox + row) and never uncheck.
  Use `event.target instanceof Element` before `closest(...)`.
- Adding a popup wrapper without `positionMethod="fixed"`. The absolute
  default grows the document and shows a page scrollbar when the trigger sits
  near the viewport bottom — see Popup positioning above.
