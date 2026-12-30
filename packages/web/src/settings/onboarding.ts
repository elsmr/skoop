import type { LibraryView } from "@skoop/contract";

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

const KEY = "skoop.setup";
// Where this browser's owner stopped; "done" once there is nothing to go back to.
export const setupAt = (): Step | "done" | undefined => {
  const at = localStorage.getItem(KEY);
  return at === "done" || isStep(at) ? at : undefined;
};
export const saveSetup = (at: Step | "done") => localStorage.setItem(KEY, at);
// The browser's Back leads into the steps again; that does not reopen a finished setup.
export const reached = (step: Step) => {
  if (setupAt() !== "done") saveSetup(step === "ready" ? "done" : step);
};
