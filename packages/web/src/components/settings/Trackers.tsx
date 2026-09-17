import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type TrackersView } from "@/api";
import { Button } from "@/components/ui/button";
import { Empty } from "./Settings";

const OK = /^(udp|https?|wss?):\/\/\S+$/;
const lines = (text: string) => text.split(/\s+/).filter(Boolean);

export const TrackersTab = () => {
  const [view, setView] = useState<TrackersView>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.trackers.get().then((r) => {
      if (!r.ok) return toast.error(r.error.message);
      setView(r.data);
      setText(r.data.trackers.join("\n"));
    });
  }, []);
  const list = lines(text);
  const bad = list.filter((t) => !OK.test(t));
  const dirty = view !== undefined && list.join("\n") !== view.trackers.join("\n");
  const save = async () => {
    setBusy(true);
    const r = await api.trackers.set(list);
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    setView(r.data);
    setText(r.data.trackers.join("\n"));
    toast.success(r.data.source === "web" ? "Trackers saved" : "Using the list from config.toml");
  };
  if (!view) return <div className="shimmer h-40 rounded-lg" />;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Added to every magnet built from a bare info hash by an indexer that lists no trackers of its own. One per line.
        Empty the list to fall back to <code>[indexers].trackers</code> in config.toml
        {view.config.length ? ` (${view.config.length} there now)` : " (none there now)"}; with neither, peers come from
        DHT alone.
      </p>
      <textarea
        aria-label="Tracker announce URLs"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        rows={Math.max(8, list.length + 2)}
        placeholder={"udp://tracker.example:1337/announce\nudp://tracker2.example:80/announce"}
        className="w-full resize-y rounded-md border bg-input/30 px-3 py-2 font-mono text-xs leading-5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex items-center justify-between gap-3">
        <div className="text-xs text-muted-foreground">
          {bad.length ? (
            <span className="text-destructive">
              {bad.length} not an announce URL: {bad[0]}
            </span>
          ) : (
            `${list.length} trackers · in force from ${view.source === "web" ? "here" : "config.toml"}`
          )}
        </div>
        <Button size="sm" disabled={!dirty || bad.length > 0 || busy} onClick={() => void save()}>
          {busy && <Loader2 className="size-4 animate-spin" />} Save
        </Button>
      </div>
      {list.length === 0 && view.config.length === 0 && (
        <Empty>
          A current list is kept at{" "}
          <a
            href="https://github.com/ngosang/trackerslist"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            ngosang/trackerslist
          </a>{" "}
          (trackers_best.txt); paste it above.
        </Empty>
      )}
    </div>
  );
};
