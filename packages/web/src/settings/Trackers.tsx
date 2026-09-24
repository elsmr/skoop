import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { useFetched, useTask } from "@/shared/hooks";
import { Locked } from "@/shared/ui/field";
import { m as msg } from "@/paraglide/messages";
import { Empty } from "@/shared/ui/list";
import { Skeleton } from "@/shared/ui/skeleton";
import { trackers } from "@/api/settings";

const OK = /^(udp|https?|wss?):\/\/\S+$/;
const lines = (text: string) => text.split(/\s+/).filter(Boolean);

export const TrackersTab = () => {
  const [view, setView] = useFetched(() => trackers.get());
  // What the user typed; untouched, the saved list.
  const [draft, setText] = useState<string>();
  const [busy, run] = useTask();
  const text = draft ?? view?.trackers.join("\n") ?? "";
  const list = lines(text);
  const bad = list.filter((t) => !OK.test(t));
  const dirty = view !== undefined && list.join("\n") !== view.trackers.join("\n");
  const save = () =>
    run(
      () => trackers.set(list),
      (v) => {
        setView(v);
        setText(undefined);
        toast.success(msg.trackers_saved());
      },
    );
  if (!view) return <Skeleton className="h-40" />;
  const locked = view.source === "config";
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{msg.trackers_intro()}</p>
      <textarea
        aria-label={msg.tracker_announce_urls()}
        value={text}
        readOnly={locked}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        rows={Math.max(8, list.length + 2)}
        placeholder={"udp://tracker.example:1337/announce\nudp://tracker2.example:80/announce"}
        className="w-full resize-y rounded-md border bg-input/30 px-3 py-2 font-mono text-xs leading-5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring read-only:text-muted-foreground"
      />
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs text-muted-foreground">
          {bad.length ? (
            <span className="text-destructive">
              {msg.n_not_announce_url({ count: bad.length, first: bad[0] ?? "" })}
            </span>
          ) : (
            msg.n_trackers({ count: list.length })
          )}
        </div>
        {locked ? (
          <Locked
            tip={msg.set_in_config_toml()}
            label={msg.name_set_in_config_toml({ name: msg.trackers() })}
            size="sm"
          />
        ) : (
          <Button size="sm" disabled={!dirty || bad.length > 0} loading={busy} onClick={() => void save()}>
            {msg.save()}
          </Button>
        )}
      </div>
      {list.length === 0 && !locked && (
        <Empty>
          {msg.trackers_list_kept_at()}{" "}
          <a
            href="https://github.com/ngosang/trackerslist"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            ngosang/trackerslist
          </a>{" "}
          {msg.trackers_paste_above()}
        </Empty>
      )}
    </div>
  );
};
