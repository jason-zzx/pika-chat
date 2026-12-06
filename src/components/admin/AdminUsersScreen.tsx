"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { MoreHorizontalIcon, PlusIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type SubmitEvent } from "react";

import SettingsBadge from "@/components/settings/SettingsBadge";
import SettingsCard from "@/components/settings/SettingsCard";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { deleteAdminUser } from "@/lib/api/admin-users";
import { apiErrorMessage } from "@/lib/api/error-message";
import {
  type Actor,
  canAdminister,
  parseActorRole,
} from "@/lib/auth-hierarchy";
import { authClient } from "@/lib/auth-client";

import UserQuotaDialog from "./UserQuotaDialog";

type AssignableRole = "admin" | "user";

type AdminUser = {
  id: string;
  email: string;
  name: string;
  role?: string | null;
  banned?: boolean | null;
  username?: string | null;
  createdAt?: string | Date;
};

type AdminUsersScreenProps = {
  actor: Actor;
  demo: boolean;
};

const PAGE_SIZE = 50;

// Hoisted so JSX carries no bare string literal (i18next/no-literal-string).
const TONE_DESTRUCTIVE = "destructive";

async function listAdminUsers(
  page: number,
  hideGuests: boolean,
): Promise<{ users: AdminUser[]; total: number }> {
  const result = await authClient.admin.listUsers({
    query: {
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
      sortBy: "createdAt",
      sortDirection: "desc",
      ...(hideGuests
        ? { filterField: "isAnonymous", filterOperator: "ne", filterValue: true }
        : {}),
    },
  });
  if (result.error) {
    // Key-based like the server error contract: never displayed verbatim.
    throw new Error("actions.listUsers");
  }
  return { users: result.data.users, total: result.data.total };
}

export default function AdminUsersScreen({
  actor,
  demo,
}: AdminUsersScreenProps) {
  const queryClient = useQueryClient();
  const t = useTranslations("Admin");
  const tErrors = useTranslations("Errors");
  const format = useFormatter();
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [quotaUser, setQuotaUser] = useState<AdminUser | null>(null);
  const [resetUser, setResetUser] = useState<AdminUser | null>(null);
  const [deleteUser, setDeleteUser] = useState<AdminUser | null>(null);
  const [page, setPage] = useState(0);
  const [showGuests, setShowGuests] = useState(false);
  const hideGuests = demo && !showGuests;
  const users = useQuery({
    queryKey: ["admin-users", page, hideGuests],
    queryFn: () => listAdminUsers(page, hideGuests),
    placeholderData: keepPreviousData,
  });
  const total = users.data?.total ?? 0;
  // A delete can empty the last page, which would also hide the pager.
  if (
    users.isSuccess &&
    !users.isPlaceholderData &&
    page > 0 &&
    page * PAGE_SIZE >= total
  ) {
    setPage(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
  }

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["admin-users"] });

  const createUser = useMutation({
    mutationFn: async (input: {
      username: string;
      email: string;
      password: string;
      role: AssignableRole;
    }) => {
      const result = await authClient.admin.createUser({
        email: input.email,
        password: input.password,
        name: input.username,
        role: input.role,
        data: { username: input.username },
      });
      if (result.error) {
        throw new Error("actions.createUser");
      }
    },
    onSuccess: () => {
      setError(null);
      setCreateOpen(false);
      void invalidate();
    },
    onError: (caught) =>
      setError(apiErrorMessage(caught, tErrors, "actions.createUser")),
  });

  async function onCreate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    await createUser.mutateAsync({
      username: String(data.get("username") ?? ""),
      email: String(data.get("email") ?? ""),
      password: String(data.get("password") ?? ""),
      role: String(data.get("role") ?? "user") === "admin" ? "admin" : "user",
    });
    form.reset();
  }

  async function onSetRole(userId: string, role: AssignableRole) {
    setError(null);
    const result = await authClient.admin.setRole({ userId, role });
    if (result.error) {
      setError(apiErrorMessage(result.error, tErrors, "actions.setRole"));
      return;
    }
    await invalidate();
  }

  async function onToggleBan(user: AdminUser) {
    setError(null);
    const result = user.banned
      ? await authClient.admin.unbanUser({ userId: user.id })
      : await authClient.admin.banUser({ userId: user.id });
    if (result.error) {
      setError(apiErrorMessage(result.error, tErrors, "actions.updateBan"));
      return;
    }
    await invalidate();
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {users.error ? (
        <p className="text-sm text-destructive">
          {apiErrorMessage(users.error, tErrors, "actions.listUsers")}
        </p>
      ) : null}

      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight">
            {t("usersTitle")}
          </h2>
          <div className="flex items-center gap-3">
            {demo ? (
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={showGuests}
                  onChange={(event) => {
                    setShowGuests(event.target.checked);
                    setPage(0);
                  }}
                />
                {t("showGuests")}
              </label>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon aria-hidden="true" />
              {t("createUserTitle")}
            </Button>
          </div>
        </div>

        <SettingsCard className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("userColumn")}
                  </th>
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("roleColumn")}
                  </th>
                  <th className="px-4 py-2.5 text-left text-xs font-medium text-muted-foreground">
                    {t("createdColumn")}
                  </th>
                  <th className="px-4 py-2.5 text-right text-xs font-medium text-muted-foreground">
                    <span className="sr-only">{t("actionsColumn")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(users.data?.users ?? []).map((user) => {
                  const target = {
                    userId: user.id,
                    role: parseActorRole(user.role),
                  };
                  const nextRole: AssignableRole =
                    // eslint-disable-next-line i18next/no-literal-string -- role tokens (data values), not copy
                    target.role === "admin" ? "user" : "admin";
                  const showSetRole = canAdminister(
                    actor,
                    target,
                    "set-role",
                    nextRole,
                  );
                  const showBan = canAdminister(
                    actor,
                    target,
                    user.banned ? "unban" : "ban",
                  );
                  const showReset = canAdminister(
                    actor,
                    target,
                    "set-user-password",
                  );
                  const showQuota = canAdminister(actor, target, "set-quota");
                  const showDelete = canAdminister(actor, target, "remove-user");
                  const roleLabel =
                    target.role === "super_admin"
                      ? t("roleSuperAdmin")
                      : target.role === "admin"
                        ? t("roleAdmin")
                        : t("roleUser");
                  const displayName = user.username ?? user.name;

                  return (
                    <tr
                      key={user.id}
                      className="border-b border-border transition-colors last:border-b-0 hover:bg-muted/40"
                    >
                      <td className="px-4 py-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            aria-hidden="true"
                            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold uppercase text-muted-foreground"
                          >
                            {(displayName ?? user.email).charAt(0)}
                          </span>
                          <div className="flex min-w-0 flex-col">
                            <p className="truncate font-medium">
                              {displayName}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {user.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <SettingsBadge dot={false}>{roleLabel}</SettingsBadge>
                          {user.banned ? (
                            <SettingsBadge tone={TONE_DESTRUCTIVE}>
                              {t("bannedBadge")}
                            </SettingsBadge>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {user.createdAt
                          ? format.dateTime(new Date(user.createdAt), {
                              // eslint-disable-next-line i18next/no-literal-string -- Intl format token, not copy
                              dateStyle: "medium",
                            })
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {showSetRole || showBan || showReset || showQuota || showDelete ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              aria-label={t("userActions", {
                                name: displayName ?? user.email,
                              })}
                              render={<Button variant="ghost" size="icon-sm" />}
                            >
                              <MoreHorizontalIcon aria-hidden="true" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {showSetRole ? (
                                <DropdownMenuItem
                                  onClick={() => void onSetRole(user.id, nextRole)}
                                >
                                  {target.role === "admin"
                                    ? t("makeUser")
                                    : t("makeAdmin")}
                                </DropdownMenuItem>
                              ) : null}
                              {showReset ? (
                                <DropdownMenuItem
                                  onClick={() => setResetUser(user)}
                                >
                                  {t("resetPassword")}
                                </DropdownMenuItem>
                              ) : null}
                              {showQuota ? (
                                <DropdownMenuItem
                                  onClick={() => setQuotaUser(user)}
                                >
                                  {t("quotaAction")}
                                </DropdownMenuItem>
                              ) : null}
                              {showBan ? (
                                <DropdownMenuItem
                                  variant={
                                    user.banned ? undefined : TONE_DESTRUCTIVE
                                  }
                                  onClick={() => void onToggleBan(user)}
                                >
                                  {user.banned ? t("unban") : t("ban")}
                                </DropdownMenuItem>
                              ) : null}
                              {showDelete ? (
                                <DropdownMenuItem
                                  variant={TONE_DESTRUCTIVE}
                                  onClick={() => setDeleteUser(user)}
                                >
                                  {t("deleteAction")}
                                </DropdownMenuItem>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SettingsCard>
        {total > PAGE_SIZE ? (
          <div className="flex items-center justify-end gap-3 text-sm text-muted-foreground">
            <span>
              {t("pageRange", {
                from: page * PAGE_SIZE + 1,
                to: Math.min((page + 1) * PAGE_SIZE, total),
                total,
              })}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              {t("previousPage")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={(page + 1) * PAGE_SIZE >= total}
              onClick={() => setPage(page + 1)}
            >
              {t("nextPage")}
            </Button>
          </div>
        ) : null}
      </section>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("createUserTitle")}</DialogTitle>
            <DialogDescription>{t("createUserDescription")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={onCreate} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="create-username">{t("usernameLabel")}</Label>
              <Input id="create-username" name="username" required />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="create-email">{t("emailLabel")}</Label>
              <Input id="create-email" name="email" type="email" required />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="create-password">{t("passwordLabel")}</Label>
              <Input
                id="create-password"
                name="password"
                type="password"
                required
                minLength={8}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="create-role">{t("roleLabel")}</Label>
              <Select
                name="role"
                defaultValue="user"
                items={{ user: t("roleUser"), admin: t("roleAdmin") }}
              >
                <SelectTrigger id="create-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* eslint-disable-next-line i18next/no-literal-string -- select wire values, not copy */}
                  <SelectItem value="user">{t("roleUser")}</SelectItem>
                  {/* eslint-disable-next-line i18next/no-literal-string -- select wire values, not copy */}
                  <SelectItem value="admin">{t("roleAdmin")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={createUser.isPending}>
                {createUser.isPending ? t("creating") : t("create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {quotaUser ? (
        <UserQuotaDialog
          key={quotaUser.id}
          userId={quotaUser.id}
          label={quotaUser.username ?? quotaUser.name}
          onOpenChange={(next) => {
            if (!next) {
              setQuotaUser(null);
            }
          }}
        />
      ) : null}
      {resetUser ? (
        <ResetPasswordDialog
          key={resetUser.id}
          userId={resetUser.id}
          label={resetUser.username ?? resetUser.name ?? resetUser.email}
          onClose={() => setResetUser(null)}
        />
      ) : null}
      {deleteUser ? (
        <DeleteUserDialog
          key={deleteUser.id}
          userId={deleteUser.id}
          label={deleteUser.username ?? deleteUser.name}
          onClose={() => setDeleteUser(null)}
          onDeleted={() => void invalidate()}
        />
      ) : null}
    </div>
  );
}

function DeleteUserDialog({
  userId,
  label,
  onClose,
  onDeleted,
}: {
  userId: string;
  label: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("Admin");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const [confirmation, setConfirmation] = useState("");
  const remove = useMutation({
    mutationFn: () => deleteAdminUser(userId),
    onSuccess: () => {
      onDeleted();
      onClose();
    },
  });

  return (
    <AlertDialog open onOpenChange={onClose}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("deleteTitle", { name: label })}</AlertDialogTitle>
          <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-1">
          <Label htmlFor="delete-user-confirm">
            {t("deleteConfirmLabel", { name: label })}
          </Label>
          <Input
            id="delete-user-confirm"
            autoComplete="off"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        {remove.error ? (
          <p className="text-sm text-destructive">
            {apiErrorMessage(remove.error, tErrors, "actions.deleteUser")}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={remove.isPending || confirmation !== label}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? t("deleting") : t("deleteAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ResetPasswordDialog({
  userId,
  label,
  onClose,
}: {
  userId: string;
  label: string;
  onClose: () => void;
}) {
  const t = useTranslations("Admin");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = String(new FormData(event.currentTarget).get("password") ?? "").trim();
    if (!next || pending) {
      return;
    }
    setError(null);
    setPending(true);
    const result = await authClient.admin.setUserPassword({
      userId,
      newPassword: next,
    });
    setPending(false);
    if (result.error) {
      setError(apiErrorMessage(result.error, tErrors, "actions.resetPassword"));
      return;
    }
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("resetPasswordTitle", { name: label })}</DialogTitle>
          <DialogDescription>
            {t("resetPasswordDescription")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <div className="flex flex-col gap-1">
            <Label htmlFor="reset-user-password">{t("newPasswordLabel")}</Label>
            <Input
              id="reset-user-password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t("resetting") : t("resetPassword")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
