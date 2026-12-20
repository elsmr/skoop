import { invalid } from "@skoop/contract";
import type * as T from "@skoop/contract";
import { allRoots, applicable, type Proposal, proposeAll, scanLibrary, templatesFrom } from "@skoop/core";
import type { Ctx } from "./api";
import { busy } from "./http";
import type { Handlers } from "./ops";
import { errAsync, okAsync, type RA, traverse } from "@skoop/std/result";

// An accepted entry, pinned to its chosen title, or why that title was refused.
type Looked = { entry: Proposal["entry"]; unknown?: string };

// Resolutions are decided on apply, never planned.
const toWire = ({ resolutions: _, ...p }: Proposal): T.OrganizeProposal => p;

const reasonOf = (p: Proposal) => p.note ?? (p.skipped.map((s) => s.reason).join("; ") || "nothing to move");

export const organizeHandlers = (ctx: Ctx): Pick<Handlers, "planOrganize" | "applyOrganize"> => {
  const { pl, config, sse, publish } = ctx;
  const templates = templatesFrom(config.naming);
  // Two applies over the same roots would each move what the other planned.
  const applying = { now: false };
  const release = () => {
    applying.now = false;
  };
  return {
    planOrganize: ({ query }) =>
      query.root !== undefined && !allRoots(pl.lib).includes(query.root)
        ? errAsync(invalid(`${query.root} is not a library root`))
        : scanLibrary(pl.lib, query)
            .andThen((scanned) =>
              proposeAll(
                templates,
                pl.meta,
                scanned.flatMap((s) => s.entries),
              ),
            )
            .map((ps) => ps.map(toWire)),
    // Only paths a fresh scan finds are touched, so a request names entries
    // and never a source or a destination.
    applyOrganize: ({ body }) => {
      if (applying.now) return errAsync(busy("organize is already applying; try again when it has finished"));
      applying.now = true;
      const pins = new Map(body.entries.map((e) => [e.path, e.imdbId]));
      return scanLibrary(pl.lib)
        .map((scanned) => scanned.flatMap((s) => s.entries).filter((e) => pins.has(e.path)))
        .andThen((found) =>
          traverse(found, (entry): RA<Looked> => {
            const id = pins.get(entry.path);
            return id === undefined
              ? okAsync({ entry })
              : pl.meta
                  .get(id, entry.kind)
                  .map((pinned) =>
                    pinned ? { entry: { ...entry, pinned } } : { entry, unknown: `${id} is not a known ${entry.kind}` },
                  );
          }).andThen((looked) => {
            const unknown = looked.flatMap((l) => (l.unknown ? [{ path: l.entry.path, reason: l.unknown }] : []));
            const absent = [...pins.keys()]
              .filter((path) => !found.some((e) => e.path === path))
              .map((path) => ({ path, reason: "not an entry in a library root" }));
            return proposeAll(
              templates,
              pl.meta,
              looked.flatMap((l) => (l.unknown ? [] : [l.entry])),
            ).andThen((proposals) =>
              pl
                .organize("move", proposals.filter(applicable), (done, total, p, failure) =>
                  sse.publish("organize", { done, total, path: p.entry.path, failure }),
                )
                .andTee(publish)
                .map((outcomes): T.OrganizeResult => ({
                  applied: outcomes.flatMap((o) =>
                    o.failure
                      ? []
                      : [{ path: o.proposal.entry.path, item: o.proposal.item, moves: o.applied, swept: o.swept }],
                  ),
                  failed: outcomes.flatMap((o) =>
                    o.failure ? [{ path: o.proposal.entry.path, failure: o.failure }] : [],
                  ),
                  skipped: [
                    ...absent,
                    ...unknown,
                    ...proposals
                      .filter((p) => !applicable(p))
                      .map((p) => ({ path: p.entry.path, reason: reasonOf(p) })),
                  ],
                })),
            );
          }),
        )
        .andTee(release)
        .orTee(release);
    },
  };
};
