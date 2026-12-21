"use client";

import { ChevronDownIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMcpChange, useMcpOAuthStart, useMcpTest } from "@/hooks/use-mcp";
import { usePikaNative } from "@/hooks/use-pika-native";
import { apiErrorCode, apiErrorMessage } from "@/lib/api/error-message";
import { mcpFieldsSchema, mcpOAuthStartSchema, type McpOAuthStart, type McpServer } from "@/lib/schemas/mcp";

type Props = {
  server?: McpServer;
  oauth?: boolean;
  redirectUri: string;
  onTicket: (ticket: string) => void;
  onClose: (id?: string) => void;
};
const modes = ["keep", "none", "oauth", "bearer", "headers"] as const;
type Mode = (typeof modes)[number];

export default function McpEditor(props: Props) {
  const t = useTranslations("Settings.Mcp");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent className="max-h-[min(85dvh,calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom))))] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(props.server ? "edit" : "create")}</DialogTitle>
          <DialogDescription>{t("connectionHint")}</DialogDescription>
        </DialogHeader>
        <ConnectionForm {...props} />
      </DialogContent>
    </Dialog>
  );
}

function ConnectionForm({ server, oauth, redirectUri, onTicket, onClose }: Props) {
  const t = useTranslations("Settings.Mcp");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const authId = useId();
  const save = useMcpChange();
  const test = useMcpTest();
  const native = usePikaNative();
  const start = useMcpOAuthStart(native?.mcpOAuth);
  const [name, setName] = useState(server?.name ?? "");
  const [url, setUrl] = useState(server?.url ?? "");
  const [selectedMode, setSelectedMode] = useState<Mode>(oauth ? "oauth" : server?.configured ? "keep" : "none");
  const [token, setToken] = useState("");
  const [headers, setHeaders] = useState([{ name: "", value: "" }]);
  const [client, setClient] = useState<McpOAuthStart["client"]>();
  const upgrade = !!native && !native.mcpOAuth;
  const changedUri = start.data && "redirectUri" in start.data ? start.data.redirectUri : undefined;
  const authorization = selectedMode === "oauth" ? mcpOAuthStartSchema.safeParse({
    name, url, client, id: server?.id, revision: server?.revision, confirmedRedirectUri: changedUri,
  }).data : undefined;
  const auth = selectedMode === "headers" ? { headers } : selectedMode === "bearer" ? { token } : undefined;
  const parsed = selectedMode === "oauth" ? undefined : mcpFieldsSchema.safeParse({ name, url, auth }).data;
  const moved = !!server && (parsed?.url ?? authorization?.url ?? mcpFieldsSchema.shape.url.safeParse(url).data) !== server.url;
  const mode = moved && selectedMode === "keep" ? "none" : selectedMode;
  const options = modes.filter((key) => key !== "keep" || (server?.configured && !moved));
  const fields = parsed && mode === "none" ? { ...parsed, auth: null } : parsed;
  const busy = save.isPending || test.isPending || start.isPending;
  const reset = () => { test.reset(); save.reset(); start.reset(); };
  const error = test.error ?? save.error ?? start.error;
  const code = apiErrorCode(error);
  const selectOAuth = () => { reset(); setSelectedMode("oauth"); };
  return (
    <form className="flex min-w-0 flex-col gap-4" onChange={reset} onSubmit={(event) => {
      event.preventDefault();
      if (busy) return;
      if (fields) {
        save.mutate({ id: server?.id, fields }, { onSuccess: (saved) => onClose(saved?.id) });
        return;
      }
      if (!authorization || upgrade) return;
      start.mutate(authorization, { onSuccess: (result) => {
        if (result && "ticket" in result) onTicket(result.ticket);
      } });
    }}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        <Label className="flex-col items-start gap-1.5">{t("name")}
          <Input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
        </Label>
        <Label className="flex-col items-start gap-1.5">{t("url")}
          <Input required type="url" maxLength={2048} value={url} onChange={(event) => setUrl(event.target.value)} />
        </Label>
        {moved && <p className="text-sm text-muted-foreground">{t("moveHint")}</p>}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={authId}>{t("auth")}</Label>
          <Select items={options.map((value) => ({ value, label: t(value) }))} value={mode} disabled={busy}
            onValueChange={(value) => { if (value) { setSelectedMode(value); reset(); } }}>
            <SelectTrigger id={authId} aria-label={t("auth")} className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{options.map((key) => <SelectItem key={key} value={key}>{t(key)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {mode === "oauth" && upgrade && <p role="alert" className="text-sm text-destructive">{t("oauthUpgrade")}</p>}
        {mode === "oauth" && !upgrade && (
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3">
            {changedUri ? <p role="alert" className="text-sm">{t("oauthRedirectChanged")}</p> : <>
              {!client && <p className="text-sm text-muted-foreground">{t(server?.oauthStatus && !moved ? "oauthReuse" : "oauthAuto")}</p>}
              <Button type="button" variant="outline" size="sm" className="self-start" aria-expanded={!!client} onClick={() => {
                reset();
                setClient(client ? undefined : { clientId: "" });
              }}>
                {t("oauthAdvanced")}<ChevronDownIcon aria-hidden="true" className={client ? "rotate-180" : ""} />
              </Button>
            </>}
            {(client || changedUri) && (
              <Label className="flex-col items-start gap-1.5">{t("oauthRedirectUri")}
                <Input readOnly value={changedUri ?? redirectUri} onFocus={(event) => event.target.select()} />
              </Label>
            )}
            {client && <>
              <Label className="flex-col items-start gap-1.5">{t("oauthClientId")}
                <Input required maxLength={2048} value={client.clientId}
                  onChange={(event) => setClient({ ...client, clientId: event.target.value })} />
              </Label>
              <Label className="flex-col items-start gap-1.5">{t("oauthSecret")}
                <Input type="password" autoComplete="new-password" maxLength={8192} value={client.clientSecret ?? ""}
                  onChange={(event) => setClient(event.target.value ? { ...client, clientSecret: event.target.value } : { clientId: client.clientId })} />
              </Label>
              {client.clientSecret && (
                <Label className="flex-col items-start gap-1.5">{t("oauthIssuer")}
                  <Input required type="url" maxLength={2048} value={client.issuer ?? ""}
                    onChange={(event) => setClient({ ...client, issuer: event.target.value })} />
                </Label>
              )}
            </>}
          </div>
        )}
        {mode === "bearer" && (
          <Label className="flex-col items-start gap-1.5">{t("bearer")}
            <Input type="password" autoComplete="new-password" value={token} onChange={(event) => setToken(event.target.value)} />
          </Label>
        )}
        {mode === "headers" && (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
            {headers.map((header, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input aria-label={t("headerName")} placeholder={t("headerName")} value={header.name}
                  onChange={(event) => setHeaders(headers.with(index, { ...header, name: event.target.value }))} />
                <Input aria-label={t("headerValue")} placeholder={t("headerValue")} type="password" autoComplete="new-password" value={header.value}
                  onChange={(event) => setHeaders(headers.with(index, { ...header, value: event.target.value }))} />
                {headers.length > 1 && <Button aria-label={t("removeHeader")} type="button" size="icon-lg" variant="ghost"
                  onClick={() => { reset(); setHeaders(headers.toSpliced(index, 1)); }}><XIcon aria-hidden="true" /></Button>}
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="self-start" disabled={headers.length >= 16}
              onClick={() => { reset(); setHeaders([...headers, { name: "", value: "" }]); }}>{t("addHeader")}</Button>
          </div>
        )}
      </fieldset>
      {name && url && !fields && !authorization && <p className="text-sm text-muted-foreground">
        {t(mode === "oauth" ? "oauthInvalid" : "invalid")}
      </p>}
      {error && <div role="alert" className="text-sm text-destructive">
        {apiErrorMessage(error, tErrors, start.isError ? "mcp.oauthAuthorization" : "mcp.action")}
        {(code === "MCP_OAUTH_CHALLENGE" || code === "MCP_REAUTHORIZE") && <Button type="button" variant="link"
          onClick={selectOAuth}>{t(code === "MCP_REAUTHORIZE" ? "reauthorize" : "useOAuth")}</Button>}
      </div>}
      {start.data === null && <p role="status" className="text-sm text-muted-foreground">{t("oauthCanceled")}</p>}
      {test.data && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
          <p className="font-medium">{t("tested", { count: test.data.length })}</p>
          {test.data.length > 0 && (
            <div className="thin-scrollbar flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {test.data.map((tool) => (
                <span
                  key={tool.name}
                  className="rounded-md border border-border bg-background px-2 py-0.5 font-mono text-xs text-foreground"
                >
                  {tool.name}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        {mode === "oauth" ? (
          <Button type="submit" disabled={busy || upgrade || !authorization}>
            {t(start.isPending ? "oauthWaiting" : changedUri ? "oauthConfirm" : "authorize")}
          </Button>
        ) : <>
          <Button type="button" variant="outline" disabled={busy || !fields} onClick={() => {
            if (fields) { save.reset(); test.mutate({ id: server?.id, ...fields }); }
          }}>{t(test.isPending ? "testing" : "test")}</Button>
          <Button type="submit" disabled={busy || !fields}>{t(save.isPending ? "saving" : "save")}</Button>
        </>}
      </DialogFooter>
    </form>
  );
}
