import { attempt, parseJson } from "@skoop/std/result";
import type { LibraryView } from "@skoop/contract";
import type { PickedRoot, ShellServer } from "@/player/native";

// Kept in browsers and addresses, so an id stays when its title changes: "indexers" is Downloads.
const STEPS = ["folders", "indexers", "info", "subtitles", "ready"] as const;
export type Step = (typeof STEPS)[number];
export const isStep = (s: string | null | undefined): s is Step => STEPS.some((x) => x === s);

export const settable = ({ source }: LibraryView["movies"]) => source === "web" || source === "default";
// Folders that all come from the config file or a variable leave nothing to ask.
export const stepsFor = (library: LibraryView): Step[] =>
  STEPS.filter((s) => s !== "folders" || settable(library.movies) || settable(library.series));

// A server nobody has set up in the app, whoever became its owner and however.
export const untouched = (library: LibraryView, indexers: number) =>
  indexers === 0 && library.movies.source !== "web" && library.series.source !== "web";

export const KINDS = ["movies", "series"] as const;
export type Fresh = NonNullable<ShellServer["fresh"]>;

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);
// Windows' paths are the same in either case.
const same = (path: string) => (path.includes("\\") ? path.toLowerCase() : path);
const holds = (folder: string, path: string) => {
  const inner = parts(same(path));
  return parts(same(folder)).every((part, i) => part === inner[i]);
};
// The folder `path` is in; none for a drive, a share or a folder right under /.
const parentOf = (path: string) => {
  const parent = /^(.*[\\/])[^\\/]+[\\/]?$/.exec(path)?.[1];
  const share = path.startsWith("\\\\") && parts(path).length <= 2;
  return share || parent === "/" ? undefined : parent;
};
// The server refuses a library folder inside another, and the picked one often is the Videos
// folder that new folders go in: `path` then goes beside it. None when there is no such place.
const outside = (picked: string[], path: string): string[] => {
  const outer = picked.find((folder) => holds(folder, path));
  if (outer === undefined) return [path];
  const parent = parentOf(outer);
  if (parent === undefined) return [];
  const names = parts(path).slice(-2);
  const found = [names, names.slice(-1)]
    .map((tail) => parent + tail.join(path.includes("\\") ? "\\" : "/"))
    .find((beside) => !picked.some((folder) => holds(folder, beside)));
  return found === undefined ? [] : [found];
};
// Where each kind goes: the folders picked for it, else a new one.
export const libraryOf = (fresh: Fresh, picked: PickedRoot[]) => {
  const of = (kind: PickedRoot["kind"]) => {
    const own = picked.filter((r) => r.kind === kind).map((r) => r.path);
    if (own.length > 0) return own;
    return outside(
      picked.map((r) => r.path),
      fresh[kind],
    );
  };
  return { movies: of("movies"), series: of("series") };
};

const KEY = "skoop.setup";
// Where this browser's owner stopped; "done" once there is nothing to go back to.
export const setupAt = (): Step | "done" | undefined => {
  const at = localStorage.getItem(KEY);
  return at === "done" || isStep(at) ? at : undefined;
};
export const saveSetup = (at: Step | "done") => localStorage.setItem(KEY, at);
// How each step was left, for the stepper.
export type Outcome = "done" | "skipped";
const LEFT = "skoop.setup.steps";
export const outcomes = (): Partial<Record<Step, Outcome>> =>
  attempt("setup", () => localStorage.getItem(LEFT) ?? "{}")
    .andThen((text) => parseJson(text))
    .map((raw) =>
      Object.fromEntries(
        Object.entries(typeof raw === "object" && raw !== null ? raw : {}).filter(
          ([step, how]) => isStep(step) && (how === "done" || how === "skipped"),
        ),
      ),
    )
    .unwrapOr({});
export const saveOutcome = (step: Step, how: Outcome) =>
  localStorage.setItem(LEFT, JSON.stringify({ ...outcomes(), [step]: how }));
export const startSetup = () => {
  localStorage.removeItem(LEFT);
  saveSetup("folders");
};
// The browser's Back leads into the steps again; that does not reopen a finished setup.
export const reached = (step: Step) => {
  if (setupAt() !== "done") saveSetup(step === "ready" ? "done" : step);
};
