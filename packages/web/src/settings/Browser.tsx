import { Monitor, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { RATING_SOURCES } from "@/shared/Marks";
import {
  Field,
  Heading,
  Input,
  RatingMark,
  Segmented,
  Select,
  Sortable,
  SortableItem,
  SortableMove,
  Switch,
  cn,
} from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { desktop } from "@/player/native";
import { can } from "@/auth/session";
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
import { ProviderAccount } from "./ProviderAccount";
import { SubtitleStyleForm } from "./SubtitleStyleForm";
import type { RatingSource } from "@skoop/contract";
import { useLive } from "@/api/status";

// Each tab says which of its settings stay on this screen and which follow
// the account, so a choice made on the phone is not looked for on the laptop.
const Tier = ({ label, children }: { label: string; children: ReactNode }) => (
  <section aria-label={label} className="space-y-6">
    <Heading as="h3" variant="eyebrow">
      {label}
    </Heading>
    {children}
  </section>
);

const RATINGS: Record<RatingSource, { label: string; mark: ReactNode }> = {
  imdb: { label: "IMDb", mark: <RatingMark source="imdb" className="h-3.5" /> },
  rottenTomatoes: { label: "Rotten Tomatoes", mark: <RatingMark source="rottenTomatoes" className="h-3.5" /> },
  tmdb: { label: "TMDB", mark: <RatingMark source="tmdb" className="h-3.5" /> },
};

// The sources that are on, in the order posters and title pages use them,
// then the ones that are off. Only what is on is put in order.
const RatingsOrder = () => {
  const me = useMe((s) => s.me);
  const on = me?.ratings ?? RATING_SOURCES;
  const off = RATING_SOURCES.filter((s) => !on.includes(s));
  const row = (id: RatingSource, active: boolean, moves?: ReactNode) => (
    <>
      {RATINGS[id].mark}
      <span className={cn("flex-1", !active && "text-muted-foreground")}>{RATINGS[id].label}</span>
      {moves}
      <Switch
        label={msg.rating_show({ name: RATINGS[id].label })}
        checked={active}
        disabled={me === undefined}
        onChange={(v) => void setMe({ ratings: v ? [...on, id] : on.filter((s) => s !== id) })}
      />
    </>
  );
  return (
    <fieldset>
      <legend className="mb-2 text-body">{msg.ratings()}</legend>
      <Sortable
        label={msg.ratings()}
        values={on}
        onValuesChange={(ratings) => void setMe({ ratings })}
        announce={(id, position, count) => msg.rating_position({ name: RATINGS[id].label, position, count })}
      >
        {(id) => (
          <SortableItem value={id}>
            {row(
              id,
              true,
              <>
                <SortableMove direction="back" label={msg.rating_move_up({ name: RATINGS[id].label })} />
                <SortableMove direction="forward" label={msg.rating_move_down({ name: RATINGS[id].label })} />
              </>,
            )}
          </SortableItem>
        )}
      </Sortable>
      {off.length > 0 && (
        <ul className="mt-1 flex flex-col gap-1">
          {off.map((id) => (
            <li
              key={id}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-body [&>svg]:grayscale [&>svg]:opacity-50"
            >
              {row(id, false)}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1.5 text-2xs text-muted-foreground">{msg.ratings_hint()}</p>
    </fieldset>
  );
};

const THEMES: { id: Theme; label: () => string; Icon: typeof Sun }[] = [
  { id: "system", label: msg.theme_system, Icon: Monitor },
  { id: "light", label: msg.theme_light, Icon: Sun },
  { id: "dark", label: msg.theme_dark, Icon: Moon },
];

// In Playback, or in General for those who may not open that.
export const MiniPlayer = () => {
  const on = usePrefs((p) => p.miniPlayer ?? false);
  return (
    <Field inline label={msg.mini_player_title()} hint={msg.mini_player_hint()} htmlFor="pref-mini">
      <Switch
        id="pref-mini"
        label={msg.mini_player_title()}
        checked={on}
        onChange={(v) => setPrefs({ miniPlayer: v })}
      />
    </Field>
  );
};

export const GeneralTab = () => {
  const prefs = usePrefs();
  const players = useLive((l) => l.snapshot?.players) ?? [];
  const audio = useAudioLanguages();
  return (
    <div className="space-y-8">
      <Tier label={msg.this_screen()}>
        <fieldset>
          <legend className="mb-2 text-body">{msg.theme()}</legend>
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
              <p className="mt-1 text-2xs text-muted-foreground">
                {msg.url_template_hint()} <code>{"{url}"}</code>, e.g. <code>vlc://{"{url}"}</code>,{" "}
                <code>iina://weblink?url={"{url}"}</code>, <code>mpv://{"{url}"}</code>.
              </p>
            </div>
          )}
        </Field>
        {/* The desktop shell plays through mpv, which can draw in neither. */}
        {(prefs.player ?? "builtin") === "builtin" && !desktop() && (
          <>
            {!can("settings:read") && <MiniPlayer />}
            <Field inline label={msg.pip_auto_title()} hint={msg.pip_auto_hint()} htmlFor="pref-auto-pip">
              <Switch
                id="pref-auto-pip"
                label={msg.pip_auto_title()}
                checked={prefs.autoPip ?? false}
                onChange={(v) => setPrefs({ autoPip: v })}
              />
            </Field>
          </>
        )}
      </Tier>
      <Tier label={msg.home()}>
        <Field
          inline
          label={msg.foundation_spotlight()}
          hint={msg.foundation_spotlight_hint()}
          htmlFor="pref-spotlight"
        >
          <Switch
            id="pref-spotlight"
            label={msg.foundation_spotlight()}
            checked={prefs.spotlight}
            onChange={(v) => setPrefs({ spotlight: v })}
          />
        </Field>
      </Tier>
      <Tier label={msg.your_account()}>
        <LanguageTags label={msg.audio_languages()} value={audio} onChange={(v) => void setMe({ audio: v })} />
        <RatingsOrder />
        <ProviderAccount />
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
