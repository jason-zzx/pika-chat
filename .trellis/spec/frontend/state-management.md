# State Management

> Which state goes where. This is the single most consequential frontend
> convention in the project.

---

## The boundary

| Kind | Owner | Examples |
|---|---|---|
| Server state | TanStack Query | topics, assistants, messages, provider configs, the current user |
| Client state | Zustand | active model in the composer, per-conversation draft text |
| Shell chrome | cookie + leaf | sidebar open (`SidebarProvider`), theme (`ThemeSync` / `ThemeControl`) |
| Ephemeral UI state | `useState` | input focus, a popover's open flag, hover |
| URL state | the route | current topic id, settings tab |

**The rule: server data is never copied into Zustand.**

Once the same fact lives in two stores, they diverge. The bug shows up as a
stale sidebar after a rename, and it is fixed by manual syncing code that then
has to be maintained forever. Query already owns caching, invalidation,
refetching, and staleness — a Zustand mirror throws all of that away and
reimplements it worse.

If a component needs server data, it calls the query hook. Even if that means
two components call the same hook — Query deduplicates, that is what the shared
key is for.

---

## Choosing a home

Try in this order and stop at the first that fits:

1. **Can it be derived?** Then derive it. Do not store what you can compute.
2. **Does it belong in the URL?** Anything a user should be able to link to,
   refresh into, or reach with the back button. The current topic is URL state,
   not store state.
3. **Is it server data?** Query.
4. **Is it used by one component subtree?** `useState`, lifted only as far as
   needed.
5. **Is it genuinely global client state?** Zustand.

Most state that reaches step 5 is actually step 2 in disguise. Check again.

---

## Zustand conventions

One store per concern, in `stores/<concern>-store.ts`. Not one global store —
a single store means every consumer re-renders on every unrelated change.

Select narrowly. Subscribing to the whole store re-renders on every field:

```ts
// Good — re-renders only when sidebarOpen changes
const sidebarOpen = useUiStore((s) => s.sidebarOpen);

// Bad — re-renders on every store change
const { sidebarOpen } = useUiStore();
```

Actions live in the store next to the state they mutate, so a state transition
has one implementation rather than being reassembled at each call site.

Persist deliberately. If a store is persisted to `localStorage`, it needs a
version and a migration path — a shape change against persisted data yields a
white screen on upgrade, in a self-hosted product where you cannot clear the
user's storage for them.

---

## Persisted UI chrome (localStorage without Zustand)

Small view-chrome booleans that must survive reloads but are not server state
and not shared across components (sidebar section collapse, landed in
`09-09-topic-favorites` for the Topics/Favorite labels) do not need a Zustand
store. Read them with `useSyncExternalStore`:

```ts
// Wrong — react-hooks/set-state-in-effect is an ERROR in this repo,
// so "useState(default) + read localStorage in useEffect" does not lint.
const [open, setOpen] = useState(true);
useEffect(() => { setOpen(readStorage()); }, []); // ❌ lint error
```

Correct (reference: `assistant/AssistantTree.tsx`, module-level store):

- `getSnapshot` caches by the raw localStorage string so it returns a stable
  object identity (fresh objects every call = infinite re-render).
- `getServerSnapshot` returns the default constant — SSR and the hydration
  render both show the default, the persisted value adopts right after
  hydration. No mismatch.
- The write helper updates the cache, writes storage inside try/catch (private
  mode / quota must not break the toggle), then notifies listeners.

A component that only mounts after a click is never rendered on the server and can
read the value in a `useState` initializer instead (`chat/ArtifactPreviewPanel.tsx`,
the width of the split view). The rule for writes stays the same.

Zustand-persist is still the right tool when the state is genuinely shared
across components (composer store). For one-component chrome, the standalone
`useSyncExternalStore` store above is lighter and keeps Zustand out of the
render path.

---

## Server state that feels like client state

Two cases come up constantly in this product and both belong to Query:

**The selected model in the composer.** The *list* of available models is
server state — it is derived from provider configs and changes when an admin
edits one. The user's current pick is client state. Do not cache the list in
Zustand to avoid a refetch; if an admin revokes a shared provider, a stale
cached list lets the user select a model that will fail.

The pick is also the assistant's default. Selecting a model in the composer
PATCHes `assistants.defaultProviderConfigId` / `defaultModelId` immediately
(not on send). Seed a new topic from that pair; seed an existing topic from
the last assistant-message model, then the default. Do not seed a draft from
live `useChat` messages — those belong to another conversation. Do not PATCH
from the seed effect. Optimistic-update the assistant tree on that write so a
new topic opened before invalidate returns does not reseed empty.

**Topic titles.** Server state. The generation runner triggers best-effort
titling after a completed turn, even without a browser. `ChatPoolBridge`
invalidates the tree; it no longer requests a title from `onFinish` or
`data-topic`. Do not store titles in Zustand or couple Stop/`inFlight` to
titling. The title service preserves manual names.

**Active generation and recovery.** Server task identity/status is authoritative;
`useChat` and the chat pool own live rendering, Query owns persisted history
and task discovery. Seed history before `resumeStreamIsReplay` reconnect;
204 means refetch/reseed canonical history, not append a saved reply. Keep
healthy SPA subscriptions and deduplicate reconnects. History/detail/task
query keys include user ID. Confirmed account changes or successful sign-out
destroy document-owned state; auth loading/network errors do not. Pending
request IDs are looked up with GET after reload, never automatically POSTed.
The pool's `"draft"` key only ever holds an idle chat: `noteSendStarted`
moves a draft send under its own key (the sending `ChatView` follows it via
`draftChatId`) until `data-topic` files it under the topic, so a draft opened
meanwhile — another route, or a same-route leave trigger that resets the view
— never inherits the in-flight send's status or messages.
See [Chat Generation Lifecycle](../backend/chat-generation-lifecycle.md) for
wire shapes, failure behavior and verification requirements.

**Composer drafts.** Client state, keyed `topic:${topicId}` or
`draft:${assistantId}` (`none` if the assistant is unresolved). Switching
conversations restores that key; send writes `""` to the active key. Do not
copy titles or messages into the store.

Draft **text** (nothing else: attachments, quotes and image params stay
session-only) is also written through to localStorage by `setDraft`:

- One item per key, `pika.draft:<draftKey>` → `{ text, updatedAt }`; a
  whitespace-only value removes the item. Never fold drafts into the
  `pika-composer` persist blob: a whole-map write from one tab would overwrite
  another tab's drafts for other topics.
- Restored once per document by `composer-store.ts` at module load, via
  `setState` after `create`, so `getInitialState()` keeps `drafts: {}` and
  zustand's hydration snapshot matches the SSR HTML. Restoring inside the
  initial state would cause a textarea hydration mismatch.
- Expiry, applied at restore (expired items are removed): 14 days after the
  last edit, or `updatedAt < window.pikaNative.connectedSince` (the native
  shell switched servers since — see the native-shell guide).
- `discardComposerDrafts()` drops every stored and in-memory draft. The auth
  layout mounts `DiscardComposerDrafts`, so any arrival on an auth page
  (sign-out, expired-session full load, mid-session soft redirect) discards
  the previous session's drafts.
- The sidebar marks a topic row (`TopicRow`) and the "New topic" button with
  `Layout.tree.draft` when that key holds non-blank text, except for the chat
  that is currently open. A stream spinner takes precedence over the marker.
- Temporary chats use `temp-` prefixed keys (`composerDraftKey(..., true)`):
  `setDraft` keeps them in memory only (never writes `localStorage`), and
  `clearTemporaryDrafts()` wipes all `temp-*` entries across `drafts`,
  `attachments`, `quotes`, and `imageParams` on toggle-off, leave, or unmount.

**Active temporary chat (`src/stores/temporary-topic-store.ts`).** Narrow client
coordination store holding `temporaryTopicId` and a `leaveRequestCount` trigger
(never persisted). Because temporary chats intentionally keep the draft URL
(`/` or `/assistant/:a`) instead of promoting to `/assistant/:a/:t`, this store
coordinates `ChatView`, `TemporaryTopicGuard` (pathname change, same-route
New topic / home logo / header toggle clicks, `pagehide`, and
`window.pikaNative.setTemporaryTopic`), and `signOutAndReset()`. See
[Temporary Chat](../backend/temporary-chat.md).

**The current user and role.** Server state. A Server Component that already
called `resolveActor` should pass the identity down as props — that is the
shell's pattern. A client subtree that does not have those props fetches
with a query hook. Either way the session lives in one place; mirroring the
role into Zustand is how a client-side admin check ends up reading a stale
value — and a client-side admin check was never the real enforcement anyway.
See `.trellis/spec/backend/database-guidelines.md`.

---

## Forbidden

- Server data in Zustand.
- A single application-wide store.
- `useStore()` without a selector in a frequently rendering component.
- Context as a state manager for frequently changing values — every consumer
  re-renders. Context is fine for stable values like theme or a client
  instance.
- Storing derived values that could be computed from existing state.
