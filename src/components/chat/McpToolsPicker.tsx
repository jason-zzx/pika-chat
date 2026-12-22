"use client";

import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import SettingsBadge from "@/components/settings/SettingsBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useMcpGrants, useMcpServers } from "@/hooks/use-mcp";
import { usePikaNative } from "@/hooks/use-pika-native";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { McpGrants, McpServer } from "@/lib/schemas/mcp";

const MCP_SETTINGS_HREF = "/settings/extensions?tab=mcp";
const SEARCH_THRESHOLD = 6;

type McpToolsPickerProps = {
  assistantId: string;
  serverId?: string;
  onSelectServer: (id: string) => void;
  onClose: () => void;
};

export default function McpToolsPicker({
  assistantId,
  serverId,
  onSelectServer,
  onClose,
}: McpToolsPickerProps) {
  const t = useTranslations("Chat.Pickers");
  const tMcp = useTranslations("Settings.Mcp");
  const tErrors = useTranslations("Errors");
  const isNative = usePikaNative() !== null;
  const serversQuery = useMcpServers();
  const { query: grantsQuery, save } = useMcpGrants(assistantId);
  const servers = serversQuery.data ?? [];
  const selectedServer = serverId ? servers.find((item) => item.id === serverId) : undefined;
  const currentGrant = selectedServer
    ? grantsQuery.data?.find((item) => item.serverId === selectedServer.id)
    : undefined;

  if (selectedServer) {
    return (
      <ServerTools
        key={selectedServer.id}
        assistantId={assistantId}
        server={selectedServer}
        grant={currentGrant}
        grantsPending={grantsQuery.isPending}
        grantsError={grantsQuery.error}
        save={save}
        onRetry={() => {
          void serversQuery.refetch();
          void grantsQuery.refetch();
        }}
        onClose={onClose}
      />
    );
  }

  const grantsByServer = new Map((grantsQuery.data ?? []).map((item) => [item.serverId, item]));

  if (serversQuery.isError) {
    return (
      <div role="alert" className="px-2 py-2 text-sm text-destructive md:text-xs">
        {apiErrorMessage(serversQuery.error, tErrors, "mcp.action")}{" "}
        <button type="button" className="underline" onClick={() => void serversQuery.refetch()}>
          {tMcp("retry")}
        </button>
      </div>
    );
  }

  if (serversQuery.isPending) {
    return (
      <p className="px-2 py-4 text-center text-sm text-muted-foreground md:text-xs">
        {tMcp("loading")}
      </p>
    );
  }

  if (servers.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1.5 px-2 py-4 text-center text-sm text-muted-foreground md:text-xs">
        <p>{t("tools.mcpEmpty")}</p>
        <Link
          href={MCP_SETTINGS_HREF}
          replace={isNative}
          className="font-medium text-foreground underline underline-offset-2"
          onClick={onClose}
        >
          {t("tools.mcpAdd")}
        </Link>
      </div>
    );
  }

  return (
    <div className="thin-scrollbar max-h-64 divide-y divide-border overflow-y-auto">
      {servers.map((server) => {
        const grant = grantsByServer.get(server.id);
        const validNames = new Set(server.tools.map((tool) => tool.name));
        const enabledCount = grant && grant.revision === server.revision
          ? grant.names.filter((name) => validNames.has(name)).length
          : 0;
        const needsReauth = server.oauthStatus === "reauthorize";
        return (
          <button
            key={server.id}
            type="button"
            onClick={() => onSelectServer(server.id)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-accent hover:text-accent-foreground"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-1.5">
                {needsReauth && (
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
                )}
                <span className="truncate text-base font-medium md:text-sm">{server.name}</span>
              </span>
              <span className={needsReauth
                ? "truncate text-sm text-destructive md:text-xs"
                : "truncate text-sm text-muted-foreground md:text-xs"}
              >
                {needsReauth
                  ? tMcp("oauthExpired")
                  : tMcp("selected", { count: enabledCount, total: server.tools.length })}
              </span>
            </span>
            <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        );
      })}
    </div>
  );
}

type ServerToolsProps = {
  assistantId: string;
  server: McpServer;
  grant?: McpGrants;
  grantsPending: boolean;
  grantsError: unknown;
  save: ReturnType<typeof useMcpGrants>["save"];
  onRetry: () => void;
  onClose: () => void;
};

function ServerTools({
  assistantId,
  server,
  grant,
  grantsPending,
  grantsError,
  save,
  onRetry,
  onClose,
}: ServerToolsProps) {
  const t = useTranslations("Chat.Pickers");
  const tMcp = useTranslations("Settings.Mcp");
  const tErrors = useTranslations("Errors");
  const isNative = usePikaNative() !== null;
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visibleTools = needle
    ? server.tools.filter((tool) =>
      tool.name.toLowerCase().includes(needle) ||
      (tool.description?.toLowerCase().includes(needle) ?? false))
    : server.tools;
  const enabled = new Set(grant?.names);
  const readOnly = server.tools.filter((tool) => tool.readOnly === true).map((tool) => tool.name);
  const update = (names: string[]) => {
    if (grant) save.mutate({ ...grant, assistantId, names });
  };

  return (
    <div className="flex flex-col gap-2">
      {server.oauthStatus === "reauthorize" && (
        <div className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
          <p>{t("tools.mcpReauthorizeHint")}</p>
          <Link
            href={MCP_SETTINGS_HREF}
            replace={isNative}
            className="w-fit font-medium underline underline-offset-2"
            onClick={onClose}
          >
            {t("tools.mcpReauthorizeAction")}
          </Link>
        </div>
      )}
      {grantsPending ? (
        <p className="px-2 py-4 text-center text-sm text-muted-foreground md:text-xs">
          {tMcp("loading")}
        </p>
      ) : grantsError || grant?.revision !== server.revision ? (
        <div role="alert" className="px-2 py-2 text-sm text-destructive md:text-xs">
          {grantsError ? apiErrorMessage(grantsError, tErrors, "mcp.action") : tErrors("mcp.stale")}{" "}
          <button type="button" className="underline" onClick={onRetry}>
            {tMcp("retry")}
          </button>
        </div>
      ) : (
        <>
          {server.tools.length > SEARCH_THRESHOLD && (
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("tools.mcpSearch")}
              aria-label={t("tools.mcpSearch")}
              autoComplete="off"
              className="h-8 text-sm md:text-xs"
            />
          )}
          <div className="flex flex-wrap items-center gap-1 px-1">
            <span className="mr-auto text-xs font-medium text-muted-foreground tabular-nums" role="status">
              {tMcp("selected", { count: enabled.size, total: server.tools.length })}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={save.isPending}
              onClick={() => update(readOnly)}
            >
              {t("tools.mcpReadOnlyShort")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={save.isPending}
              onClick={() => update(server.tools.map(({ name }) => name))}
            >
              {t("tools.mcpAllShort")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={save.isPending}
              onClick={() => update([])}
            >
              {t("tools.mcpNoneShort")}
            </Button>
          </div>
          <p className="px-1 text-xs text-muted-foreground">
            {readOnly.length === 0 && `${tMcp("noReadOnly")} `}{t("tools.mcpAutoRunHint")}
          </p>
          {save.isError && (
            <p role="alert" className="px-1 text-xs text-destructive">
              {apiErrorMessage(save.error, tErrors, "mcp.action")}
            </p>
          )}
          {visibleTools.length === 0 ? (
            <p className="px-2 py-4 text-center text-sm text-muted-foreground md:text-xs">
              {t("tools.mcpNoMatch")}
            </p>
          ) : (
            <div className="thin-scrollbar max-h-60 divide-y divide-border overflow-y-auto px-1">
              {visibleTools.map((tool) => (
                <label
                  key={tool.name}
                  className="flex cursor-pointer items-start gap-2.5 py-2 leading-snug"
                >
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-1 wrap-anywhere">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-medium text-foreground">{tool.name}</span>
                      <SettingsBadge dot={false}>
                        {tMcp(tool.readOnly ? "readOnly" : tool.readOnly === false ? "writable" : "unspecified")}
                      </SettingsBadge>
                    </span>
                    {tool.description && (
                      <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
                        {tool.description}
                      </span>
                    )}
                    {tool.excludedFormats.length > 0 && (
                      <span className="text-xs font-normal text-muted-foreground">
                        {tMcp("excluded", { formats: tool.excludedFormats.map((format) => tMcp(format)).join(", ") })}
                      </span>
                    )}
                  </span>
                  <Switch
                    className="mt-0.5 shrink-0"
                    checked={enabled.has(tool.name)}
                    disabled={save.isPending}
                    aria-label={tool.name}
                    onCheckedChange={(checked) => update(
                      checked ? [...enabled, tool.name] : grant.names.filter((item) => item !== tool.name),
                    )}
                  />
                </label>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
