"use client";

import { ChevronRightIcon, PlugIcon, PlusIcon, RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import EmptyState from "@/components/common/EmptyState";
import SettingsBadge from "@/components/settings/SettingsBadge";
import SettingsCard from "@/components/settings/SettingsCard";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMcpChange, useMcpOAuthFinish, useMcpServers } from "@/hooks/use-mcp";
import { apiErrorCode, apiErrorMessage } from "@/lib/api/error-message";
import type { McpServer } from "@/lib/schemas/mcp";
import McpEditor from "./McpEditor";

const LOADING_ROWS = [0, 1, 2];
const SEARCH_THRESHOLD = 6;

function serverStatusBadge(server: McpServer) {
  if (server.oauthStatus === "connected") return { tone: "success" as const, dot: true, key: "oauthConnected" as const };
  if (server.oauthStatus === "reauthorize") return { tone: "destructive" as const, dot: true, key: "oauthExpired" as const };
  if (server.configured) return { tone: "neutral" as const, dot: true, key: "configured" as const };
  return { tone: "neutral" as const, dot: false, key: "none" as const };
}

export default function McpScreen({ redirectUri }: { redirectUri: string }) {
  const t = useTranslations("Settings.Mcp");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const list = useMcpServers();
  const change = useMcpChange();
  const { mutate: finish, isPending: finishing, error: finishError, reset: resetFinish } = useMcpOAuthFinish();
  const [viewingId, setViewingId] = useState<string>();
  const [editor, setEditor] = useState<{ server?: McpServer; oauth?: boolean } | null>(null);
  const [deleting, setDeleting] = useState<McpServer | null>(null);
  const submitTicket = useCallback((ticket: string) => {
    finish(ticket, { onSuccess: ({ id }) => setViewingId(id) });
  }, [finish]);

  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (!hash.startsWith("#ticket=")) return;
    // Let Next's parent effect install its history wrapper first, otherwise
    // the router can restore the fragment on its next render.
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      window.history.replaceState(null, "", pathname + search);
      if (!window.pikaNative) submitTicket(hash.slice("#ticket=".length));
    });
    return () => { active = false; };
  }, [submitTicket]);

  const servers = list.data ?? [];
  const viewing = viewingId ? servers.find(({ id }) => id === viewingId) : undefined;
  const challenged = apiErrorCode(change.error) === "MCP_OAUTH_CHALLENGE";

  function openDetail(id: string) {
    change.reset();
    resetFinish();
    setViewingId(id);
  }

  function edit(server?: McpServer, oauth = false) {
    resetFinish();
    change.reset();
    setEditor({ server, oauth });
  }

  return (
    <fieldset disabled={finishing} className="flex min-w-0 flex-col gap-4">
      {finishing && <p role="status" className="text-sm text-muted-foreground">{t("oauthFinishing")}</p>}
      {finishError && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(finishError, tErrors, "mcp.action")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => edit()}><PlusIcon aria-hidden="true" />{t("create")}</Button>
      </div>
      {list.isError ? (
        <SettingsCard className="flex items-center justify-between gap-3 p-4">
          <p role="alert" className="text-sm text-destructive">
            {apiErrorMessage(list.error, tErrors, "mcp.action")}
          </p>
          <Button variant="outline" onClick={() => void list.refetch()}>{t("retry")}</Button>
        </SettingsCard>
      ) : list.isPending ? (
        <SettingsCard>
          <div aria-busy className="divide-y divide-border">
            {LOADING_ROWS.map((row) => (
              <div key={row} className="flex items-center gap-3 p-4">
                <Skeleton className="size-9 shrink-0 rounded-lg" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-3.5 w-3/4" />
                </div>
              </div>
            ))}
          </div>
        </SettingsCard>
      ) : servers.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("empty")} />
      ) : (
        <SettingsCard className="divide-y divide-border overflow-hidden">
          {servers.map((server) => {
            const badge = serverStatusBadge(server);
            return (
              <div key={server.id} className="flex items-center gap-2 transition-colors hover:bg-accent/50">
                <button
                  type="button"
                  onClick={() => openDetail(server.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 p-4 text-left"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40">
                    <PlugIcon aria-hidden="true" className="size-4 text-icon" />
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{server.name}</span>
                      <SettingsBadge tone={badge.tone} dot={badge.dot}>{t(badge.key)}</SettingsBadge>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
                      <span className="truncate">{server.url}</span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0 tabular-nums">{t("toolCount", { count: server.tools.length })}</span>
                    </span>
                  </span>
                  <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
                {server.oauthStatus === "reauthorize" && (
                  <Button
                    type="button"
                    size="sm"
                    className="mr-3 shrink-0"
                    onClick={() => edit(server, true)}
                  >
                    {t("reauthorize")}
                  </Button>
                )}
              </div>
            );
          })}
        </SettingsCard>
      )}
      {viewing && !editor && !deleting && (
        <McpDetailDialog
          key={viewing.id}
          server={viewing}
          challenged={challenged}
          change={change}
          onClose={() => setViewingId(undefined)}
          onEdit={edit}
          onDelete={setDeleting}
        />
      )}
      {editor && (
        <McpEditor
          server={editor.server}
          oauth={editor.oauth}
          redirectUri={redirectUri}
          onTicket={(ticket) => {
            setEditor(null);
            submitTicket(ticket);
          }}
          onClose={(id) => {
            if (id) {
              setViewingId(id);
              change.reset();
            }
            setEditor(null);
          }}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{t("deleteTitle", { name: deleting?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteHint")}{deleting?.oauthStatus && <> {t("oauthDeleteHint")}</>}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => {
              if (deleting) {
                change.mutate({ remove: deleting.id }, {
                  onSuccess: () => {
                    setDeleting(null);
                    setViewingId((current) => current === deleting.id ? undefined : current);
                  },
                });
              }
            }}>{t("delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </fieldset>
  );
}

function McpDetailDialog({
  server,
  challenged,
  change,
  onClose,
  onEdit,
  onDelete,
}: {
  server: McpServer;
  challenged: boolean;
  change: ReturnType<typeof useMcpChange>;
  onClose: () => void;
  onEdit: (server: McpServer, oauth?: boolean) => void;
  onDelete: (server: McpServer) => void;
}) {
  const t = useTranslations("Settings.Mcp");
  const tErrors = useTranslations("Errors");
  const [query, setQuery] = useState("");
  const badge = serverStatusBadge(server);
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? server.tools.filter((tool) =>
      tool.name.toLowerCase().includes(needle) ||
      (tool.description?.toLowerCase().includes(needle) ?? false))
    : server.tools;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex h-[min(85dvh,38rem)] max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 gap-2 border-b border-border px-5 pt-5 pb-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="wrap-anywhere">{server.name}</DialogTitle>
            <SettingsBadge tone={badge.tone} dot={badge.dot}>{t(badge.key)}</SettingsBadge>
          </div>
          <DialogDescription className="wrap-anywhere">{server.url}</DialogDescription>
          <div className="flex flex-wrap gap-2 pt-1">
            {(server.oauthStatus || challenged) && (
              <Button size="sm" disabled={change.isPending} onClick={() => onEdit(server, true)}>
                {t(challenged ? "useOAuth" : "reauthorize")}
              </Button>
            )}
            {server.oauthStatus !== "reauthorize" && (
              <Button
                variant="outline"
                size="sm"
                disabled={change.isPending}
                onClick={() => change.mutate({ refresh: server.id })}
              >
                <RefreshCwIcon aria-hidden="true" className={change.isPending ? "animate-spin" : undefined} />
                {t(change.isPending ? "loading" : "refresh")}
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={change.isPending} onClick={() => onEdit(server)}>
              {t("edit")}
            </Button>
            <Button variant="destructive" size="sm" disabled={change.isPending} onClick={() => onDelete(server)}>
              {t("delete")}
            </Button>
          </div>
          {change.isError && (
            <p role="alert" className="text-sm text-destructive">
              {apiErrorMessage(change.error, tErrors, "mcp.action")}
            </p>
          )}
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 py-4 sm:px-6">
          <div className="flex flex-col gap-0.5">
            <p className="text-sm font-medium">{t("toolsHeading", { count: server.tools.length })}</p>
            <p className="text-xs text-muted-foreground">{t("enableInChatHint")}</p>
          </div>
          {server.tools.length > SEARCH_THRESHOLD && (
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("searchTools")}
              aria-label={t("searchTools")}
              autoComplete="off"
            />
          )}
          {server.tools.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noTools")}</p>
          ) : visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noMatchingTools")}</p>
          ) : (
            <ul className="thin-scrollbar min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {visible.map(({ name, description, readOnly, excludedFormats }) => (
                <li key={name} className="flex flex-col gap-1 p-3.5 wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium text-foreground">{name}</span>
                    <SettingsBadge dot={false}>
                      {t(readOnly ? "readOnly" : readOnly === false ? "writable" : "unspecified")}
                    </SettingsBadge>
                  </div>
                  {description && (
                    <p className="text-sm whitespace-pre-wrap text-muted-foreground">{description}</p>
                  )}
                  {excludedFormats.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {t("excluded", { formats: excludedFormats.map((format) => t(format)).join(", ") })}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
