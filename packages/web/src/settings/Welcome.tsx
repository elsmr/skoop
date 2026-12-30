import { okAsync, ResultAsync } from "@skoop/std/result";
import { Button } from "@skoop/ui";
import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { LibraryView } from "@skoop/contract";
import { health, indexers, roots } from "@/api/settings";
import { can } from "@/auth/session";
import { m as msg } from "@/paraglide/messages";
import { setMe, useMe } from "@/prefs";
import { ADD, HOME, ORGANIZE, WELCOME, welcomePath } from "@/routes";
import { useFetched } from "@/shared/hooks";
import { browserLanguages } from "@/shared/languages";
import { IndexersTab } from "./Indexers";
import { LanguageTags } from "./LanguageTags";
import { TmdbKey } from "./Metadata";
import { isStep, reached, saveSetup, setupAt, type Step, stepsFor, untouched } from "./onboarding";
import { SettingsPage, useStore } from "./Setting";
import { SubdlKey } from "./SubtitleSearch";
import { YourMedia } from "./YourMedia";

const TITLE: Record<Step, () => string> = {
  folders: msg.your_media,
  indexers: msg.indexers,
  info: msg.metadata,
  subtitles: msg.subtitles,
  ready: msg.setup_ready,
};

// The way on from a step whose fields save themselves: Skip, and what that costs, until one of `keys` is set.
const NextKey = ({ keys, without, onNext }: { keys: string[]; without: string; onNext: () => void }) => {
  const { of } = useStore();
  const set = keys.some((k) => of(k).set);
  return <Next label={set ? msg.continue() : msg.setup_skip()} without={set ? undefined : without} onNext={onNext} />;
};
const Next = ({ label, without, onNext }: { label: string; without?: string; onNext: () => void }) => (
  <div className="space-y-3">
    {without && <p className="text-meta text-muted-foreground">{without}</p>}
    <Button size="lg" variant={without ? "secondary" : "default"} className="h-11 w-full text-body" onClick={onNext}>
      {label}
    </Button>
  </div>
);

const Indexers = ({ onNext }: { onNext: () => void }) => {
  const [some, setSome] = useState(false);
  return (
    <>
      <IndexersTab onList={(list) => setSome(list.length > 0)} />
      <Next
        label={some ? msg.continue() : msg.setup_skip()}
        without={some ? undefined : msg.setup_no_indexer()}
        onNext={onNext}
      />
    </>
  );
};

const Subtitles = ({ onNext }: { onNext: () => void }) => {
  const languages = useMe((s) => s.me?.languages);
  return (
    <SettingsPage>
      <LanguageTags
        label={msg.subtitle_languages()}
        value={languages ?? browserLanguages()}
        onChange={(v) => void setMe({ languages: v })}
      />
      <SubdlKey />
      <NextKey
        keys={["enrich.subtitles.subdl.api_key", "enrich.subtitles.opensubtitles.api_key"]}
        without={msg.setup_no_subtitles()}
        onNext={onNext}
      />
    </SettingsPage>
  );
};

const Ready = ({ library }: { library: LibraryView }) => {
  const [, navigate] = useLocation();
  // What Home lists as missing; when that cannot be told, Home is the place to look.
  const [works] = useFetched(() =>
    health(false)
      .map(({ checks }) => checks.every((c) => !c.required || c.ok !== false))
      .orElse(() => okAsync(false)),
  );
  if (works === undefined) return null;
  const go = (to: string) => () => navigate(to, { replace: true });
  return (
    <div className="space-y-6">
      <p className="text-body text-balance text-muted-foreground">
        {works ? msg.setup_ready_lede() : msg.setup_ready_missing()} {msg.setup_change_later()}
      </p>
      <div className="space-y-3">
        <Button size="lg" className="h-11 w-full text-body" onClick={go(works ? ADD : HOME)}>
          {works ? msg.setup_find() : msg.setup_go_home()}
        </Button>
        {(library.movies.source !== "default" || library.series.source !== "default") && (
          <Button size="lg" variant="secondary" className="h-11 w-full text-body" onClick={go(ORGANIZE)}>
            {msg.setup_organize()}
          </Button>
        )}
      </div>
    </div>
  );
};

const Card = ({
  title,
  count,
  onBack,
  children,
}: {
  title: string;
  count?: string;
  onBack?: () => void;
  children: ReactNode;
}) => {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="glow relative grid min-h-dvh grid-cols-[minmax(0,1fr)] place-items-center overflow-hidden p-4 sm:p-6">
      <title>{msg.a11y_page_title({ page: title })}</title>
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 hidden h-(--toolbar-h) macos:block" />
      <div className="w-full max-w-lg space-y-6 rounded-xl border bg-background/60 p-5 shadow-float glass sm:p-8">
        <div className="space-y-1">
          <div className="flex h-8 items-center justify-between text-meta text-muted-foreground">
            {count}
            {onBack && (
              <Button size="sm" variant="ghost" className="-mr-2 ml-auto" onClick={onBack}>
                {msg.back()}
              </Button>
            )}
          </div>
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold">
            {title}
          </h1>
        </div>
        {children}
      </div>
    </main>
  );
};

const Steps = ({ wanted }: { wanted?: string }) => {
  const [, navigate] = useLocation();
  const [library, setLibrary] = useFetched(() => roots.get());
  const steps = library && stepsFor(library);
  const last = setupAt();
  const asked = isStep(wanted) ? wanted : isStep(last) ? last : undefined;
  const step = steps?.find((s) => s === asked) ?? steps?.[0];
  useEffect(() => {
    if (step === undefined) return;
    reached(step);
    if (step !== wanted) navigate(welcomePath(step), { replace: true });
  }, [step, wanted, navigate]);
  if (!library || !steps || step === undefined) return null;
  const at = steps.indexOf(step);
  const go = (by: 1 | -1) => () => navigate(welcomePath(steps[at + by] ?? step));
  const next = go(1);
  return (
    <Card
      key={step}
      title={TITLE[step]()}
      count={step === "ready" ? undefined : msg.setup_step({ n: at + 1, total: steps.length - 1 })}
      onBack={at > 0 ? go(-1) : undefined}
    >
      {step === "folders" && <YourMedia library={library} onSaved={(v) => (setLibrary(v), next())} onSkip={next} />}
      {step === "indexers" && <Indexers onNext={next} />}
      {step === "info" && (
        <SettingsPage>
          <TmdbKey />
          <NextKey keys={["metadata.tmdb.api_key"]} without={msg.setup_no_tmdb()} onNext={next} />
        </SettingsPage>
      )}
      {step === "subtitles" && <Subtitles onNext={next} />}
      {step === "ready" && <Ready library={library} />}
    </Card>
  );
};

// What a good start needs, one thing a screen, right after the account.
export const WelcomePage = ({ step }: { step?: string }) => {
  const [, navigate] = useLocation();
  const allowed = can("settings:write");
  useEffect(() => {
    if (!allowed) navigate(HOME, { replace: true });
  }, [allowed, navigate]);
  return allowed ? <Steps wanted={step} /> : null;
};

// Opening Home goes on with a setup left halfway, and starts one on a server nobody has set up:
// its owner may have come by the sign-in provider or the command line, past the claim page.
export const useOfferSetup = () => {
  const [path, navigate] = useLocation();
  const offer = useEffectEvent(() => {
    const at = setupAt();
    if (path !== HOME || !can("settings:write") || at === "done") return;
    if (at) return navigate(welcomePath(at), { replace: true });
    void ResultAsync.combine([roots.get(), indexers.list()]).map(([library, list]) => {
      if (!untouched(library, list.length)) return saveSetup("done");
      // Not for someone who has gone somewhere else by the time it is known.
      if (location.pathname === HOME) navigate(WELCOME, { replace: true });
    });
  });
  // Before the first paint, so that Home does not flash by.
  useLayoutEffect(() => offer(), []);
};
