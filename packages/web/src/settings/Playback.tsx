import { Field, Locked, Skeleton, Switch, toast } from "@skoop/ui";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { playback } from "@/api/settings";
import { desktop } from "@/player/native";
import { MiniPlayer } from "./Browser";
import { Advanced, Setting, SettingsForm, SettingsPage } from "./Setting";

// What ffmpeg calls each way to a graphics card, and what people do.
const CARDS = [
  { value: "cuda", label: "NVIDIA (CUDA)" },
  { value: "vaapi", label: "Linux (VAAPI)" },
  { value: "qsv", label: "Intel (Quick Sync)" },
  { value: "videotoolbox", label: "Mac (VideoToolbox)" },
  { value: "d3d11va", label: "Windows (Direct3D 11)" },
];

const WhileDownloading = () => {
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
        {locked && <Locked tip={msg.setting_locked_file()} label={msg.setting_locked_file()} />}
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

export const PlaybackTab = () => (
  <div className="space-y-8">
    {/* The desktop shell plays through mpv, which cannot draw in a corner. */}
    {!desktop() && <MiniPlayer />}
    <WhileDownloading />
    <SettingsPage>
      <SettingsForm>
        <Setting k="enrich.skips.enabled" label={msg.skips_title()} hint={msg.skips_hint()} as="switch" />
        <Setting k="enrich.trickplay.enabled" label={msg.trickplay_title()} hint={msg.trickplay_hint()} as="switch" />
        <Advanced>
          <Setting k="enrich.skips.crowd" label={msg.skips_crowd()} hint={msg.skips_crowd_hint()} as="switch" />
          <Setting k="enrich.keyframes.enabled" label={msg.keyframes_title()} hint={msg.keyframes_hint()} as="switch" />
          <Setting
            k="enrich.trickplay.interval"
            label={msg.trickplay_interval()}
            as="number"
            unit={msg.unit_seconds()}
          />
          <Setting k="enrich.trickplay.width" label={msg.trickplay_width()} as="number" unit={msg.unit_pixels()} />
          <Setting
            k="enrich.trickplay.tile"
            label={msg.trickplay_tile()}
            hint={msg.trickplay_tile_hint()}
            as="number"
          />
          <Setting
            k="enrich.trickplay.quality"
            label={msg.trickplay_quality()}
            hint={msg.trickplay_quality_hint()}
            as="number"
          />
          <Setting
            k="hwaccel.mode"
            label={msg.hwaccel_mode()}
            hint={msg.hwaccel_mode_hint()}
            as="choice"
            options={[
              { value: "auto", label: msg.hwaccel_auto() },
              { value: "off", label: msg.hwaccel_off() },
              ...CARDS,
            ]}
          />
          <Setting k="hwaccel.device" label={msg.hwaccel_device()} hint={msg.hwaccel_device_hint()} />
          <Setting
            k="cast.app_id"
            label={msg.cast_app()}
            hint={msg.cast_app_hint()}
            wrong={msg.cast_app_wrong()}
            mono
          />
        </Advanced>
      </SettingsForm>
    </SettingsPage>
  </div>
);
