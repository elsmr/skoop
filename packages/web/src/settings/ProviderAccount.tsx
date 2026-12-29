import { useEffect, useId, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
} from "@skoop/ui";
import type { LinkError, ProviderLink } from "@skoop/contract";
import { me } from "@/api/users";
import { m as msg } from "@/paraglide/messages";
import { useFetched } from "@/shared/hooks";

const REFUSED: Record<LinkError, (provider: { name: string }) => string> = {
  unavailable: msg.sso_unavailable,
  failed: msg.sso_failed,
  denied: msg.link_denied,
  ungrouped: msg.link_denied,
  expired: () => msg.sso_expired(),
  insecure: () => msg.sso_insecure(),
  throttled: () => msg.link_throttled(),
  reauth: msg.link_reauth,
  taken: msg.link_taken,
  linked: msg.link_linked,
  password: () => msg.link_wrong_password(),
  only_way_in: msg.link_only_way_in,
  raise: msg.link_raise,
  managed: msg.link_managed,
  off: () => msg.sso_off(),
};
const isRefused = (code: string): code is LinkError => Object.hasOwn(REFUSED, code);
const wordOf = (code: string | undefined) => REFUSED[code !== undefined && isRefused(code) ? code : "failed"];

// The provider's answer lands on the top of a long page, and this is at its end.
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "center" });

type Change = "link" | "unlink";

// Asks for the password first: whoever finds this browser open must not be able
// to add a way in that lasts, or take one away.
const ChangeDialog = ({
  change,
  link,
  name,
  onClose,
  onUnlinked,
}: {
  change: Change;
  link: ProviderLink;
  name: string;
  onClose: () => void;
  onUnlinked: () => void;
}) => {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const id = useId();
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    const given = link.password ? password : undefined;
    await (change === "link" ? me.link(given) : me.unlink(given)).match(
      // Stays busy: the browser is on its way.
      ({ url }) => (url === undefined ? onUnlinked() : location.assign(url)),
      (f) => {
        setBusy(false);
        setError(f.scope === "network" ? msg.daemon_not_reachable() : wordOf(f.code)({ name }));
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={msg.close()} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{change === "link" ? msg.link_provider({ name }) : msg.unlink_provider({ name })}</DialogTitle>
          <DialogDescription>
            {change === "link"
              ? [msg.link_next({ name }), ...(link.roleFromGroups ? [msg.link_groups({ name })] : [])].join(" ")
              : msg.unlink_next({ name })}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {link.password && (
            <Field label={msg.your_skoop_password()} htmlFor={id}>
              <Input
                id={id}
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={password}
                aria-invalid={error !== undefined}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          )}
          {error && (
            <p role="alert" className="text-meta text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" size="sm" loading={busy}>
              {change === "link" ? msg.continue_to({ name }) : msg.unlink()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

// One's own account and the one at the OpenID provider, linked or not. Shows
// nothing where signing in there does not work.
export const ProviderAccount = () => {
  const [link, , reload] = useFetched(() => me.provider());
  const [change, setChange] = useState<Change>();
  // How linking ended, from the address the provider's answer came back to. Said once.
  const [result, setResult] = useState(() => new URLSearchParams(location.search).get("link") ?? undefined);
  useEffect(() => {
    const here = new URL(location.href);
    here.searchParams.delete("link");
    if (here.href !== location.href) history.replaceState(history.state, "", here);
  }, []);
  const name = link?.provider;
  if (!link || name === undefined) return null;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-body">
            {link.linked
              ? link.linked.as === undefined
                ? msg.linked_with({ name })
                : msg.linked_as({ name, as: link.linked.as })
              : msg.sign_in_with({ name })}
          </p>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {!link.linked
              ? msg.link_hint({ name })
              : link.managed
                ? msg.link_managed({ name })
                : link.password
                  ? msg.linked_hint({ name })
                  : msg.link_only_way_in({ name })}
          </p>
        </div>
        {link.linked ? (
          link.password &&
          !link.managed && (
            <Button variant="outline" size="sm" onClick={() => setChange("unlink")}>
              {msg.unlink()}
            </Button>
          )
        ) : (
          <Button variant="outline" size="sm" onClick={() => setChange("link")}>
            {msg.link_provider({ name })}
          </Button>
        )}
      </div>
      {result === "ok" ? (
        <p ref={intoView} role="status" className="text-meta text-success">
          {msg.link_done({ name })}
        </p>
      ) : (
        result !== undefined && (
          <p ref={intoView} role="alert" className="text-meta text-destructive">
            {wordOf(result)({ name })}
          </p>
        )
      )}
      {change && (
        <ChangeDialog
          change={change}
          link={link}
          name={name}
          onClose={() => setChange(undefined)}
          onUnlinked={() => {
            setChange(undefined);
            setResult(undefined);
            reload();
          }}
        />
      )}
    </div>
  );
};
