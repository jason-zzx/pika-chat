"use client";

import {
  BookMarkedIcon,
  BookOpenIcon,
  BrainIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GlobeIcon,
  PlugIcon,
  WrenchIcon,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useSearchProviders } from "@/components/search/use-search-providers";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { SharedTooltip } from "@/components/ui/tooltip";
import { useIsGuest } from "@/hooks/use-is-guest";
import { useMcpGrants, useMcpServers } from "@/hooks/use-mcp";
import { usePikaNative } from "@/hooks/use-pika-native";
import type { SearchMode } from "@/lib/schemas/search-provider";
import { cn } from "@/lib/utils";
import { useComposerStore } from "@/stores/composer-store";

import ComposerPickerContent from "./ComposerPickerContent";
import { TOGGLE_ACTIVE_CLASS } from "./ComposerSelectTrigger";
import McpToolsPicker from "./McpToolsPicker";
import SkillPicker, { type SkillMenu } from "./SkillPicker";

const SEARCH_SETTINGS_HREF = "/settings/search";
const SKILLS_SETTINGS_HREF = "/settings/extensions?tab=skills";
const MCP_SETTINGS_HREF = "/settings/extensions?tab=mcp";

type SearchModeOptionKey =
  | "searchMode.off"
  | "searchMode.builtin"
  | "searchMode.tool";

const SEARCH_MODE_OPTIONS: {
  value: SearchMode;
  labelKey: SearchModeOptionKey;
  descriptionKey: `${SearchModeOptionKey}Description`;
}[] = [
  {
    value: "off",
    labelKey: "searchMode.off",
    descriptionKey: "searchMode.offDescription",
  },
  {
    value: "builtin",
    labelKey: "searchMode.builtin",
    descriptionKey: "searchMode.builtinDescription",
  },
  {
    value: "tool",
    labelKey: "searchMode.tool",
    descriptionKey: "searchMode.toolDescription",
  },
];

// The mode is persisted in localStorage; the server snapshot keeps SSR HTML
// and the hydration render on the default until the store value applies.
const SERVER_SNAPSHOT: SearchMode = "off";

function subscribe(callback: () => void) {
  return useComposerStore.subscribe(callback);
}

function snapshot(): SearchMode {
  return useComposerStore.getState().searchMode;
}

function serverSnapshot(): SearchMode {
  return SERVER_SNAPSHOT;
}

type ToolsView = "root" | "web" | "skills" | "mcp" | { serverId: string };
type NavState = { view: ToolsView; dir: -1 | 0 | 1 };
const INITIAL_NAV: NavState = { view: "root", dir: 0 };

export type AssistantToolToggle = {
  enabled: boolean;
  temporary: boolean;
  onChange?: (enabled: boolean) => void;
};

type SearchModePickerProps = {
  disabled?: boolean;
  memory?: AssistantToolToggle;
  knowledge?: AssistantToolToggle;
  skills?: SkillMenu;
  mcp?: { assistantId: string };
};

export default function SearchModePicker({
  disabled = false,
  memory,
  knowledge,
  skills,
  mcp,
}: SearchModePickerProps) {
  const knowledgeId = useId();
  const memoryId = useId();
  const tKnowledge = useTranslations("Chat.Knowledge");
  const tMemory = useTranslations("Chat.Memory");
  const tSkills = useTranslations("Chat.Skills");
  const t = useTranslations("Chat.Pickers");
  const isNative = usePikaNative() !== null;
  const mode = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const setSearchMode = useComposerStore((state) => state.setSearchMode);
  const isGuest = useIsGuest();
  const providers = useSearchProviders(!isGuest);
  // Guests inherit the operator's search providers, which `/api/search-providers`
  // does not expose to them (403); the backend gracefully degrades to tool-less
  // if the operator has none configured.
  const toolAvailable = isGuest || (providers.data?.providers.length ?? 0) > 0;
  const mcpServersQuery = useMcpServers(Boolean(mcp));
  const mcpGrantsQuery = useMcpGrants(mcp?.assistantId ?? "", Boolean(mcp));
  const [open, setOpen] = useState(false);
  const [{ view, dir }, setNav] = useState<NavState>(INITIAL_NAV);

  const mcpServers = mcp ? (mcpServersQuery.data ?? []) : [];
  const mcpGrants = mcp ? (mcpGrantsQuery.query.data ?? []) : [];
  const grantsByServer = new Map(mcpGrants.map((grant) => [grant.serverId, grant]));
  const mcpEnabledCount = mcpServers.reduce((total, server) => {
    const grant = grantsByServer.get(server.id);
    if (!grant || grant.revision !== server.revision) return total;
    const valid = new Set(server.tools.map((tool) => tool.name));
    return total + grant.names.filter((name) => valid.has(name)).length;
  }, 0);
  const mcpNeedsReauth = mcpServers.some((server) => server.oauthStatus === "reauthorize");
  const selectedServer = typeof view === "object"
    ? mcpServers.find((item) => item.id === view.serverId)
    : undefined;

  const modeLabel = t(
    SEARCH_MODE_OPTIONS.find((option) => option.value === mode)?.labelKey ??
      "searchMode.off",
  );
  const active = mode !== "off" || Boolean(skills?.selected) || mcpEnabledCount > 0;
  const tooltipText = [
    t("tools.tooltipWeb", { mode: modeLabel }),
    ...(skills?.selected ? [t("tools.tooltipSkill", { name: skills.selected.name })] : []),
    ...(mcpEnabledCount > 0 ? [t("tools.tooltipMcp", { count: mcpEnabledCount })] : []),
    ...(mcpNeedsReauth ? [t("tools.tooltipReauthorize")] : []),
  ].join(" · ");

  const viewKey = typeof view === "string" ? view : `mcp-server:${view.serverId}`;
  const showRoot = view === "root";
  const showWeb = view === "web";
  const showSkills = view === "skills" && Boolean(skills);
  const showMcp = (view === "mcp" || typeof view === "object") && Boolean(mcp);
  const goBack = () => setNav({ view: typeof view === "object" ? "mcp" : "root", dir: -1 });
  const selectServer = (serverId: string) => setNav({ view: { serverId }, dir: 1 });

  const subHeader = showWeb
    ? {
      title: tMemory("web"),
      link: isGuest ? undefined : { href: SEARCH_SETTINGS_HREF, label: t("tools.settings") },
    }
    : showSkills
      ? { title: tSkills("title"), link: { href: SKILLS_SETTINGS_HREF, label: t("tools.manage") } }
      : showMcp
        ? { title: selectedServer?.name ?? t("tools.mcp"), link: { href: MCP_SETTINGS_HREF, label: t("tools.manage") } }
        : undefined;

  const drillRows = [
    {
      key: "web",
      Icon: GlobeIcon,
      label: tMemory("web"),
      value: modeLabel,
      alert: false,
      tabular: false,
      onClick: () => setNav({ view: "web", dir: 1 }),
    },
    ...(skills && !disabled
      ? [{
        key: "skills",
        Icon: BookOpenIcon,
        label: tSkills("title"),
        value: skills.selected?.name ?? tSkills("automatic"),
        alert: false,
        tabular: false,
        onClick: () => setNav({ view: "skills", dir: 1 }),
      }]
      : []),
    ...(mcp && !disabled
      ? [{
        key: "mcp",
        Icon: PlugIcon,
        label: t("tools.mcp"),
        value: mcpEnabledCount > 0 ? t("tools.mcpEnabled", { count: mcpEnabledCount }) : t("tools.mcpNone"),
        alert: mcpNeedsReauth,
        tabular: true,
        onClick: () => setNav({ view: "mcp", dir: 1 }),
      }]
      : []),
  ];

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setNav(INITIAL_NAV);
    }
  }

  function select(next: SearchMode) {
    setSearchMode(next);
    handleOpenChange(false);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <SharedTooltip
        payload={tooltipText}
        render={
          <PopoverTrigger
            aria-label={t("searchMode.toggleLabel", { mode: modeLabel })}
            disabled={disabled}
            render={
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className={cn(
                  "relative size-9 bg-transparent md:size-7 [&_svg]:size-5 md:[&_svg]:size-4",
                  active && TOGGLE_ACTIVE_CLASS,
                )}
              />
            }
          />
        }
      >
        <WrenchIcon aria-hidden="true" className={active ? undefined : "text-icon"} />
        {mcpNeedsReauth && (
          <span
            aria-hidden="true"
            className="absolute top-1 right-1 size-1.5 rounded-full bg-destructive"
          />
        )}
      </SharedTooltip>
      <ComposerPickerContent
        className="w-80 gap-0 overflow-x-hidden p-0 sm:w-84"
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.preventDefault();
          }
        }}
      >
        <AnimatedToolsPanel viewKey={viewKey} dir={dir}>
          {subHeader && (
            <div className="mb-1 flex items-center gap-1 border-b border-border pb-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("tools.back")}
                onClick={goBack}
              >
                <ChevronLeftIcon aria-hidden="true" />
              </Button>
              <span className="min-w-0 flex-1 truncate text-base font-medium md:text-sm">
                {subHeader.title}
              </span>
              {subHeader.link && (
                <Link
                  href={subHeader.link.href}
                  replace={isNative}
                  className="shrink-0 rounded-md px-2 py-1 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground md:text-xs"
                  onClick={() => handleOpenChange(false)}
                >
                  {subHeader.link.label}
                </Link>
              )}
            </div>
          )}
          {showRoot && (
            <div className="flex flex-col gap-0.5">
              {[
                {
                  id: memoryId,
                  Icon: BrainIcon,
                  label: tMemory("memory"),
                  hint: tMemory(memory?.temporary ? "temporary" : "memoryHint"),
                  checked: Boolean(memory?.enabled && !memory.temporary),
                  onChange: memory?.temporary ? undefined : memory?.onChange,
                },
                {
                  id: knowledgeId,
                  Icon: BookMarkedIcon,
                  label: tKnowledge("title"),
                  hint: tKnowledge(knowledge?.temporary ? "temporary" : "hint"),
                  checked: Boolean(knowledge?.enabled),
                  onChange: knowledge?.onChange,
                },
              ].map(({ id, Icon, label, hint, checked, onChange }) => (
                <label
                  key={id}
                  htmlFor={id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 hover:bg-accent/50"
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-icon" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-base font-medium md:text-sm">{label}</span>
                    <span className="line-clamp-1 text-sm text-muted-foreground md:text-xs">{hint}</span>
                  </span>
                  <Switch
                    id={id}
                    aria-label={label}
                    checked={checked}
                    disabled={disabled || !onChange}
                    onCheckedChange={onChange}
                  />
                </label>
              ))}
              <div className="my-1 border-t border-border" />
              {drillRows.map(({ key, Icon, label, value, alert, tabular, onClick }) => (
                <button
                  key={key}
                  type="button"
                  onClick={onClick}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-accent hover:text-accent-foreground"
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-icon" />
                  <span className="min-w-0 flex-1 text-base font-medium md:text-sm">{label}</span>
                  <span className="flex max-w-32 shrink-0 items-center gap-1.5 text-sm text-muted-foreground md:text-xs">
                    {alert && (
                      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
                    )}
                    <span className={cn("truncate", tabular && "tabular-nums")}>{value}</span>
                  </span>
                  <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
          {showWeb && (
            <div className="flex flex-col gap-1">
              {SEARCH_MODE_OPTIONS.map((option) => {
                const optionDisabled = option.value === "tool" && !toolAvailable;
                const selected = mode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={optionDisabled}
                    aria-pressed={selected}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50",
                      selected && "bg-accent/70 text-accent-foreground",
                    )}
                    onClick={() => select(option.value)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-base font-medium md:text-sm">
                        {t(option.labelKey)}
                      </span>
                      <span className="text-sm text-muted-foreground md:text-xs">
                        {t(option.descriptionKey)}
                      </span>
                    </span>
                    {selected && <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
                  </button>
                );
              })}
              {!toolAvailable ? (
                <p className="px-2 pt-0.5 pb-1 text-sm text-muted-foreground md:text-xs">
                  {t("searchMode.noProviders")}{" "}
                  <Link
                    href={SEARCH_SETTINGS_HREF}
                    replace={isNative}
                    className="font-medium text-foreground underline underline-offset-2"
                    onClick={() => handleOpenChange(false)}
                  >
                    {t("searchMode.addProvider")}
                  </Link>
                </p>
              ) : null}
            </div>
          )}
          {showSkills && skills && (
            <SkillPicker
              key={skills.assistantId}
              menu={skills}
              onClose={() => handleOpenChange(false)}
            />
          )}
          {showMcp && mcp && (
            <McpToolsPicker
              key={mcp.assistantId}
              assistantId={mcp.assistantId}
              serverId={typeof view === "object" ? view.serverId : undefined}
              onSelectServer={selectServer}
              onClose={() => handleOpenChange(false)}
            />
          )}
        </AnimatedToolsPanel>
      </ComposerPickerContent>
    </Popover>
  );
}

function AnimatedToolsPanel({
  viewKey,
  dir,
  children,
}: {
  viewKey: string;
  dir: NavState["dir"];
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  useEffect(() => {
    const element = contentRef.current;
    if (!element || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (element.offsetHeight > 0) {
        setHeight(element.offsetHeight);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className="overflow-hidden transition-[height] duration-200 ease-out motion-reduce:transition-none"
      style={height !== undefined ? { height } : undefined}
    >
      <div ref={contentRef} className="p-1.5">
        <div
          key={viewKey}
          className={cn(
            dir === 1 && "animate-tools-forward motion-reduce:animate-none",
            dir === -1 && "animate-tools-back motion-reduce:animate-none",
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
