import { okAsync, ResultAsync } from "@skoop/std/result";
import { Button, cn, Disclosure, DisclosureContent, DisclosureTrigger } from "@skoop/ui";
import { Check, Minus } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { health, indexers, organize, roots } from "@/api/settings";
import { can } from "@/auth/session";
import { m as msg } from "@/paraglide/messages";
import { setMe, useMe } from "@/prefs";
import { ADD, HOME, ORGANIZE, WELCOME, welcomePath } from "@/routes";
import { useFetched } from "@/shared/hooks";
import { browserLanguages } from "@/shared/languages";
import { Logo, Wordmark } from "@/shared/Logo";
import { IndexersHelp, IndexersTab } from "./Indexers";
import { LanguageTags } from "./LanguageTags";
import { grouped } from "./Organize";
import { TitleInfoSites, useTitleInfoWorks } from "./Metadata";
import {
  isStep,
  type Outcome,
  outcomes,
  reached,
  saveOutcome,
  saveSetup,
  setupAt,
  type Step,
  stepsFor,
  untouched,
} from "./onboarding";
import { ProfileChoice } from "./Quality";
import { SettingsPage } from "./Setting";
import { SubtitleSites, useSubtitlesWork } from "./SubtitleSearch";
import { TrackersTab } from "./Trackers";
import { YourMedia } from "./YourMedia";

const TITLE: Record<Step, () => string> = {
  folders: msg.your_media,
  indexers: msg.downloads,
  info: msg.metadata,
  subtitles: msg.subtitles,
  ready: msg.setup_ready,
};
// What a step is for, by what is missing without it. The last says so itself, once it knows.
const LEDE: Partial<Record<Step, () => string>> = {
  folders: msg.setup_no_folders,
  indexers: msg.setup_no_indexer,
  info: msg.metadata_lede,
  subtitles: msg.setup_no_subtitles,
};

// `settle` is told as a step becomes done or no longer is, since the stepper leaves it without a word.
type Ways = { leave: (how: Outcome) => void; settle: (done: boolean) => void };

// The way on from a step whose fields save themselves: Skip until it is done.
const Next = ({ done, ways }: { done: boolean; ways: Ways }) => {
  const settle = useEffectEvent(ways.settle);
  useEffect(() => settle(done), [done]);
  return (
    <Button
      size="lg"
      variant={done ? "default" : "secondary"}
      className="h-11 w-full text-body"
      onClick={() => ways.leave(done ? "done" : "skipped")}
    >
      {done ? msg.continue() : msg.setup_skip()}
    </Button>
  );
};

const NextInfo = ({ ways }: { ways: Ways }) => <Next done={useTitleInfoWorks()} ways={ways} />;
const NextSubtitles = ({ ways }: { ways: Ways }) => <Next done={useSubtitlesWork()} ways={ways} />;

const Downloads = ({ ways }: { ways: Ways }) => {
  const [some, setSome] = useState(false);
  return (
    <>
      <IndexersTab onList={(list) => setSome(list.length > 0)} />
      <ProfileChoice />
      <Disclosure>
        <DisclosureTrigger>{msg.trackers()}</DisclosureTrigger>
        <DisclosureContent className="space-y-4 pt-4">
          <p className="text-meta text-muted-foreground">{msg.trackers_intro()}</p>
          <TrackersTab />
        </DisclosureContent>
      </Disclosure>
      <Next done={some} ways={ways} />
    </>
  );
};

const Subtitles = ({ ways }: { ways: Ways }) => {
  const languages = useMe((s) => s.me?.languages);
  return (
    <SettingsPage>
      <LanguageTags
        label={msg.subtitle_languages()}
        value={languages ?? browserLanguages()}
        onChange={(v) => void setMe({ languages: v })}
      />
      <SubtitleSites />
      <NextSubtitles ways={ways} />
    </SettingsPage>
  );
};

const Ready = () => {
  const [, navigate] = useLocation();
  // What Home lists as missing; when that cannot be told, Home is the place to look.
  const [works] = useFetched(() =>
    health(false)
      .map(({ checks }) => checks.every((c) => !c.required || c.ok !== false))
      .orElse(() => okAsync(false)),
  );
  const [messy] = useFetched(() =>
    organize
      .plan()
      .map(grouped)
      .map(({ ready, choose }) => ready.length + choose.length > 0)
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
        {messy && (
          <Button size="lg" variant="secondary" className="h-11 w-full text-body" onClick={go(ORGANIZE)}>
            {msg.setup_organize()}
          </Button>
        )}
      </div>
    </div>
  );
};

const MARK = "grid size-6 shrink-0 place-items-center rounded-full text-2xs font-medium [&_svg]:size-3.5";

// The steps by name and how each was left; those are the way back to them.
const Stepper = ({ steps, step }: { steps: Step[]; step: Step }) => {
  const left = outcomes();
  const line = (shown: boolean) => <span aria-hidden className={cn("h-px flex-1", shown && "bg-border")} />;
  return (
    <nav aria-label={msg.setup_steps()}>
      <ol className="flex">
        {steps.map((s, i) => {
          const how = s === step ? undefined : left[s];
          const mark =
            how === "done" ? (
              <span className={cn(MARK, "bg-foreground/15 text-foreground")}>
                <Check aria-hidden />
              </span>
            ) : how === "skipped" ? (
              <span className={cn(MARK, "border border-dashed border-muted-foreground text-muted-foreground")}>
                <Minus aria-hidden />
              </span>
            ) : (
              <span
                className={cn(MARK, s === step ? "bg-primary text-primary-foreground" : "border text-muted-foreground")}
              >
                {i + 1}
              </span>
            );
          const body = (
            <>
              <span className="flex w-full items-center gap-1.5">
                {line(i > 0)}
                {mark}
                {line(i < steps.length - 1)}
              </span>
              <span className="text-2xs">{TITLE[s]()}</span>
              {how && (
                <span className="sr-only">{how === "done" ? msg.setup_was_done() : msg.setup_was_skipped()}</span>
              )}
            </>
          );
          const look = "flex flex-col items-center gap-1.5 rounded-md py-1 text-center";
          return (
            <li key={s} className="min-w-0 flex-1">
              {how ? (
                <Link
                  href={welcomePath(s)}
                  className={cn(
                    look,
                    "text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  {body}
                </Link>
              ) : (
                <span
                  aria-current={s === step ? "step" : undefined}
                  className={cn(look, s === step ? "font-medium text-foreground" : "text-muted-foreground")}
                >
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

const Card = ({ step, stepper, children }: { step: Step; stepper: ReactNode; children: ReactNode }) => {
  const title = TITLE[step]();
  const lede = LEDE[step]?.();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="glow relative grid min-h-dvh grid-cols-[minmax(0,1fr)] place-items-center overflow-hidden p-4 sm:p-6">
      <title>{msg.a11y_page_title({ page: title })}</title>
      <div
        data-tauri-drag-region
        className="absolute inset-x-0 top-0 hidden h-(--toolbar-h) macos:block titlebar:block"
      />
      <div className="w-full max-w-lg space-y-6 rounded-xl border bg-background/60 p-5 shadow-float glass sm:p-8">
        <h1 className="sr-only">{msg.setup_title()}</h1>
        <div className="flex flex-col items-center gap-3">
          <Logo aria-hidden className="size-14 drop-shadow-brand-glow" />
          <Wordmark className="-mt-1 text-title text-primary" />
        </div>
        {stepper}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <h2 ref={heading} tabIndex={-1} className="text-title font-semibold">
              {title}
            </h2>
            {step === "indexers" && <IndexersHelp />}
          </div>
          {lede && <p className="text-body text-muted-foreground">{lede}</p>}
        </div>
        {children}
      </div>
    </main>
  );
};

const Steps = ({ wanted }: { wanted?: string }) => {
  const [path, navigate] = useLocation();
  const here = useRef(path);
  useEffect(() => {
    here.current = path;
    return () => {
      here.current = "";
    };
  }, [path]);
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
  const leave = (how: Outcome) => {
    saveOutcome(step, how);
    // A save that took long may end after the step was left.
    if (here.current !== welcomePath(step)) return;
    navigate(welcomePath(steps[steps.indexOf(step) + 1] ?? step));
  };
  const ways: Ways = {
    leave,
    settle: (done) => {
      if (done) saveOutcome(step, "done");
      else if (outcomes()[step] === "done") saveOutcome(step, "skipped");
    },
  };
  return (
    <Card key={step} step={step} stepper={<Stepper steps={steps.filter((s) => s !== "ready")} step={step} />}>
      {step === "folders" && (
        <YourMedia
          library={library}
          onSaved={(v) => (setLibrary(v), leave("done"))}
          onSkip={() => leave(library.movies.source === "web" || library.series.source === "web" ? "done" : "skipped")}
        />
      )}
      {step === "indexers" && <Downloads ways={ways} />}
      {step === "info" && (
        <SettingsPage>
          <TitleInfoSites />
          <NextInfo ways={ways} />
        </SettingsPage>
      )}
      {step === "subtitles" && <Subtitles ways={ways} />}
      {step === "ready" && <Ready />}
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
