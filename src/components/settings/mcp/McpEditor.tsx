"use client";

import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMcpChange, useMcpTest } from "@/hooks/use-mcp";
import { apiErrorMessage } from "@/lib/api/error-message";
import { mcpFieldsSchema, type McpServer } from "@/lib/schemas/mcp";

type Props = { server?: McpServer; onClose: (id?: string) => void };
const modes = ["keep", "none", "bearer", "headers"] as const;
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

function ConnectionForm({ server, onClose }: Props) {
  const t = useTranslations("Settings.Mcp");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const save = useMcpChange();
  const test = useMcpTest();
  const [name, setName] = useState(server?.name ?? "");
  const [url, setUrl] = useState(server?.url ?? "");
  const [selectedMode, setSelectedMode] = useState<Mode>(server?.configured ? "keep" : "none");
  const [token, setToken] = useState("");
  const [headers, setHeaders] = useState([{ name: "", value: "" }]);
  const auth = selectedMode === "headers" ? { headers } : selectedMode === "bearer" ? { token } : undefined;
  const parsed = mcpFieldsSchema.safeParse({ name, url, auth }).data;
  const moved = !!server && (parsed?.url ?? mcpFieldsSchema.shape.url.safeParse(url).data) !== server.url;
  const mode = moved && selectedMode === "keep" ? "none" : selectedMode;
  const options = modes.filter((key) => key !== "keep" || (server?.configured && !moved));
  const fields = parsed && mode === "none" ? { ...parsed, auth: null } : parsed;
  const busy = save.isPending || test.isPending;
  const reset = () => { test.reset(); save.reset(); };
  return (
    <form className="flex min-w-0 flex-col gap-4" onChange={reset} onSubmit={(event) => {
      event.preventDefault();
      if (!fields || busy) return;
      save.mutate({ id: server?.id, fields }, { onSuccess: (saved) => onClose(saved?.id) });
    }}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        <Label className="flex-col items-start">{t("name")}
          <Input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
        </Label>
        <Label className="flex-col items-start">{t("url")}
          <Input required type="url" maxLength={2048} value={url} onChange={(event) => setUrl(event.target.value)} />
        </Label>
        {moved && <p className="text-sm text-muted-foreground">{t("moveHint")}</p>}
        <Select items={options.map((value) => ({ value, label: t(value) }))} value={mode} disabled={busy}
          onValueChange={(value) => { if (value) { setSelectedMode(value); reset(); } }}>
          <SelectTrigger aria-label={t("auth")} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{options.map((key) => <SelectItem key={key} value={key}>{t(key)}</SelectItem>)}</SelectContent>
        </Select>
        {mode === "bearer" && <Label className="flex-col items-start">{t("bearer")}
          <Input type="password" autoComplete="new-password" value={token} onChange={(event) => setToken(event.target.value)} />
        </Label>}
        {mode === "headers" && <>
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
          <Button type="button" variant="outline" disabled={headers.length >= 16}
            onClick={() => { reset(); setHeaders([...headers, { name: "", value: "" }]); }}>{t("addHeader")}</Button>
        </>}
      </fieldset>
      {name && url && !fields && <p className="text-sm text-muted-foreground">{t("invalid")}</p>}
      {(test.isError || save.isError) && <p role="alert" className="text-destructive">{apiErrorMessage(test.error ?? save.error, tErrors, "mcp.action")}</p>}
      {test.data && <div role="status" className="text-sm">
        <p>{t("tested", { count: test.data.length })}</p>
        <p className="max-h-28 overflow-y-auto wrap-anywhere text-muted-foreground">{test.data.map((tool) => tool.name).join(", ")}</p>
      </div>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        <Button type="button" variant="outline" disabled={busy || !fields} onClick={() => {
          if (fields) { save.reset(); test.mutate({ id: server?.id, ...fields }); }
        }}>{t(test.isPending ? "testing" : "test")}</Button>
        <Button type="submit" disabled={busy || !fields}>{t(save.isPending ? "saving" : "save")}</Button>
      </DialogFooter>
    </form>
  );
}
