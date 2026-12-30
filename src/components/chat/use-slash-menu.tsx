"use client";

import { BookOpenIcon, ListCollapseIcon, MessageSquarePlusIcon, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ChangeEvent, type CompositionEvent, type KeyboardEvent } from "react";

import { useAssistantSkills } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import { SKILL_CREATOR } from "@/lib/schemas/skill";
import { cn } from "@/lib/utils";
import { isImeKey } from "./enter-to-send";
import type { SkillMenu } from "./SkillPicker";

export type SlashCommands = {
  onNewTopic?: () => void;
  /** Omit /compact on an empty topic. A disabled command stays visible. */
  onCompress?: () => void;
  compressDisabled?: boolean;
  compressHint?: string;
};

type Option = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  run?: () => void;
};

type Query = { tailLength: number; activeId?: string };

/** Only inserting a leading trigger starts a query. Restoring or submitting
 * a draft never interprets it as a command. Keep focus and IME on the textarea. */
export function useSlashMenu({
  draft, onDraftChange, skills, onNewTopic, onCompress, compressDisabled, compressHint,
}: SlashCommands & { draft: string; onDraftChange: (value: string) => void; skills?: SkillMenu }) {
  const t = useTranslations("Chat.Composer");
  const tLayout = useTranslations("Layout.tree");
  const tCompression = useTranslations("Chat.Compression");
  const tSkills = useTranslations("Chat.Skills");
  const tSettings = useTranslations("Settings.Skills");
  const tErrors = useTranslations("Errors");
  const [query, setQuery] = useState<Query | null>(null);
  const listId = useId();
  const activeRef = useRef<HTMLButtonElement>(null);
  const list = useAssistantSkills(skills?.assistantId ?? "", !!query && !!skills);
  const loading = skills && list.isPending;
  const error = skills && list.isError;
  const queryEnd = query ? draft.length - query.tailLength : 0;
  const filter = draft.slice(1, queryEnd).toLowerCase();
  const matches = ({ name }: { name: string }) => name.toLowerCase().includes(filter);
  const commands: Option[] = query ? [
    { id: "new", name: "/new", description: tLayout("newTopic"), icon: MessageSquarePlusIcon, run: onNewTopic },
    ...(onCompress ? [{
      id: "compact", name: "/compact", description: compressHint ?? tCompression("compress"),
      icon: ListCollapseIcon, run: compressDisabled ? undefined : onCompress,
    }] : []),
  ].filter(matches) : [];
  // The built-in skill waits for the list: alone, it could be confirmed in
  // place of a skill that is still loading.
  const choices: Option[] = query && skills && list.data ? [
    ...list.data.toSorted((a, b) => Number(b.enabled) - Number(a.enabled)),
    { ...SKILL_CREATOR, description: tSkills("creator") },
  ].filter(matches).map(({ id, name, description }) => ({
    id: `skill-${id}`, name, description, icon: BookOpenIcon, run: () => skills.onSelect({ id, name }),
  })) : [];
  // A typo or an IME preedit can temporarily hide all matches without ending the query.
  const open = !!query && (commands.length > 0 || choices.length > 0 || loading || error);

  const enabled = [...commands, ...choices].filter((option) => option.run);
  const index = Math.max(0, enabled.findIndex((option) => option.id === query?.activeId));
  const active = enabled[index];
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [active?.id]);

  function close() {
    setQuery(null);
  }

  function updateQuery({ value, selectionStart }: HTMLTextAreaElement, input?: InputEvent) {
    // Opening before existing text leaves it outside the query, even when
    // there's no space between the caret and the rest of the message.
    if (!query && (selectionStart !== 1 || input?.inputType.startsWith("delete"))) return;
    const tailLength = query?.tailLength ?? value.length - selectionStart;
    const end = value.length - tailLength;
    // An IME may leave the caret anywhere inside the preedit, including its start.
    const tailChanged = query && input?.isComposing
      ? !value.endsWith(draft.slice(queryEnd))
      : selectionStart !== end;
    const prefix = value.slice(0, end);
    if (tailChanged || !/^[/、][^/、]*$/u.test(prefix) || (!input?.isComposing && /\s/u.test(prefix))) {
      return close();
    }
    setQuery({ tailLength });
  }

  function confirm(option?: Option) {
    if (!option?.run) return;
    close();
    onDraftChange(draft.slice(queryEnd));
    option.run();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (isImeKey(event)) return true;
    if (!query || (!open && event.key !== "Escape")) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Enter" && !event.shiftKey) {
      // Even if all results are disabled or still loading, never fall through to send.
      event.preventDefault();
      if (!event.repeat) confirm(active);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      if (enabled.length) {
        const next = (index + (event.key === "ArrowUp" ? -1 : 1) + enabled.length) % enabled.length;
        setQuery({ ...query, activeId: enabled[next]?.id });
      }
    }
    return true;
  }

  function group(label: string, options: Option[]) {
    if (!options.length || !query) return null;
    return (
      <div role="group" aria-label={label}>
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{label}</p>
        {options.map((option) => (
          <button
            type="button"
            role="option"
            key={option.id}
            id={`${listId}-${option.id}`}
            tabIndex={-1}
            ref={active === option ? activeRef : undefined}
            aria-label={option.name}
            aria-describedby={`${listId}-${option.id}-description`}
            aria-selected={active === option}
            disabled={!option.run}
            className={cn(
              "flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left disabled:opacity-60",
              active === option && "bg-accent text-accent-foreground",
            )}
            onPointerMove={(event) => {
              if (event.pointerType === "mouse" && option.run && option !== active) {
                setQuery({ ...query, activeId: option.id });
              }
            }}
            onClick={() => confirm(option)}
          >
            <option.icon aria-hidden="true" className="size-4 shrink-0 text-icon" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-base font-medium md:text-sm">{option.name}</span>
              <span
                id={`${listId}-${option.id}-description`}
                className={cn("text-sm wrap-anywhere text-muted-foreground md:text-xs", option.run && "line-clamp-2")}
              >
                {option.description}
              </span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  return {
    close,
    handleKeyDown,
    inputProps: {
      "aria-controls": open ? listId : undefined,
      "aria-activedescendant": active ? `${listId}-${active.id}` : undefined,
      onBlur: close,
      onCompositionStart({ currentTarget }: CompositionEvent<HTMLTextAreaElement>) {
        if (query && (currentTarget.selectionStart === 0 || currentTarget.selectionEnd > queryEnd)) close();
      },
      onChange(event: ChangeEvent<HTMLTextAreaElement>) {
        const input = event.nativeEvent instanceof InputEvent ? event.nativeEvent : undefined;
        updateQuery(event.currentTarget, input);
        onDraftChange(event.currentTarget.value);
      },
    },
    menu: open && (
      <div
        id={listId}
        role="listbox"
        tabIndex={-1}
        data-pika-overlay="open"
        aria-label={t("menuLabel")}
        // Leave room for the textarea (100%) and toolbar on short keyboard viewports.
        className="thin-scrollbar absolute bottom-full left-0 z-30 mb-2 max-h-[min(20rem,40dvh,max(4rem,100dvh-100%-6rem))] w-full max-w-sm overflow-y-auto rounded-xl bg-popover p-1.5 text-popover-foreground shadow-md ring-1 ring-foreground/10"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
        onPointerDown={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
      >
        {group(t("commands"), commands)}
        {group(tSkills("title"), choices)}
        {loading && <p role="status" className="px-2 py-1 text-sm text-muted-foreground">{tSettings("loading")}</p>}
        {error && <p role="alert" className="px-2 py-1 text-sm text-destructive">{apiErrorMessage(list.error, tErrors, "actions.loadSkills")}</p>}
      </div>
    ),
  };
}
