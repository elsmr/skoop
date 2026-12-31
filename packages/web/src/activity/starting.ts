import { create } from "zustand";
import { useLive } from "@/api/status";

// A title asked for whose download has no row yet: the daemon searches the indexers for seconds first.
export type Starting = { imdbId: string; title: string; art?: string };

// `after` is the title's newest download when it was asked for; the one asked for is newer.
const useEntries = create<{ entries: (Starting & { after: number })[] }>(() => ({ entries: [] }));
const newest = (imdbId: string) =>
  Math.max(0, ...(useLive.getState().snapshot?.downloads ?? []).filter((j) => j.imdbId === imdbId).map((j) => j.id));
const keep = (f: (e: Starting & { after: number }) => boolean) => {
  const { entries } = useEntries.getState();
  const left = entries.filter(f);
  if (left.length < entries.length) useEntries.setState({ entries: left });
};

export const useStarting = (): Starting[] => useEntries((s) => s.entries);
export const useIsStarting = (imdbId: string) => useEntries((s) => s.entries.some((e) => e.imdbId === imdbId));
export const starting = (): Starting[] => useEntries.getState().entries;

export const beginStarting = ({ imdbId, title, art }: Starting) =>
  useEntries.setState(({ entries }) => ({
    entries: [...entries.filter((e) => e.imdbId !== imdbId), { imdbId, title, art, after: newest(imdbId) }],
  }));
// Nothing came of it. What did start ends by itself, once its row is in the snapshot.
export const endStarting = (imdbId: string) => keep((e) => e.imdbId !== imdbId);

useLive.subscribe(() => keep((e) => newest(e.imdbId) <= e.after));
