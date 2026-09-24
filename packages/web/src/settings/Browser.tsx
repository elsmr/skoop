import { Monitor, Moon, Sun } from "lucide-react";
import { Reorder } from "motion/react";
import { type ReactNode, useRef, useState } from "react";
import { ImdbSquare, RATING_SOURCES, RtMark, TmdbMark } from "@/shared/Marks";
import { Eyebrow } from "@/shared/ui/eyebrow";
import { Field } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Segmented } from "@/shared/ui/segmented";
import { Select } from "@/shared/ui/select";
import { Switch } from "@/shared/ui/switch";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import { cap } from "@/shared/format";
import { browserLanguages } from "@/shared/languages";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  setMe,
  setPrefs,
  type Theme,
  useAudioLanguages,
  useMe,
  usePrefs,
} from "@/prefs";

import { LanguageTags } from "./LanguageTags";
import { SubtitleStyleForm } from "./SubtitleStyleForm";
import type { RatingSource } from "@skoop/contract";
import { useLive } from "@/api/status";

// Each tab says which of its settings stay on this screen and which follow
// the account, so a choice made on the phone is not looked for on the laptop.
const Tier = ({ label, children }: { label: string; children: ReactNode }) => (
  <section aria-label={label} className="space-y-6">
    <Eyebrow>{label}</Eyebrow>
    {children}
  </section>
);

const RATINGS: Record<RatingSource, { label: string; mark: ReactNode }> = {
  imdb: { label: "IMDb", mark: <ImdbSquare className="h-3.5" /> },
  rottenTomatoes: { label: "Rotten Tomatoes", mark: <RtMark className="h-3.5" /> },
  tmdb: { label: "TMDB", mark: <TmdbMark className="h-3.5" /> },
};

// One bar: the sources that are on, in the order posters and title pages use
// them, then the ones that are off, greyed at the tail. Drag reorders what is
// on; a click flips a source. The order is held here during a drag and saved
// once on drop, since every save is a request.
const RatingsOrder = () => {
  const me = useMe((s) => s.me);
  const on = me?.ratings ?? RATING_SOURCES;
  const settled = [...on, ...RATING_SOURCES.filter((s) => !on.includes(s))];
  const [dragging, setDragging] = useState<RatingSource[]>();
  // The browser fires a click after a drag that ends over the same button.
  const dragged = useRef(false);
  const order = dragging ?? settled;
  const posterSlots = Math.min(2, on.length);
  return (
    <fieldset>
      <legend className="mb-2 text-sm">{msg.ratings()}</legend>
      <Reorder.Group axis="x" values={order} onReorder={setDragging} className="flex gap-1 rounded-lg bg-muted p-1">
        {order.map((id, i) => {
          const active = on.includes(id);
          return (
            <Reorder.Item
              key={id}
              value={id}
              dragListener={active}
              onDragStart={() => (dragged.current = true)}
              onDragEnd={() => {
                if (dragging) void setMe({ ratings: dragging.filter((s) => on.includes(s)) });
                setDragging(undefined);
              }}
              className={cn("flex flex-1", i === posterSlots - 1 && posterSlots < order.length && "mr-2 border-r pr-2")}
            >
              <button
                type="button"
                aria-pressed={active}
                disabled={me === undefined}
                onClick={() => {
                  if (dragged.current) return void (dragged.current = false);
                  void setMe({ ratings: active ? on.filter((s) => s !== id) : [...on, id] });
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
                  active && "cursor-grab bg-background text-foreground shadow-sm active:cursor-grabbing",
                  !active && "[&_svg]:grayscale [&_svg]:opacity-50",
                )}
              >
                {RATINGS[id].mark} {RATINGS[id].label}
              </button>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
      <p className="mt-1.5 text-xs text-muted-foreground">{msg.ratings_hint()}</p>
    </fieldset>
  );
};

const THEMES: { id: Theme; label: () => string; Icon: typeof Sun }[] = [
  { id: "system", label: msg.theme_system, Icon: Monitor },
  { id: "light", label: msg.theme_light, Icon: Sun },
  { id: "dark", label: msg.theme_dark, Icon: Moon },
];

export const GeneralTab = () => {
  const prefs = usePrefs();
  const players = useLive((l) => l.snapshot?.players) ?? [];
  const audio = useAudioLanguages();
  return (
    <div className="space-y-8">
      <Tier label={msg.this_screen()}>
        <fieldset>
          <legend className="mb-2 text-sm">{msg.theme()}</legend>
          <Segmented
            label={msg.theme()}
            value={prefs.theme}
            options={THEMES.map(({ id, label, Icon }) => ({ value: id, label: label(), icon: <Icon aria-hidden /> }))}
            onChange={(theme) => setPrefs({ theme })}
          />
        </fieldset>
        <Field label={msg.play_with()} htmlFor="pref-player">
          <Select
            id="pref-player"
            value={prefs.player ?? "builtin"}
            onChange={(e) => setPrefs({ player: e.target.value })}
          >
            <option value="builtin">{msg.builtin_player()}</option>
            {players.map((p) => (
              <option key={p} value={p}>
                {cap(p)}
              </option>
            ))}
            <option value="custom">{msg.another_app()}</option>
          </Select>
          {prefs.player === "custom" && (
            <div className="mt-2">
              <Input
                aria-label={msg.url_template_for_app()}
                placeholder="vlc://{url}"
                value={prefs.customPlayer ?? ""}
                onChange={(e) => setPrefs({ customPlayer: e.target.value })}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {msg.url_template_hint()} <code>{"{url}"}</code>, e.g. <code>vlc://{"{url}"}</code>,{" "}
                <code>iina://weblink?url={"{url}"}</code>, <code>mpv://{"{url}"}</code>.
              </p>
            </div>
          )}
        </Field>
        {(prefs.player ?? "builtin") === "builtin" && (
          <Field inline label={msg.mini_player_title()} hint={msg.mini_player_hint()} htmlFor="pref-mini">
            <Switch
              id="pref-mini"
              label={msg.mini_player_title()}
              checked={prefs.miniPlayer ?? true}
              onChange={(v) => setPrefs({ miniPlayer: v })}
            />
          </Field>
        )}
      </Tier>
      <Tier label={msg.your_account()}>
        <LanguageTags label={msg.audio_languages()} value={audio} onChange={(v) => void setMe({ audio: v })} />
        <RatingsOrder />
      </Tier>
    </div>
  );
};

// Stored on the daemon: it fetches SDH subtitles for anyone who asks, plain
// ones for everyone else, and both when users disagree.
const SdhToggle = () => {
  const me = useMe((s) => s.me);
  const sdhDefault = useLive((l) => l.snapshot?.sdh ?? false);
  const sdh = me === undefined ? undefined : (me.sdh ?? sdhDefault);
  return (
    <Field inline label={msg.sdh_title()} hint={msg.sdh_hint()} htmlFor="pref-sdh">
      <Switch
        id="pref-sdh"
        label={msg.sdh_label()}
        checked={sdh ?? sdhDefault}
        disabled={sdh === undefined}
        onChange={(v) => void setMe({ sdh: v })}
      />
    </Field>
  );
};

// Style is a matter of the screen it is read on; languages and SDH are the
// daemon's to act on, so they follow the account.
export const SubtitlesTab = () => {
  const prefs = usePrefs();
  const languages = useMe((s) => s.me?.languages);
  return (
    <div className="space-y-8">
      <Tier label={msg.this_screen()}>
        <SubtitleStyleForm
          styles={{
            sdr: { ...DEFAULT_SUBTITLES, ...prefs.subtitles },
            hdr: { ...DEFAULT_SUBTITLES_HDR, ...prefs.subtitlesHdr },
          }}
          onChange={(range, s) => setPrefs(range === "hdr" ? { subtitlesHdr: s } : { subtitles: s })}
        />
      </Tier>
      <Tier label={msg.your_account()}>
        <LanguageTags
          label={msg.subtitle_languages()}
          value={languages ?? browserLanguages()}
          onChange={(v) => void setMe({ languages: v })}
        />
        <SdhToggle />
      </Tier>
    </div>
  );
};
