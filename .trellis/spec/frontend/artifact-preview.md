# Artifact Preview

> Running the HTML and SVG code blocks of a reply inside the chat. Landed in
> `12-29-html-artifact-preview`; the engine tests behind these rules are in that
> task's `research/iframe-isolation.md`.

---

## Model

A preview is a way of showing a message, not an entity: nothing is stored, the
server is not involved, and old messages have it too. `ChatView` keeps a
snapshot of the code from the moment the button was pressed, so regenerating,
switching versions or deleting the message leaves an open preview alone. Code
only runs after a press, never by itself: an endless loop blocks the whole
page, and reloading has to be a way out.

| File | Role |
|---|---|
| `lib/artifact-preview.ts` | which blocks qualify, the document for the iframe |
| `chat/ArtifactCodeBlock.tsx` | Streamdown custom renderer: code block + Preview or Save as skill button |
| `chat/artifact-preview-context.ts` | opens a preview; null means no button |
| `chat/remark-unclosed-fence.ts` | marks blocks whose closing fence is missing |
| `chat/ArtifactPreviewPanel.tsx` | toolbar, iframe and the separator that resizes the split |

## Isolation

Four parts, none of which replaces another:

- **`sandbox="allow-scripts allow-forms"`, exactly.** A `srcdoc` document has the
  app's origin, so `allow-same-origin` would hand it the session, the chats and
  the page around it. `allow-forms` only makes `submit` events fire; sending is
  blocked by `form-action 'none'`.
- **`frame-src 'none'` on the app's pages** (`next.config.ts`). `about:srcdoc` is
  exempt, every navigation of the iframe after it is not. This is the only thing
  that keeps a preview in the macOS and Linux desktop apps from opening the
  system browser without a click (see [Native Shell](../guides/native-shell.md)
  "Navigation rule").
- **The policy in the document's own `<meta>`** limits what the code requests:
  scripts, styles and fonts from the fixed list of CDNs, nothing else. It stays
  ahead of the user's code, which could otherwise act before it applies. Every
  host is written with `https://`, or a page served over HTTP would also allow
  it unencrypted. `base-uri` is inherited from the app's policy.
- **No messages** between the app and the iframe, in either direction. The app
  has no `message` listener; do not add one for previews.

Use `srcdoc`, never a `blob:` address: Android passes `blob:` navigations of a
frame to `shouldOverrideUrlLoading`, which refuses them, and installed apps
cannot be fixed. `srcdoc` breaks storage and `#anchor` links, which the script in
`artifact-preview.ts` makes up for. Test a change to it in WebKitGTK, Chromium and
Firefox; jsdom runs none of it.

## Which blocks get the button

- **The context decides where.** It is null by default, and its provider wraps
  only `MessageList`. The HTML export and the image card render from
  `ShareSelectionBar` and inherit React context through their portals, so a
  provider around all of `ChatView` would reach them. The public share page has
  no provider either.
- **The renderer is registered in `loaded.base`** (`markdown-plugins.ts`), which
  keeps the identity of `plugins` stable. Streamdown compares languages exactly:
  register lower and upper case.
- **A custom renderer replaces the built-in block**, so `ArtifactCodeBlock` renders
  the download and copy buttons itself, and none of them when `controls` is
  `false` (exports).
- **Unfinished blocks** are recognized by `remarkUnclosedFence`, not by the
  renderer's `isIncomplete`. That one is always false without `isAnimating`,
  and with it, every finished block loses its controls during a reply, and a
  stopped reply counts as complete. The plugin must run **before** Streamdown's
  default plugins, because one of them hands `meta` to the renderers, and in both
  lists, with and without citations.
- **The button's label is drawn by CSS** (`after:content-[attr(aria-label)]`).
  Quotes store their position as a number of characters in the message's text
  nodes (`quote-range.ts`); visible text added to a code block would shift every
  quote after it. The same goes for any other text added to rendered markdown.

## Skill blocks

A closed `skill` block, the output of the built-in
[skill-creator](../backend/chat-search-tools.md), gets a **Save as skill** button
from the same renderer. It depends on the block alone, not on the skill selected
for that turn: revisions come from later turns without one.

- `SkillDraftContext` is null for guests and has the same scope as
  `ArtifactPreviewContext`.
- `ChatView` parses the block with `lib/skill-entry.ts`, which the ZIP import
  shares. Parser and `SkillEditor` load on the first press, not with the chat. An
  unreadable block opens with its whole text as the body and a hint; do not
  repair the YAML.
- `SkillEditor` with a `draft` compares the current name with the owned skills: a
  match turns saving into an update and says what it replaces, another name saves
  a new skill. The draft in the chat never learns about edits made in the editor.
- The fence has four backticks, because a skill often contains code blocks.

## Panel

- **One element, placed by CSS.** From `xl` up it stands beside the chat, below it
  covers the chat (`absolute inset-0`, relative to the view, so safe areas, title
  bar and banners stay outside). Moving an iframe in the DOM or rendering another
  tree per layout reloads it.
- **The chat column is `max-xl:invisible` while covered.** This takes it out of
  the focus order and keeps its layout and scroll position. A transition of
  `visibility` delays it until the panel has slid in. Until then, and while it
  slides out, the `z-10` children of the column are visible, hence the panel's
  `z-20`.
- **`run` is the iframe's `key`**, not the panel's. Opening and refreshing raise it,
  so the same code starts over; resizing and the animations do not touch it.
- **The width is a share of the view**, half by default, and state of the panel, so
  that dragging does not render the chat's rows. It is kept in `localStorage`
  (`pika.artifactPreviewWidth`, percent). The `clamp()` in `--preview-width` leaves
  the preview and the chat 384px each, in a smaller window as well; the separator
  applies the same limits to what it stores, and starts from the width on screen.
  Never give the width or the margin a transition: the edge would lag behind the
  pointer. The iframe takes no pointer events during a drag (`peer-active`), and
  the separator cancels `mousedown`: `select-none` alone lets WebKitGTK select the
  chat's text while dragging to the left.
- **Only the panel is animated** (`artifact-preview-in` and `-out` in `globals.css`):
  below `xl` its `transform`, from there on its `margin-right`, to which the chat
  column gives way as `flex-1`. Animating the width would lay out the running page
  in every frame. The keyframes have the same names in both layouts, inside and
  outside the media query; with others, crossing the breakpoint would play the
  animation again. A CSS transition with `@starting-style` would be shorter, but
  its `transitionend` cannot be relied on for the unmounting: none comes with a
  duration of 0, nor in WebKitGTK when the panel closes before its first frame.
- **Closed by the user, it stays as `closing`** until `animationend`. Meanwhile it is
  `inert` and no longer an open overlay, or the next Back would be lost on it. The
  separator ignores the pointer by then: after Escape in the middle of a drag it is
  still captured, and the edge sliding away from it would count as widening. For
  reduced motion set the duration to 0 and never remove the animation: no
  `animationend`, no unmounting.
- **Back and Escape** go through `data-pika-overlay="open"` and the panel's
  `onKeyDown`. While the focus is inside the iframe, the app gets no key events.
- **Focus** moves to the panel on opening and returns to the button as soon as the
  user closes it (`flushSync` first: an invisible button takes no focus). Automatic
  closing leaves the focus alone.
- **Closes by itself** on a change of topic and when `?m=` gets a new target, both
  during render and without the animation: the jump measures positions and needs
  the restored layout. Not whenever `?m=` is there: `router.replace` takes it out
  after a round trip, and until then the Preview button would seem dead.
- **Opening clears the selection.** Pressing a button keeps it, and the floating
  Quote button would lie on top of the panel.
- **The scroll position is not compensated.** Chromium's scroll anchoring keeps
  the block in place; WebKitGTK 2.54 leaves `scrollTop` alone. There, a skipped
  row above the viewport (`content-visibility: auto`, estimated at 400px) can get
  rendered a frame or two after the split view opens and push everything down. The
  slide avoids this: what remains is the visible text above the block wrapping
  into more lines, undone by closing. With reduced motion the chat narrows at once
  and it still happens. A fix belongs in `MessageList`: it takes a `scrollTop`
  changed from `ChatView` for the user scrolling and releases the pin. When testing
  one, record heights with a `ResizeObserver`; reading the layout after the click
  hides the problem.

## Known limits

`alert`, `confirm` and `prompt` do nothing, external images are not loaded, and
with reduced motion in WebKit the split view can move the reading position down
after jumping to a message (up to 869px measured on the Linux desktop app).
