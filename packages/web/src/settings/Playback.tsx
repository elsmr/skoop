import { Field, Locked } from "@/shared/ui/field";
import { Skeleton } from "@/shared/ui/skeleton";
import { Switch } from "@/shared/ui/switch";
import { useFetched, useTask } from "@/shared/hooks";
import { toast } from "sonner";
import { m as msg } from "@/paraglide/messages";
import { playback } from "@/api/settings";

export const PlaybackTab = () => {
  const [view, setView] = useFetched(() => playback.get());
  const [busy, run] = useTask();
  if (!view) return <Skeleton className="h-16" />;
  const locked = view.source === "config";
  const save = (on: boolean) =>
    run(
      () => playback.set(on),
      (v) => {
        setView(v);
        toast.success(msg.playback_saved());
      },
    );
  return (
    <Field
      inline
      label={msg.stream_while_downloading_title()}
      hint={msg.stream_while_downloading_hint()}
      htmlFor="pb-stream"
    >
      <div className="flex items-center gap-2">
        {locked && <Locked tip={msg.set_in_config_toml()} label={msg.set_in_config_toml_short()} />}
        <Switch
          id="pb-stream"
          label={msg.stream_while_downloading_title()}
          checked={view.streamWhileDownloading}
          disabled={locked || busy}
          onChange={save}
        />
      </div>
    </Field>
  );
};
