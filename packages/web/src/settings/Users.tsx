import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  Button,
  IconButton,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  List,
  ListRow,
  Select,
  Skeleton,
} from "@skoop/ui";
import { useFetched, useTask, useTasks } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import type { Role, UserView } from "@skoop/contract";
import { users } from "@/api/users";

const ROLES: { id: Role; label: () => string; hint: () => string }[] = [
  { id: "viewer", label: msg.role_viewer, hint: msg.role_viewer_hint },
  { id: "manager", label: msg.role_manager, hint: msg.role_manager_hint },
  { id: "owner", label: msg.role_owner, hint: msg.role_owner_hint },
];
const isRole = (s: string): s is Role => ROLES.some((r) => r.id === s);
const MIN = 8;

// Create, or set a new password for an existing user: the same two-field dialog.
const PasswordDialog = ({
  forUser,
  onClose,
  onDone,
}: {
  forUser?: UserView;
  onClose: () => void;
  onDone: (u: UserView) => void;
}) => {
  const [name, setName] = useState(forUser?.name ?? "");
  const [role, setRole] = useState<Role>("viewer");
  const [password, setPassword] = useState("");
  const [busy, run] = useTask();
  const bad =
    !forUser && !/^[\w.-]+$/.test(name)
      ? msg.user_bad_name()
      : password.length < MIN
        ? msg.password_min({ min: MIN })
        : undefined;
  const submit = () =>
    run(
      () => (forUser ? users.update(forUser.id, { password }) : users.create({ name, role, password })),
      (u) => {
        onDone(u);
        onClose();
      },
    );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={msg.close()} className="sm:max-w-96">
        <DialogHeader>
          <DialogTitle>{forUser ? msg.new_password_for({ name: forUser.name }) : msg.add_user()}</DialogTitle>
          <DialogDescription>{forUser ? msg.new_password_hint() : msg.add_user_hint()}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!bad) void submit();
          }}
        >
          {!forUser && (
            <>
              <Field label={msg.name()} htmlFor="u-name">
                <Input id="u-name" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label={msg.role()} htmlFor="u-role" hint={ROLES.find((r) => r.id === role)?.hint()}>
                <Select id="u-role" value={role} onChange={(e) => isRole(e.target.value) && setRole(e.target.value)}>
                  {ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label()}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field label={msg.password()} htmlFor="u-pass">
            <Input
              id="u-pass"
              type="password"
              value={password}
              autoFocus={!!forUser}
              autoComplete="new-password"
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <DialogFooter className="items-center sm:justify-between">
            <span className="text-2xs text-muted-foreground">{bad}</span>
            <Button type="submit" size="sm" disabled={!!bad} loading={busy}>
              {forUser ? msg.set_password() : msg.add()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export const UsersTab = () => {
  const [list, setList] = useFetched(() => users.list());
  const [dialog, setDialog] = useState<{ forUser?: UserView }>();
  const [busy, run] = useTasks<number>();
  const put = (u: UserView) =>
    setList((l) => (l?.some((x) => x.id === u.id) ? l.map((x) => (x.id === u.id ? u : x)) : [...(l ?? []), u]));
  const setRole = (u: UserView, role: Role) => run(u.id, () => users.update(u.id, { role }), put);
  const remove = (u: UserView) => {
    return run(
      u.id,
      () => users.remove(u.id),
      () => setList((l) => l?.filter((x) => x.id !== u.id)),
    );
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-body text-muted-foreground">{msg.users_intro()}</p>
        <Button size="sm" icon={<Plus />} onClick={() => setDialog({})}>
          {msg.add()}
        </Button>
      </div>
      {!list ? (
        <Skeleton className="h-24" />
      ) : (
        <List>
          {list.map((u) => (
            <ListRow
              key={u.id}
              icon={<Avatar name={u.name} />}
              title={u.name}
              sub={msg.since({ date: new Date(u.createdAt).toLocaleDateString(getLocale()) })}
            >
              <Select
                size="sm"
                aria-label={msg.role_of({ name: u.name })}
                value={u.role}
                disabled={busy !== undefined}
                onChange={(e) => isRole(e.target.value) && void setRole(u, e.target.value)}
                className="w-auto"
              >
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label()}
                  </option>
                ))}
              </Select>
              <IconButton
                size="sm"
                label={msg.new_password_for({ name: u.name })}
                onClick={() => setDialog({ forUser: u })}
              >
                <KeyRound className="size-4" />
              </IconButton>
              <ConfirmDialog
                icon={<Trash2 />}
                title={msg.remove_user_q({ name: u.name })}
                cancel={msg.cancel()}
                confirm={msg.remove()}
                onConfirm={() => void remove(u)}
              >
                <IconButton
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  label={msg.remove_name({ name: u.name })}
                  disabled={busy !== undefined}
                  loading={busy === u.id}
                >
                  <Trash2 />
                </IconButton>
              </ConfirmDialog>
            </ListRow>
          ))}
        </List>
      )}
      {dialog && <PasswordDialog forUser={dialog.forUser} onClose={() => setDialog(undefined)} onDone={put} />}
    </div>
  );
};
