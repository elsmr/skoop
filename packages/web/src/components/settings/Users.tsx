import { KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type Role, type UserView } from "@/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, Row, selectClass } from "./Settings";

const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: "viewer", label: "Viewer", hint: "Watch what is in the library" },
  { id: "manager", label: "Manager", hint: "Also add, follow and remove titles" },
  { id: "owner", label: "Owner", hint: "Everything, including these settings" },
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
  const [busy, setBusy] = useState(false);
  const bad =
    !forUser && !/^[\w.-]+$/.test(name)
      ? "Name: letters, digits, . - _"
      : password.length < MIN
        ? `Password: ${MIN}+ characters`
        : undefined;
  const submit = async () => {
    setBusy(true);
    const r = forUser
      ? await api.users.update(forUser.id, { password })
      : await api.users.create({ name, role, password });
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    onDone(r.data);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{forUser ? `New password for ${forUser.name}` : "Add user"}</DialogTitle>
          <DialogDescription>
            {forUser
              ? "Their current sessions stay signed in; the new password applies at the next login."
              : "They log in with this name and password from any browser on the network."}
          </DialogDescription>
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
              <Field label="Name" htmlFor="u-name">
                <Input id="u-name" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="Role" htmlFor="u-role" hint={ROLES.find((r) => r.id === role)?.hint}>
                <select
                  id="u-role"
                  value={role}
                  onChange={(e) => isRole(e.target.value) && setRole(e.target.value)}
                  className={selectClass}
                >
                  {ROLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          )}
          <Field label="Password" htmlFor="u-pass">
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
            <span className="text-xs text-muted-foreground">{bad}</span>
            <Button type="submit" size="sm" disabled={!!bad || busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} {forUser ? "Set password" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export const UsersTab = () => {
  const [list, setList] = useState<UserView[]>();
  const [dialog, setDialog] = useState<{ forUser?: UserView }>();
  const [busy, setBusy] = useState<number>();
  useEffect(() => {
    void api.users.list().then((r) => (r.ok ? setList(r.data) : toast.error(r.error.message)));
  }, []);
  const put = (u: UserView) =>
    setList((l) => (l?.some((x) => x.id === u.id) ? l.map((x) => (x.id === u.id ? u : x)) : [...(l ?? []), u]));
  const setRole = async (u: UserView, role: Role) => {
    setBusy(u.id);
    const r = await api.users.update(u.id, { role });
    setBusy(undefined);
    if (r.ok) put(r.data);
    else toast.error(r.error.message);
  };
  const remove = async (u: UserView) => {
    if (!confirm(`Remove ${u.name}? They are signed out everywhere.`)) return;
    setBusy(u.id);
    const r = await api.users.remove(u.id);
    setBusy(undefined);
    if (r.ok) setList((l) => l?.filter((x) => x.id !== u.id));
    else toast.error(r.error.message);
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          A role change reaches their open sessions within minutes; removal signs them out at once. The last owner
          stays.
        </p>
        <Button size="sm" onClick={() => setDialog({})}>
          <Plus className="size-4" /> Add
        </Button>
      </div>
      {!list ? (
        <div className="shimmer h-24 rounded-lg" />
      ) : (
        <ul className="divide-y rounded-lg border">
          {list.map((u) => (
            <Row key={u.id} title={u.name} sub={`since ${new Date(u.createdAt).toLocaleDateString()}`}>
              <select
                aria-label={`Role of ${u.name}`}
                value={u.role}
                disabled={busy !== undefined}
                onChange={(e) => isRole(e.target.value) && void setRole(u, e.target.value)}
                className="h-8 rounded-md border bg-input/30 px-2 text-xs text-foreground"
              >
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={`New password for ${u.name}`}
                onClick={() => setDialog({ forUser: u })}
              >
                <KeyRound className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="size-8 text-muted-foreground hover:text-destructive"
                aria-label={`Remove ${u.name}`}
                disabled={busy !== undefined}
                onClick={() => void remove(u)}
              >
                {busy === u.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              </Button>
            </Row>
          ))}
        </ul>
      )}
      {dialog && <PasswordDialog forUser={dialog.forUser} onClose={() => setDialog(undefined)} onDone={put} />}
    </div>
  );
};
