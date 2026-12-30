"use client";

import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  parseJsonEventStream,
  readUIMessageStream,
  uiMessageChunkSchema,
  type FileUIPart,
} from "ai";
import {
  MessageSquareDashedIcon,
  MessageSquarePlusIcon,
  Share2Icon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { flushSync } from "react-dom";

import { useSetAssistantDefaultModel } from "@/components/assistant/use-assistants";
import EmptyState from "@/components/common/EmptyState";
import InsetHeader from "@/components/layout/InsetHeader";
import { useAppNavigation } from "@/components/providers/NavigationProvider";
import { useAvailableModels } from "@/components/provider/use-available-models";
import type { SkillDraft } from "@/components/settings/skills/SkillEditor";
import ShareSelectionBar from "@/components/share/ShareSelectionBar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  activeGenerationForTopic,
  useActiveGenerations,
} from "@/hooks/use-active-generations";
import { useAccountUserId } from "@/hooks/use-account-user";
import { useInstanceMode } from "@/hooks/use-instance-mode";
import { useIsGuest } from "@/hooks/use-is-guest";
import { assistantKeys } from "@/lib/api/assistant-keys";
import { auxiliaryModel, prepareGuestTurn, type LocalTurn } from "@/lib/demo/selection";
import { GuestSend, stopDirectTurn, withBrowserWork } from "@/lib/demo/transport";
import { demoUsageKeys } from "@/hooks/use-demo-usage";
import { useAssistantToggle } from "@/hooks/use-assistant-toggle";
import { useAssistantTree } from "@/hooks/use-assistant-tree";
import { memoryKeys } from "@/hooks/use-memories";
import { useModelPreferences } from "@/hooks/use-model-preferences";
import { usePikaNative } from "@/hooks/use-pika-native";
import { useSkillBinding } from "@/hooks/use-skills";
import { useStableCallback } from "@/hooks/use-stable-callback";
import {
  deleteTopicMessage,
  listTopicMessages,
  regenerateTopicMessage,
  selectMessageVersion,
  stopChatStream,
  translateMessage,
} from "@/lib/api/chat";
import {
  apiErrorMessage,
  apiErrorMessageFromUnknown,
  isApiErrorEnvelope,
} from "@/lib/api/error-message";
import { compressTopic } from "@/lib/api/topic";
import {
  assistantDraftHref,
  assistantTopicHref,
  parseAssistantPath,
} from "@/lib/assistant-path";
import { attachmentLimitFor } from "@/lib/files/constants";
import { newId } from "@/lib/id";
import {
  forgetPendingGenerationRequest,
  rememberPendingGenerationRequest,
} from "@/lib/pending-generation-requests";
import { DEFAULT_ASSISTANT_ICON } from "@/lib/schemas/assistant";
import type {
  ChatFilePart,
  ChatHistoryData,
  ChatQuote,
  ChatRequest,
  ChatRequestPart,
  ChatUIMessage,
} from "@/lib/schemas/chat";
import { isShareable, shareKeyOf } from "@/lib/share/content";
import { initialShareSelection } from "@/lib/share/selection";
import { localTimeZone } from "@/lib/time-zone";
import type { TranslateTargetLanguageCode } from "@/lib/translate/languages";
import { consumeHitQueue } from "@/lib/search-hit-queue";
import { cn } from "@/lib/utils";
import {
  composerDraftKey,
  useComposerStore,
  type ComposerModelPick,
  type StagedAttachment,
} from "@/stores/composer-store";
import { useTemporaryTopicStore } from "@/stores/temporary-topic-store";
import {
  imageCapabilityFor,
  isImageGenerationModel,
} from "@/lib/image-capabilities";

import { useComposerAttachments } from "./use-composer-attachments";
import {
  ArtifactPreviewContext,
  type ArtifactPreview,
} from "./artifact-preview-context";
import ArtifactPreviewPanel from "./ArtifactPreviewPanel";
import ChatMapDialog from "./ChatMapDialog";
import Composer from "./Composer";
import { TOGGLE_ACTIVE_CLASS } from "./ComposerSelectTrigger";
import ErrorBlock from "./ErrorBlock";
import MessageList, { type MessageListHandle } from "./MessageList";
import { MessageAvailabilityContext } from "./message-availability";
import SearchHitNav from "./SearchHitNav";
import { SkillDraftContext } from "./skill-draft-context";
import type { SkillChoice, SkillMenu } from "./SkillPicker";
import {
  acquireChat,
  attachChatView,
  clearChatSeeded,
  deferStopUntilAnnounced,
  hasLiveChat,
  markChatSeeded,
  markHistorySeen,
  noteApprovalsChanged,
  noteRegenFinished,
  noteRegenGeneration,
  noteRegenStarted,
  noteSendStarted,
  resumeGeneration,
  retainApprovalStreamOnStop,
  type PoolEntry,
} from "./chat-pool";
import {
  buildRegenPlaceholder,
  insertRegenPlaceholder,
  removeRegenPlaceholder,
  upsertRegeneratedMessage,
  type RegenPlaceholderPlan,
  type RegenerateTargetRef,
} from "./regenerate-stream";
import { visibleLiveHistory } from "./live-history";
import {
  findAvailableModel,
  pairFromIds,
  sameModelPick,
} from "./model-pick";
import { reasoningEffortRequestValue } from "./reasoning-effort";
import { imageRequestParams } from "./image-params";
import { resolveComposerModel } from "./resolve-composer-model";
import {
  chatKeys,
  topicKeys,
  useChatHistory,
  useTopicDetail,
} from "./use-chat-history";

/**
 * Minimum spacing between reconnect attempts for one generation. A dropped
 * connection reports a local error each time, so this is what keeps the retry
 * from spinning while the network is down (chat task §6: no retry framework).
 */
const RESUME_RETRY_INTERVAL_MS = 5_000;

const SkillEditor = dynamic(() => import("@/components/settings/skills/SkillEditor"));

// Stable fallback for drafts with no image params yet: a fresh `{}` per
// selector call would re-render on every unrelated store change.
const EMPTY_IMAGE_PARAMS = {};

// InsetHeader sits on the sidebar surface, so its actions hover like sidebar rows.
const HEADER_ACTION_HOVER = "hover:bg-sidebar-accent dark:hover:bg-sidebar-accent";

function markAssistantOutcome(
  current: ChatUIMessage[],
  messageId: string | undefined,
  outcome: "stopped" | "failed",
  errorMessage?: string,
): ChatUIMessage[] {
  return current.map((message) =>
    message.id === messageId &&
    message.role === "assistant" &&
    (message.metadata?.outcome !== outcome ||
      (errorMessage !== undefined &&
        message.metadata.errorMessage !== errorMessage))
      ? {
          ...message,
          metadata: {
            ...message.metadata,
            outcome,
            ...(errorMessage === undefined ? {} : { errorMessage }),
          },
        }
      : message,
  );
}

/**
 * Edit-and-regenerate context threaded through `runRegeneration`: the
 * request path addresses the clicked (pre-edit) message, while the body
 * carries the new user version the server persists before streaming.
 */
type RegenerationEdit = {
  /** Path-parameter id: the clicked (pre-edit) message. */
  requestMessageId: string;
  /** New user-version payload for the request body's `edit` field. */
  message: ChatRequest["message"];
  /** Pre-edit message, restored when the stream never starts (AC8). */
  revert: ChatUIMessage;
};

/**
 * Error surface above the composer, in the same container the transcript uses
 * for a failed turn. Covers both pre-stream failures (the request never opened
 * a stream, so there is no message to hang the error on) and failed actions.
 */
function ComposerError({ text }: { text: string }) {
  return (
    <div className="shrink-0 px-4 pb-2">
      {/* Same centred column as the transcript and the composer, so a long
          provider payload cannot run wider than the conversation above it. */}
      <div className="mx-auto w-full max-w-[52.5rem]">
        <ErrorBlock text={text} />
      </div>
    </div>
  );
}

/**
 * Keeps the tab title on the same value as the header. Server metadata only
 * updates on real navigations, but the chat routes create topics, receive
 * generated titles, and apply renames entirely client-side
 * (history.replaceState). Rendering a hoisted <title> instead would create a
 * second title element alongside the one Next's metadata owns, and
 * document.title reads whichever comes first in document order — a race we
 * lose on some navigation paths. Writing document.title always mutates the
 * first <title> element, so there is a single effective writer.
 */
function DocumentTitle({ name }: { name: string | null }) {
  const tRoot = useTranslations("RootLayout");
  useEffect(() => {
    document.title =
      name === null
        ? tRoot("title")
        : tRoot("titleTemplate").replace("%s", name);
  }, [tRoot, name]);
  return null;
}

type ChatViewProps = {
  assistantId?: string;
  topicId?: string;
  topicTitle?: string;
  assistantDefaultProviderConfigId?: string | null;
  assistantDefaultModelId?: string | null;
};

export default function ChatView({
  assistantId: pageAssistantId,
  topicId: pageTopicId,
  topicTitle,
  assistantDefaultProviderConfigId,
  assistantDefaultModelId,
}: ChatViewProps) {
  const queryClient = useQueryClient();
  const userId = useAccountUserId();
  const guest = useIsGuest();
  const appNav = useAppNavigation();
  const t = useTranslations("Chat.MessageList");
  const tChat = useTranslations("Chat");
  const tLayout = useTranslations("Layout");
  const tTemporary = useTranslations("Chat.Temporary");
  const tShare = useTranslations("Chat.Share");
  const tAssistant = useTranslations("Assistant");
  const tCompression = useTranslations("Chat.Compression");
  const tCommon = useTranslations("Common");
  const tFiles = useTranslations("Files");
  const tErrors = useTranslations("Errors");
  const native = usePikaNative();
  const isNative = native !== null;
  const { embedded } = useInstanceMode();
  const tree = useAssistantTree();
  const models = useAvailableModels();
  const modelPreferences = useModelPreferences();
  const setAssistantDefault = useSetAssistantDefaultModel();
  const [createdTopicId, setCreatedTopicId] = useState<string | undefined>(
    undefined,
  );
  // Back from settings can remount the draft route at the promoted URL.
  // A still-mounted draft already owns the live reply; don't reseed it.
  const pathname = usePathname();
  const path = parseAssistantPath(pathname);
  const assistantId = pageAssistantId ?? path.assistantId;
  const topicId = pageTopicId ?? (createdTopicId ? undefined : path.topicId);
  // Pool key of this view's draft chat: "draft" while idle, the key
  // `noteSendStarted` hands back once a send starts, until `data-topic` moves
  // the chat under the created topic.
  const [draftChatId, setDraftChatId] = useState("draft");
  const [draftTemporary, setDraftTemporary] = useState(false);
  const [prevAssistantProp, setPrevAssistantProp] = useState(assistantId);
  if (assistantId !== prevAssistantProp) {
    setPrevAssistantProp(assistantId);
    if (draftTemporary) {
      setDraftChatId("draft");
      setCreatedTopicId(undefined);
      setDraftTemporary(false);
    }
  }
  // The stream announces a new topic before its URL changes. Temporary
  // topics stay on the draft URL for their entire lifetime.
  const activeTopicId = topicId ?? createdTopicId;
  const history = useChatHistory(userId, activeTopicId);
  const topicDetail = useTopicDetail(userId, activeTopicId);
  // Server-owned turns (chat task §6): the task identity, not this view's
  // local stream state, decides whether a reply is still being generated. The
  // query is scoped to the account, so a document that outlived an account
  // change can never read the previous account's active turns from cache.
  const activeGenerations = useActiveGenerations(
    userId,
    Boolean(activeTopicId),
  );
  const serverGeneration = activeGenerationForTopic(
    activeGenerations.data?.generations,
    activeTopicId,
  );
  // The chat pool keys a session-created topic under its real id (the pool
  // migrates the draft send's entry on `data-topic`), so this view must ask
  // for the same key or it would acquire a second, empty chat.
  const chatId = activeTopicId ?? draftChatId;
  const [streamId, setStreamId] = useState<string | null>(null);
  const [regenState, setRegen] = useState<{
    topic: string;
    streamId: string | null;
    streamingId: string;
  } | null>(null);
  // Leaving a session-created topic keeps this view mounted while its
  // regeneration loop keeps writing `regenState`: only the active topic's
  // regeneration may lock the composer or take the Stop button.
  const regen = regenState?.topic === activeTopicId ? regenState : null;
  const [actionError, setActionError] = useState<string | null>(null);
  // Bumped to focus the composer textarea ("edit this image" flow).
  const [composerFocusSignal, setComposerFocusSignal] = useState(0);
  // In-flight translation (R5): shows a placeholder at the target message's
  // translation slot until the one-shot request resolves.
  const [translating, setTranslating] = useState<{
    messageId: string;
    targetLang: TranslateTargetLanguageCode;
  } | null>(null);
  // Manual history compression: disable /compact until the request settles.
  const [compressing, setCompressing] = useState(false);
  const [compressConfirmOpen, setCompressConfirmOpen] = useState(false);
  // Share selection mode: version-group keys, null when not selecting. The
  // effective selection is always intersected with the current selectable
  // rows, so rows deleted elsewhere drop out without extra syncing.
  const [shareSelection, setShareSelection] = useState<Set<string> | null>(
    null,
  );
  const [shareIncludeAttachments, setShareIncludeAttachments] = useState(false);
  // The code as it was when its Preview button was pressed: regenerating,
  // switching versions or deleting the message leaves an open preview alone.
  const [preview, setPreview] = useState<{
    artifact: ArtifactPreview;
    run: number;
    /** Closed by the user; the panel is still sliding out. */
    closing: boolean;
  } | null>(null);
  const [skillDraft, setSkillDraft] = useState<SkillDraft | null>(null);
  const previewPanelRef = useRef<HTMLElement>(null);
  const previewTriggerRef = useRef<HTMLElement>(null);
  const [shareTopicId, setShareTopicId] = useState(activeTopicId);
  if (activeTopicId !== shareTopicId) {
    setShareTopicId(activeTopicId);
    setShareSelection(null);
    setPreview(null);
  }
  // Bumped on every send so MessageList scrolls the new message to the top
  // of the viewport and pins follow-output auto-scroll for the reply.
  const [sendSignal, setSendSignal] = useState(0);
  // Chat map: the dialog lists every message and jumps to the chosen one
  // through this handle, so all scroll knowledge stays in MessageList.
  const messageListRef = useRef<MessageListHandle>(null);
  const [chatMapOpen, setChatMapOpen] = useState(false);
  // Search-result deep link (`?m=<groupId>`): the message key to scroll to
  // and flash once the history has loaded.
  const searchParams = useSearchParams();
  const router = useRouter();
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // In-topic hit navigation: the search palette stashes the same-topic hit
  // queue in sessionStorage before a message jump; the `?m` effect consumes
  // it on the confirmed jump. Topic-scoped — cleared when the topic changes.
  const [hitNav, setHitNav] = useState<{ hits: string[]; index: number } | null>(null);
  const [hitNavTopic, setHitNavTopic] = useState(activeTopicId);
  if (hitNavTopic !== activeTopicId) {
    setHitNavTopic(activeTopicId);
    setHitNav(null);
  }
  // Last consumed `m` jump (`topicId:m`), so each result click consumes its
  // param exactly once even though this view is not remounted between
  // topic navigations.
  const consumedJumpRef = useRef<string | null>(null);
  // Whole-content-area drop zone (message list + composer): the enter/leave
  // counter keeps the overlay steady while the pointer crosses children —
  // dragenter/dragleave fire in pairs per element, so the zone is active
  // exactly while the counter is positive.
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [defaultModelError, setDefaultModelError] = useState<string | null>(
    null,
  );
  // Set when stop is pressed before the regenerate POST has returned its
  // stream id; the id is stopped as soon as it arrives (B5).
  const regenStopRequestedRef = useRef(false);
  // The pool entry whose send was stopped before its `data-topic`: the pool
  // stops the turn at the announce, and the view shows it stopped from the
  // click until that Chat settles.
  const [stopRequestedEntry, setStopRequestedEntry] =
    useState<PoolEntry | null>(null);
  // Set once the replaceState'd URL of a session-created topic is visible to
  // the router (usePathname), so a later same-tree navigation away from it
  // can be told apart from the render before the patch applied.
  const urlShownForCreatedTopic = useRef<string | null>(null);
  const seededModel = useRef<string | null>(null);
  const latestRef = useRef<{
    assistantId: string;
    topicId: string | undefined;
  }>({
    assistantId: assistantId ?? "",
    topicId,
  });

  const setDraft = useComposerStore((state) => state.setDraft);
  const pickedModel = useComposerStore((state) => state.pickedModel);
  const setPickedModel = useComposerStore((state) => state.setPickedModel);
  const reasoningEffort = useComposerStore((state) => state.reasoningEffort);
  const setReasoningEffort = useComposerStore(
    (state) => state.setReasoningEffort,
  );
  const recentAssistantId = useComposerStore((state) => state.recentAssistantId);
  const setRecentAssistantId = useComposerStore(
    (state) => state.setRecentAssistantId,
  );

  const assistants = tree.data?.assistants ?? [];
  const resolvedAssistantId = assistantId ?? recentAssistantId ?? assistants[0]?.id;
  const isTemporary = draftTemporary;
  const isTemporaryTopic = Boolean(createdTopicId && draftTemporary);
  // The grant belongs to this in-memory draft, not its changing draftKey.
  // Retain it across data-topic, but never across an assistant change or exit.
  const [knowledgeGrant, setKnowledgeGrant] = useState<string | null>(null);
  const temporaryKnowledge = isTemporary && knowledgeGrant === resolvedAssistantId;
  if (knowledgeGrant !== null && !temporaryKnowledge) setKnowledgeGrant(null);
  const draftKey = composerDraftKey(
    activeTopicId,
    resolvedAssistantId,
    isTemporary,
  );
  // Only the derived flag: the draft text itself is read by the Composer, so
  // typing does not re-render this view (and with it the message list).
  const draftHasText = useComposerStore(
    (state) => (state.drafts[draftKey] ?? "").trim().length > 0,
  );
  const quote = useComposerStore((state) => state.quotes[draftKey] ?? null);
  const setQuote = useComposerStore((state) => state.setQuote);
  const imageParams = useComposerStore(
    (state) => state.imageParams[draftKey] ?? EMPTY_IMAGE_PARAMS,
  );
  const setImageParams = useComposerStore((state) => state.setImageParams);
  // Image mode mirrors the composer: an image-output model takes a prompt
  // plus optional reference images — no search mode or reasoning effort.
  const pickedModelEntry = findAvailableModel(models.data, pickedModel);
  const imageMode =
    pickedModelEntry ? isImageGenerationModel(pickedModelEntry.outputModalities) : false;
  // Reference-image input limit from the shared capability table; 0 means
  // the image model takes no references and attachments stay stashed.
  const imageInputMax = pickedModelEntry && imageMode
    ?(imageCapabilityFor(pickedModelEntry.modelId).imageInput?.max ?? 0)
    : 0;
  const {
    attachments,
    addFiles,
    removeAttachment,
    retryAttachment,
    clearAttachments,
    restoreAttachments,
    stageReference,
  } = useComposerAttachments(draftKey, imageInputMax);
  // Attachments cleared on send are put back if the send fails before the
  // server accepts it (`data-topic`), so a retry needs no re-upload.
  const pendingSendAttachments = useRef<{
    key: string;
    attachments: StagedAttachment[];
  } | null>(null);
  // One idempotency key per send action (chat task §4/G2): minted on send,
  // held in sessionStorage so a lost confirmation can be resolved by request
  // id after a reload, and retired once the server confirmed the turn.
  const pendingSendRequestIdRef = useRef<string | null>(null);
  const resolvedAssistant = assistants.find((row) => row.id === resolvedAssistantId);
  // An unaccepted selection belongs to this account and assistant, never to
  // the user message, its versions or a reconnecting stream.
  const [skill, setSkill] = useState<(SkillChoice & { userId: string; assistantId: string }) | null>(null);
  const submittedSkill = useRef<typeof skill>(null);
  const { pending: skillSaving, set: setBinding } = useSkillBinding(resolvedAssistantId);
  const allowSkills = !guest && !isTemporary && !imageMode;
  if (skill && (!allowSkills || skill.userId !== userId || skill.assistantId !== resolvedAssistantId)) {
    setSkill(null);
  }
  const skills: SkillMenu | undefined = allowSkills && userId && resolvedAssistantId ? {
    assistantId: resolvedAssistantId,
    selected: skill ?? undefined,
    onSelect: (choice) => setSkill(choice ? { ...choice, userId, assistantId: resolvedAssistantId } : null),
    onToggle: skillSaving ? undefined : (binding) => {
      setActionError(null);
      setBinding({ id: resolvedAssistantId, ...binding }, {
        onError: (error) => setActionError(apiErrorMessage(error, tErrors, "actions.bindSkill")),
      });
    },
  } : undefined;
  function clearAcceptedSkill(submitted: typeof skill) {
    // The menu can already hold a new choice while an older POST is pending.
    if (submitted) setSkill((current) => current === submitted ? null : current);
  }
  const { pending: memorySaving, set: setMemory } = useAssistantToggle(resolvedAssistantId, "memoryEnabled");
  const { pending: knowledgeSaving, set: setKnowledge } = useAssistantToggle(resolvedAssistantId, "knowledgeEnabled");
  function toggleKnowledge(knowledgeEnabled: boolean) {
    if (!resolvedAssistantId) return;
    if (isTemporary) {
      setKnowledgeGrant(knowledgeEnabled ? resolvedAssistantId : null);
      return;
    }
    if (!resolvedAssistant || knowledgeSaving) return;
    setActionError(null);
    setKnowledge({ id: resolvedAssistant.id, knowledgeEnabled }, {
      onError: (error) => setActionError(apiErrorMessage(error, tErrors, "actions.saveKnowledgeSetting")),
    });
  }
  function toggleMemory(memoryEnabled: boolean) {
    if (!resolvedAssistant || isTemporary || memorySaving) return;
    setActionError(null);
    setMemory({ id: resolvedAssistant.id, memoryEnabled }, {
      onError: (error) => setActionError(apiErrorMessage(error, tErrors, "actions.saveMemorySetting")),
    });
  }
  // Once a session-created topic exists the topic's assistant is fixed; the
  // picker only belongs on a fresh draft (and never in mobile embed mode, where
  // the native Workspace Hub owns assistant switching).
  const showAssistantPicker =
    !embedded && assistantId === undefined && activeTopicId === undefined;
  // The home draft keeps the bare default tab title; every other chat route
  // (assistant draft, existing or session-created topic) gets a titled tab.
  const showDocumentTitle = !showAssistantPicker || isTemporary;
  const headerTitle = isTemporary
    ? tTemporary("title")
    : (topicDetail.data?.title ?? topicTitle ?? tChat("newTopic"));
  const headerSubtitle = pickedModelEntry
    ? `${pickedModelEntry.modelId} · ${pickedModelEntry.configName}`
    : null;
  const reportedTopicId = isTemporary ? null : (activeTopicId ?? null);
  const reportedTopicTitle = isTemporary
    ? null
    : (topicDetail.data?.title ?? topicTitle ?? null);

  useEffect(() => {
    native?.mobile?.reportChatState({
      assistantId: resolvedAssistantId ?? null,
      topicId: reportedTopicId,
      topicTitle: reportedTopicTitle,
      isTemporary,
    });
  }, [native, resolvedAssistantId, reportedTopicId, reportedTopicTitle, isTemporary]);

  const poolEntry = acquireChat(chatId);
  const {
    messages,
    status,
    error,
    sendMessage,
    stop,
    setMessages,
    clearError,
  } =
    // The pooled Chat owns the stream: leaving the topic keeps it alive in
    // the background, returning resubscribes to the still-accumulating
    // messages and the live status. Stream side effects are dispatched
    // two-level by the pool (see chat-pool.ts); this view registers its
    // handlers below.
    useChat<ChatUIMessage>({
      chat: poolEntry.chat,
      // Coalesce high-frequency stream chunks into ~20fps state updates so a
      // chatty provider cannot force a re-render (and a Streamdown reparse of
      // the streaming message) per chunk.
      throttle: 50,
    });

  /**
   * Retire this send's pending receipt. Called once the outcome is known —
   * either the durable generation id arrived (data-topic) or the turn ended.
   * A failure keeps it: the server may still have accepted the request.
   */
  function forgetSendReceipt(): void {
    const requestId = pendingSendRequestIdRef.current;
    if (requestId === null) {
      return;
    }
    pendingSendRequestIdRef.current = null;
    if (userId !== null) {
      forgetPendingGenerationRequest(userId, requestId);
    }
  }

  // View-level stream handlers, registered with the pool below. The stable
  // wrappers always invoke the latest render's closure, so the registration
  // effect only re-runs when the chat id changes.
  const handlePoolData = useStableCallback(
    (part: { type: string; data?: unknown }) => {
      if (part.type !== "data-topic") {
        return;
      }
      const { topicId: streamTopicId, streamId: newStreamId } = part.data as {
        topicId: string;
        streamId: string;
      };
      latestRef.current.topicId = streamTopicId;
      if (!topicId) setCreatedTopicId(streamTopicId);
      // The pool just moved the send's chat off its draft key.
      setDraftChatId("draft");
      pendingSendAttachments.current = null;
      clearAcceptedSkill(submittedSkill.current);
      submittedSkill.current = null;
      if (draftTemporary && createdTopicId === undefined) {
        useTemporaryTopicStore.getState().setTemporaryTopic(streamTopicId);
      }
      // The server's confirmation arrived, so the pending receipt has done its
      // job: the durable generation id is the recovery handle from here on.
      forgetSendReceipt();
      // B8: the live local stream is newer than anything the just-enabled
      // history query can return for the new topic; mark the pooled chat as
      // already seeded so the mid-session fetch cannot clobber the stream.
      // Later explicit reseeds (regen/delete/select) clear the marker first.
      markChatSeeded(poolEntry, streamTopicId);
      setStreamId(newStreamId);
      if (draftTemporary) {
        // Temporary chats stay on the draft URL so reloads, bookmarks, and
        // browser history never capture an ephemeral topic id.
        return;
      }
      const assistant = latestRef.current.assistantId;
      if (assistant.length === 0) {
        return;
      }
      // Pass null, not window.history.state: Next's history patch treats
      // state carrying its __NA marker as an internal call and skips
      // syncing the router (canonicalUrl would stay on the draft URL and
      // New topic would become a same-page no-op). With null the patch
      // copies the internals over itself and adopts the topic URL.
      window.history.replaceState(
        null,
        "",
        assistantTopicHref(assistant, streamTopicId),
      );
      appNav.recordPromotedTopic(assistant, streamTopicId);
    },
  );
  const handlePoolFinish = useStableCallback((event: { isError: boolean }) => {
    setStopRequestedEntry(null);
    const pending = pendingSendAttachments.current;
    if (pending && event.isError) {
      restoreAttachments(pending.key, pending.attachments);
    }
    pendingSendAttachments.current = null;
    if (!event.isError) {
      forgetSendReceipt();
    }
    // A failed turn is stamped locally so the failure shows at once, but
    // the reason lives in the persisted row. Clearing the seed guard lets
    // the pool's finish-time invalidation replace it, so the live view
    // shows the same error a reload would instead of the generic
    // fallback. A guest reconnect may have seen only a direct generation's
    // placeholder: its answer is submitted once, not streamed through the site.
    if (event.isError || (guest && poolEntry.resumeInFlight)) {
      clearChatSeeded(poolEntry);
    }
    void queryClient.invalidateQueries({ queryKey: demoUsageKeys.all });
  });

  useEffect(() => {
    return attachChatView(chatId, {
      onData: handlePoolData,
      onFinish: handlePoolFinish,
    });
  }, [chatId, handlePoolData, handlePoolFinish]);

  const serverGenerationId = serverGeneration?.id;
  // The stop handle is DERIVED, never mirrored into state: the server's active
  // list is the authority for "is this topic still generating?", and copying it
  // into local state would need a setState-in-effect and could go stale. It
  // also outranks this view's remembered id, which can name a turn that already
  // ended while another one (another tab) is now running.
  const effectiveStreamId =
    serverGeneration?.id ?? streamId ?? poolEntry.generationId ?? null;
  const stopPending = stopRequestedEntry === poolEntry;

  useEffect(() => {
    if (assistantId) {
      setRecentAssistantId(assistantId);
    }
  }, [assistantId, setRecentAssistantId]);

  useEffect(() => {
    if (createdTopicId === undefined) {
      return;
    }
    if (path.topicId === createdTopicId) {
      urlShownForCreatedTopic.current = createdTopicId;
      return;
    }
    if (urlShownForCreatedTopic.current !== createdTopicId) {
      return;
    }
    // The URL pointed at the session-created topic and no longer does. The
    // router still holds the draft route tree (the topic id only reached the
    // URL via history.replaceState), so navigating to the draft URL — the
    // New topic button, or deleting this topic and being routed to a fresh
    // draft — diffs to the same tree and does not remount this view. Reset
    // to a clean draft state instead of showing the old topic's messages.
    // The old topic's chat keeps its own pooled messages (its stream may
    // still be running); the fresh "draft" chat is what renders next.
    urlShownForCreatedTopic.current = null;
    setCreatedTopicId(undefined);
    setStreamId(null);
  }, [path.topicId, createdTopicId]);

  // Same-route leave triggers may not change the pathname: drop a temporary
  // chat or an unannounced draft send (the pool finishes it in the background).
  const resetDraftChat = useStableCallback(() => {
    if (!isTemporary && draftChatId === "draft") {
      return;
    }
    setDraftChatId("draft");
    setCreatedTopicId(undefined);
    setDraftTemporary(false);
    setStreamId(null);
    setRegen(null);
    setActionError(null);
  });

  useEffect(() => {
    return useTemporaryTopicStore.subscribe((state, prev) => {
      if (state.leaveRequestCount !== prev.leaveRequestCount) {
        resetDraftChat();
      }
    });
  }, [resetDraftChat]);

  useEffect(() => {
    if (!isTemporary) {
      return;
    }
    return () => {
      useComposerStore.getState().clearTemporaryDrafts();
    };
  }, [isTemporary]);

  useEffect(() => {
    if (!activeTopicId || !history.data) {
      return;
    }
    const snapshot = history.data.messages;
    if (poolEntry.seededFor === activeTopicId || hasLiveChat(chatId)) {
      // The chat's own messages are newer than this snapshot: already seeded,
      // or a background stream/regen owns them. In the latter case the seed
      // marker is deliberately NOT set: the finish-time invalidation brings the
      // persisted (canonical) view and this effect then reseeds once with it.
      // Either way the snapshot is passed over for good, so a later reseed
      // that only clears the marker waits for a fresh one.
      markHistorySeen(poolEntry, snapshot);
      return;
    }
    if (poolEntry.seededFrom !== snapshot) {
      setMessages(snapshot);
      markHistorySeen(poolEntry, snapshot);
    }
    // The marker waits for a history fetch still in flight: the mount refresh,
    // or the finish-time one of a turn that ended while this topic was away.
    // The cache shows the topic at once, but it can predate that turn — the
    // previous version, or its empty placeholder from a mid-turn visit — and a
    // marker set now would block the newer snapshot for the whole visit.
    if (!history.isFetching) {
      markChatSeeded(poolEntry, activeTopicId);
    }
  }, [
    history.data,
    history.isFetching,
    setMessages,
    activeTopicId,
    chatId,
    poolEntry,
  ]);

  const manualRegen = regen !== null;
  const refetchActiveGenerations = activeGenerations.refetch;
  // A successful discovery refresh must retry a failed reconnect even when
  // structural sharing preserves the same generation id/status. Reuse the
  // existing visible-page polling/focus events; no extra retry timer.
  const discoveryUpdatedAt = activeGenerations.dataUpdatedAt;
  // Reconnect attempts per generation, rate-limited: a down network makes the
  // SDK report a local error each time, and without this the retry would spin.
  const lastResumeAttemptRef = useRef<{ id: string; at: number } | null>(null);
  // Generations whose reconnect the server refused (401/403/404/410): never
  // re-attempted, however often discovery still lists them.
  const refusedGenerationIdsRef = useRef(new Set<string>());
  useEffect(() => {
    // Seed BEFORE resume (chat task §6). A reconnecting view must start from
    // the persisted history — including the placeholder row the server's
    // prefix will update in place — otherwise the resumed answer replaces the
    // conversation with just the live turn. The marker is read here, not in
    // render: the seed effect above sets it earlier in this same commit.
    if (
      !activeTopicId ||
      !serverGenerationId ||
      poolEntry.seededFor !== activeTopicId
    ) {
      return;
    }
    if (manualRegen) {
      // The manual regeneration loop owns this turn's messages; opening the
      // SDK reconnect as well would consume the same answer twice.
      return;
    }
    if (hasLiveChat(chatId)) {
      // Something already consumes a turn into this chat: a send (also one
      // whose `data-topic` has not named its generation yet — discovery can
      // list an admitted turn first), a regenerate loop that outlived the
      // view that started it, or a reconnect. A second consumer would write
      // the same answer twice. A local error — a dropped connection, not a
      // failed turn — is not busy and falls through to re-attempt: the
      // generation target survived the error for exactly this. Testing for
      // "not error" would miss it: the transcript marks the turn failed and
      // clearError() flips the status back to "ready" shortly after. A
      // reconnect still opening also reads "ready"; resumeGeneration dedupes
      // it via resumeInFlight.
      return;
    }
    if (refusedGenerationIdsRef.current.has(serverGenerationId)) {
      return;
    }
    const previousAttempt = lastResumeAttemptRef.current;
    if (
      previousAttempt?.id === serverGenerationId &&
      Date.now() - previousAttempt.at < RESUME_RETRY_INTERVAL_MS
    ) {
      return;
    }
    lastResumeAttemptRef.current = {
      id: serverGenerationId,
      at: Date.now(),
    };
    let cancelled = false;
    void resumeGeneration(chatId, serverGenerationId).then((outcome) => {
      if (outcome === "refused") {
        refusedGenerationIdsRef.current.add(serverGenerationId);
      }
      if (cancelled || outcome === undefined) {
        return;
      }
      // 204 or refused: nothing is live for us any more (the turn settled
      // between discovery and the reconnect, or the target is gone/forbidden).
      // Refresh the authoritative list; the effect below then loads the
      // canonical history.
      void refetchActiveGenerations();
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeTopicId,
    serverGenerationId,
    poolEntry,
    // Re-runs this effect on the commit where the seed effect sets the marker:
    // that seed may write no new messages, so nothing else would re-render.
    history.isFetching,
    manualRegen,
    chatId,
    status,
    refetchActiveGenerations,
    discoveryUpdatedAt,
  ]);

  // A turn we were following is gone from the server's active list: it
  // finished, failed or was stopped while this view was not reading its
  // stream. Reseed the canonical history so a missed terminal chunk cannot
  // leave a partial answer on screen.
  const lastServerGenerationIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastServerGenerationIdRef.current;
    if (serverGenerationId) {
      lastServerGenerationIdRef.current = serverGenerationId;
      return;
    }
    if (previous === null || !activeTopicId) {
      return;
    }
    lastServerGenerationIdRef.current = null;
    if (hasLiveChat(chatId)) {
      // The local stream is still finishing; its teardown reseeds.
      return;
    }
    clearChatSeeded(poolEntry);
    void queryClient.invalidateQueries({
      queryKey: chatKeys.history(userId, activeTopicId),
    });
  }, [
    serverGenerationId,
    activeTopicId,
    chatId,
    poolEntry,
    queryClient,
    userId,
  ]);

  /** Scroll to a message and flash it for 2s. Shared by the search-result
   * deep link and the in-topic hit navigator. */
  function flashMessage(key: string) {
    messageListRef.current?.scrollToMessage(key);
    // Track the timer: rapid prev/next clicks would otherwise let an older
    // timeout clear a newer flash early.
    if (flashTimeoutRef.current !== null) {
      clearTimeout(flashTimeoutRef.current);
    }
    setHighlightKey(key);
    flashTimeoutRef.current = setTimeout(() => setHighlightKey(null), 2000);
  }

  function goToHit(index: number) {
    const key = hitNav?.hits[index];
    if (!hitNav || key === undefined) {
      return;
    }
    setHitNav({ ...hitNav, index });
    flashMessage(key);
  }

  // Search-result deep link: `?m=<groupId>` scrolls to the message and
  // flashes it once the history has seeded, then the param is stripped so a
  // refresh does not re-jump. Consumed once per (topic, key) pair; a missing
  // (deleted) target simply no-ops inside scrollToMessage, and an empty topic
  // strips the param without scrolling rather than leaving it stuck. setState
  // runs in the rAF callback — a synchronous setState here violates
  // react-hooks/set-state-in-effect.
  const targetMessageKey = searchParams.get("m");
  const targetVersion = searchParams.get("v");
  // On narrow screens the preview would cover the target. Closed here rather
  // than in the jump, which measures positions in the restored layout. Only for
  // a new target: the param stays for a moment after the jump, and a preview
  // opened by then has to stay open.
  const [previewJumpKey, setPreviewJumpKey] = useState(targetMessageKey);
  if (targetMessageKey !== previewJumpKey) {
    setPreviewJumpKey(targetMessageKey);
    if (targetMessageKey !== null) {
      setPreview(null);
    }
  }
  useEffect(() => {
    if (targetMessageKey === null) {
      // Param stripped after a jump (or never present): re-arm so clicking
      // the same result again jumps again instead of hitting the guard.
      consumedJumpRef.current = null;
      return;
    }
    if (activeTopicId === undefined) {
      return;
    }
    const jumpKey = `${activeTopicId}:${targetMessageKey}`;
    if (consumedJumpRef.current === jumpKey) {
      return;
    }
    if (targetVersion !== null) {
      // Memory links refer to an exact version. Never highlight its replacement,
      // even if selection changed between the click and the history fetch.
      if (history.isFetching || !history.data) return;
      if (!history.data.messages.some((item) => item.id === targetVersion && shareKeyOf(item) === targetMessageKey)) {
        consumedJumpRef.current = jumpKey;
        requestAnimationFrame(() => setActionError(tErrors("memory.unavailable")));
        router.replace(pathname);
        return;
      }
      if (!messages.some((item) => item.id === targetVersion)) return;
    }
    if (messages.length === 0) {
      // Nothing to scroll to. Wait while the history is still loading or the
      // seed has not landed yet; strip only once the topic settled empty.
      if (!history.data || history.data.messages.length > 0) {
        return;
      }
      consumedJumpRef.current = jumpKey;
      router.replace(pathname);
      return;
    }
    consumedJumpRef.current = jumpKey;
    const key = targetMessageKey;
    const topic = activeTopicId;
    requestAnimationFrame(() => {
      flashMessage(key);
      // Only this confirmed-jump branch consumes the palette's hit queue
      // (never the empty-topic/loading exits above). A fresh jump without a
      // queue also clears any stale navigator.
      setHitNav(consumeHitQueue(topic, key));
    });
    router.replace(pathname);
  }, [targetMessageKey, targetVersion, activeTopicId, messages, history.data, history.isFetching, pathname, router, tErrors]);

  useEffect(() => {
    const key = topicId ?? `draft:${resolvedAssistantId ?? "none"}`;
    if (topicId && history.isPending) {
      return;
    }
    if (models.data === undefined) {
      return;
    }
    if (modelPreferences.isPending) {
      return;
    }
    if (!resolvedAssistant && tree.isPending) {
      return;
    }
    if (seededModel.current === key) {
      return;
    }
    const historyMessages = topicId ? (history.data?.messages ?? []) : [];
    const last = historyMessages.findLast((message) =>
      message.role === "assistant" &&
      (guest || (message.metadata?.providerConfigId && message.metadata.modelId)),
    )?.metadata;
    const local = guest && last?.localModelId
      ? models.data.find((model) => model.id === last.localModelId)
      : undefined;
    const fromHistory = local
      ? pairFromIds(local.configId, local.modelId)
      : pairFromIds(last?.providerConfigId, last?.modelId);
    const fromAssistant = resolvedAssistant
      ? pairFromIds(
          resolvedAssistant.defaultProviderConfigId,
          resolvedAssistant.defaultModelId,
        )
      : pairFromIds(
          assistantDefaultProviderConfigId,
          assistantDefaultModelId,
        );
    const fromUserDefault = pairFromIds(
      modelPreferences.data?.chat?.providerConfigId,
      modelPreferences.data?.chat?.modelId,
    );
    seededModel.current = key;
    setPickedModel(
      resolveComposerModel({
        topicLastAssistantPair: fromHistory,
        assistantDefaultPair: fromAssistant,
        userDefaultPair: fromUserDefault,
        available: models.data,
      }),
    );
  }, [
    assistantDefaultModelId,
    assistantDefaultProviderConfigId,
    guest,
    history.data?.messages,
    history.isPending,
    modelPreferences.data,
    modelPreferences.isPending,
    models.data,
    resolvedAssistant,
    resolvedAssistantId,
    setPickedModel,
    topicId,
    tree.isPending,
  ]);

  useEffect(() => {
    if (reasoningEffort !== null &&
      (!pickedModelEntry?.reasoning || !pickedModelEntry.reasoningOptions.includes(reasoningEffort))) {
      setReasoningEffort(null);
    }
  }, [pickedModelEntry, reasoningEffort, setReasoningEffort]);

  // A stream failure arrives as plain text — the sanitized provider detail the
  // server also persisted — so the transcript can show the real reason at once.
  // A pre-stream failure carries our JSON envelope instead, and belongs to the
  // composer banner below; stamping its body onto the message would put raw
  // envelope JSON in the transcript.
  const liveMessageId = serverGeneration?.assistantMessageId ?? undefined;
  const streamErrorMessage =
    error instanceof Error && !isApiErrorEnvelope(error)
      ? error.message
      : undefined;

  useEffect(() => {
    if (status !== "error") {
      return;
    }
    // After a reload during a mid-list regeneration the live message is not
    // the tail; marking the tail would fail a completed answer.
    setMessages((current) =>
      markAssistantOutcome(
        current,
        current.some((message) => message.id === liveMessageId)
          ? liveMessageId
          : current.at(-1)?.id,
        "failed",
        streamErrorMessage,
      ),
    );
  }, [setMessages, status, streamErrorMessage, liveMessageId]);

  // The transcript is where a failed turn shows its reason. Once it is rendered
  // there the latched send error has nothing left to say, and dropping it stops
  // it resurfacing later — the latch is otherwise never cleared, and a
  // regenerate swaps the failed message for an outcome-less placeholder, which
  // used to make the stale error flash as a composer banner mid-request.
  //
  // A failed turn already carries its reason in the transcript, so repeating it
  // above the composer is noise; this also gates the banner below. A pre-stream
  // failure leaves no message behind, so its banner stays the only feedback.
  const failureMessage =
    messages.find((message) => message.id === liveMessageId) ??
    messages[messages.length - 1];
  const failureShownInTranscript =
    failureMessage?.role === "assistant" &&
    failureMessage.metadata?.outcome === "failed";

  useEffect(() => {
    if (error !== undefined && failureShownInTranscript) {
      clearError();
    }
  }, [error, failureShownInTranscript, clearError]);

  // The server's active turn is authoritative (R3): after a reload, or while a
  // reconnect is still opening, the composer must already show Stop and refuse
  // context mutations instead of trusting only this view's local stream state.
  const serverActive = serverGeneration !== undefined;
  const inFlight =
    status === "submitted" ||
    status === "streaming" ||
    manualRegen ||
    serverActive;
  // The first send of a new topic: its draft key retires on `data-topic`.
  const composerLocked = inFlight && activeTopicId === undefined;
  // Only `ready` attachments are sent; while anything is uploading (or failed)
  // sending is held back so the user never silently drops an attachment.
  const readyAttachments = attachments.filter(
    (attachment): attachment is StagedAttachment & { url: string } =>
      attachment.status === "ready" && attachment.url !== undefined,
  );
  const attachmentsSettled = attachments.every(
    (attachment) => attachment.status === "ready",
  );
  // Image models without imageInput take no attachments at all: staged chips
  // stay put (a switch back to a chat model restores them) and cannot block
  // or join the send.
  const sendsAttachments = !imageMode || imageInputMax > 0;
  // The cap is only enforced when a chip is staged, so chips restored after a
  // failed send, or kept across a switch to a lower-cap image model, can
  // exceed it; the server would reject that send.
  const canStartTurn = !inFlight && !memorySaving && !knowledgeSaving && !skillSaving && (!topicId || history.isSuccess);
  const canSend =
    canStartTurn &&
    (imageMode
      ? draftHasText
      : draftHasText || readyAttachments.length > 0 || skill !== null) &&
    (!sendsAttachments ||
      (attachmentsSettled &&
        attachments.length <= attachmentLimitFor(imageInputMax))) &&
    Boolean(resolvedAssistantId) &&
    Boolean(pickedModel);
  // Delete/select do not need a model; regenerate paths check pickedModel
  // themselves (a user without providers must still be able to delete).
  const canActOnMessages = canStartTurn && !!activeTopicId;
  // The version the server is generating. Delete/select stay available during
  // a turn (the server locks only this version, and deletes until the context
  // is sent), once this view holds the version under its server id.
  const canMutateMessages =
    Boolean(activeTopicId) &&
    (!topicId || history.isSuccess) &&
    (!inFlight || messages.some((message) => message.id === liveMessageId));

  function handleModelChange(pick: ComposerModelPick | null) {
    const previous = pickedModel;
    const key = topicId ?? `draft:${resolvedAssistantId ?? "none"}`;
    seededModel.current = key;
    setPickedModel(pick);
    setDefaultModelError(null);
    if (!pick || !resolvedAssistantId) {
      return;
    }
    const stored = pairFromIds(
      resolvedAssistant?.defaultProviderConfigId,
      resolvedAssistant?.defaultModelId,
    );
    if (sameModelPick(pick, stored)) {
      return;
    }
    const selected = findAvailableModel(models.data, pick);
    if (guest && !selected) return;
    setAssistantDefault.mutate(
      {
        id: resolvedAssistantId,
        defaultProviderConfigId: pick.configId,
        defaultModelId: pick.modelId,
        ...(guest && { localModel: selected?.provenance === "own"
          ? { providerConfigId: pick.configId, modelId: pick.modelId } : null }),
      },
      {
        onError: (caught, variables) => {
          const current = useComposerStore.getState().pickedModel;
          if (
            current?.configId !== variables.defaultProviderConfigId ||
            current?.modelId !== variables.defaultModelId
          ) {
            return;
          }
          setPickedModel(previous);
          setDefaultModelError(
            apiErrorMessage(caught, tErrors, "actions.saveDefaultModel"),
          );
        },
      },
    );
  }

  function refreshBrowserTitle(topicId: string) {
    void queryClient.invalidateQueries({ queryKey: topicKeys.detail(userId, topicId) });
    void queryClient.invalidateQueries({ queryKey: assistantKeys.all });
  }

  async function handleStop() {
    if (regen) {
      if (regen.streamId) {
        if (stopDirectTurn(regen.streamId)) return;
        try {
          await stopChatStream(regen.streamId);
        } catch {
          // Unknown or already finished streams are NOT_FOUND.
        }
      } else {
        // The regenerate POST has not returned a stream id yet; stop it as
        // soon as runRegeneration receives one.
        regenStopRequestedRef.current = true;
      }
      if (regen.streamingId.length > 0) {
        setMessages((current) =>
          markAssistantOutcome(current, regen.streamingId, "stopped"),
        );
      }
      // The server ends the stream; runRegeneration's teardown reseeds.
      return;
    }
    if (deferStopUntilAnnounced(poolEntry)) {
      // Not announced yet: no id to stop, and aborting the fetch would leave
      // the admitted turn running. The pool stops it at `data-topic`.
      setStopRequestedEntry(poolEntry);
      return;
    }
    // A resumed view never saw this stream's `data-topic`: the stream id
    // state is empty, so fall back to the task identity discovery handed us.
    const activeStreamId = effectiveStreamId ?? poolEntry.generationId;
    if (activeStreamId) {
      // A direct turn must keep the POST subscription alive until its partial
      // SDK response has been saved. The outer terminal chunk stops the UI.
      if (stopDirectTurn(activeStreamId)) return;
      const waitForCard = retainApprovalStreamOnStop(poolEntry, activeStreamId);
      try {
        await stopChatStream(activeStreamId);
        if (waitForCard) return;
      } catch {
        // Unknown or already finished streams are NOT_FOUND; still stop locally.
      }
    }
    await stop();
    // Mark the row the server said it is producing: after a reload that is a
    // mid-list answer, not the tail.
    setMessages((current) =>
      markAssistantOutcome(
        current,
        serverGeneration?.assistantMessageId ?? current.at(-1)?.id,
        "stopped",
      ),
    );
    // The server has the authoritative answer to "did it stop?" — refresh the
    // discovery query so a still-running turn cannot reappear as active.
    void activeGenerations.refetch();
  }

  /**
   * Resync the message list from the server. Must run only after any stream
   * has fully ended (including server-side persistence): clearing the chat's
   * seed marker re-arms the seed effect, and the next history refetch
   * replaces local messages with the persisted selected-version view.
   */
  function reseedHistory(topic: string) {
    void queryClient.invalidateQueries({ queryKey: memoryKeys.all(userId) });
    clearChatSeeded(poolEntry);
    void queryClient.invalidateQueries({
      queryKey: chatKeys.history(userId, topic),
    });
  }

  /**
   * Shows a delete/select. While a turn streams into this chat the seed guard
   * blocks the reseed, so every row is taken from the server except the
   * version being generated, whose local copy is newer than any checkpoint.
   * When its group now shows another version the live copy is still kept
   * (appended; `visibleLiveHistory` hides it): both stream writers locate it
   * by id, and a missing one would be appended by the SDK or written over the
   * regenerate target row by the regenerate loop.
   */
  async function resyncAfterMutation(topic: string) {
    if (!hasLiveChat(chatId)) {
      reseedHistory(topic);
      return;
    }
    // fetchQuery would join a fetch already in flight, which may predate the
    // mutation; cancel it so the history read happens after the write.
    await queryClient.cancelQueries({ queryKey: chatKeys.history(userId, topic) });
    const fresh = await queryClient.fetchQuery({
      queryKey: chatKeys.history(userId, topic),
      queryFn: () => listTopicMessages(topic),
    });
    setMessages((current) => {
      const live = current.find((message) => message.id === liveMessageId);
      if (!live) {
        return fresh.messages;
      }
      return fresh.messages.some((message) => message.id === live.id)
        ? fresh.messages.map((message) => (message.id === live.id ? live : message))
        : [...fresh.messages, live];
    });
  }

  async function runRegeneration(
    topic: string,
    target: RegenerateTargetRef,
    targetIndex: number,
    pick: ComposerModelPick,
    plan: RegenPlaceholderPlan | null,
    edit?: RegenerationEdit,
  ) {
    // Pool bookkeeping: the regen loop updates messages outside the Chat
    // stream, so without this the entry could be evicted mid-regen and the
    // sidebar icon would not show.
    noteRegenStarted(topic);
    const failStart = (caught?: unknown) => {
      // The stream never started: nothing changed server-side, so put the
      // replaced version back instead of leaving an orphan placeholder (B5).
      // An edit submission additionally restores the pre-edit user message
      // (AC8): a pre-stream failure (network/validation) persisted nothing.
      // The reseed below converges either way.
      if (edit) {
        setMessages((current) =>
          current.map((entry) =>
            entry.id === edit.message.id ? edit.revert : entry,
          ),
        );
      }
      if (plan) {
        setMessages((current) => removeRegenPlaceholder(current, plan));
      }
      setRegen(null);
      setActionError(
        caught === undefined
          ? tErrors("actions.regenerate")
          : apiErrorMessage(caught, tErrors, "actions.regenerate"),
      );
      noteRegenFinished(topic);
      reseedHistory(topic);
    };
    const selected = findAvailableModel(models.data, pick);
    const effort = reasoningEffortRequestValue(selected, reasoningEffort);
    // Regeneration inherits the composer's current search mode, matching the
    // existing rule that it uses the composer's current model and effort.
    const searchMode = useComposerStore.getState().searchMode;
    // Same inheritance for image mode: the current draft's imageParams,
    // sanitized against the regenerated pick's capability table. Non-image
    // models (and a fully-stale sanitize) omit the key.
    const image = selected && isImageGenerationModel(selected.outputModalities)
      ? imageRequestParams(
          useComposerStore.getState().imageParams[draftKey] ??
            EMPTY_IMAGE_PARAMS,
          pick.modelId,
        )
      : undefined;
    // One idempotency key for this regenerate/edit action (G2): kept for the
    // receipt lookup if the confirmation never reaches this tab.
    const requestId = newId();
    if (userId !== null) {
      rememberPendingGenerationRequest({ requestId, userId });
    }
    let response: Response;
    let local: LocalTurn | undefined;
    try {
      const input = {
        requestId,
        providerConfigId: pick.configId,
        modelId: pick.modelId,
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
        searchMode,
        ...(skill ? { skillId: skill.id } : {}),
        ...(image ? { image } : {}),
        ...(edit ? { edit: edit.message } : {}),
        ...(temporaryKnowledge ? { temporaryKnowledge: true } : {}),
        timeZone: localTimeZone(),
      };
      const prepared = guest
        ? await prepareGuestTurn(input, selected, refreshBrowserTitle)
        : { body: input, local: undefined };
      local = prepared.local;
      response = await regenerateTopicMessage(
        topic,
        // The path addresses the old version, not the new edit id.
        edit?.requestMessageId ?? target.id,
        prepared.body,
      );
    } catch (caught) {
      failStart(caught);
      return;
    }
    if (!response.body) {
      failStart();
      return;
    }
    clearAcceptedSkill(skill);
    const regenStreamId = response.headers.get("x-pika-stream-id");
    if (regenStreamId && userId !== null) {
      // Confirmed: the durable generation id is the recovery handle now, so the
      // receipt has done its job.
      forgetPendingGenerationRequest(userId, requestId);
    }
    if (regenStreamId) {
      // Register the task this loop consumes: discovery must not open an SDK
      // consumer of the same answer in parallel (chat task §5/R6).
      noteRegenGeneration(topic, regenStreamId);
    }
    setRegen({
      topic,
      streamId: regenStreamId,
      streamingId: plan?.placeholder.id ?? "",
    });
    // Same submit-time refresh as a send: the loop, not the SDK, consumes this
    // turn, so discovery must catch up on its own.
    void activeGenerations.refetch();
    if (regenStopRequestedRef.current) {
      regenStopRequestedRef.current = false;
      if (regenStreamId) {
        local = undefined;
        try {
          await stopChatStream(regenStreamId);
        } catch {
          // Unknown or already finished streams are NOT_FOUND.
        }
      }
    }
    // Recorded so the teardown can notify like a send's onFinish would.
    let terminal: "finish" | "error" | "abort" | undefined;
    try {
      const chunkStream = parseJsonEventStream({
        stream: response.body,
        schema: uiMessageChunkSchema,
      }).pipeThrough(
        new TransformStream({
          transform(chunk, controller) {
            if (!chunk.success) {
              throw chunk.error;
            }
            if (chunk.value.type === "data-approvals") noteApprovalsChanged();
            if (
              chunk.value.type === "finish" ||
              chunk.value.type === "error" ||
              chunk.value.type === "abort"
            ) {
              terminal = chunk.value.type;
            }
            controller.enqueue(chunk.value);
          },
        }),
      );
      const messageStream = readUIMessageStream<ChatUIMessage>({
        stream: local && regenStreamId
          ? withBrowserWork(chunkStream, local, regenStreamId)
          : chunkStream,
      });
      for await (const next of messageStream) {
        setRegen({ topic, streamId: regenStreamId, streamingId: next.id });
        setMessages((current) =>
          upsertRegeneratedMessage(
            current,
            next,
            target,
            targetIndex,
            plan ?? undefined,
          ),
        );
      }
    } catch {
      // A broken stream still persists a version server-side (stopped/failed
      // outcome); the teardown resync below shows it.
    } finally {
      setRegen(null);
      regenStopRequestedRef.current = false;
      noteRegenFinished(topic, terminal, regenStreamId);
      void queryClient.invalidateQueries({ queryKey: demoUsageKeys.all });
      reseedHistory(topic);
    }
  }

  async function handleRegenerate(message: ChatUIMessage) {
    if (!canActOnMessages || !pickedModel || !activeTopicId) {
      return;
    }
    setActionError(null);
    const topic = activeTopicId;
    const pick = pickedModel;
    const index = messages.findIndex((entry) => entry.id === message.id);
    const target: RegenerateTargetRef = {
      id: message.id,
      role: message.role === "assistant" ? "assistant" : "user",
    };
    // Show the thinking shimmer immediately (R7): swap the answer being
    // regenerated for an empty streaming placeholder before the request
    // round-trips, instead of waiting for the first stream frame.
    const plan = buildRegenPlaceholder(messages, target, index);
    if (plan) {
      setMessages((current) => insertRegenPlaceholder(current, plan));
    }
    regenStopRequestedRef.current = false;
    setRegen({
      topic,
      streamId: null,
      streamingId: plan?.placeholder.id ?? "",
    });
    await runRegeneration(topic, target, index, pick, plan);
  }

  /**
   * Edit-and-regenerate (PRD 用户消息编辑后重新生成): the edited content
   * becomes a new selected version of the message's version group and the
   * answer below is regenerated with the composer's current model/params —
   * the same path as a plain regenerate. The list swaps to the new version
   * and drops the thinking placeholder into the answer slot before the POST
   * (R6); a pre-stream failure restores the pre-edit version (AC8), while a
   * stream failure keeps the persisted edit (C3) and the teardown reseed
   * converges the view. Later messages are never truncated (D1).
   */
  async function handleEditSubmit(
    message: ChatUIMessage,
    parts: ChatRequestPart[],
  ) {
    if (
      !canActOnMessages ||
      !pickedModel ||
      !activeTopicId ||
      message.role !== "user"
    ) {
      return;
    }
    setActionError(null);
    const topic = activeTopicId;
    const pick = pickedModel;
    const index = messages.findIndex((entry) => entry.id === message.id);
    // Client-minted id for the new version, carried inside the edit payload;
    // the path parameter stays the clicked message id (the server resolves
    // its group, appends this as the new selected version, and re-reads the
    // history from it).
    const editId = newId();
    const versionIds = [
      ...(message.metadata?.versionIds ?? [message.id]),
      editId,
    ];
    const edited: ChatUIMessage = {
      id: editId,
      role: "user",
      parts,
      metadata: {
        createdAt: new Date().toISOString(),
        groupId: message.metadata?.groupId ?? message.id,
        versionIndex: versionIds.length,
        versionCount: versionIds.length,
        versionIds,
      },
    };
    const withEdit = messages.map((entry) =>
      entry.id === message.id ? edited : entry,
    );
    setMessages(withEdit);
    // Same immediate-shimmer contract as handleRegenerate (R7), anchored on
    // the new version id that now sits in the list.
    const target: RegenerateTargetRef = { id: editId, role: "user" };
    const plan = buildRegenPlaceholder(withEdit, target, index);
    if (plan) {
      setMessages((current) => insertRegenPlaceholder(current, plan));
    }
    regenStopRequestedRef.current = false;
    setRegen({
      topic,
      streamId: null,
      streamingId: plan?.placeholder.id ?? "",
    });
    await runRegeneration(topic, target, index, pick, plan, {
      requestMessageId: message.id,
      message: { id: editId, role: "user", parts },
      revert: message,
    });
  }

  async function handleDelete(message: ChatUIMessage) {
    if (!canMutateMessages || !activeTopicId) {
      return;
    }
    setActionError(null);
    try {
      await deleteTopicMessage(activeTopicId, message.id);
    } catch (caught) {
      setActionError(apiErrorMessage(caught, tErrors, "actions.deleteMessage"));
      return;
    }
    // Only remove the row locally when the deleted version was the group's
    // last one. When versions remain, the server selects the newest of them
    // and the reseed swaps the content in place (the row is keyed by
    // groupId) — removing the row first would blank it for a full history
    // round-trip (visible flicker), and any reseed hiccup would leave the
    // group looking fully deleted until the next refetch.
    const groupSurvives = (
      message.metadata?.versionIds ?? [message.id]
    ).some((id) => id !== message.id);
    if (!groupSurvives) {
      setMessages((current) =>
        current.filter((entry) => entry.id !== message.id),
      );
    }
    await resyncAfterMutation(activeTopicId);
  }

  /**
   * PRD 消息翻译： one-shot server translation with the composer's current
   * model. The result merges into the live message list and the React Query
   * history cache in place — no list refetch (the server already persisted
   * it on the message row; a later reseed reads it back).
   */
  async function handleTranslate(
    message: ChatUIMessage,
    targetLang: TranslateTargetLanguageCode,
  ) {
    if (!canActOnMessages || !pickedModel || !activeTopicId) {
      return;
    }
    // Already translated — the server cache is the backstop for the window
    // between the request and the local merge below.
    if (message.metadata?.translations?.[targetLang] !== undefined) {
      return;
    }
    setActionError(null);
    const topic = activeTopicId;
    const pick = pickedModel;
    // Cleared only when it still describes this request: a second translation
    // started meanwhile must keep its own placeholder. React batches this
    // with the merge below, so there is no gap between placeholder and text.
    const clearTranslating = () =>
      setTranslating((current) =>
        current?.messageId === message.id && current.targetLang === targetLang
          ? null
          : current,
      );
    setTranslating({ messageId: message.id, targetLang });
    let translation: string;
    try {
      const direct = guest
        ? await auxiliaryModel("translation", pickedModelEntry)
        : undefined;
      const target = { messageId: message.id, targetLang };
      ({ translation } = direct
        ? await (await import("@/lib/demo/auxiliary")).directTranslation(direct, target)
        : await translateMessage({ ...target, providerConfigId: pick.configId, modelId: pick.modelId }));
    } catch (caught) {
      setActionError(apiErrorMessage(caught, tErrors, "actions.translate"));
      return;
    } finally {
      clearTranslating();
    }
    const mergeTranslation = (
      entry: ChatUIMessage,
      id: string,
    ): ChatUIMessage =>
      entry.id === id
        ? {
            ...entry,
            metadata: {
              ...entry.metadata,
              translations: {
                ...entry.metadata?.translations,
                [targetLang]: translation,
              },
            },
          }
        : entry;
    setMessages((current) =>
      current.map((entry) => mergeTranslation(entry, message.id)),
    );
    queryClient.setQueryData<ChatHistoryData | undefined>(
      chatKeys.history(userId, topic),
      (data) =>
        data
          ? {
              messages: data.messages.map((entry) =>
                mergeTranslation(entry, message.id),
              ),
            }
          : data,
    );
  }

  async function handleSelectVersion(
    message: ChatUIMessage,
    versionId: string,
  ) {
    if (!canMutateMessages || !activeTopicId || versionId === message.id) {
      return;
    }
    setActionError(null);
    try {
      await selectMessageVersion(activeTopicId, versionId);
    } catch (caught) {
      setActionError(apiErrorMessage(caught, tErrors, "actions.switchVersions"));
      return;
    }
    // No optimistic switch: the resynced history shows the new selection.
    await resyncAfterMutation(activeTopicId);
  }

  async function handleDeleteRegenerate(message: ChatUIMessage) {
    if (
      !canActOnMessages ||
      !pickedModel ||
      !activeTopicId ||
      message.role !== "assistant"
    ) {
      return;
    }
    setActionError(null);
    const topic = activeTopicId;
    const pick = pickedModel;
    const index = messages.findIndex((entry) => entry.id === message.id);
    const remaining = (message.metadata?.versionIds ?? []).filter(
      (id) => id !== message.id,
    );
    // Resolve the regenerate target before mutating anything: the newest
    // remaining version of the group, or — when the deleted version was the
    // only one — the nearest preceding user message (its "no following
    // answer" branch creates a fresh answer slot server-side).
    let target: RegenerateTargetRef | null = null;
    let targetIndex = index;
    const latestRemaining = remaining[remaining.length - 1];
    if (latestRemaining !== undefined) {
      target = { id: latestRemaining, role: "assistant" };
    } else {
      const end = index < 0 ? messages.length : index;
      for (let i = end - 1; i >= 0; i -= 1) {
        const candidate = messages[i];
        if (candidate?.role === "user") {
          target = { id: candidate.id, role: "user" };
          targetIndex = i;
          break;
        }
      }
    }
    try {
      await deleteTopicMessage(topic, message.id);
    } catch (caught) {
      setActionError(apiErrorMessage(caught, tErrors, "actions.deleteMessage"));
      return;
    }
    const afterDelete = messages.filter((entry) => entry.id !== message.id);
    setMessages(afterDelete);
    if (!target) {
      reseedHistory(topic);
      return;
    }
    // Same immediate-shimmer contract as handleRegenerate (R7): swap the
    // answer slot the regeneration will take over for an empty placeholder.
    const plan = buildRegenPlaceholder(afterDelete, target, targetIndex);
    if (plan) {
      setMessages((current) => insertRegenPlaceholder(current, plan));
    }
    regenStopRequestedRef.current = false;
    setRegen({
      topic,
      streamId: null,
      streamingId: plan?.placeholder.id ?? "",
    });
    // The delete is already applied; if regeneration fails to start, the
    // error is surfaced without rolling the delete back.
    await runRegeneration(topic, target, targetIndex, pick, plan);
  }

  const limitedContext = resolvedAssistant?.contextMessageLimit != null;
  const compressDisabled = !canActOnMessages || !pickedModel || compressing || limitedContext;

  async function handleCompress() {
    if (compressDisabled) return;
    setActionError(null);
    setCompressing(true);
    try {
      const direct = guest
        ? await auxiliaryModel("compression", pickedModelEntry)
        : undefined;
      if (direct) {
        const { directCompression } = await import("@/lib/demo/auxiliary");
        await directCompression(direct, activeTopicId);
      } else {
        await compressTopic(activeTopicId, {
          providerConfigId: pickedModel.configId,
          modelId: pickedModel.modelId,
        });
      }
      // The boundary moved: refresh the detail query so the compression marker
      // renders after the new boundary message. History itself is untouched.
      // Awaited on purpose — clearing the in-flight shimmer first would leave a
      // visible gap where the divider has not arrived yet.
      await queryClient.invalidateQueries({
        queryKey: topicKeys.detail(userId, activeTopicId),
      });
    } catch (caught) {
      setActionError(apiErrorMessage(caught, tErrors, "actions.compress"));
    } finally {
      setCompressing(false);
    }
  }

  function isFileDrag(event: DragEvent<HTMLElement>): boolean {
    return event.dataTransfer.types.includes("Files");
  }

  /**
   * "Edit this image" (both entries — thumbnail overlay and preview
   * dialog): stage the already-uploaded file as a ready referenced
   * attachment (no re-upload) and focus the composer. Deliberately not
   * model-gated: on a vision chat model the reference is a plain
   * attachment; on a reference-less image model the server 400 is the
   * backstop.
   */
  function handleEditImage(part: ChatFilePart) {
    stageReference(part);
    setComposerFocusSignal((count) => count + 1);
  }

  /** Quote a selection into the active draft (one per draft, replacing). */
  function handleQuote(next: ChatQuote) {
    setQuote(draftKey, next);
    setComposerFocusSignal((count) => count + 1);
  }

  /** Jump to a quote's source text; unmatched text falls back to the
   * whole-message flash, which is a no-op for a deleted source. */
  function handleQuoteJump(target: ChatQuote) {
    if (!messageListRef.current?.scrollToQuote(target)) {
      flashMessage(target.messageKey);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    if (!isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    // The composer is inert only during a new topic's first send (its draft
    // key retires on `data-topic`), so do not invite a drop that would be
    // silently ignored. Image models without imageInput take no attachments
    // either.
    if (composerLocked || !sendsAttachments) {
      return;
    }
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    // Required so the drop is allowed; non-file drags (e.g. text selection)
    // keep their default behavior and never show the overlay.
    if (isFileDrag(event)) {
      event.preventDefault();
    }
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (!isFileDrag(event)) {
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  }

  function handleFileDrop(event: DragEvent<HTMLElement>) {
    if (!isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (composerLocked || !sendsAttachments) {
      return;
    }
    const files = event.dataTransfer.files;
    if (files.length > 0) {
      addFiles(Array.from(files));
    }
  }

  function runPreview(artifact: ArtifactPreview) {
    setPreview((current) => ({
      artifact,
      run: (current?.run ?? 0) + 1,
      closing: false,
    }));
  }

  const openSkillDraft = useStableCallback(async (entry: string) => {
    // Like the editor, the YAML parser is only worth loading once a skill is saved.
    const { parseSkillEntry } = await import("@/lib/skill-entry");
    setSkillDraft(parseSkillEntry(entry) ?? { name: "", description: "", body: entry });
  });

  // Both flush before moving the focus: the panel has to exist, and the chat
  // column has to be visible again, to take it.
  const openPreview = useStableCallback(
    (artifact: ArtifactPreview, trigger: HTMLElement) => {
      previewTriggerRef.current = trigger;
      // Pressing a button keeps the selection, and with it the floating Quote
      // button, which would cover the preview.
      window.getSelection()?.removeAllRanges();
      flushSync(() => runPreview(artifact));
      previewPanelRef.current?.focus({ preventScroll: true });
    },
  );

  function closePreview() {
    flushSync(() =>
      setPreview((current) => current && { ...current, closing: true }),
    );
    previewTriggerRef.current?.focus({ preventScroll: true });
  }

  // Close first, then scroll on the next frame: the dialog's exit animation
  // still holds the layout (and scroll lock) during this commit.
  function handleSelectMessage(key: string) {
    setChatMapOpen(false);
    requestAnimationFrame(() => messageListRef.current?.scrollToMessage(key));
  }

  function handleSend() {
    if (!canSend || !pickedModel || !resolvedAssistantId) {
      return;
    }
    setSendSignal((count) => count + 1);
    setRecentAssistantId(resolvedAssistantId);
    latestRef.current = {
      assistantId: resolvedAssistantId,
      topicId: activeTopicId,
    };
    // Pool bookkeeping for the send: marks the sidebar streaming icon at
    // once for an existing topic (drafts mark on `data-topic`), and moves a
    // draft's chat under its own key, which this view follows from now on.
    const sendChatId = noteSendStarted(chatId, isTemporary);
    if (activeTopicId === undefined) {
      setDraftChatId(sendChatId);
    }
    const draftText = (
      useComposerStore.getState().drafts[draftKey] ?? ""
    ).trim();
    const text =
      !draftText && readyAttachments.length === 0 && skill
        ? `/${skill.name}`
        : draftText;
    // Image models without imageInput never send attachments (the server
    // rejects them); staged chips stay put so switching back to a chat model
    // restores them.
    // `sizeBytes` rides along when known so the optimistic message card
    // shows the size (the server re-stamps it from the stored row anyway);
    // the SDK type does not know the field, hence the intersection.
    const outgoingFiles: (FileUIPart & { sizeBytes?: number })[] =
      imageMode && imageInputMax === 0
        ? []
        : readyAttachments.map((attachment) => ({
          type: "file" as const,
          url: attachment.url,
          mediaType: attachment.mediaType,
          filename: attachment.filename,
          ...(attachment.sizeBytes !== undefined
            ? { sizeBytes: attachment.sizeBytes }
            : {}),
        }));
    pendingSendAttachments.current =
      outgoingFiles.length > 0
        ? { key: draftKey, attachments: readyAttachments }
        : null;
    // Clear the chips now that the message owns them; onFinish puts them back
    // if the request failed.
    if (outgoingFiles.length > 0) {
      clearAttachments(draftKey);
    }
    const sendingTemporary = activeTopicId === undefined && draftTemporary;
    setDraft(draftKey, "");
    setQuote(draftKey, null);
    const effort = imageMode
      ? undefined
      : reasoningEffortRequestValue(pickedModelEntry, reasoningEffort);
    const searchMode = useComposerStore.getState().searchMode;
    // Only params the user actually set ride along, sanitized against the
    // selected model's capability table (stale picks from a previous image
    // family are dropped); the provider default covers the rest.
    const image = imageMode
      ? imageRequestParams(imageParams, pickedModel.modelId)
      : undefined;
    // One idempotency key for this send action (G2). It rides in the body, so
    // the transport cannot re-mint it on a retry of the same action; the
    // receipt is stored per account so a lost confirmation can be looked up
    // after a reload instead of re-sending the model call.
    const requestId = newId();
    if (userId !== null && !isTemporary) {
      rememberPendingGenerationRequest({
        requestId,
        userId,
      });
    }
    pendingSendRequestIdRef.current = requestId;
    submittedSkill.current = skill;
    const body = {
      assistantId: resolvedAssistantId,
      topicId: activeTopicId,
      ...(sendingTemporary ? { temporary: true } : {}),
      ...(temporaryKnowledge ? { temporaryKnowledge: true } : {}),
      requestId,
      providerConfigId: pickedModel.configId,
      modelId: pickedModel.modelId,
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
      ...(imageMode ? {} : { searchMode }),
      ...(skill ? { skillId: skill.id } : {}),
      ...(image ? { image } : {}),
      timeZone: localTimeZone(),
    };
    // Files, then the quote, then the text (omitted for an attachment-only
    // message) — the order the server persists.
    void sendMessage(
      {
        parts: [
          ...outgoingFiles,
          ...(quote ? [{ type: "data-quote" as const, data: quote }] : []),
          ...(text.length > 0 ? [{ type: "text" as const, text }] : []),
        ],
        metadata: { createdAt: new Date().toISOString() },
      },
      guest
        ? { metadata: new GuestSend(() => prepareGuestTurn(body, pickedModelEntry, refreshBrowserTitle)) }
        : { body },
    );
    // A submit is one of the moments the authoritative task list is refreshed
    // (chat task §7): until the response's own `data-topic` arrives, discovery
    // is what tells the sidebar/view that this topic is generating.
    void activeGenerations.refetch();
  }

  // Stable callback identities for MessageList: with MessageItem memoized,
  // a per-render inline arrow here would re-render every row on each stream
  // update. The wrappers always invoke the latest render's handler, so
  // closure freshness is unchanged.
  const listOnRegenerate = useStableCallback(handleRegenerate);
  const listOnDelete = useStableCallback(handleDelete);
  const listOnDeleteRegenerate = useStableCallback(handleDeleteRegenerate);
  const listOnSelectVersion = useStableCallback(handleSelectVersion);
  const listOnTranslate = useStableCallback(handleTranslate);
  const listOnEditImage = useStableCallback(handleEditImage);
  const listOnEditSubmit = useStableCallback(handleEditSubmit);
  const listOnQuote = useStableCallback(handleQuote);
  const listOnQuoteJump = useStableCallback(handleQuoteJump);

  const listStreaming =
    !stopPending && (status === "streaming" || manualRegen || serverActive);
  const listStreamingMessageId =
    // A regeneration anchors its own placeholder; a resumed turn anchors the
    // message the server named, which for a mid-list regeneration is NOT the
    // tail — that keeps the shimmer and the auto-scroll contract on the right
    // row (chat task R3/R7).
    regen && regen.streamingId.length > 0 ? regen.streamingId : liveMessageId;
  const visibleMessages = visibleLiveHistory(
    messages,
    listStreamingMessageId,
    history.data?.messages,
  );
  const shareSelectableKeys = new Set<string>();
  if (shareSelection) {
    messages.forEach((message, index) => {
      const streamingRow =
        listStreaming &&
        (listStreamingMessageId !== undefined
          ? message.id === listStreamingMessageId
          : index === messages.length - 1 && message.role === "assistant");
      if (!streamingRow && isShareable(message)) {
        shareSelectableKeys.add(shareKeyOf(message));
      }
    });
  }
  const shareEffectiveKeys = new Set(
    [...(shareSelection ?? [])].filter((key) => shareSelectableKeys.has(key)),
  );
  const canShare =
    Boolean(activeTopicId) &&
    !isTemporaryTopic &&
    !inFlight &&
    messages.some(isShareable);
  // Gating on canActOnMessages hides the edit entry while a turn is in flight
  // (PRD R8); MessageItem additionally withholds it inside the compressed
  // zone. Context, not props: see message-availability.ts.
  const messageAvailability = useMemo(
    () => ({
      canEdit: canActOnMessages && Boolean(pickedModel),
      canShare,
      canAddKnowledge: Boolean(activeTopicId) && !isTemporary && !inFlight,
      canEditImage: !composerLocked,
      canTranslate: Boolean(pickedModel),
      topicId: activeTopicId,
      assistantId: resolvedAssistantId,
    }),
    [canActOnMessages, pickedModel, canShare, composerLocked, activeTopicId, resolvedAssistantId, isTemporary, inFlight],
  );
  const listOnToggleShare = useStableCallback((key: string) =>
    setShareSelection((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    }),
  );
  const listOnShare = useStableCallback((message: ChatUIMessage) => {
    setShareIncludeAttachments(false);
    setShareSelection(initialShareSelection(messages, shareKeyOf(message)));
  });

  function handleToggleTemporary() {
    if (isTemporaryTopic) {
      useTemporaryTopicStore.getState().requestLeaveTemporaryTopic();
      return;
    }
    setDraftTemporary((current) => !current);
  }

  const headerActions =
    activeTopicId === undefined || isTemporaryTopic ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={isTemporary}
        disabled={!isTemporaryTopic && inFlight}
        onClick={handleToggleTemporary}
        className={cn(
          "gap-1.5",
          isTemporary ? [TOGGLE_ACTIVE_CLASS, "font-medium"] : HEADER_ACTION_HOVER,
        )}
      >
        <MessageSquareDashedIcon
          aria-hidden="true"
          className={cn("size-4", !isTemporary && "text-icon")}
        />
        <span>{tTemporary("toggle")}</span>
      </Button>
    ) : resolvedAssistantId ? (
      // Mobile-only: desktop creates new topics from the persistent left sidebar.
      <Link
        href={assistantDraftHref(resolvedAssistantId)}
        replace={isNative}
        aria-label={tLayout("tree.newTopic")}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" }),
          "size-9 md:hidden [&_svg]:size-5",
          HEADER_ACTION_HOVER,
        )}
      >
        <MessageSquarePlusIcon aria-hidden="true" className="text-icon" />
      </Link>
    ) : null;

  const shareEntry =
    canShare && !shareSelection ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn("gap-1.5", HEADER_ACTION_HOVER)}
        onClick={() => {
          setShareIncludeAttachments(false);
          setShareSelection(
            new Set(
              messages.filter(isShareable).map((message) => shareKeyOf(message)),
            ),
          );
        }}
      >
        <Share2Icon aria-hidden="true" className="size-4 text-icon" />
        <span className="sr-only md:not-sr-only">{tShare("enter")}</span>
      </Button>
    ) : null;

  const temporaryBanner = isTemporary ? (
    <div
      role="status"
      className="flex shrink-0 items-center gap-2 border-b bg-muted/50 px-4 py-2 text-xs text-muted-foreground"
    >
      <MessageSquareDashedIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{tTemporary("banner")}</span>
    </div>
  ) : null;

  const hasTopicMessages = Boolean(activeTopicId) && messages.length > 0;

  if (topicId && history.isError) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DocumentTitle name={showDocumentTitle ? headerTitle : null} />
        <InsetHeader
          title={headerTitle}
          subtitle={headerSubtitle}
          actions={headerActions}
        />
        <EmptyState
          title={t("loadFailedTitle")}
          description={t("loadFailedDescription")}
        />
      </div>
    );
  }

  // A resumed live chat already has its messages; the first history fetch
  // must not veil them behind the loading state (its seed is skipped too).
  const historyPending =
    Boolean(topicId) && history.isPending && !hasLiveChat(chatId);

  return (
    <div className="relative flex min-h-0 flex-1 overflow-x-clip">
      <div
        className={cn(
          "relative flex min-w-0 flex-1 flex-col",
          // The transition keeps the chat visible until the preview covers it.
          preview &&
            !preview.closing &&
            "transition-[visibility] duration-200 motion-reduce:transition-none max-xl:invisible",
        )}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleFileDrop}
      >
        <DocumentTitle name={showDocumentTitle ? headerTitle : null} />
        <InsetHeader
          title={headerTitle}
          subtitle={headerSubtitle}
          actions={
            <>
              {shareEntry}
              {headerActions}
            </>
          }
        />
        {temporaryBanner}
        {historyPending ? (
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            <p className="text-base text-muted-foreground md:text-sm">{t("loading")}</p>
          </div>
        ) : (
          // Wrapper is the positioning ancestor for SearchHitNav: `bottom-20`
          // must measure from the message area, not the outer container that
          // also holds the Composer (it would land inside the composer band).
          <div className="relative flex min-h-0 flex-1 flex-col">
            <MessageAvailabilityContext value={messageAvailability}>
              {/* Not around the share bar: the HTML export and the image card
                  render from there and must stay without previews. */}
              <SkillDraftContext value={guest ? null : openSkillDraft}>
                <ArtifactPreviewContext value={openPreview}>
                  <MessageList
                    ref={messageListRef}
                    messages={visibleMessages}
                    streaming={listStreaming}
                    streamingMessageId={listStreamingMessageId}
                    sendSignal={sendSignal}
                    assistantName={resolvedAssistant?.name}
                    assistantIcon={resolvedAssistant?.icon}
                    onRegenerate={listOnRegenerate}
                    onDelete={listOnDelete}
                    onDeleteRegenerate={listOnDeleteRegenerate}
                    onSelectVersion={listOnSelectVersion}
                    onTranslate={listOnTranslate}
                    onEditImage={listOnEditImage}
                    onEditSubmit={listOnEditSubmit}
                    translating={translating}
                    highlightKey={highlightKey}
                    onQuote={shareSelection || composerLocked ? undefined : listOnQuote}
                    onQuoteJump={listOnQuoteJump}
                    onShare={listOnShare}
                    selection={
                      shareSelection
                        ? {
                            selectedKeys: shareEffectiveKeys,
                            selectableKeys: shareSelectableKeys,
                            onToggle: listOnToggleShare,
                          }
                        : null
                    }
                    compression={{
                      upToMessageId: topicDetail.data?.summaryUpToMessageId ?? null,
                      upToGroupId: topicDetail.data?.summaryUpToGroupId ?? null,
                      summaryText: topicDetail.data?.summaryText ?? null,
                      inProgress: compressing,
                    }}
                  />
                </ArtifactPreviewContext>
              </SkillDraftContext>
            </MessageAvailabilityContext>
            {hitNav ? (
              <SearchHitNav
                index={hitNav.index}
                total={hitNav.hits.length}
                onPrev={() => goToHit(hitNav.index - 1)}
                onNext={() => goToHit(hitNav.index + 1)}
                onClose={() => setHitNav(null)}
              />
            ) : null}
          </div>
        )}
        {error && !failureShownInTranscript ? (
          <ComposerError
            text={apiErrorMessageFromUnknown(error, tErrors, "actions.sendMessage")}
          />
        ) : null}
        {actionError ? <ComposerError text={actionError} /> : null}
        {defaultModelError ? <ComposerError text={defaultModelError} /> : null}
        {dragActive ? (
          // Decorative, transient feedback for pointer users; the labelled
          // attach button is the keyboard/screen-reader path.
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 m-2 flex items-center justify-center rounded-xl border-2 border-dashed border-foreground/40 bg-background/80"
          >
            <p className="text-base font-medium text-foreground md:text-sm">
              {tFiles("dropHint")}
            </p>
          </div>
        ) : null}
        {shareSelection && activeTopicId ? (
          <ShareSelectionBar
            messages={messages.filter((message) =>
              shareEffectiveKeys.has(shareKeyOf(message)),
            )}
            topicId={activeTopicId}
            title={headerTitle}
            assistantName={resolvedAssistant?.name ?? tAssistant("defaultName")}
            assistantIcon={resolvedAssistant?.icon ?? DEFAULT_ASSISTANT_ICON}
            includeAttachments={shareIncludeAttachments}
            onIncludeAttachmentsChange={setShareIncludeAttachments}
            onCancel={() => setShareSelection(null)}
          />
        ) : (
          <Composer
            key={draftKey}
            draftKey={draftKey}
            model={pickedModel}
            onModelChange={handleModelChange}
            assistantId={resolvedAssistantId}
            skills={skills}
            mcp={allowSkills && userId && resolvedAssistantId ? { assistantId: resolvedAssistantId } : undefined}
            memory={{
              enabled: resolvedAssistant?.memoryEnabled ?? false,
              temporary: isTemporary,
              onChange: resolvedAssistant && !memorySaving && !isTemporary ? toggleMemory : undefined,
            }}
            knowledge={{
              enabled: isTemporary ? temporaryKnowledge : resolvedAssistant?.knowledgeEnabled ?? false,
              temporary: isTemporary,
              onChange: isTemporary ? (resolvedAssistantId ? toggleKnowledge : undefined)
                : resolvedAssistant && !knowledgeSaving ? toggleKnowledge : undefined,
            }}
            onAssistantChange={setRecentAssistantId}
            showAssistantPicker={showAssistantPicker}
            // A stopped, unannounced send keeps `inFlight` (sending and message
            // actions stay disabled until its Chat settles) but shows no Stop.
            inFlight={inFlight && !stopPending}
            locked={composerLocked}
            modelPickerDisabled={
              setAssistantDefault.isPending ||
              (!resolvedAssistantId && tree.isPending)
            }
            canSend={canSend}
            onSend={handleSend}
            onStop={() => {
              void handleStop();
            }}
            reasoningEffort={reasoningEffort}
            onReasoningEffortChange={setReasoningEffort}
            onOpenChatMap={
              hasTopicMessages ? () => setChatMapOpen(true) : undefined
            }
            onNewTopic={resolvedAssistantId ? () => {
              // Hand focus across the page or keyed Composer remount.
              if (isTemporary || pathname !== assistantDraftHref(resolvedAssistantId)) {
                useComposerStore.getState().setFocusDraftKey(composerDraftKey(undefined, resolvedAssistantId));
              }
              // Like the sidebar, also leave temporary chats on the same draft URL.
              useTemporaryTopicStore.getState().requestLeaveTemporaryTopic();
              appNav.openAssistant(resolvedAssistantId);
            } : undefined}
            onCompress={
              hasTopicMessages ? () => setCompressConfirmOpen(true) : undefined
            }
            compressDisabled={compressDisabled}
            compressHint={limitedContext ? tCompression("contextLimit") : undefined}
            attachments={attachments}
            onAddFiles={addFiles}
            onRemoveAttachment={removeAttachment}
            onRetryAttachment={retryAttachment}
            imageParams={imageParams}
            onImageParamsChange={(next) => setImageParams(draftKey, next)}
            focusSignal={composerFocusSignal}
            quote={quote}
            onRemoveQuote={() => setQuote(draftKey, null)}
            onQuoteJump={handleQuoteJump}
          />
        )}
        {skillDraft && <SkillEditor draft={skillDraft} onClose={() => setSkillDraft(null)} />}
        <ChatMapDialog
          open={chatMapOpen}
          onOpenChange={setChatMapOpen}
          messages={visibleMessages}
          onSelect={handleSelectMessage}
        />
        <AlertDialog
          open={compressConfirmOpen}
          onOpenChange={setCompressConfirmOpen}
        >
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>{tCompression("confirmTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {tCompression("confirmDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setCompressConfirmOpen(false);
                  void handleCompress();
                }}
              >
                {tCompression("confirmAction")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {preview ? (
        <ArtifactPreviewPanel
          ref={previewPanelRef}
          preview={preview.artifact}
          run={preview.run}
          closing={preview.closing}
          onRefresh={() => runPreview(preview.artifact)}
          onClose={closePreview}
          onClosed={() => setPreview(null)}
        />
      ) : null}
    </div>
  );
}
