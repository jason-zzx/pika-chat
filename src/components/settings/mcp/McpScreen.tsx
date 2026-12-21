"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import SettingsBadge from "@/components/settings/SettingsBadge";
import SettingsCard from "@/components/settings/SettingsCard";
import SettingsSection from "@/components/settings/SettingsSection";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAssistantTree } from "@/hooks/use-assistant-tree";
import { useMcpChange, useMcpGrants, useMcpOAuthFinish, useMcpServers } from "@/hooks/use-mcp";
import { apiErrorCode, apiErrorMessage } from "@/lib/api/error-message";
import type { McpServer } from "@/lib/schemas/mcp";
import { useComposerStore } from "@/stores/composer-store";
import McpEditor from "./McpEditor";

function Picker({ label, items, selected, onChange }: {
  label: string; items: { id: string; name: string }[]; selected: string; onChange: (id: string) => void;
}) {
  return (
    <Select items={items.map(({ id, name }) => ({ value: id, label: name }))} value={selected}
      onValueChange={(id) => { if (id) onChange(id); }}>
      <SelectTrigger aria-label={label} className="w-full min-w-0"><SelectValue className="truncate" /></SelectTrigger>
      <SelectContent>{items.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export default function McpScreen({ redirectUri }: { redirectUri: string }) {
  const t = useTranslations("Settings.Mcp");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const list = useMcpServers();
  const change = useMcpChange();
  const { mutate: finish, isPending: finishing, error: finishError, reset: resetFinish } = useMcpOAuthFinish();
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<{ server?: McpServer; oauth?: boolean } | null>(null);
  const [deleting, setDeleting] = useState<McpServer | null>(null);
  const submitTicket = useCallback((ticket: string) => {
    finish(ticket, { onSuccess: ({ id }) => setSelected(id) });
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
  const server = servers.find(({ id }) => id === selected) ?? servers[0];
  const challenged = apiErrorCode(change.error) === "MCP_OAUTH_CHALLENGE";
  const oauthTone = server?.oauthStatus === "connected" ? "success" : "destructive";
  const edit = (server?: McpServer, oauth = false) => {
    resetFinish();
    change.reset();
    setEditor({ server, oauth });
  };
  return (
    <fieldset disabled={finishing} className="flex min-w-0 flex-col gap-5">
      {finishing && <p role="status">{t("oauthFinishing")}</p>}
      {finishError && <p role="alert" className="text-destructive">{apiErrorMessage(finishError, tErrors, "mcp.action")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {server && <div className="min-w-0 flex-auto sm:max-w-80">
          <Picker label={t("server")} items={servers} selected={server.id} onChange={(id) => { change.reset(); resetFinish(); setSelected(id); }} />
        </div>}
        <Button onClick={() => edit()}><PlusIcon aria-hidden="true" />{t("create")}</Button>
      </div>
      {list.isError ? <div role="alert">{apiErrorMessage(list.error, tErrors, "mcp.action")}
        <Button variant="link" onClick={() => void list.refetch()}>{t("retry")}</Button>
      </div> : !server ? <p className="text-sm text-muted-foreground">{t(list.isPending ? "loading" : "empty")}</p> : <>
        <SettingsCard className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 flex-auto wrap-anywhere">
            <p className="font-medium">{server.name}</p>
            <p className="text-sm text-muted-foreground">{server.url}</p>
            {server.oauthStatus ? <SettingsBadge tone={oauthTone}>
              {t(server.oauthStatus === "connected" ? "oauthConnected" : "oauthExpired")}
            </SettingsBadge> : <p className="text-xs text-muted-foreground">{t(server.configured ? "configured" : "none")}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {(server.oauthStatus || challenged) && <Button disabled={change.isPending} onClick={() => edit(server, true)}>
              {t(challenged ? "useOAuth" : "reauthorize")}
            </Button>}
            {server.oauthStatus !== "reauthorize" && <Button variant="outline" disabled={change.isPending} onClick={() => change.mutate({ refresh: server.id })}>
              {t(change.isPending ? "loading" : "refresh")}
            </Button>}
            <Button variant="outline" disabled={change.isPending} onClick={() => edit(server)}>{t("edit")}</Button>
            <Button variant="destructive" disabled={change.isPending} onClick={() => setDeleting(server)}>{t("delete")}</Button>
          </div>
        </SettingsCard>
        {change.isError && <p role="alert" className="text-destructive">{apiErrorMessage(change.error, tErrors, "mcp.action")}</p>}
        <Permissions server={server} />
      </>}
      {editor && <McpEditor server={editor.server} oauth={editor.oauth} redirectUri={redirectUri}
        onTicket={(ticket) => { setEditor(null); submitTicket(ticket); }} onClose={(id) => {
        if (id) { setSelected(id); change.reset(); }
        setEditor(null);
      }} />}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{t("deleteTitle", { name: deleting?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteHint")}{deleting?.oauthStatus && <> {t("oauthDeleteHint")}</>}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => {
              if (deleting) change.mutate({ remove: deleting.id }, { onSuccess: () => setDeleting(null) });
            }}>{t("delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </fieldset>
  );
}

function Permissions({ server }: { server: McpServer }) {
  const t = useTranslations("Settings.Mcp");
  const tree = useAssistantTree();
  const recent = useComposerStore((state) => state.recentAssistantId);
  const [selected, setSelected] = useState<string>();
  const assistants = tree.data?.assistants ?? [];
  const assistant = assistants.find(({ id }) => id === (selected ?? recent)) ?? assistants[0];
  return (
    <SettingsSection title={t("permissions")} description={t("warning")}>
      {tree.isError ? <Button variant="outline" onClick={() => void tree.refetch()}>{t("retry")}</Button>
        : !assistant ? <p>{t(tree.isPending ? "loading" : "noAssistant")}</p> : <>
          <Picker label={t("assistant")} items={assistants} selected={assistant.id} onChange={setSelected} />
          <Tools key={`${assistant.id}:${server.id}`} assistantId={assistant.id} server={server} />
        </>}
    </SettingsSection>
  );
}

function Tools({ assistantId, server }: { assistantId: string; server: McpServer }) {
  const t = useTranslations("Settings.Mcp");
  const tErrors = useTranslations("Errors");
  const { query, save } = useMcpGrants(assistantId);
  const list = useMcpServers();
  const current = query.data?.find((grant) => grant.serverId === server.id);
  if (query.isPending) return <p>{t("loading")}</p>;
  if (query.isError || current?.revision !== server.revision) return (
    <div role="alert">{query.isError ? apiErrorMessage(query.error, tErrors, "mcp.action") : tErrors("mcp.stale")}
      <Button variant="link" onClick={() => { void list.refetch(); void query.refetch(); }}>{t("retry")}</Button>
    </div>
  );
  const enabled = new Set(current.names);
  const readOnly = server.tools.filter((tool) => tool.readOnly === true).map((tool) => tool.name);
  const update = (names: string[]) => save.mutate({ ...current, assistantId, names });
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm font-medium" role="status">{t("selected", { count: enabled.size, total: server.tools.length })}</span>
        <Button disabled={save.isPending} onClick={() => update(readOnly)}>{t("enableReadOnly")}</Button>
        <Button variant="outline" disabled={save.isPending} onClick={() => update(server.tools.map(({ name }) => name))}>{t("enableAll")}</Button>
        <Button variant="outline" disabled={save.isPending} onClick={() => update([])}>{t("disableAll")}</Button>
      </div>
      {!readOnly.length && <p className="text-sm text-muted-foreground">{t("noReadOnly")}</p>}
      {save.isError && <p role="alert" className="text-destructive">{apiErrorMessage(save.error, tErrors, "mcp.action")}</p>}
      <SettingsCard className="divide-y">
        {server.tools.map(({ name, description, readOnly, excludedFormats }) => (
          <Label key={name} className="flex cursor-pointer items-start gap-3 p-4 leading-snug">
            <Checkbox disabled={save.isPending} aria-label={name} checked={enabled.has(name)}
              onCheckedChange={(checked) => update(checked ? [...enabled, name] : current.names.filter((item) => item !== name))} />
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1 wrap-anywhere">
              <span className="flex flex-wrap items-center gap-2">
                {name}<SettingsBadge dot={false}>{t(readOnly ? "readOnly" : readOnly === false ? "writable" : "unspecified")}</SettingsBadge>
              </span>
              {description && <span className="font-normal whitespace-pre-wrap text-muted-foreground">{description}</span>}
              {excludedFormats.length > 0 && <span className="font-normal text-muted-foreground">
                {t("excluded", { formats: excludedFormats.map((format) => t(format)).join(", ") })}
              </span>}
            </span>
          </Label>
        ))}
      </SettingsCard>
    </>
  );
}
