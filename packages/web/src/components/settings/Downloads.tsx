import { Loader2, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type DownloadsView } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PathInput } from "./PathInput";
import { Field, selectClass } from "./Settings";

type External = NonNullable<DownloadsView["external"]>;
type Kind = External["kind"] | "builtin";
const PORT: Record<External["kind"], string> = {
  transmission: "http://127.0.0.1:9091",
  qbittorrent: "http://127.0.0.1:8080",
};
const KINDS: Kind[] = ["builtin", "transmission", "qbittorrent"];
const empty = (kind: External["kind"]): External => ({ kind, url: "" });

// Saving an external client tests it first; the daemon refuses one that does
// not answer, since it would take every download from then on.
export const DownloadsTab = () => {
  const [view, setView] = useState<DownloadsView>();
  const [draft, setDraft] = useState<External | undefined>();
  const [busy, setBusy] = useState(false);
  const load = (v: DownloadsView) => {
    setView(v);
    setDraft(v.external);
  };
  useEffect(() => {
    void api.downloads.get().then((r) => (r.ok ? load(r.data) : toast.error(r.error.message)));
  }, []);
  if (!view) return <div className="shimmer h-40 rounded-lg" />;
  const locked = view.source === "config";
  const kind: Kind = draft?.kind ?? "builtin";
  const dirty = JSON.stringify(draft) !== JSON.stringify(view.external);
  const valid = draft === undefined || /^https?:\/\/\S+$/.test(draft.url.trim());
  const set = (patch: Partial<External>) => setDraft((d: External | undefined) => (d ? { ...d, ...patch } : d));
  // Empty optionals are dropped so the saved shape matches config.toml's.
  const trim = ({ url, user, pass, download_dir, ...rest }: External): External => ({
    ...rest,
    url,
    ...(user ? { user } : {}),
    ...(pass ? { pass } : {}),
    ...(download_dir ? { download_dir } : {}),
  });
  const save = async () => {
    setBusy(true);
    const r = draft ? await api.downloads.set(trim(draft)) : await api.downloads.clear();
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    load(r.data);
    toast.success(draft ? `${draft.kind} takes new downloads` : "Builtin engine takes new downloads");
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Skoop's own engine is always there and needs nothing. An external client, when set, takes every new download
        instead; skoop imports from it as it finishes.
      </p>
      <Field label="Client" htmlFor="dl-kind">
        <div className="flex items-center gap-2">
          <select
            id="dl-kind"
            value={kind}
            disabled={locked}
            onChange={(e) => {
              const k = KINDS.find((x) => x === e.target.value) ?? "builtin";
              setDraft(k === "builtin" ? undefined : view.external?.kind === k ? view.external : empty(k));
            }}
            className={selectClass}
          >
            <option value="builtin">Builtin (skoop's engine)</option>
            <option value="transmission">Transmission</option>
            <option value="qbittorrent">qBittorrent</option>
          </select>
          {locked && (
            <Tip label="Set in config.toml; edit it there">
              <span className="flex size-9 shrink-0 items-center justify-center text-muted-foreground" tabIndex={0}>
                <Lock aria-label="Set in config.toml" className="size-4" />
              </span>
            </Tip>
          )}
        </div>
      </Field>
      {draft && (
        <>
          <Field label="URL" hint="RPC / WebUI address as seen from the daemon." htmlFor="dl-url">
            <Input
              id="dl-url"
              value={draft.url}
              readOnly={locked}
              placeholder={PORT[draft.kind]}
              onChange={(e) => set({ url: e.target.value })}
              className="font-mono text-xs"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="User" htmlFor="dl-user">
              <Input
                id="dl-user"
                value={draft.user ?? ""}
                readOnly={locked}
                autoComplete="off"
                onChange={(e) => set({ user: e.target.value })}
              />
            </Field>
            <Field label="Password" htmlFor="dl-pass">
              <Input
                id="dl-pass"
                type="password"
                value={draft.pass ?? ""}
                readOnly={locked}
                autoComplete="new-password"
                onChange={(e) => set({ pass: e.target.value })}
              />
            </Field>
          </div>
          <Field
            label="Download folder"
            hint="Only when the client's own path differs from where the daemon sees it (containers, other host). Leave empty to use what the client reports."
          >
            <PathInput
              label="download folder"
              value={draft.download_dir ?? ""}
              readOnly={locked}
              placeholder="/downloads"
              onChange={(next) => set({ download_dir: next })}
            />
          </Field>
        </>
      )}
      {!locked && (
        <div className="flex justify-end">
          <Button size="sm" disabled={!dirty || !valid || busy} onClick={() => void save()}>
            {busy && <Loader2 className="size-4 animate-spin" />} {draft ? "Test and save" : "Save"}
          </Button>
        </div>
      )}
    </div>
  );
};
